import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { bootstrapLegacyWorld } from "../src/bootstrap-legacy-world.mjs";
import { bootstrapToolCatalog, TOOL_GATEWAY_WORLD_ID } from "../src/bootstrap-tool-catalog.mjs";
import { FilePreservationStore } from "../src/preservation-store.mjs";
import { createFabricCapabilityAdapter, createFabricExtensionCapabilityAdapter, WorldToolGateway } from "../src/world-tool-gateway.mjs";

function attachPool(store, agentRuns) {
  const toolRuns = new Map();
  store.pool = {
    async query(sql, params) {
      if (sql.startsWith("INSERT INTO qwatch_core.tool_runs")) {
        toolRuns.set(params[0], { tool_run_id: params[0], invoking_agent_run_id: params[1], world_revision_id: params[2], tool_alias: params[3], capability_id: params[4], capability_version: params[5], operation: params[6], request_object_id: params[7], credential_scope: JSON.parse(params[8]), status: "running", started_at: params[9] });
        return { rowCount: 1, rows: [] };
      }
      if (sql.startsWith("UPDATE qwatch_core.tool_runs SET status='completed'")) {
        Object.assign(toolRuns.get(params[0]), { status: "completed", result_object_id: params[1], completed_at: params[2] });
        return { rowCount: 1, rows: [] };
      }
      if (sql.startsWith("UPDATE qwatch_core.tool_runs SET status='failed'")) {
        Object.assign(toolRuns.get(params[0]), { status: "failed", error_object_id: params[1], completed_at: params[2] });
        return { rowCount: 1, rows: [] };
      }
      if (sql.includes("FROM qwatch_core.agent_runs WHERE agent_run_id")) {
        const row = agentRuns.get(params[0]);
        return { rowCount: row ? 1 : 0, rows: row ? [row] : [] };
      }
      throw new Error(`Unexpected fixture SQL: ${sql}`);
    },
  };
  return toolRuns;
}

test("pins catalogs by AgentRun World and exposes a successor capability without broker restart", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "qwatch-world-tools-"));
  try {
    const store = await FilePreservationStore.open(root);
    await bootstrapLegacyWorld(store);
    await bootstrapToolCatalog(store);
    const current = await store.getWorldRevision(TOOL_GATEWAY_WORLD_ID);
    const currentCatalogRecord = await store.getCatalogVersion("tool-catalog", "qwatch.tool-catalog.current-investigator", "1");
    const currentCatalog = JSON.parse((await store.getObject(currentCatalogRecord.manifestObjectId)).bytes.toString("utf8"));

    const extraManifest = await store.putObject({ bytes: "{}\n", mediaType: "application/json" });
    await store.publishCatalogVersion({ kind: "capability", id: "qwatch.test.extra-read", version: "1", lifecycleState: "active", manifestObjectId: extraManifest.objectId });
    const extraCatalog = { ...currentCatalog, id: "qwatch.tool-catalog.run-fixture", publicTools: [...currentCatalog.publicTools, { name: "fixture_extra_read", description: "Run-local fixture capability", inputSchema: { type: "object", properties: { runId: { type: "string" } }, required: ["runId"], additionalProperties: false }, annotations: { readOnlyHint: true }, binding: { capabilityId: "qwatch.test.extra-read", version: "1", operation: "read" } }] };
    const extraCatalogObject = await store.putObject({ bytes: `${JSON.stringify(extraCatalog)}\n`, mediaType: "application/json" });
    await store.publishCatalogVersion({ kind: "tool-catalog", id: "qwatch.tool-catalog.run-fixture", version: "1", lifecycleState: "active", manifestObjectId: extraCatalogObject.objectId });
    await store.createWorldRevision({ ...current, worldRevisionId: "qwatch.world.run-fixture@1", parentWorldRevisionId: TOOL_GATEWAY_WORLD_ID, scope: { kind: "run", id: "run_fixture" }, capabilityBindings: { ...current.capabilityBindings, "tool.fixture_extra_read": { id: "qwatch.test.extra-read", version: "1" } }, toolCatalogVersion: "qwatch.tool-catalog.run-fixture@1" });

    const agentRuns = new Map([
      ["agent-run-old", { agent_run_id: "agent-run-old", correlation_id: "old", world_revision_id: "qwatch.world.legacy-wrapped@1", scope_kind: "run", scope_id: "run_old", status: "completed" }],
      ["agent-run-child", { agent_run_id: "agent-run-child", parent_agent_run_id: "agent-run-root", root_agent_run_id: "agent-run-root", correlation_id: "child", world_revision_id: "qwatch.world.run-fixture@1", scope_kind: "run", scope_id: "run_fixture", status: "running" }],
    ]);
    const toolRuns = attachPool(store, agentRuns);
    const calls = [];
    const gateway = new WorldToolGateway({ store, downstreamCall: async ({ name, arguments: args, toolRunId, credentialScope }) => { calls.push({ name, args, toolRunId, credentialScope }); return { toolRunId, capability: name, status: "completed", startedAt: 1, completedAt: 2, result: { ok: true } }; } });

    const oldCatalog = await gateway.catalog({ agentRunId: "agent-run-old" });
    const childCatalog = await gateway.catalog({ agentRunId: "agent-run-child" });
    assert.equal(oldCatalog.capabilities.length, 14);
    assert.equal(childCatalog.capabilities.length, 15);
    assert.equal(oldCatalog.capabilities.some((tool) => tool.name === "fixture_extra_read"), false);
    assert.equal(childCatalog.capabilities.some((tool) => tool.name === "fixture_extra_read"), true);

    const result = await gateway.call({ agentRunId: "agent-run-child", name: "fixture_extra_read", arguments: { runId: "run_fixture" } });
    assert.deepEqual(Object.keys(result), ["toolRunId", "capability", "status", "startedAt", "completedAt", "result"]);
    assert.equal(calls[0].credentialScope.worldRevisionId, "qwatch.world.run-fixture@1");
    assert.equal(calls[0].credentialScope.capabilityId, "qwatch.test.extra-read");
    const recorded = toolRuns.get(result.toolRunId);
    assert.equal(recorded.status, "completed");
    assert.equal(recorded.capability_version, "1");
    assert.deepEqual(store.listEvents({ correlationId: "child" }).map((event) => event.eventType), ["tool.run.requested", "tool.run.completed"]);
    await assert.rejects(gateway.call({ agentRunId: "agent-run-child", name: "fixture_extra_read", arguments: { runId: "run_fixture", unexpected: true } }), /not allowed/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Fabric adapter preserves the compatibility envelope and forwards exact native scope", async () => {
  const requests = [];
  const adapter = createFabricCapabilityAdapter({
    baseUrl: "http://fabric.invalid/v1/tools/call",
    token: "fixture-token",
    fetchImpl: async (url, init) => {
      requests.push({ url, init, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ result: { project: "fixture" } }), { status: 200, headers: { "content-type": "application/json" } });
    },
  });
  const scope = { worldRevisionId: "qwatch.world.fabric-foundry@1", agentRunId: "agent-run-fixture", capabilityId: "qwatch.fabric.foundry", capabilityVersion: "1", operation: "stack_inspect", resources: [] };
  const result = await adapter({ name: "fabric_stack_inspect", arguments: { project: "fixture" }, toolRunId: "tool-run-00000000-0000-4000-8000-000000000008", credentialScope: scope });
  assert.deepEqual(Object.keys(result), ["toolRunId", "capability", "status", "startedAt", "completedAt", "result"]);
  assert.equal(result.capability, "fabric_stack_inspect");
  assert.deepEqual(result.result, { project: "fixture" });
  assert.equal(requests[0].init.headers.authorization, "Bearer fixture-token");
  assert.deepEqual(requests[0].body.credentialScope, scope);
});

test("run-local extension adapter executes the World-pinned immutable digest", async () => {
  const calls = [];
  const adapter = createFabricExtensionCapabilityAdapter({ fabricClient: { async run(input) { calls.push(input); return { result: { contracts: [] } }; } } });
  const digest = `sha256:${"e".repeat(64)}`;
  const result = await adapter({ name: "ext_cactus_discover", arguments: { runId: "run_fixture" }, toolRunId: "tool-run-fixture", binding: { capabilityId: "qwatch.extension.cactus", version: "abc", operation: "invoke", networkPolicy: "egress" }, imageDigest: digest });
  assert.equal(result.capability, "ext_cactus_discover");
  assert.deepEqual(result.result, { contracts: [] });
  assert.deepEqual(calls, [{ imageDigest: digest, arguments: { runId: "run_fixture" }, networkPolicy: "egress" }]);
  await assert.rejects(adapter({ name: "bad", arguments: {}, toolRunId: "tool-run-bad", binding: { capabilityId: "qwatch.extension.bad", operation: "invoke" }, imageDigest: "latest" }), /Invalid run-local/);
});
