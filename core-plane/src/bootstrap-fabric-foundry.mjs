import { FABRIC_TOOL_DEFINITIONS, TOOL_BINDINGS } from "../../shared/investigator-tools.mjs";

import { COMPATIBILITY_TOOL_CATALOG, TOOL_GATEWAY_WORLD_ID } from "./bootstrap-tool-catalog.mjs";

export const FABRIC_TOOL_CATALOG = "qwatch.tool-catalog.fabric-foundry@1";
export const FABRIC_WORLD_ID = "qwatch.world.fabric-foundry@1";
const CREATED_AT = "2026-08-12T00:00:00.000Z";

async function optional(read) {
  try {
    return await read();
  } catch (error) {
    if (/^Unknown /.test(error?.message ?? "")) return null;
    throw error;
  }
}

function splitReference(reference) {
  const separator = reference.lastIndexOf("@");
  return { id: reference.slice(0, separator), version: reference.slice(separator + 1) };
}

export async function bootstrapFabricFoundry(store) {
  const compatibilityReference = splitReference(COMPATIBILITY_TOOL_CATALOG);
  const compatibilityRecord = await store.getCatalogVersion("tool-catalog", compatibilityReference.id, compatibilityReference.version);
  const compatibilityCatalog = JSON.parse((await store.getObject(compatibilityRecord.manifestObjectId)).bytes.toString("utf8"));
  const capabilityBindings = {};

  for (const definition of FABRIC_TOOL_DEFINITIONS) {
    const binding = TOOL_BINDINGS[definition.name];
    const schema = await store.putObject({
      bytes: `${JSON.stringify({ schemaVersion: "json-schema-draft-07", alias: definition.name, inputSchema: definition.inputSchema }, null, 2)}\n`,
      mediaType: "application/schema+json",
      createdAt: CREATED_AT,
      provenance: { kind: "fabric-tool-schema", alias: definition.name },
    });
    await store.publishCatalogVersion({ kind: "schema", id: `qwatch.schema.tool.${definition.name}`, version: "1", lifecycleState: "active", manifestObjectId: schema.objectId, createdAt: CREATED_AT, metadata: { alias: definition.name, visibility: "root" } });
    capabilityBindings[`tool.${definition.name}`] = { id: binding.capabilityId, version: binding.version };
  }

  const capabilityManifest = await store.putObject({
    bytes: `${JSON.stringify({ schemaVersion: "qwatch-capability-manifest-v1", id: "qwatch.fabric.foundry", version: "1", gateway: "qwatch.fabric.gateway@1", operations: FABRIC_TOOL_DEFINITIONS.map((definition) => ({ alias: definition.name, operation: TOOL_BINDINGS[definition.name].operation, schema: `qwatch.schema.tool.${definition.name}@1` })) }, null, 2)}\n`,
    mediaType: "application/json",
    createdAt: CREATED_AT,
    provenance: { kind: "fabric-foundry-capability" },
  });
  await store.publishCatalogVersion({ kind: "capability", id: "qwatch.fabric.foundry", version: "1", lifecycleState: "active", manifestObjectId: capabilityManifest.objectId, createdAt: CREATED_AT, metadata: { gateway: "fabric-gateway", operationCount: FABRIC_TOOL_DEFINITIONS.length } });

  const toolCatalog = {
    ...compatibilityCatalog,
    id: "qwatch.tool-catalog.fabric-foundry",
    version: "1",
    publicTools: [
      ...compatibilityCatalog.publicTools,
      ...FABRIC_TOOL_DEFINITIONS.map((definition) => ({ ...definition, binding: TOOL_BINDINGS[definition.name] })),
    ],
  };
  const catalogObject = await store.putObject({ bytes: `${JSON.stringify(toolCatalog, null, 2)}\n`, mediaType: "application/json", createdAt: CREATED_AT, provenance: { kind: "fabric-foundry-tool-catalog", parent: COMPATIBILITY_TOOL_CATALOG } });
  await store.publishCatalogVersion({ kind: "tool-catalog", id: "qwatch.tool-catalog.fabric-foundry", version: "1", lifecycleState: "active", manifestObjectId: catalogObject.objectId, createdAt: CREATED_AT, metadata: { publicToolCount: toolCatalog.publicTools.length, internalToolCount: toolCatalog.internalTools.length } });

  const parent = await store.getWorldRevision(TOOL_GATEWAY_WORLD_ID);
  let world = await optional(() => store.getWorldRevision(FABRIC_WORLD_ID));
  let created = false;
  if (!world) {
    world = await store.createWorldRevision({
      ...parent,
      worldRevisionId: FABRIC_WORLD_ID,
      parentWorldRevisionId: TOOL_GATEWAY_WORLD_ID,
      capabilityBindings: { ...parent.capabilityBindings, ...capabilityBindings, fabricGateway: { id: "qwatch.fabric.foundry", version: "1" } },
      toolCatalogVersion: FABRIC_TOOL_CATALOG,
      createdAt: CREATED_AT,
    });
    created = true;
  }

  const active = await store.getActiveWorld({ kind: "installation" });
  let activated = false;
  if (active?.worldRevisionId === TOOL_GATEWAY_WORLD_ID) {
    await store.setActiveWorld({ scope: { kind: "installation" }, worldRevisionId: FABRIC_WORLD_ID, expectedCurrent: TOOL_GATEWAY_WORLD_ID, changedAt: CREATED_AT, actor: { kind: "migration", milestone: "M6A" } });
    activated = true;
  }
  if (created) await store.appendEvent({ eventId: "bootstrap-fabric-foundry-world-created", eventType: "world.revision.created", scope: { kind: "installation" }, worldRevisionId: FABRIC_WORLD_ID, actor: { kind: "migration", milestone: "M6A" }, correlationId: "bootstrap-fabric-foundry", occurredAt: CREATED_AT, recordedAt: CREATED_AT });
  if (activated) await store.appendEvent({ eventId: "bootstrap-fabric-foundry-world-activated", eventType: "world.revision.activated", scope: { kind: "installation" }, worldRevisionId: FABRIC_WORLD_ID, actor: { kind: "migration", milestone: "M6A" }, correlationId: "bootstrap-fabric-foundry", causationId: created ? "bootstrap-fabric-foundry-world-created" : null, occurredAt: CREATED_AT, recordedAt: CREATED_AT });
  return { world, toolCatalog, created, activated };
}
