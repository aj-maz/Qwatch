import assert from "node:assert/strict";
import test from "node:test";

import { DaoCapabilityClient, handleRpcMessage } from "../src/dao-tools-mcp.mjs";

const client = {
  async catalog() {
    return [{ name: "run_get_context", description: "context", inputSchema: { type: "object" } }];
  },
  async call(name, args) {
    if (name === "fail") throw new Error("bounded failure");
    return { capability: name, result: args };
  },
};

test("initializes as an MCP tools server with safety instructions", async () => {
  const response = await handleRpcMessage({ id: 1, method: "initialize", params: { protocolVersion: "test-version" } }, client);
  assert.equal(response.result.protocolVersion, "test-version");
  assert.equal(response.result.capabilities.tools.listChanged, false);
  assert.match(response.result.instructions, /untrusted evidence/);
  assert.match(response.result.instructions, /use capability_create/);
  assert.match(response.result.instructions, /Never self-extend for signing/);
});

test("lists the orchestrator-owned capability catalog", async () => {
  const response = await handleRpcMessage({ id: 2, method: "tools/list", params: {} }, client);
  assert.equal(response.result.tools[0].name, "run_get_context");
});

test("returns structured capability results and bounded tool failures", async () => {
  const success = await handleRpcMessage({ id: 3, method: "tools/call", params: { name: "repository_search", arguments: { runId: "run_123", query: "owner" } } }, client);
  assert.equal(success.result.isError, false);
  assert.equal(success.result.structuredContent.capability, "repository_search");

  const failure = await handleRpcMessage({ id: 4, method: "tools/call", params: { name: "fail", arguments: {} } }, client);
  assert.equal(failure.result.isError, true);
  assert.match(failure.result.content[0].text, /bounded failure/);
});

test("loads uncached World catalogs and calls the gateway with bearer-scoped AgentRun context", async () => {
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push({ url: String(url), options });
    if (String(url).includes("/catalog")) return new Response(JSON.stringify({ capabilities: [{ name: `tool-${requests.length}` }] }), { status: 200, headers: { "content-type": "application/json" } });
    return new Response(JSON.stringify({ toolRunId: "tool-run-fixture", capability: "repository_search", status: "completed", result: {} }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const gateway = new DaoCapabilityClient({ baseUrl: "http://world-router/internal/core/tools/call", token: "gateway-token", agentRunId: "agent-run-fixture", fetchImpl });
  assert.equal((await gateway.catalog())[0].name, "tool-1");
  assert.equal((await gateway.catalog())[0].name, "tool-2");
  await gateway.call("repository_search", { runId: "run-fixture", query: "owner" });
  assert.match(requests[0].url, /\/catalog\?agentRunId=agent-run-fixture$/);
  assert.equal(requests[0].options.headers.Authorization, "Bearer gateway-token");
  assert.deepEqual(JSON.parse(requests[2].options.body), { name: "repository_search", arguments: { runId: "run-fixture", query: "owner" }, agentRunId: "agent-run-fixture" });
});
