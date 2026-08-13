import { SELF_EXTENSION_TOOL_DEFINITIONS, TOOL_BINDINGS } from "../../shared/investigator-tools.mjs";
import { M17_WORLD_ID } from "./bootstrap-m17-contract-surface.mjs";

export const M18_WORLD_ID = "qwatch.world.self-extending@1";
export const M18_TOOL_CATALOG = "qwatch.tool-catalog.self-extension@1";
export const M18_CAPABILITY = Object.freeze({ id: "qwatch.meta.capability-studio", version: "1", key: "capabilityStudio" });
const CREATED_AT = "2026-08-13T03:00:00.000Z";

async function optional(read) {
  try { return await read(); }
  catch (error) { if (/^Unknown /.test(error?.message ?? "")) return null; throw error; }
}

function splitCatalog(reference) {
  const separator = reference.lastIndexOf("@");
  if (separator < 1) throw new Error(`Invalid parent tool catalog: ${reference}`);
  return { id: reference.slice(0, separator), version: reference.slice(separator + 1) };
}

export async function bootstrapM18SelfExtension(store) {
  if (SELF_EXTENSION_TOOL_DEFINITIONS.length !== 2) throw new Error("M18 requires create and invoke tool definitions");
  for (const definition of SELF_EXTENSION_TOOL_DEFINITIONS) {
    const schemaObject = await store.putObject({ bytes: `${JSON.stringify({ schemaVersion: "json-schema-draft-07", alias: definition.name, inputSchema: definition.inputSchema }, null, 2)}\n`, mediaType: "application/schema+json", createdAt: CREATED_AT, provenance: { kind: "m18-self-extension-schema", alias: definition.name } });
    if (!(await optional(() => store.getCatalogVersion("schema", `qwatch.schema.tool.${definition.name}`, "1")))) await store.publishCatalogVersion({ kind: "schema", id: `qwatch.schema.tool.${definition.name}`, version: "1", lifecycleState: "active", manifestObjectId: schemaObject.objectId, createdAt: CREATED_AT, metadata: { alias: definition.name, visibility: "investigator" } });
  }

  const capabilityObject = await store.putObject({
    bytes: `${JSON.stringify({ schemaVersion: "qwatch-capability-manifest-v1", id: M18_CAPABILITY.id, version: M18_CAPABILITY.version, providedInterfaces: SELF_EXTENSION_TOOL_DEFINITIONS.map((definition) => ({ alias: definition.name, operation: TOOL_BINDINGS[definition.name].operation, schema: `qwatch.schema.tool.${definition.name}@1` })), implementation: "core-plane/src/self-extension-controller.mjs", policies: { runScoped: true, safeReadOnlyExtensionsOnly: true, installationPromotion: false, fabricAuthority: "core-only", immutableImageDigest: true, pointerActivation: "compare-and-swap" } }, null, 2)}\n`,
    mediaType: "application/json",
    createdAt: CREATED_AT,
    provenance: { kind: "m18-self-extension-capability" },
  });
  if (!(await optional(() => store.getCatalogVersion("capability", M18_CAPABILITY.id, M18_CAPABILITY.version)))) await store.publishCatalogVersion({ kind: "capability", id: M18_CAPABILITY.id, version: M18_CAPABILITY.version, lifecycleState: "active", manifestObjectId: capabilityObject.objectId, createdAt: CREATED_AT, metadata: { interfaceCount: 2, runScoped: true, nativeCore: true } });

  const parent = await store.getWorldRevision(M17_WORLD_ID);
  const parentRef = splitCatalog(parent.toolCatalogVersion);
  const parentRecord = await store.getCatalogVersion("tool-catalog", parentRef.id, parentRef.version);
  const parentCatalog = JSON.parse((await store.getObject(parentRecord.manifestObjectId)).bytes.toString("utf8"));
  const additions = SELF_EXTENSION_TOOL_DEFINITIONS.filter((definition) => !parentCatalog.publicTools.some((entry) => entry.name === definition.name)).map((definition) => ({ ...definition, binding: TOOL_BINDINGS[definition.name] }));
  const catalog = { ...parentCatalog, id: "qwatch.tool-catalog.self-extension", version: "1", parentToolCatalogVersion: parent.toolCatalogVersion, publicTools: [...parentCatalog.publicTools, ...additions] };
  const catalogObject = await store.putObject({ bytes: `${JSON.stringify(catalog, null, 2)}\n`, mediaType: "application/json", createdAt: CREATED_AT, provenance: { kind: "m18-self-extension-tool-catalog", parent: parent.toolCatalogVersion } });
  if (!(await optional(() => store.getCatalogVersion("tool-catalog", "qwatch.tool-catalog.self-extension", "1")))) await store.publishCatalogVersion({ kind: "tool-catalog", id: "qwatch.tool-catalog.self-extension", version: "1", lifecycleState: "active", manifestObjectId: catalogObject.objectId, createdAt: CREATED_AT, metadata: { publicToolCount: catalog.publicTools.length, internalToolCount: catalog.internalTools.length, parent: parent.toolCatalogVersion } });

  let world = await optional(() => store.getWorldRevision(M18_WORLD_ID));
  let created = false;
  if (!world) {
    world = await store.createWorldRevision({ ...parent, worldRevisionId: M18_WORLD_ID, parentWorldRevisionId: M17_WORLD_ID, capabilityBindings: { ...parent.capabilityBindings, [M18_CAPABILITY.key]: { id: M18_CAPABILITY.id, version: M18_CAPABILITY.version }, "tool.capability_create": { id: M18_CAPABILITY.id, version: M18_CAPABILITY.version }, "tool.capability_invoke": { id: M18_CAPABILITY.id, version: M18_CAPABILITY.version } }, toolCatalogVersion: M18_TOOL_CATALOG, createdAt: CREATED_AT });
    await store.appendEvent({ eventId: "bootstrap-m18-self-extension-created", eventType: "world.revision.created", scope: { kind: "installation" }, worldRevisionId: M18_WORLD_ID, actor: { kind: "migration", milestone: "M18C" }, correlationId: "bootstrap-m18-self-extension", occurredAt: CREATED_AT, recordedAt: CREATED_AT, provenance: { parentWorldRevisionId: M17_WORLD_ID, changedAliases: additions.map(({ name }) => name) } });
    created = true;
  }
  const active = await store.getActiveWorld({ kind: "installation" });
  let activated = false;
  if (active?.worldRevisionId === M17_WORLD_ID) {
    await store.setActiveWorld({ scope: { kind: "installation" }, worldRevisionId: M18_WORLD_ID, expectedCurrent: M17_WORLD_ID, changedAt: CREATED_AT, actor: { kind: "migration", milestone: "M18C" } });
    await store.appendEvent({ eventId: "bootstrap-m18-self-extension-activated", eventType: "world.revision.activated", scope: { kind: "installation" }, worldRevisionId: M18_WORLD_ID, actor: { kind: "migration", milestone: "M18C" }, correlationId: "bootstrap-m18-self-extension", causationId: created ? "bootstrap-m18-self-extension-created" : null, occurredAt: CREATED_AT, recordedAt: CREATED_AT });
    activated = true;
  }
  return { world, toolCatalog: catalog, created, activated, active: (await store.getActiveWorld({ kind: "installation" }))?.worldRevisionId === M18_WORLD_ID };
}
