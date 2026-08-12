import assert from "node:assert/strict";
import test from "node:test";

import { postCoreAgentRunUpdate } from "../src/core-agent-runs.mjs";

test("publishes authenticated AgentRun lifecycle updates", async () => {
  const requests = [];
  const result = await postCoreAgentRunUpdate({
    url: "http://core.invalid/internal/core/agent-runs",
    token: "core-token",
    update: { action: "start", agentRunId: "agent-run-fixture" },
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      return new Response(JSON.stringify({ worldRevisionId: "qwatch.world.fixture@1" }), { status: 201, headers: { "content-type": "application/json" } });
    },
  });
  assert.equal(requests[0].options.headers.authorization, "Bearer core-token");
  assert.equal(JSON.parse(requests[0].options.body).agentRunId, "agent-run-fixture");
  assert.equal(result.worldRevisionId, "qwatch.world.fixture@1");
});

test("rejects missing configuration and Core failures", async () => {
  await assert.rejects(postCoreAgentRunUpdate({ update: {} }), /not configured/);
  await assert.rejects(postCoreAgentRunUpdate({ url: "http://core.invalid", token: "token", update: {}, fetchImpl: async () => new Response("no", { status: 503 }) }), /HTTP 503/);
});
