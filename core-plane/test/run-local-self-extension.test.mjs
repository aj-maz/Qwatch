import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { bootstrapLegacyWorld } from "../src/bootstrap-legacy-world.mjs";
import { bootstrapToolCatalog, TOOL_GATEWAY_WORLD_ID } from "../src/bootstrap-tool-catalog.mjs";
import { FilePreservationStore } from "../src/preservation-store.mjs";
import { createRunLocalExtension } from "../src/run-local-self-extension.mjs";

const digest = (character) => `sha256:${character.repeat(64)}`;
const tool = (name) => ({
  name,
  description: "Resolve a bounded public governance surface for the selected run.",
  inputSchema: { type: "object", properties: { runId: { type: "string", maxLength: 128 }, url: { type: "string", maxLength: 2_000 } }, required: ["runId", "url"], additionalProperties: false },
  outputSchema: { type: "object", properties: { addresses: { type: "array", maxItems: 100, items: { type: "string", maxLength: 42 } } }, required: ["addresses"], additionalProperties: false },
});

test("publishes supplied extension interfaces and chains atomic run-local successor Worlds", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "qwatch-extension-publication-"));
  try {
    const store = await FilePreservationStore.open(root);
    await bootstrapLegacyWorld(store);
    await bootstrapToolCatalog(store);
    const common = { runId: "run_extension_123", gap: { objective: "Resolve missing public governance metadata for this run.", basis: "No active capability covers this source.", assumptions: ["Only public data is used."], limitations: ["The source may be incomplete."] }, fabricBuildReceipt: { verified: true, builder: "qwatch.fabric.foundry@1" }, createdByAgentRunId: "agent-run-root", createdAt: "2026-08-13T01:00:00.000Z" };

    await assert.rejects(createRunLocalExtension(store, { ...common, parentWorldId: TOOL_GATEWAY_WORLD_ID, extensionId: "qwatch.extension.rejected", tool: tool("ext_rejected"), imageDigest: digest("a"), fabricBuildReceipt: { verified: false } }), /verified Fabric build receipt/);
    assert.equal(await store.getActiveWorld({ kind: "run", id: common.runId }), null);

    const first = await createRunLocalExtension(store, { ...common, parentWorldId: TOOL_GATEWAY_WORLD_ID, extensionId: "qwatch.extension.cactus", tool: tool("ext_cactus_discover"), imageReference: "qwatch-fabric/extensions/cactus:fixture", imageDigest: digest("b"), requestHash: "c".repeat(64), networkPolicy: "egress" });
    const firstCatalogRef = first.world.toolCatalogVersion.split("@");
    const firstCatalogRecord = await store.getCatalogVersion("tool-catalog", firstCatalogRef[0], firstCatalogRef[1]);
    const firstCatalog = JSON.parse((await store.getObject(firstCatalogRecord.manifestObjectId)).bytes.toString("utf8"));
    const published = firstCatalog.publicTools.at(-1);
    assert.equal(published.name, "ext_cactus_discover");
    assert.deepEqual(published.outputSchema, tool("ext_cactus_discover").outputSchema);
    assert.deepEqual(published.binding, { capabilityId: "qwatch.extension.cactus", version: "c".repeat(16), operation: "invoke", networkPolicy: "egress" });
    assert.equal(first.world.imageDigests["qwatch.extension.cactus"], digest("b"));

    const second = await createRunLocalExtension(store, { ...common, parentWorldId: first.world.worldRevisionId, extensionId: "qwatch.extension.forum", tool: tool("ext_forum_discover"), imageDigest: digest("d"), requestHash: "e".repeat(64) });
    assert.equal((await store.getActiveWorld({ kind: "run", id: common.runId })).worldRevisionId, second.world.worldRevisionId);
    assert.equal((await store.getWorldRevision(first.world.worldRevisionId)).worldRevisionId, first.world.worldRevisionId);
    assert.equal(second.world.parentWorldRevisionId, first.world.worldRevisionId);
    assert.equal(second.world.imageDigests["qwatch.extension.cactus"], digest("b"));

    await assert.rejects(createRunLocalExtension(store, { ...common, parentWorldId: second.world.worldRevisionId, extensionId: "qwatch.extension.collision", tool: tool("ext_cactus_discover"), imageDigest: digest("f"), requestHash: "1".repeat(64) }), /alias already exists/);
    assert.equal((await store.getActiveWorld({ kind: "run", id: common.runId })).worldRevisionId, second.world.worldRevisionId);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
