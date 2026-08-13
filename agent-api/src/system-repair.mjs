import { randomUUID } from "node:crypto";
import { cp, lstat, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";

import { repairFailureSignature } from "../../shared/system-repair-policy.mjs";

const MAX_REPAIR_ATTEMPTS = 2;
const MAX_CHANGED_FILES = 20;
const MAX_CHANGED_LINES = 2_000;
const REPAIR_STRATEGY_VERSION = "evidence-packet-v3";

const COMPONENTS = Object.freeze({
  "repository-runner": {
    fromPhase: "intake",
    writeScope: ["repo-runner/src", "repo-runner/test"],
    testCommand: ["npm", "--prefix", "repo-runner", "test"],
    deployFiles: ["repo-runner/package.json", "repo-runner/src/command.mjs", "repo-runner/src/server.mjs"],
    dockerfile: "repo-runner/Dockerfile",
  },
});

export function classifyRepairableFailure({ phase, message, stack = "" }) {
  const evidence = `${message ?? ""}\n${stack ?? ""}`;
  if (/run\.repo\.commit must be a full Git commit|invalid commit pins|checkout did not resolve a full Git commit/i.test(evidence)) {
    return { component: "repository-runner", fromPhase: "intake", reason: "repository commit provenance was corrupted or incomplete" };
  }
  if (/repo-runner|repository runner|workspace_intake/i.test(evidence) && /TypeError|ReferenceError|Assertion|invariant|invalid|failed/i.test(evidence)) {
    return { component: "repository-runner", fromPhase: phase === "assembly" ? "intake" : phase, reason: "repository runner implementation failure" };
  }
  return null;
}

function parseJsonReply(value) {
  const text = typeof value === "string" ? value.trim() : "";
  const fenced = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)?.[1] ?? text;
  try { return JSON.parse(fenced); } catch { throw new Error("System maintainer returned invalid JSON"); }
}

export function validateRepairDiff({ files, numstat, writeScope }) {
  if (!Array.isArray(files) || files.length > MAX_CHANGED_FILES) throw new Error("System repair changed too many files");
  for (const file of files) {
    if (typeof file !== "string" || !/^[A-Za-z0-9._/-]{1,240}$/.test(file) || file.startsWith("/") || file.split("/").includes("..")) throw new Error("System repair produced an unsafe path");
    if (!writeScope.some((scope) => file === scope || file.startsWith(`${scope}/`))) throw new Error(`System repair changed an undeclared path: ${file}`);
  }
  const changedLines = String(numstat ?? "").trim().split("\n").filter(Boolean).reduce((total, line) => {
    const [added, removed] = line.split("\t");
    return total + (Number(added) || 0) + (Number(removed) || 0);
  }, 0);
  if (changedLines > MAX_CHANGED_LINES) throw new Error("System repair exceeds the changed-line bound");
  return { files, changedLines };
}

export async function validateRepairFiles(workspacePath, files, stat = lstat) {
  for (const file of files) {
    const metadata = await stat(path.join(workspacePath, file));
    if (!metadata.isFile() || metadata.isSymbolicLink()) throw new Error(`System repair changed a non-regular file: ${file}`);
  }
}

async function readRepairSourceEvidence(workspacePath, relativePaths) {
  return Object.fromEntries(await Promise.all(relativePaths.map(async (relativePath) => [relativePath, (await readFile(path.join(workspacePath, relativePath), "utf8")).slice(0, 40_000)])));
}

export function repairCandidateDisposition({ changedFiles, sourceAlreadyFixed, testsPassed }) {
  if (changedFiles > 0) return "patched";
  if (sourceAlreadyFixed === true) return "source-reported-fixed";
  if (testsPassed === true) return "source-proven-fixed-by-tests";
  throw new Error("System maintainer produced no repair and the registered regression was not proven fixed");
}

export async function runRepairCommand(command, args, { cwd, input = "", timeoutMs = 10 * 60_000, maxOutput = 2 * 1024 * 1024 } = {}) {
  return await new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env: { PATH: process.env.PATH, HOME: "/tmp/qwatch-maintainer", GIT_CONFIG_NOSYSTEM: "1", NO_COLOR: "1" }, stdio: ["pipe", "pipe", "pipe"] });
    const stdout = [];
    const stderr = [];
    let size = 0;
    const collect = (target) => (chunk) => { size += chunk.length; if (size <= maxOutput) target.push(chunk); else child.kill("SIGKILL"); };
    child.stdout.on("data", collect(stdout));
    child.stderr.on("data", collect(stderr));
    child.stdin.end(input);
    const timeout = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.on("error", reject);
    child.on("close", (code, signal) => {
      clearTimeout(timeout);
      const output = Buffer.concat(stdout).toString("utf8");
      const errorOutput = Buffer.concat(stderr).toString("utf8");
      if (size > maxOutput) reject(new Error(`${command} produced too much output`));
      else if (code !== 0) reject(new Error(`${command} failed (${signal ?? code}): ${errorOutput.slice(-4_000)}`));
      else resolve({ stdout: output, stderr: errorOutput });
    });
  });
}

export class SystemRepairController {
  constructor({ broker, convex, api, daoServiceToken, coreUrl, coreToken, sourceRoot = process.env.QWATCH_SOURCE_ROOT ?? "/qwatch-source", repairRoot = process.env.QWATCH_REPAIR_ROOT ?? "/qwatch-repairs", fetchImpl = fetch, commandRunner = runRepairCommand, fileValidator = validateRepairFiles, sourceEvidenceReader = readRepairSourceEvidence } = {}) {
    Object.assign(this, { broker, convex, api, daoServiceToken, coreUrl, coreToken, sourceRoot, repairRoot, fetchImpl, commandRunner, fileValidator, sourceEvidenceReader });
  }

  async record(runId, repairId, kind, message, payload = {}) {
    return await this.convex.mutation(this.api.daoRuns.recordSystemRepair, { token: this.daoServiceToken, runId, repairId, kind, message, payload, now: Date.now() });
  }

  async prepareWorkspace(repairId) {
    const workspacePath = path.join(this.repairRoot, repairId);
    await mkdir(this.repairRoot, { recursive: true });
    await cp(this.sourceRoot, workspacePath, { recursive: true, errorOnExist: true, force: false });
    for (const [command, args] of [
      ["git", ["init", "--quiet"]],
      ["git", ["config", "user.email", "system-maintainer@qwatch.local"]],
      ["git", ["config", "user.name", "Qwatch System Maintainer"]],
      ["git", ["add", "--all"]],
      ["git", ["commit", "--quiet", "-m", "repair baseline"]],
    ]) await this.commandRunner(command, args, { cwd: workspacePath });
    return workspacePath;
  }

  async deployRepositoryRunner(workspacePath) {
    const component = COMPONENTS["repository-runner"];
    const input = {
      dockerfile: await readFile(path.join(workspacePath, component.dockerfile), "utf8"),
      files: await Promise.all(component.deployFiles.map(async (relativePath) => ({ path: relativePath, content: await readFile(path.join(workspacePath, relativePath), "utf8") }))),
    };
    const response = await this.fetchImpl(`${this.coreUrl.replace(/\/$/, "")}/internal/core/runner/deploy`, { method: "POST", headers: { authorization: `Bearer ${this.coreToken}`, "content-type": "application/json" }, body: JSON.stringify(input), signal: AbortSignal.timeout(15 * 60_000) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error ?? `Repair deployment returned ${response.status}`);
    return result;
  }

  async request(input) {
    const classification = classifyRepairableFailure(input);
    if (!classification) return { accepted: false, reason: "failure is not classified as an internal repairable component defect" };
    const component = COMPONENTS[classification.component];
    const failureSignature = repairFailureSignature({ phase: input.phase, message: input.message, component: classification.component, strategyVersion: REPAIR_STRATEGY_VERSION });
    const repairId = `repair-${randomUUID()}`;
    const admitted = await this.convex.mutation(this.api.daoRuns.beginSystemRepair, { token: this.daoServiceToken, runId: input.runId, repairId, failureSignature, strategyVersion: REPAIR_STRATEGY_VERSION, component: classification.component, fromPhase: classification.fromPhase, attemptLimit: MAX_REPAIR_ATTEMPTS, now: Date.now() });
    if (!admitted.accepted) return { accepted: false, reason: admitted.reason, failureSignature, attempts: admitted.attempts };
    try {
      const workspacePath = await this.prepareWorkspace(repairId);
      const sourceEvidence = await this.sourceEvidenceReader(workspacePath, [
        "repo-runner/src/command.mjs",
        "repo-runner/test/command-output.test.mjs",
      ]);
      const builder = await this.broker.spawnRoot({
        profileVersion: "qwatch.agent.system-maintainer@1",
        objective: `Diagnose and repair the Qwatch ${classification.component} failure. Add a focused regression test. If the checked-in source already fixes the observed runtime defect, do not make cosmetic edits; verify the existing fix and report sourceAlreadyFixed=true.`,
        reasonForDelegation: classification.reason,
        runId: input.runId,
        correlationId: repairId,
        workspaceMode: "isolated-proposal",
        workspacePath,
        writeScope: component.writeScope,
        evidenceSnapshot: { phase: input.phase, message: input.message, stack: String(input.stack ?? "").slice(0, 8_000), failureSignature, registeredRegression: "repo-runner/test/command-output.test.mjs deterministically emits child exit before stdout closes", sourceEvidence },
        contextReferences: ["repo-runner/src/command.mjs", "repo-runner/src/server.mjs", "repo-runner/test/command-output.test.mjs"],
        hypotheses: ["The deployed runner may have captured child stdout on the exit event before the stdout pipe closed; the checked-in command helper may already wait for close, which would mean the runtime image is stale."],
        nonGoals: ["Do not use shell or patch tools; the exact relevant source bytes are in evidenceSnapshot.sourceEvidence", "Do not deploy", "Do not change external repositories", "Do not access credentials", "Do not weaken validation to make the run pass"],
        successConditions: ["Root cause explained", "Minimal source repair", "Regression test passes", "Commit pin integrity preserved"],
        resultSchema: { type: "object", required: ["diagnosis", "sourceAlreadyFixed", "confidence", "patch"], properties: { diagnosis: { type: "string" }, sourceAlreadyFixed: { type: "boolean" }, confidence: { type: "number" }, patch: { type: "string" }, testsRun: { type: "array", items: { type: "string" } } }, additionalProperties: true },
      });
      const built = await this.broker.await(builder.taskId);
      if (built.status !== "completed") throw new Error("System maintainer AgentRun failed");
      const builderResult = parseJsonReply(built.output.reply);
      if (typeof builderResult.patch !== "string" || Buffer.byteLength(builderResult.patch) > 1_000_000) throw new Error("System maintainer returned an invalid or oversized patch");
      if (builderResult.patch.trim()) {
        await this.commandRunner("git", ["apply", "--check", "--whitespace=error-all", "-"], { cwd: workspacePath, input: builderResult.patch });
        await this.commandRunner("git", ["apply", "--whitespace=error-all", "-"], { cwd: workspacePath, input: builderResult.patch });
      }
      await this.commandRunner("git", ["add", "--all"], { cwd: workspacePath });
      const names = (await this.commandRunner("git", ["diff", "--cached", "--name-only", "HEAD"], { cwd: workspacePath })).stdout.trim().split("\n").filter(Boolean);
      const numstat = (await this.commandRunner("git", ["diff", "--cached", "--numstat", "HEAD"], { cwd: workspacePath })).stdout;
      const diff = validateRepairDiff({ files: names, numstat, writeScope: component.writeScope });
      await this.fileValidator(workspacePath, diff.files);

      const testResult = await this.commandRunner(component.testCommand[0], component.testCommand.slice(1), { cwd: workspacePath, timeoutMs: 15 * 60_000, maxOutput: 4 * 1024 * 1024 });
      const disposition = repairCandidateDisposition({ changedFiles: diff.files.length, sourceAlreadyFixed: builderResult.sourceAlreadyFixed, testsPassed: true });
      const reviewer = await this.broker.spawn({
        parentAgentRunId: builder.agentRunId,
        rootAgentRunId: builder.agentRunId,
        profileVersion: "qwatch.agent.integration-reviewer@1",
        objective: "Independently review the candidate from the exact source bytes and deterministic test evidence supplied in evidenceSnapshot. Do not invoke shell or patch tools. Reject validation bypasses, provenance weakening, undeclared changes, or tests that do not reproduce the failure. An unchanged source candidate is valid only when the supplied source and controller-run registered regression directly prove the checked-in fix and therefore demonstrate that the observed runtime image was stale.",
        runId: input.runId,
        correlationId: `${repairId}:review`,
        workspaceMode: "isolated-read",
        workspacePath,
        evidenceSnapshot: { originalFailure: { phase: input.phase, message: input.message }, classification, builderResult, disposition, changedFiles: diff.files, changedLines: diff.changedLines, sourceEvidence, registeredRegression: { command: component.testCommand.join(" "), purpose: "emit child exit before delayed stdout closure and require the full commit SHA to be captured", passed: true, outputTail: testResult.stdout.slice(-4_000) } },
        contextReferences: ["repo-runner/src/command.mjs", "repo-runner/src/server.mjs", "repo-runner/test/command-output.test.mjs"],
        hypotheses: ["The old image used child exit and truncated stdout; the candidate source waits for close and its deterministic regression passed."],
        successConditions: ["Repair or stale-runtime redeployment directly addresses root cause", "Commit pins remain mandatory", "Focused regression reproduces exit-before-close behavior"],
        resultSchema: { type: "object", required: ["approved", "basis"], properties: { approved: { type: "boolean" }, basis: { type: "string" } }, additionalProperties: false },
      });
      const reviewed = await this.broker.await(reviewer.taskId);
      if (reviewed.status !== "completed") throw new Error("Independent repair review failed");
      const review = parseJsonReply(reviewed.output.reply);
      if (review.approved !== true) throw new Error(`Independent repair review rejected the candidate: ${review.basis ?? "no basis"}`);

      const deployment = await this.deployRepositoryRunner(workspacePath);
      await this.record(input.runId, repairId, "success", "System repair candidate tested and deployed", { failureSignature, strategyVersion: REPAIR_STRATEGY_VERSION, component: classification.component, disposition, builderAgentRunId: builder.agentRunId, reviewerAgentRunId: reviewer.agentRunId, changedFiles: diff.files, changedLines: diff.changedLines, deploymentEvidenceObjectId: deployment.evidenceObjectId, worldRevisionId: deployment.worldRevisionId });
      const resume = await this.convex.mutation(this.api.daoRuns.resumeAfterSystemRepair, { token: this.daoServiceToken, runId: input.runId, repairId, fromPhase: classification.fromPhase, now: Date.now() });
      return { accepted: true, repairId, failureSignature, builderAgentRunId: builder.agentRunId, reviewerAgentRunId: reviewer.agentRunId, deploymentEvidenceObjectId: deployment.evidenceObjectId, resume };
    } catch (error) {
      await this.record(input.runId, repairId, "error", "System repair failed", { failureSignature, component: classification.component, errorClass: error?.name ?? "Error", errorMessage: String(error?.message ?? error).slice(0, 1_000) });
      throw error;
    }
  }
}
