import assert from "node:assert/strict";
import test from "node:test";

import {
  PHASES,
  bytecodeMatches,
  diffManifests,
  extractPush4Selectors,
  stripCborMetadata,
  validateManifest,
} from "../src/lib.mjs";
import { harnessExecutionPlan, replayPermissions } from "../src/phases.mjs";

test("builds the repository graph before deployment-specific phases", () => {
  assert.ok(PHASES.indexOf("graph") < PHASES.indexOf("resolution"));
  assert.ok(PHASES.indexOf("graph") < PHASES.indexOf("interpretation"));
});

function manifest(overrides = {}) {
  return {
    manifest_version: "1.3.0",
    run: {
      id: "run-1",
      repo: { url: "https://github.com/example/dao", commit: "a".repeat(40) },
      completed_phases: ["intake", "extraction", "resolution", "matching", "facts", "interpretation", "assembly"],
      execution_plan: { repositoryAssessment: { kind: "dao_deployment_repo" } },
    },
    contracts: [{
      id: "1:0x1111111111111111111111111111111111111111",
      address: "0x1111111111111111111111111111111111111111",
      verification: { rung: "repo_compile", match: "full_match" },
      criticality: { tier: "critical", confidence: 0.9, basis: "upgrade authority" },
    }],
    privileged_functions: [{ id: "fn:1", interpretation: { blastRadius: "upgrade", confidence: 0.8, basis: "selector and gating" } }],
    roles: [{ id: "role:1", holders: [], semantic: { description: "executor", confidence: 0.8, basis: "NatSpec" } }],
    monitoring_plan: { recommendations: [{ factIds: ["fn:1"], reason: "upgrade", confidence: 0.9, basis: "privileged selector" }] },
    ...overrides,
  };
}

test("strips Solidity CBOR metadata using the encoded trailer length", () => {
  assert.equal(stripCborMetadata("0x6000a10001"), "6000");
});

test("matches bytecode while recovering immutable and linked-library values", () => {
  const artifact = {
    deployedBytecode: "0x60000000000000ff",
    immutableReferences: { token: [{ start: 2, length: 2 }] },
    deployedLinkReferences: { "A.sol": { Library: [{ start: 4, length: 2 }] } },
  };
  const result = bytecodeMatches("0x6000aabbbbcc00ff", artifact);
  assert.equal(result.match, "full_match");
  assert.deepEqual(result.immutableValues, { token: ["0xaabb"] });
  assert.deepEqual(result.libraryValues, { "A.sol:Library": ["0xbbcc"] });
});

test("extracts dispatcher PUSH4 selectors for bytecode-only contracts", () => {
  assert.deepEqual(extractPush4Selectors("0x80633659cfe61460005763a9059cbb14600057"), ["0x3659cfe6", "0xa9059cbb"]);
});

test("validates referential integrity and confidence/basis pairs", () => {
  assert.equal(validateManifest(manifest()).manifest_version, "1.3.0");
  assert.throws(() => validateManifest(manifest({ monitoring_plan: { recommendations: [{ factIds: ["missing"], confidence: 1, basis: "test" }] } })), /unknown fact/);
});

test("diffs implementation and role-holder changes", () => {
  const before = manifest();
  before.contracts[0].proxy = { implementation: "0x2222222222222222222222222222222222222222" };
  before.roles[0].holders = [{ address: "0x3333333333333333333333333333333333333333" }];
  const after = structuredClone(before);
  after.run.id = "run-2";
  after.contracts[0].proxy.implementation = "0x4444444444444444444444444444444444444444";
  after.roles[0].holders = [{ address: "0x5555555555555555555555555555555555555555" }];
  assert.deepEqual(diffManifests(before, after).changes.map((change) => change.kind), [
    "implementation_changed",
    "role_holder_added",
    "role_holder_removed",
  ]);
});

test("planner may skip deployment work when no address claims exist", () => {
  const plan = harnessExecutionPlan({
    repositoryAssessment: { kind: "contract_library", confidence: 0.99, basis: "library README" },
    proposedPlan: { resolution: "skip", matching: "skip", facts: "skip", interpretation: "skip", rationale: "no deployment evidence" },
  }, []);
  assert.deepEqual(plan.decisions, { resolution: "skip", matching: "skip", facts: "skip", interpretation: "skip", graph: "run", assembly: "run" });
  assert.deepEqual(plan.harnessAdjustments, []);
});

test("bounded verbal planner confidence is normalized", () => {
  const plan = harnessExecutionPlan({
    repositoryAssessment: { kind: "contract_library", confidence: "high", basis: "library README" },
    proposedPlan: { resolution: "skip", matching: "skip", facts: "skip", interpretation: "skip" },
  }, []);
  assert.equal(plan.repositoryAssessment.confidence, 0.9);
});

test("deployment claims activate mandatory deterministic trust gates", () => {
  const plan = harnessExecutionPlan({
    repositoryAssessment: { kind: "unknown", confidence: 0.5, basis: "ambiguous repo" },
    proposedPlan: { resolution: "skip", matching: "skip", facts: "skip", interpretation: "skip", rationale: "planner preferred to stop" },
  }, [{ address: "0x1111111111111111111111111111111111111111", chainId: 1 }]);
  assert.deepEqual(plan.decisions, { resolution: "run", matching: "run", facts: "run", interpretation: "skip", graph: "run", assembly: "run" });
  assert.equal(plan.harnessAdjustments.length, 3);
});

test("permission replay keeps RPC selection scoped to the run DAO", async () => {
  const selections = [];
  const calls = [];
  const context = {
    rpcProviders: {
      get(chainId, options) {
        selections.push({ chainId, options });
        return { id: "rpc-mainnet" };
      },
      async call(chainId, method, params, options) {
        calls.push({ chainId, method, params, options });
        const result = {
          eth_call: `0x${"0".repeat(64)}`,
          eth_getCode: "0x01",
          eth_getLogs: [],
        }[method];
        return { result };
      },
    },
  };
  const value = await replayPermissions(context, {
    contracts: [{
      address: "0x1111111111111111111111111111111111111111",
      chainId: 1,
      status: "resolved",
    }],
    observedAtBlocks: [{ chainId: 1, blockNumber: 0 }],
  }, [], "dao_123");

  assert.deepEqual(value, { roles: [], owners: [], warnings: [] });
  assert.deepEqual(selections, [{ chainId: 1, options: { daoId: "dao_123" } }]);
  assert.ok(calls.length >= 2);
  assert.ok(calls.every((call) => call.options.daoId === "dao_123"));
});
