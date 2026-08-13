import { createHash, randomUUID } from "node:crypto";

import { COMPATIBILITY_TOOL_CATALOG } from "./bootstrap-tool-catalog.mjs";

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalize(value[key])]));
}

function canonicalJson(value) {
  return `${JSON.stringify(canonicalize(value), null, 2)}\n`;
}

function catalogRef(reference) {
  const separator = reference.lastIndexOf("@");
  if (separator < 1 || separator === reference.length - 1) throw new Error(`Invalid tool catalog reference: ${reference}`);
  return { id: reference.slice(0, separator), version: reference.slice(separator + 1) };
}

function scopeFromRow(row) {
  return row.scope_kind === "installation" ? { kind: "installation" } : { kind: row.scope_kind, id: row.scope_id };
}

function validateSchema(schema, value, path = "arguments") {
  if (schema.type === "object") {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${path} must be an object`);
    const properties = schema.properties ?? {};
    for (const required of schema.required ?? []) if (value[required] === undefined) throw new Error(`${path}.${required} is required`);
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) if (!(key in properties)) throw new Error(`${path}.${key} is not allowed`);
    }
    for (const [key, nested] of Object.entries(value)) if (properties[key]) validateSchema(properties[key], nested, `${path}.${key}`);
  } else if (schema.type === "array") {
    if (!Array.isArray(value)) throw new Error(`${path} must be an array`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) throw new Error(`${path} exceeds maxItems`);
    for (let index = 0; index < value.length; index += 1) validateSchema(schema.items ?? {}, value[index], `${path}[${index}]`);
  } else if (schema.type === "string") {
    if (typeof value !== "string") throw new Error(`${path} must be a string`);
    if (schema.minLength !== undefined && value.length < schema.minLength) throw new Error(`${path} is too short`);
    if (schema.maxLength !== undefined && value.length > schema.maxLength) throw new Error(`${path} is too long`);
  } else if (schema.type === "integer") {
    if (!Number.isSafeInteger(value)) throw new Error(`${path} must be an integer`);
    if (schema.minimum !== undefined && value < schema.minimum) throw new Error(`${path} is below minimum`);
    if (schema.maximum !== undefined && value > schema.maximum) throw new Error(`${path} exceeds maximum`);
  } else if (schema.type === "boolean" && typeof value !== "boolean") {
    throw new Error(`${path} must be a boolean`);
  }
  if (schema.enum && !schema.enum.includes(value)) throw new Error(`${path} is not an allowed value`);
  return value;
}

async function defaultResolveAgentRun(store, { agentRunId, runId, requireRunning }) {
  let result;
  if (agentRunId) {
    result = await store.pool.query("SELECT * FROM qwatch_core.agent_runs WHERE agent_run_id=$1", [agentRunId]);
  } else if (runId) {
    result = await store.pool.query("SELECT * FROM qwatch_core.agent_runs WHERE scope_kind='run' AND scope_id=$1 AND status='running' ORDER BY started_at DESC LIMIT 2", [runId]);
  } else {
    throw new Error("AgentRun context is required");
  }
  const row = result.rows[0];
  if (!row) throw new Error("AgentRun context was not found");
  if (!agentRunId && result.rows.length > 1) throw new Error("AgentRun context is ambiguous; an explicit scoped identity is required");
  if (requireRunning && row.status !== "running") throw new Error("Tool calls require a running AgentRun");
  return row;
}

export class WorldToolGateway {
  constructor({ store, downstreamCall, resolveAgentRun = (context) => defaultResolveAgentRun(store, context) }) {
    this.store = store;
    this.downstreamCall = downstreamCall;
    this.resolveAgentRun = resolveAgentRun;
  }

  async #worldFor({ agentRunId = null, runId = null, requireRunning = false } = {}) {
    if (agentRunId || runId) {
      const agentRun = await this.resolveAgentRun({ agentRunId, runId, requireRunning });
      return { agentRun, world: await this.store.getWorldRevision(agentRun.world_revision_id) };
    }
    const active = await this.store.getActiveWorld({ kind: "installation" });
    if (!active) throw new Error("No active installation World");
    return { agentRun: null, world: await this.store.getWorldRevision(active.worldRevisionId) };
  }

  async #catalogFor(world) {
    const reference = world.toolCatalogVersion ?? COMPATIBILITY_TOOL_CATALOG;
    const { id, version } = catalogRef(reference);
    const record = await this.store.getCatalogVersion("tool-catalog", id, version);
    const object = await this.store.getObject(record.manifestObjectId);
    const manifest = JSON.parse(object.bytes.toString("utf8"));
    if (manifest.schemaVersion !== "qwatch-tool-catalog-v1" || !Array.isArray(manifest.publicTools) || !Array.isArray(manifest.internalTools)) throw new Error("Invalid World tool catalog manifest");
    return { reference, manifest };
  }

  async catalog({ agentRunId = null, includeInternal = false } = {}) {
    const { world } = await this.#worldFor({ agentRunId });
    const { reference, manifest } = await this.#catalogFor(world);
    const tools = includeInternal ? [...manifest.publicTools, ...manifest.internalTools] : manifest.publicTools;
    return { worldRevisionId: world.worldRevisionId, toolCatalogVersion: reference, capabilities: tools.map(({ binding, ...definition }) => definition) };
  }

  async call({ agentRunId = null, name, arguments: args = {} }) {
    if (typeof name !== "string" || !name) throw new Error("Tool name is required");
    const runId = typeof args?.runId === "string" ? args.runId : null;
    const { agentRun, world } = await this.#worldFor({ agentRunId, runId, requireRunning: true });
    const { reference, manifest } = await this.#catalogFor(world);
    const tool = manifest.publicTools.find((entry) => entry.name === name);
    if (!tool) throw new Error(`Tool ${name} is not exposed by ${reference}`);
    validateSchema(tool.inputSchema, args);
    const binding = tool.binding;
    const pinned = world.capabilityBindings?.[`tool.${name}`];
    const legacyFallback = world.toolCatalogVersion == null && reference === COMPATIBILITY_TOOL_CATALOG;
    if (!legacyFallback && (!pinned || pinned.id !== binding.capabilityId || pinned.version !== binding.version)) throw new Error(`World binding mismatch for ${name}`);

    const toolRunId = `tool-run-${randomUUID()}`;
    const startedAt = new Date().toISOString();
    const scope = scopeFromRow(agentRun);
    const credentialScope = { worldRevisionId: world.worldRevisionId, agentRunId: agentRun.agent_run_id, capabilityId: binding.capabilityId, capabilityVersion: binding.version, operation: binding.operation, resources: runId ? [{ kind: "run", id: runId }] : [] };
    const requestObject = await this.store.putObject({ bytes: canonicalJson({ schemaVersion: "qwatch-tool-request-v1", toolRunId, alias: name, capability: `${binding.capabilityId}@${binding.version}`, operation: binding.operation, arguments: args }), mediaType: "application/json", createdAt: startedAt, createdByRunId: agentRun.agent_run_id, provenance: { kind: "tool-run-request", toolRunId } });
    await this.store.pool.query(
      "INSERT INTO qwatch_core.tool_runs(tool_run_id,invoking_agent_run_id,world_revision_id,tool_alias,capability_id,capability_version,operation,request_object_id,credential_scope,status,started_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'running',$10)",
      [toolRunId, agentRun.agent_run_id, world.worldRevisionId, name, binding.capabilityId, binding.version, binding.operation, requestObject.objectId, JSON.stringify(credentialScope), startedAt],
    );
    const requested = await this.store.appendEvent({ eventType: "tool.run.requested", scope, worldRevisionId: world.worldRevisionId, actor: { kind: "agent-run", agentRunId: agentRun.agent_run_id }, correlationId: agentRun.correlation_id, payloadObjectId: requestObject.objectId, occurredAt: startedAt, recordedAt: startedAt, provenance: { gateway: "kernel.world-tool-gateway@1", toolRunId, capability: `${binding.capabilityId}@${binding.version}` } });

    try {
      const result = await this.downstreamCall({ name, arguments: args, toolRunId, credentialScope, binding, imageDigest: world.imageDigests?.[binding.capabilityId] ?? null });
      if (!result || typeof result !== "object" || result.toolRunId !== toolRunId || result.capability !== name || result.status !== "completed") throw new Error("Legacy capability adapter returned an invalid envelope");
      const completedAt = new Date().toISOString();
      const resultObject = await this.store.putObject({ bytes: canonicalJson({ schemaVersion: "qwatch-tool-result-v1", envelope: result }), mediaType: "application/json", createdAt: completedAt, createdByRunId: agentRun.agent_run_id, provenance: { kind: "tool-run-result", toolRunId } });
      await this.store.pool.query("UPDATE qwatch_core.tool_runs SET status='completed',result_object_id=$2,completed_at=$3 WHERE tool_run_id=$1 AND status='running'", [toolRunId, resultObject.objectId, completedAt]);
      await this.store.appendEvent({ eventType: "tool.run.completed", scope, worldRevisionId: world.worldRevisionId, actor: { kind: "capability", capabilityId: binding.capabilityId, version: binding.version }, correlationId: agentRun.correlation_id, causationId: requested.eventId, payloadObjectId: resultObject.objectId, occurredAt: completedAt, recordedAt: completedAt, provenance: { gateway: "kernel.world-tool-gateway@1", toolRunId, operation: binding.operation } });
      return result;
    } catch (error) {
      const completedAt = new Date().toISOString();
      const message = error instanceof Error ? error.message : String(error ?? "Unknown tool failure");
      const errorObject = await this.store.putObject({ bytes: canonicalJson({ schemaVersion: "qwatch-tool-error-v1", classification: "capability_failure", messageHash: sha256(message) }), mediaType: "application/json", createdAt: completedAt, createdByRunId: agentRun.agent_run_id, provenance: { kind: "tool-run-error", toolRunId } });
      await this.store.pool.query("UPDATE qwatch_core.tool_runs SET status='failed',error_object_id=$2,completed_at=$3 WHERE tool_run_id=$1 AND status='running'", [toolRunId, errorObject.objectId, completedAt]);
      await this.store.appendEvent({ eventType: "tool.run.failed", scope, worldRevisionId: world.worldRevisionId, actor: { kind: "capability", capabilityId: binding.capabilityId, version: binding.version }, correlationId: agentRun.correlation_id, causationId: requested.eventId, payloadObjectId: errorObject.objectId, occurredAt: completedAt, recordedAt: completedAt, provenance: { gateway: "kernel.world-tool-gateway@1", toolRunId, operation: binding.operation } });
      throw error;
    }
  }
}

export function createLegacyCapabilityAdapter({ baseUrl, token, fetchImpl = fetch }) {
  if (!baseUrl || !token) throw new Error("Legacy capability adapter URL and token are required");
  return async ({ name, arguments: args, toolRunId }) => {
    const timeoutMs = name === "rpc_provider_register" || name === "rpc_provider_register_public" ? 45_000 : 30 * 60_000;
    const response = await fetchImpl(baseUrl, { method: "POST", headers: { "content-type": "application/json", "x-qwatch-internal-token": token }, body: JSON.stringify({ name, arguments: args, toolRunId }), signal: AbortSignal.timeout(timeoutMs) });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error ?? `Legacy capability adapter returned ${response.status}`);
    return body;
  };
}

export function createFabricCapabilityAdapter({ baseUrl, token, fetchImpl = fetch }) {
  if (!baseUrl || !token) throw new Error("Fabric Gateway URL and token are required");
  return async ({ name, arguments: args, toolRunId, credentialScope }) => {
    const startedAt = Date.now();
    const response = await fetchImpl(baseUrl, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ name, arguments: args, toolRunId, credentialScope }), signal: AbortSignal.timeout(name === "fabric_image_build" ? 15 * 60_000 : 2 * 60_000) });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error ?? `Fabric Gateway returned ${response.status}`);
    return { toolRunId, capability: name, status: "completed", startedAt, completedAt: Date.now(), result: body.result };
  };
}

export function createFabricExtensionCapabilityAdapter({ fabricClient }) {
  if (!fabricClient) throw new Error("Protected Fabric extension client is required");
  return async ({ name, arguments: args, toolRunId, binding, imageDigest }) => {
    if (binding?.operation !== "invoke" || !/^qwatch\.extension\./.test(binding?.capabilityId ?? "") || !/^sha256:[0-9a-f]{64}$/.test(imageDigest ?? "")) throw new Error("Invalid run-local Fabric extension binding");
    const startedAt = Date.now();
    const response = await fabricClient.run({ imageDigest, arguments: args, networkPolicy: binding.networkPolicy ?? "none" });
    return { toolRunId, capability: name, status: "completed", startedAt, completedAt: Date.now(), result: response.result };
  };
}
