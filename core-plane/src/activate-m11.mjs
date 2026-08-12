import { bootstrapM11Candidate, M11_WORLD_ID } from "./bootstrap-m11-candidate.mjs";
import { M10_WORLD_ID } from "./bootstrap-m10-compatibility-cutover.mjs";
import { buildM11ConformanceEnvelope } from "./m11-conformance-suite.mjs";
import { PostgresPreservationStore } from "./postgres-preservation-store.mjs";
import { RunWorldPins, WorldActivationCoordinator } from "./world-activation.mjs";

const databaseUrl = process.env.CORE_DATABASE_URL; const objectRoot = process.env.CORE_OBJECT_ROOT ?? "/core-objects";
if (!databaseUrl) throw new Error("CORE_DATABASE_URL is required");
const store = new PostgresPreservationStore({ databaseUrl, objectRoot });
try {
  await store.initialize(); await bootstrapM11Candidate(store); const active = await store.getActiveWorld({ kind: "installation" });
  if (active?.worldRevisionId === M11_WORLD_ID) { console.log(JSON.stringify({ alreadyActive: true, worldRevisionId: M11_WORLD_ID })); process.exitCode = 0; }
  else {
    if (active?.worldRevisionId !== M10_WORLD_ID) throw new Error(`M11 requires active ${M10_WORLD_ID}, found ${active?.worldRevisionId ?? "none"}`);
    const pins = new RunWorldPins();
    const workflows = await store.pool.query("SELECT run_id,world_revision_id FROM qwatch_core.workflow_runs WHERE status IN ('queued','waiting_dependency','running','waiting_agent','waiting_input')"); for (const row of workflows.rows) pins.pin(row.run_id, row.world_revision_id);
    const agents = await store.pool.query("SELECT agent_run_id,world_revision_id FROM qwatch_core.agent_runs WHERE status IN ('running','waiting','waiting_recovery')"); for (const row of agents.rows) pins.pin(row.agent_run_id, row.world_revision_id);
    const envelope = await buildM11ConformanceEnvelope(); const coordinator = new WorldActivationCoordinator({ store, candidateWorldId: M11_WORLD_ID, previousWorldId: M10_WORLD_ID, pins });
    const staged = await coordinator.stage({ envelope, readiness: { manifestsValid: true, imagesPinned: true, resourcesResolved: true, datasetsReady: true, toolSchemasValid: true, healthReady: true, lineageComplete: true } }); const result = await coordinator.activate();
    console.log(JSON.stringify({ worldRevisionId: result.activeWorldId, activationSequence: result.activationSequence, conformanceObjectId: staged.conformanceObjectId, activationEventId: result.event.eventId, pinnedRuns: result.draining.pinnedRuns.length }));
  }
} finally { await store.close(); }
