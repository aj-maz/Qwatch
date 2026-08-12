import { RUN_ENGINE_WORLD_ID } from "./bootstrap-run-engine.mjs";

export const SCHEDULER_WORLD_ID = "qwatch.world.scheduler@1";
const CREATED_AT = "2026-08-12T00:00:00.000Z";

async function optional(read) { try { return await read(); } catch (error) { if (/^Unknown /.test(error?.message ?? "")) return null; throw error; } }

export async function bootstrapScheduler(store) {
  const schedulerObject = await store.putObject({ bytes: `${JSON.stringify({ schemaVersion: "qwatch-capability-manifest-v1", id: "kernel.scheduler", version: "1", policy: { staleFirst: true, maxConcurrentRuns: 4, defaultLeaseMs: 60000, publicationFence: "per-attempt opaque token", retry: "new attempt with validated terminal checkpoint reuse", cancellation: ["HTTP abort", "AgentRun interrupt", "Fabric scoped removal"] }, projections: ["daoRuns", "runPhases"], artifacts: "immutable Core objects" }, null, 2)}\n`, mediaType: "application/json", createdAt: CREATED_AT, provenance: { kind: "kernel-scheduler" } });
  await store.publishCatalogVersion({ kind: "capability", id: "kernel.scheduler", version: "1", lifecycleState: "active", manifestObjectId: schedulerObject.objectId, createdAt: CREATED_AT, metadata: { staleFirst: true, publicationFencing: true, compatibilityProjections: 2 } });
  const projectionObject = await store.putObject({ bytes: `${JSON.stringify({ schemaVersion: "qwatch-capability-manifest-v1", id: "qwatch.projection.legacy-run-state", version: "1", sources: ["WorkflowRun", "StepRun", "run_transitions"], outputs: ["daoRuns", "runPhases"], rebuildable: true }, null, 2)}\n`, mediaType: "application/json", createdAt: CREATED_AT, provenance: { kind: "run-projection-capability" } });
  await store.publishCatalogVersion({ kind: "capability", id: "qwatch.projection.legacy-run-state", version: "1", lifecycleState: "active", manifestObjectId: projectionObject.objectId, createdAt: CREATED_AT, metadata: { rebuildable: true } });
  const parent = await store.getWorldRevision(RUN_ENGINE_WORLD_ID);
  let world = await optional(() => store.getWorldRevision(SCHEDULER_WORLD_ID));
  let created = false;
  if (!world) { world = await store.createWorldRevision({ ...parent, worldRevisionId: SCHEDULER_WORLD_ID, parentWorldRevisionId: RUN_ENGINE_WORLD_ID, capabilityBindings: { ...parent.capabilityBindings, scheduler: { id: "kernel.scheduler", version: "1" }, runProjection: { id: "qwatch.projection.legacy-run-state", version: "1" } }, createdAt: CREATED_AT }); created = true; }
  const active = await store.getActiveWorld({ kind: "installation" });
  let activated = false;
  if (active?.worldRevisionId === RUN_ENGINE_WORLD_ID) { await store.setActiveWorld({ scope: { kind: "installation" }, worldRevisionId: SCHEDULER_WORLD_ID, expectedCurrent: RUN_ENGINE_WORLD_ID, changedAt: CREATED_AT, actor: { kind: "migration", milestone: "M8B" } }); activated = true; }
  if (created) await store.appendEvent({ eventId: "bootstrap-scheduler-world-created", eventType: "world.revision.created", scope: { kind: "installation" }, worldRevisionId: SCHEDULER_WORLD_ID, actor: { kind: "migration", milestone: "M8B" }, correlationId: "bootstrap-scheduler", occurredAt: CREATED_AT, recordedAt: CREATED_AT });
  if (activated) await store.appendEvent({ eventId: "bootstrap-scheduler-world-activated", eventType: "world.revision.activated", scope: { kind: "installation" }, worldRevisionId: SCHEDULER_WORLD_ID, actor: { kind: "migration", milestone: "M8B" }, correlationId: "bootstrap-scheduler", causationId: created ? "bootstrap-scheduler-world-created" : null, occurredAt: CREATED_AT, recordedAt: CREATED_AT });
  return { world, created, activated };
}
