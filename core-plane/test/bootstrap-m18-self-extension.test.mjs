import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { bootstrapLegacyWorld } from "../src/bootstrap-legacy-world.mjs";
import { bootstrapM17ContractSurface } from "../src/bootstrap-m17-contract-surface.mjs";
import { bootstrapM18SelfExtension, M18_CAPABILITY, M18_TOOL_CATALOG, M18_WORLD_ID } from "../src/bootstrap-m18-self-extension.mjs";
import { M12_WORLD_ID } from "../src/bootstrap-m12-seal.mjs";
import { bootstrapToolCatalog, TOOL_GATEWAY_WORLD_ID } from "../src/bootstrap-tool-catalog.mjs";
import { FilePreservationStore } from "../src/preservation-store.mjs";

export async function bootstrapM18Fixture(store) {
  await bootstrapLegacyWorld(store);
  await bootstrapToolCatalog(store);
  const toolWorld = await store.getWorldRevision(TOOL_GATEWAY_WORLD_ID);
  await store.createWorldRevision({ ...toolWorld, worldRevisionId: M12_WORLD_ID, parentWorldRevisionId: TOOL_GATEWAY_WORLD_ID, createdAt: "2026-08-12T00:00:00.000Z" });
  await store.setActiveWorld({ scope: { kind: "installation" }, worldRevisionId: M12_WORLD_ID, expectedCurrent: TOOL_GATEWAY_WORLD_ID, actor: { kind: "test" } });
  await bootstrapM17ContractSurface(store);
  return await bootstrapM18SelfExtension(store);
}

test("publishes the self-extension controller through an immutable successor World", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "qwatch-m18-bootstrap-"));
  try {
    const store = await FilePreservationStore.open(root);
    const first = await bootstrapM18Fixture(store);
    const second = await bootstrapM18SelfExtension(store);
    assert.equal(first.created, true);
    assert.equal(first.activated, true);
    assert.equal(first.active, true);
    assert.equal(second.created, false);
    assert.equal(second.activated, false);
    assert.equal(first.world.toolCatalogVersion, M18_TOOL_CATALOG);
    assert.equal(first.world.parentWorldRevisionId, "qwatch.world.contract-surface@1");
    assert.deepEqual(first.world.capabilityBindings["tool.capability_create"], { id: M18_CAPABILITY.id, version: M18_CAPABILITY.version });
    assert.deepEqual(first.toolCatalog.publicTools.slice(-2).map(({ name }) => name), ["capability_create", "capability_invoke"]);
    assert.equal(first.toolCatalog.publicTools.length, 17);
    assert.equal((await store.getActiveWorld({ kind: "installation" })).worldRevisionId, M18_WORLD_ID);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
