import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { bootstrapFabricFoundry } from "../src/bootstrap-fabric-foundry.mjs";
import { bootstrapLegacyWorld } from "../src/bootstrap-legacy-world.mjs";
import { bootstrapM9aDomainCells, M9A_DOMAIN_CELLS, M9A_DOMAIN_WORLD_IDS, M9A_TOOL_CUTOVERS, M9A_TOOL_WORLD_IDS, M9A_WORLD_ID } from "../src/bootstrap-m9a-domain-cells.mjs";
import { bootstrapRepositoryRunner } from "../src/bootstrap-repository-runner.mjs";
import { bootstrapRunEngine } from "../src/bootstrap-run-engine.mjs";
import { bootstrapScheduler, SCHEDULER_WORLD_ID } from "../src/bootstrap-scheduler.mjs";
import { bootstrapToolCatalog } from "../src/bootstrap-tool-catalog.mjs";
import { FilePreservationStore } from "../src/preservation-store.mjs";

test("cuts over all M9A domain cells one immutable World binding at a time with pointer rollback", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "qwatch-m9a-bootstrap-"));
  try {
    const store = await FilePreservationStore.open(root);
    await bootstrapLegacyWorld(store); await bootstrapToolCatalog(store); await bootstrapFabricFoundry(store); await bootstrapRepositoryRunner(store); await bootstrapRunEngine(store); await bootstrapScheduler(store);
    const first = await bootstrapM9aDomainCells(store); const second = await bootstrapM9aDomainCells(store);
    assert.equal(first.worlds.length, 18); assert.equal(first.activated, true); assert.equal(second.activated, false);
    let parent = await store.getWorldRevision(SCHEDULER_WORLD_ID);
    for (let index = 0; index < M9A_DOMAIN_CELLS.length; index += 1) {
      const cell = M9A_DOMAIN_CELLS[index]; const world = await store.getWorldRevision(M9A_DOMAIN_WORLD_IDS[index]);
      assert.equal(world.parentWorldRevisionId, parent.worldRevisionId);
      const changed = Object.keys(world.capabilityBindings).filter((key) => JSON.stringify(world.capabilityBindings[key]) !== JSON.stringify(parent.capabilityBindings[key]));
      assert.deepEqual(changed, [cell.key]);
      assert.deepEqual(world.capabilityBindings[cell.key], { id: cell.id, version: cell.version });
      assert.equal((await store.getCatalogVersion("capability", cell.id, cell.version)).metadata.interface, cell.interface);
      parent = world;
    }
    let priorCatalog = JSON.parse((await store.getObject((await store.getCatalogVersion("tool-catalog", "qwatch.tool-catalog.current-investigator", "1")).manifestObjectId)).bytes.toString("utf8"));
    for (let index = 0; index < M9A_TOOL_CUTOVERS.length; index += 1) {
      const cutover = M9A_TOOL_CUTOVERS[index]; const world = await store.getWorldRevision(M9A_TOOL_WORLD_IDS[index]);
      assert.equal(world.parentWorldRevisionId, parent.worldRevisionId);
      assert.deepEqual(world.capabilityBindings[`tool.${cutover.name}`], { id: cutover.cell.id, version: cutover.cell.version });
      const catalogRef = world.toolCatalogVersion.split("@"); const catalogRecord = await store.getCatalogVersion("tool-catalog", catalogRef[0], catalogRef[1]);
      const catalog = JSON.parse((await store.getObject(catalogRecord.manifestObjectId)).bytes.toString("utf8"));
      const priorBindings = new Map(priorCatalog.publicTools.map((tool) => [tool.name, tool.binding]));
      const changedAliases = catalog.publicTools.filter((tool) => JSON.stringify(tool.binding) !== JSON.stringify(priorBindings.get(tool.name))).map((tool) => tool.name);
      assert.deepEqual(changedAliases, [cutover.name]);
      priorCatalog = catalog; parent = world;
    }
    assert.equal((await store.getActiveWorld({ kind: "installation" })).worldRevisionId, M9A_WORLD_ID);
    const prior = M9A_TOOL_WORLD_IDS.at(-2);
    await store.setActiveWorld({ scope: { kind: "installation" }, worldRevisionId: prior, expectedCurrent: M9A_WORLD_ID, actor: { kind: "operator", reason: "M9A pointer rollback test" } });
    assert.equal((await store.getActiveWorld({ kind: "installation" })).worldRevisionId, prior);
    await store.setActiveWorld({ scope: { kind: "installation" }, worldRevisionId: M9A_WORLD_ID, expectedCurrent: prior, actor: { kind: "operator", reason: "M9A pointer restore test" } });
  } finally { await rm(root, { recursive: true, force: true }); }
});
