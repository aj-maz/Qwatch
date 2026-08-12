import { createHash, randomUUID } from "node:crypto";

export const WORKFLOW_TRANSITIONS = Object.freeze({ queued: ["waiting_dependency", "running", "failed", "cancelled"], waiting_dependency: ["queued", "running", "failed", "cancelled"], running: ["waiting_agent", "waiting_input", "completed", "partial", "failed", "cancelled"], waiting_agent: ["running", "failed", "cancelled"], waiting_input: ["running", "failed", "cancelled"], completed: [], partial: [], failed: [], cancelled: [] });
export const STEP_TRANSITIONS = Object.freeze({ pending: ["ready", "skipped", "cancelled"], ready: ["running", "skipped", "cancelled"], running: ["completed", "skipped", "failed", "cancelled"], completed: [], skipped: [], failed: [], cancelled: [] });
export const CAPABILITY_TRANSITIONS = Object.freeze({ queued: ["running", "failed", "cancelled"], running: ["completed", "failed", "cancelled"], completed: [], failed: [], cancelled: [] });

const TERMINAL = Object.freeze({ workflow: new Set(["completed", "partial", "failed", "cancelled"]), step: new Set(["completed", "skipped", "failed", "cancelled"]), capability: new Set(["completed", "failed", "cancelled"]) });
const TRANSITIONS = Object.freeze({ workflow: WORKFLOW_TRANSITIONS, step: STEP_TRANSITIONS, capability: CAPABILITY_TRANSITIONS });

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalize(value[key])]));
}

function canonicalJson(value) { return `${JSON.stringify(canonicalize(value), null, 2)}\n`; }
function sha256(value) { return createHash("sha256").update(value).digest("hex"); }

export function assertRunTransition(kind, fromStatus, toStatus) {
  const transitions = TRANSITIONS[kind];
  if (!transitions || !Object.hasOwn(transitions, fromStatus) || !transitions[fromStatus].includes(toStatus)) throw new Error(`Invalid ${kind} transition: ${fromStatus} -> ${toStatus}`);
  return true;
}

function scopeColumns(scope) {
  if (scope?.kind === "installation") return ["installation", null];
  if (!scope || !["dao", "case", "run"].includes(scope.kind) || typeof scope.id !== "string" || !scope.id) throw new Error("Invalid WorkflowRun scope");
  return [scope.kind, scope.id];
}

function splitReference(reference, label) {
  if (typeof reference !== "string" || !reference.includes("@")) throw new Error(`${label} must be a versioned reference`);
  const index = reference.lastIndexOf("@");
  return { id: reference.slice(0, index), version: reference.slice(index + 1) };
}

function checkId(value, label) {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{5,191}$/.test(value)) throw new Error(`Invalid ${label}`);
  return value;
}

export class PostgresRunEngine {
  constructor({ store }) { this.store = store; this.pool = store.pool; }

  async recordTransition({ kind, entityId, runId, worldRevisionId, scope, fromStatus, toStatus, details = {}, recordedAt = new Date().toISOString(), eventType = `${kind}.run.${toStatus}` }) {
    const payload = await this.store.putObject({ bytes: canonicalJson({ schemaVersion: "qwatch-run-transition-v1", entityKind: kind, entityId, fromStatus, toStatus, ...details }), mediaType: "application/json", provenance: { kind: "run-transition", entityKind: kind, entityId } });
    const event = await this.store.appendEvent({ eventType, scope, worldRevisionId, actor: { kind: "kernel", id: "kernel.run-engine@1" }, correlationId: runId, payloadObjectId: payload.objectId, occurredAt: recordedAt, recordedAt, provenance: { runEngine: "kernel.run-engine@1" } });
    await this.pool.query("INSERT INTO qwatch_core.run_transitions(transition_id,entity_kind,entity_id,from_status,to_status,event_id,payload_object_id,recorded_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)", [`run-transition-${randomUUID()}`, kind, entityId, fromStatus, toStatus, event.eventId, payload.objectId, recordedAt]);
    return event;
  }

  async validateObjects(objectIds) {
    if (!Array.isArray(objectIds) || objectIds.length > 1000 || objectIds.some((id) => typeof id !== "string")) throw new Error("Run object references must be a bounded string array");
    for (const objectId of objectIds) await this.store.getObjectMetadata(objectId);
  }

  async createWorkflowRun(input) {
    const runId = checkId(input.runId ?? `workflow-run-${randomUUID()}`, "WorkflowRun ID");
    const workflow = splitReference(input.workflowVersion, "workflowVersion");
    await this.store.getCatalogVersion("workflow", workflow.id, workflow.version);
    await this.store.getWorldRevision(input.worldRevisionId);
    await this.store.getObjectMetadata(input.objectiveObjectId);
    const [scopeKind, scopeId] = scopeColumns(input.scope);
    const createdAt = input.createdAt ?? new Date().toISOString();
    const result = await this.pool.query("INSERT INTO qwatch_core.workflow_runs(run_id,workflow_version,world_revision_id,scope_kind,scope_id,objective_object_id,parent_run_id,status,input_bindings,output_bindings,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,'queued',$8,'{}',$9) RETURNING *", [runId, input.workflowVersion, input.worldRevisionId, scopeKind, scopeId, input.objectiveObjectId, input.parentRunId ?? null, JSON.stringify(input.inputBindings ?? {}), createdAt]);
    await this.recordTransition({ kind: "workflow", entityId: runId, runId, worldRevisionId: input.worldRevisionId, scope: input.scope, fromStatus: null, toStatus: "queued", recordedAt: createdAt });
    return result.rows[0];
  }

  async createStepRun(input) {
    const stepRunId = checkId(input.stepRunId ?? `step-run-${randomUUID()}`, "StepRun ID");
    const run = (await this.pool.query("SELECT * FROM qwatch_core.workflow_runs WHERE run_id=$1", [input.runId])).rows[0];
    if (!run) throw new Error(`Unknown WorkflowRun: ${input.runId}`);
    await this.validateObjects(input.inputObjectIds ?? []);
    const capability = splitReference(input.capabilityVersion, "capabilityVersion");
    await this.store.getCatalogVersion("capability", capability.id, capability.version);
    const inputObjectIds = input.inputObjectIds ?? [];
    const inputHash = input.inputHash ?? sha256(canonicalJson({ stepKey: input.stepKey, capabilityVersion: input.capabilityVersion, inputObjectIds }));
    if (!/^[0-9a-f]{64}$/.test(inputHash)) throw new Error("Invalid StepRun input hash");
    const createdAt = input.createdAt ?? new Date().toISOString();
    const result = await this.pool.query("INSERT INTO qwatch_core.step_runs(step_run_id,run_id,step_key,capability_version,image_digest,input_object_ids,input_hash,attempt,status,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'pending',$9) RETURNING *", [stepRunId, input.runId, input.stepKey, input.capabilityVersion, input.imageDigest ?? null, JSON.stringify(inputObjectIds), inputHash, input.attempt ?? 1, createdAt]);
    const scope = run.scope_kind === "installation" ? { kind: "installation" } : { kind: run.scope_kind, id: run.scope_id };
    await this.recordTransition({ kind: "step", entityId: stepRunId, runId: input.runId, worldRevisionId: run.world_revision_id, scope, fromStatus: null, toStatus: "pending", recordedAt: createdAt, details: { stepKey: input.stepKey, attempt: input.attempt ?? 1 } });
    return result.rows[0];
  }

  async createCapabilityRun(input) {
    const capabilityRunId = checkId(input.capabilityRunId ?? `capability-run-${randomUUID()}`, "CapabilityRun ID");
    const run = (await this.pool.query("SELECT * FROM qwatch_core.workflow_runs WHERE run_id=$1", [input.invokingRunId])).rows[0];
    if (!run) throw new Error(`Unknown WorkflowRun: ${input.invokingRunId}`);
    const capability = splitReference(input.capabilityVersion, "capabilityVersion");
    await this.store.getCatalogVersion("capability", capability.id, capability.version);
    await this.store.getObjectMetadata(input.requestObjectId);
    const createdAt = input.createdAt ?? new Date().toISOString();
    const result = await this.pool.query("INSERT INTO qwatch_core.capability_runs(capability_run_id,invoking_run_id,invoking_agent_run_id,capability_version,tool_alias,request_object_id,status,created_at) VALUES($1,$2,$3,$4,$5,$6,'queued',$7) RETURNING *", [capabilityRunId, input.invokingRunId, input.invokingAgentRunId ?? null, input.capabilityVersion, input.toolAlias ?? null, input.requestObjectId, createdAt]);
    const scope = run.scope_kind === "installation" ? { kind: "installation" } : { kind: run.scope_kind, id: run.scope_id };
    await this.recordTransition({ kind: "capability", entityId: capabilityRunId, runId: input.invokingRunId, worldRevisionId: run.world_revision_id, scope, fromStatus: null, toStatus: "queued", recordedAt: createdAt, eventType: "capability.run.requested" });
    return result.rows[0];
  }

  async transitionWorkflow(runId, toStatus, update = {}) {
    const row = (await this.pool.query("SELECT * FROM qwatch_core.workflow_runs WHERE run_id=$1", [runId])).rows[0];
    if (!row) throw new Error(`Unknown WorkflowRun: ${runId}`);
    assertRunTransition("workflow", row.status, toStatus);
    const timestamp = update.recordedAt ?? new Date().toISOString();
    const terminal = TERMINAL.workflow.has(toStatus);
    const result = await this.pool.query("UPDATE qwatch_core.workflow_runs SET status=$2,output_bindings=$3,started_at=CASE WHEN $2='running' THEN COALESCE(started_at,$4) ELSE started_at END,completed_at=CASE WHEN $5 THEN $4 ELSE NULL END WHERE run_id=$1 RETURNING *", [runId, toStatus, JSON.stringify(update.outputBindings ?? row.output_bindings), timestamp, terminal]);
    const scope = row.scope_kind === "installation" ? { kind: "installation" } : { kind: row.scope_kind, id: row.scope_id };
    await this.recordTransition({ kind: "workflow", entityId: runId, runId, worldRevisionId: row.world_revision_id, scope, fromStatus: row.status, toStatus, recordedAt: timestamp, details: { outputBindings: update.outputBindings ?? row.output_bindings } });
    return result.rows[0];
  }

  async transitionStep(stepRunId, toStatus, update = {}) {
    const row = (await this.pool.query("SELECT s.*,w.world_revision_id,w.scope_kind,w.scope_id FROM qwatch_core.step_runs s JOIN qwatch_core.workflow_runs w USING(run_id) WHERE step_run_id=$1", [stepRunId])).rows[0];
    if (!row) throw new Error(`Unknown StepRun: ${stepRunId}`);
    assertRunTransition("step", row.status, toStatus);
    await this.validateObjects(update.outputObjectIds ?? []);
    if (update.errorObjectId) await this.store.getObjectMetadata(update.errorObjectId);
    if (toStatus === "completed" && !(update.outputObjectIds?.length)) throw new Error("Completed StepRun requires immutable output objects");
    if (toStatus === "failed" && !update.errorObjectId) throw new Error("Failed StepRun requires an error object");
    const timestamp = update.recordedAt ?? new Date().toISOString();
    const result = await this.pool.query("UPDATE qwatch_core.step_runs SET status=$2,output_object_ids=$3,error_object_id=$4,started_at=CASE WHEN $2='running' THEN COALESCE(started_at,$5) ELSE started_at END,completed_at=CASE WHEN $6 THEN $5 ELSE NULL END WHERE step_run_id=$1 RETURNING *", [stepRunId, toStatus, JSON.stringify(update.outputObjectIds ?? []), update.errorObjectId ?? null, timestamp, TERMINAL.step.has(toStatus)]);
    const scope = row.scope_kind === "installation" ? { kind: "installation" } : { kind: row.scope_kind, id: row.scope_id };
    await this.recordTransition({ kind: "step", entityId: stepRunId, runId: row.run_id, worldRevisionId: row.world_revision_id, scope, fromStatus: row.status, toStatus, recordedAt: timestamp, details: { stepKey: row.step_key, attempt: row.attempt, outputObjectIds: update.outputObjectIds ?? [], errorObjectId: update.errorObjectId ?? null } });
    return result.rows[0];
  }

  async transitionCapability(capabilityRunId, toStatus, update = {}) {
    const row = (await this.pool.query("SELECT c.*,w.world_revision_id,w.scope_kind,w.scope_id FROM qwatch_core.capability_runs c JOIN qwatch_core.workflow_runs w ON w.run_id=c.invoking_run_id WHERE capability_run_id=$1", [capabilityRunId])).rows[0];
    if (!row) throw new Error(`Unknown CapabilityRun: ${capabilityRunId}`);
    assertRunTransition("capability", row.status, toStatus);
    if (update.resultObjectId) await this.store.getObjectMetadata(update.resultObjectId);
    if (update.errorObjectId) await this.store.getObjectMetadata(update.errorObjectId);
    if (toStatus === "completed" && !update.resultObjectId) throw new Error("Completed CapabilityRun requires a result object");
    if (toStatus === "failed" && !update.errorObjectId) throw new Error("Failed CapabilityRun requires an error object");
    const timestamp = update.recordedAt ?? new Date().toISOString();
    const result = await this.pool.query("UPDATE qwatch_core.capability_runs SET status=$2,result_object_id=$3,error_object_id=$4,started_at=CASE WHEN $2='running' THEN COALESCE(started_at,$5) ELSE started_at END,completed_at=CASE WHEN $6 THEN $5 ELSE NULL END WHERE capability_run_id=$1 RETURNING *", [capabilityRunId, toStatus, update.resultObjectId ?? null, update.errorObjectId ?? null, timestamp, TERMINAL.capability.has(toStatus)]);
    const scope = row.scope_kind === "installation" ? { kind: "installation" } : { kind: row.scope_kind, id: row.scope_id };
    await this.recordTransition({ kind: "capability", entityId: capabilityRunId, runId: row.invoking_run_id, worldRevisionId: row.world_revision_id, scope, fromStatus: row.status, toStatus, recordedAt: timestamp, details: { resultObjectId: update.resultObjectId ?? null, errorObjectId: update.errorObjectId ?? null } });
    return result.rows[0];
  }
}
