import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { bootstrapFabricFoundry } from "../src/bootstrap-fabric-foundry.mjs";
import { bootstrapLegacyWorld } from "../src/bootstrap-legacy-world.mjs";
import { bootstrapRepositoryRunner } from "../src/bootstrap-repository-runner.mjs";
import { bootstrapRunEngine, LEGACY_WORKFLOW_VERSION, RUN_ENGINE_WORLD_ID } from "../src/bootstrap-run-engine.mjs";
import { bootstrapToolCatalog } from "../src/bootstrap-tool-catalog.mjs";
import { PostgresPreservationStore } from "../src/postgres-preservation-store.mjs";
import { PostgresRunEngine } from "../src/run-engine.mjs";
import { PostgresRunProjectionStore, registerRunArtifact } from "../src/run-projections.mjs";

const databaseUrl = process.env.CORE_TEST_DATABASE_URL;

test("PostgreSQL run engine journals pinned state transitions and immutable checkpoints", { skip: !databaseUrl }, async () => {
  const suffix = randomUUID();
  const store = new PostgresPreservationStore({ databaseUrl, objectRoot: process.env.CORE_TEST_OBJECT_ROOT ?? `/tmp/qwatch-run-engine-${suffix}` });
  try {
    await store.initialize();
    await bootstrapLegacyWorld(store);
    await bootstrapToolCatalog(store);
    await bootstrapFabricFoundry(store);
    await bootstrapRepositoryRunner(store);
    await bootstrapRunEngine(store);
    const engine = new PostgresRunEngine({ store });
    const createdAt = "2026-08-12T12:00:00.000Z";
    const objective = await store.putObject({ bytes: `objective ${suffix}\n`, mediaType: "text/plain", createdAt });
    const input = await store.putObject({ bytes: `input ${suffix}\n`, mediaType: "text/plain", createdAt });
    const output = await store.putObject({ bytes: `output ${suffix}\n`, mediaType: "text/plain", createdAt });
    const runId = `workflow-run-${suffix}`;
    const stepRunId = `step-run-${suffix}`;
    const capabilityRunId = `capability-run-${suffix}`;
    const scope = { kind: "run", id: `case-${suffix}` };

    await engine.createWorkflowRun({ runId, workflowVersion: LEGACY_WORKFLOW_VERSION, worldRevisionId: RUN_ENGINE_WORLD_ID, scope, objectiveObjectId: objective.objectId, inputBindings: { evidence: input.objectId }, createdAt });
    await engine.createStepRun({ stepRunId, runId, stepKey: "intake", capabilityVersion: "qwatch.phase.intake@1", inputObjectIds: [input.objectId], attempt: 1, createdAt });
    await engine.createCapabilityRun({ capabilityRunId, invokingRunId: runId, capabilityVersion: "qwatch.phase.intake@1", toolAlias: "workspace_intake", requestObjectId: input.objectId, createdAt });
    await engine.transitionWorkflow(runId, "running", { recordedAt: "2026-08-12T12:00:01.000Z" });
    await engine.transitionStep(stepRunId, "ready", { recordedAt: "2026-08-12T12:00:02.000Z" });
    await engine.transitionStep(stepRunId, "running", { recordedAt: "2026-08-12T12:00:03.000Z" });
    await engine.transitionCapability(capabilityRunId, "running", { recordedAt: "2026-08-12T12:00:04.000Z" });
    await engine.transitionCapability(capabilityRunId, "completed", { resultObjectId: output.objectId, recordedAt: "2026-08-12T12:00:05.000Z" });
    await engine.transitionStep(stepRunId, "completed", { outputObjectIds: [output.objectId], recordedAt: "2026-08-12T12:00:06.000Z" });
    await engine.transitionWorkflow(runId, "completed", { outputBindings: { manifest: output.objectId }, recordedAt: "2026-08-12T12:00:07.000Z" });

    const run = (await store.pool.query("SELECT * FROM qwatch_core.workflow_runs WHERE run_id=$1", [runId])).rows[0];
    const step = (await store.pool.query("SELECT * FROM qwatch_core.step_runs WHERE step_run_id=$1", [stepRunId])).rows[0];
    const capability = (await store.pool.query("SELECT * FROM qwatch_core.capability_runs WHERE capability_run_id=$1", [capabilityRunId])).rows[0];
    assert.equal(run.status, "completed");
    assert.equal(run.world_revision_id, RUN_ENGINE_WORLD_ID);
    assert.deepEqual(run.output_bindings, { manifest: output.objectId });
    assert.equal(step.status, "completed");
    assert.deepEqual(step.output_object_ids, [output.objectId]);
    assert.equal(capability.status, "completed");
    assert.equal(capability.result_object_id, output.objectId);
    assert.equal((await store.pool.query("SELECT count(*)::int AS count FROM qwatch_core.run_transitions WHERE entity_id IN ($1,$2,$3)", [runId, stepRunId, capabilityRunId])).rows[0].count, 10);
    assert.equal((await store.pool.query("SELECT count(*)::int AS count FROM qwatch_core.events WHERE correlation_id=$1 AND event_type LIKE '%run.%'", [runId])).rows[0].count, 10);
    const artifact = await registerRunArtifact(store, { artifactId: `artifact-${suffix}`, runId, stepRunId, kind: "repo-profile", objectId: output.objectId, createdAt: "2026-08-12T12:00:08.000Z" });
    assert.equal(artifact.content_hash, output.byteHash);
    await assert.rejects(registerRunArtifact(store, { artifactId: `artifact-${suffix}`, runId, stepRunId, kind: "repo-profile", objectId: input.objectId }), /Conflicting immutable/);
    const projection = await new PostgresRunProjectionStore({ pool: store.pool }).rebuild({ projectedAt: "2026-08-12T12:00:09.000Z" });
    assert.equal(projection.runCount, 1);
    assert.equal(projection.phaseCount, 1);
    const projectedRun = (await store.pool.query("SELECT document FROM qwatch_core.compat_dao_runs WHERE run_id=$1", [runId])).rows[0].document;
    const projectedPhase = (await store.pool.query("SELECT document FROM qwatch_core.compat_run_phases WHERE step_run_id=$1", [stepRunId])).rows[0].document;
    assert.equal(projectedRun.status, "completed");
    assert.equal(projectedRun.progress, 100);
    assert.equal(projectedPhase.status, "completed");
    assert.deepEqual(projectedPhase.outputObjectIds, [output.objectId]);
    await assert.rejects(engine.transitionWorkflow(runId, "running"), /Invalid workflow transition/);
    await assert.rejects(engine.transitionStep(stepRunId, "running"), /Invalid step transition/);
    await assert.rejects(store.pool.query("UPDATE qwatch_core.workflow_runs SET status='running',completed_at=NULL WHERE run_id=$1", [runId]), /invalid workflow_runs transition/);
    await assert.rejects(store.pool.query("DELETE FROM qwatch_core.run_transitions WHERE entity_id=$1", [stepRunId]), /immutable records cannot be updated or deleted/);
    await assert.rejects(store.pool.query("DELETE FROM qwatch_core.registered_artifacts WHERE artifact_id=$1", [`artifact-${suffix}`]), /immutable records cannot be updated or deleted/);
  } finally {
    await store.close();
  }
});
