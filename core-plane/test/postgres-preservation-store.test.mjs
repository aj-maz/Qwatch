import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { PostgresPreservationStore } from "../src/postgres-preservation-store.mjs";
import { listRecoverableAgentRuns, recordAgentRunUpdate } from "../src/agent-run-store.mjs";
import { applyLegacyConvexImportPlan, buildLegacyConvexImportPlan, getPostgresLegacyProjection } from "../src/legacy-convex-importer.mjs";
import { EXPECTED_TABLES } from "../src/legacy-convex-contract.mjs";
import { applyLegacyFilesAndResources, buildLegacyFilesystemImportPlan, buildRpcResourceMigrationPlan, resolveLegacyFile } from "../src/legacy-files-resources.mjs";
import { PostgresFabricRecoveryRegistry } from "../src/fabric-recovery.mjs";
import { compareLegacyProjections, publishShadowMutation, readPostgresShadowProjection, rebuildPostgresShadowProjection, recordProjectionComparison } from "../src/shadow-projection.mjs";
import { WorldToolGateway } from "../src/world-tool-gateway.mjs";

const databaseUrl = process.env.CORE_TEST_DATABASE_URL;

test("PostgreSQL store preserves immutable records, pointer CAS, and event ordering", { skip: !databaseUrl }, async () => {
  const suffix = randomUUID();
  const createdAt = "2026-08-12T00:00:00.000Z";
  const fixtureRoot = await mkdtemp(path.join(os.tmpdir(), "qwatch-postgres-m2b-"));
  const store = new PostgresPreservationStore({
    databaseUrl,
    objectRoot: process.env.CORE_TEST_OBJECT_ROOT ?? "/core-objects/integration-tests",
  });
  try {
    await store.initialize();
    const object = await store.putObject({ bytes: `postgres fixture ${suffix}\n`, mediaType: "text/plain", createdAt });
    assert.equal((await store.getObject(object.objectId)).bytes.toString("utf8"), `postgres fixture ${suffix}\n`);
    await assert.rejects(
      store.putObject({ bytes: `postgres fixture ${suffix}\n`, mediaType: "application/json", createdAt }),
      /Conflicting immutable object metadata/,
    );

    const capabilityId = `qwatch.test.postgres-${suffix}`;
    await store.publishCatalogVersion({ kind: "capability", id: capabilityId, version: "1", manifestObjectId: object.objectId, createdAt });
    await assert.rejects(
      store.publishCatalogVersion({ kind: "capability", id: capabilityId, version: "1", lifecycleState: "active", manifestObjectId: object.objectId, createdAt }),
      /Conflicting immutable catalog version/,
    );

    const toolCatalogId = `qwatch.test.postgres-tools-${suffix}`;
    const toolCatalogObject = await store.putObject({
      bytes: `${JSON.stringify({ schemaVersion: "qwatch-tool-catalog-v1", id: toolCatalogId, version: "1", publicTools: [{ name: "fixture_read", description: "PostgreSQL fixture", inputSchema: { type: "object", properties: { runId: { type: "string" } }, required: ["runId"], additionalProperties: false }, annotations: { readOnlyHint: true }, binding: { capabilityId, version: "1", operation: "read" } }], internalTools: [] })}\n`,
      mediaType: "application/json",
      createdAt,
    });
    await store.publishCatalogVersion({ kind: "tool-catalog", id: toolCatalogId, version: "1", manifestObjectId: toolCatalogObject.objectId, createdAt });

    const worldRevisionId = `qwatch.world.postgres-${suffix}@1`;
    await store.createWorldRevision({
      worldRevisionId,
      scope: { kind: "run", id: `run-${suffix}` },
      rootAgentProfileVersion: "qwatch.agent.test@1",
      cognitiveRouterVersion: "qwatch.router.test@1",
      capabilityBindings: { fixture: { id: capabilityId, version: "1" }, "tool.fixture_read": { id: capabilityId, version: "1" } },
      toolCatalogVersion: `${toolCatalogId}@1`,
      createdAt,
    });
    const recoveryRegistry = new PostgresFabricRecoveryRegistry({ pool: store.pool });
    const deploymentId = `qwatch.fabric.postgres-${suffix}`;
    const volumeId = `fabric-volume-${suffix}`;
    const imageArchiveId = `fabric-image-${suffix}`;
    const snapshotId = `fabric-snapshot-${suffix}`;
    await recoveryRegistry.declareDeployment({ deploymentId, worldRevisionId, project: `postgres-${suffix}`, manifestObjectId: object.objectId, manifestHash: object.byteHash, declaredAt: createdAt });
    await recoveryRegistry.registerImage({ imageArchiveId, deploymentId, image: "qwatch-fabric/postgres:v1", daemonImageId: "sha256:fixture", archiveObjectId: object.objectId, archiveHash: object.byteHash, size: object.size, capturedAt: createdAt });
    await recoveryRegistry.registerVolume({ volumeId, deploymentId, datasetId: `qwatch.dataset.postgres-${suffix}`, qualifiedName: `qwatch-fabric-postgres-${suffix}-data`, mountTarget: "/data", helperImage: "qwatch-fabric/postgres:v1", snapshotMethod: "docker-volume-tar-v1", registeredAt: createdAt });
    await recoveryRegistry.registerSnapshot({ snapshotId, volumeId, archiveObjectId: object.objectId, byteHash: object.byteHash, size: object.size, sourceWatermark: "fixture:1", capturedAt: createdAt });
    const recoveryBundle = await recoveryRegistry.bundle(deploymentId);
    assert.equal(recoveryBundle.images[0].archiveObjectId, object.objectId);
    assert.equal(recoveryBundle.snapshots[0].byteHash, object.byteHash);
    for (const [table, key, value] of [
      ["fabric_deployments", "deployment_id", deploymentId],
      ["fabric_image_archives", "image_archive_id", imageArchiveId],
      ["fabric_volumes", "volume_id", volumeId],
      ["fabric_snapshots", "snapshot_id", snapshotId],
    ]) {
      await assert.rejects(store.pool.query(`DELETE FROM qwatch_core.${table} WHERE ${key}=$1`, [value]), /immutable records cannot be updated or deleted/);
    }
    const scope = { kind: "run", id: `run-${suffix}` };
    const pointer = await store.setActiveWorld({ scope, worldRevisionId, expectedCurrent: null, changedAt: createdAt });
    assert.equal(pointer.worldRevisionId, worldRevisionId);
    await assert.rejects(
      store.setActiveWorld({ scope, worldRevisionId, expectedCurrent: "not-current" }),
      /compare-and-swap failed/,
    );

    const [first, second] = await Promise.all([
      store.appendEvent({ eventType: "fixture.first", scope, worldRevisionId, actor: { kind: "test" }, correlationId: suffix, occurredAt: createdAt, recordedAt: createdAt }),
      store.appendEvent({ eventType: "fixture.second", scope, worldRevisionId, actor: { kind: "test" }, correlationId: suffix, occurredAt: createdAt, recordedAt: createdAt }),
    ]);
    assert.deepEqual([first.scopeSequence, second.scopeSequence].sort((a, b) => a - b), [1, 2]);
    await assert.rejects(
      store.pool.query("UPDATE qwatch_core.world_revisions SET created_at = clock_timestamp() WHERE world_revision_id = $1", [worldRevisionId]),
      /immutable records cannot be updated or deleted/,
    );

    const tables = Object.fromEntries(EXPECTED_TABLES.map((table) => [table, []]));
    const dao = { _id: `legacy-dao-${suffix}`, _creationTime: 1234, name: "PostgreSQL import fixture", createdAt: 1234 };
    tables.daos.push(dao);
    tables.conversations.push({ _id: `conversation-${suffix}`, _creationTime: 1235, daoId: dao._id, kind: "bootstrap", createdAt: 1235, updatedAt: 1235 });
    const endpoint = `https://rpc.example.invalid/${suffix}`;
    const endpointFingerprint = createHash("sha256").update(endpoint).digest("hex");
    tables.rpcProviders.push({ _id: `provider-${suffix}`, _creationTime: 1236, daoId: dao._id, endpoint, endpointFingerprint, providerId: `provider-${suffix}`, chainId: 1, kind: "user_private", scope: "dao", source: "chat", enabled: true, preferred: true, status: "healthy", supportedFeatures: [], failureCount: 0, createdAt: 1236, updatedAt: 1236 });
    tables.rpcSecretStaging.push({ _id: `staging-${suffix}`, _creationTime: 1237, daoId: dao._id, conversationId: `conversation-${suffix}`, secretRef: `rpc-secret:${suffix}`, endpoint, endpointFingerprint, actorId: "test", expiresAt: 2000, createdAt: 1237 });
    const plan = buildLegacyConvexImportPlan({ tables }, { importedAt: createdAt });
    const imports = await Promise.all([
      applyLegacyConvexImportPlan(store, plan, { worldRevisionId }),
      applyLegacyConvexImportPlan(store, plan, { worldRevisionId }),
    ]);
    assert.deepEqual(imports.map((result) => result.alreadyImported).sort(), [false, true]);
    assert.deepEqual(await getPostgresLegacyProjection(store, "daos", dao._id), dao);
    const repeated = await applyLegacyConvexImportPlan(store, plan, { worldRevisionId });
    assert.equal(repeated.alreadyImported, true);
    const reconciliation = await store.pool.query("SELECT total_records,orphan_count FROM qwatch_core.legacy_import_batches WHERE import_batch_id=$1", [plan.importBatchId]);
    assert.equal(Number(reconciliation.rows[0].total_records), 4);
    assert.equal(Number(reconciliation.rows[0].orphan_count), 0);

    const analysisRoot = path.join(fixtureRoot, "analysis");
    const workspaceRoot = path.join(fixtureRoot, "work");
    await mkdir(path.join(analysisRoot, "runs/run-fixture/artifacts/assembly"), { recursive: true });
    await mkdir(path.join(workspaceRoot, "run-fixture/primary/out"), { recursive: true });
    const artifactBytes = Buffer.from("postgres artifact\n");
    await writeFile(path.join(analysisRoot, "runs/run-fixture/artifacts/assembly/manifest.json"), artifactBytes);
    await writeFile(path.join(workspaceRoot, "run-fixture/primary/source.sol"), "contract Test {}\n");
    await writeFile(path.join(workspaceRoot, "run-fixture/primary/out/build.json"), "{}\n");
    const filesystemPlan = await buildLegacyFilesystemImportPlan({
      analysisRoot,
      workspaceRoot,
      logicalImportBatchId: plan.importBatchId,
      importedAt: createdAt,
      artifacts: [
        { _id: "artifact-ok", runId: "run-fixture", phase: "assembly", kind: "manifest", relativePath: "runs/run-fixture/artifacts/assembly/manifest.json", contentHash: createHash("sha256").update(artifactBytes).digest("hex"), size: artifactBytes.length, mimeType: "application/json" },
        { _id: "artifact-missing", runId: "run-fixture", phase: "assembly", kind: "report", relativePath: "runs/run-fixture/artifacts/assembly/report.md", contentHash: "0".repeat(64), size: 1, mimeType: "text/markdown" },
      ],
      registeredRunnerPaths: ["run-fixture/primary/out/build.json"],
    });
    const resourcePlan = buildRpcResourceMigrationPlan({ tables, logicalImportBatchId: plan.importBatchId, watermark: 1500, importedAt: createdAt });
    const filesResult = await applyLegacyFilesAndResources(store, { filesystemPlan, resourcePlan, worldRevisionId });
    assert.equal(filesResult.alreadyImported, false);
    const resolved = await resolveLegacyFile(store, "analysis-data", "runs/run-fixture/artifacts/assembly/manifest.json");
    assert.equal(resolved.verification_status, "verified");
    assert.equal((await store.getObject(resolved.object_id)).bytes.toString("utf8"), artifactBytes.toString("utf8"));
    const resourceRows = await store.pool.query("SELECT sanitized_metadata,secret_object_id,lifecycle_state FROM qwatch_core.resources WHERE source_legacy_record_id IN ($1,$2)", [
      `legacy-record:${createHash("sha256").update(`convex\0rpcProviders\0provider-${suffix}`).digest("hex")}`,
      `legacy-record:${createHash("sha256").update(`convex\0rpcSecretStaging\0staging-${suffix}`).digest("hex")}`,
    ]);
    assert.equal(resourceRows.rowCount, 2);
    assert(!JSON.stringify(resourceRows.rows).includes(endpoint));
    assert(resourceRows.rows.every((row) => row.secret_object_id));
    const missingEvent = await store.pool.query("SELECT 1 FROM qwatch_core.events WHERE correlation_id=$1 AND event_type='migration.artifact.missing'", [filesystemPlan.fileImportBatchId]);
    assert.equal(missingEvent.rowCount, 1);

    const initialProjection = Object.fromEntries(EXPECTED_TABLES.map((table) => [table, []]));
    initialProjection.daos.push(dao);
    const updatedDao = { ...dao, updatedAt: 2000 };
    const shadow = await publishShadowMutation(store, { mutationId: `shadow-${suffix}`, table: "daos", legacyId: dao._id, operation: "upsert", document: updatedDao, correlationId: `shadow-${suffix}`, occurredAt: createdAt }, { worldRevisionId });
    assert.equal(shadow.alreadyPublished, false);
    assert.equal((await publishShadowMutation(store, { mutationId: `shadow-${suffix}`, table: "daos", legacyId: dao._id, operation: "upsert", document: updatedDao, correlationId: `shadow-${suffix}`, occurredAt: createdAt }, { worldRevisionId })).alreadyPublished, true);
    await assert.rejects(
      publishShadowMutation(store, { mutationId: `shadow-${suffix}`, table: "daos", legacyId: dao._id, operation: "upsert", document: { ...updatedDao, updatedAt: 9999 }, correlationId: `shadow-${suffix}`, occurredAt: createdAt }, { worldRevisionId }),
      /Conflicting immutable shadow mutation/,
    );
    const rebuilt = await rebuildPostgresShadowProjection(store, initialProjection);
    const expectedProjection = structuredClone(initialProjection);
    expectedProjection.daos[0] = updatedDao;
    assert.deepEqual(rebuilt, expectedProjection);
    const storedProjection = await readPostgresShadowProjection(store);
    assert.equal(compareLegacyProjections(expectedProjection, storedProjection).match, true);
    const comparison = await recordProjectionComparison(store, expectedProjection, storedProjection, { comparisonKind: `postgres-fixture-${suffix}`, comparedAt: createdAt });
    assert.equal(comparison.match, true);

    const agentRunId = `agent-run-${suffix}`;
    const agentStart = { action: "start", agentRunId, correlationId: `agent-correlation-${suffix}`, taskKind: "structured-analysis:extraction", profileVersion: "qwatch.agent.legacy-structured-worker@1", modelTier: "sol", resolvedModel: "gpt-fixture-sol", reasoningEffort: "medium", scope: { kind: "run", id: `run-${suffix}` }, input: { phase: "extraction", evidenceObjectIds: [object.objectId] }, startedAt: createdAt };
    const running = await recordAgentRunUpdate(store, agentStart);
    assert.equal(running.status, "running");
    assert.equal((await recordAgentRunUpdate(store, agentStart)).alreadyRecorded, true);
    await recordAgentRunUpdate(store, { action: "checkpoint", agentRunId, resolvedModel: "gpt-fixture-sol", threadId: `thread-${suffix}`, turnIds: [`turn-${suffix}`], toolLineage: [], tokenUsage: { inputTokens: 10 }, checkpointedAt: "2026-08-12T00:00:00.010Z" });
    const [recoverable] = (await listRecoverableAgentRuns(store)).filter((entry) => entry.agentRunId === agentRunId);
    assert.equal(recoverable.recoveryStatus, "waiting_recovery");
    assert.equal(recoverable.threadId, `thread-${suffix}`);
    assert.equal(recoverable.input.phase, "extraction");
    const gateway = new WorldToolGateway({ store, downstreamCall: async ({ name, toolRunId }) => ({ toolRunId, capability: name, status: "completed", startedAt: 1, completedAt: 2, result: { fixture: true } }) });
    const toolResult = await gateway.call({ agentRunId, name: "fixture_read", arguments: { runId: `run-${suffix}` } });
    assert.equal(toolResult.result.fixture, true);
    const toolRow = (await store.pool.query("SELECT * FROM qwatch_core.tool_runs WHERE tool_run_id=$1", [toolResult.toolRunId])).rows[0];
    assert.equal(toolRow.world_revision_id, worldRevisionId);
    assert.equal(toolRow.capability_id, capabilityId);
    assert.equal(toolRow.status, "completed");
    assert.equal(toolRow.credential_scope.agentRunId, agentRunId);
    await assert.rejects(store.pool.query("UPDATE qwatch_core.tool_runs SET status='failed' WHERE tool_run_id=$1", [toolResult.toolRunId]), /terminal tool runs are immutable/);
    await recordAgentRunUpdate(store, { action: "signal", agentRunId, signalId: `signal-${suffix}`, signalKind: "steer", content: { message: "focus" }, recordedAt: "2026-08-12T00:00:00.015Z" });
    const agentFinish = { action: "finish", agentRunId, status: "completed", resolvedModel: "gpt-fixture-sol", threadId: `thread-${suffix}`, turnIds: [`turn-${suffix}`], output: { reply: "fixture" }, toolLineage: [{ itemId: "tool-fixture", type: "mcpToolCall", server: "qwatch_dao", tool: "repository_search", status: "completed" }], tokenUsage: { inputTokens: 20, outputTokens: 5 }, durationMs: 25, completedAt: "2026-08-12T00:00:00.025Z" };
    const completed = await recordAgentRunUpdate(store, agentFinish);
    assert.equal(completed.status, "completed");
    assert.equal((await recordAgentRunUpdate(store, agentFinish)).alreadyRecorded, true);
    const agentRow = (await store.pool.query("SELECT * FROM qwatch_core.agent_runs WHERE agent_run_id=$1", [agentRunId])).rows[0];
    assert.equal(agentRow.world_revision_id, worldRevisionId);
    assert.equal(agentRow.thread_id, `thread-${suffix}`);
    assert.deepEqual(agentRow.turn_ids, [`turn-${suffix}`]);
    assert.equal(agentRow.token_usage.inputTokens, 20);
    assert.equal(agentRow.duration_ms, "25");
    assert.equal((await store.pool.query("SELECT count(*)::int AS count FROM qwatch_core.events WHERE correlation_id=$1 AND event_type IN ('agent.run.checkpointed','agent.run.steer.received')", [`agent-correlation-${suffix}`])).rows[0].count, 2);
    await assert.rejects(store.pool.query("UPDATE qwatch_core.agent_runs SET status='failed' WHERE agent_run_id=$1", [agentRunId]), /terminal agent runs are immutable/);
  } finally {
    await store.close();
    await rm(fixtureRoot, { recursive: true, force: true });
  }
});

test("PostgreSQL activation commits the event and pointer CAS in one transaction", { skip: !databaseUrl }, async () => {
  const suffix = randomUUID(); const createdAt = "2026-08-12T03:00:00.000Z"; const scope = { kind: "run", id: `atomic-${suffix}` };
  const store = new PostgresPreservationStore({ databaseUrl, objectRoot: process.env.CORE_TEST_OBJECT_ROOT ?? "/core-objects/integration-tests" });
  try {
    await store.initialize(); const manifest = await store.putObject({ bytes: `atomic activation ${suffix}\n`, mediaType: "text/plain", createdAt }); const capabilityId = `qwatch.test.atomic-${suffix}`; await store.publishCatalogVersion({ kind: "capability", id: capabilityId, version: "1", manifestObjectId: manifest.objectId, createdAt });
    const previousWorldId = `qwatch.world.atomic-${suffix}@1`; const candidateWorldId = `qwatch.world.atomic-${suffix}@2`;
    await store.createWorldRevision({ worldRevisionId: previousWorldId, scope, rootAgentProfileVersion: "test@1", cognitiveRouterVersion: "test@1", capabilityBindings: { fixture: { id: capabilityId, version: "1" } }, createdAt }); await store.createWorldRevision({ worldRevisionId: candidateWorldId, parentWorldRevisionId: previousWorldId, scope, rootAgentProfileVersion: "test@1", cognitiveRouterVersion: "test@1", capabilityBindings: { fixture: { id: capabilityId, version: "1" } }, createdAt }); await store.setActiveWorld({ scope, worldRevisionId: previousWorldId, expectedCurrent: null, changedAt: createdAt });
    const failedEventId = `atomic-failed-${suffix}`; await assert.rejects(() => store.activateWorld({ scope, worldRevisionId: candidateWorldId, expectedCurrent: "wrong", changedAt: createdAt, event: { eventId: failedEventId, eventType: "world.revision.activated", worldRevisionId: candidateWorldId, actor: { kind: "test" }, correlationId: suffix, recordedAt: createdAt } }), /compare-and-swap failed/); assert.equal((await store.pool.query("SELECT count(*)::int AS count FROM qwatch_core.events WHERE event_id=$1", [failedEventId])).rows[0].count, 0); assert.equal((await store.getActiveWorld(scope)).worldRevisionId, previousWorldId);
    const activated = await store.activateWorld({ scope, worldRevisionId: candidateWorldId, expectedCurrent: previousWorldId, changedAt: createdAt, event: { eventType: "world.revision.activated", worldRevisionId: candidateWorldId, actor: { kind: "test" }, recordedAt: createdAt, provenance: { atomicPointerCas: true } } });
    assert.match(activated.event.eventId, /^[0-9a-f-]{36}$/);
    assert.equal(activated.event.correlationId, activated.event.eventId);
    assert.equal(activated.pointer.worldRevisionId, candidateWorldId);
    assert.equal((await store.pool.query("SELECT count(*)::int AS count FROM qwatch_core.events WHERE event_id=$1", [activated.event.eventId])).rows[0].count, 1);
  } finally { await store.close(); }
});
