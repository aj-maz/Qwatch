import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";

import { AgentBroker, resolveLegacyAgentModel } from "../src/agent-broker.mjs";

class FakeRuntime extends EventEmitter {
  webSearchEnabled = true;
  calls = [];

  async start() { this.calls.push(["start"]); }
  async call(method, params) {
    this.calls.push([method, params]);
    return { data: [{ id: "gpt-fixture-sol", model: "gpt-fixture-sol", isDefault: true, supportedReasoningEfforts: [{ reasoningEffort: "medium" }] }] };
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
