import { CONFORMANCE_SCENARIOS } from "./shadow-replay.mjs";
import { LEGACY_SERVICES, LEGACY_WORLD_ID } from "./bootstrap-legacy-world.mjs";

export const COMPLETION_REQUIREMENTS = Object.freeze(["complete-compatible-world", "unchanged-react", "all-user-journeys", "legacy-id-path-readable", "native-lineage", "sol-medium-heterogeneous-agents", "rootless-fabric-control", "run-local-self-extension", "fabric-total-loss-restore", "wrapped-world-retained"]);

export class LegacyRuntimeSeal {
  #sealed = false;
  seal({ observationWindowComplete, conformanceReportHash, legacyArchiveObjectId }) { if (!observationWindowComplete || !/^([0-9a-f]{64}|sha256:[0-9a-f]{64})$/.test(conformanceReportHash ?? "") || !/^sha256:[0-9a-f]{64}$/.test(legacyArchiveObjectId ?? "")) throw new Error("Legacy seal requires observation, conformance, and immutable archive evidence"); this.#sealed = true; return { sealed: true, mode: "read-only-recovery", conformanceReportHash, legacyArchiveObjectId }; }
  authorizeWrite(input) {
    if (!this.#sealed) return true;
    const allowed = input?.actor === "kernel.projection-engine@1" && input?.target === "compatibility-projection" && ["upsert", "delete"].includes(input?.operation) && typeof input?.sourceEventId === "string" && input.sourceEventId && /^sha256:[0-9a-f]{64}$/.test(input?.sourceObjectId ?? "");
    if (!allowed) throw new Error("Legacy runtime is sealed read-only; only event-backed compatibility projection writes are allowed");
    return true;
  }
  get sealed() { return this.#sealed; }
}

export async function verifyRetainedLegacyWorld(store) {
  const world = await store.getWorldRevision(LEGACY_WORLD_ID); const manifests = [];
  for (const [binding, id] of LEGACY_SERVICES) { const pinned = world.capabilityBindings[binding]; if (pinned?.id !== id || pinned.version !== "1") throw new Error(`Legacy binding is not retained: ${binding}`); const catalog = await store.getCatalogVersion("capability", id, "1"); const object = await store.getObject(catalog.manifestObjectId); const manifest = JSON.parse(object.bytes.toString("utf8")); if (!manifest.wrapped || manifest.sourceBaseline !== "qwatch.world.source-baseline@1") throw new Error(`Legacy manifest is not recoverable: ${binding}`); manifests.push({ binding, catalog, objectId: catalog.manifestObjectId }); }
  return { worldRevisionId: world.worldRevisionId, sourceBaseline: "qwatch.world.source-baseline@1", manifests };
}

function validateLedger(entries, required, label) { const byId = new Map((entries ?? []).map((entry) => [entry.id, entry])); if (byId.size !== required.length) throw new Error(`${label} evidence count is incomplete`); for (const id of required) { const entry = byId.get(id); if (!entry?.passed || !Array.isArray(entry.evidence) || entry.evidence.length === 0) throw new Error(`Missing passing ${label} evidence: ${id}`); } return true; }
export function validateCompletionEvidence({ completion, scenarios }) { validateLedger(completion, COMPLETION_REQUIREMENTS, "completion"); validateLedger((scenarios ?? []).map((entry) => ({ ...entry, id: entry.id ?? entry.scenarioId })), CONFORMANCE_SCENARIOS, "scenario"); return { passed: true, completionCount: COMPLETION_REQUIREMENTS.length, scenarioCount: CONFORMANCE_SCENARIOS.length }; }
