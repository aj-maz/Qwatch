import { COMPATIBILITY_TOOL_DEFINITIONS, INVESTIGATOR_TOOL_DEFINITIONS, INTERNAL_TOOL_DEFINITIONS, TOOL_BINDINGS } from "../../shared/investigator-tools.mjs";

export const COMPATIBILITY_TOOL_CATALOG = "qwatch.tool-catalog.current-investigator@1";
export const TOOL_GATEWAY_WORLD_ID = "qwatch.world.tool-gateway@1";
const LEGACY_WORLD_ID = "qwatch.world.legacy-wrapped@1";
const CREATED_AT = "2026-08-12T00:00:00.000Z";
const M5_INVESTIGATOR_TOOL_DEFINITIONS = INVESTIGATOR_TOOL_DEFINITIONS.filter((definition) => definition.name !== "contract_surface_discover");
const M5_INTERNAL_TOOL_DEFINITIONS = INTERNAL_TOOL_DEFINITIONS.filter((definition) => definition.name !== "contract_surface_discover");
const M5_COMPATIBILITY_TOOL_DEFINITIONS = COMPATIBILITY_TOOL_DEFINITIONS.filter((definition) => definition.name !== "contract_surface_discover");

async function optional(read) {
  try {
    return await read();
  } catch (error) {
    if (/^Unknown /.test(error?.message ?? "")) return null;
    throw error;
  }
}

function catalogManifest() {
  return {
    schemaVersion: "qwatch-tool-catalog-v1",
    id: "qwatch.tool-catalog.current-investigator",
    version: "1",
    publicTools: M5_INVESTIGATOR_TOOL_DEFINITIONS.map((definition) => ({ ...definition, binding: TOOL_BINDINGS[definition.name] })),
    internalTools: M5_INTERNAL_TOOL_DEFINITIONS.map((definition) => ({ ...definition, binding: TOOL_BINDINGS[definition.name] })),
    compatibilityAdapter: "qwatch.compat.legacy-capability-adapter@1",
  };
}

export async function bootstrapToolCatalog(store) {
  const capabilityBindings = {};
  for (const definition of M5_COMPATIBILITY_TOOL_DEFINITIONS) {
    const binding = TOOL_BINDINGS[definition.name];
    const schema = await store.putObject({
      bytes: `${JSON.stringify({ schemaVersion: "json-schema-draft-07", alias: definition.name, inputSchema: definition.inputSchema }, null, 2)}\n`,
      mediaType: "application/schema+json",
      createdAt: CREATED_AT,
      provenance: { kind: "compatibility-tool-schema", alias: definition.name },
    });
    await store.publishCatalogVersion({
      kind: "schema",
      id: `qwatch.schema.tool.${definition.name}`,
      version: "1",
      lifecycleState: "active",
      manifestObjectId: schema.objectId,
      createdAt: CREATED_AT,
      metadata: { alias: definition.name, visibility: binding.internal ? "internal" : "investigator" },
    });

    const manifest = await store.putObject({
      bytes: `${JSON.stringify({ schemaVersion: "qwatch-capability-manifest-v1", id: binding.capabilityId, version: binding.version, providedInterfaces: [{ alias: definition.name, operation: binding.operation, schema: `qwatch.schema.tool.${definition.name}@1` }], implementation: "qwatch.compat.legacy-capability-adapter@1" }, null, 2)}\n`,
      mediaType: "application/json",
      createdAt: CREATED_AT,
      provenance: { kind: "compatibility-capability-binding", alias: definition.name },
    });
    await store.publishCatalogVersion({
      kind: "capability",
      id: binding.capabilityId,
      version: binding.version,
      lifecycleState: "active",
      manifestObjectId: manifest.objectId,
      createdAt: CREATED_AT,
      metadata: { compatibilityAlias: definition.name, operation: binding.operation },
    });
    capabilityBindings[`tool.${definition.name}`] = { id: binding.capabilityId, version: binding.version };
  }

  const adapterManifest = await store.putObject({
    bytes: `${JSON.stringify({ schemaVersion: "qwatch-capability-manifest-v1", id: "qwatch.compat.legacy-capability-adapter", version: "1", service: "dao-orchestrator", boundedDispatcher: true }, null, 2)}\n`,
    mediaType: "application/json",
    createdAt: CREATED_AT,
    provenance: { kind: "compatibility-capability-adapter" },
  });
  await store.publishCatalogVersion({ kind: "capability", id: "qwatch.compat.legacy-capability-adapter", version: "1", lifecycleState: "active", manifestObjectId: adapterManifest.objectId, createdAt: CREATED_AT, metadata: { service: "dao-orchestrator" } });
  capabilityBindings.legacyCapabilityAdapter = { id: "qwatch.compat.legacy-capability-adapter", version: "1" };

  const toolCatalog = catalogManifest();
  const catalogObject = await store.putObject({ bytes: `${JSON.stringify(toolCatalog, null, 2)}\n`, mediaType: "application/json", createdAt: CREATED_AT, provenance: { kind: "compatibility-tool-catalog", source: "spec-section-14" } });
  await store.publishCatalogVersion({ kind: "tool-catalog", id: "qwatch.tool-catalog.current-investigator", version: "1", lifecycleState: "active", manifestObjectId: catalogObject.objectId, createdAt: CREATED_AT, metadata: { publicToolCount: 14, internalToolCount: 3 } });

  const parent = await store.getWorldRevision(LEGACY_WORLD_ID);
  let world = await optional(() => store.getWorldRevision(TOOL_GATEWAY_WORLD_ID));
  let created = false;
  if (!world) {
    world = await store.createWorldRevision({
      ...parent,
      worldRevisionId: TOOL_GATEWAY_WORLD_ID,
      parentWorldRevisionId: LEGACY_WORLD_ID,
      capabilityBindings: { ...parent.capabilityBindings, ...capabilityBindings },
      toolCatalogVersion: COMPATIBILITY_TOOL_CATALOG,
      cognitiveRouterVersion: "kernel.agent-broker@1",
      createdAt: CREATED_AT,
    });
    created = true;
  }

  const active = await store.getActiveWorld({ kind: "installation" });
  let activated = false;
  if (active?.worldRevisionId === LEGACY_WORLD_ID) {
    await store.setActiveWorld({ scope: { kind: "installation" }, worldRevisionId: TOOL_GATEWAY_WORLD_ID, expectedCurrent: LEGACY_WORLD_ID, changedAt: CREATED_AT, actor: { kind: "migration", milestone: "M5" } });
    activated = true;
  }
  if (created) await store.appendEvent({ eventId: "bootstrap-world-tool-gateway-created", eventType: "world.revision.created", scope: { kind: "installation" }, worldRevisionId: TOOL_GATEWAY_WORLD_ID, actor: { kind: "migration", milestone: "M5" }, correlationId: "bootstrap-tool-gateway-world", occurredAt: CREATED_AT, recordedAt: CREATED_AT });
  if (activated) await store.appendEvent({ eventId: "bootstrap-world-tool-gateway-activated", eventType: "world.revision.activated", scope: { kind: "installation" }, worldRevisionId: TOOL_GATEWAY_WORLD_ID, actor: { kind: "migration", milestone: "M5" }, correlationId: "bootstrap-tool-gateway-world", causationId: created ? "bootstrap-world-tool-gateway-created" : null, occurredAt: CREATED_AT, recordedAt: CREATED_AT });
  return { world, toolCatalog, created, activated };
}
