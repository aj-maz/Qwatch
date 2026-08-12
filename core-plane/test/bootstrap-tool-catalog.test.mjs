import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { bootstrapLegacyWorld } from "../src/bootstrap-legacy-world.mjs";
import { bootstrapToolCatalog, TOOL_GATEWAY_WORLD_ID } from "../src/bootstrap-tool-catalog.mjs";
import { FilePreservationStore } from "../src/preservation-store.mjs";

test("materializes 14 investigator and three internal schemas in an activated successor World", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "qwatch-tool-catalog-"));
  try {
    const store = await FilePreservationStore.open(root);
    await bootstrapLegacyWorld(store);
    const first = await bootstrapToolCatalog(store);
    const second = await bootstrapToolCatalog(store);
    assert.equal(first.created, true);
    assert.equal(first.activated, true);
    assert.equal(second.created, false);
    assert.equal(second.activated, false);
    assert.equal(first.toolCatalog.publicTools.length, 14);
    assert.equal(first.toolCatalog.internalTools.length, 3);
    assert.equal(new Set(first.toolCatalog.publicTools.map((tool) => tool.name)).size, 14);
    assert.deepEqual(first.toolCatalog.internalTools.map((tool) => tool.name), ["workspace_intake", "deployment_extract", "repository_facts"]);
    assert.equal((await store.getActiveWorld({ kind: "installation" })).worldRevisionId, TOOL_GATEWAY_WORLD_ID);
    assert.equal(first.world.toolCatalogVersion, "qwatch.tool-catalog.current-investigator@1");
    assert(first.world.capabilityBindings["tool.repository_search"]);
    assert(first.world.capabilityBindings.legacyCapabilityAdapter);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
