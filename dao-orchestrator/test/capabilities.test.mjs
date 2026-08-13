import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { CAPABILITY_DEFINITIONS, createCapabilityService } from "../src/capabilities.mjs";

function fixture({ analysisRoot = "/analysis" } = {}) {
  const calls = [];
  const details = {
    run: {
      _id: "run_123",
      daoId: "dao_123",
      repoUrl: "https://github.com/example/dao",
      commitSha: "a".repeat(40),
      status: "running",
    },
    dao: { _id: "dao_123", name: "dao" },
    phases: [],
    events: [],
    artifacts: [],
    manifest: null,
    sources: [
      { evidenceSourceId: "source_core", repoUrl: "https://github.com/example/dao", commitSha: "a".repeat(40), role: "contract_source", workspaceKey: "example--dao", isPrimary: true },
      { evidenceSourceId: "source_sdk", repoUrl: "https://github.com/example/sdk", commitSha: "b".repeat(40), role: "sdk", workspaceKey: "example--sdk", isPrimary: false },
    ],
  };
  const context = {
    daoApi: { get: "daoRuns:get", addRepositoryAndCreateSuccessor: "daoRuns:addRepositoryAndCreateSuccessor", createSuccessor: "daoRuns:createSuccessor" },
    graphApi: { getForRun: "knowledgeGraph:getForRun" },
    rpcApi: { consumeStaged: "rpcProviders:consumeStaged", clearStagedFingerprint: "rpcProviders:clearStagedFingerprint", upsert: "rpcProviders:upsert", forget: "rpcProviders:forget" },
    repoRunnerUrl: "http://repo-runner:4600",
    coreGatewayToken: "core-gateway-token",
    daoServiceToken: "dao-token",
    rpcProviders: {
      get(chainId) { return { chainId, id: `provider-${chainId}`, kind: "discovered_public", endpointHost: "example-rpc.invalid" }; },
      describe(chainIds) { return (chainIds?.length ? chainIds : [10, 11155420]).map((chainId) => ({ chainId, id: `provider-${chainId}`, providerId: `provider-${chainId}`, kind: "discovered_public", endpointHost: "example-rpc.invalid" })); },
      async probe(chainId) { return { chainId, available: true, blockNumber: 123 }; },
      async registerUser() { return { id: "provider-10", chainId: 10, kind: "user_private" }; },
      persistable() { return { providerId: "provider-10", endpoint: "https://rpc.example.invalid/key", endpointFingerprint: "fingerprint", endpointHost: "rpc.example.invalid", chainId: 10, kind: "user_private", scope: "global", source: "chat", preferred: true, status: "healthy", supportedFeatures: ["basic"], failureCount: 0 }; },
      forget() { return { providerId: "rpc_saved", status: "forgotten" }; },
    },
  };
  const convex = {
    async query(name, args) {
      if (args.runId !== "run_123") return null;
      if (name === context.graphApi.getForRun) {
        return {
          snapshot: { nodeCount: 2, edgeCount: 1, status: "completed" },
          nodes: [
            { key: "contract:Governor", kind: "contract", label: "Governor", summary: "Governance contract" },
            { key: "risk:timelock", kind: "risk", label: "Timelock risk", summary: "Delayed execution" },
          ],
          edges: [{ fromKey: "risk:timelock", toKey: "contract:Governor", relation: "affects" }],
          truncated: false,
        };
      }
      return details;
    },
    async mutation(name, args) {
      calls.push({ mutation: name, args });
      if (name === context.rpcApi.consumeStaged) return { endpoint: "https://rpc.example.invalid/key", endpointFingerprint: "fingerprint" };
      return { runId: "run_successor", sourceCount: 2 };
    },
  };
  const postJsonImpl = async (url, body, headers, timeoutMs) => {
    calls.push({ url, body, headers, timeoutMs });
    return {
      result: {
        schemaVersion: "compiled-artifacts-v1",
        compiled: true,
        toolchains: ["foundry"],
        compiler: {},
        artifacts: Array.from({ length: 201 }, (_, index) => ({ id: `artifact-${index}`, contractName: `C${index}`, sourceName: "C.sol" })),
        warnings: [],
      },
      artifact: { relativePath: "runs/run_123/artifacts/matching/compiled-artifacts.json", contentHash: "hash" },
    };
  };
  return { service: createCapabilityService({ context, convex, postJsonImpl, analysisRoot }), calls };
}

test("publishes bounded, domain-level capabilities rather than an arbitrary command tool", () => {
  const names = CAPABILITY_DEFINITIONS.map((capability) => capability.name);
  assert.deepEqual(names, ["run_get_context", "contract_surface_discover", "rpc_provider_status", "rpc_provider_register", "rpc_provider_register_public", "rpc_provider_forget", "governance_proposal_read", "repository_search", "repository_read", "artifact_read", "evidence_repository_add", "investigation_reverify", "knowledge_graph_query", "build_compile", "analysis_slither"]);
  assert.equal(names.includes("execute_command"), false);
});

test("probes read-only RPC provider availability", async () => {
  const { service } = fixture();
  const response = await service.executeForAgent("rpc_provider_status", { runId: "run_123", chainIds: [10] });
  assert.equal(response.result.providers[0].id, "provider-10");
  assert.equal(response.result.probes[0].available, true);
  assert.equal(response.result.selection[0].providerId, "provider-10");
});

test("discovers a bounded evidence-scored contract surface from an existing run artifact", async () => {
  const analysisRoot = await mkdtemp(path.join(os.tmpdir(), "qwatch-contract-capability-"));
  try {
    const artifactDirectory = path.join(analysisRoot, "runs", "run_123", "artifacts", "facts");
    await mkdir(artifactDirectory, { recursive: true });
    const contracts = [
      {
        address: "0x1111111111111111111111111111111111111111",
        chainId: 10,
        contractName: "Governor",
        sourceHint: "sdk:src/contracts/addresses.ts:1",
        confidence: 0.95,
        status: "resolved",
        deployedBytecode: "0x6001600055",
        verification: { rung: "repo_compile", match: "full_match" },
      },
      {
        address: "0x2222222222222222222222222222222222222222",
        chainId: 10,
        contractName: "Token integration",
        sourceHint: "subgraph:README.md:4",
        repositoryRole: "subgraph",
        confidence: 0.8,
        status: "resolved",
        deployedBytecode: "0x6002",
        verification: { rung: "bytecode_only", match: "mismatch" },
      },
      {
        address: "0x3333333333333333333333333333333333333333",
        chainId: null,
        status: "chain_unknown",
        deployedBytecode: null,
        verification: { rung: "bytecode_only", match: "no_source" },
      },
    ];
    await writeFile(path.join(artifactDirectory, "fact-tables.json"), JSON.stringify({ contracts }));
    const { service } = fixture({ analysisRoot });
    const response = await service.executeForAgent("contract_surface_discover", {
      runId: "run_123",
      dispositions: ["confirmed"],
      minimumConfidence: 90,
      maxResults: 10,
    });
    assert.equal(response.result.sourceSummary.rawCandidateCount, 3);
    assert.equal(response.result.sourceSummary.excludedByReason.chain_unknown, 1);
    assert.equal(response.result.matchedCount, 1);
    assert.equal(response.result.claims[0].contractName, "Governor");
    assert.equal(response.result.claims[0].ownership.status, "unclassified");
    assert.equal(JSON.stringify(response).includes("deployedBytecode"), false);
    await assert.rejects(
      service.executeForAgent("contract_surface_discover", { runId: "run_123", dispositions: ["owned"] }),
      /unsupported contract-surface disposition/,
    );
    await assert.rejects(
      service.executeForAgent("contract_surface_discover", { runId: "run_123", chainIds: [10, "optimism"] }),
      /integer chain identifiers/,
    );
  } finally {
    await rm(analysisRoot, { recursive: true, force: true });
  }
});

test("consumes an opaque chat secret and persists only through the provider backend", async () => {
  const { service, calls } = fixture();
  const response = await service.executeForAgent("rpc_provider_register", {
    runId: "run_123",
    secretRef: "rpc-secret:123e4567-e89b-12d3-a456-426614174000",
    expectedChainId: 10,
  });
  assert.equal(response.result.provider.providerId, "provider-10");
  assert.ok(calls.some((call) => call.mutation === "rpcProviders:consumeStaged"));
  assert.ok(calls.some((call) => call.mutation === "rpcProviders:upsert"));
  assert.ok(calls.some((call) => call.mutation === "rpcProviders:clearStagedFingerprint"));
  assert.equal(JSON.stringify(response).includes("https://rpc.example.invalid/key"), false);
});

test("creates an immutable re-verification successor through a bounded action", async () => {
  const { service, calls } = fixture();
  await service.executeForAgent("investigation_reverify", { runId: "run_123", reason: "Official public RPC is now available" });
  const mutation = calls.find((call) => call.mutation === "daoRuns:createSuccessor");
  assert.equal(mutation.args.reason, "Official public RPC is now available");
  assert.equal(mutation.args.createdBy, "agent");
});

test("pins runner calls to repository data owned by the selected run", async () => {
  const { service, calls } = fixture();
  await service.execute("build_compile", {
    runId: "run_123",
    repoUrl: "https://github.com/attacker/repo",
    commitSha: "b".repeat(40),
    evmVersion: "paris",
    optimizerRuns: 10_000,
  });
  assert.equal(calls[0].body.repoUrl, "https://github.com/example/dao");
  assert.equal(calls[0].body.commitSha, "a".repeat(40));
  assert.equal(calls[0].body.repositories.length, 2);
  assert.equal(calls[0].body.repositories[1].workspaceKey, "example--sdk");
  assert.equal(calls[0].body.evmVersion, "paris");
  assert.equal(calls[0].body.optimizerRuns, 10_000);
  assert.equal(calls[0].headers.Authorization, "Bearer core-gateway-token");
});

test("persists related repository evidence through a bounded successor-run action", async () => {
  const { service, calls } = fixture();
  const response = await service.executeForAgent("evidence_repository_add", {
    runId: "run_123",
    repoUrl: "https://github.com/example/subgraph",
    role: "subgraph",
    discoveredFrom: "User supplied deployment evidence",
  });
  const mutation = calls.find((call) => call.mutation);
  assert.equal(mutation.args.repoUrl, "https://github.com/example/subgraph");
  assert.equal(mutation.args.role, "subgraph");
  assert.equal(mutation.args.createdBy, "agent");
  assert.equal(response.result.runId, "run_successor");
});

test("returns bounded compile summaries while preserving the full artifact reference", async () => {
  const { service } = fixture();
  const response = await service.executeForAgent("build_compile", { runId: "run_123" });
  assert.equal(response.status, "completed");
  assert.equal(response.result.artifactCount, 201);
  assert.equal(response.result.artifacts.length, 200);
  assert.equal(response.result.truncated, true);
  assert.equal(response.result.artifact.contentHash, "hash");
});

test("queries graph nodes and relationships through a bounded read-only capability", async () => {
  const { service } = fixture();
  const response = await service.executeForAgent("knowledge_graph_query", {
    runId: "run_123",
    kind: "risk",
    nodeKey: "risk:timelock",
  });
  assert.equal(response.result.nodes.length, 1);
  assert.equal(response.result.nodes[0].key, "risk:timelock");
  assert.equal(response.result.edges[0].relation, "affects");
  assert.deepEqual(response.result.totals, { nodes: 2, edges: 1 });
});
