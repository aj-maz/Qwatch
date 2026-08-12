import { M10_WORLD_ID } from "./bootstrap-m10-compatibility-cutover.mjs";

export const M11_WORLD_ID = "qwatch.world.legacy-compatible@1";
export const M11_ACTIVATION_CAPABILITY = Object.freeze({ key: "worldActivation", id: "kernel.world-activation", version: "1", interface: "world.activation", implementation: "world-activation.mjs#WorldActivationCoordinator" });
const CREATED_AT = "2026-08-12T00:00:00.000Z";
const optional = async (read) => { try { return await read(); } catch (error) { if (/^Unknown /.test(error?.message ?? "")) return null; throw error; } };

export async function bootstrapM11Candidate(store) {
  const cell = M11_ACTIVATION_CAPABILITY; const manifest = await store.putObject({ bytes: `${JSON.stringify({ schemaVersion: "qwatch-capability-manifest-v1", id: cell.id, version: cell.version, interfaces: [cell.interface], implementation: cell.implementation, policies: { signedConformanceRequired: true, oneActivationLease: true, activationSequenceRequired: true, pointerCas: true, existingRunsPinned: true, rollback: "pointer-only" } }, null, 2)}\n`, mediaType: "application/json", createdAt: CREATED_AT, provenance: { kind: "m11-activation-cell" } });
  if (!(await optional(() => store.getCatalogVersion("capability", cell.id, cell.version)))) await store.publishCatalogVersion({ kind: "capability", id: cell.id, version: cell.version, lifecycleState: "staged", manifestObjectId: manifest.objectId, createdAt: CREATED_AT, metadata: { interface: cell.interface, implementation: cell.implementation } });
  let world = await optional(() => store.getWorldRevision(M11_WORLD_ID)); let created = false;
  if (!world) { const parent = await store.getWorldRevision(M10_WORLD_ID); world = await store.createWorldRevision({ ...parent, worldRevisionId: M11_WORLD_ID, parentWorldRevisionId: M10_WORLD_ID, capabilityBindings: { ...parent.capabilityBindings, [cell.key]: { id: cell.id, version: cell.version } }, createdAt: CREATED_AT }); await store.appendEvent({ eventId: "bootstrap-m11-candidate-created", eventType: "world.revision.created", scope: { kind: "installation" }, worldRevisionId: M11_WORLD_ID, actor: { kind: "migration", milestone: "M11" }, correlationId: "bootstrap-m11-candidate", occurredAt: CREATED_AT, recordedAt: CREATED_AT, provenance: { stagedOnly: true, changedBinding: cell.key } }); created = true; }
  return { world, created, active: (await store.getActiveWorld({ kind: "installation" }))?.worldRevisionId === M11_WORLD_ID };
}
