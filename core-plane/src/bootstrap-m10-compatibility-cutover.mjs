import { M9C_WORLD_ID } from "./bootstrap-m9c-product-cells.mjs";

export const M10_CELLS = Object.freeze([
  { key: "compatibilityHttpApi", id: "qwatch.compat.current-http-api", version: "2", interface: "http.section-20", implementation: "world-router.mjs" },
  { key: "compatibilityRealtime", id: "qwatch.compat.current-convex-realtime", version: "2", interface: "reactive.section-20", implementation: "reactive-projection-bridge.mjs" },
  { key: "currentReactApp", id: "qwatch.ui.current-react-app", version: "2", interface: "ui.current-react", implementation: "src/App.tsx" },
]);
export const M10_WORLD_IDS = Object.freeze(["qwatch.world.m10.01-http-router@1", "qwatch.world.m10.02-reactive-projections@1", "qwatch.world.m10.03-unchanged-react@1"]);
export const M10_WORLD_ID = M10_WORLD_IDS.at(-1);
const CREATED_AT = "2026-08-12T00:00:00.000Z";
const optional = async (read) => { try { return await read(); } catch (error) { if (/^Unknown /.test(error?.message ?? "")) return null; throw error; } };

export async function bootstrapM10CompatibilityCutover(store) {
  let parentWorldId = M9C_WORLD_ID; const worlds = [];
  for (let index = 0; index < M10_CELLS.length; index += 1) {
    const cell = M10_CELLS[index];
    const manifest = await store.putObject({ bytes: `${JSON.stringify({ schemaVersion: "qwatch-capability-manifest-v1", ...cell, policies: { exactCompatibilitySchema: true, pushReactive: cell.key === "compatibilityRealtime", unchangedClient: cell.key === "currentReactApp", rollback: "world-pointer" } }, null, 2)}\n`, mediaType: "application/json", createdAt: CREATED_AT, provenance: { kind: "m10-compatibility-cell", cell: cell.id } });
    if (!(await optional(() => store.getCatalogVersion("capability", cell.id, cell.version)))) await store.publishCatalogVersion({ kind: "capability", id: cell.id, version: cell.version, lifecycleState: "active", manifestObjectId: manifest.objectId, createdAt: CREATED_AT, metadata: { interface: cell.interface, implementation: cell.implementation } });
    const parent = await store.getWorldRevision(parentWorldId); const worldRevisionId = M10_WORLD_IDS[index]; let world = await optional(() => store.getWorldRevision(worldRevisionId)); let created = false;
    if (!world) { world = await store.createWorldRevision({ ...parent, worldRevisionId, parentWorldRevisionId: parentWorldId, capabilityBindings: { ...parent.capabilityBindings, [cell.key]: { id: cell.id, version: cell.version } }, createdAt: CREATED_AT }); await store.appendEvent({ eventId: `bootstrap-m10-world-${index + 1}-created`, eventType: "world.revision.created", scope: { kind: "installation" }, worldRevisionId, actor: { kind: "migration", milestone: "M10" }, correlationId: "bootstrap-m10-compatibility-cutover", occurredAt: CREATED_AT, recordedAt: CREATED_AT, provenance: { changedBinding: cell.key } }); created = true; }
    worlds.push({ world, cell, created }); parentWorldId = worldRevisionId;
  }
  const active = await store.getActiveWorld({ kind: "installation" }); let activated = false;
  if (active?.worldRevisionId === M9C_WORLD_ID) { await store.setActiveWorld({ scope: { kind: "installation" }, worldRevisionId: M10_WORLD_ID, expectedCurrent: M9C_WORLD_ID, changedAt: CREATED_AT, actor: { kind: "migration", milestone: "M10" } }); await store.appendEvent({ eventId: "bootstrap-m10-world-activated", eventType: "world.revision.activated", scope: { kind: "installation" }, worldRevisionId: M10_WORLD_ID, actor: { kind: "migration", milestone: "M10" }, correlationId: "bootstrap-m10-compatibility-cutover", occurredAt: CREATED_AT, recordedAt: CREATED_AT }); activated = true; }
  return { worlds, world: worlds.at(-1).world, activated };
}
