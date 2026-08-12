import { asAddress, bytecodeMatches, extractPush4Selectors } from "./lib.mjs";
import { readGovernanceProposal } from "./governance-proposals.mjs";

const IMPLEMENTATION_SLOT = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";
const ADMIN_SLOT = "0xb53127684a568b3173ae13b9f8a6016e243e63b6e8ee1178d6a717850b5d6103";
const BEACON_SLOT = "0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50";
const BEACON_IMPLEMENTATION_SELECTOR = "0x5c60da1b";
const OWNER_SELECTOR = "0x8da5cb5b";
const CALL_SCHEDULED_TOPIC = "0x4cf4410cc57040e44862ef0f45f3dd5a5e02db8eb8add648d4b0e236f1d07dca";
const ROLE_GRANTED_TOPIC = "0x2f8788117e7eff1d82e926ec794901d17c78024a50270940304540a733656f0d";
const ROLE_REVOKED_TOPIC = "0xf6391f5c32d9c69d2a47ea670b442974b53935d1edc7fd64eb21e047a839171b";
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

function requireChainId(value) {
  const chainId = Number(value);
  if (!Number.isSafeInteger(chainId) || chainId < 1) throw new Error("invalid_chain_id");
  return chainId;
}

function requireAddress(value) {
  if (!ADDRESS.test(value ?? "")) throw new Error("invalid_address");
  return value;
}

function hexBlock(number) { return `0x${number.toString(16)}`; }
function providerDescription(registry, chainId, options, id) { return registry.describe([chainId], options).find((entry) => entry.providerId === id) ?? null; }

async function rpc(registry, chainId, method, params, options) {
  const response = await registry.call(chainId, method, params, options);
  return { result: response.result, provider: providerDescription(registry, chainId, options, response.provider.id) };
}

export async function snapshotChain({ registry, chainId, providerOptions = {} }) {
  chainId = requireChainId(chainId);
  const [reported, head] = await Promise.all([
    rpc(registry, chainId, "eth_chainId", [], providerOptions),
    rpc(registry, chainId, "eth_blockNumber", [], providerOptions),
  ]);
  if (Number.parseInt(reported.result, 16) !== chainId) throw new Error("chain_id_mismatch");
  const blockNumber = Number.parseInt(head.result, 16);
  if (!Number.isSafeInteger(blockNumber)) throw new Error("invalid_rpc_response");
  const block = await rpc(registry, chainId, "eth_getBlockByNumber", [head.result, false], providerOptions);
  if (!/^0x[0-9a-fA-F]{64}$/.test(block.result?.hash ?? "")) throw new Error("missing_block_hash");
  return { schemaVersion: "chain-snapshot-v1", chainId, blockNumber, blockHex: head.result, blockHash: block.result.hash, provider: head.provider };
}

async function resolveOne({ registry, chainId, blockHex, candidate, providerOptions }) {
  const address = requireAddress(candidate.address);
  const code = (await rpc(registry, chainId, "eth_getCode", [address, blockHex], providerOptions)).result;
  if (!code || code === "0x") return { ...candidate, status: "no_code", deployedBytecode: "0x", proxy: null };
  const [implementationValue, adminValue, beaconValue] = await Promise.all([
    rpc(registry, chainId, "eth_getStorageAt", [address, IMPLEMENTATION_SLOT, blockHex], providerOptions),
    rpc(registry, chainId, "eth_getStorageAt", [address, ADMIN_SLOT, blockHex], providerOptions),
    rpc(registry, chainId, "eth_getStorageAt", [address, BEACON_SLOT, blockHex], providerOptions),
  ]);
  let implementation = asAddress(implementationValue.result);
  const admin = asAddress(adminValue.result); const beacon = asAddress(beaconValue.result);
  let type = implementation ? (admin ? "transparent" : "erc1967_or_uups") : null;
  if (!implementation && beacon) {
    implementation = asAddress((await rpc(registry, chainId, "eth_call", [{ to: beacon, data: BEACON_IMPLEMENTATION_SELECTOR }, blockHex], providerOptions)).result);
    type = "beacon";
  }
  const implementationBytecode = implementation ? (await rpc(registry, chainId, "eth_getCode", [implementation, blockHex], providerOptions)).result : null;
  return { ...candidate, status: "resolved", deployedBytecode: code, proxy: type ? { type, implementation, admin, beacon, implementationBytecode } : null };
}

export async function resolveRuntimeContracts({ registry, snapshot, candidates, providerOptions = {} }) {
  const chainId = requireChainId(snapshot?.chainId); const blockHex = snapshot?.blockHex ?? hexBlock(snapshot?.blockNumber);
  if (!Array.isArray(candidates) || candidates.length > 1_000) throw new Error("invalid_contract_candidates");
  const contracts = []; const warnings = [];
  for (const candidate of candidates) {
    try { contracts.push(await resolveOne({ registry, chainId, blockHex, candidate, providerOptions })); }
    catch (error) { contracts.push({ ...candidate, status: "rpc_error", error: error.message, deployedBytecode: null, proxy: null }); warnings.push(`Could not resolve ${candidate.address}: ${error.message}`); }
  }
  return { schemaVersion: "runtime-resolution-v1", snapshot, contracts, warnings };
}

async function getLogsChunked({ registry, chainId, address, topics, fromBlock, toBlock, providerOptions }) {
  const logs = [];
  for (let start = fromBlock; start <= toBlock; start += 100_000) {
    const end = Math.min(toBlock, start + 99_999);
    const chunk = (await rpc(registry, chainId, "eth_getLogs", [{ address, topics, fromBlock: hexBlock(start), toBlock: hexBlock(end) }], providerOptions)).result;
    if (!Array.isArray(chunk)) throw new Error("invalid_rpc_response");
    logs.push(...chunk);
    if (logs.length > 25_000) throw new Error("event_log_limit_exceeded");
  }
  return logs;
}

export async function crawlTimelock({ registry, snapshot, timelockAddress, fromBlock = 0, providerOptions = {} }) {
  const chainId = requireChainId(snapshot?.chainId); const address = requireAddress(timelockAddress);
  if (!Number.isSafeInteger(fromBlock) || fromBlock < 0 || fromBlock > snapshot.blockNumber) throw new Error("invalid_block_range");
  try {
    const logs = await getLogsChunked({ registry, chainId, address, topics: [CALL_SCHEDULED_TOPIC], fromBlock, toBlock: snapshot.blockNumber, providerOptions });
    const targets = [...new Set(logs.map((log) => asAddress(log.topics?.[3])).filter(Boolean).map((value) => value.toLowerCase()))].sort();
    return { schemaVersion: "timelock-crawl-v1", chainId, timelockAddress: address, observedAtBlock: snapshot.blockNumber, targets, logCount: logs.length, warnings: [] };
  } catch (error) {
    return { schemaVersion: "timelock-crawl-v1", chainId, timelockAddress: address, observedAtBlock: snapshot.blockNumber, targets: [], logCount: 0, warnings: [`Timelock crawl was incomplete: ${error.message}`] };
  }
}

export function matchRuntimeBytecode({ deployedBytecode, artifacts = [] }) {
  let best = null;
  for (const artifact of artifacts.slice(0, 2_000)) {
    const comparison = bytecodeMatches(deployedBytecode, artifact);
    if (comparison.match === "full_match" || (comparison.match === "partial_match" && best?.comparison.match !== "full_match")) best = { artifactId: artifact.id, comparison };
  }
  return best ?? { artifactId: null, comparison: { match: artifacts.length ? "mismatch" : "no_source", selectors: extractPush4Selectors(deployedBytecode) } };
}

async function boundedJson(response, limit = 2 * 1024 * 1024) {
  const text = await response.text();
  if (Buffer.byteLength(text) > limit) throw new Error("sourcify_response_too_large");
  try { return JSON.parse(text); } catch { throw new Error("invalid_sourcify_metadata"); }
}

export async function lookupSourcify({ chainId, address, fetchImpl = fetch }) {
  chainId = requireChainId(chainId); address = requireAddress(address).toLowerCase();
  for (const match of ["full_match", "partial_match"]) {
    const url = `https://repo.sourcify.dev/contracts/${match}/${chainId}/${address}/metadata.json`;
    const response = await fetchImpl(url, { redirect: "error", signal: AbortSignal.timeout(15_000), headers: { Accept: "application/json" } });
    if (response.status === 404) continue;
    if (!response.ok) throw new Error(`sourcify_http_${response.status}`);
    const metadata = await boundedJson(response);
    return { schemaVersion: "sourcify-evidence-v1", chainId, address, match, compiler: { version: metadata.compiler?.version ?? null, evmVersion: metadata.settings?.evmVersion ?? null, optimizerRuns: metadata.settings?.optimizer?.runs ?? null }, contractName: Object.values(metadata.settings?.compilationTarget ?? {})[0] ?? null, metadata };
  }
  return { schemaVersion: "sourcify-evidence-v1", chainId, address, match: "not_found" };
}

export async function replayPermissions({ registry, snapshot, address, fromBlock = 0, providerOptions = {} }) {
  const chainId = requireChainId(snapshot?.chainId); address = requireAddress(address); const blockHex = snapshot.blockHex ?? hexBlock(snapshot.blockNumber);
  const warnings = []; let owner = null;
  try {
    owner = asAddress((await rpc(registry, chainId, "eth_call", [{ to: address, data: OWNER_SELECTOR }, blockHex], providerOptions)).result);
  } catch (error) { warnings.push(`owner() was unavailable: ${error.message}`); }
  const holders = new Map();
  try {
    const logs = await getLogsChunked({ registry, chainId, address, topics: [[ROLE_GRANTED_TOPIC, ROLE_REVOKED_TOPIC]], fromBlock, toBlock: snapshot.blockNumber, providerOptions });
    for (const log of logs) {
      const role = log.topics?.[1]?.toLowerCase(); const holder = asAddress(log.topics?.[2]);
      if (!role || !holder) continue;
      const key = `${role}:${holder.toLowerCase()}`;
      if (log.topics?.[0]?.toLowerCase() === ROLE_GRANTED_TOPIC) holders.set(key, { role, holder, sinceBlock: Number.parseInt(log.blockNumber, 16), evidenceTx: log.transactionHash });
      else holders.delete(key);
    }
  } catch (error) { warnings.push(`Permission event replay was incomplete: ${error.message}`); }
  return { schemaVersion: "permission-replay-v1", chainId, contract: address, observedAtBlock: snapshot.blockNumber, owner, holders: [...holders.values()].sort((a, b) => a.role.localeCompare(b.role) || a.holder.localeCompare(b.holder)), warnings };
}

export function createDomainCellExecutor({ rpcProviders, fetchImpl = fetch } = {}) {
  if (!rpcProviders) throw new Error("rpcProviders are required");
  return {
    async call(interfaceId, args = {}) {
      const options = args.providerOptions ?? {};
      switch (interfaceId) {
        case "rpc.provider.registry": return { providers: rpcProviders.describe(args.chainIds, options) };
        case "rpc.provider.registerPrivate": { const provider = await rpcProviders.registerUser(args); return { provider: providerDescription(rpcProviders, provider.chainId, options, provider.id) }; }
        case "rpc.provider.registerPublic": { const provider = await rpcProviders.registerPublic(args); return { provider: providerDescription(rpcProviders, provider.chainId, options, provider.id) }; }
        case "rpc.provider.forget": return { provider: rpcProviders.forget(args.providerId) };
        case "rpc.readonly.call": { const result = await rpc(rpcProviders, requireChainId(args.chainId), args.method, args.params ?? [], options); return result; }
        case "rpc.provider.discoverPublic": {
          const candidates = Array.isArray(args.candidates) ? args.candidates.slice(0, 3) : []; const warnings = [];
          for (const candidate of candidates) {
            try { const doc = new URL(candidate.documentationUrl); if (doc.protocol !== "https:" || doc.username || doc.password) throw new Error("unofficial_documentation_url"); const provider = await rpcProviders.registerPublic({ ...candidate, expectedChainId: requireChainId(args.chainId) }); return { provider: providerDescription(rpcProviders, provider.chainId, options, provider.id), warnings }; }
            catch (error) { warnings.push(error.message); }
          }
          return { provider: null, warnings };
        }
        case "chain.snapshot": return await snapshotChain({ registry: rpcProviders, ...args });
        case "contract.runtime.resolve": return await resolveRuntimeContracts({ registry: rpcProviders, ...args });
        case "governance.timelock.crawl": return await crawlTimelock({ registry: rpcProviders, ...args });
        case "contract.bytecode.match": return matchRuntimeBytecode(args);
        case "contract.sourcify.lookup": return await lookupSourcify({ ...args, fetchImpl });
        case "governance.permission.replay": return await replayPermissions({ registry: rpcProviders, ...args });
        case "governance.tally.read": return await readGovernanceProposal({ proposalUrl: args.proposalUrl, fetchImpl, rpcProviders, providerOptions: options });
        default: throw new Error(`Unknown M9A domain interface: ${interfaceId}`);
      }
    },
  };
}

export const DOMAIN_CELL_CONSTANTS = Object.freeze({ IMPLEMENTATION_SLOT, ADMIN_SLOT, BEACON_SLOT, CALL_SCHEDULED_TOPIC, ROLE_GRANTED_TOPIC, ROLE_REVOKED_TOPIC });
