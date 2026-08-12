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
import { PostgresScheduler } from "../src/scheduler.mjs";

const databaseUrl = process.env.CORE_TEST_DATABASE_URL;

test("PostgreSQL scheduler recovers stale work, fences publication, and propagates cancellation", { skip: !databaseUrl }, async () => {
  const suffix = randomUUID();
  const store = new PostgresPreservationStore({ databaseUrl, objectRoot: `/tmp/qwatch-scheduler-${suffix}` });
  try {
    await store.initialize();
    await bootstrapLegacyWorld(store); await bootstrapToolCatalog(store); await bootstrapFabricFoundry(store); await bootstrapRepositoryRunner(store); await bootstrapRunEngine(store);
    const engine = new PostgresRunEngine({ store });
    const objective = await store.putObject({ bytes: `objective ${suffix}\n`, mediaType: "text/plain" });
    const output = await store.putObject({ bytes: `output ${suffix}\n`, mediaType: "text/plain" });
    const runId = `workflow-run-scheduler-${suffix}`;
    await engine.createWorkflowRun({ runId, workflowVersion: LEGACY_WORKFLOW_VERSION, worldRevisionId: RUN_ENGINE_WORLD_ID, scope: { kind: "run", id: `case-${suffix}` }, objectiveObjectId: objective.objectId });
    await engine.createStepRun({ stepRunId: `step-run-scheduler-${suffix}`, runId, stepKey: "intake", capabilityVersion: "qwatch.phase.intake@1", inputObjectIds: [objective.objectId] });
    await engine.transitionStep(`step-run-scheduler-${suffix}`, "ready");
    const propagated = [];
    const scheduler = new PostgresScheduler({ store, runEngine: engine, maxConcurrentRuns: 1, cancellation: { http: async () => propagated.push("http"), agents: async () => propagated.push("agents"), fabric: async () => propagated.push("fabric") } });
    const first = await scheduler.claimNext({ workerId: "worker-a", now: "2026-08-12T13:00:00.000Z", leaseMs: 1000 });
    assert.deepEqual(await scheduler.heartbeat({ ...first, now: "2026-08-12T13:00:00.500Z", leaseMs: 1000 }), { accepted: true, leaseExpiresAt: "2026-08-12T13:00:01.500Z" });
    assert.deepEqual(await scheduler.heartbeat({ ...first, workerId: "worker-wrong", now: "2026-08-12T13:00:00.500Z", leaseMs: 1000 }), { accepted: false });
    const recovered = await scheduler.claimNext({ workerId: "worker-b", now: "2026-08-12T13:00:01.501Z", leaseMs: 1000 });
    assert.equal(recovered.recoveredStale, true);
    assert.equal(recovered.attempt, 2);
    await assert.rejects(scheduler.publish({ ...first, outputObjectIds: [output.objectId], now: "2026-08-12T13:00:01.502Z" }), /fence/);
    const published = await scheduler.publish({ ...recovered, outputObjectIds: [output.objectId], now: "2026-08-12T13:00:01.502Z" });
    assert.equal(published.status, "completed");
    assert.deepEqual(published.output_object_ids, [output.objectId]);

    const cancelRunId = `workflow-run-cancel-${suffix}`;
    await engine.createWorkflowRun({ runId: cancelRunId, workflowVersion: LEGACY_WORKFLOW_VERSION, worldRevisionId: RUN_ENGINE_WORLD_ID, scope: { kind: "run", id: `cancel-${suffix}` }, objectiveObjectId: objective.objectId });
    await engine.createStepRun({ stepRunId: `step-run-cancel-${suffix}`, runId: cancelRunId, stepKey: "intake", capabilityVersion: "qwatch.phase.intake@1", inputObjectIds: [objective.objectId] });
    await engine.transitionStep(`step-run-cancel-${suffix}`, "ready");
    const cancelled = await scheduler.cancel(cancelRunId, { now: "2026-08-12T13:00:02.000Z" });
    assert.equal(cancelled.status, "cancelled");
    assert.deepEqual(propagated.sort(), ["agents", "fabric", "http"]);
    assert.equal((await store.pool.query("SELECT status FROM qwatch_core.workflow_runs WHERE run_id=$1", [cancelRunId])).rows[0].status, "cancelled");
    assert.equal((await store.pool.query("SELECT status FROM qwatch_core.step_runs WHERE run_id=$1", [cancelRunId])).rows[0].status, "cancelled");
    assert.equal(Number((await store.pool.query("SELECT count(*)::int AS count FROM qwatch_core.run_transitions WHERE entity_id IN ($1,$2) AND to_status='cancelled'", [cancelRunId, `step-run-cancel-${suffix}`])).rows[0].count), 2);
  } finally { await store.close(); }
});
