import assert from "node:assert/strict";
import test from "node:test";

import { createDomainCellExecutor, DOMAIN_CELL_CONSTANTS } from "../src/domain-cells.mjs";
import { createRpcProviderRegistry } from "../src/rpc-providers.mjs";

const CONTRACT = "0x1111111111111111111111111111111111111111";
const BROKEN = "0x2222222222222222222222222222222222222222";
const IMPLEMENTATION = "0x3333333333333333333333333333333333333333";
const ADMIN = "0x4444444444444444444444444444444444444444";
const TARGET = "0x5555555555555555555555555555555555555555";
const OWNER = "0x6666666666666666666666666666666666666666";
const storageAddress = (address) => `0x${"0".repeat(24)}${address.slice(2)}`;
const topicAddress = storageAddress;

function deterministicRegistry() {
  const calls = [];
  const fetchImpl = async (url, options) => {
    const request = JSON.parse(options.body); calls.push({ url, ...request });
    let result;
    if (request.method === "eth_chainId") result = "0xa";
    else if (request.method === "eth_blockNumber") result = "0x64";
    else if (request.method === "eth_getBlockByNumber") result = { number: "0x64", hash: `0x${"ab".repeat(32)}` };
    else if (request.method === "eth_getCode") {
      if (request.params[0].toLowerCase() === BROKEN.toLowerCase()) return { ok: false, status: 500, async text() { return JSON.stringify({ error: { message: "fixture failure" } }); } };
      result = request.params[0].toLowerCase() === IMPLEMENTATION.toLowerCase() ? "0x6001" : "0x6000aabbbbcc00ff";
    } else if (request.method === "eth_getStorageAt") {
      result = request.params[1] === DOMAIN_CELL_CONSTANTS.IMPLEMENTATION_SLOT ? storageAddress(IMPLEMENTATION)
        : request.params[1] === DOMAIN_CELL_CONSTANTS.ADMIN_SLOT ? storageAddress(ADMIN) : `0x${"0".repeat(64)}`;
    } else if (request.method === "eth_call") result = storageAddress(OWNER);
    else if (request.method === "eth_getLogs") {
      const topics = request.params[0].topics;
      if (topics?.[0] === DOMAIN_CELL_CONSTANTS.CALL_SCHEDULED_TOPIC) throw new Error("timelock fixture unavailable");
      result = [{ topics: [DOMAIN_CELL_CONSTANTS.ROLE_GRANTED_TOPIC, `0x${"01".repeat(32)}`, topicAddress(TARGET)], blockNumber: "0x2", transactionHash: `0x${"cd".repeat(32)}` }];
    } else throw new Error(`Unexpected fixture method ${request.method}`);
    return { ok: true, status: 200, async text() { return JSON.stringify({ jsonrpc: "2.0", id: 1, result }); } };
  };
  const registry = createRpcProviderRegistry({ configuredUrls: { 10: "https://rpc.example/super-secret" }, fetchImpl, maxAttempts: 1 });
  return { registry, calls };
}

test("M9A chain and runtime cells are deterministic, pinned, partial-safe, and secret-redacted", async () => {
  const { registry } = deterministicRegistry(); const cells = createDomainCellExecutor({ rpcProviders: registry });
  const snapshot = await cells.call("chain.snapshot", { chainId: 10 });
  assert.deepEqual({ chainId: snapshot.chainId, blockNumber: snapshot.blockNumber, blockHash: snapshot.blockHash }, { chainId: 10, blockNumber: 100, blockHash: `0x${"ab".repeat(32)}` });
  assert.equal(JSON.stringify(snapshot).includes("super-secret"), false);
  const repeated = await cells.call("chain.snapshot", { chainId: 10 });
  assert.deepEqual(repeated, snapshot);

  const resolution = await cells.call("contract.runtime.resolve", { snapshot, candidates: [{ address: CONTRACT }, { address: BROKEN }] });
  assert.equal(resolution.contracts[0].proxy.type, "transparent");
  assert.equal(resolution.contracts[0].proxy.implementation, IMPLEMENTATION);
  assert.equal(resolution.contracts[1].status, "rpc_error");
  assert.equal(resolution.warnings.length, 1);
  assert.equal(JSON.stringify(resolution).includes("super-secret"), false);
});

test("M9A readonly, matching, governance, and Sourcify boundaries retain safety bounds", async () => {
  const { registry } = deterministicRegistry();
  const sourcifyCalls = [];
  const fetchImpl = async (url) => {
    sourcifyCalls.push(url);
    if (url.includes("full_match")) return { ok: false, status: 404, async text() { return ""; } };
    return { ok: true, status: 200, async text() { return JSON.stringify({ compiler: { version: "0.8.26" }, settings: { evmVersion: "paris", optimizer: { runs: 200 }, compilationTarget: { "src/Vault.sol": "Vault" } } }); } };
  };
  const cells = createDomainCellExecutor({ rpcProviders: registry, fetchImpl });
  await assert.rejects(cells.call("rpc.readonly.call", { chainId: 10, method: "eth_sendRawTransaction", params: ["0x"] }), /method_not_allowed/);
  const readonly = await cells.call("rpc.readonly.call", { chainId: 10, method: "eth_blockNumber" });
  assert.equal(readonly.result, "0x64"); assert.equal(JSON.stringify(readonly).includes("super-secret"), false);

  const match = await cells.call("contract.bytecode.match", { deployedBytecode: "0x6000aabbbbcc00ff", artifacts: [{ id: "Vault", deployedBytecode: "0x60000000000000ff", immutableReferences: { value: [{ start: 2, length: 2 }] }, deployedLinkReferences: { "lib.sol": { Lib: [{ start: 4, length: 2 }] } } }] });
  assert.equal(match.artifactId, "Vault"); assert.equal(match.comparison.match, "full_match");
  const evidence = await cells.call("contract.sourcify.lookup", { chainId: 10, address: CONTRACT });
  assert.equal(evidence.match, "partial_match"); assert.equal(evidence.contractName, "Vault"); assert.equal(sourcifyCalls.length, 2);

  const snapshot = { chainId: 10, blockNumber: 100, blockHex: "0x64" };
  const crawl = await cells.call("governance.timelock.crawl", { snapshot, timelockAddress: CONTRACT });
  assert.equal(crawl.targets.length, 0); assert.match(crawl.warnings[0], /incomplete/);
  const permissionCells = createDomainCellExecutor({ rpcProviders: deterministicRegistry().registry });
  const permissions = await permissionCells.call("governance.permission.replay", { snapshot, address: CONTRACT });
  assert.equal(permissions.owner, OWNER); assert.equal(permissions.holders[0].holder, TARGET); assert.deepEqual(permissions.warnings, []);
});

test("public discovery tries at most three official candidates and returns no endpoint", async () => {
  const attempted = [];
  const registry = {
    describe() { return [{ providerId: "rpc-public", chainId: 10, endpointHost: "official.example" }]; },
    async registerPublic(candidate) { attempted.push(candidate.endpoint); if (attempted.length < 3) throw new Error("unreachable"); return { id: "rpc-public", chainId: 10 }; },
  };
  const cells = createDomainCellExecutor({ rpcProviders: registry });
  const result = await cells.call("rpc.provider.discoverPublic", { chainId: 10, candidates: [1, 2, 3, 4].map((n) => ({ endpoint: `https://official.example/${n}`, documentationUrl: `https://docs.example/${n}` })) });
  assert.equal(attempted.length, 3); assert.equal(result.provider.providerId, "rpc-public"); assert.equal(JSON.stringify(result).includes("official.example/3"), false);
});
