import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { bootstrapLegacyWorld } from "../src/bootstrap-legacy-world.mjs";
import { bootstrapToolCatalog, TOOL_GATEWAY_WORLD_ID } from "../src/bootstrap-tool-catalog.mjs";
import { FilePreservationStore } from "../src/preservation-store.mjs";
import { normalizeSelfExtensionRequest } from "../src/self-extension-contract.mjs";
import { SelfExtensionRuntime } from "../src/self-extension-runtime.mjs";

function request() {
  return normalizeSelfExtensionRequest({
    runId: "run_runtime_123",
    extensionId: "qwatch.extension.runtime-fixture",
    gap: { objective: "Resolve a missing governance source for the selected run.", basis: "The pinned World has no suitable public-data adapter.", assumptions: ["The source is public."], limitations: ["The source can be incomplete."] },
    tool: {
      name: "ext_runtime_discover",
      description: "Return bounded governance address candidates from a public source.",
      inputSchema: { type: "object", properties: { runId: { type: "string", maxLength: 128 }, url: { type: "string", maxLength: 2_000 } }, required: ["runId", "url"], additionalProperties: false },
      outputSchema: { type: "object", properties: { addresses: { type: "array", maxItems: 100, items: { type: "string", maxLength: 42 } } }, required: ["addresses"], additionalProperties: false },
    },
    source: { dockerfile: "FROM node:22-alpine\nENTRYPOINT [\"node\",\"/app/index.mjs\"]", files: [{ path: "app/index.mjs", content: "console.log('{}')" }], testCommand: ["node", "--test"] },
    initialArguments: { runId: "run_runtime_123", url: "https://governance.example" },
    smokeAssertions: [{ path: "addresses", operator: "exists" }],
    networkPolicy: "egress",
  });
}

test("build, invocation, and smoke failures cannot move the run-local World pointer", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "qwatch-extension-runtime-"));
  try {
    const store = await FilePreservationStore.open(root);
    await bootstrapLegacyWorld(store);
    await bootstrapToolCatalog(store);
    const definition = request();
    const build = { verified: true, extensionId: definition.extensionId, requestHash: definition.requestHash, image: "qwatch-fabric/extensions/runtime-fixture:fixture", imageDigest: `sha256:${"a".repeat(64)}` };
    const context = { definition, parentWorldId: TOOL_GATEWAY_WORLD_ID, createdByAgentRunId: "agent-run-root", createdAt: "2026-08-13T02:00:00.000Z" };

    await assert.rejects(new SelfExtensionRuntime({ store, fabricClient: { async build() { throw new Error("build failed"); } } }).materialize(context), /build failed/);
    assert.equal(await store.getActiveWorld({ kind: "run", id: definition.runId }), null);
    await assert.rejects(new SelfExtensionRuntime({ store, fabricClient: { async build() { return build; }, async run() { throw new Error("invocation failed"); } } }).materialize(context), /invocation failed/);
    assert.equal(await store.getActiveWorld({ kind: "run", id: definition.runId }), null);
    await assert.rejects(new SelfExtensionRuntime({ store, fabricClient: { async build() { return build; }, async run() { return { result: { wrong: true } }; } } }).materialize(context), /addresses is required/);
    assert.equal(await store.getActiveWorld({ kind: "run", id: definition.runId }), null);

    const completed = await new SelfExtensionRuntime({ store, fabricClient: { async build() { return build; }, async run() { return { result: { addresses: [] }, receipt: { exitCode: 0 } }; } } }).materialize(context);
    assert.deepEqual(completed.smoke.result, { addresses: [] });
    assert.equal(completed.smoke.verified, true);
    assert.equal((await store.getActiveWorld({ kind: "run", id: definition.runId })).worldRevisionId, completed.publication.world.worldRevisionId);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
