import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { PHASES } from "../../dao-orchestrator/src/lib.mjs";
import { LEGACY_BOOTSTRAP_PHASES, LEGACY_BOOTSTRAP_WORKFLOW, validateLegacyBootstrapWorkflow } from "../../shared/legacy-workflow.mjs";
import { bootstrapFabricFoundry } from "../src/bootstrap-fabric-foundry.mjs";
import { bootstrapLegacyWorld } from "../src/bootstrap-legacy-world.mjs";
import { bootstrapRepositoryRunner } from "../src/bootstrap-repository-runner.mjs";
import { bootstrapRunEngine, RUN_ENGINE_WORLD_ID } from "../src/bootstrap-run-engine.mjs";
import { bootstrapToolCatalog } from "../src/bootstrap-tool-catalog.mjs";
import { FilePreservationStore } from "../src/preservation-store.mjs";
import { assertRunTransition, CAPABILITY_TRANSITIONS, STEP_TRANSITIONS, WORKFLOW_TRANSITIONS } from "../src/run-engine.mjs";

test("generic state machines accept only declared transitions and seal terminal checkpoints", () => {
  for (const [kind, transitions] of Object.entries({ workflow: WORKFLOW_TRANSITIONS, step: STEP_TRANSITIONS, capability: CAPABILITY_TRANSITIONS })) {
    for (const [from, targets] of Object.entries(transitions)) for (const to of targets) assert.equal(assertRunTransition(kind, from, to), true);
  }
  assert.throws(() => assertRunTransition("workflow", "completed", "running"), /Invalid/);
  assert.throws(() => assertRunTransition("step", "skipped", "ready"), /Invalid/);
  assert.throws(() => assertRunTransition("step", "pending", "completed"), /Invalid/);
  assert.throws(() => assertRunTransition("capability", "queued", "completed"), /Invalid/);
});

test("legacy recipe is the exact eight-phase orchestrator order with explicit skip/checkpoint rules", () => {
  assert.equal(validateLegacyBootstrapWorkflow(), LEGACY_BOOTSTRAP_WORKFLOW);
  assert.deepEqual(PHASES, LEGACY_BOOTSTRAP_PHASES);
  assert.deepEqual(LEGACY_BOOTSTRAP_WORKFLOW.steps.map((step) => step.ordinal), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(LEGACY_BOOTSTRAP_WORKFLOW.steps.filter((step) => step.skipGate).map((step) => step.key), ["resolution", "matching", "facts", "interpretation"]);
  assert(LEGACY_BOOTSTRAP_WORKFLOW.steps.every((step) => step.checkpoint.requiredOutputs.length > 0));
  assert.throws(() => validateLegacyBootstrapWorkflow({ ...LEGACY_BOOTSTRAP_WORKFLOW, steps: [...LEGACY_BOOTSTRAP_WORKFLOW.steps].reverse() }), /phase order/);
});

test("publishes the immutable workflow and activates a run-engine successor World idempotently", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "qwatch-run-engine-bootstrap-"));
  try {
    const store = await FilePreservationStore.open(root);
    await bootstrapLegacyWorld(store);
    await bootstrapToolCatalog(store);
    await bootstrapFabricFoundry(store);
    await bootstrapRepositoryRunner(store);
    const first = await bootstrapRunEngine(store);
    const second = await bootstrapRunEngine(store);
    assert.equal(first.created, true);
    assert.equal(first.activated, true);
    assert.equal(second.created, false);
    assert.equal(second.activated, false);
    assert.deepEqual(first.world.workflowBindings.legacyBootstrap, { id: "qwatch.workflow.legacy-bootstrap", version: "1" });
    assert.deepEqual(first.world.capabilityBindings.runEngine, { id: "kernel.run-engine", version: "1" });
    assert.equal((await store.getCatalogVersion("capability", "qwatch.phase.intake", "1")).metadata.stepKey, "intake");
    assert.equal((await store.getCatalogVersion("capability", "qwatch.phase.assembly", "1")).metadata.stepKey, "assembly");
    const catalog = await store.getCatalogVersion("workflow", "qwatch.workflow.legacy-bootstrap", "1");
    assert.equal(catalog.manifestObjectId, first.workflowObjectId);
    assert.equal((await store.getActiveWorld({ kind: "installation" })).worldRevisionId, RUN_ENGINE_WORLD_ID);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
