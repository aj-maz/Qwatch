import { createHash, sign, verify } from "node:crypto";

const canonical = (value) => Array.isArray(value) ? value.map(canonical) : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])])) : value;
const canonicalBytes = (value) => Buffer.from(`${JSON.stringify(canonical(value), null, 2)}\n`);
const hash = (value) => createHash("sha256").update(value).digest("hex");
const shape = (value) => Array.isArray(value) ? [value.length ? shape(value[0]) : null] : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, shape(value[key])])) : typeof value;

export const CONFORMANCE_SCENARIOS = Object.freeze([
  "empty-installation-login", "empty-manual-dao", "github-organization-onboarding", "legacy-repository-first-dao", "multi-repository-pinning", "source-only-skip-gates", "deployment-full-outputs", "missing-rpc-partial", "rpc-rejections", "private-rpc-redaction", "bounded-public-rpc-discovery", "tally-onchain-verification", "worker-death-every-boundary", "checkpoint-rebuild", "semantic-failure-uncertainty", "late-publication-fencing", "reverify-successor", "repository-successor", "cancellation-all-domains", "thread-context-recovery", "conversation-compaction", "failed-response-message-retention", "historical-graph-question", "dashboard-regeneration", "seven-feedback-types", "input-request-lifecycle", "learning-review", "manifest-report-diff", "ui-reactive-updates", "total-fabric-reconstruction", "core-with-fabric-unavailable", "run-local-self-extension",
]);

function validateModelOutput(fixture, legacy, candidate) {
  if (JSON.stringify(shape(legacy)) !== JSON.stringify(shape(candidate))) throw new Error(`${fixture.id}: model output schema changed`);
  if (JSON.stringify(canonical(legacy.mandatoryGates)) !== JSON.stringify(canonical(candidate.mandatoryGates))) throw new Error(`${fixture.id}: mandatory deterministic gates changed`);
  const knownIds = new Set(fixture.existingIds ?? []); const evidence = new Set(fixture.evidenceIds ?? []); const observed = new Set(fixture.observedFactIds ?? []);
  for (const claim of candidate.claims ?? []) {
    if ((claim.referencedIds ?? []).some((id) => !knownIds.has(id))) throw new Error(`${fixture.id}: dangling referenced ID`);
    if ((claim.evidenceRefs ?? []).some((id) => !evidence.has(id))) throw new Error(`${fixture.id}: unresolved evidence reference`);
    if (typeof claim.confidence !== "number" || claim.confidence < 0 || claim.confidence > 1 || typeof claim.basis !== "string" || !claim.basis) throw new Error(`${fixture.id}: invalid confidence/basis`);
    if (claim.observedFactId && !observed.has(claim.observedFactId)) throw new Error(`${fixture.id}: unsupported observed fact`);
  }
  const legacyUncertainty = (legacy.claims ?? []).filter((claim) => claim.uncertainty === true).length;
  const candidateUncertainty = (candidate.claims ?? []).filter((claim) => claim.uncertainty === true).length;
  if (candidateUncertainty < legacyUncertainty) throw new Error(`${fixture.id}: uncertainty was silently removed`);
}

export async function runShadowReplay({ fixtures, legacyExecute, candidateExecute }) {
  const results = [];
  for (const fixture of fixtures) {
    const legacy = await legacyExecute(structuredClone(fixture)); const candidate = await candidateExecute(structuredClone(fixture));
    if (fixture.comparison === "deterministic") {
      const legacyBytes = canonicalBytes(legacy); const candidateBytes = canonicalBytes(candidate);
      if (!legacyBytes.equals(candidateBytes)) throw new Error(`${fixture.id}: deterministic output mismatch`);
      results.push({ fixtureId: fixture.id, comparison: fixture.comparison, passed: true, legacyHash: hash(legacyBytes), candidateHash: hash(candidateBytes) });
    } else if (fixture.comparison === "model") {
      validateModelOutput(fixture, legacy, candidate);
      results.push({ fixtureId: fixture.id, comparison: fixture.comparison, passed: true, legacyHash: hash(canonicalBytes(legacy)), candidateHash: hash(canonicalBytes(candidate)) });
    } else throw new Error(`${fixture.id}: unknown comparison mode`);
  }
  return results;
}

export function validateScenarioEvidence(evidence) {
  if (!Array.isArray(evidence) || evidence.length !== CONFORMANCE_SCENARIOS.length) throw new Error("Conformance evidence must cover all 32 Section 25 scenarios");
  const byId = new Map(evidence.map((entry) => [entry.scenarioId, entry]));
  for (const scenarioId of CONFORMANCE_SCENARIOS) {
    const entry = byId.get(scenarioId);
    if (!entry?.passed || !Array.isArray(entry.evidence) || entry.evidence.length === 0 || entry.evidence.some((item) => typeof item !== "string" || !item)) throw new Error(`Missing passing conformance evidence: ${scenarioId}`);
  }
  if (byId.size !== CONFORMANCE_SCENARIOS.length) throw new Error("Conformance evidence contains unknown or duplicate scenarios");
  return evidence;
}

export function createSignedConformanceEnvelope({ legacyWorldId, candidateWorldId, replayResults, scenarioEvidence, failureExercises, privateKey, publicKey, createdAt = new Date().toISOString() }) {
  validateScenarioEvidence(scenarioEvidence);
  if (!replayResults?.length || replayResults.some((result) => !result.passed)) throw new Error("Every shadow replay must pass before signing");
  const requiredFailures = ["failure", "cancellation", "restart", "recovery"];
  for (const kind of requiredFailures) if (!failureExercises?.some((entry) => entry.kind === kind && entry.passed)) throw new Error(`Missing passing ${kind} exercise`);
  const report = { schemaVersion: "qwatch-conformance-report-v1", legacyWorldId, candidateWorldId, verdict: "pass", createdAt, replayResults, scenarioEvidence, failureExercises };
  const bytes = canonicalBytes(report); const signature = sign(null, bytes, privateKey);
  return { report, reportHash: hash(bytes), signatureAlgorithm: "Ed25519", publicKey: publicKey.export({ type: "spki", format: "pem" }), signature: signature.toString("base64") };
}

export function verifyConformanceEnvelope(envelope) {
  if (envelope?.signatureAlgorithm !== "Ed25519" || envelope?.report?.verdict !== "pass") throw new Error("Invalid conformance envelope");
  const bytes = canonicalBytes(envelope.report);
  if (hash(bytes) !== envelope.reportHash || !verify(null, bytes, envelope.publicKey, Buffer.from(envelope.signature, "base64"))) throw new Error("Conformance signature verification failed");
  validateScenarioEvidence(envelope.report.scenarioEvidence);
  return true;
}

export { canonicalBytes };
