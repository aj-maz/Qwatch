import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { bootstrapFabricFoundry } from "../src/bootstrap-fabric-foundry.mjs";
import { bootstrapLegacyWorld } from "../src/bootstrap-legacy-world.mjs";
import { bootstrapRepositoryRunner } from "../src/bootstrap-repository-runner.mjs";
import { bootstrapRunEngine } from "../src/bootstrap-run-engine.mjs";
import { bootstrapScheduler, SCHEDULER_WORLD_ID } from "../src/bootstrap-scheduler.mjs";
import { bootstrapToolCatalog } from "../src/bootstrap-tool-catalog.mjs";
import { FilePreservationStore } from "../src/preservation-store.mjs";

test("activates immutable scheduler and rebuildable run projections", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "qwatch-scheduler-bootstrap-"));
  try {
    const store = await FilePreservationStore.open(root);
    await bootstrapLegacyWorld(store); await bootstrapToolCatalog(store); await bootstrapFabricFoundry(store); await bootstrapRepositoryRunner(store); await bootstrapRunEngine(store);
    const first = await bootstrapScheduler(store); const second = await bootstrapScheduler(store);
    assert.equal(first.created, true); assert.equal(first.activated, true); assert.equal(second.created, false); assert.equal(second.activated, false);
    assert.deepEqual(first.world.capabilityBindings.scheduler, { id: "kernel.scheduler", version: "1" });
    assert.deepEqual(first.world.capabilityBindings.runProjection, { id: "qwatch.projection.legacy-run-state", version: "1" });
    assert.equal((await store.getActiveWorld({ kind: "installation" })).worldRevisionId, SCHEDULER_WORLD_ID);
  } finally { await rm(root, { recursive: true, force: true }); }
});
