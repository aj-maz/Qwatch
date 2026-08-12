import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { bootstrapFabricFoundry } from "../src/bootstrap-fabric-foundry.mjs";
import { bootstrapLegacyWorld } from "../src/bootstrap-legacy-world.mjs";
import { bootstrapM9aDomainCells, M9A_WORLD_ID } from "../src/bootstrap-m9a-domain-cells.mjs";
import { bootstrapM9bGraphCells, M9B_CELLS, M9B_CELL_WORLD_IDS, M9B_WORLD_ID } from "../src/bootstrap-m9b-graph-cells.mjs";
import { bootstrapRepositoryRunner } from "../src/bootstrap-repository-runner.mjs";
import { bootstrapRunEngine } from "../src/bootstrap-run-engine.mjs";
import { bootstrapScheduler } from "../src/bootstrap-scheduler.mjs";
import { bootstrapToolCatalog } from "../src/bootstrap-tool-catalog.mjs";
import { FilePreservationStore } from "../src/preservation-store.mjs";

test("cuts over graph cells and knowledge_graph_query through a one-binding World chain", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "qwatch-m9b-bootstrap-"));
  try {
    const store = await FilePreservationStore.open(root);
    await bootstrapLegacyWorld(store); await bootstrapToolCatalog(store); await bootstrapFabricFoundry(store); await bootstrapRepositoryRunner(store); await bootstrapRunEngine(store); await bootstrapScheduler(store); await bootstrapM9aDomainCells(store);
    const first = await bootstrapM9bGraphCells(store); const second = await bootstrapM9bGraphCells(store);
    assert.equal(first.worlds.length, 13); assert.equal(first.activated, true); assert.equal(second.activated, false);
    let parent = await store.getWorldRevision(M9A_WORLD_ID);
    for (let index = 0; index < M9B_CELLS.length; index += 1) {
      const cell = M9B_CELLS[index]; const world = await store.getWorldRevision(M9B_CELL_WORLD_IDS[index]);
      assert.equal(world.parentWorldRevisionId, parent.worldRevisionId);
      const changed = Object.keys(world.capabilityBindings).filter((key) => JSON.stringify(world.capabilityBindings[key]) !== JSON.stringify(parent.capabilityBindings[key]));
      assert.deepEqual(changed, [cell.key]); assert.deepEqual(world.capabilityBindings[cell.key], { id: cell.id, version: cell.version });
      parent = world;
    }
    const final = await store.getWorldRevision(M9B_WORLD_ID); assert.equal(final.parentWorldRevisionId, parent.worldRevisionId); assert.equal(final.toolCatalogVersion, "qwatch.tool-catalog.current-investigator@7");
    assert.deepEqual(final.capabilityBindings["tool.knowledge_graph_query"], { id: "qwatch.graph.query", version: "2" });
    const priorCatalogRecord = await store.getCatalogVersion("tool-catalog", "qwatch.tool-catalog.current-investigator", "6"); const priorCatalog = JSON.parse((await store.getObject(priorCatalogRecord.manifestObjectId)).bytes.toString("utf8"));
    const catalogRecord = await store.getCatalogVersion("tool-catalog", "qwatch.tool-catalog.current-investigator", "7"); const catalog = JSON.parse((await store.getObject(catalogRecord.manifestObjectId)).bytes.toString("utf8"));
    const prior = new Map(priorCatalog.publicTools.map((tool) => [tool.name, tool.binding]));
    assert.deepEqual(catalog.publicTools.filter((tool) => JSON.stringify(tool.binding) !== JSON.stringify(prior.get(tool.name))).map((tool) => tool.name), ["knowledge_graph_query"]);
    assert.equal((await store.getActiveWorld({ kind: "installation" })).worldRevisionId, M9B_WORLD_ID);
    await store.setActiveWorld({ scope: { kind: "installation" }, worldRevisionId: parent.worldRevisionId, expectedCurrent: M9B_WORLD_ID, actor: { kind: "operator", reason: "M9B rollback test" } });
    await store.setActiveWorld({ scope: { kind: "installation" }, worldRevisionId: M9B_WORLD_ID, expectedCurrent: parent.worldRevisionId, actor: { kind: "operator", reason: "M9B restore test" } });
  } finally { await rm(root, { recursive: true, force: true }); }
});
