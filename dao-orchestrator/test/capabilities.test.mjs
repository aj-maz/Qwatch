import assert from "node:assert/strict";
import test from "node:test";

import { CAPABILITY_DEFINITIONS, createCapabilityService } from "../src/capabilities.mjs";

function fixture() {
  const calls = [];
  const details = {
    run: {
      _id: "run_123",
      repoUrl: "https://github.com/example/dao",
      commitSha: "a".repeat(40),
      status: "running",
    },
    dao: { _id: "dao_123", name: "dao" },
    phases: [],
    events: [],
    artifacts: [],
    manifest: null,
  };
  const context = {
    daoApi: { get: "daoRuns:get" },
    repoRunnerUrl: "http://repo-runner:4600",
    runnerToken: "runner-token",
  };
  const convex = { async query(_name, args) { return args.runId === "run_123" ? details : null; } };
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
  return { service: createCapabilityService({ context, convex, postJsonImpl }), calls };
}

test("publishes bounded, domain-level capabilities rather than an arbitrary command tool", () => {
  const names = CAPABILITY_DEFINITIONS.map((capability) => capability.name);
  assert.deepEqual(names, ["run_get_context", "repository_search", "repository_read", "artifact_read", "build_compile", "analysis_slither"]);
  assert.equal(names.includes("execute_command"), false);
});

test("pins runner calls to repository data owned by the selected run", async () => {
  const { service, calls } = fixture();
  await service.execute("build_compile", { runId: "run_123", repoUrl: "https://github.com/attacker/repo", commitSha: "b".repeat(40) });
  assert.equal(calls[0].body.repoUrl, "https://github.com/example/dao");
  assert.equal(calls[0].body.commitSha, "a".repeat(40));
  assert.equal(calls[0].headers["X-Qwatch-Runner-Token"], "runner-token");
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
