import { asAddress, bytecodeMatches, diffManifests, extractPush4Selectors, postJson, readArtifact, readGraphJobCache, sha256, validateManifest, writeArtifact, writeGraphJobCache } from "./lib.mjs";
import { buildContractSurface } from "./contract-surface.mjs";
import { buildSeedGraph, createGraphEnrichmentJobs, mergeGraphEnrichmentPatches } from "./knowledge-graph.mjs";

const IMPLEMENTATION_SLOT = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";
const ADMIN_SLOT = "0xb53127684a568b3173ae13b9f8a6016e243e63b6e8ee1178d6a717850b5d6103";
const BEACON_SLOT = "0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50";
const BEACON_IMPLEMENTATION_SELECTOR = "0x5c60da1b";
const TIMELOCK_SELECTOR = "0xd33219b4";
const OWNER_SELECTOR = "0x8da5cb5b";
const CALL_SCHEDULED_TOPIC = "0x4cf4410cc57040e44862ef0f45f3dd5a5e02db8eb8add648d4b0e236f1d07dca";
const ROLE_GRANTED_TOPIC = "0x2f8788117e7eff1d82e926ec794901d17c78024a50270940304540a733656f0d";
const ROLE_REVOKED_TOPIC = "0xf6391f5c32d9c69d2a47ea670b442974b53935d1edc7fd64eb21e047a839171b";
const OWNERSHIP_TRANSFERRED_TOPIC = "0x8be0079c531659141344cd1fd0a4f28419497f9722a3daafe3b4186f6b6457e0";
const UPGRADED_TOPIC = "0xbc7cd75a20ee27fd9adebab32041f755214dbc6bffa90cc0225b39da2e5c2d3b";
const ADDRESS_PATTERN = /^0x[a-fA-F0-9]{40}$/;

function agentHeaders(context) {
  return { "X-Qwatch-Internal-Token": context.internalAgentToken };
}

async function agentTask(context, run, phase, instructions, evidence) {
  const result = await postJson(
    `${context.agentApiUrl}/internal/agent/tasks`,
    { runId: run._id, phase, instructions, evidence, threadId: null },
    agentHeaders(context),
    30 * 60_000,
  );
  return result.value;
}

function factTablesForAgent(factTables) {
  const value = {
    contracts: (factTables.contracts ?? []).map((contract) => ({
      id: `${contract.chainId ?? "unknown"}:${contract.address.toLowerCase()}`,
      chainId: contract.chainId,
      address: contract.address,
      contractName: contract.contractName,
      artifactId: contract.artifactId,
      proxy: contract.proxy,
      match: contract.match,
    })),
    functions: (factTables.functions ?? []).slice(0, 2_000).map((fn) => ({
      id: fn.id,
      artifactId: fn.artifactId,
      signature: fn.signature,
      selector: fn.selector,
      stateMutability: fn.stateMutability,
      gating: fn.gating,
      privilegedCandidate: fn.privilegedCandidate,
    })),
    roles: (factTables.roles ?? []).slice(0, 1_000),
    owners: (factTables.owners ?? []).slice(0, 500),
    semanticEvidence: (factTables.semanticEvidence ?? []).slice(0, 250),
    warnings: (factTables.warnings ?? []).slice(0, 100),
  };
  while (Buffer.byteLength(JSON.stringify(value)) > 800_000 && value.semanticEvidence.length > 0) {
    value.semanticEvidence.length = Math.floor(value.semanticEvidence.length / 2);
  }
  while (Buffer.byteLength(JSON.stringify(value)) > 800_000 && value.functions.length > 200) {
    value.functions.length = Math.max(200, Math.floor(value.functions.length * 0.75));
  }
  return value;
}

export async function intake(context, run) {
  const runner = await context.callCapability("workspace_intake", { runId: run._id });
  validateRepositoryProfilePins(runner.profile);
  const interpretation = await agentTask(
    context,
    run,
    "intake",
    "Review the deterministic RepoProfile and repository excerpts. Return {summary, detectedNetworks:[{chainId,name,basis}], sourceRanking:[{path,basis}], warnings:[string]}. Do not invent files or networks; chainId may be null only when the network name is present but unresolved.",
    runner.agentEvidence,
  );
  const deterministicChainIds = runner.profile.networks.map((network) => network.chainId).filter(Number.isInteger);
  const interpretedChainIds = Array.isArray(interpretation.detectedNetworks)
    ? interpretation.detectedNetworks.map((network) => network.chainId).filter(Number.isInteger)
    : [];
  const chainIds = [...new Set([...deterministicChainIds, ...interpretedChainIds])];
  const warnings = Array.isArray(interpretation.warnings)
    ? interpretation.warnings.filter((warning) => typeof warning === "string").slice(0, 100)
    : [];
  const value = { ...runner.profile, interpretation };
  const artifact = await writeArtifact(run._id, "intake", "repo-profile.json", value);
  const repositoryPins = (runner.profile.repositories ?? []).map((repository) => ({
    workspaceKey: repository.workspaceKey,
    commitSha: repository.repo.commit,
  }));
  if (repositoryPins.length) await context.updateSourcePins(run._id, repositoryPins);
  await context.updateRun(run._id, { commitSha: runner.profile.repo.commit, chainIds, warnings });
  run.commitSha = runner.profile.repo.commit;
  run.sources = (runner.profile.repositories ?? []).map((repository) => ({
    evidenceSourceId: repository.evidenceSourceId,
    role: repository.role,
    workspaceKey: repository.workspaceKey,
    repoUrl: repository.repo.url,
    commitSha: repository.repo.commit,
    isPrimary: repository.isPrimary,
  }));
  run.chainIds = chainIds;
  run.warnings = warnings;
  return { value, artifact, warnings };
}

export function validateRepositoryProfilePins(profile) {
  if (!profile || !Array.isArray(profile.repositories) || profile.repositories.length === 0) throw new Error("Repository intake returned no pinned repositories");
  const invalid = profile.repositories.filter((repository) => !/^[0-9a-f]{40}$/i.test(repository?.repo?.commit ?? ""));
  if (invalid.length) {
    const workspaces = invalid.map((repository) => repository?.workspaceKey ?? "unknown").slice(0, 20).join(", ");
    throw new Error(`Repository intake returned invalid commit pins for ${invalid.length} source(s): ${workspaces}`);
  }
  if (!/^[0-9a-f]{40}$/i.test(profile.repo?.commit ?? "")) throw new Error("Repository intake returned an invalid primary commit pin");
  return true;
}

function validAgentCandidate(candidate, allowedPaths) {
  return (
    candidate &&
    ADDRESS_PATTERN.test(candidate.address) &&
    (candidate.chainId === null || Number.isInteger(candidate.chainId)) &&
    typeof candidate.sourceHint === "string" &&
    [...allowedPaths].some((sourcePath) => candidate.sourceHint === sourcePath || candidate.sourceHint.startsWith(`${sourcePath}:`)) &&
    Number(candidate.confidence) >= 0 &&
    Number(candidate.confidence) <= 1 &&
    typeof candidate.basis === "string"
  );
}

export function harnessExecutionPlan(agentAssessment, candidates) {
  const allowedKinds = new Set(["dao_deployment_repo", "contract_library", "application_repo", "unknown"]);
  const allowedDecisions = new Set(["run", "skip"]);
  const candidateCount = candidates.length;
  const chainQualifiedCount = candidates.filter((candidate) => Number.isInteger(candidate.chainId)).length;
  const proposed = agentAssessment?.proposedPlan ?? {};
  const adjustments = [];
  const proposedResolution = allowedDecisions.has(proposed.resolution) ? proposed.resolution : "run";
  const proposedMatching = allowedDecisions.has(proposed.matching) ? proposed.matching : "run";
  const proposedFacts = allowedDecisions.has(proposed.facts) ? proposed.facts : "run";
  const proposedInterpretation = allowedDecisions.has(proposed.interpretation) ? proposed.interpretation : "run";
  const rawConfidence = agentAssessment?.repositoryAssessment?.confidence;
  const normalizedConfidence = typeof rawConfidence === "string"
    ? ({ high: 0.9, medium: 0.6, low: 0.3 }[rawConfidence.toLowerCase()] ?? 0)
    : Number(rawConfidence) >= 0 && Number(rawConfidence) <= 1
      ? Number(rawConfidence)
      : 0;
  let resolution = proposedResolution;
  let matching = proposedMatching;
  let facts = proposedFacts;
  let interpretation = proposedInterpretation;
  if (candidateCount === 0) {
    for (const capability of ["resolution", "matching", "facts", "interpretation"]) {
      if ({ resolution, matching, facts, interpretation }[capability] !== "skip") {
        adjustments.push(`${capability} was skipped because no deployment address claim exists`);
      }
    }
    resolution = "skip";
    matching = "skip";
    facts = "skip";
    interpretation = "skip";
  } else {
    for (const capability of ["resolution", "matching", "facts"]) {
      if ({ resolution, matching, facts }[capability] === "skip") {
        adjustments.push(`${capability} was forced to run because deployment claims activate a mandatory deterministic trust gate`);
      }
    }
    resolution = "run";
    matching = "run";
    facts = "run";
  }
  if (resolution === "skip" && matching === "run") {
    matching = "skip";
    adjustments.push("matching was skipped because the proposed plan skipped on-chain resolution");
  }
  if (matching === "skip" && facts === "run") {
    facts = "skip";
    adjustments.push("deployed fact extraction was skipped because there is no bytecode verification result");
  }
  if (facts === "skip" && interpretation === "run") {
    interpretation = "skip";
    adjustments.push("interpretation was skipped because there are no deterministic fact rows to annotate");
  }
  return {
    schemaVersion: "execution-plan-v1",
    repositoryAssessment: {
      kind: allowedKinds.has(agentAssessment?.repositoryAssessment?.kind) ? agentAssessment.repositoryAssessment.kind : "unknown",
      confidence: normalizedConfidence,
      basis: typeof agentAssessment?.repositoryAssessment?.basis === "string"
        ? agentAssessment.repositoryAssessment.basis
        : "The planning response did not include a valid evidence basis.",
    },
    evidence: { candidateCount, chainQualifiedCount },
    decisions: { resolution, matching, facts, interpretation, graph: "run", assembly: "run" },
    agentRationale: typeof proposed.rationale === "string" ? proposed.rationale : null,
    harnessAdjustments: adjustments,
  };
}

export async function extraction(context, run) {
  const runner = await context.callCapability("deployment_extract", { runId: run._id });
  const interpretation = await agentTask(
    context,
    run,
    "extraction",
    "Extract deployment address claims only from the supplied source excerpts, classify what kind of repository this is, and propose which bounded capabilities should run. Return {candidates:[{address,chainId,contractName,sourceHint,confidence,basis}],repositoryAssessment:{kind,confidence,basis},proposedPlan:{resolution:'run'|'skip',matching:'run'|'skip',facts:'run'|'skip',interpretation:'run'|'skip',rationale},warnings:[string]}. Every confidence must be a number from 0 to 1. Valid repository kinds are dao_deployment_repo, contract_library, application_repo, unknown. A contract library with no deployment evidence should skip deployment-specific work. sourceHint must name an exact supplied path. Addresses remain untrusted claims and the harness makes the final routing decision.",
    { deterministicCandidates: runner.result.candidates, sources: runner.fuzzySources },
  );
  const allowedPaths = new Set(runner.fuzzySources.map((source) => source.path));
  const sourceByPath = new Map(runner.fuzzySources.map((source) => [source.path, source.repository]));
  const agentCandidates = Array.isArray(interpretation.candidates)
    ? interpretation.candidates.filter((candidate) => validAgentCandidate(candidate, allowedPaths)).map((candidate) => ({
        address: candidate.address,
        chainId: candidate.chainId,
        contractName: typeof candidate.contractName === "string" ? candidate.contractName : null,
        sourceHint: candidate.sourceHint,
        confidence: Number(candidate.confidence),
        extraction: "agent_fuzzy",
        basis: candidate.basis,
        evidenceSourceId: sourceByPath.get(candidate.sourceHint)?.evidenceSourceId,
        workspaceKey: sourceByPath.get(candidate.sourceHint)?.workspaceKey,
        repoUrl: sourceByPath.get(candidate.sourceHint)?.repoUrl,
        repositoryRole: sourceByPath.get(candidate.sourceHint)?.role,
      }))
    : [];
  const merged = new Map();
  for (const candidate of [...runner.result.candidates, ...agentCandidates]) {
    const key = `${candidate.chainId ?? "unknown"}:${candidate.address.toLowerCase()}`;
    const existing = merged.get(key);
    if (!existing || candidate.confidence > existing.confidence) merged.set(key, candidate);
  }
  const warnings = Array.isArray(interpretation.warnings)
    ? interpretation.warnings.filter((warning) => typeof warning === "string").slice(0, 100)
    : [];
  const candidates = [...merged.values()];
  const candidateChainIds = candidates.map((candidate) => candidate.chainId).filter(Number.isInteger);
  const chainIds = [...new Set([...(run.chainIds ?? []), ...candidateChainIds])];
  const executionPlan = harnessExecutionPlan(interpretation, candidates);
  await context.updateRun(run._id, { executionPlan, chainIds });
  run.executionPlan = executionPlan;
  run.chainIds = chainIds;
  const missingRpcChainIds = chainIds.filter((chainId) => !context.rpcProviders?.get(chainId, { daoId: run.daoId }));
  if (context.rpcDiscoveryEnabled && executionPlan.decisions.resolution === "run" && missingRpcChainIds.length) {
    try {
      await agentTask(
        context,
        run,
        "rpc_discovery",
        "Find usable public read-only RPC endpoints for the supplied missing chain IDs. For each chain, call rpc_provider_status first. If still missing, search current official chain documentation, then call rpc_provider_register_public with the endpoint, exact expected chain ID, and direct official documentation URL. Submit at most three candidates per chain and stop after one validates. Never use user secret references in web searches. Return {chains:[{chainId,status,providerId?,documentationUrl?}],warnings:[string]}; do not include endpoint URLs in the response.",
        { missingChainIds: missingRpcChainIds },
      );
    } catch (error) {
      warnings.push(`Public RPC discovery was unavailable for chains ${missingRpcChainIds.join(", ")}: ${error.message}`);
    }
  }
  const value = { schemaVersion: "address-candidates-v1", candidates, executionPlan, warnings };
  const artifact = await writeArtifact(run._id, "extraction", "address-candidates.json", value);
  return { value, artifact, warnings };
}

function rpcTarget(context, chainId, daoId) {
  const options = { daoId };
  if (context.rpcProviders?.get(chainId, options)) return { registry: context.rpcProviders, chainId: Number(chainId), options };
  return null;
}

async function rpc(target, method, params) {
  if (target?.registry) return (await target.registry.call(target.chainId, method, params, target.options)).result;
  throw new Error("No RPC provider is available");
}

async function mapWithConcurrency(values, concurrency, mapper) {
  const results = new Array(values.length);
  let cursor = 0;
  async function worker() {
    while (cursor < values.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await mapper(values[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, values.length) }, () => worker()));
  return results;
}

async function chainSnapshot(rpcUrl) {
  const [reportedChainId, blockHex] = await Promise.all([
    rpc(rpcUrl, "eth_chainId", []),
    rpc(rpcUrl, "eth_blockNumber", []),
  ]);
  if (Number.parseInt(reportedChainId, 16) !== rpcUrl.chainId) throw new Error("chain_id_mismatch");
  const block = await rpc(rpcUrl, "eth_getBlockByNumber", [blockHex, false]);
  return { blockHex, blockNumber: Number.parseInt(blockHex, 16), blockHash: block?.hash ?? null };
}

function addressFromTopic(topic) {
  return asAddress(topic);
}

async function callAddress(rpcUrl, address, selector, block) {
  try {
    return asAddress(await rpc(rpcUrl, "eth_call", [{ to: address, data: selector }, block]));
  } catch {
    return null;
  }
}

async function deploymentBlock(rpcUrl, address, latest) {
  let low = 0;
  let high = latest;
  try {
    const genesisCode = await rpc(rpcUrl, "eth_getCode", [address, "0x0"]);
    if (genesisCode && genesisCode !== "0x") return 0;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      const code = await rpc(rpcUrl, "eth_getCode", [address, `0x${middle.toString(16)}`]);
      if (code && code !== "0x") high = middle;
      else low = middle + 1;
    }
    return low;
  } catch {
    return Math.max(0, latest - 2_000_000);
  }
}

async function getLogsChunked(rpcUrl, address, topics, fromBlock, toBlock) {
  const logs = [];
  const chunkSize = 100_000;
  for (let start = fromBlock; start <= toBlock; start += chunkSize) {
    const end = Math.min(toBlock, start + chunkSize - 1);
    const chunk = await rpc(rpcUrl, "eth_getLogs", [{
      address,
      topics,
      fromBlock: `0x${start.toString(16)}`,
      toBlock: `0x${end.toString(16)}`,
    }]);
    logs.push(...chunk);
    if (logs.length > 25_000) throw new Error(`Event replay for ${address} exceeded 25,000 logs`);
  }
  return logs;
}

async function resolveOne(candidate, rpcUrl, snapshot) {
  const block = snapshot.blockHex;
  const code = await rpc(rpcUrl, "eth_getCode", [candidate.address, block]);
  if (!code || code === "0x") return { ...candidate, status: "no_code", deployedBytecode: "0x", proxy: null };
  const [implementationValue, adminValue, beaconValue] = await Promise.all([
    rpc(rpcUrl, "eth_getStorageAt", [candidate.address, IMPLEMENTATION_SLOT, block]),
    rpc(rpcUrl, "eth_getStorageAt", [candidate.address, ADMIN_SLOT, block]),
    rpc(rpcUrl, "eth_getStorageAt", [candidate.address, BEACON_SLOT, block]),
  ]);
  let implementation = asAddress(implementationValue);
  const admin = asAddress(adminValue);
  const beacon = asAddress(beaconValue);
  let proxyType = implementation ? (admin ? "transparent" : "erc1967_or_uups") : null;
  if (!implementation && beacon) {
    const returned = await rpc(rpcUrl, "eth_call", [{ to: beacon, data: BEACON_IMPLEMENTATION_SELECTOR }, block]);
    implementation = asAddress(returned);
    proxyType = "beacon";
  }
  const implementationBytecode = implementation ? await rpc(rpcUrl, "eth_getCode", [implementation, block]) : null;
  return {
    ...candidate,
    status: "resolved",
    deployedBytecode: code,
    proxy: proxyType ? { type: proxyType, implementation, admin, beacon, implementationBytecode } : null,
  };
}

export async function resolution(context, run) {
  const input = await readArtifact(run._id, "extraction", "address-candidates.json");
  if (input.executionPlan?.decisions?.resolution === "skip") {
    const reason = input.executionPlan.agentRationale ?? "The validated execution plan found no on-chain scope to resolve.";
    const value = { schemaVersion: "onchain-resolution-v1", observedAtBlocks: [], contracts: [], governanceCrawl: [], skipped: true, reason };
    const artifact = await writeArtifact(run._id, "resolution", "onchain-resolution.json", value);
    return { value, artifact, warnings: [], skipped: true, skipReason: reason };
  }
  const snapshots = new Map();
  const observedAtBlocks = [];
  const warnings = [];
  const chainIds = [...new Set(input.candidates.map((candidate) => candidate.chainId).filter(Number.isInteger))];
  await Promise.all(chainIds.map(async (chainId) => {
    const target = rpcTarget(context, chainId, run.daoId);
    if (!target) return;
    try {
      const snapshot = await chainSnapshot(target);
      snapshots.set(chainId, snapshot);
      const provider = context.rpcProviders?.get(chainId, { daoId: run.daoId });
      observedAtBlocks.push({
        chainId,
        blockNumber: snapshot.blockNumber,
        blockHash: snapshot.blockHash ?? undefined,
        rpcProviderId: provider?.id,
        rpcProviderKind: provider?.kind,
        rpcEndpointHost: provider?.endpointHost,
      });
    } catch (error) {
      warnings.push(`Could not snapshot chain ${chainId}: ${error.message}`);
    }
  }));
  observedAtBlocks.sort((left, right) => left.chainId - right.chainId);
  const resolutionResults = await mapWithConcurrency(input.candidates, 12, async (candidate) => {
    if (!Number.isInteger(candidate.chainId)) {
      return { contract: { ...candidate, status: "chain_unknown", deployedBytecode: null, proxy: null } };
    }
    const rpcUrl = rpcTarget(context, candidate.chainId, run.daoId);
    if (!rpcUrl) {
      return {
        contract: { ...candidate, status: "rpc_unconfigured", deployedBytecode: null, proxy: null },
        warning: `No RPC URL is configured for chain ${candidate.chainId}`,
      };
    }
    const snapshot = snapshots.get(candidate.chainId);
    if (!snapshot) return {
      contract: { ...candidate, status: "rpc_error", error: "Chain snapshot was unavailable", deployedBytecode: null, proxy: null },
      warning: `Could not resolve ${candidate.address} on chain ${candidate.chainId}: chain snapshot was unavailable`,
    };
    try {
      return { contract: await resolveOne(candidate, rpcUrl, snapshot) };
    } catch (error) {
      return {
        contract: { ...candidate, status: "rpc_error", error: error.message, deployedBytecode: null, proxy: null },
        warning: `Could not resolve ${candidate.address} on chain ${candidate.chainId}: ${error.message}`,
      };
    }
  });
  const contracts = resolutionResults.map((result) => result.contract);
  warnings.push(...resolutionResults.map((result) => result.warning).filter(Boolean));
  const discovered = new Map();
  for (const contract of contracts.filter((item) => item.status === "resolved" && Number.isInteger(item.chainId))) {
    const rpcUrl = rpcTarget(context, contract.chainId, run.daoId);
    const snapshot = snapshots.get(contract.chainId);
    if (!rpcUrl || !snapshot) continue;
    const namedTimelock = /timelock/i.test(contract.contractName ?? "");
    const exposesTimelock = extractPush4Selectors(contract.deployedBytecode ?? "").includes(TIMELOCK_SELECTOR);
    if (!namedTimelock && !exposesTimelock) continue;
    const directTimelock = namedTimelock ? contract.address : await callAddress(rpcUrl, contract.address, TIMELOCK_SELECTOR, snapshot.blockHex);
    if (!directTimelock) continue;
    const timelockKey = `${contract.chainId}:${directTimelock.toLowerCase()}`;
    discovered.set(timelockKey, { chainId: contract.chainId, address: directTimelock, discoveredFrom: contract.address, relation: "timelock" });
    try {
      const start = await deploymentBlock(rpcUrl, directTimelock, snapshot.blockNumber);
      const logs = await getLogsChunked(rpcUrl, directTimelock, [CALL_SCHEDULED_TOPIC], start, snapshot.blockNumber);
      for (const log of logs) {
        const target = addressFromTopic(log.topics?.[3]);
        if (target) discovered.set(`${contract.chainId}:${target.toLowerCase()}`, { chainId: contract.chainId, address: target, discoveredFrom: directTimelock, relation: "scheduled_target" });
      }
    } catch (error) {
      warnings.push(`Timelock crawl for ${directTimelock} was incomplete: ${error.message}`);
    }
  }
  const existing = new Set(contracts.map((contract) => `${contract.chainId ?? "unknown"}:${contract.address.toLowerCase()}`));
  for (const candidate of discovered.values()) {
    const key = `${candidate.chainId}:${candidate.address.toLowerCase()}`;
    if (existing.has(key)) continue;
    try {
      contracts.push(await resolveOne({ ...candidate, contractName: null, confidence: 1, extraction: "chain_crawl", basis: candidate.relation }, rpcTarget(context, candidate.chainId, run.daoId), snapshots.get(candidate.chainId)));
      existing.add(key);
    } catch (error) {
      warnings.push(`Could not resolve timelock-reachable ${candidate.address}: ${error.message}`);
    }
  }
  const value = { schemaVersion: "onchain-resolution-v1", observedAtBlocks, contracts, governanceCrawl: [...discovered.values()] };
  const artifact = await writeArtifact(run._id, "resolution", "onchain-resolution.json", value);
  await context.updateRun(run._id, { observedAtBlocks, warnings: [...new Set([...run.warnings, ...warnings])] });
  run.observedAtBlocks = observedAtBlocks;
  run.warnings = [...new Set([...run.warnings, ...warnings])];
  return { value, artifact, warnings };
}

function bestArtifactMatch(bytecode, artifacts) {
  let best = null;
  for (const artifact of artifacts) {
    const comparison = bytecodeMatches(bytecode, artifact);
    if (comparison.match === "full_match" || (comparison.match === "partial_match" && best?.comparison.match !== "full_match")) {
      best = { artifact, comparison };
    }
  }
  return best;
}

export async function matching(context, run) {
  const resolutionValue = await readArtifact(run._id, "resolution", "onchain-resolution.json");
  const extractionValue = await readArtifact(run._id, "extraction", "address-candidates.json");
  const intakeValue = await readArtifact(run._id, "intake", "repo-profile.json");
  const plannedSkip = extractionValue.executionPlan?.decisions?.matching === "skip";
  const codeBearingContracts = resolutionValue.contracts.filter((contract) => {
    const bytecode = contract.proxy?.implementationBytecode || contract.deployedBytecode;
    return typeof bytecode === "string" && bytecode !== "0x";
  });
  if (plannedSkip || codeBearingContracts.length === 0) {
    const reason = plannedSkip
      ? extractionValue.executionPlan.agentRationale ?? "The validated execution plan skipped bytecode matching."
      : "On-chain resolution found no deployed bytecode to compare.";
    const warnings = plannedSkip ? [] : [reason];
    const value = { schemaVersion: "bytecode-matches-v1", compiler: null, artifacts: [], contracts: resolutionValue.contracts.map((contract) => ({ ...contract, verification: { rung: "bytecode_only", match: "no_source", selectors: [] } })), warnings, skipped: true, reason };
    const artifact = await writeArtifact(run._id, "matching", "bytecode-matches.json", value);
    return { value, artifact, warnings, skipped: true, skipReason: reason };
  }
  const compile = await context.callCapability("build_compile", { runId: run._id });
  const defaultCompiler = Object.keys(compile.result.compiler ?? {}).length ? compile.result.compiler : (intakeValue.compiler ?? {});
  const matches = await mapWithConcurrency(resolutionValue.contracts, 6, async (contract) => {
    const bytecode = contract.proxy?.implementationBytecode || contract.deployedBytecode;
    if (!bytecode || bytecode === "0x") {
      return { ...contract, verification: { rung: "bytecode_only", match: "no_source", selectors: [] } };
    }
    const best = bestArtifactMatch(bytecode, compile.result.artifacts);
    if (best) {
      return {
        ...contract,
        contractName: contract.contractName ?? best.artifact.contractName,
        artifactId: best.artifact.id,
        verification: {
          rung: "repo_compile",
          match: best.comparison.match,
          compiler: defaultCompiler,
          metadataStripped: best.comparison.metadataStripped ?? false,
          immutablesRecovered: best.comparison.immutableValues,
          librariesRecovered: best.comparison.libraryValues,
        },
      };
    }
    let sourcify = null;
    if (Number.isInteger(contract.chainId)) {
      try {
        const lookupAddress = contract.proxy?.implementation ?? contract.address;
        const response = await fetch(`https://sourcify.dev/server/v2/contract/${contract.chainId}/${lookupAddress}?fields=all`, {
          headers: { Accept: "application/json", "User-Agent": "Qwatch-DAO-Security/0.1" },
          signal: AbortSignal.timeout(10_000),
        });
        if (response.ok) {
          const value = await response.json();
          const compilerSettings = value.compilation?.compilerSettings ?? {};
          sourcify = {
            address: lookupAddress,
            match: value.runtimeMatch ?? value.match ?? value.matchType ?? "verified",
            compiler: {
              name: value.compilation?.compiler ?? value.compiler ?? null,
              version: value.compilation?.compilerVersion ?? null,
              evmVersion: compilerSettings.evmVersion ?? null,
              optimizerEnabled: compilerSettings.optimizer?.enabled ?? null,
              optimizerRuns: compilerSettings.optimizer?.runs ?? null,
            },
            contractName: value.contractName ?? value.compilation?.name ?? null,
            verifiedAt: value.verifiedAt ?? null,
          };
        }
      } catch {
        // Sourcify is a best-effort second verification rung.
      }
    }
    return {
      ...contract,
      contractName: contract.contractName ?? sourcify?.contractName ?? null,
      verification: sourcify
        ? { rung: "explorer_verified", match: ["exact_match", "full_match"].includes(sourcify.match) ? "full_match" : "partial_match", provider: "sourcify", evidence: sourcify }
        : { rung: "bytecode_only", match: compile.result.artifacts.length ? "mismatch" : "no_source", selectors: extractPush4Selectors(bytecode) },
    };
  });
  const warnings = [...(compile.result.warnings ?? [])];
  const settingGroups = new Map();
  for (const contract of matches) {
    const compiler = contract.verification?.evidence?.compiler;
    if (contract.verification?.rung !== "explorer_verified" || !compiler?.evmVersion) continue;
    const settings = { evmVersion: compiler.evmVersion, optimizerRuns: Number.isInteger(compiler.optimizerRuns) ? compiler.optimizerRuns : undefined };
    const key = JSON.stringify(settings);
    const group = settingGroups.get(key) ?? { settings, count: 0 };
    group.count += 1;
    settingGroups.set(key, group);
  }
  const compilerVariants = [];
  const artifactMap = new Map(compile.result.artifacts.map((artifact) => [artifact.id, artifact]));
  for (const group of [...settingGroups.values()].sort((left, right) => right.count - left.count).slice(0, 3)) {
    try {
      const variant = await context.callCapability("build_compile", { runId: run._id, ...group.settings });
      const variantCompiler = { ...defaultCompiler, ...variant.result.compiler };
      compilerVariants.push({ ...variantCompiler, contractCount: group.count });
      for (const artifact of variant.result.artifacts) artifactMap.set(artifact.id, artifact);
      for (let index = 0; index < matches.length; index += 1) {
        const contract = matches[index];
        if (contract.verification?.rung !== "explorer_verified") continue;
        const bytecode = contract.proxy?.implementationBytecode || contract.deployedBytecode;
        if (!bytecode || bytecode === "0x") continue;
        const best = bestArtifactMatch(bytecode, variant.result.artifacts);
        if (!best) continue;
        matches[index] = {
          ...contract,
          contractName: contract.contractName ?? best.artifact.contractName,
          artifactId: best.artifact.id,
          verification: {
            rung: "repo_compile",
            match: best.comparison.match,
            compiler: variantCompiler,
            settingsBasis: "sourcify_verified_deployment_metadata",
            metadataStripped: best.comparison.metadataStripped ?? false,
            immutablesRecovered: best.comparison.immutableValues,
            librariesRecovered: best.comparison.libraryValues,
          },
        };
      }
    } catch (error) {
      warnings.push(`Deployment-derived compile variant failed (${JSON.stringify(group.settings)}): ${error.message}`);
    }
  }
  const value = {
    schemaVersion: "bytecode-matches-v1",
    compiler: { repositoryDefault: defaultCompiler, deploymentDerivedVariants: compilerVariants },
    artifacts: [...artifactMap.values()],
    contracts: matches,
    warnings,
  };
  const artifact = await writeArtifact(run._id, "matching", "bytecode-matches.json", value);
  return { value, artifact, warnings };
}

function mergeSourceRoles(roles) {
  const merged = new Map();
  for (const role of roles) {
    const existing = merged.get(role.id) ?? { ...role, definedIn: [], holders: [] };
    const locations = Array.isArray(role.definedIn) ? role.definedIn : [role.definedIn].filter(Boolean);
    existing.definedIn = [...new Set([...existing.definedIn, ...locations])];
    merged.set(role.id, existing);
  }
  return merged;
}

export async function replayPermissions(context, matchingValue, sourceRoles, daoId) {
  const roles = mergeSourceRoles(sourceRoles);
  const owners = [];
  const warnings = [];
  const snapshots = new Map(matchingValue.contracts.map((contract) => {
    const snapshot = matchingValue.observedAtBlocks?.find((entry) => entry.chainId === contract.chainId);
    return [contract.chainId, snapshot];
  }));

  for (const contract of matchingValue.contracts.filter((item) => item.status === "resolved" && Number.isInteger(item.chainId))) {
    const rpcUrl = rpcTarget(context, contract.chainId, daoId);
    const snapshot = snapshots.get(contract.chainId);
    if (!rpcUrl || !snapshot) continue;
    const blockHex = `0x${snapshot.blockNumber.toString(16)}`;
    const owner = await callAddress(rpcUrl, contract.address, OWNER_SELECTOR, blockHex);
    if (owner) {
      const ownerCode = await rpc(rpcUrl, "eth_getCode", [owner, blockHex]).catch(() => "0x");
      const roleId = `owner:${contract.chainId}:${contract.address.toLowerCase()}`;
      roles.set(roleId, {
        id: roleId,
        label: "OWNER",
        value: null,
        expression: "owner()",
        source: "onchain_call",
        definedIn: [contract.address],
        holders: [{ address: owner, identity: ownerCode === "0x" ? "eoa" : "contract", observedAtBlock: snapshot.blockNumber, evidence: "owner()" }],
      });
      owners.push({ chainId: contract.chainId, contract: contract.address, owner });
    }

    try {
      const start = await deploymentBlock(rpcUrl, contract.address, snapshot.blockNumber);
      const logs = await getLogsChunked(rpcUrl, contract.address, [[ROLE_GRANTED_TOPIC, ROLE_REVOKED_TOPIC]], start, snapshot.blockNumber);
      const holdersByRole = new Map();
      for (const log of logs) {
        const roleId = log.topics?.[1]?.toLowerCase();
        const holder = addressFromTopic(log.topics?.[2]);
        if (!roleId || !holder) continue;
        if (!holdersByRole.has(roleId)) holdersByRole.set(roleId, new Map());
        if (log.topics[0].toLowerCase() === ROLE_GRANTED_TOPIC) {
          holdersByRole.get(roleId).set(holder.toLowerCase(), { address: holder, sinceBlock: Number.parseInt(log.blockNumber, 16), evidenceTx: log.transactionHash });
        } else {
          holdersByRole.get(roleId).delete(holder.toLowerCase());
        }
      }
      for (const [roleId, holders] of holdersByRole) {
        const existing = roles.get(roleId) ?? {
          id: roleId,
          label: roleId === `0x${"0".repeat(64)}` ? "DEFAULT_ADMIN_ROLE" : roleId,
          value: roleId,
          expression: null,
          source: "events",
          definedIn: [],
          holders: [],
        };
        existing.definedIn = [...new Set([...(existing.definedIn ?? []), contract.address])];
        const knownHolders = new Map((existing.holders ?? []).map((holder) => [holder.address.toLowerCase(), holder]));
        for (const holder of holders.values()) {
          const code = await rpc(rpcUrl, "eth_getCode", [holder.address, blockHex]).catch(() => "0x");
          knownHolders.set(holder.address.toLowerCase(), { ...holder, identity: code === "0x" ? "eoa" : "contract" });
        }
        existing.holders = [...knownHolders.values()];
        roles.set(roleId, existing);
      }
    } catch (error) {
      warnings.push(`Permission event replay for ${contract.address} was incomplete: ${error.message}`);
    }
  }
  return { roles: [...roles.values()], owners, warnings };
}

export async function facts(context, run) {
  const matchingValue = await readArtifact(run._id, "matching", "bytecode-matches.json");
  const resolutionValue = await readArtifact(run._id, "resolution", "onchain-resolution.json");
  const extractionValue = await readArtifact(run._id, "extraction", "address-candidates.json");
  if (extractionValue.executionPlan?.decisions?.facts === "skip" || matchingValue.skipped) {
    const reason = extractionValue.executionPlan?.agentRationale ?? matchingValue.reason ?? "No verified deployed contract facts are in scope.";
    const value = { schemaVersion: "dao-facts-v1", contracts: matchingValue.contracts, functions: [], roles: [], owners: [], storageLayouts: [], inheritance: [], slitherFindings: [], warnings: [], skipped: true, reason };
    const artifact = await writeArtifact(run._id, "facts", "fact-tables.json", value);
    return { value, artifact, warnings: [], skipped: true, skipReason: reason };
  }
  const runner = await context.callCapability("repository_facts", {
    runId: run._id,
    artifactIds: matchingValue.contracts.map((contract) => contract.artifactId).filter(Boolean),
  });
  matchingValue.observedAtBlocks = resolutionValue.observedAtBlocks;
  const permissions = await replayPermissions(context, matchingValue, runner.result.roles, run.daoId);
  const bytecodeFunctions = matchingValue.contracts.flatMap((contract) => (contract.verification?.selectors ?? []).map((selector) => ({
    id: `${contract.chainId ?? "unknown"}:${contract.address.toLowerCase()}:${selector}`,
    artifactId: null,
    contractName: contract.contractName,
    contractAddress: contract.address,
    chainId: contract.chainId,
    selector,
    signature: null,
    stateMutability: "unknown",
    gating: { kind: "unknown" },
    privilegedCandidate: false,
    source: "bytecode",
  })));
  const callGraph = [
    ...matchingValue.contracts.filter((contract) => contract.proxy?.implementation).map((contract) => ({
      from: contract.address,
      to: contract.proxy.implementation,
      chainId: contract.chainId,
      relation: "proxy_delegates_to",
      source: "eip1967_storage",
    })),
    ...(resolutionValue.governanceCrawl ?? []).filter((edge) => edge.relation === "scheduled_target").map((edge) => ({
      from: edge.discoveredFrom,
      to: edge.address,
      chainId: edge.chainId,
      relation: "timelock_scheduled_target",
      source: "CallScheduled_events",
    })),
  ];
  const value = {
    schemaVersion: "dao-facts-v1",
    contracts: matchingValue.contracts,
    functions: [...runner.result.functions, ...bytecodeFunctions],
    roles: permissions.roles,
    owners: permissions.owners,
    storageLayouts: runner.result.storageLayouts,
    inheritance: runner.result.inheritance,
    slitherFindings: runner.result.slitherFindings ?? [],
    semanticEvidence: runner.result.semanticEvidence ?? [],
    callGraph,
    warnings: [...(runner.result.warnings ?? []), ...permissions.warnings],
  };
  const artifact = await writeArtifact(run._id, "facts", "fact-tables.json", value);
  return { value, artifact, warnings: value.warnings };
}

export async function interpretation(context, run) {
  const factTables = await readArtifact(run._id, "facts", "fact-tables.json");
  const extractionValue = await readArtifact(run._id, "extraction", "address-candidates.json");
  if (extractionValue.executionPlan?.decisions?.interpretation === "skip" || factTables.skipped) {
    const reason = extractionValue.executionPlan?.agentRationale ?? factTables.reason ?? "No deterministic fact rows are available for interpretation.";
    const value = { contracts: [], functions: [], roles: [], governanceSummary: null, monitoringRecommendations: [], warnings: [], skipped: true, reason };
    const artifact = await writeArtifact(run._id, "interpretation", "annotations.json", value);
    return { value, artifact, warnings: [], skipped: true, skipReason: reason };
  }
  const agentValue = await agentTask(
    context,
    run,
    "interpretation",
    "Annotate only supplied IDs using the deterministic tables and bounded verified-source/NatSpec/test excerpts in semanticEvidence. Return {contracts:[{id,criticality:{tier,confidence,basis}}],functions:[{id,blastRadius,confidence,basis}],roles:[{id,description,confidence,basis}],governanceSummary:{description,confidence,basis},monitoringRecommendations:[{factIds,eventOrSelector,reason,confidence,basis}],warnings:[string]}. Never add an address, role, function, or ID. Cite exact evidence paths/lines in each basis when available.",
    factTablesForAgent(factTables),
  );
  const contractIds = new Set(factTables.contracts.map((contract) => `${contract.chainId ?? "unknown"}:${contract.address.toLowerCase()}`));
  const functionIds = new Set(factTables.functions.map((fn) => fn.id));
  const roleIds = new Set(factTables.roles.map((role) => role.id));
  const confidenceBasis = (item) => item && Number(item.confidence) >= 0 && Number(item.confidence) <= 1 && typeof item.basis === "string" && item.basis.trim();
  const validAnnotations = {
    contracts: Array.isArray(agentValue.contracts) ? agentValue.contracts.filter((item) => contractIds.has(item.id) && typeof item.criticality?.tier === "string" && confidenceBasis(item.criticality)) : [],
    functions: Array.isArray(agentValue.functions) ? agentValue.functions.filter((item) => functionIds.has(item.id) && typeof item.blastRadius === "string" && confidenceBasis(item)) : [],
    roles: Array.isArray(agentValue.roles) ? agentValue.roles.filter((item) => roleIds.has(item.id) && typeof item.description === "string" && confidenceBasis(item)) : [],
    governanceSummary: typeof agentValue.governanceSummary?.description === "string" && confidenceBasis(agentValue.governanceSummary) ? agentValue.governanceSummary : null,
    monitoringRecommendations: Array.isArray(agentValue.monitoringRecommendations)
      ? agentValue.monitoringRecommendations.filter((item) => Array.isArray(item.factIds) && item.factIds.every((id) => contractIds.has(id) || functionIds.has(id) || roleIds.has(id)) && typeof item.reason === "string" && confidenceBasis(item))
      : [],
    warnings: Array.isArray(agentValue.warnings) ? agentValue.warnings.filter((item) => typeof item === "string") : [],
  };
  const artifact = await writeArtifact(run._id, "interpretation", "annotations.json", validAnnotations);
  return { value: validAnnotations, artifact, warnings: validAnnotations.warnings };
}

export async function graph(context, run) {
  const profile = await readArtifact(run._id, "intake", "repo-profile.json");
  const compile = await context.callCapability("build_compile", { runId: run._id });
  const artifactIds = (compile.result?.artifacts ?? []).map((artifact) => artifact.id).filter(Boolean).slice(0, 2_000);
  const repositoryFacts = await context.callCapability("repository_facts", { runId: run._id, artifactIds });
  const seed = buildSeedGraph({
    run,
    compile: compile.result ?? {},
    facts: repositoryFacts.result ?? {},
    repositories: run.sources?.length ? run.sources : profile.repositories ?? [],
    repositoryProfiles: profile.repositories ?? [],
  });
  const deterministicArtifact = await writeArtifact(run._id, "graph", "knowledge-graph-deterministic.json", seed);
  const deterministicSnapshotId = await context.persistKnowledgeGraph(run, seed, deterministicArtifact, { stage: "deterministic" });
  const repositories = run.sources?.length ? run.sources : profile.repositories ?? [];
  const jobs = createGraphEnrichmentJobs(seed, repositories);

  const jobResults = await mapWithConcurrency(jobs, 2, async (job) => {
    let cacheHit = false;
    try {
      let output = await readGraphJobCache(job.inputHash);
      cacheHit = Boolean(output);
      await context.startGraphJob(run, job, cacheHit);
      if (!output) {
        output = await agentTask(
          context,
          run,
          "graph",
          "Enrich only the supplied repository-revision graph partition. This is an independent, content-addressed job; no conversation history is available or required. Use repository_search and repository_read for the scoped workspace and exact pinned evidence. For protocol_integration scope, compare the pinned repositories and connect SDKs, subgraphs, documentation, governance, applications, and contracts. Return {summary,nodes:[{key,kind,label,summary,confidence,evidence:[{kind,ref,basis,path?,lines?,toolRunId?,contentHash?}],properties?}],edges:[{fromKey,toKey,relation,label?,confidence,evidence:[{kind,ref,basis,path?,lines?,toolRunId?,contentHash?}],properties?}],uncertainties:[{key,kind,summary,confidence,evidence:[{kind,ref,basis,path?,lines?,toolRunId?,contentHash?}],relatedNodeKeys:[string],recommendedAction?}],warnings:[string]}. Return graph patches only; never restate the deterministic partition. Every endpoint must be a supplied seed key or a new node in this patch. Record unresolved identities, contradictions, and missing evidence as uncertainties instead of guessing.",
          job.payload,
        );
        await writeGraphJobCache(job.inputHash, output);
      }
      const artifact = await writeArtifact(run._id, "graph", `jobs/${job.inputHash}.json`, {
        jobKey: job.key,
        inputHash: job.inputHash,
        sourceRevisionHash: job.payload.sourceRevisionHash,
        scope: job.payload.scope,
        cacheHit,
        output,
      });
      await context.completeGraphJob(run, job, artifact, cacheHit);
      return { job, output, cacheHit };
    } catch (error) {
      await context.failGraphJob(run, job, error).catch(() => {});
      return {
        job,
        error,
        uncertainty: {
          key: `enrichment_job_failed:${job.inputHash.slice(0, 24)}`,
          kind: "enrichment_job_failed",
          summary: `Semantic enrichment did not complete for ${job.payload.scope.kind} ${job.payload.scope.workspaceKey ?? "integration"}.`,
          confidence: 1,
          evidence: [{ kind: "pipeline", ref: job.key, basis: String(error.message ?? error).slice(0, 1_500) }],
          relatedNodeKeys: job.payload.seed.nodes.filter((node) => ["protocol", "repository"].includes(node.kind)).map((node) => node.key).slice(0, 10),
          recommendedAction: "Retry this content-addressed enrichment job; the deterministic graph remains valid and published.",
        },
      };
    }
  });

  const patches = jobResults.filter((result) => result.output).map((result) => result.output);
  const operationalUncertainties = jobResults.filter((result) => result.uncertainty).map((result) => result.uncertainty);
  const value = mergeGraphEnrichmentPatches(seed, patches, operationalUncertainties);
  value.enrichment = {
    ...value.enrichment,
    attemptedJobs: jobs.length,
    completedJobs: patches.length,
    cacheHits: jobResults.filter((result) => result.cacheHit).length,
    failedJobs: operationalUncertainties.length,
  };
  const artifact = await writeArtifact(run._id, "graph", "knowledge-graph.json", value);
  try {
    await context.persistKnowledgeGraph(run, value, artifact, { stage: "enriched", parentSnapshotId: deterministicSnapshotId });
    return { value, artifact, warnings: value.warnings };
  } catch (error) {
    const warning = `Semantic graph snapshot publication failed; deterministic snapshot remains active: ${error.message ?? error}`;
    const fallback = { ...seed, warnings: [...new Set([...(seed.warnings ?? []), warning])] };
    const fallbackArtifact = await writeArtifact(run._id, "graph", "knowledge-graph.json", fallback);
    return { value: fallback, artifact: fallbackArtifact, warnings: fallback.warnings };
  }
}

function reportFor(manifest) {
  const resolved = manifest.contracts.filter((contract) => contract.status === "resolved").length;
  const matched = manifest.contracts.filter((contract) => ["full_match", "partial_match"].includes(contract.verification?.match)).length;
  const proxies = manifest.contracts.filter((contract) => contract.proxy).length;
  const warnings = manifest.run.warnings.length
    ? manifest.run.warnings.map((warning) => `- ${warning}`).join("\n")
    : "- No pipeline warnings were recorded.";
  const contracts = manifest.contracts.length
    ? manifest.contracts.map((contract) => `| ${contract.contractName ?? "Unknown"} | \`${contract.address}\` | ${contract.proxy?.type ?? "direct"} | ${contract.verification?.rung ?? "unknown"} / ${contract.verification?.match ?? "unknown"} |`).join("\n")
    : "| _No contract addresses were resolved from repository evidence._ | | | |";
  const powers = manifest.governance_surface.orphaned_powers.length
    ? manifest.governance_surface.orphaned_powers.map((power) => `- ${power.role}: \`${power.holder}\` — ${power.note}`).join("\n")
    : "- No externally held powers were proven from the available evidence.";
  const changes = manifest.previous_manifest_diff?.baseline
    ? "- This is the first successful baseline for this DAO."
    : manifest.previous_manifest_diff?.changes.length
      ? manifest.previous_manifest_diff.changes.map((change) => `- ${change.kind}: ${change.id ?? change.roleId ?? change.address}`).join("\n")
      : "- No material contract, implementation, or role-holder changes were detected.";
  const route = Object.entries(manifest.run.execution_plan?.decisions ?? {}).map(([capability, decision]) => `- ${capability}: **${decision}**`).join("\n");
  const nextInput = manifest.contracts.length === 0
    ? "Provide the DAO's deployment repository, a deployment manifest, or explicit chain ID/address pairs to activate on-chain verification."
    : "Re-run this baseline after deployments, upgrades, role changes, or ownership transfers.";
  const monitoringHandoff = manifest.monitoring_plan.watch_events.length
    ? `The manifest contains ${manifest.monitoring_plan.watch_events.length} address watch entries and ${manifest.monitoring_plan.high_value_selectors.length} high-value selectors. It can seed an indexer and trigger a refresh when upgrades, role changes, or ownership transfers occur.`
    : "No monitoring targets were emitted because the validated scope contains no deployed contracts.";
  return `# DAO Bootstrap Report\n\n## Scope decision\n\n- Repository classification: **${manifest.run.execution_plan?.repositoryAssessment?.kind ?? "unknown"}**\n- Confidence: ${manifest.run.execution_plan?.repositoryAssessment?.confidence ?? 0}\n- Basis: ${manifest.run.execution_plan?.repositoryAssessment?.basis ?? "No classification basis was supplied."}\n\n${manifest.run.execution_plan?.agentRationale ?? "No additional planner rationale was supplied."}\n\n### Validated route\n\n${route}\n\n### Recommended next input\n\n${nextInput}\n\n## Summary\n\n- Repository: ${manifest.run.repo.url}\n- Commit: \`${manifest.run.repo.commit ?? "unresolved"}\`\n- Address claims in scope: ${manifest.contracts.length}\n- Contracts with code resolved: ${resolved}\n- Contracts matched to repository artifacts: ${matched}\n- Proxies detected: ${proxies}\n- Privileged functions inventoried: ${manifest.privileged_functions.length}\n- Current authority roles/owners: ${manifest.roles.length}\n- Knowledge graph: ${manifest.knowledge_graph?.node_count ?? 0} nodes / ${manifest.knowledge_graph?.edge_count ?? 0} edges\n\n## Protocol knowledge graph\n\n${manifest.knowledge_graph?.summary ?? "No knowledge graph summary was produced."}\n\n## Verified contract inventory\n\n| Contract | Address | Shape | Verification |\n| --- | --- | --- | --- |\n${contracts}\n\n## Governance interpretation\n\n${manifest.governance_surface.summary?.description ?? "The available evidence was insufficient for a governance summary."}\n\n## Powers outside discovered governance\n\n${powers}\n\n## Changes since the previous run\n\n${changes}\n\n## Monitoring handoff\n\n${monitoringHandoff}\n\n## Warnings and uncertainty\n\n${warnings}\n\n## Trust statement\n\nThis is automated, evidence-linked security intelligence. It is not a substitute for a professional smart-contract audit.\n`;
}

export const MANIFEST_PERSISTENCE_BUDGET_BYTES = 800 * 1024;

export function externalizeContractBytecode(contract, index) {
  const { deployedBytecode, ...projection } = contract;
  if (typeof deployedBytecode !== "string" || !deployedBytecode) return projection;
  return {
    ...projection,
    deployed_bytecode_ref: `artifacts/facts/fact-tables.json#/contracts/${index}/deployedBytecode`,
    deployed_bytecode_hash: sha256(deployedBytecode),
    deployed_bytecode_size: Buffer.byteLength(deployedBytecode),
  };
}

export function assertManifestPersistenceBudget(manifest, reportMarkdown, budgetBytes = MANIFEST_PERSISTENCE_BUDGET_BYTES) {
  const measuredBytes = Buffer.byteLength(JSON.stringify({ manifest, reportMarkdown }));
  if (measuredBytes > budgetBytes) {
    throw new Error(`Manifest projection exceeds the persistence budget (${measuredBytes} bytes > ${budgetBytes} bytes); externalize additional raw evidence before publication`);
  }
  return measuredBytes;
}

export async function assembly(context, run) {
  const [profile, extractionValue, resolutionValue, matchingValue, factTables, annotations, knowledgeGraph, previousManifest] = await Promise.all([
    readArtifact(run._id, "intake", "repo-profile.json"),
    readArtifact(run._id, "extraction", "address-candidates.json"),
    readArtifact(run._id, "resolution", "onchain-resolution.json"),
    readArtifact(run._id, "matching", "bytecode-matches.json"),
    readArtifact(run._id, "facts", "fact-tables.json"),
    readArtifact(run._id, "interpretation", "annotations.json"),
    readArtifact(run._id, "graph", "knowledge-graph.json"),
    context.getPreviousManifest(run._id),
  ]);
  const contractAnnotations = new Map(annotations.contracts.map((item) => [item.id, item]));
  const functionAnnotations = new Map(annotations.functions.map((item) => [item.id, item]));
  const roleAnnotations = new Map(annotations.roles.map((item) => [item.id, item]));
  const warnings = [...new Set([...run.warnings, ...(factTables.warnings ?? []), ...(annotations.warnings ?? []), ...(knowledgeGraph.warnings ?? [])])];
  const privilegedFunctions = factTables.functions.filter((fn) => fn.privilegedCandidate || fn.gating?.kind !== "unknown");
  const functionIds = new Set(privilegedFunctions.map((fn) => fn.id));
  const contractIds = new Set(factTables.contracts.map((contract) => `${contract.chainId ?? "unknown"}:${contract.address.toLowerCase()}`));
  const roleIds = new Set(factTables.roles.map((role) => role.id));
  const knownFactIds = new Set([...contractIds, ...functionIds, ...roleIds]);
  const timelocks = [...new Set((resolutionValue.governanceCrawl ?? []).filter((entry) => entry.relation === "timelock").map((entry) => entry.address))];
  const timelockSet = new Set(timelocks.map((address) => address.toLowerCase()));
  const orphanedPowers = factTables.roles.flatMap((role) => (role.holders ?? [])
    .filter((holder) => holder.identity === "eoa" && !timelockSet.has(holder.address.toLowerCase()))
    .map((holder) => ({ role: role.id, holder: holder.address, note: "Externally owned account holds authority outside a discovered timelock" })));
  const phaseOutputs = { resolution: resolutionValue, matching: matchingValue, facts: factTables, interpretation: annotations };
  const skippedPhases = Object.entries(phaseOutputs).filter(([, value]) => value.skipped).map(([phase]) => phase);
  const completedPhases = ["intake", "extraction", ...Object.keys(phaseOutputs).filter((phase) => !skippedPhases.includes(phase)), "graph", "assembly"];
  const contractSurface = buildContractSurface({ contracts: factTables.contracts });
  const manifest = {
    manifest_version: "1.3.0",
    run: {
      id: run._id,
      repo: { url: run.repoUrl, commit: run.commitSha },
      repositories: (run.sources ?? profile.repositories ?? []).map((repository) => ({
        evidence_source_id: repository.evidenceSourceId ?? null,
        workspace_key: repository.workspaceKey,
        role: repository.role,
        url: repository.repoUrl ?? repository.repo?.url,
        commit: repository.commitSha ?? repository.repo?.commit,
        primary: repository.isPrimary ?? false,
      })),
      parent_run_id: run.parentRunId ?? null,
      revision: run.revision ?? 1,
      chain_ids: run.chainIds,
      observed_at_blocks: run.observedAtBlocks ?? [],
      completed_phases: completedPhases,
      skipped_phases: skippedPhases,
      execution_plan: extractionValue.executionPlan,
      warnings,
      toolchain: profile.toolchains,
      compiler: profile.compiler,
    },
    contracts: factTables.contracts.map((rawContract, contractIndex) => {
      const contract = externalizeContractBytecode(rawContract, contractIndex);
      const id = `${contract.chainId ?? "unknown"}:${contract.address.toLowerCase()}`;
      const contractFunctions = privilegedFunctions
        .filter((fn) => contract.artifactId && fn.artifactId === contract.artifactId)
        .map((fn) => ({ ...fn, interpretation: functionAnnotations.get(fn.id) ?? null }));
      const layoutIndex = factTables.storageLayouts.findIndex((layout) => layout.artifactId === contract.artifactId);
      return {
        id,
        ...contract,
        criticality: contractAnnotations.get(id)?.criticality ?? null,
        privileged_functions: contractFunctions,
        storage_layout_ref: layoutIndex >= 0 ? `artifacts/facts/fact-tables.json#/storageLayouts/${layoutIndex}` : null,
      };
    }),
    contract_surface: contractSurface,
    privileged_functions: privilegedFunctions.map((fn) => ({ ...fn, interpretation: functionAnnotations.get(fn.id) ?? null })),
    roles: factTables.roles.map((role) => ({ ...role, holders: role.holders ?? [], semantic: roleAnnotations.get(role.id) ?? null })),
    storage_layouts: factTables.storageLayouts,
    call_graph: factTables.callGraph ?? [],
    governance_surface: {
      summary: annotations.governanceSummary,
      timelocks,
      reachable_from_timelock: [...new Set((resolutionValue.governanceCrawl ?? []).filter((entry) => entry.relation === "scheduled_target").map((entry) => entry.address))],
      orphaned_powers: orphanedPowers,
    },
    monitoring_plan: {
      watch_events: factTables.contracts.filter((contract) => contract.status === "resolved").map((contract) => ({
        address: contract.address,
        chainId: contract.chainId,
        topics: [ROLE_GRANTED_TOPIC, ROLE_REVOKED_TOPIC, OWNERSHIP_TRANSFERRED_TOPIC, UPGRADED_TOPIC],
      })),
      high_value_selectors: [...new Set(privilegedFunctions.map((fn) => fn.selector).filter(Boolean))],
      refresh_triggers: ["Upgraded", "RoleGranted", "RoleRevoked", "OwnershipTransferred"],
      recommendations: annotations.monitoringRecommendations.filter((recommendation) => recommendation.factIds.every((id) => knownFactIds.has(id))),
    },
    knowledge_graph: {
      schema_version: knowledgeGraph.schemaVersion,
      source_revision_hash: knowledgeGraph.sourceRevisionHash,
      summary: knowledgeGraph.summary,
      node_count: knowledgeGraph.nodes.length,
      edge_count: knowledgeGraph.edges.length,
      uncertainty_count: knowledgeGraph.uncertainties?.length ?? 0,
      enrichment: knowledgeGraph.enrichment ?? null,
      artifact_ref: `artifacts/graph/knowledge-graph.json`,
    },
  };
  validateManifest(manifest);
  const manifestDiff = diffManifests(previousManifest, manifest);
  manifest.previous_manifest_diff = manifestDiff;
  const reportMarkdown = reportFor(manifest);
  assertManifestPersistenceBudget(manifest, reportMarkdown);
  const manifestArtifact = await writeArtifact(run._id, "assembly", "manifest.json", manifest);
  await writeArtifact(run._id, "assembly", "manifest-diff.json", manifestDiff);
  await writeArtifact(run._id, "assembly", "report.md", reportMarkdown, "text/markdown");
  return { value: { manifest, reportMarkdown, contentHash: sha256(manifest) }, artifact: manifestArtifact, warnings };
}
