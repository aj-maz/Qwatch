import assert from "node:assert/strict";
import { test } from "node:test";

import { postCoreShadowDocument, postCoreShadowDocuments } from "../src/core-shadow.mjs";

test("publishes exact Convex-shaped documents with deterministic mutation IDs", async () => {
  const calls = [];
  const result = await postCoreShadowDocument({
    url: "http://world-router:4400/internal/core/shadow-mutations", token: "token", table: "messages",
    document: { _id: "message-1", _creationTime: 10, role: "user", body: "fixture" }, correlationId: "correlation", mutationKey: "route-turn-1",
    fetchImpl: async (_url, init) => { calls.push(JSON.parse(init.body)); return new Response(JSON.stringify({ shadowSequence: 1 }), { status: 201, headers: { "content-type": "application/json" } }); },
  });
  assert.equal(result.published, true);
  assert.equal(calls[0].mutationId, "route-turn-1:messages:message-1");
  assert.equal(calls[0].document._creationTime, 10);
});

test("strips RPC endpoint and staging references before publication", async () => {
  const bodies = [];
  await postCoreShadowDocuments({
    url: "http://router/shadow", token: "token", correlationId: "correlation", mutationKey: "rpc-fixture",
    fetchImpl: async (_url, init) => { bodies.push(init.body); return new Response("{}", { status: 201, headers: { "content-type": "application/json" } }); },
  }, [
    ["rpcProviders", { _id: "provider-1", _creationTime: 1, endpoint: "https://private.invalid/key", endpointFingerprint: "fingerprint" }],
    ["rpcSecretStaging", { _id: "staging-1", _creationTime: 2, endpoint: "https://staged.invalid/key", secretRef: "rpc-secret:value", expiresAt: 3 }],
  ]);
  const visible = bodies.join("\n");
  assert(!visible.includes("private.invalid"));
  assert(!visible.includes("staged.invalid"));
  assert(!visible.includes("rpc-secret:value"));
});
