import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { bootstrapFabricFoundry } from "../src/bootstrap-fabric-foundry.mjs"; import { bootstrapLegacyWorld } from "../src/bootstrap-legacy-world.mjs"; import { bootstrapM9aDomainCells } from "../src/bootstrap-m9a-domain-cells.mjs"; import { bootstrapM9bGraphCells, M9B_WORLD_ID } from "../src/bootstrap-m9b-graph-cells.mjs"; import { bootstrapM9cProductCells, M9C_CELLS, M9C_WORLD_ID, M9C_WORLD_IDS } from "../src/bootstrap-m9c-product-cells.mjs"; import { bootstrapRepositoryRunner } from "../src/bootstrap-repository-runner.mjs"; import { bootstrapRunEngine } from "../src/bootstrap-run-engine.mjs"; import { bootstrapScheduler } from "../src/bootstrap-scheduler.mjs"; import { bootstrapToolCatalog } from "../src/bootstrap-tool-catalog.mjs"; import { FilePreservationStore } from "../src/preservation-store.mjs";

test("cuts over manifest, dashboard, learning, and conversation cells one binding at a time", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "qwatch-m9c-bootstrap-"));
  try {
    const store = await FilePreservationStore.open(root); await bootstrapLegacyWorld(store); await bootstrapToolCatalog(store); await bootstrapFabricFoundry(store); await bootstrapRepositoryRunner(store); await bootstrapRunEngine(store); await bootstrapScheduler(store); await bootstrapM9aDomainCells(store); await bootstrapM9bGraphCells(store);
    const first = await bootstrapM9cProductCells(store); const second = await bootstrapM9cProductCells(store); assert.equal(first.worlds.length, 23); assert.equal(first.activated, true); assert.equal(second.activated, false);
    let parent = await store.getWorldRevision(M9B_WORLD_ID);
    for (let index = 0; index < M9C_CELLS.length; index += 1) { const cell = M9C_CELLS[index]; const world = await store.getWorldRevision(M9C_WORLD_IDS[index]); assert.equal(world.parentWorldRevisionId, parent.worldRevisionId); const changed = Object.keys(world.capabilityBindings).filter((key) => JSON.stringify(world.capabilityBindings[key]) !== JSON.stringify(parent.capabilityBindings[key])); assert.deepEqual(changed, [cell.key]); assert.deepEqual(world.capabilityBindings[cell.key], { id: cell.id, version: "2" }); parent = world; }
    assert.equal((await store.getActiveWorld({ kind: "installation" })).worldRevisionId, M9C_WORLD_ID); const prior = M9C_WORLD_IDS.at(-2); await store.setActiveWorld({ scope: { kind: "installation" }, worldRevisionId: prior, expectedCurrent: M9C_WORLD_ID, actor: { kind: "operator", reason: "M9C rollback test" } }); await store.setActiveWorld({ scope: { kind: "installation" }, worldRevisionId: M9C_WORLD_ID, expectedCurrent: prior, actor: { kind: "operator", reason: "M9C restore test" } });
  } finally { await rm(root, { recursive: true, force: true }); }
});
