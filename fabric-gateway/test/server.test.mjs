import assert from "node:assert/strict";
import test from "node:test";

import { createFabricGatewayServer } from "../src/server.mjs";

async function withServer(controller, run) {
  const server = createFabricGatewayServer({ fabricController: controller, gatewayToken: "fixture-token" });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try { return await run(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise((resolve) => server.close(resolve)); }
}

test("exposes public liveness but authenticates scoped Fabric calls", async () => {
  const calls = [];
  const controller = { async status() { return { ok: true, rootless: true }; }, async call(name, args) { calls.push({ name, args }); return { daemonId: "fixture" }; } };
  await withServer(controller, async (url) => {
    assert.equal((await fetch(`${url}/health/live`)).status, 200);
    assert.equal((await fetch(`${url}/health/ready`)).status, 200);
    assert.equal((await fetch(`${url}/v1/tools/call`, { method: "POST", body: "{}" })).status, 401);
    const response = await fetch(`${url}/v1/tools/call`, { method: "POST", headers: { authorization: "Bearer fixture-token", "content-type": "application/json" }, body: JSON.stringify({ toolRunId: "tool-run-00000000-0000-4000-8000-000000000001", name: "fabric_status", arguments: {}, credentialScope: { capabilityId: "qwatch.fabric.foundry", agentRunId: "agent-run-fixture", worldRevisionId: "qwatch.world.fabric-foundry@1" } }) });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { result: { daemonId: "fixture" } });
    assert.deepEqual(calls, [{ name: "fabric_status", args: {} }]);
  });
});

test("rejects unscoped and malformed calls before controller dispatch", async () => {
  const controller = { async status() { return { ok: true }; }, async call() { throw new Error("must not dispatch"); } };
  await withServer(controller, async (url) => {
    const response = await fetch(`${url}/v1/tools/call`, { method: "POST", headers: { authorization: "Bearer fixture-token", "content-type": "application/json" }, body: JSON.stringify({ toolRunId: "invalid", name: "fabric_status", arguments: {} }) });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /toolRunId/);
  });
});
