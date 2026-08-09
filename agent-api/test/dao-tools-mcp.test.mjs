import assert from "node:assert/strict";
import test from "node:test";

import { handleRpcMessage } from "../src/dao-tools-mcp.mjs";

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
