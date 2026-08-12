import assert from "node:assert/strict";
import test from "node:test";

import {
  agentRpcMessage,
  endpointFingerprint,
  extractRpcEndpoints,
  redactExactSecrets,
  redactRpcEndpoints,
} from "../src/rpc-redaction.mjs";

test("extracts and redacts contextual RPC endpoints without adjacent punctuation", () => {
  const message = "Use https://eth-mainnet.g.alchemy.com/v2/private_key for Ethereum, please.";
  const matches = extractRpcEndpoints(message);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].endpoint, "https://eth-mainnet.g.alchemy.com/v2/private_key");
  assert.equal(redactRpcEndpoints(message, matches), "Use *** for Ethereum, please.");
});

test("supports multiple RPC endpoints", () => {
  const message = "RPCs: https://one.example/key/abcdefghijklmnopqrst and https://two.example?apiKey=secret";
  const matches = extractRpcEndpoints(message);
  assert.equal(matches.length, 2);
  assert.equal(redactRpcEndpoints(message, matches), "RPCs: *** and ***");
});

test("does not redact ordinary evidence links without RPC signals", () => {
  const message = "Review https://github.com/example/project and https://docs.example/governance.";
  assert.deepEqual(extractRpcEndpoints(message), []);
  assert.equal(redactRpcEndpoints(message), message);
});

test("does not mistake an RPC documentation link for a credential", () => {
  const message = "Read the RPC docs at https://docs.example/rpc before configuring it.";
  assert.deepEqual(extractRpcEndpoints(message), []);
});

test("does not redact long GitHub evidence identifiers", () => {
  const message = "RPC source: https://github.com/example/project/commit/0123456789012345678901234567890123456789";
  assert.deepEqual(extractRpcEndpoints(message), []);
});

test("agent representation contains only opaque references", () => {
  const endpoint = "https://provider.example/v2/sensitive";
  const value = agentRpcMessage("Use *** for mainnet", [{ endpoint, secretRef: "rpc-secret:123" }]);
  assert.equal(value.includes(endpoint), false);
  assert.equal(value.includes("rpc-secret:123"), true);
});

test("exact output filtering and fingerprints are deterministic", () => {
  const endpoint = "https://provider.example/v2/sensitive";
  assert.equal(redactExactSecrets(`Saved ${endpoint}`, [endpoint]), "Saved ***");
  assert.equal(endpointFingerprint(endpoint), endpointFingerprint(endpoint));
  assert.notEqual(endpointFingerprint(endpoint), endpointFingerprint(`${endpoint}2`));
});
