import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import {
  buildContractSurface,
  classifyContractSource,
  CONTRACT_SURFACE_MAX_INPUT_CANDIDATES,
} from "../src/contract-surface.mjs";
import { assertManifestPersistenceBudget, MANIFEST_PERSISTENCE_BUDGET_BYTES } from "../src/phases.mjs";

function address(index) {
  return `0x${index.toString(16).padStart(40, "0")}`;
}

function contract(index, overrides = {}) {
  return {
    address: address(index),
    chainId: 10,
    contractName: `Contract${index}`,
    confidence: 0.96,
    extraction: "structured",
    sourceHint: "sdk:src/contracts/addresses.ts:12",
    evidenceSourceId: "source:sdk",
    workspaceKey: "sdk",
    repoUrl: "https://github.com/example/sdk",
    repositoryRole: "sdk",
    basis: "Address exported from the deployment registry.",
    status: "resolved",
    deployedBytecode: "0x6001600055",
    proxy: null,
    artifactId: "sdk:artifacts/Contract.json",
    verification: { rung: "repo_compile", match: "full_match" },
    ...overrides,
  };
}

test("classifies strong registries separately from configuration and documentation references", () => {
  assert.equal(classifyContractSource("sdk:src/contracts/addresses.ts:12", "sdk", "structured"), "canonical_registry");
  assert.equal(classifyContractSource("deploy:broadcast/Deploy.s.sol/10/run-latest.json", "unknown", "structured"), "canonical_registry");
  assert.equal(classifyContractSource("app:ops-status/config.json:4", "unknown", "text_regex"), "configuration");
  assert.equal(classifyContractSource("subgraph:README.md:20", "subgraph", "text_regex"), "documentation");
  assert.equal(classifyContractSource(null, null, "chain_crawl"), "onchain_discovery");
});

test("adjudicates evidence without promoting deployment evidence to DAO ownership", () => {
  const bytecode = "0x6001600055";
  const surface = buildContractSurface({
    contracts: [
      contract(1),
      contract(2, { sourceHint: "app:ops-status/config.json:4", verification: { rung: "explorer_verified", match: "partial_match" } }),
      contract(3, { sourceHint: "subgraph:README.md:20", repositoryRole: "subgraph", verification: { rung: "bytecode_only", match: "mismatch" } }),
      contract(4, { status: "rpc_unconfigured", deployedBytecode: null, verification: { rung: "bytecode_only", match: "no_source" } }),
      contract(5, { status: "no_code", deployedBytecode: null, verification: { rung: "bytecode_only", match: "no_source" } }),
      contract(6, { chainId: null, status: "chain_unknown", deployedBytecode: null }),
    ],
  });

  assert.deepEqual(surface.claims.map((claim) => claim.disposition), ["confirmed", "probable", "contextual", "unresolved", "rejected"]);
  assert.deepEqual(surface.summary.dispositionCounts, { confirmed: 1, probable: 1, contextual: 1, unresolved: 1, rejected: 1 });
  assert.equal(surface.summary.excludedByReason.chain_unknown, 1);
  assert.equal(surface.claims[0].ownership.status, "unclassified");
  assert.equal(surface.claims[0].ownership.requiresAgentReview, true);
  assert.deepEqual(surface.claims[0].onchain.runtimeCode, {
    present: true,
    sha256: createHash("sha256").update(bytecode).digest("hex"),
    byteSize: Buffer.byteLength(bytecode),
  });
  assert.equal(JSON.stringify(surface).includes("deployedBytecode"), false);
  assert.equal(JSON.stringify(surface).includes(bytecode), false);
});

test("deduplicates chain-address claims, retains bounded provenance, and sorts deterministically", () => {
  const duplicateSources = Array.from({ length: 12 }, (_, index) => contract(20, {
    sourceHint: `repo${index}:config/networks.json:${index}`,
    evidenceSourceId: `source:${index}`,
    verification: { rung: "bytecode_only", match: "mismatch" },
  }));
  duplicateSources.push(contract(20));
  const contracts = [contract(30, { verification: { rung: "bytecode_only", match: "mismatch" } }), ...duplicateSources, contract(10)];
  const first = buildContractSurface({ contracts });
  const second = buildContractSurface({ contracts: [...contracts].reverse() });

  assert.equal(first.summary.chainQualifiedCandidateCount, 15);
  assert.equal(first.summary.uniqueClaimCount, 3);
  assert.equal(first.summary.collapsedDuplicateCount, 12);
  assert.ok(first.claims.find((claim) => claim.address === address(20)).sources.length <= 8);
  assert.deepEqual(first.claims, second.claims);
});

test("reduces the observed 655-candidate shape to a 46-claim review surface", () => {
  const contracts = [];
  for (let index = 0; index < 609; index += 1) {
    contracts.push(contract(index + 1, { chainId: null, status: "chain_unknown", deployedBytecode: null }));
  }
  for (let index = 0; index < 29; index += 1) contracts.push(contract(1_000 + index));
  for (let index = 0; index < 7; index += 1) {
    contracts.push(contract(2_000 + index, { verification: { rung: "bytecode_only", match: "mismatch" } }));
  }
  contracts.push(contract(3_000, { sourceHint: "subgraph:README.md:20", repositoryRole: "subgraph", verification: { rung: "bytecode_only", match: "mismatch" } }));
  for (let index = 0; index < 8; index += 1) {
    contracts.push(contract(4_000 + index, { status: "rpc_unconfigured", deployedBytecode: null, verification: { rung: "bytecode_only", match: "no_source" } }));
  }
  contracts.push(contract(5_000, { status: "no_code", deployedBytecode: null, verification: { rung: "bytecode_only", match: "no_source" } }));

  const surface = buildContractSurface({ contracts });
  assert.equal(surface.summary.rawCandidateCount, 655);
  assert.equal(surface.summary.chainQualifiedCandidateCount, 46);
  assert.equal(surface.summary.uniqueClaimCount, 46);
  assert.equal(surface.summary.runtimeCodeClaimCount, 37);
  assert.equal(surface.summary.excludedByReason.chain_unknown, 609);
  assert.deepEqual(surface.summary.dispositionCounts, { confirmed: 29, probable: 7, contextual: 1, unresolved: 8, rejected: 1 });
  assert.ok(Buffer.byteLength(JSON.stringify(surface)) < 100_000);
  assert.ok(assertManifestPersistenceBudget({ contracts: [], contract_surface: surface }, "# Report") < MANIFEST_PERSISTENCE_BUDGET_BYTES);
});

test("rejects unbounded input before constructing a surface", () => {
  assert.throws(
    () => buildContractSurface({ contracts: Array.from({ length: CONTRACT_SURFACE_MAX_INPUT_CANDIDATES + 1 }, (_, index) => contract(index)) }),
    /input exceeds/,
  );
});
