import assert from "node:assert/strict";
import test from "node:test";

import { buildSeedGraph, createGraphEnrichmentJobs, mergeAgentGraph, mergeGraphEnrichmentPatches, validateKnowledgeGraph } from "../src/knowledge-graph.mjs";

function seed({ sdkCommit = "b".repeat(40) } = {}) {
  return buildSeedGraph({
    run: {
      _id: "run_123",
      repoUrl: "https://github.com/example/protocol",
      commitSha: "a".repeat(40),
    },
    compile: {
      artifacts: [{ id: "src/Governor.sol:Governor", contractName: "Governor", sourceName: "src/Governor.sol", artifactPath: "out/Governor.json" }],
      warnings: [],
    },
    facts: {
      functions: [{ id: "src/Governor.sol:Governor:execute()", artifactId: "src/Governor.sol:Governor", signature: "execute()", stateMutability: "nonpayable", gating: { kind: "role", role: "EXECUTOR_ROLE" }, privilegedCandidate: true }],
      roles: [{ id: "symbol:EXECUTOR_ROLE", label: "EXECUTOR_ROLE", definedIn: "src/Governor.sol", expression: "keccak256('EXECUTOR_ROLE')" }],
      inheritance: [{ contractName: "Governor", bases: ["GovernorSettings"], source: "src/Governor.sol" }],
      slitherFindings: [],
      warnings: [],
    },
    repositories: [
      { workspaceKey: "example--protocol", repoUrl: "https://github.com/example/protocol", commitSha: "a".repeat(40), role: "contract_source", isPrimary: true },
      { workspaceKey: "example--sdk", repoUrl: "https://github.com/example/sdk", commitSha: sdkCommit, role: "sdk", isPrimary: false },
    ],
    repositoryProfiles: [
      { workspaceKey: "example--protocol", interestingFiles: ["src/Governor.sol", "package.json"], packages: [{ path: "package.json", name: "@example/protocol", dependencies: [], devDependencies: [], peerDependencies: [] }] },
      { workspaceKey: "example--sdk", interestingFiles: ["src/index.ts", "package.json"], packages: [{ path: "package.json", name: "@example/sdk", dependencies: ["@example/protocol"], devDependencies: [], peerDependencies: [] }] },
    ],
  });
}

function repositories(sdkCommit = "b".repeat(40)) {
  return [
    { workspaceKey: "example--protocol", repoUrl: "https://github.com/example/protocol", commitSha: "a".repeat(40), role: "contract_source", isPrimary: true },
    { workspaceKey: "example--sdk", repoUrl: "https://github.com/example/sdk", commitSha: sdkCommit, role: "sdk", isPrimary: false },
  ];
}

test("builds deterministic contract, function, role, inheritance, and authorization relationships", () => {
  const graph = seed();
  assert.equal(validateKnowledgeGraph(graph), graph);
  assert.ok(graph.nodes.some((node) => node.kind === "contract" && node.label === "Governor"));
  assert.equal(graph.nodes.filter((node) => node.kind === "repository").length, 2);
  assert.ok(graph.nodes.some((node) => node.kind === "source_file" && node.label === "src/Governor.sol"));
  assert.ok(graph.edges.some((edge) => edge.relation === "uses_repository"));
  assert.ok(graph.edges.some((edge) => edge.relation === "contains_source"));
  assert.equal(graph.nodes.filter((node) => node.kind === "package").length, 2);
  assert.ok(graph.edges.some((edge) => edge.relation === "depends_on"));
  assert.ok(graph.nodes.some((node) => node.kind === "function" && node.label === "execute()"));
  assert.ok(graph.edges.some((edge) => edge.relation === "inherits"));
  assert.ok(graph.edges.some((edge) => edge.relation === "authorizes"));
});

test("accepts evidence-backed semantic enrichment and rejects dangling or unsupported claims", () => {
  const graph = mergeAgentGraph(seed(), {
    summary: "Governance execution is controlled by an executor role.",
    nodes: [
      {
        key: "governance_process:proposal_execution",
        kind: "governance_process",
        label: "Proposal execution",
        summary: "Approved proposals reach privileged execution.",
        confidence: 0.9,
        evidence: [{ kind: "source", ref: "src/Governor.sol:10-40", basis: "Execution path" }],
      },
      {
        key: "unsupported:guess",
        kind: "made_up_kind",
        label: "Guess",
        confidence: 1,
        evidence: [{ kind: "source", ref: "none", basis: "none" }],
      },
    ],
    edges: [
      {
        fromKey: "governance_process:proposal_execution",
        toKey: "function:src/Governor.sol:Governor:execute()",
        relation: "invokes",
        confidence: 0.9,
        evidence: [{ kind: "source", ref: "src/Governor.sol:10-40", basis: "Execution path" }],
      },
      {
        fromKey: "missing",
        toKey: "governance_process:proposal_execution",
        relation: "controls",
        confidence: 1,
        evidence: [{ kind: "source", ref: "none", basis: "Dangling claim" }],
      },
    ],
  });
  assert.equal(graph.summary, "Governance execution is controlled by an executor role.");
  assert.ok(graph.nodes.some((node) => node.key === "governance_process:proposal_execution" && node.origin === "agent"));
  assert.equal(graph.nodes.some((node) => node.key === "unsupported:guess"), false);
  assert.ok(graph.edges.some((edge) => edge.relation === "invokes" && edge.origin === "agent"));
  assert.equal(graph.edges.some((edge) => edge.fromKey === "missing"), false);
});

test("creates bounded content-addressed enrichment jobs per repository revision", () => {
  const jobs = createGraphEnrichmentJobs(seed(), repositories(), { maxNodesPerJob: 40, maxJobsPerRepository: 2 });
  assert.ok(jobs.some((job) => job.payload.scope.kind === "protocol_integration"));
  assert.ok(jobs.some((job) => job.payload.scope.workspaceKey === "example--protocol"));
  assert.ok(jobs.every((job) => Buffer.byteLength(JSON.stringify(job.payload)) < 1_048_576));
  assert.ok(jobs.every((job) => /^[a-f0-9]{64}$/.test(job.inputHash)));
});

test("invalidates only the changed repository jobs plus integration", () => {
  const before = createGraphEnrichmentJobs(seed(), repositories());
  const changedCommit = "c".repeat(40);
  const after = createGraphEnrichmentJobs(seed({ sdkCommit: changedCommit }), repositories(changedCommit));
  const protocolBefore = before.filter((job) => job.payload.scope.workspaceKey === "example--protocol").map((job) => job.inputHash);
  const protocolAfter = after.filter((job) => job.payload.scope.workspaceKey === "example--protocol").map((job) => job.inputHash);
  const sdkBefore = before.find((job) => job.payload.scope.workspaceKey === "example--sdk");
  const sdkAfter = after.find((job) => job.payload.scope.workspaceKey === "example--sdk");
  assert.deepEqual(protocolAfter, protocolBefore);
  assert.notEqual(sdkAfter.inputHash, sdkBefore.inputHash);
  assert.notEqual(after.at(-1).inputHash, before.at(-1).inputHash);
});

test("turns failed enrichment work into explicit uncertainty without invalidating the seed", () => {
  const graph = mergeGraphEnrichmentPatches(seed(), [], [{
    key: "enrichment_job_failed:abc",
    kind: "enrichment_job_failed",
    summary: "SDK enrichment timed out.",
    confidence: 1,
    evidence: [{ kind: "pipeline", ref: "job:abc", basis: "timeout" }],
    relatedNodeKeys: ["repository:example--sdk"],
    recommendedAction: "Retry the job.",
  }]);
  assert.ok(graph.nodes.length > 0);
  assert.equal(graph.uncertainties.length, 1);
  assert.equal(graph.uncertainties[0].status, "open");
});
