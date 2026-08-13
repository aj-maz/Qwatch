import assert from "node:assert/strict";
import test from "node:test";

import { FabricExtensionClient } from "../src/fabric-extension.mjs";

test("protected Fabric extension client forwards only build and invocation contracts", async () => {
  const requests = [];
  const client = new FabricExtensionClient({
    baseUrl: "http://fabric.invalid/v1/protected",
    token: "gateway-token",
    fetchImpl: async (url, options) => {
      requests.push({ url, options, body: JSON.parse(options.body) });
      return Response.json(url.endsWith("/build") ? { verified: true, imageDigest: `sha256:${"a".repeat(64)}` } : { result: { ok: true } });
    },
  });
  const definition = { extensionId: "qwatch.extension.fixture", requestHash: "b".repeat(64), source: { dockerfile: "FROM scratch", files: [], testCommand: ["true"] }, initialArguments: { runId: "run_fixture" } };
  assert.equal((await client.build(definition)).verified, true);
  assert.deepEqual((await client.run({ imageDigest: `sha256:${"a".repeat(64)}`, arguments: definition.initialArguments })).result, { ok: true });
  assert.equal(requests[0].url, "http://fabric.invalid/v1/protected/extensions/build");
  assert.deepEqual(requests[0].body, { extensionId: definition.extensionId, requestHash: definition.requestHash, source: definition.source });
  assert.equal(requests[1].url, "http://fabric.invalid/v1/protected/extensions/run");
  assert.equal(requests[0].options.headers.authorization, "Bearer gateway-token");
});

test("protected Fabric extension client fails closed on a rejected response", async () => {
  const client = new FabricExtensionClient({ baseUrl: "http://fabric.invalid/v1/protected", token: "gateway-token", fetchImpl: async () => Response.json({ error: "tests failed" }, { status: 502 }) });
  await assert.rejects(client.build({ extensionId: "qwatch.extension.fixture", requestHash: "b".repeat(64), source: {} }), /tests failed/);
});
