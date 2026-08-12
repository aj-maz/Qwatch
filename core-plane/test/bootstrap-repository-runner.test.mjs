import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { bootstrapFabricFoundry } from "../src/bootstrap-fabric-foundry.mjs";
import { bootstrapLegacyWorld } from "../src/bootstrap-legacy-world.mjs";
import { bootstrapRepositoryRunner, REPOSITORY_RUNNER_WORLD_ID } from "../src/bootstrap-repository-runner.mjs";
import { bootstrapToolCatalog } from "../src/bootstrap-tool-catalog.mjs";
import { FilePreservationStore } from "../src/preservation-store.mjs";

test("registers nine runner interfaces and activates an immutable M7 successor", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "qwatch-runner-catalog-"));
  try {
    const store = await FilePreservationStore.open(root);
    await bootstrapLegacyWorld(store);
    await bootstrapToolCatalog(store);
    await bootstrapFabricFoundry(store);
    const first = await bootstrapRepositoryRunner(store);
    const second = await bootstrapRepositoryRunner(store);
    assert.equal(first.created, true);
    assert.equal(first.activated, true);
    assert.equal(second.created, false);
    assert.equal(second.activated, false);
    assert.equal(first.world.parentWorldRevisionId, "qwatch.world.fabric-foundry@1");
    assert.deepEqual(first.world.capabilityBindings.repositoryRunnerStack, { id: "qwatch.repository.runner-stack", version: "1" });
    assert.equal(first.toolCatalog.repositoryRunnerDeployment, "qwatch.repository.runner-stack@1");
    const stack = await store.getCatalogVersion("capability", "qwatch.repository.runner-stack", "1");
    const manifest = JSON.parse((await store.getObject(stack.manifestObjectId)).bytes.toString("utf8"));
    assert.equal(manifest.interfaces.length, 9);
    assert.deepEqual(manifest.forbiddenCredentials, ["Core database", "Core object store", "RPC endpoint"]);
    assert.equal((await store.getActiveWorld({ kind: "installation" })).worldRevisionId, REPOSITORY_RUNNER_WORLD_ID);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
