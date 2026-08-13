import { createHash } from "node:crypto";

import { normalizeExtensionSchema, normalizeSelfExtensionRequest, validateExtensionValue, verifySmokeResult } from "./self-extension-contract.mjs";

const sha256 = (value) => createHash("sha256").update(value).digest("hex");

function catalogReference(reference) {
  const separator = reference?.lastIndexOf("@") ?? -1;
  if (separator < 1) throw new Error(`Invalid tool catalog reference: ${reference}`);
  return { id: reference.slice(0, separator), version: reference.slice(separator + 1) };
}

export class SelfExtensionController {
  constructor({ store, runtime, fabricClient }) {
    if (!store || !runtime || !fabricClient) throw new Error("Self-extension controller requires Core, runtime, and Fabric");
    this.store = store;
    this.runtime = runtime;
    this.fabricClient = fabricClient;
  }

  #authorize(runId, credentialScope) {
    if (credentialScope?.capabilityId !== "qwatch.meta.capability-studio" || credentialScope?.capabilityVersion !== "1" || !credentialScope.agentRunId || !credentialScope.worldRevisionId) throw new Error("Invalid self-extension credential scope");
    if (!credentialScope.resources?.some((resource) => resource.kind === "run" && resource.id === runId)) throw new Error("Self-extension credential scope does not authorize this run");
  }

  async #catalog(world) {
    const reference = catalogReference(world.toolCatalogVersion);
    const record = await this.store.getCatalogVersion("tool-catalog", reference.id, reference.version);
    return JSON.parse((await this.store.getObject(record.manifestObjectId)).bytes.toString("utf8"));
  }

  async #parentWorld(runId, credentialScope) {
    const invoking = await this.store.getWorldRevision(credentialScope.worldRevisionId);
    if (invoking.scope?.kind === "run" && invoking.scope.id !== runId) throw new Error("Invoking World belongs to another run");
    const active = await this.store.getActiveWorld({ kind: "run", id: runId });
    const parent = active ? await this.store.getWorldRevision(active.worldRevisionId) : invoking;
    if (parent.scope?.kind === "run" && parent.scope.id !== runId) throw new Error("Active run-local World belongs to another run");
    return parent;
  }

  async #recordFailure({ runId, worldRevisionId, agentRunId, extensionId = null, requestHash = null, stage, error }) {
    const occurredAt = new Date().toISOString();
    const message = error instanceof Error ? error.message : String(error ?? "Unknown self-extension failure");
    const object = await this.store.putObject({ bytes: `${JSON.stringify({ schemaVersion: "qwatch-self-extension-failure-v1", runId, extensionId, requestHash, stage, classification: "bounded_capability_failure", messageHash: sha256(message), occurredAt }, null, 2)}\n`, mediaType: "application/json", createdAt: occurredAt, createdByRunId: agentRunId, provenance: { kind: "self-extension-failure", stage, extensionId, requestHash } });
    await this.store.appendEvent({ eventType: "capability.self-extension.failed", scope: { kind: "run", id: runId }, worldRevisionId, actor: { kind: "agent-run", agentRunId }, correlationId: runId, payloadObjectId: object.objectId, occurredAt, recordedAt: occurredAt, provenance: { stage, extensionId, requestHash } });
  }

  async create(rawInput, credentialScope) {
    this.#authorize(rawInput?.runId, credentialScope);
    const parent = await this.#parentWorld(rawInput.runId, credentialScope);
    let definition;
    try {
      const catalog = await this.#catalog(parent);
      definition = normalizeSelfExtensionRequest(rawInput, { reservedToolNames: [...catalog.publicTools, ...catalog.internalTools].map(({ name }) => name) });
      const completed = await this.runtime.materialize({ definition, parentWorldId: parent.worldRevisionId, createdByAgentRunId: credentialScope.agentRunId });
      const occurredAt = new Date().toISOString();
      const evidence = await this.store.putObject({
        bytes: `${JSON.stringify({ schemaVersion: "qwatch-self-extension-materialization-v1", runId: definition.runId, extensionId: definition.extensionId, requestHash: definition.requestHash, toolName: definition.tool.name, parentWorldRevisionId: parent.worldRevisionId, worldRevisionId: completed.publication.world.worldRevisionId, imageDigest: completed.build.imageDigest, build: { contextHash: completed.build.contextHash, contextBytes: completed.build.contextBytes, test: completed.build.test }, smoke: { resultBytes: completed.smoke.resultBytes, receipt: completed.smoke.receipt }, assumptions: definition.gap.assumptions, limitations: definition.gap.limitations, occurredAt }, null, 2)}\n`,
        mediaType: "application/json",
        createdAt: occurredAt,
        createdByRunId: credentialScope.agentRunId,
        provenance: { kind: "self-extension-materialization", extensionId: definition.extensionId, requestHash: definition.requestHash },
      });
      await this.store.appendEvent({ eventType: "capability.self-extension.materialized", scope: { kind: "run", id: definition.runId }, worldRevisionId: completed.publication.world.worldRevisionId, actor: { kind: "agent-run", agentRunId: credentialScope.agentRunId }, correlationId: definition.runId, payloadObjectId: evidence.objectId, occurredAt, recordedAt: occurredAt, provenance: { toolName: definition.tool.name, requestHash: definition.requestHash, imageDigest: completed.build.imageDigest } });
      return { schemaVersion: "qwatch-capability-create-result-v1", runId: definition.runId, extensionId: definition.extensionId, toolName: definition.tool.name, requestHash: definition.requestHash, worldRevisionId: completed.publication.world.worldRevisionId, parentWorldRevisionId: parent.worldRevisionId, imageDigest: completed.build.imageDigest, receiptObjectId: completed.publication.receiptObjectId, evidenceObjectId: evidence.objectId, assumptions: definition.gap.assumptions, limitations: definition.gap.limitations, result: completed.smoke.result };
    } catch (error) {
      if (/^[A-Za-z0-9_-]{6,128}$/.test(rawInput.runId ?? "")) await this.#recordFailure({ runId: rawInput.runId, worldRevisionId: parent.worldRevisionId, agentRunId: credentialScope.agentRunId, extensionId: definition?.extensionId ?? rawInput?.extensionId ?? null, requestHash: definition?.requestHash ?? null, stage: definition ? "build_test_smoke_publish" : "contract_validation", error });
      throw error;
    }
  }

  async invoke(input, credentialScope) {
    this.#authorize(input?.runId, credentialScope);
    if (typeof input.toolName !== "string" || !input.toolName.startsWith("ext_")) throw new Error("Invalid run-local extension alias");
    const active = await this.store.getActiveWorld({ kind: "run", id: input.runId });
    if (!active) throw new Error("No active run-local World exists for capability invocation");
    const world = await this.store.getWorldRevision(active.worldRevisionId);
    const catalog = await this.#catalog(world);
    const tool = catalog.publicTools.find((entry) => entry.name === input.toolName);
    const binding = tool?.binding;
    const pinned = world.capabilityBindings?.[`tool.${input.toolName}`];
    const imageDigest = binding ? world.imageDigests?.[binding.capabilityId] : null;
    if (!tool || !binding?.capabilityId?.startsWith("qwatch.extension.") || binding.operation !== "invoke" || !pinned || pinned.id !== binding.capabilityId || pinned.version !== binding.version || !/^sha256:[0-9a-f]{64}$/.test(imageDigest ?? "")) throw new Error("Run-local extension is not active or is not World-pinned");
    const inputSchema = normalizeExtensionSchema(tool.inputSchema, { label: "published input schema", requireRunId: true });
    const outputSchema = normalizeExtensionSchema(tool.outputSchema, { label: "published output schema" });
    validateExtensionValue(inputSchema, input.arguments, "arguments");
    if (input.arguments.runId !== input.runId) throw new Error("Run-local extension arguments must match the authorized run");
    try {
      const response = await this.fabricClient.run({ imageDigest, arguments: input.arguments, networkPolicy: binding.networkPolicy ?? "none" });
      const verified = verifySmokeResult({ outputSchema, smokeAssertions: [] }, response.result);
      return { schemaVersion: "qwatch-capability-invoke-result-v1", runId: input.runId, toolName: input.toolName, worldRevisionId: world.worldRevisionId, imageDigest, limitations: (await this.#capabilityLimitations(binding)).limitations, receipt: response.receipt, result: verified.result };
    } catch (error) {
      await this.#recordFailure({ runId: input.runId, worldRevisionId: world.worldRevisionId, agentRunId: credentialScope.agentRunId, extensionId: binding.capabilityId, stage: "invoke", error });
      throw error;
    }
  }

  async #capabilityLimitations(binding) {
    const record = await this.store.getCatalogVersion("capability", binding.capabilityId, binding.version);
    return JSON.parse((await this.store.getObject(record.manifestObjectId)).bytes.toString("utf8"));
  }

  async call({ name, arguments: args, credentialScope }) {
    if (name === "capability_create") return await this.create(args, credentialScope);
    if (name === "capability_invoke") return await this.invoke(args, credentialScope);
    throw new Error(`Unsupported self-extension controller tool: ${name}`);
  }
}

export function createSelfExtensionCapabilityAdapter({ controller }) {
  if (!controller) throw new Error("Self-extension controller is required");
  return async (input) => {
    const startedAt = Date.now();
    const result = await controller.call(input);
    return { toolRunId: input.toolRunId, capability: input.name, status: "completed", startedAt, completedAt: Date.now(), result };
  };
}
