import { SCHEDULER_WORLD_ID } from "./bootstrap-scheduler.mjs";
import { INTERNAL_TOOL_DEFINITIONS, INVESTIGATOR_TOOL_DEFINITIONS, TOOL_BINDINGS } from "../../shared/investigator-tools.mjs";

export const M9A_DOMAIN_CELLS = Object.freeze([
  { key: "rpcProviderRegistry", id: "qwatch.rpc.provider-registry", interface: "rpc.provider.registry", implementation: "rpc-providers.mjs#createRpcProviderRegistry" },
  { key: "rpcPrivateRegister", id: "qwatch.rpc.private-register", interface: "rpc.provider.registerPrivate", implementation: "domain-cells.mjs#rpc.provider.registerPrivate" },
  { key: "rpcPublicRegister", id: "qwatch.rpc.public-register", interface: "rpc.provider.registerPublic", implementation: "domain-cells.mjs#rpc.provider.registerPublic" },
  { key: "rpcProviderForget", id: "qwatch.rpc.provider-forget", interface: "rpc.provider.forget", implementation: "domain-cells.mjs#rpc.provider.forget" },
  { key: "rpcReadonlyCall", id: "qwatch.rpc.readonly-call", interface: "rpc.readonly.call", implementation: "domain-cells.mjs#rpc.readonly.call" },
  { key: "rpcPublicDiscovery", id: "qwatch.rpc.public-discovery-agent", interface: "rpc.provider.discoverPublic", implementation: "domain-cells.mjs#rpc.provider.discoverPublic" },
  { key: "chainSnapshot", id: "qwatch.chain.snapshot", interface: "chain.snapshot", implementation: "domain-cells.mjs#chain.snapshot" },
  { key: "contractRuntimeResolution", id: "qwatch.contract.runtime-resolution", interface: "contract.runtime.resolve", implementation: "domain-cells.mjs#contract.runtime.resolve" },
  { key: "governanceTimelockCrawl", id: "qwatch.governance.timelock-crawl", interface: "governance.timelock.crawl", implementation: "domain-cells.mjs#governance.timelock.crawl" },
  { key: "contractBytecodeMatch", id: "qwatch.contract.bytecode-match", interface: "contract.bytecode.match", implementation: "domain-cells.mjs#contract.bytecode.match" },
  { key: "contractSourcifyLookup", id: "qwatch.contract.sourcify-lookup", interface: "contract.sourcify.lookup", implementation: "domain-cells.mjs#contract.sourcify.lookup" },
  { key: "governancePermissionReplay", id: "qwatch.governance.permission-replay", interface: "governance.permission.replay", implementation: "domain-cells.mjs#governance.permission.replay" },
  { key: "governanceTallyProposal", id: "qwatch.governance.tally-proposal-read", interface: "governance.tally.read", implementation: "governance-proposals.mjs#readGovernanceProposal" },
].map((cell) => Object.freeze({ ...cell, version: "2" })));

const CREATED_AT = "2026-08-12T00:00:00.000Z";
const M9A_INVESTIGATOR_TOOL_DEFINITIONS = INVESTIGATOR_TOOL_DEFINITIONS.filter((definition) => definition.name !== "contract_surface_discover");
const M9A_INTERNAL_TOOL_DEFINITIONS = INTERNAL_TOOL_DEFINITIONS.filter((definition) => definition.name !== "contract_surface_discover");
const optional = async (read) => { try { return await read(); } catch (error) { if (/^Unknown /.test(error?.message ?? "")) return null; throw error; } };
const slug = (key) => key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
export const M9A_TOOL_CUTOVERS = Object.freeze([
  { name: "rpc_provider_status", cellKey: "rpcProviderRegistry" },
  { name: "rpc_provider_register", cellKey: "rpcPrivateRegister" },
  { name: "rpc_provider_register_public", cellKey: "rpcPublicRegister" },
  { name: "rpc_provider_forget", cellKey: "rpcProviderForget" },
  { name: "governance_proposal_read", cellKey: "governanceTallyProposal" },
].map((entry) => Object.freeze({ ...entry, cell: M9A_DOMAIN_CELLS.find((cell) => cell.key === entry.cellKey) })));
export const M9A_DOMAIN_WORLD_IDS = Object.freeze(M9A_DOMAIN_CELLS.map((cell, index) => `qwatch.world.m9a.${String(index + 1).padStart(2, "0")}-${slug(cell.key)}@1`));
export const M9A_TOOL_WORLD_IDS = Object.freeze(M9A_TOOL_CUTOVERS.map((entry, index) => `qwatch.world.m9a.tool.${String(index + 1).padStart(2, "0")}-${entry.name.replaceAll("_", "-")}@1`));
export const M9A_WORLD_IDS = Object.freeze([...M9A_DOMAIN_WORLD_IDS, ...M9A_TOOL_WORLD_IDS]);
export const M9A_WORLD_ID = M9A_WORLD_IDS.at(-1);

function toolCatalog(version, replacements) {
  const decorate = (definition) => {
    const replacement = replacements.get(definition.name);
    return { ...definition, binding: replacement ? { ...TOOL_BINDINGS[definition.name], capabilityId: replacement.id, version: replacement.version } : TOOL_BINDINGS[definition.name] };
  };
  return { schemaVersion: "qwatch-tool-catalog-v1", id: "qwatch.tool-catalog.current-investigator", version, publicTools: M9A_INVESTIGATOR_TOOL_DEFINITIONS.map(decorate), internalTools: M9A_INTERNAL_TOOL_DEFINITIONS.map(decorate), compatibilityAdapter: "qwatch.compat.legacy-capability-adapter@1" };
}

export async function bootstrapM9aDomainCells(store) {
  let parentWorldId = SCHEDULER_WORLD_ID;
  const worlds = [];
  for (let index = 0; index < M9A_DOMAIN_CELLS.length; index += 1) {
    const cell = M9A_DOMAIN_CELLS[index];
    const manifest = await store.putObject({ bytes: `${JSON.stringify({ schemaVersion: "qwatch-capability-manifest-v1", id: cell.id, version: cell.version, interfaces: [cell.interface], implementation: cell.implementation, policies: { worldPinned: true, readOnlyRpcAllowlist: cell.key === "rpcReadonlyCall", redactedResources: cell.key.startsWith("rpc"), deterministicFixtures: true, partialWarnings: ["contractRuntimeResolution", "governanceTimelockCrawl", "governancePermissionReplay"].includes(cell.key) } }, null, 2)}\n`, mediaType: "application/json", createdAt: CREATED_AT, provenance: { kind: "m9a-domain-cell", cell: cell.id } });
    if (!(await optional(() => store.getCatalogVersion("capability", cell.id, cell.version)))) await store.publishCatalogVersion({ kind: "capability", id: cell.id, version: cell.version, lifecycleState: "active", manifestObjectId: manifest.objectId, createdAt: CREATED_AT, metadata: { interface: cell.interface, implementation: cell.implementation } });
    const parent = await store.getWorldRevision(parentWorldId);
    const worldRevisionId = M9A_DOMAIN_WORLD_IDS[index];
    let world = await optional(() => store.getWorldRevision(worldRevisionId));
    let created = false;
    if (!world) {
      world = await store.createWorldRevision({ ...parent, worldRevisionId, parentWorldRevisionId: parentWorldId, capabilityBindings: { ...parent.capabilityBindings, [cell.key]: { id: cell.id, version: cell.version } }, createdAt: CREATED_AT });
      await store.appendEvent({ eventId: `bootstrap-m9a-world-${String(index + 1).padStart(2, "0")}-created`, eventType: "world.revision.created", scope: { kind: "installation" }, worldRevisionId, actor: { kind: "migration", milestone: "M9A" }, correlationId: "bootstrap-m9a-domain-cells", occurredAt: CREATED_AT, recordedAt: CREATED_AT, provenance: { changedBinding: cell.key } });
      created = true;
    }
    worlds.push({ world, cell, created });
    parentWorldId = worldRevisionId;
  }
  const replacements = new Map();
  for (let index = 0; index < M9A_TOOL_CUTOVERS.length; index += 1) {
    const cutover = M9A_TOOL_CUTOVERS[index]; replacements.set(cutover.name, cutover.cell);
    const version = String(index + 2); const catalog = toolCatalog(version, replacements);
    const catalogObject = await store.putObject({ bytes: `${JSON.stringify(catalog, null, 2)}\n`, mediaType: "application/json", createdAt: CREATED_AT, provenance: { kind: "m9a-tool-catalog", changedAlias: cutover.name } });
    if (!(await optional(() => store.getCatalogVersion("tool-catalog", catalog.id, version)))) await store.publishCatalogVersion({ kind: "tool-catalog", id: catalog.id, version, lifecycleState: "active", manifestObjectId: catalogObject.objectId, createdAt: CREATED_AT, metadata: { milestone: "M9A", changedAlias: cutover.name } });
    const parent = await store.getWorldRevision(parentWorldId); const worldRevisionId = M9A_TOOL_WORLD_IDS[index];
    let world = await optional(() => store.getWorldRevision(worldRevisionId)); let created = false;
    if (!world) {
      world = await store.createWorldRevision({ ...parent, worldRevisionId, parentWorldRevisionId: parentWorldId, toolCatalogVersion: `${catalog.id}@${version}`, capabilityBindings: { ...parent.capabilityBindings, [`tool.${cutover.name}`]: { id: cutover.cell.id, version: cutover.cell.version } }, createdAt: CREATED_AT });
      await store.appendEvent({ eventId: `bootstrap-m9a-tool-${String(index + 1).padStart(2, "0")}-created`, eventType: "world.revision.created", scope: { kind: "installation" }, worldRevisionId, actor: { kind: "migration", milestone: "M9A" }, correlationId: "bootstrap-m9a-domain-cells", occurredAt: CREATED_AT, recordedAt: CREATED_AT, provenance: { changedToolAlias: cutover.name } });
      created = true;
    }
    worlds.push({ world, cutover, created }); parentWorldId = worldRevisionId;
  }
  const active = await store.getActiveWorld({ kind: "installation" });
  let activated = false;
  if (active?.worldRevisionId === SCHEDULER_WORLD_ID) {
    await store.setActiveWorld({ scope: { kind: "installation" }, worldRevisionId: M9A_WORLD_ID, expectedCurrent: SCHEDULER_WORLD_ID, changedAt: CREATED_AT, actor: { kind: "migration", milestone: "M9A" } });
    await store.appendEvent({ eventId: "bootstrap-m9a-domain-world-activated", eventType: "world.revision.activated", scope: { kind: "installation" }, worldRevisionId: M9A_WORLD_ID, actor: { kind: "migration", milestone: "M9A" }, correlationId: "bootstrap-m9a-domain-cells", occurredAt: CREATED_AT, recordedAt: CREATED_AT });
    activated = true;
  }
  return { worlds, world: worlds.at(-1).world, activated };
}
