import { INVESTIGATOR_TOOL_DEFINITIONS, TOOL_BINDINGS } from "../../shared/investigator-tools.mjs";
import { M12_WORLD_ID } from "./bootstrap-m12-seal.mjs";

export const M17_WORLD_ID = "qwatch.world.contract-surface@1";
export const M17_TOOL_CATALOG = "qwatch.tool-catalog.contract-surface@1";
export const M17_CONTRACT_SURFACE_CAPABILITY = Object.freeze({
  key: "tool.contract_surface_discover",
  id: "qwatch.contract.surface-discover",
  version: "1",
  interface: "contract.surface-discover",
  implementation: "dao-orchestrator/src/contract-surface.mjs",
});

const CREATED_AT = "2026-08-13T00:00:00.000Z";

async function optional(read) {
  try {
    return await read();
  } catch (error) {
    if (/^Unknown /.test(error?.message ?? "")) return null;
    throw error;
  }
}

function splitCatalogRef(reference) {
  const separator = reference.lastIndexOf("@");
  if (separator < 1) throw new Error(`Invalid tool catalog reference: ${reference}`);
  return { id: reference.slice(0, separator), version: reference.slice(separator + 1) };
}

export async function bootstrapM17ContractSurface(store) {
  const definition = INVESTIGATOR_TOOL_DEFINITIONS.find((tool) => tool.name === "contract_surface_discover");
  const binding = TOOL_BINDINGS.contract_surface_discover;
  if (!definition || !binding) throw new Error("Contract-surface tool definition and binding are required");

  const schema = await store.putObject({
    bytes: `${JSON.stringify({ schemaVersion: "json-schema-draft-07", alias: definition.name, inputSchema: definition.inputSchema }, null, 2)}\n`,
    mediaType: "application/schema+json",
    createdAt: CREATED_AT,
    provenance: { kind: "m17-contract-surface-schema", alias: definition.name },
  });
  if (!(await optional(() => store.getCatalogVersion("schema", `qwatch.schema.tool.${definition.name}`, "1")))) {
    await store.publishCatalogVersion({
      kind: "schema",
      id: `qwatch.schema.tool.${definition.name}`,
      version: "1",
      lifecycleState: "active",
      manifestObjectId: schema.objectId,
      createdAt: CREATED_AT,
      metadata: { alias: definition.name, visibility: "investigator" },
    });
  }

  const capabilityManifest = await store.putObject({
    bytes: `${JSON.stringify({
      schemaVersion: "qwatch-capability-manifest-v1",
      id: binding.capabilityId,
      version: binding.version,
      providedInterfaces: [{ alias: definition.name, operation: binding.operation, schema: `qwatch.schema.tool.${definition.name}@1` }],
      implementation: M17_CONTRACT_SURFACE_CAPABILITY.implementation,
      policies: { readOnly: true, ownershipInference: "forbidden", rawBytecodeOutput: "forbidden", boundedResults: 200 },
    }, null, 2)}\n`,
    mediaType: "application/json",
    createdAt: CREATED_AT,
    provenance: { kind: "m17-contract-surface-capability" },
  });
  if (!(await optional(() => store.getCatalogVersion("capability", binding.capabilityId, binding.version)))) {
    await store.publishCatalogVersion({
      kind: "capability",
      id: binding.capabilityId,
      version: binding.version,
      lifecycleState: "active",
      manifestObjectId: capabilityManifest.objectId,
      createdAt: CREATED_AT,
      metadata: { interface: M17_CONTRACT_SURFACE_CAPABILITY.interface, operation: binding.operation },
    });
  }

  const parent = await store.getWorldRevision(M12_WORLD_ID);
  const parentCatalogRef = splitCatalogRef(parent.toolCatalogVersion);
  const parentCatalogRecord = await store.getCatalogVersion("tool-catalog", parentCatalogRef.id, parentCatalogRef.version);
  const parentCatalog = JSON.parse((await store.getObject(parentCatalogRecord.manifestObjectId)).bytes.toString("utf8"));
  const publicTools = parentCatalog.publicTools.some((tool) => tool.name === definition.name)
    ? parentCatalog.publicTools
    : [...parentCatalog.publicTools, { ...definition, binding }];
  const catalogManifest = {
    ...parentCatalog,
    id: "qwatch.tool-catalog.contract-surface",
    version: "1",
    publicTools,
    parentToolCatalogVersion: parent.toolCatalogVersion,
  };
  const catalogObject = await store.putObject({
    bytes: `${JSON.stringify(catalogManifest, null, 2)}\n`,
    mediaType: "application/json",
    createdAt: CREATED_AT,
    provenance: { kind: "m17-contract-surface-tool-catalog", parent: parent.toolCatalogVersion },
  });
  if (!(await optional(() => store.getCatalogVersion("tool-catalog", "qwatch.tool-catalog.contract-surface", "1")))) {
    await store.publishCatalogVersion({
      kind: "tool-catalog",
      id: "qwatch.tool-catalog.contract-surface",
      version: "1",
      lifecycleState: "active",
      manifestObjectId: catalogObject.objectId,
      createdAt: CREATED_AT,
      metadata: { publicToolCount: publicTools.length, internalToolCount: parentCatalog.internalTools.length, parent: parent.toolCatalogVersion },
    });
  }

  let world = await optional(() => store.getWorldRevision(M17_WORLD_ID));
  let created = false;
  if (!world) {
    world = await store.createWorldRevision({
      ...parent,
      worldRevisionId: M17_WORLD_ID,
      parentWorldRevisionId: M12_WORLD_ID,
      capabilityBindings: { ...parent.capabilityBindings, [M17_CONTRACT_SURFACE_CAPABILITY.key]: { id: binding.capabilityId, version: binding.version } },
      toolCatalogVersion: M17_TOOL_CATALOG,
      createdAt: CREATED_AT,
    });
    await store.appendEvent({
      eventId: "bootstrap-m17-contract-surface-created",
      eventType: "world.revision.created",
      scope: { kind: "installation" },
      worldRevisionId: M17_WORLD_ID,
      actor: { kind: "migration", milestone: "M17B" },
      correlationId: "bootstrap-m17-contract-surface",
      occurredAt: CREATED_AT,
      recordedAt: CREATED_AT,
      provenance: { parentWorldRevisionId: M12_WORLD_ID, changedBinding: M17_CONTRACT_SURFACE_CAPABILITY.key },
    });
    created = true;
  }

  const active = await store.getActiveWorld({ kind: "installation" });
  let activated = false;
  if (active?.worldRevisionId === M12_WORLD_ID) {
    await store.setActiveWorld({
      scope: { kind: "installation" },
      worldRevisionId: M17_WORLD_ID,
      expectedCurrent: M12_WORLD_ID,
      changedAt: CREATED_AT,
      actor: { kind: "migration", milestone: "M17B" },
    });
    await store.appendEvent({
      eventId: "bootstrap-m17-contract-surface-activated",
      eventType: "world.revision.activated",
      scope: { kind: "installation" },
      worldRevisionId: M17_WORLD_ID,
      actor: { kind: "migration", milestone: "M17B" },
      correlationId: "bootstrap-m17-contract-surface",
      causationId: created ? "bootstrap-m17-contract-surface-created" : null,
      occurredAt: CREATED_AT,
      recordedAt: CREATED_AT,
    });
    activated = true;
  }
  return { world, toolCatalog: catalogManifest, created, activated, active: (await store.getActiveWorld({ kind: "installation" }))?.worldRevisionId === M17_WORLD_ID };
}
