import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { FabricRunnerClient, publishRunnerArtifact } from "../src/fabric-runner.mjs";
import { FilePreservationStore } from "../src/preservation-store.mjs";

test("publishes verified runner artifacts into immutable Core objects", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "qwatch-fabric-runner-"));
  try {
    const store = await FilePreservationStore.open(root);
    const result = { schemaVersion: "address-candidates-v1", candidates: [] };
    const bytes = Buffer.from(`${JSON.stringify(result, null, 2)}\n`);
    const response = { result, artifact: { relativePath: "runs/run-0001/artifacts/extraction/address-candidates.json", contentHash: createHash("sha256").update(bytes).digest("hex"), size: bytes.length, mimeType: "application/json" } };
    const published = await publishRunnerArtifact(store, response, { runnerPath: "/tasks/extraction" });
    assert.equal(published.artifact.objectId, `sha256:${response.artifact.contentHash}`);
    assert.deepEqual((await store.getObject(published.artifact.objectId)).bytes, bytes);
    await assert.rejects(publishRunnerArtifact(store, { ...response, artifact: { ...response.artifact, contentHash: "0".repeat(64) } }, { runnerPath: "/tasks/extraction" }), /do not match/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Fabric runner client sends only bounded path, body, and Core gateway token", async () => {
  const requests = [];
  const client = new FabricRunnerClient({ baseUrl: "http://fabric.invalid/v1/protected", token: "gateway-token", fetchImpl: async (url, options) => { requests.push({ url, options }); return Response.json({ matches: [] }); } });
  const result = await client.call("/capabilities/repository/search", { runId: "run-0001", query: "owner" });
  assert.equal(result.status, 200);
  assert.equal(requests[0].options.headers.authorization, "Bearer gateway-token");
  assert.deepEqual(JSON.parse(requests[0].options.body), { path: "/capabilities/repository/search", body: { runId: "run-0001", query: "owner" } });
  await client.control("build", { dockerfile: "FROM scratch", files: [] });
  assert.match(requests[1].url, /\/runner\/build$/);
  await assert.rejects(client.call("/admin", {}), /Invalid/);
  await assert.rejects(client.control("delete", {}), /Invalid/);
});
