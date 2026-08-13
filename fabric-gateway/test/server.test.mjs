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

test("streams protected image and volume archives only to authenticated Core", async () => {
  const calls = [];
  const controller = {
    docker: {
      async exportImage(image) { calls.push(["exportImage", image]); return { bytes: Buffer.from("image-archive"), imageId: "sha256:fixture" }; },
      async importImage(bytes) { calls.push(["importImage", bytes.toString("utf8")]); return "loaded"; },
      async exportVolume(input) { calls.push(["exportVolume", input]); return Buffer.from("volume-archive"); },
      async importVolume(input) { calls.push(["importVolume", input.volume, input.image, input.bytes.toString("utf8")]); return { volume: input.volume, restoredBytes: input.bytes.length }; },
    },
    async status() { return { ok: true }; },
    async reconcileStack(manifest) { calls.push(["reconcile", manifest.project]); return { project: manifest.project, deployments: [] }; },
  };
  await withServer(controller, async (url) => {
    const headers = { authorization: "Bearer fixture-token", "content-type": "application/json" };
    const image = await fetch(`${url}/v1/protected/images/export`, { method: "POST", headers, body: JSON.stringify({ image: "qwatch-fabric/fixture:v1" }) });
    assert.equal(image.headers.get("x-qwatch-image-id"), "sha256:fixture");
    assert.equal(Buffer.from(await image.arrayBuffer()).toString("utf8"), "image-archive");
    assert.equal((await fetch(`${url}/v1/protected/images/import`, { method: "POST", headers: { authorization: "Bearer fixture-token", "content-type": "application/x-tar" }, body: Buffer.from("image-archive") })).status, 200);
    const volume = await fetch(`${url}/v1/protected/volumes/export`, { method: "POST", headers, body: JSON.stringify({ volume: "qwatch-fabric-fixture-data", image: "qwatch-fabric/fixture:v1" }) });
    assert.equal(Buffer.from(await volume.arrayBuffer()).toString("utf8"), "volume-archive");
    assert.equal((await fetch(`${url}/v1/protected/volumes/import?volume=qwatch-fabric-fixture-data&image=qwatch-fabric%2Ffixture%3Av1`, { method: "POST", headers: { authorization: "Bearer fixture-token", "content-type": "application/x-tar" }, body: Buffer.from("volume-archive") })).status, 200);
    assert.equal((await fetch(`${url}/v1/protected/stacks/reconcile`, { method: "POST", headers, body: JSON.stringify({ manifest: { project: "fixture", services: [] } }) })).status, 200);
  });
  assert.deepEqual(calls, [["exportImage", "qwatch-fabric/fixture:v1"], ["importImage", "image-archive"], ["exportVolume", { volume: "qwatch-fabric-fixture-data", image: "qwatch-fabric/fixture:v1" }], ["importVolume", "qwatch-fabric-fixture-data", "qwatch-fabric/fixture:v1", "volume-archive"], ["reconcile", "fixture"]]);
});

test("reconciles and proxies only the protected repository runner interface", async () => {
  const calls = [];
  const controller = {
    async status() { return { ok: true }; },
    async reconcileRepositoryRunner(input) { calls.push(["reconcile", input]); return { state: "running" }; },
    async buildImage(input) { calls.push(["build", input.image]); return { image: input.image, imageId: "sha256:fixture" }; },
  };
  const fetchImpl = async (url, options) => {
    calls.push(["runner", url, options.headers["x-qwatch-runner-token"], JSON.parse(options.body)]);
    return Response.json({ schemaVersion: "repository-search-v2", matches: [] });
  };
  const server = createFabricGatewayServer({ fabricController: controller, gatewayToken: "fixture-token", runnerToken: "runner-token-at-least-sixteen", runnerBaseUrl: "http://fabric-daemon:14600", fetchImpl });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  try {
    const headers = { authorization: "Bearer fixture-token", "content-type": "application/json" };
    assert.equal((await fetch(`${url}/v1/protected/runner/build`, { method: "POST", headers, body: JSON.stringify({ dockerfile: "FROM scratch", files: [] }) })).status, 200);
    assert.equal((await fetch(`${url}/v1/protected/runner/reconcile`, { method: "POST", headers, body: JSON.stringify({ image: "qwatch-fabric/repository-runner:v1" }) })).status, 200);
    const proxy = await fetch(`${url}/v1/protected/runner/call`, { method: "POST", headers, body: JSON.stringify({ path: "/capabilities/repository/search", body: { runId: "run-0001", query: "owner" } }) });
    assert.equal(proxy.status, 200);
    assert.deepEqual(await proxy.json(), { schemaVersion: "repository-search-v2", matches: [] });
    assert.deepEqual(calls[0], ["build", "qwatch-fabric/repository-runner:v1"]);
    assert.equal(calls[1][0], "reconcile");
    assert.equal(calls[2][2], "runner-token-at-least-sixteen");
    assert.equal((await fetch(`${url}/v1/protected/runner/call`, { method: "POST", headers, body: JSON.stringify({ path: "/admin", body: {} }) })).status, 400);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("exposes extension build and run only through authenticated protected endpoints", async () => {
  const calls = [];
  const controller = {
    async status() { return { ok: true }; },
    async buildExtension(input) { calls.push(["build", input]); return { verified: true, imageDigest: `sha256:${"a".repeat(64)}` }; },
    async runExtension(input) { calls.push(["run", input]); return { result: { ok: true } }; },
  };
  await withServer(controller, async (url) => {
    const body = { extensionId: "qwatch.extension.fixture" };
    assert.equal((await fetch(`${url}/v1/protected/extensions/build`, { method: "POST", body: JSON.stringify(body) })).status, 401);
    const headers = { authorization: "Bearer fixture-token", "content-type": "application/json" };
    assert.equal((await fetch(`${url}/v1/protected/extensions/build`, { method: "POST", headers, body: JSON.stringify(body) })).status, 200);
    assert.equal((await fetch(`${url}/v1/protected/extensions/run`, { method: "POST", headers, body: JSON.stringify({ imageDigest: `sha256:${"a".repeat(64)}`, arguments: { runId: "run_fixture" } }) })).status, 200);
  });
  assert.deepEqual(calls.map(([kind]) => kind), ["build", "run"]);
});
