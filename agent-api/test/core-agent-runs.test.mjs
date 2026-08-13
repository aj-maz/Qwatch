import assert from "node:assert/strict";
import test from "node:test";

import { getCoreAgentRunActivity, getCoreRecoverableAgentRuns, postCoreAgentRunUpdate } from "../src/core-agent-runs.mjs";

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

test("loads authenticated recoverable AgentRun envelopes", async () => {
  const runs = await getCoreRecoverableAgentRuns({
    url: "http://core.invalid/internal/core/agent-runs",
    token: "core-token",
    fetchImpl: async (_url, options) => {
      assert.equal(options.method, "GET");
      assert.equal(options.headers.authorization, "Bearer core-token");
      return new Response(JSON.stringify({ runs: [{ agentRunId: "agent-run-recovered" }] }), { status: 200, headers: { "content-type": "application/json" } });
    },
  });
  assert.deepEqual(runs, [{ agentRunId: "agent-run-recovered" }]);
});

test("loads authenticated, run-scoped AgentRun activity", async () => {
  const agents = await getCoreAgentRunActivity({
    url: "http://core.invalid/internal/core/agent-runs",
    token: "core-token",
    runId: "run-fixture",
    limit: 12,
    fetchImpl: async (url, options) => {
      assert.equal(url.searchParams.get("runId"), "run-fixture");
      assert.equal(url.searchParams.get("limit"), "12");
      assert.equal(options.method, "GET");
      assert.equal(options.headers.authorization, "Bearer core-token");
      return new Response(JSON.stringify({ agents: [{ agentRunId: "agent-run-fixture" }] }), { status: 200, headers: { "content-type": "application/json" } });
    },
  });
  assert.deepEqual(agents, [{ agentRunId: "agent-run-fixture" }]);
  await assert.rejects(getCoreAgentRunActivity({ url: "http://core.invalid", token: "token" }), /runId/);
  await assert.rejects(getCoreAgentRunActivity({ url: "http://core.invalid", token: "token", runId: "run", fetchImpl: async () => new Response("no", { status: 503 }) }), /HTTP 503/);
});
