import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { bootstrapFabricFoundry, FABRIC_WORLD_ID } from "../src/bootstrap-fabric-foundry.mjs";
import { bootstrapLegacyWorld } from "../src/bootstrap-legacy-world.mjs";
import { bootstrapToolCatalog } from "../src/bootstrap-tool-catalog.mjs";
import { FilePreservationStore } from "../src/preservation-store.mjs";

test("activates an immutable Fabric successor with five bounded Foundry tools", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "qwatch-fabric-catalog-"));
  try {
    const store = await FilePreservationStore.open(root);
    await bootstrapLegacyWorld(store);
    await bootstrapToolCatalog(store);
    const first = await bootstrapFabricFoundry(store);
    const second = await bootstrapFabricFoundry(store);
    assert.equal(first.created, true);
    assert.equal(first.activated, true);
    assert.equal(second.created, false);
    assert.equal(second.activated, false);
    assert.equal(first.toolCatalog.publicTools.length, 19);
    assert.equal(first.toolCatalog.internalTools.length, 3);
    assert.deepEqual(first.toolCatalog.publicTools.slice(-5).map((tool) => tool.name), ["fabric_status", "fabric_image_build", "fabric_stack_reconcile", "fabric_stack_inspect", "fabric_stack_remove"]);
    assert.equal(first.world.parentWorldRevisionId, "qwatch.world.tool-gateway@1");
    assert.equal(first.world.capabilityBindings["tool.fabric_stack_reconcile"].id, "qwatch.fabric.foundry");
    assert.equal((await store.getActiveWorld({ kind: "installation" })).worldRevisionId, FABRIC_WORLD_ID);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
