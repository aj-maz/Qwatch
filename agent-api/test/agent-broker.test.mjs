import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";

import { AgentBroker, resolveLegacyAgentModel, validateAgentTask } from "../src/agent-broker.mjs";

class FakeRuntime extends EventEmitter {
  webSearchEnabled = true;
  calls = [];

  async start() { this.calls.push(["start"]); }
  async call(method, params) {
    this.calls.push([method, params]);
    return { data: [
      { id: "gpt-fixture-sol", model: "gpt-fixture-sol", isDefault: true, supportedReasoningEfforts: [{ reasoningEffort: "medium" }, { reasoningEffort: "high" }, { reasoningEffort: "xhigh" }] },
      { id: "gpt-fixture-terra", model: "gpt-fixture-terra", supportedReasoningEfforts: [{ reasoningEffort: "medium" }, { reasoningEffort: "high" }] },
      { id: "gpt-fixture-luna", model: "gpt-fixture-luna", supportedReasoningEfforts: [{ reasoningEffort: "low" }, { reasoningEffort: "medium" }] },
    ] };
  }
  async getAccount() { return { account: { type: "chatgpt" } }; }
  async startDeviceLogin() { return { loginId: "login" }; }
  async cancelLogin() { return {}; }
  async logout() { return {}; }

  async #complete(method, args) {
    this.calls.push([method, args]);
    Object.assign(args.agentTelemetry, {
      threadId: `thread-${method}`,
      turnIds: [`turn-${method}`],
      toolLineage: [{ itemId: "tool-1", type: "mcpToolCall", server: "qwatch_dao", tool: "fixture", status: "completed" }],
      tokenUsage: { inputTokens: 12, outputTokens: 4 },
    });
    return method === "summarizeConversation" ? "summary" : { threadId: `thread-${method}`, reply: `reply-${method}` };
  }

  async chat(args) { return await this.#complete("chat", args); }
  async summarizeConversation(args) { return await this.#complete("summarizeConversation", args); }
  async graphQuestion(args) { return await this.#complete("graphQuestion", args); }
  async dashboardSpec(args) { return await this.#complete("dashboardSpec", args); }
  async feedbackDraft(args) { return await this.#complete("feedbackDraft", args); }
  async analysisTask(args) { return await this.#complete("analysisTask", args); }
  async agentTask(args) {
    this.calls.push(["agentTask", args]);
    args.agentTelemetry.threadId = `thread-${args.profile.modelTier}`;
    args.agentTelemetry.turnIds.push(`turn-${args.profile.modelTier}`);
    await args.agentTelemetry.onCheckpoint?.();
    return { threadId: args.agentTelemetry.threadId, reply: `${args.profile.modelTier}:${args.agentTelemetry.reasoningEffort}` };
  }
  async steerAgentTask(args) { this.calls.push(["steerAgentTask", args]); return {}; }
  async interruptAgentTask(args) { this.calls.push(["interruptAgentTask", args]); return {}; }
}

test("resolves the legacy Sol-medium profile from discovered models", () => {
  assert.deepEqual(resolveLegacyAgentModel({ data: [
    { model: "gpt-fixture-terra", supportedReasoningEfforts: [{ reasoningEffort: "medium" }] },
    { model: "gpt-fixture-sol", supportedReasoningEfforts: [{ reasoningEffort: "low" }, { reasoningEffort: "medium" }] },
  ] }), { modelTier: "sol", resolvedModel: "gpt-fixture-sol", reasoningEffort: "medium" });
  assert.throws(() => resolveLegacyAgentModel({ data: [{ model: "gpt-fixture-sol", supportedReasoningEfforts: [{ reasoningEffort: "low" }] }] }), /does not support medium/);
});

test("records every current model-backed path as a complete AgentRun", async () => {
  const runtime = new FakeRuntime();
  const updates = [];
  const broker = new AgentBroker({ runtime, publisher: async (update) => { updates.push(structuredClone(update)); return { worldRevisionId: "qwatch.world.fixture@1" }; } });
  await broker.start();
  await broker.chat({ message: "hello", runId: "run-fixture", correlationId: "correlation-chat", onProgress() {} });
  await broker.summarizeConversation({ messages: [], runId: "run-fixture" });
  await broker.graphQuestion({ question: "why", runId: "run-fixture" });
  await broker.dashboardSpec({ intent: {}, runId: "run-fixture" });
  await broker.feedbackDraft({ message: "note", runId: "run-fixture" });
  await broker.analysisTask({ phase: "extraction", instructions: "extract", runId: "run-fixture" });
  await broker.analysisTask({ phase: "rpc_discovery", instructions: "discover", runId: "run-fixture" });

  const starts = updates.filter((update) => update.action === "start");
  const finishes = updates.filter((update) => update.action === "finish");
  assert.equal(starts.length, 7);
  assert.equal(finishes.length, 7);
  assert.deepEqual(starts.map((update) => update.profileVersion), [
    "qwatch.agent.root-investigator@1",
    "qwatch.agent.context-compactor@1",
    "qwatch.agent.graph-investigator@1",
    "qwatch.agent.dashboard-composer@1",
    "qwatch.agent.feedback-interpreter@1",
    "qwatch.agent.legacy-structured-worker@1",
    "qwatch.agent.rpc-discovery@1",
  ]);
  assert(starts.every((update) => update.modelTier === "sol" && update.resolvedModel === "gpt-fixture-sol" && update.reasoningEffort === "medium"));
  assert(starts.every((update) => update.scope.kind === "run" && update.scope.id === "run-fixture"));
  assert.equal(starts[0].input.onProgress, undefined);
  assert(finishes.every((update) => update.status === "completed" && update.turnIds.length === 1 && update.toolLineage.length === 1));
  assert.deepEqual(finishes[0].tokenUsage, { inputTokens: 12, outputTokens: 4 });
  assert.equal(broker.resolvedModel.resolvedModel, "gpt-fixture-sol");
});

test("fails closed before invocation and records runtime failures without raw error text", async () => {
  const runtime = new FakeRuntime();
  runtime.chat = async ({ agentTelemetry }) => {
    agentTelemetry.threadId = "thread-failed";
    agentTelemetry.turnIds.push("turn-failed");
    throw new Error("sensitive upstream detail");
  };
  const updates = [];
  const broker = new AgentBroker({ runtime, publisher: async (update) => { updates.push(update); return {}; } });
  await broker.start();
  await assert.rejects(broker.chat({ message: "hello" }), /sensitive upstream detail/);
  assert.equal(updates[1].status, "failed");
  assert.equal(updates[1].error.classification, "runtime_failure");
  assert.equal("message" in updates[1].error, false);

  const unavailable = new AgentBroker({ runtime: new FakeRuntime(), publisher: async () => { throw new Error("Core unavailable"); } });
  await unavailable.start();
  await assert.rejects(unavailable.chat({ message: "never invoked" }), /Core unavailable/);
});

test("launches typed Luna, Terra, and Sol children with explicit efforts", async () => {
  const runtime = new FakeRuntime();
  const updates = [];
  const broker = new AgentBroker({ runtime, publisher: async (update) => { updates.push(structuredClone(update)); return {}; } });
  await broker.start();
  const children = await broker.spawnMany([
    { parentAgentRunId: "root-run", rootAgentRunId: "root-run", profileVersion: "qwatch.agent.replay-worker@1", objective: "Replay fixture", reasoningEffort: "low" },
    { parentAgentRunId: "root-run", rootAgentRunId: "root-run", profileVersion: "qwatch.agent.capability-builder@1", objective: "Build fixture", reasoningEffort: "high" },
    { parentAgentRunId: "root-run", rootAgentRunId: "root-run", profileVersion: "qwatch.agent.adversarial-reviewer@1", objective: "Falsify fixture", reasoningEffort: "xhigh" },
  ]);
  const results = await Promise.all(children.map((child) => broker.await(child.taskId)));
  assert.deepEqual(children.map(({ modelTier, reasoningEffort }) => ({ modelTier, reasoningEffort })), [
    { modelTier: "luna", reasoningEffort: "low" },
    { modelTier: "terra", reasoningEffort: "high" },
    { modelTier: "sol", reasoningEffort: "xhigh" },
  ]);
  assert(results.every((result) => result.status === "completed"));
  assert.equal(updates.filter((update) => update.action === "start").length, 3);
  assert.equal(updates.filter((update) => update.action === "checkpoint").length, 3);
  assert.equal(updates.filter((update) => update.action === "finish").length, 3);
  assert.deepEqual(updates.filter((update) => update.action === "start").map((update) => update.parentAgentRunId), ["root-run", "root-run", "root-run"]);
});

test("starts a system maintainer as a root AgentRun without a fabricated parent", async () => {
  const runtime = new FakeRuntime();
  const updates = [];
  const broker = new AgentBroker({ runtime, publisher: async (update) => { updates.push(structuredClone(update)); return {}; } });
  await broker.start();
  const root = await broker.spawnRoot({ profileVersion: "qwatch.agent.system-maintainer@1", objective: "Repair the fixture", runId: "run-fixture", workspaceMode: "isolated-write", workspacePath: "/qwatch-repairs/repair-fixture", writeScope: ["repo-runner/src"] });
  const result = await broker.await(root.taskId);
  assert.equal(result.status, "completed");
  const start = updates.find((update) => update.action === "start");
  assert.equal(start.agentRunId, root.agentRunId);
  assert.equal(start.parentAgentRunId, null);
  assert.equal(start.rootAgentRunId, root.agentRunId);
  assert.equal(start.profileVersion, "qwatch.agent.system-maintainer@1");
});

test("validates tasks and delivers message, steer, and interrupt to an active child", async () => {
  assert.throws(() => validateAgentTask({ parentAgentRunId: "root", rootAgentRunId: "root", profileVersion: "missing@1", objective: "x" }), /Unknown AgentTask profile/);
  assert.throws(() => validateAgentTask({ parentAgentRunId: "root", rootAgentRunId: "root", profileVersion: "qwatch.agent.replay-worker@1", objective: "x", reasoningEffort: "high" }), /does not permit high/);
  const runtime = new FakeRuntime();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  runtime.agentTask = async (args) => {
    args.agentTelemetry.threadId = "thread-active";
    args.agentTelemetry.turnIds.push("turn-active");
    await args.agentTelemetry.onCheckpoint?.();
    await gate;
    return { threadId: "thread-active", reply: "done" };
  };
  const updates = [];
  const broker = new AgentBroker({ runtime, publisher: async (update) => { updates.push(update); return {}; } });
  await broker.start();
  const child = await broker.spawn({ parentAgentRunId: "root-run", rootAgentRunId: "root-run", profileVersion: "qwatch.agent.capability-builder@1", objective: "Wait for coordination" });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal((await broker.message(child.taskId, "Additional context")).status, "delivered");
  assert.equal((await broker.steer(child.taskId, "Change emphasis")).status, "delivered");
  assert.equal((await broker.interrupt(child.taskId)).status, "delivered");
  release();
  await broker.await(child.taskId);
  assert.equal(runtime.calls.filter(([method]) => method === "steerAgentTask").length, 2);
  assert.equal(runtime.calls.filter(([method]) => method === "interruptAgentTask").length, 1);
  assert.deepEqual(updates.filter((update) => update.action === "signal").map((update) => update.signalKind), ["message", "steer", "interrupt"]);
});

test("persists coordination signals and reconstructs waiting work after restart", async () => {
  const runtime = new FakeRuntime();
  const updates = [];
  const broker = new AgentBroker({
    runtime,
    publisher: async (update) => { updates.push(update); return {}; },
    recoveryLoader: async () => [{ agentRunId: "agent-run-recovered", parentAgentRunId: "root-run", rootAgentRunId: "root-run", profileVersion: "qwatch.agent.capability-builder@1", taskKind: "delegated:qwatch.agent.capability-builder", threadId: "thread-recovered", turnIds: ["turn-recovered"], input: { objective: "Resume me" }, recoveryStatus: "waiting_recovery" }],
  });
  await broker.start();
  assert.equal(broker.recoveredTasks().length, 1);
  assert.equal((await broker.await("agent-run-recovered")).status, "waiting_recovery");
  assert.equal((await broker.message("agent-run-recovered", "Continue when resumed")).status, "queued_for_recovery");
  assert.equal(updates[0].action, "signal");
  assert.equal(updates[0].signalKind, "message");
  assert.equal(broker.inspect("agent-run-recovered").recovered, true);
});
