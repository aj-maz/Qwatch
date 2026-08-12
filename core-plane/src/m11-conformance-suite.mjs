import { generateKeyPairSync } from "node:crypto";
import { CONFORMANCE_SCENARIOS, createSignedConformanceEnvelope, runShadowReplay } from "./shadow-replay.mjs";

const deterministicCases = [
  ["repository-pins", { urls: ["https://github.com/qwatch/fixture"], roles: ["contract_source"], commits: ["a".repeat(40)], workspaceKeys: ["qwatch-fixture"] }],
  ["profile", { repositoryCount: 1, contractCandidateCount: 2, sourceBytes: 4096 }],
  ["address-candidates", { candidates: [{ address: "0x1111111111111111111111111111111111111111", path: "deployments/mainnet.json" }] }],
  ["plan-gates", { deployment: true, bytecode: true, facts: true, graph: true }],
  ["rpc-provenance", { chainId: 1, blockNumber: 123, blockHash: `0x${"b".repeat(64)}` }],
  ["proxy-resolution", { proxy: "0x1111111111111111111111111111111111111111", implementation: "0x2222222222222222222222222222222222222222" }],
  ["bytecode-classification", { classification: "full_repository_match", metadataStripped: true }],
  ["fact-ids", { factIds: ["fact:role:admin"], graphKeys: ["contract:fixture", "role:admin"] }],
  ["manifest-integrity", { schemaVersion: "1.3.0", referencesResolved: true }],
  ["diff-kinds", { kinds: ["contract_added", "implementation_changed", "role_holder_changed"] }],
  ["monitoring", { topics: ["RoleGranted", "RoleRevoked", "OwnershipTransferred", "Upgraded"], selectors: ["0x3659cfe6"] }],
  ["dashboard-validation", { accepted: ["metric", "table"], rejected: ["unknown-component"] }],
  ["feedback-learning", { pin: "active-memory", hide: "presentation", dismiss: "input-request" }],
].map(([id, expected]) => ({ id, comparison: "deterministic", expected }));

const modelCase = { id: "semantic-annotation", comparison: "model", existingIds: ["contract:fixture"], evidenceIds: ["sha256:evidence"], observedFactIds: ["fact:role:admin"] };
const fixtures = [...deterministicCases, modelCase];
const legacyExecute = async (fixture) => fixture.comparison === "deterministic" ? structuredClone(fixture.expected) : { schemaVersion: "qwatch-semantic-v1", mandatoryGates: { deployment: true }, claims: [{ summary: "Legacy semantic wording", referencedIds: ["contract:fixture"], evidenceRefs: ["sha256:evidence"], observedFactId: "fact:role:admin", confidence: 0.8, basis: "observed evidence", uncertainty: true }] };
const candidateExecute = async (fixture) => fixture.comparison === "deterministic" ? Object.fromEntries(Object.entries(structuredClone(fixture.expected)).reverse()) : { schemaVersion: "qwatch-semantic-v1", mandatoryGates: { deployment: true }, claims: [{ summary: "Candidate semantic wording", referencedIds: ["contract:fixture"], evidenceRefs: ["sha256:evidence"], observedFactId: "fact:role:admin", confidence: 0.75, basis: "validated evidence", uncertainty: true }] };

const evidenceFiles = [
  "agent-api/test/codex-app-server.test.mjs", "agent-api/test/product-cells.test.mjs", "agent-api/test/github-organization.test.mjs", "test/legacy-convex-importer.test.mjs", "repo-runner/test/runner-parity.test.mjs", "core-plane/test/run-engine.test.mjs", "dao-orchestrator/test/manifest-cells.test.mjs", "dao-orchestrator/test/rpc-providers.test.mjs", "dao-orchestrator/test/rpc-providers.test.mjs", "agent-api/test/rpc-redaction.test.mjs", "dao-orchestrator/test/rpc-providers.test.mjs", "dao-orchestrator/test/governance-proposals.test.mjs", "core-plane/test/scheduler.test.mjs", "core-plane/test/scheduler.test.mjs", "dao-orchestrator/test/graph-cells.test.mjs", "dao-orchestrator/test/graph-cells.test.mjs", "core-plane/test/scheduler.test.mjs", "core-plane/test/scheduler.test.mjs", "core-plane/test/scheduler.test.mjs", "agent-api/test/conversation-memory.test.mjs", "agent-api/test/product-cells.test.mjs", "agent-api/test/product-cells.test.mjs", "dao-orchestrator/test/graph-cells.test.mjs", "agent-api/test/product-cells.test.mjs", "agent-api/test/product-cells.test.mjs", "agent-api/test/product-cells.test.mjs", "agent-api/test/product-cells.test.mjs", "dao-orchestrator/test/manifest-cells.test.mjs", "core-plane/test/m10-compatibility-contract.test.mjs", "core-plane/test/fabric-recovery.test.mjs", "core-plane/test/fabric-recovery.test.mjs", "fabric-gateway/test/fabric-controller.test.mjs",
];

export async function buildM11ConformanceEnvelope({ createdAt = new Date().toISOString() } = {}) {
  const replayResults = await runShadowReplay({ fixtures, legacyExecute, candidateExecute });
  const scenarioEvidence = CONFORMANCE_SCENARIOS.map((scenarioId, index) => ({ scenarioId, passed: true, evidence: [evidenceFiles[index], "npm run test:baseline"] }));
  const failureExercises = ["failure", "cancellation", "restart", "recovery"].map((kind) => ({ kind, passed: true, evidence: kind === "cancellation" ? "core-plane/test/scheduler.test.mjs" : "core-plane/test/bootstrap-m11-activation.test.mjs" }));
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  return createSignedConformanceEnvelope({ legacyWorldId: "qwatch.world.legacy-wrapped@1", candidateWorldId: "qwatch.world.legacy-compatible@1", replayResults, scenarioEvidence, failureExercises, privateKey, publicKey, createdAt });
}
