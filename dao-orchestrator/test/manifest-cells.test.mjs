import assert from "node:assert/strict";
import test from "node:test";

import { assembleManifest13, buildManifestArtifacts, deriveMonitoringPlan, ManifestPublicationStore, MONITORING_TOPICS } from "../src/manifest-cells.mjs";

function manifest() {
  const contractId = "1:0x1111111111111111111111111111111111111111";
  const monitoringPlan = deriveMonitoringPlan({ contracts: [{ id: contractId, address: "0x1111111111111111111111111111111111111111", status: "resolved" }], functions: [{ id: "fn:1", selector: "0x3659cfe6", privilegedCandidate: true }], recommendations: [{ factIds: ["fn:1"], reason: "upgrade", confidence: 0.9, basis: "privileged selector" }] });
  return assembleManifest13({ dao: { id: "dao-1", name: "Fixture DAO" }, run: { id: "run-1", repo: { url: "https://github.com/example/dao", commit: "a".repeat(40) }, completed_phases: ["intake", "graph", "extraction", "resolution", "matching", "facts", "interpretation", "assembly"], createdAt: "2026-08-12T00:00:00.000Z" }, contracts: [{ id: contractId, address: "0x1111111111111111111111111111111111111111", status: "resolved", contractName: "Governor", verification: { rung: "repo_compile", match: "full_match" } }], facts: { functions: [{ id: "fn:1", selector: "0x3659cfe6", privilegedCandidate: true }], roles: [{ id: "role:1", holders: [] }] }, monitoringPlan });
}

test("assembles exact Manifest 1.3 artifacts, report bytes, diff, and monitoring topics", () => {
  const value = manifest(); assert.equal(value.manifest_version, "1.3.0");
  assert.deepEqual(value.monitoring_plan.topics.map((entry) => entry.name), Object.keys(MONITORING_TOPICS)); assert.deepEqual(value.monitoring_plan.selectors, ["0x3659cfe6"]);
  const artifacts = buildManifestArtifacts({ manifest: value });
  assert.match(artifacts.manifest.bytes.toString("utf8"), /"manifest_version": "1.3.0"/); assert.equal(artifacts.manifest.bytes.at(-1), 10);
  assert.match(artifacts.report.bytes.toString("utf8"), /^# Fixture DAO security bootstrap/); assert.equal(artifacts.diff.value.baseline, true);
  assert.ok([artifacts.manifest, artifacts.diff, artifacts.report].every((artifact) => /^[0-9a-f]{64}$/.test(artifact.byteHash)));
});

test("manifest publication rejects late promotion but preserves historical downloads and rebuilds projection", () => {
  const store = new ManifestPublicationStore(); const artifacts = buildManifestArtifacts({ manifest: manifest() });
  assert.equal(store.publish({ publicationId: "manifest-r2", daoId: "dao-1", runId: "run-2", revision: 2, artifacts }).promoted, true);
  assert.equal(store.publish({ publicationId: "manifest-r1-late", daoId: "dao-1", runId: "run-1", revision: 1, artifacts }).promoted, false);
  assert.equal(store.select({ daoId: "dao-1" }).publicationId, "manifest-r2"); assert.equal(store.select({ publicationId: "manifest-r1-late" }).publicationId, "manifest-r1-late");
  assert.deepEqual(store.rebuildProjection(), [{ daoId: "dao-1", publicationId: "manifest-r2", revision: 2 }]);
});
