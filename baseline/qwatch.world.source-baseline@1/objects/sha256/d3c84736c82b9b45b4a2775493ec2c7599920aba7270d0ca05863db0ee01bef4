import assert from "node:assert/strict";
import test from "node:test";

import { createRpcProviderRegistry } from "../src/rpc-providers.mjs";

function rpcFetch({ chainId = 10, blockNumber = 123 } = {}) {
  const calls = [];
  const fetchImpl = async (_url, options) => {
    const request = JSON.parse(options.body);
    calls.push(request);
    const result = {
      eth_chainId: `0x${chainId.toString(16)}`,
      eth_blockNumber: `0x${blockNumber.toString(16)}`,
      eth_getBlockByNumber: { number: `0x${blockNumber.toString(16)}`, hash: "0xabc" },
    }[request.method];
    return { ok: true, status: 200, async text() { return JSON.stringify({ jsonrpc: "2.0", id: 1, result }); } };
  };
  return { fetchImpl, calls };
}

test("does not compile public RPC fallbacks into the registry", () => {
  const registry = createRpcProviderRegistry();
  assert.equal(registry.get(10), null);
  assert.deepEqual(registry.describe(), []);
});

test("loads environment and persisted providers with deterministic precedence", () => {
  const registry = createRpcProviderRegistry({
    configuredUrls: { 10: "https://environment.example" },
    persistedProviders: [{
      providerId: "rpc_user",
      endpoint: "https://user.example/key",
      endpointHost: "user.example",
      endpointFingerprint: "fingerprint",
      chainId: 10,
      kind: "user_private",
      scope: "global",
      enabled: true,
      preferred: true,
      status: "healthy",
      supportedFeatures: ["basic"],
    }],
  });
  assert.equal(registry.get(10).id, "rpc_user");
  assert.equal(registry.describe([10]).length, 2);
  assert.equal(registry.describe([10])[0].endpointHost, "user.example");
  assert.equal(JSON.stringify(registry.describe([10])).includes("/key"), false);
});

test("validates and immediately selects a user RPC without exposing it", async () => {
  const { fetchImpl } = rpcFetch({ chainId: 1 });
  const registry = createRpcProviderRegistry({ fetchImpl });
  const provider = await registry.registerUser({ endpoint: "https://provider.example/v2/secret", expectedChainId: 1, preferred: true });
  assert.equal(provider.chainId, 1);
  assert.equal(registry.get(1).id, provider.id);
  assert.equal(registry.describe([1])[0].endpointHost, "provider.example");
  assert.equal(JSON.stringify(registry.describe([1])).includes("secret"), false);
});

test("rejects chain mismatches and non-read-only RPC methods", async () => {
  const { fetchImpl } = rpcFetch({ chainId: 10 });
  const registry = createRpcProviderRegistry({ configuredUrls: { 10: "https://provider.example" }, fetchImpl });
  await assert.rejects(
    registry.registerUser({ endpoint: "https://provider.example/secret", expectedChainId: 1 }),
    /chain_id_mismatch/,
  );
  await assert.rejects(registry.call(10, "eth_sendRawTransaction", ["0x"]), /method_not_allowed/);
});

test("rejects discovered public endpoints that resolve to private networks", async () => {
  const { fetchImpl, calls } = rpcFetch({ chainId: 10 });
  const registry = createRpcProviderRegistry({
    fetchImpl,
    resolveHost: async () => [{ address: "127.0.0.1", family: 4 }],
  });
  await assert.rejects(
    registry.registerPublic({ endpoint: "https://public.example", expectedChainId: 10, documentationUrl: "https://docs.example" }),
    /unsafe_public_endpoint/,
  );
  assert.equal(calls.length, 0);
});

test("bounds public endpoint DNS resolution", async () => {
  const { fetchImpl, calls } = rpcFetch({ chainId: 10 });
  const registry = createRpcProviderRegistry({
    fetchImpl,
    resolveHost: async () => await new Promise(() => {}),
    dnsTimeoutMs: 10,
    registrationTimeoutMs: 100,
  });
  await assert.rejects(
    registry.registerPublic({ endpoint: "https://public.example", expectedChainId: 10, documentationUrl: "https://docs.example" }),
    /unsafe_public_endpoint/,
  );
  assert.equal(calls.length, 0);
});

test("bounds the complete RPC registration operation", async () => {
  const registry = createRpcProviderRegistry({
    fetchImpl: async () => await new Promise(() => {}),
    requestTimeoutMs: 10_000,
    registrationTimeoutMs: 10,
  });
  await assert.rejects(
    registry.registerUser({ endpoint: "https://provider.example", expectedChainId: 1 }),
    /registration_timeout/,
  );
});

test("forgets user providers while retaining sanitized provenance", async () => {
  const { fetchImpl } = rpcFetch({ chainId: 10 });
  const registry = createRpcProviderRegistry({ fetchImpl });
  const provider = await registry.registerUser({ endpoint: "https://provider.example/secret", expectedChainId: 10 });
  const forgotten = registry.forget(provider.id);
  assert.equal(forgotten.status, "forgotten");
  assert.equal(registry.get(10), null);
  assert.equal(JSON.stringify(forgotten).includes("secret"), false);
});
