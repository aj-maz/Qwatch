import assert from "node:assert/strict";
import test from "node:test";

import { classifyRepairableFailure, repairCandidateDisposition, SystemRepairController, validateRepairDiff, validateRepairFiles } from "../src/system-repair.mjs";

test("classifies the observed manifest failure as a repository-runner repair from intake", () => {
  assert.deepEqual(classifyRepairableFailure({ phase: "assembly", message: "Manifest validation failed: run.repo.commit must be a full Git commit" }), {
    component: "repository-runner",
    fromPhase: "intake",
    reason: "repository commit provenance was corrupted or incomplete",
  });
  assert.equal(classifyRepairableFailure({ phase: "resolution", message: "RPC rate limit" }), null);
});

test("rejects repair changes outside declared scope or above the line bound", () => {
  assert.deepEqual(validateRepairDiff({ files: ["repo-runner/src/command.mjs"], numstat: "12\t3\trepo-runner/src/command.mjs\n", writeScope: ["repo-runner/src"] }), { files: ["repo-runner/src/command.mjs"], changedLines: 15 });
  assert.throws(() => validateRepairDiff({ files: ["agent-api/src/server.mjs"], numstat: "1\t1\tagent-api/src/server.mjs", writeScope: ["repo-runner/src"] }), /undeclared path/);
  assert.throws(() => validateRepairDiff({ files: ["repo-runner/src/server.mjs"], numstat: "2001\t0\trepo-runner/src/server.mjs", writeScope: ["repo-runner/src"] }), /changed-line bound/);
  assert.throws(() => validateRepairDiff({ files: ["repo-runner/src/bad\nname.mjs"], numstat: "1\t0\tbad", writeScope: ["repo-runner/src"] }), /unsafe path/);
});

test("rejects symlinks and other non-regular repair outputs", async () => {
  await validateRepairFiles("/qwatch-repairs/repair-fixture", ["repo-runner/src/command.mjs"], async () => ({ isFile: () => true, isSymbolicLink: () => false }));
  await assert.rejects(validateRepairFiles("/qwatch-repairs/repair-fixture", ["repo-runner/src/command.mjs"], async () => ({ isFile: () => true, isSymbolicLink: () => true })), /non-regular file/);
});

test("accepts an unchanged stale-runtime candidate only after the registered regression passes", () => {
  assert.equal(repairCandidateDisposition({ changedFiles: 0, sourceAlreadyFixed: false, testsPassed: true }), "source-proven-fixed-by-tests");
  assert.throws(() => repairCandidateDisposition({ changedFiles: 0, sourceAlreadyFixed: false, testsPassed: false }), /regression was not proven fixed/);
});

test("runs maintainer, deterministic tests, independent review, deployment, and checkpoint resume", async () => {
  const mutations = [];
  const tasks = new Map();
  const broker = {
    async spawnRoot(task) { tasks.set("builder", task); return { taskId: "builder", agentRunId: "agent-builder" }; },
    async spawn(task) { tasks.set("reviewer", task); return { taskId: "reviewer", agentRunId: "agent-reviewer" }; },
    async await(taskId) {
      return taskId === "builder"
        ? { status: "completed", output: { reply: JSON.stringify({ diagnosis: "exit-before-close", sourceAlreadyFixed: false, confidence: 0.99, patch: "diff --git a/repo-runner/src/command.mjs b/repo-runner/src/command.mjs\n--- a/repo-runner/src/command.mjs\n+++ b/repo-runner/src/command.mjs\n@@ -1 +1 @@\n-old\n+new\n" }) } }
        : { status: "completed", output: { reply: JSON.stringify({ approved: true, basis: "Regression preserves commit validation" }) } };
    },
  };
  const api = { daoRuns: { beginSystemRepair: "begin", recordSystemRepair: "record", resumeAfterSystemRepair: "resume" } };
  const convex = {
    async mutation(name, args) {
      mutations.push([name, args]);
      if (name === "begin") return { accepted: true, attempts: 1 };
      return name === "resume" ? { invalidatedPhases: ["intake", "graph", "extraction", "resolution", "matching", "facts", "interpretation", "assembly"] } : {};
    },
  };
  const commands = [];
  const controller = new SystemRepairController({ broker, convex, api, daoServiceToken: "token", coreUrl: "http://core", coreToken: "core", fileValidator: async () => {}, sourceEvidenceReader: async () => ({ "repo-runner/src/command.mjs": "child.once(close)", "repo-runner/test/command-output.test.mjs": "exit before close regression" }), commandRunner: async (command, args) => {
    commands.push([command, args]);
    if (args[0] === "diff" && args[1] === "--cached" && args[2] === "--name-only") return { stdout: "repo-runner/src/command.mjs\n", stderr: "" };
    if (args[0] === "diff" && args[1] === "--cached" && args[2] === "--numstat") return { stdout: "8\t2\trepo-runner/src/command.mjs\n", stderr: "" };
    return { stdout: "tests passed", stderr: "" };
  } });
  controller.prepareWorkspace = async () => "/qwatch-repairs/repair-fixture";
  controller.deployRepositoryRunner = async () => ({ evidenceObjectId: "sha256:evidence", worldRevisionId: "qwatch.world.fixture@1" });

  const result = await controller.request({ runId: "run-fixture", phase: "assembly", message: "Manifest validation failed: run.repo.commit must be a full Git commit" });
  assert.equal(result.accepted, true);
  assert.equal(result.builderAgentRunId, "agent-builder");
  assert.equal(result.reviewerAgentRunId, "agent-reviewer");
  assert(tasks.get("builder").workspaceMode === "isolated-proposal");
  assert(tasks.get("reviewer").workspaceMode === "isolated-read");
  assert(commands.some(([command, args]) => command === "git" && args.join(" ") === "add --all"));
  assert(commands.some(([command, args]) => command === "git" && args.join(" ") === "apply --check --whitespace=error-all -"));
  assert(commands.some(([command, args]) => command === "npm" && args.join(" ") === "--prefix repo-runner test"));
  assert(mutations.some(([name, args]) => name === "resume" && args.fromPhase === "intake"));
});

test("does not launch an AgentRun when the atomic repair admission rejects a duplicate", async () => {
  let spawned = false;
  const controller = new SystemRepairController({
    broker: { async spawnRoot() { spawned = true; } },
    convex: { async mutation() { return { accepted: false, reason: "matching repair is already in progress", attempts: 1 }; } },
    api: { daoRuns: { beginSystemRepair: "begin" } },
    daoServiceToken: "token",
  });
  const result = await controller.request({ runId: "run-fixture", phase: "assembly", message: "Manifest validation failed: run.repo.commit must be a full Git commit" });
  assert.deepEqual({ accepted: result.accepted, reason: result.reason, attempts: result.attempts }, { accepted: false, reason: "matching repair is already in progress", attempts: 1 });
  assert.equal(spawned, false);
});
