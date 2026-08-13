import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { bootstrapLegacyWorld } from "../src/bootstrap-legacy-world.mjs";
import {
  bootstrapM17ContractSurface,
  M17_CONTRACT_SURFACE_CAPABILITY,
  M17_TOOL_CATALOG,
  M17_WORLD_ID,
} from "../src/bootstrap-m17-contract-surface.mjs";
import { M12_WORLD_ID } from "../src/bootstrap-m12-seal.mjs";
import { bootstrapToolCatalog, TOOL_GATEWAY_WORLD_ID } from "../src/bootstrap-tool-catalog.mjs";
import { FilePreservationStore } from "../src/preservation-store.mjs";

test("appends contract discovery to an immutable successor catalog and activates its World", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "qwatch-m17-contract-surface-"));
  try {
    const store = await FilePreservationStore.open(root);
    await bootstrapLegacyWorld(store);
    await bootstrapToolCatalog(store);
    const toolWorld = await store.getWorldRevision(TOOL_GATEWAY_WORLD_ID);
    await store.createWorldRevision({
      ...toolWorld,
      worldRevisionId: M12_WORLD_ID,
      parentWorldRevisionId: TOOL_GATEWAY_WORLD_ID,
      createdAt: "2026-08-12T00:00:00.000Z",
    });
    await store.setActiveWorld({
      scope: { kind: "installation" },
      worldRevisionId: M12_WORLD_ID,
      expectedCurrent: TOOL_GATEWAY_WORLD_ID,
      actor: { kind: "test" },
    });

    const first = await bootstrapM17ContractSurface(store);
    const second = await bootstrapM17ContractSurface(store);
    assert.equal(first.created, true);
    assert.equal(first.activated, true);
    assert.equal(first.active, true);
    assert.equal(second.created, false);
    assert.equal(second.activated, false);
    assert.equal(first.world.parentWorldRevisionId, M12_WORLD_ID);
    assert.equal(first.world.toolCatalogVersion, M17_TOOL_CATALOG);
    assert.deepEqual(first.world.capabilityBindings[M17_CONTRACT_SURFACE_CAPABILITY.key], {
      id: M17_CONTRACT_SURFACE_CAPABILITY.id,
      version: M17_CONTRACT_SURFACE_CAPABILITY.version,
    });
    assert.equal((await store.getActiveWorld({ kind: "installation" })).worldRevisionId, M17_WORLD_ID);
    assert.equal(first.toolCatalog.publicTools.length, 15);
    assert.equal(first.toolCatalog.publicTools.at(-1).name, "contract_surface_discover");
    assert.equal(first.toolCatalog.publicTools.at(-1).binding.capabilityId, M17_CONTRACT_SURFACE_CAPABILITY.id);
    assert.equal(first.toolCatalog.parentToolCatalogVersion, toolWorld.toolCatalogVersion);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
