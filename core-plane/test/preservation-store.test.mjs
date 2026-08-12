import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { FilePreservationStore } from "../src/preservation-store.mjs";

const roots = [];

async function store() {
  const root = await mkdtemp(path.join(os.tmpdir(), "qwatch-core-store-"));
  roots.push(root);
  return { root, store: await FilePreservationStore.open(root) };
}

after(async () => {
  await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true })));
});

async function seedWorld(core, id = "qwatch.world.test@1") {
  const manifest = await core.putObject({ bytes: "{}\n", mediaType: "application/json", createdAt: "2026-08-12T00:00:00.000Z" });
  await core.publishCatalogVersion({ kind: "capability", id: "qwatch.test.capability", version: "1", manifestObjectId: manifest.objectId, createdAt: "2026-08-12T00:00:00.000Z" });
  return await core.createWorldRevision({
    worldRevisionId: id,
    scope: { kind: "installation" },
    rootAgentProfileVersion: "qwatch.agent.root-investigator@1",
    cognitiveRouterVersion: "qwatch.cognition.bootstrap-router@1",
    capabilityBindings: { test: { id: "qwatch.test.capability", version: "1" } },
    createdAt: "2026-08-12T00:00:00.000Z",
  });
}

test("stores immutable objects and detects byte corruption", async () => {
  const { root, store: core } = await store();
  const object = await core.putObject({ bytes: "evidence\n", mediaType: "text/plain", semanticHash: "semantic:1", createdAt: "2026-08-12T00:00:00.000Z" });
  assert.match(object.objectId, /^sha256:[0-9a-f]{64}$/);
  assert.equal((await core.getObject(object.objectId)).bytes.toString("utf8"), "evidence\n");
  await assert.rejects(
    () => core.putObject({ bytes: "evidence\n", mediaType: "application/json", createdAt: "2026-08-12T00:00:00.000Z" }),
    /Immutable record already exists/,
  );
  await writeFile(path.join(root, "objects", "sha256", object.byteHash), "tampered\n");
  await assert.rejects(() => core.getObject(object.objectId), /verification failed/);
});

test("publishes immutable catalog versions and validates World bindings", async () => {
  const { store: core } = await store();
  const world = await seedWorld(core);
  assert.equal(world.scopeKey, "installation");
  await assert.rejects(
    () => core.publishCatalogVersion({ kind: "capability", id: "qwatch.test.capability", version: "1", lifecycleState: "active" }),
    /Immutable record already exists/,
  );
  await assert.rejects(
    () => core.createWorldRevision({ worldRevisionId: "qwatch.world.bad@1", scope: { kind: "installation" }, capabilityBindings: { missing: { id: "missing", version: "1" } } }),
    /Unknown catalog version/,
  );
});

test("atomically activates and rolls back scope pointers with compare-and-swap", async () => {
  const { store: core } = await store();
  await seedWorld(core, "qwatch.world.test@1");
  await core.createWorldRevision({ worldRevisionId: "qwatch.world.test@2", parentWorldRevisionId: "qwatch.world.test@1", scope: { kind: "installation" }, createdAt: "2026-08-12T00:01:00.000Z" });
  const first = await core.setActiveWorld({ scope: { kind: "installation" }, worldRevisionId: "qwatch.world.test@1", expectedCurrent: null });
  assert.equal(first.previousWorldRevisionId, null);
  const second = await core.setActiveWorld({ scope: { kind: "installation" }, worldRevisionId: "qwatch.world.test@2", expectedCurrent: "qwatch.world.test@1" });
  assert.equal(second.previousWorldRevisionId, "qwatch.world.test@1");
  await assert.rejects(
    () => core.setActiveWorld({ scope: { kind: "installation" }, worldRevisionId: "qwatch.world.test@1", expectedCurrent: "qwatch.world.test@1" }),
    /compare-and-swap failed/,
  );
  const rollback = await core.setActiveWorld({ scope: { kind: "installation" }, worldRevisionId: "qwatch.world.test@1", expectedCurrent: "qwatch.world.test@2" });
  assert.equal(rollback.previousWorldRevisionId, "qwatch.world.test@2");
});

test("persists contiguous global and scope event sequences across reopen", async () => {
  const { root, store: core } = await store();
  const world = await seedWorld(core);
  const payload = await core.putObject({ bytes: '{"command":"test"}\n', mediaType: "application/json", createdAt: "2026-08-12T00:00:00.000Z" });
  const first = await core.appendEvent({ eventId: "event-1", eventType: "world.revision.created", scope: { kind: "installation" }, worldRevisionId: world.worldRevisionId, payloadObjectId: payload.objectId, actor: { kind: "test" }, correlationId: "correlation-1", occurredAt: "2026-08-12T00:00:00.000Z", recordedAt: "2026-08-12T00:00:00.000Z" });
  const second = await core.appendEvent({ eventId: "event-2", eventType: "dao.created", scope: { kind: "dao", id: "dao-1" }, worldRevisionId: world.worldRevisionId, actor: { kind: "test" }, correlationId: "correlation-1", causationId: first.eventId, occurredAt: "2026-08-12T00:01:00.000Z", recordedAt: "2026-08-12T00:01:00.000Z" });
  assert.deepEqual([first.globalSequence, second.globalSequence], [1, 2]);
  assert.deepEqual([first.scopeSequence, second.scopeSequence], [1, 1]);
  const reopened = await FilePreservationStore.open(root);
  const third = await reopened.appendEvent({ eventId: "event-3", eventType: "dao.updated", scope: { kind: "dao", id: "dao-1" }, worldRevisionId: world.worldRevisionId, actor: { kind: "test" }, causationId: second.eventId, correlationId: "correlation-1", occurredAt: "2026-08-12T00:02:00.000Z", recordedAt: "2026-08-12T00:02:00.000Z" });
  assert.equal(third.globalSequence, 3);
  assert.equal(third.scopeSequence, 2);
  assert.equal(reopened.listEvents({ correlationId: "correlation-1" }).length, 3);
  assert.equal((await readFile(path.join(root, "events.jsonl"), "utf8")).trim().split("\n").length, 3);
});

test("declares immutable PostgreSQL records with non-null logical scope keys", async () => {
  const migration = await readFile(new URL("../migrations/001_preservation_kernel.sql", import.meta.url), "utf8");
  assert.match(migration, /scope_key text GENERATED ALWAYS AS/);
  assert.match(migration, /UNIQUE \(scope_key, scope_sequence\)/);
  assert.match(migration, /scope_key text GENERATED ALWAYS AS[^;]+PRIMARY KEY/s);
  assert.equal((migration.match(/EXECUTE FUNCTION qwatch_core\.reject_immutable_change\(\)/g) ?? []).length, 4);
  const importMigration = await readFile(new URL("../migrations/002_legacy_convex_import.sql", import.meta.url), "utf8");
  assert.match(importMigration, /CREATE TABLE qwatch_core\.legacy_import_batches/);
  assert.match(importMigration, /UNIQUE \(source_system, logical_table, legacy_id\)/);
  assert.equal((importMigration.match(/EXECUTE FUNCTION qwatch_core\.reject_immutable_change\(\)/g) ?? []).length, 4);
  const filesMigration = await readFile(new URL("../migrations/003_legacy_files_resources.sql", import.meta.url), "utf8");
  assert.match(filesMigration, /CREATE TABLE qwatch_core\.legacy_file_bindings/);
  assert.match(filesMigration, /CREATE TABLE qwatch_core\.resources/);
  assert.equal((filesMigration.match(/EXECUTE FUNCTION qwatch_core\.reject_immutable_change\(\)/g) ?? []).length, 3);
  const shadowMigration = await readFile(new URL("../migrations/004_shadow_projections.sql", import.meta.url), "utf8");
  assert.match(shadowMigration, /CREATE TABLE qwatch_core\.shadow_mutations/);
  assert.match(shadowMigration, /CREATE TABLE qwatch_core\.shadow_projection_records/);
  assert.equal((shadowMigration.match(/EXECUTE FUNCTION qwatch_core\.reject_immutable_change\(\)/g) ?? []).length, 2);
  const agentRunMigration = await readFile(new URL("../migrations/005_agent_runs.sql", import.meta.url), "utf8");
  assert.match(agentRunMigration, /CREATE TABLE qwatch_core\.agent_runs/);
  assert.match(agentRunMigration, /enforce_agent_run_transition/);
  assert.match(agentRunMigration, /terminal agent runs are immutable/);
  const agentRecoveryMigration = await readFile(new URL("../migrations/006_agent_run_recovery.sql", import.meta.url), "utf8");
  assert.match(agentRecoveryMigration, /ADD COLUMN checkpointed_at/);
  assert.match(agentRecoveryMigration, /running agent run checkpoints cannot publish terminal fields/);
  const toolGatewayMigration = await readFile(new URL("../migrations/007_world_tool_gateway.sql", import.meta.url), "utf8");
  assert.match(toolGatewayMigration, /CREATE TABLE qwatch_core\.tool_runs/);
  assert.match(toolGatewayMigration, /tool run identity and pinning are immutable/);
  const fabricRecoveryMigration = await readFile(new URL("../migrations/008_fabric_recovery_registry.sql", import.meta.url), "utf8");
  assert.match(fabricRecoveryMigration, /CREATE TABLE qwatch_core\.fabric_deployments/);
  assert.match(fabricRecoveryMigration, /CREATE TABLE qwatch_core\.fabric_image_archives/);
  assert.match(fabricRecoveryMigration, /CREATE TABLE qwatch_core\.fabric_volumes/);
  assert.match(fabricRecoveryMigration, /CREATE TABLE qwatch_core\.fabric_snapshots/);
  assert.equal((fabricRecoveryMigration.match(/EXECUTE FUNCTION qwatch_core\.reject_immutable_change\(\)/g) ?? []).length, 4);
  const runEngineMigration = await readFile(new URL("../migrations/009_generic_run_engine.sql", import.meta.url), "utf8");
  assert.match(runEngineMigration, /CREATE TABLE qwatch_core\.workflow_runs/);
  assert.match(runEngineMigration, /CREATE TABLE qwatch_core\.step_runs/);
  assert.match(runEngineMigration, /CREATE TABLE qwatch_core\.capability_runs/);
  assert.match(runEngineMigration, /CREATE TABLE qwatch_core\.run_transitions/);
  assert.match(runEngineMigration, /enforce_generic_run_transition/);
  assert.equal((runEngineMigration.match(/EXECUTE FUNCTION qwatch_core\.reject_immutable_change\(\)/g) ?? []).length, 4);
  const schedulerMigration = await readFile(new URL("../migrations/010_scheduler_projections.sql", import.meta.url), "utf8");
  assert.match(schedulerMigration, /publication_token/);
  assert.match(schedulerMigration, /CREATE TABLE qwatch_core\.run_attempts/);
  assert.match(schedulerMigration, /CREATE TABLE qwatch_core\.registered_artifacts/);
  assert.match(schedulerMigration, /CREATE TABLE qwatch_core\.compat_dao_runs/);
  assert.match(schedulerMigration, /CREATE TABLE qwatch_core\.compat_run_phases/);
  const heartbeatMigration = await readFile(new URL("../migrations/011_nonterminal_lease_heartbeats.sql", import.meta.url), "utf8");
  assert.match(heartbeatMigration, /NEW\.status=OLD\.status AND OLD\.status IN \('pending','ready','running'\)/);
});
