import { CONFORMANCE_SCENARIOS } from "../src/shadow-replay.mjs";

export const scenarioEvidence = () => CONFORMANCE_SCENARIOS.map((scenarioId) => ({ scenarioId, passed: true, evidence: [`test:${scenarioId}`] }));
export const failureExercises = [{ kind: "failure", passed: true }, { kind: "cancellation", passed: true }, { kind: "restart", passed: true }, { kind: "recovery", passed: true }];
export const fixtures = [
  { id: "deterministic-fixture", comparison: "deterministic", input: { repository: "https://github.com/qwatch/fixture", commit: "a".repeat(40) } },
  { id: "model-fixture", comparison: "model", existingIds: ["contract-1"], evidenceIds: ["object-1"], observedFactIds: ["fact-1"] },
];
export const legacyExecute = async (fixture) => fixture.comparison === "deterministic" ? { commit: fixture.input.commit, gate: "skip-deployment", facts: ["fact-1"] } : { schemaVersion: "semantic-v1", mandatoryGates: { deployment: false }, claims: [{ summary: "Legacy wording", referencedIds: ["contract-1"], evidenceRefs: ["object-1"], observedFactId: "fact-1", confidence: 0.8, basis: "observed", uncertainty: true }] };
export const candidateExecute = async (fixture) => fixture.comparison === "deterministic" ? { facts: ["fact-1"], gate: "skip-deployment", commit: fixture.input.commit } : { schemaVersion: "semantic-v1", mandatoryGates: { deployment: false }, claims: [{ summary: "Candidate wording", referencedIds: ["contract-1"], evidenceRefs: ["object-1"], observedFactId: "fact-1", confidence: 0.7, basis: "evidence", uncertainty: true }] };
