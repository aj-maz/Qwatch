import { createHash } from "node:crypto";

const TERMINAL_STATUSES = new Set(["completed", "interrupted", "failed", "escalated"]);
const MODEL_TIERS = new Set(["sol", "terra", "luna"]);
const EFFORTS = new Set(["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"]);

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalize(value[key])]));
}

function canonicalJson(value, pretty = false) {
  return `${JSON.stringify(canonicalize(value), null, pretty ? 2 : undefined)}${pretty ? "\n" : ""}`;
}

function requiredString(value, name, max = 512) {
  if (typeof value !== "string" || !value || value.length > max || /[\0\r\n]/.test(value)) throw new Error(`Invalid AgentRun ${name}`);
  return value;
}

function validScope(scope) {
  if (scope?.kind === "installation" && (scope.id === undefined || scope.id === null)) return { kind: "installation" };
  if (["dao", "case", "run"].includes(scope?.kind) && typeof scope.id === "string" && scope.id && scope.id.length <= 512) return { kind: scope.kind, id: scope.id };
  throw new Error("Invalid AgentRun scope");
}

function jsonValue(value, name) {
  try {
    JSON.stringify(value);
  } catch {
    throw new Error(`Invalid AgentRun ${name}`);
  }
  return value;
}

function isoTimestamp(value, name) {
  const timestamp = new Date(value);
  if (!Number.isFinite(timestamp.getTime())) throw new Error(`Invalid AgentRun ${name}`);
  return timestamp.toISOString();
}

function safeArray(value, name) {
  if (!Array.isArray(value)) throw new Error(`Invalid AgentRun ${name}`);
  return jsonValue(value, name);
}

function safeObject(value, name) {
  if (!value || Array.isArray(value) || typeof value !== "object") throw new Error(`Invalid AgentRun ${name}`);
  return jsonValue(value, name);
}

function numericObject(value, name) {
  const walk = (entry) => {
    if (Number.isFinite(entry) && entry >= 0) return entry;
    if (!entry || Array.isArray(entry) || typeof entry !== "object") throw new Error(`Invalid AgentRun ${name}`);
    return Object.fromEntries(Object.entries(entry).map(([key, nested]) => [key, walk(nested)]));
  };
  return walk(value);
}

function boundedToolLineage(value) {
  const entries = safeArray(value ?? [], "toolLineage");
  if (entries.length > 10_000) throw new Error("Invalid AgentRun toolLineage");
  const allowed = new Set(["itemId", "type", "server", "tool", "status", "durationMs"]);
  return entries.map((entry) => {
    if (!entry || Array.isArray(entry) || typeof entry !== "object" || Object.keys(entry).some((key) => !allowed.has(key))) throw new Error("Invalid AgentRun toolLineage");
    return entry;
  });
}

export function validateAgentRunUpdate(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Invalid AgentRun update");
  const action = input.action;
  const agentRunId = requiredString(input.agentRunId, "agentRunId");
  if (action === "start") {
    const modelTier = requiredString(input.modelTier, "modelTier", 32);
    const reasoningEffort = requiredString(input.reasoningEffort, "reasoningEffort", 32);
    if (!MODEL_TIERS.has(modelTier)) throw new Error("Invalid AgentRun modelTier");
    if (!EFFORTS.has(reasoningEffort)) throw new Error("Invalid AgentRun reasoningEffort");
    return {
      action,
      agentRunId,
      parentAgentRunId: input.parentAgentRunId == null ? null : requiredString(input.parentAgentRunId, "parentAgentRunId"),
      rootAgentRunId: requiredString(input.rootAgentRunId ?? agentRunId, "rootAgentRunId"),
      correlationId: requiredString(input.correlationId, "correlationId"),
      taskKind: requiredString(input.taskKind, "taskKind"),
      profileVersion: requiredString(input.profileVersion, "profileVersion"),
      modelTier,
      resolvedModel: requiredString(input.resolvedModel, "resolvedModel"),
      reasoningEffort,
      scope: validScope(input.scope),
      input: jsonValue(input.input ?? null, "input"),
      startedAt: isoTimestamp(input.startedAt, "startedAt"),
    };
  }
  if (action === "finish") {
    const status = requiredString(input.status, "status", 32);
    if (!TERMINAL_STATUSES.has(status)) throw new Error("Invalid AgentRun terminal status");
    if (!Number.isSafeInteger(input.durationMs) || input.durationMs < 0) throw new Error("Invalid AgentRun durationMs");
    if (status === "completed" && input.output === undefined) throw new Error("Invalid AgentRun completed output");
    if (status !== "completed" && (!input.error || typeof input.error !== "object" || Array.isArray(input.error))) throw new Error("Invalid AgentRun terminal error");
    const turnIds = safeArray(input.turnIds ?? [], "turnIds").map((value) => requiredString(value, "turnId"));
    if (turnIds.length > 100) throw new Error("Invalid AgentRun turnIds");
    return {
      action,
      agentRunId,
      status,
      resolvedModel: requiredString(input.resolvedModel, "resolvedModel"),
      threadId: input.threadId == null ? null : requiredString(input.threadId, "threadId"),
      turnIds,
      output: input.output === undefined ? null : jsonValue(input.output, "output"),
      error: input.error == null ? null : safeObject(input.error, "error"),
      toolLineage: boundedToolLineage(input.toolLineage),
      tokenUsage: numericObject(input.tokenUsage ?? {}, "tokenUsage"),
      durationMs: input.durationMs,
      completedAt: isoTimestamp(input.completedAt, "completedAt"),
    };
  }
  throw new Error("Invalid AgentRun action");
}

async function appendEventOnce(store, input) {
  const existing = await store.pool.query("SELECT event_id FROM qwatch_core.events WHERE event_id=$1", [input.eventId]);
  if (existing.rowCount) return { eventId: input.eventId, alreadyRecorded: true };
  try {
    return await store.appendEvent(input);
  } catch (error) {
    const raced = await store.pool.query("SELECT event_id FROM qwatch_core.events WHERE event_id=$1", [input.eventId]);
    if (raced.rowCount) return { eventId: input.eventId, alreadyRecorded: true };
    throw error;
  }
}

function rowResult(row) {
  return {
    agentRunId: row.agent_run_id,
    status: row.status,
    worldRevisionId: row.world_revision_id,
    inputObjectId: row.input_object_id,
    outputObjectId: row.output_object_id,
    errorObjectId: row.error_object_id,
  };
}

function assertStartMatches(row, input, inputObjectId) {
  const scopeId = input.scope.kind === "installation" ? null : input.scope.id;
  if (row.parent_agent_run_id !== input.parentAgentRunId || row.root_agent_run_id !== input.rootAgentRunId || row.correlation_id !== input.correlationId || row.task_kind !== input.taskKind || row.profile_version !== input.profileVersion || row.model_tier !== input.modelTier || row.requested_model !== input.resolvedModel || row.reasoning_effort !== input.reasoningEffort || row.scope_kind !== input.scope.kind || row.scope_id !== scopeId || row.input_object_id !== inputObjectId || new Date(row.started_at).toISOString() !== input.startedAt) throw new Error(`Conflicting AgentRun start: ${input.agentRunId}`);
}

function terminalMatches(row, input, outputObjectId, errorObjectId) {
  return row.status === input.status
    && row.resolved_model === input.resolvedModel
    && row.thread_id === input.threadId
    && canonicalJson(row.turn_ids) === canonicalJson(input.turnIds)
    && row.output_object_id === outputObjectId
    && row.error_object_id === errorObjectId
    && canonicalJson(row.tool_lineage) === canonicalJson(input.toolLineage)
    && canonicalJson(row.token_usage) === canonicalJson(input.tokenUsage)
    && Number(row.duration_ms) === input.durationMs
    && new Date(row.completed_at).toISOString() === input.completedAt;
}

export async function recordAgentRunUpdate(store, rawInput) {
  const input = validateAgentRunUpdate(rawInput);
  if (input.action === "start") {
    const inputBytes = canonicalJson({ schemaVersion: "qwatch-agent-run-input-v1", taskKind: input.taskKind, input: input.input }, true);
    const expectedInputObjectId = `sha256:${sha256(inputBytes)}`;
    const existing = await store.pool.query("SELECT * FROM qwatch_core.agent_runs WHERE agent_run_id=$1", [input.agentRunId]);
    if (existing.rowCount) {
      const row = existing.rows[0];
      assertStartMatches(row, input, expectedInputObjectId);
      return { ...rowResult(row), alreadyRecorded: true };
    }
    const active = await store.getActiveWorld(input.scope) ?? await store.getActiveWorld({ kind: "installation" });
    if (!active) throw new Error("No active World for AgentRun scope");
    const inputObject = await store.putObject({
      bytes: inputBytes,
      mediaType: "application/json",
      createdAt: input.startedAt,
      createdByRunId: input.agentRunId,
      provenance: { kind: "agent-run-input", agentRunId: input.agentRunId },
    });
    const eventId = `agent-run-${sha256(`${input.agentRunId}\0start`).slice(0, 40)}`;
    await appendEventOnce(store, {
      eventId,
      eventType: "agent.run.started",
      scope: input.scope,
      worldRevisionId: active.worldRevisionId,
      actor: { kind: "agent-broker", profileVersion: input.profileVersion },
      correlationId: input.correlationId,
      payloadObjectId: inputObject.objectId,
      occurredAt: input.startedAt,
      recordedAt: input.startedAt,
      provenance: { adapter: "kernel.agent-broker@1", agentRunId: input.agentRunId },
    });
    const scopeId = input.scope.kind === "installation" ? null : input.scope.id;
    const inserted = await store.pool.query(
      `INSERT INTO qwatch_core.agent_runs(agent_run_id,parent_agent_run_id,root_agent_run_id,correlation_id,task_kind,profile_version,model_tier,requested_model,resolved_model,reasoning_effort,world_revision_id,scope_kind,scope_id,input_object_id,status,started_at)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$8,$9,$10,$11,$12,$13,'running',$14)
       ON CONFLICT(agent_run_id) DO NOTHING RETURNING *`,
      [input.agentRunId, input.parentAgentRunId, input.rootAgentRunId, input.correlationId, input.taskKind, input.profileVersion, input.modelTier, input.resolvedModel, input.reasoningEffort, active.worldRevisionId, input.scope.kind, scopeId, inputObject.objectId, input.startedAt],
    );
    const row = inserted.rowCount ? inserted.rows[0] : (await store.pool.query("SELECT * FROM qwatch_core.agent_runs WHERE agent_run_id=$1", [input.agentRunId])).rows[0];
    assertStartMatches(row, input, inputObject.objectId);
    return { ...rowResult(row), alreadyRecorded: !inserted.rowCount, eventId };
  }

  const existing = await store.pool.query("SELECT * FROM qwatch_core.agent_runs WHERE agent_run_id=$1", [input.agentRunId]);
  if (!existing.rowCount) throw new Error(`Unknown AgentRun: ${input.agentRunId}`);
  const before = existing.rows[0];
  const outputObject = input.output === null ? null : await store.putObject({
    bytes: canonicalJson({ schemaVersion: "qwatch-agent-run-output-v1", output: input.output }, true),
    mediaType: "application/json",
    createdAt: input.completedAt,
    createdByRunId: input.agentRunId,
    provenance: { kind: "agent-run-output", agentRunId: input.agentRunId },
  });
  const errorObject = input.error === null ? null : await store.putObject({
    bytes: canonicalJson({ schemaVersion: "qwatch-agent-run-error-v1", error: input.error }, true),
    mediaType: "application/json",
    createdAt: input.completedAt,
    createdByRunId: input.agentRunId,
    provenance: { kind: "agent-run-error", agentRunId: input.agentRunId },
  });
  if (before.status !== "running") {
    if (!terminalMatches(before, input, outputObject?.objectId ?? null, errorObject?.objectId ?? null)) throw new Error(`Conflicting terminal AgentRun update: ${input.agentRunId}`);
    return { ...rowResult(before), alreadyRecorded: true };
  }
  const lifecycleObject = await store.putObject({
    bytes: canonicalJson({ schemaVersion: "qwatch-agent-run-completion-v1", status: input.status, threadId: input.threadId, turnIds: input.turnIds, outputObjectId: outputObject?.objectId ?? null, errorObjectId: errorObject?.objectId ?? null, toolLineage: input.toolLineage, tokenUsage: input.tokenUsage, durationMs: input.durationMs }, true),
    mediaType: "application/json",
    createdAt: input.completedAt,
    createdByRunId: input.agentRunId,
    provenance: { kind: "agent-run-completion", agentRunId: input.agentRunId },
  });
  const eventId = `agent-run-${sha256(`${input.agentRunId}\0${input.status}\0${input.completedAt}`).slice(0, 40)}`;
  const scope = before.scope_kind === "installation" ? { kind: "installation" } : { kind: before.scope_kind, id: before.scope_id };
  await appendEventOnce(store, {
    eventId,
    eventType: `agent.run.${input.status}`,
    scope,
    worldRevisionId: before.world_revision_id,
    actor: { kind: "agent-broker", profileVersion: before.profile_version },
    correlationId: before.correlation_id,
    payloadObjectId: lifecycleObject.objectId,
    occurredAt: input.completedAt,
    recordedAt: input.completedAt,
    provenance: { adapter: "kernel.agent-broker@1", agentRunId: input.agentRunId },
  });
  const updated = await store.pool.query(
    `UPDATE qwatch_core.agent_runs SET thread_id=$2,turn_ids=$3,output_object_id=$4,error_object_id=$5,tool_lineage=$6,token_usage=$7,duration_ms=$8,status=$9,completed_at=$10,resolved_model=$11
     WHERE agent_run_id=$1 AND status='running' RETURNING *`,
    [input.agentRunId, input.threadId, JSON.stringify(input.turnIds), outputObject?.objectId ?? null, errorObject?.objectId ?? null, JSON.stringify(input.toolLineage), JSON.stringify(input.tokenUsage), input.durationMs, input.status, input.completedAt, input.resolvedModel],
  );
  const row = updated.rowCount ? updated.rows[0] : (await store.pool.query("SELECT * FROM qwatch_core.agent_runs WHERE agent_run_id=$1", [input.agentRunId])).rows[0];
  if (!terminalMatches(row, input, outputObject?.objectId ?? null, errorObject?.objectId ?? null)) throw new Error(`Conflicting terminal AgentRun update: ${input.agentRunId}`);
  return { ...rowResult(row), alreadyRecorded: !updated.rowCount, eventId };
}
