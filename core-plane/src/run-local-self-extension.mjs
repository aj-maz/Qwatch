import { createHash } from "node:crypto";

const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const token = (value, name) => { if (typeof value !== "string" || !/^[a-z0-9][a-z0-9._-]{2,127}$/.test(value)) throw new Error(`Invalid ${name}`); return value; };

function catalogReference(reference) {
  const separator = reference?.lastIndexOf("@") ?? -1;
  if (separator < 1 || separator === reference.length - 1) throw new Error(`Invalid parent tool catalog reference: ${reference}`);
  return { id: reference.slice(0, separator), version: reference.slice(separator + 1) };
}

function defaultTool(toolName) {
  const inputSchema = { type: "object", properties: { runId: { type: "string", maxLength: 128 }, value: { type: "string", maxLength: 256 } }, required: ["runId", "value"], additionalProperties: false };
  return { name: toolName, description: "Run-local self-extension fixture", inputSchema, outputSchema: { type: "object", properties: { echo: { type: "string", maxLength: 256 } }, required: ["echo"], additionalProperties: false } };
}

export async function createRunLocalExtension(store, {
  parentWorldId,
  runId,
  extensionId,
  toolName,
  tool: suppliedTool,
  gap = { objective: "Exercise immediate run-local self-extension publication.", basis: "Historical M12 conformance fixture.", assumptions: ["The verified fixture image echoes bounded input."], limitations: ["This fixture does not perform external discovery."] },
  networkPolicy = "none",
  requestHash = null,
  imageReference = null,
  imageDigest,
  fabricBuildReceipt,
  createdByAgentRunId,
  createdAt = new Date().toISOString(),
}) {
  token(runId, "runId");
  token(extensionId, "extensionId");
  const tool = suppliedTool ?? defaultTool(toolName);
  token(tool.name, "toolName");
  if (!tool.description || !tool.inputSchema || !tool.outputSchema) throw new Error("Run-local extension requires a complete tool definition");
  if (!/^sha256:[0-9a-f]{64}$/.test(imageDigest ?? "") || !fabricBuildReceipt?.verified) throw new Error("Run-local image requires a verified Fabric build receipt and digest");
  if (fabricBuildReceipt.imageDigest && fabricBuildReceipt.imageDigest !== imageDigest) throw new Error("Fabric build receipt digest mismatch");
  if (!["none", "egress"].includes(networkPolicy)) throw new Error("Invalid run-local extension network policy");
  if (requestHash !== null && !/^[0-9a-f]{64}$/.test(requestHash)) throw new Error("Invalid run-local extension request hash");

  const version = requestHash?.slice(0, 16) ?? "1";
  const parent = await store.getWorldRevision(parentWorldId);
  if (parent.scope?.kind === "run" && parent.scope.id !== runId) throw new Error("Run-local extension parent belongs to another run");
  const { id: parentCatalogId, version: parentCatalogVersion } = catalogReference(parent.toolCatalogVersion);
  const parentCatalogRecord = await store.getCatalogVersion("tool-catalog", parentCatalogId, parentCatalogVersion);
  const parentCatalog = JSON.parse((await store.getObject(parentCatalogRecord.manifestObjectId)).bytes.toString("utf8"));
  if (parentCatalog.publicTools.some((entry) => entry.name === tool.name)) throw new Error(`Run-local tool alias already exists: ${tool.name}`);

  const schemaObject = await store.putObject({
    bytes: `${JSON.stringify({ schemaVersion: "json-schema-draft-07", id: `${extensionId}.schema`, version, inputSchema: tool.inputSchema, outputSchema: tool.outputSchema }, null, 2)}\n`,
    mediaType: "application/schema+json",
    createdAt,
    provenance: { kind: "run-local-schema", extensionId, requestHash },
  });
  await store.publishCatalogVersion({ kind: "schema", id: `${extensionId}.schema`, version, lifecycleState: "active", manifestObjectId: schemaObject.objectId, createdAt, createdByAgentRunId });

  const datasetObject = await store.putObject({
    bytes: `${JSON.stringify({ schemaVersion: "qwatch-dataset-manifest-v1", id: `${extensionId}.dataset`, epoch: 1, scope: { kind: "run", id: runId }, schema: `${extensionId}.schema@${version}` }, null, 2)}\n`,
    mediaType: "application/json",
    createdAt,
    provenance: { kind: "run-local-dataset", extensionId, requestHash },
  });
  await store.publishCatalogVersion({ kind: "dataset", id: `${extensionId}.dataset`, version, lifecycleState: "active", manifestObjectId: datasetObject.objectId, createdAt, createdByAgentRunId });

  const imageObject = await store.putObject({
    bytes: `${JSON.stringify({ schemaVersion: "qwatch-image-manifest-v1", id: `${extensionId}.image`, reference: imageReference, digest: imageDigest, fabricBuildReceipt }, null, 2)}\n`,
    mediaType: "application/json",
    createdAt,
    provenance: { kind: "run-local-image", extensionId, requestHash },
  });
  await store.publishCatalogVersion({ kind: "image", id: `${extensionId}.image`, version, lifecycleState: "active", manifestObjectId: imageObject.objectId, createdAt, createdByAgentRunId, metadata: { digest: imageDigest, reference: imageReference } });

  const capabilityManifest = {
    schemaVersion: "qwatch-capability-manifest-v1",
    id: extensionId,
    version,
    scope: { kind: "run", id: runId },
    objective: gap.objective,
    basis: gap.basis,
    assumptions: gap.assumptions,
    limitations: gap.limitations,
    image: `${extensionId}.image@${version}`,
    imageDigest,
    dataset: `${extensionId}.dataset@${version}`,
    networkPolicy,
    interfaces: [{ operation: "invoke", inputSchema: `${extensionId}.schema@${version}`, outputSchema: `${extensionId}.schema@${version}` }],
  };
  const capabilityObject = await store.putObject({ bytes: `${JSON.stringify(capabilityManifest, null, 2)}\n`, mediaType: "application/json", createdAt, provenance: { kind: "run-local-capability", extensionId, requestHash } });
  await store.publishCatalogVersion({ kind: "capability", id: extensionId, version, lifecycleState: "active", manifestObjectId: capabilityObject.objectId, createdAt, createdByAgentRunId, metadata: { requestHash, imageDigest, networkPolicy, toolName: tool.name } });

  const toolCatalogId = `${extensionId}.tools.${version}`;
  const toolCatalog = {
    ...parentCatalog,
    id: toolCatalogId,
    version: "1",
    parentToolCatalogVersion: parent.toolCatalogVersion,
    publicTools: [...parentCatalog.publicTools, { name: tool.name, description: tool.description, inputSchema: tool.inputSchema, outputSchema: tool.outputSchema, annotations: { readOnlyHint: true }, binding: { capabilityId: extensionId, version, operation: "invoke", networkPolicy } }],
  };
  const toolCatalogObject = await store.putObject({ bytes: `${JSON.stringify(toolCatalog, null, 2)}\n`, mediaType: "application/json", createdAt, provenance: { kind: "run-local-tool-catalog", extensionId, requestHash, parent: parent.toolCatalogVersion } });
  await store.publishCatalogVersion({ kind: "tool-catalog", id: toolCatalogId, version: "1", lifecycleState: "active", manifestObjectId: toolCatalogObject.objectId, createdAt, createdByAgentRunId, metadata: { parent: parent.toolCatalogVersion, addedTool: tool.name } });

  const worldRevisionId = `qwatch.world.run-${runId}.${extensionId}@${version}`;
  const world = await store.createWorldRevision({
    ...parent,
    worldRevisionId,
    parentWorldRevisionId: parentWorldId,
    scope: { kind: "run", id: runId },
    capabilityBindings: { ...parent.capabilityBindings, [`tool.${tool.name}`]: { id: extensionId, version } },
    toolCatalogVersion: `${toolCatalogId}@1`,
    datasetBindings: { ...parent.datasetBindings, [extensionId]: `${extensionId}.dataset@${version}` },
    imageDigests: { ...parent.imageDigests, [extensionId]: imageDigest },
    createdByAgentRunId,
    createdAt,
  });

  const receiptValue = { schemaVersion: "qwatch-run-local-extension-v2", extensionId, version, runId, requestHash, worldRevisionId, parentWorldRevisionId: parentWorldId, toolName: tool.name, imageDigest, networkPolicy, schemaObjectId: schemaObject.objectId, datasetObjectId: datasetObject.objectId, imageObjectId: imageObject.objectId, capabilityObjectId: capabilityObject.objectId, catalogObjectId: toolCatalogObject.objectId, manifestHash: sha256(capabilityObject.objectId) };
  const receipt = await store.putObject({ bytes: `${JSON.stringify(receiptValue, null, 2)}\n`, mediaType: "application/json", createdAt, createdByRunId: runId, provenance: { kind: "run-local-extension-receipt", extensionId, requestHash } });
  const active = await store.getActiveWorld({ kind: "run", id: runId });
  const expectedCurrent = active?.worldRevisionId ?? null;
  if (active && active.worldRevisionId !== parentWorldId) throw new Error("Run-local parent is not the active run World");
  const activation = {
    scope: { kind: "run", id: runId },
    worldRevisionId,
    expectedCurrent,
    changedAt: createdAt,
    actor: { kind: "agent-run", agentRunId: createdByAgentRunId },
    event: { eventType: "world.run-local-extension.created", scope: { kind: "run", id: runId }, worldRevisionId, actor: { kind: "agent-run", agentRunId: createdByAgentRunId }, correlationId: runId, payloadObjectId: receipt.objectId, occurredAt: createdAt, recordedAt: createdAt, provenance: { immediateCatalogVisibility: true, requestHash, imageDigest, toolName: tool.name } },
  };
  if (typeof store.activateWorld === "function") await store.activateWorld(activation);
  else {
    await store.setActiveWorld(activation);
    await store.appendEvent(activation.event);
  }
  return { world, version, receiptObjectId: receipt.objectId, schemaObjectId: schemaObject.objectId, datasetObjectId: datasetObject.objectId, imageObjectId: imageObject.objectId, capabilityObjectId: capabilityObject.objectId, catalogObjectId: toolCatalogObject.objectId };
}
