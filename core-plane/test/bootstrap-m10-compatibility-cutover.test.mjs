import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { bootstrapFabricFoundry } from "../src/bootstrap-fabric-foundry.mjs";
import { bootstrapLegacyWorld } from "../src/bootstrap-legacy-world.mjs";
import { bootstrapM9aDomainCells } from "../src/bootstrap-m9a-domain-cells.mjs";
import { bootstrapM9bGraphCells } from "../src/bootstrap-m9b-graph-cells.mjs";
import { bootstrapM9cProductCells, M9C_WORLD_ID } from "../src/bootstrap-m9c-product-cells.mjs";
import { bootstrapM10CompatibilityCutover, M10_CELLS, M10_WORLD_ID, M10_WORLD_IDS } from "../src/bootstrap-m10-compatibility-cutover.mjs";
import { bootstrapRepositoryRunner } from "../src/bootstrap-repository-runner.mjs";
import { bootstrapRunEngine } from "../src/bootstrap-run-engine.mjs";
import { bootstrapScheduler } from "../src/bootstrap-scheduler.mjs";
import { bootstrapToolCatalog } from "../src/bootstrap-tool-catalog.mjs";
import { FilePreservationStore } from "../src/preservation-store.mjs";

test("cuts over HTTP, reactive projections, and unchanged React one binding at a time", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "qwatch-m10-bootstrap-"));
  try {
    const store = await FilePreservationStore.open(root); await bootstrapLegacyWorld(store); await bootstrapToolCatalog(store); await bootstrapFabricFoundry(store); await bootstrapRepositoryRunner(store); await bootstrapRunEngine(store); await bootstrapScheduler(store); await bootstrapM9aDomainCells(store); await bootstrapM9bGraphCells(store); await bootstrapM9cProductCells(store);
    const first = await bootstrapM10CompatibilityCutover(store); const second = await bootstrapM10CompatibilityCutover(store); assert.equal(first.worlds.length, 3); assert.equal(first.activated, true); assert.equal(second.activated, false);
    let parent = await store.getWorldRevision(M9C_WORLD_ID);
    for (let index = 0; index < M10_CELLS.length; index += 1) { const cell = M10_CELLS[index]; const world = await store.getWorldRevision(M10_WORLD_IDS[index]); assert.equal(world.parentWorldRevisionId, parent.worldRevisionId); const changed = Object.keys(world.capabilityBindings).filter((key) => JSON.stringify(world.capabilityBindings[key]) !== JSON.stringify(parent.capabilityBindings[key])); assert.deepEqual(changed, [cell.key]); assert.deepEqual(world.capabilityBindings[cell.key], { id: cell.id, version: "2" }); parent = world; }
    assert.equal((await store.getActiveWorld({ kind: "installation" })).worldRevisionId, M10_WORLD_ID); await store.setActiveWorld({ scope: { kind: "installation" }, worldRevisionId: M9C_WORLD_ID, expectedCurrent: M10_WORLD_ID, actor: { kind: "operator", reason: "M10 rollback test" } }); await store.setActiveWorld({ scope: { kind: "installation" }, worldRevisionId: M10_WORLD_ID, expectedCurrent: M9C_WORLD_ID, actor: { kind: "operator", reason: "M10 restore test" } });
  } finally { await rm(root, { recursive: true, force: true }); }
});
