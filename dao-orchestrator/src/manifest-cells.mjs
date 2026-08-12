import { createHash } from "node:crypto";

import { diffManifests, validateManifest } from "./lib.mjs";

const TOPICS = Object.freeze({ RoleGranted: "0x2f8788117e7eff1d82e926ec794901d17c78024a50270940304540a733656f0d", RoleRevoked: "0xf6391f5c32d9c69d2a47ea670b442974b53935d1edc7fd64eb21e047a839171b", OwnershipTransferred: "0x8be0079c531659141344cd1fd0a4f28419497f9722a3daafe3b4186f6b6457e0", Upgraded: "0xbc7cd75a20ee27fd9adebab32041f755214dbc6bffa90cc0225b39da2e5c2d3b" });
const clone = (value) => structuredClone(value);
const bytes = (value) => Buffer.from(typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
const sha256 = (value) => createHash("sha256").update(value).digest("hex");

export function deriveMonitoringPlan({ contracts = [], functions = [], recommendations = [] }) {
  const addresses = [...new Set(contracts.filter((contract) => contract.status === "resolved").map((contract) => contract.address.toLowerCase()))].sort();
  const selectors = [...new Set(functions.filter((fn) => fn.privilegedCandidate && /^0x[0-9a-fA-F]{8}$/.test(fn.selector ?? "")).map((fn) => fn.selector.toLowerCase()))].sort();
  return { topics: Object.entries(TOPICS).map(([name, topic]) => ({ name, topic, addresses })), selectors, recommendations: clone(recommendations) };
}

export function assembleManifest13({ dao, run, repositories = [], contracts = [], facts = { functions: [], roles: [] }, annotations = {}, graph = {}, changes = [], monitoringPlan }) {
  const manifest = { manifest_version: "1.3.0", generated_at: run.completedAt ?? run.updatedAt ?? run.createdAt, dao: clone(dao), run: clone(run), repositories: clone(repositories), contracts: clone(contracts), privileged_functions: clone(facts.functions ?? []), roles: clone(facts.roles ?? []), annotations: clone(annotations), knowledge_graph: clone(graph), changes: clone(changes), monitoring_plan: clone(monitoringPlan ?? deriveMonitoringPlan({ contracts, functions: facts.functions })) };
  return validateManifest(manifest);
}

export function renderBootstrapReport(manifest) {
  validateManifest(manifest);
  const contracts = manifest.contracts ?? []; const changes = manifest.changes ?? [];
  return [`# ${manifest.dao?.name ?? "DAO"} security bootstrap`, "", `Run: ${manifest.run?._id ?? manifest.run?.id ?? "unknown"}`, `Contracts: ${contracts.length}`, `Material changes: ${changes.length}`, "", "## Contracts", "", ...(contracts.length ? contracts.map((contract) => `- ${contract.contractName ?? "Unknown"} — \`${contract.address}\` (${contract.verification?.match ?? "unknown"})`) : ["- No deployed contracts resolved."]), "", "## Monitoring", "", `Watch topics: ${(manifest.monitoring_plan?.topics ?? []).length}`, `High-value selectors: ${(manifest.monitoring_plan?.selectors ?? []).length}`, ""].join("\n");
}

export function buildManifestArtifacts({ previousManifest = null, manifest }) {
  validateManifest(manifest); const diff = previousManifest ? diffManifests(previousManifest, manifest) : { baseline: true, changes: [] }; const report = renderBootstrapReport(manifest);
  return { manifest: { bytes: bytes(manifest), byteHash: sha256(bytes(manifest)), mediaType: "application/json" }, diff: { value: diff, bytes: bytes(diff), byteHash: sha256(bytes(diff)), mediaType: "application/json" }, report: { value: report, bytes: bytes(report), byteHash: sha256(bytes(report)), mediaType: "text/markdown" } };
}

export class ManifestPublicationStore {
  constructor() { this.records = new Map(); this.activeByDao = new Map(); }
  publish({ publicationId, daoId, runId, revision, artifacts }) {
    if (this.records.has(publicationId)) throw new Error("duplicate_manifest_publication");
    for (const artifact of [artifacts.manifest, artifacts.diff, artifacts.report]) if (!/^[0-9a-f]{64}$/.test(artifact.byteHash) || sha256(artifact.bytes) !== artifact.byteHash) throw new Error("invalid_manifest_artifact");
    const record = { publicationId, daoId, runId, revision, artifacts, status: "completed" }; this.records.set(publicationId, record);
    const active = this.records.get(this.activeByDao.get(daoId)); const promoted = !active || revision >= active.revision; if (promoted) this.activeByDao.set(daoId, publicationId);
    return { publication: clone(record), promoted };
  }
  select({ daoId, publicationId } = {}) { const record = this.records.get(publicationId ?? this.activeByDao.get(daoId)); return record ? clone(record) : null; }
  rebuildProjection() { return [...this.activeByDao.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([daoId, publicationId]) => ({ daoId, publicationId, revision: this.records.get(publicationId).revision })); }
}

export { TOPICS as MONITORING_TOPICS };
