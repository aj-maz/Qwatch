import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { bootstrapFabricFoundry } from "../src/bootstrap-fabric-foundry.mjs";
import { bootstrapLegacyWorld, LEGACY_WORLD_ID } from "../src/bootstrap-legacy-world.mjs";
import { bootstrapM9aDomainCells } from "../src/bootstrap-m9a-domain-cells.mjs"; import { bootstrapM9bGraphCells } from "../src/bootstrap-m9b-graph-cells.mjs"; import { bootstrapM9cProductCells } from "../src/bootstrap-m9c-product-cells.mjs"; import { bootstrapM10CompatibilityCutover, M10_WORLD_ID } from "../src/bootstrap-m10-compatibility-cutover.mjs";
import { bootstrapM11Candidate, M11_ACTIVATION_CAPABILITY, M11_WORLD_ID } from "../src/bootstrap-m11-candidate.mjs";
import { bootstrapRepositoryRunner } from "../src/bootstrap-repository-runner.mjs"; import { bootstrapRunEngine } from "../src/bootstrap-run-engine.mjs"; import { bootstrapScheduler } from "../src/bootstrap-scheduler.mjs"; import { bootstrapToolCatalog } from "../src/bootstrap-tool-catalog.mjs";
import { FilePreservationStore } from "../src/preservation-store.mjs";
import { createSignedConformanceEnvelope, runShadowReplay } from "../src/shadow-replay.mjs";
import { RunWorldPins, WorldActivationCoordinator } from "../src/world-activation.mjs";
import { candidateExecute, failureExercises, fixtures, legacyExecute, scenarioEvidence } from "../fixtures/m11-conformance-fixture.mjs";

const readiness = { manifestsValid: true, imagesPinned: true, resourcesResolved: true, datasetsReady: true, toolSchemasValid: true, healthReady: true, lineageComplete: true };

test("stages the complete candidate then activates once at E, drains, preserves run pins, and rolls back by pointer", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "qwatch-m11-activation-"));
  try {
    const store = await FilePreservationStore.open(root); await bootstrapLegacyWorld(store); await bootstrapToolCatalog(store); await bootstrapFabricFoundry(store); await bootstrapRepositoryRunner(store); await bootstrapRunEngine(store); await bootstrapScheduler(store); await bootstrapM9aDomainCells(store); await bootstrapM9bGraphCells(store); await bootstrapM9cProductCells(store); await bootstrapM10CompatibilityCutover(store);
    const candidate = await bootstrapM11Candidate(store); const repeated = await bootstrapM11Candidate(store); assert.equal(candidate.created, true); assert.equal(candidate.active, false); assert.equal(repeated.created, false); assert.equal(candidate.world.parentWorldRevisionId, M10_WORLD_ID); assert.deepEqual(candidate.world.capabilityBindings.worldActivation, { id: M11_ACTIVATION_CAPABILITY.id, version: "1" }); assert.equal((await store.getActiveWorld({ kind: "installation" })).worldRevisionId, M10_WORLD_ID);
    const replayResults = await runShadowReplay({ fixtures, legacyExecute, candidateExecute }); const { privateKey, publicKey } = generateKeyPairSync("ed25519"); const envelope = createSignedConformanceEnvelope({ legacyWorldId: LEGACY_WORLD_ID, candidateWorldId: M11_WORLD_ID, replayResults, scenarioEvidence: scenarioEvidence(), failureExercises, privateKey, publicKey, createdAt: "2026-08-12T02:00:00.000Z" });
    const pins = new RunWorldPins(); pins.pin("workflow-old", M10_WORLD_ID); pins.pin("agent-old", M10_WORLD_ID); assert.throws(() => pins.pin("workflow-old", M11_WORLD_ID), /cannot silently rebase/);
    const coordinator = new WorldActivationCoordinator({ store, candidateWorldId: M11_WORLD_ID, previousWorldId: M10_WORLD_ID, comparisonWorldId: LEGACY_WORLD_ID, pins }); await assert.rejects(() => coordinator.stage({ envelope, readiness: { ...readiness, healthReady: false } }), /readiness is incomplete/); await assert.rejects(() => coordinator.stage({ envelope, readiness, projectionWatermark: -1 }), /has not reached/); const staged = await coordinator.stage({ envelope, readiness, recordedAt: "2026-08-12T02:01:00.000Z" });
    assert(Number.isSafeInteger(staged.sourceWatermark)); const [first, second] = await Promise.allSettled([coordinator.activate({ recordedAt: "2026-08-12T02:02:00.000Z" }), coordinator.activate({ recordedAt: "2026-08-12T02:02:01.000Z" })]); assert.equal(first.status, "fulfilled"); assert.equal(second.status, "rejected"); assert.equal(first.value.activationSequence, staged.sourceWatermark); assert.equal(first.value.draining.acceptsNewRuns, false); assert.equal(coordinator.worldForNewRun(), M11_WORLD_ID); assert.equal(pins.resolve("workflow-old"), M10_WORLD_ID);
    assert.equal((await store.getActiveWorld({ kind: "installation" })).worldRevisionId, M11_WORLD_ID); const activationEvents = store.listEvents().filter((event) => event.eventType === "world.revision.activated" && event.worldRevisionId === M11_WORLD_ID); assert.equal(activationEvents.length, 1); assert.equal(activationEvents[0].provenance.activationSequence, staged.sourceWatermark);
    const beforeRollbackEvents = store.listEvents().length; const rolledBack = await coordinator.rollback({ recordedAt: "2026-08-12T02:03:00.000Z" }); assert.equal(rolledBack.destructiveMigration, false); assert.equal(rolledBack.catchupFromSequence, staged.sourceWatermark); assert.equal(store.listEvents().length, beforeRollbackEvents); assert.equal((await store.getActiveWorld({ kind: "installation" })).worldRevisionId, M10_WORLD_ID);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("fails closed on incomplete readiness, stale projection watermark, or unsigned evidence", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "qwatch-m11-reject-")); try { const store = await FilePreservationStore.open(root); await bootstrapLegacyWorld(store); const fake = { report: { legacyWorldId: LEGACY_WORLD_ID, candidateWorldId: M11_WORLD_ID, verdict: "pass" } }; const coordinator = new WorldActivationCoordinator({ store, candidateWorldId: M11_WORLD_ID, previousWorldId: LEGACY_WORLD_ID }); await assert.rejects(() => coordinator.stage({ envelope: fake, readiness }), /signature|Invalid conformance/); } finally { await rm(root, { recursive: true, force: true }); }
});
