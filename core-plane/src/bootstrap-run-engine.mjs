import { LEGACY_BOOTSTRAP_WORKFLOW, validateLegacyBootstrapWorkflow } from "../../shared/legacy-workflow.mjs";
import { REPOSITORY_RUNNER_WORLD_ID } from "./bootstrap-repository-runner.mjs";

export const RUN_ENGINE_WORLD_ID = "qwatch.world.run-engine@1";
export const LEGACY_WORKFLOW_VERSION = "qwatch.workflow.legacy-bootstrap@1";
const CREATED_AT = "2026-08-12T00:00:00.000Z";

async function optional(read) {
  try { return await read(); }
  catch (error) { if (/^Unknown /.test(error?.message ?? "")) return null; throw error; }
}

export async function bootstrapRunEngine(store) {
  const workflow = validateLegacyBootstrapWorkflow(LEGACY_BOOTSTRAP_WORKFLOW);
  const workflowObject = await store.putObject({ bytes: `${JSON.stringify(workflow, null, 2)}\n`, mediaType: "application/json", createdAt: CREATED_AT, provenance: { kind: "workflow-definition", workflowVersion: LEGACY_WORKFLOW_VERSION, source: "spec-section-18.3" } });
  await store.publishCatalogVersion({ kind: "workflow", id: workflow.id, version: workflow.version, lifecycleState: "active", manifestObjectId: workflowObject.objectId, createdAt: CREATED_AT, metadata: { stepCount: workflow.steps.length, exactLegacyOrder: true, completedAndSkippedAreTerminal: true } });
  for (const step of workflow.steps) {
    const separator = step.capabilityVersion.lastIndexOf("@");
    const id = step.capabilityVersion.slice(0, separator);
    const version = step.capabilityVersion.slice(separator + 1);
    const phaseObject = await store.putObject({ bytes: `${JSON.stringify({ schemaVersion: "qwatch-capability-manifest-v1", id, version, workflow: LEGACY_WORKFLOW_VERSION, stepKey: step.key, inputs: step.inputs, outputs: step.outputs, skipGate: step.skipGate, checkpoint: step.checkpoint, implementation: "qwatch.compat.current-dao-orchestrator@1" }, null, 2)}\n`, mediaType: "application/json", createdAt: CREATED_AT, provenance: { kind: "legacy-phase-capability", stepKey: step.key } });
    await store.publishCatalogVersion({ kind: "capability", id, version, lifecycleState: "active", manifestObjectId: phaseObject.objectId, createdAt: CREATED_AT, metadata: { workflow: LEGACY_WORKFLOW_VERSION, stepKey: step.key, compatibilityImplementation: true } });
  }
  const engineObject = await store.putObject({ bytes: `${JSON.stringify({ schemaVersion: "qwatch-capability-manifest-v1", id: "kernel.run-engine", version: "1", records: ["WorkflowRun", "StepRun", "CapabilityRun"], transitionLedger: "qwatch_core.run_transitions", events: true, workflowAgnostic: true, scheduling: "kernel.scheduler@1 (M8B)" }, null, 2)}\n`, mediaType: "application/json", createdAt: CREATED_AT, provenance: { kind: "kernel-run-engine" } });
  await store.publishCatalogVersion({ kind: "capability", id: "kernel.run-engine", version: "1", lifecycleState: "active", manifestObjectId: engineObject.objectId, createdAt: CREATED_AT, metadata: { generic: true, schedulerCutover: "M8B" } });
  const parent = await store.getWorldRevision(REPOSITORY_RUNNER_WORLD_ID);
  let world = await optional(() => store.getWorldRevision(RUN_ENGINE_WORLD_ID));
  let created = false;
  if (!world) {
    world = await store.createWorldRevision({ ...parent, worldRevisionId: RUN_ENGINE_WORLD_ID, parentWorldRevisionId: REPOSITORY_RUNNER_WORLD_ID, capabilityBindings: { ...parent.capabilityBindings, runEngine: { id: "kernel.run-engine", version: "1" } }, workflowBindings: { ...parent.workflowBindings, legacyBootstrap: { id: workflow.id, version: workflow.version } }, createdAt: CREATED_AT });
    created = true;
  }
  const active = await store.getActiveWorld({ kind: "installation" });
  let activated = false;
  if (active?.worldRevisionId === REPOSITORY_RUNNER_WORLD_ID) {
    await store.setActiveWorld({ scope: { kind: "installation" }, worldRevisionId: RUN_ENGINE_WORLD_ID, expectedCurrent: REPOSITORY_RUNNER_WORLD_ID, changedAt: CREATED_AT, actor: { kind: "migration", milestone: "M8A" } });
    activated = true;
  }
  if (created) await store.appendEvent({ eventId: "bootstrap-run-engine-world-created", eventType: "world.revision.created", scope: { kind: "installation" }, worldRevisionId: RUN_ENGINE_WORLD_ID, actor: { kind: "migration", milestone: "M8A" }, correlationId: "bootstrap-run-engine", occurredAt: CREATED_AT, recordedAt: CREATED_AT });
  if (activated) await store.appendEvent({ eventId: "bootstrap-run-engine-world-activated", eventType: "world.revision.activated", scope: { kind: "installation" }, worldRevisionId: RUN_ENGINE_WORLD_ID, actor: { kind: "migration", milestone: "M8A" }, correlationId: "bootstrap-run-engine", causationId: created ? "bootstrap-run-engine-world-created" : null, occurredAt: CREATED_AT, recordedAt: CREATED_AT });
  return { world, workflow, workflowObjectId: workflowObject.objectId, created, activated };
}
