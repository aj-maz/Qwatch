import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import test from "node:test";

import { createSignedConformanceEnvelope, runShadowReplay, validateScenarioEvidence, verifyConformanceEnvelope } from "../src/shadow-replay.mjs";
import { buildM11ConformanceEnvelope } from "../src/m11-conformance-suite.mjs";
import { candidateExecute, failureExercises, fixtures, legacyExecute, scenarioEvidence } from "../fixtures/m11-conformance-fixture.mjs";

test("compares deterministic outputs exactly and model outputs by schema, lineage, gates, and uncertainty", async () => {
  const results = await runShadowReplay({ fixtures, legacyExecute, candidateExecute }); assert.equal(results.length, 2); assert(results.every((result) => result.passed)); assert.equal(results[0].legacyHash, results[0].candidateHash); assert.notEqual(results[1].legacyHash, results[1].candidateHash);
  await assert.rejects(() => runShadowReplay({ fixtures: [fixtures[0]], legacyExecute, candidateExecute: async () => ({ mismatch: true }) }), /deterministic output mismatch/);
  await assert.rejects(() => runShadowReplay({ fixtures: [fixtures[1]], legacyExecute, candidateExecute: async () => ({ schemaVersion: "semantic-v1", mandatoryGates: { deployment: false }, claims: [{ summary: "guess", referencedIds: ["missing"], evidenceRefs: ["object-1"], observedFactId: "fact-1", confidence: 0.5, basis: "guess", uncertainty: true }] }) }), /dangling referenced ID/);
});

test("requires all 32 scenarios and signs an immutable, independently verifiable report", async () => {
  const replayResults = await runShadowReplay({ fixtures, legacyExecute, candidateExecute }); const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const envelope = createSignedConformanceEnvelope({ legacyWorldId: "qwatch.world.legacy-wrapped@1", candidateWorldId: "qwatch.world.legacy-compatible@1", replayResults, scenarioEvidence: scenarioEvidence(), failureExercises, privateKey, publicKey, createdAt: "2026-08-12T01:00:00.000Z" });
  assert.equal(verifyConformanceEnvelope(envelope), true); assert.match(envelope.publicKey, /BEGIN PUBLIC KEY/); assert.throws(() => validateScenarioEvidence(scenarioEvidence().slice(1)), /all 32/); assert.throws(() => verifyConformanceEnvelope({ ...envelope, report: { ...envelope.report, verdict: "fail" } }), /Invalid conformance/);
});

test("builds the live M11 signed envelope from 13 exact lanes and the model-validity lane", async () => {
  const envelope = await buildM11ConformanceEnvelope({ createdAt: "2026-08-12T01:30:00.000Z" }); assert.equal(verifyConformanceEnvelope(envelope), true); assert.equal(envelope.report.replayResults.length, 14); assert.equal(envelope.report.scenarioEvidence.length, 32); assert.equal(envelope.report.failureExercises.length, 4);
});
