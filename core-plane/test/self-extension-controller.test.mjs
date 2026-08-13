import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { bootstrapLegacyWorld } from "../src/bootstrap-legacy-world.mjs";
import { bootstrapM17ContractSurface } from "../src/bootstrap-m17-contract-surface.mjs";
import { bootstrapM18SelfExtension } from "../src/bootstrap-m18-self-extension.mjs";
import { M12_WORLD_ID } from "../src/bootstrap-m12-seal.mjs";
import { bootstrapToolCatalog, TOOL_GATEWAY_WORLD_ID } from "../src/bootstrap-tool-catalog.mjs";
import { FilePreservationStore } from "../src/preservation-store.mjs";
import { SelfExtensionController, createSelfExtensionCapabilityAdapter } from "../src/self-extension-controller.mjs";
import { SelfExtensionRuntime } from "../src/self-extension-runtime.mjs";
import { createFabricExtensionCapabilityAdapter, WorldToolGateway } from "../src/world-tool-gateway.mjs";

async function bootstrapM18Fixture(store) {
  await bootstrapLegacyWorld(store);
  await bootstrapToolCatalog(store);
  const toolWorld = await store.getWorldRevision(TOOL_GATEWAY_WORLD_ID);
  await store.createWorldRevision({ ...toolWorld, worldRevisionId: M12_WORLD_ID, parentWorldRevisionId: TOOL_GATEWAY_WORLD_ID, createdAt: "2026-08-12T00:00:00.000Z" });
  await store.setActiveWorld({ scope: { kind: "installation" }, worldRevisionId: M12_WORLD_ID, expectedCurrent: TOOL_GATEWAY_WORLD_ID, actor: { kind: "test" } });
  await bootstrapM17ContractSurface(store);
  return await bootstrapM18SelfExtension(store);
}

function attachPool(store, agentRuns) {
  store.pool = { async query(sql, params) {
    if (sql.startsWith("INSERT INTO qwatch_core.tool_runs") || sql.startsWith("UPDATE qwatch_core.tool_runs")) return { rows: [], rowCount: 1 };
    if (sql.includes("FROM qwatch_core.agent_runs WHERE agent_run_id")) { const row = agentRuns.get(params[0]); return { rows: row ? [row] : [], rowCount: row ? 1 : 0 }; }
    throw new Error(`Unexpected fixture SQL: ${sql}`);
  } };
}

function createInput() {
  return {
    runId: "run_cactus_123",
    extensionId: "qwatch.extension.cactus-discovery",
    gap: { objective: "Resolve a Cactus organization into governance contract candidates.", basis: "The active World cannot deterministically extract this public organization source.", assumptions: ["The supplied organization page is public."], limitations: ["Dynamic pages can omit contracts from server-rendered HTML."] },
    tool: {
      name: "ext_cactus_discover",
      description: "Resolve one public Cactus organization page into bounded address candidates.",
      inputSchema: { type: "object", properties: { runId: { type: "string", maxLength: 128 }, organizationUrl: { type: "string", maxLength: 2_000 } }, required: ["runId", "organizationUrl"], additionalProperties: false },
      outputSchema: { type: "object", properties: { organizationUrl: { type: "string", maxLength: 2_000 }, candidates: { type: "array", maxItems: 100, items: { type: "string", maxLength: 42 } } }, required: ["organizationUrl", "candidates"], additionalProperties: false },
    },
    source: { dockerfile: "FROM node:22-alpine\nCOPY app /app\nENTRYPOINT [\"node\",\"/app/index.mjs\"]", files: [{ path: "app/index.mjs", content: "console.log('{}')" }, { path: "app/index.test.mjs", content: "// tests" }], testCommand: ["node", "--test", "/app/index.test.mjs"] },
    initialArguments: { runId: "run_cactus_123", organizationUrl: "https://cactus.example/org" },
    smokeAssertions: [{ path: "organizationUrl", operator: "equals", value: "https://cactus.example/org" }, { path: "candidates", operator: "exists" }],
    networkPolicy: "egress",
  };
}

test("root controller creates, immediately uses, inherits, and re-invokes a run-local capability", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "qwatch-extension-controller-"));
  try {
    const store = await FilePreservationStore.open(root);
    const installation = await bootstrapM18Fixture(store);
    const calls = [];
    const digest = `sha256:${"a".repeat(64)}`;
    const fabricClient = {
      async build(definition) { calls.push(["build", definition.requestHash]); return { schemaVersion: "qwatch-fabric-extension-build-v1", verified: true, builder: "qwatch.fabric.foundry@1", extensionId: definition.extensionId, requestHash: definition.requestHash, image: "qwatch-fabric/extensions/cactus-discovery:fixture", imageDigest: digest, contextHash: "b".repeat(64), contextBytes: 1024, test: { exitCode: 0 } }; },
      async run(input) { calls.push(["run", input]); return { result: { organizationUrl: input.arguments.organizationUrl, candidates: [] }, receipt: { exitCode: 0, stdoutHash: "c".repeat(64) } }; },
    };
    const runtime = new SelfExtensionRuntime({ store, fabricClient });
    const controllerAdapter = createSelfExtensionCapabilityAdapter({ controller: new SelfExtensionController({ store, runtime, fabricClient }) });
    const extensionAdapter = createFabricExtensionCapabilityAdapter({ fabricClient });
    const agentRuns = new Map([["agent-run-old", { agent_run_id: "agent-run-old", correlation_id: "cactus", world_revision_id: installation.world.worldRevisionId, scope_kind: "run", scope_id: "run_cactus_123", status: "running" }]]);
    attachPool(store, agentRuns);
    const gateway = new WorldToolGateway({ store, resolveAgentRun: async ({ agentRunId }) => agentRuns.get(agentRunId), downstreamCall: async (input) => input.binding.capabilityId === "qwatch.meta.capability-studio" ? await controllerAdapter(input) : await extensionAdapter(input) });

    const created = await gateway.call({ agentRunId: "agent-run-old", name: "capability_create", arguments: createInput() });
    assert.equal(created.result.toolName, "ext_cactus_discover");
    assert.deepEqual(created.result.result, { organizationUrl: "https://cactus.example/org", candidates: [] });
    const active = await store.getActiveWorld({ kind: "run", id: "run_cactus_123" });
    assert.equal(active.worldRevisionId, created.result.worldRevisionId);
    assert.equal((await gateway.catalog({ agentRunId: "agent-run-old" })).capabilities.some(({ name }) => name === "ext_cactus_discover"), false);

    const invoked = await gateway.call({ agentRunId: "agent-run-old", name: "capability_invoke", arguments: { runId: "run_cactus_123", toolName: "ext_cactus_discover", arguments: createInput().initialArguments } });
    assert.deepEqual(invoked.result.result, { organizationUrl: "https://cactus.example/org", candidates: [] });

    agentRuns.set("agent-run-new", { agent_run_id: "agent-run-new", correlation_id: "cactus-child", world_revision_id: active.worldRevisionId, scope_kind: "run", scope_id: "run_cactus_123", status: "running" });
    assert.equal((await gateway.catalog({ agentRunId: "agent-run-new" })).capabilities.some(({ name }) => name === "ext_cactus_discover"), true);
    const direct = await gateway.call({ agentRunId: "agent-run-new", name: "ext_cactus_discover", arguments: createInput().initialArguments });
    assert.deepEqual(direct.result, { organizationUrl: "https://cactus.example/org", candidates: [] });
    assert.deepEqual(calls.map(([kind]) => kind), ["build", "run", "run", "run"]);
    assert.equal((await store.getWorldRevision(installation.world.worldRevisionId)).worldRevisionId, installation.world.worldRevisionId);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("controller records bounded failure provenance without activating a World", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "qwatch-extension-controller-failure-"));
  try {
    const store = await FilePreservationStore.open(root);
    const installation = await bootstrapM18Fixture(store);
    const fabricClient = { async build() { throw new Error("sensitive raw build failure detail"); } };
    const controller = new SelfExtensionController({ store, fabricClient, runtime: new SelfExtensionRuntime({ store, fabricClient }) });
    const scope = { worldRevisionId: installation.world.worldRevisionId, agentRunId: "agent-run-failure", capabilityId: "qwatch.meta.capability-studio", capabilityVersion: "1", operation: "create", resources: [{ kind: "run", id: "run_cactus_123" }] };
    await assert.rejects(controller.create(createInput(), scope), /build failure/);
    assert.equal(await store.getActiveWorld({ kind: "run", id: "run_cactus_123" }), null);
    const failure = store.listEvents({ scope: { kind: "run", id: "run_cactus_123" } }).find(({ eventType }) => eventType === "capability.self-extension.failed");
    assert(failure);
    const evidence = (await store.getObject(failure.payloadObjectId)).bytes.toString("utf8");
    assert.match(evidence, /"messageHash"/);
    assert.equal(evidence.includes("sensitive raw build failure detail"), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
