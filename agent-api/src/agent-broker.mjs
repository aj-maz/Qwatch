import { createHash, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";

import { CodexAppServer } from "./codex-app-server.mjs";
import { postCoreAgentRunUpdate } from "./core-agent-runs.mjs";

const TASK_CONTRACTS = {
  chat: { taskKind: "investigator-chat", profileVersion: "qwatch.agent.root-investigator@1" },
  summarizeConversation: { taskKind: "conversation-compaction", profileVersion: "qwatch.agent.context-compactor@1" },
  graphQuestion: { taskKind: "graph-question", profileVersion: "qwatch.agent.graph-investigator@1" },
  dashboardSpec: { taskKind: "dashboard-composition", profileVersion: "qwatch.agent.dashboard-composer@1" },
  feedbackDraft: { taskKind: "feedback-interpretation", profileVersion: "qwatch.agent.feedback-interpreter@1" },
};

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function modelId(entry) {
  return entry?.model ?? entry?.id ?? null;
}

export function resolveLegacyAgentModel(modelList, { tier = "sol", effort = "medium" } = {}) {
  const entries = Array.isArray(modelList?.data) ? modelList.data : [];
  const candidates = entries.filter((entry) => new RegExp(`(?:^|[-_.])${tier}(?:$|[-_.])`, "i").test(modelId(entry) ?? ""));
  const selected = candidates.find((entry) => entry.isDefault) ?? candidates[0];
  if (!selected || !modelId(selected)) throw new Error(`No ${tier} model is available for the legacy agent profile`);
  const supported = Array.isArray(selected.supportedReasoningEfforts)
    ? selected.supportedReasoningEfforts.map((entry) => entry?.reasoningEffort).filter(Boolean)
    : [];
  if (supported.length && !supported.includes(effort)) throw new Error(`${modelId(selected)} does not support ${effort} reasoning effort`);
  return { modelTier: tier, resolvedModel: modelId(selected), reasoningEffort: effort };
}

function serializableInput(args) {
  return Object.fromEntries(Object.entries(args).filter(([key, value]) => key !== "onProgress" && key !== "agentTelemetry" && key !== "correlationId" && key !== "parentAgentRunId" && key !== "rootAgentRunId" && typeof value !== "function"));
}

function scopeFor(args) {
  return typeof args.runId === "string" && args.runId ? { kind: "run", id: args.runId } : { kind: "installation" };
}

function safeError(error) {
  const message = error instanceof Error ? error.message : String(error ?? "Unknown error");
  return { name: error instanceof Error ? error.name : "Error", messageHash: sha256(message), classification: /interrupted/i.test(message) ? "interrupted" : "runtime_failure" };
}

export class AgentBroker extends EventEmitter {
  #runtime;
  #publish;
  #model;

  constructor({
    runtime = new CodexAppServer(),
    coreUrl = process.env.CORE_AGENT_RUN_URL,
    coreToken = process.env.CORE_MIRROR_TOKEN,
    publisher = (update) => postCoreAgentRunUpdate({ url: coreUrl, token: coreToken, update }),
  } = {}) {
    super();
    this.#runtime = runtime;
    this.#publish = publisher;
    runtime.on?.("notification", (message) => this.emit("notification", message));
    runtime.on?.("exit", (error) => this.emit("exit", error));
  }

  get webSearchEnabled() {
    return this.#runtime.webSearchEnabled;
  }

  get resolvedModel() {
    return this.#model ? { ...this.#model } : null;
  }

  async start() {
    await this.#runtime.start();
    this.#model = resolveLegacyAgentModel(await this.#runtime.call("model/list", { limit: 100, includeHidden: false }));
  }

  async getAccount() { return await this.#runtime.getAccount(); }
  async startDeviceLogin() { return await this.#runtime.startDeviceLogin(); }
  async cancelLogin(loginId) { return await this.#runtime.cancelLogin(loginId); }
  async logout() { return await this.#runtime.logout(); }

  async chat(args) { return await this.#run("chat", args, TASK_CONTRACTS.chat); }
  async summarizeConversation(args) { return await this.#run("summarizeConversation", args, TASK_CONTRACTS.summarizeConversation); }
  async graphQuestion(args) { return await this.#run("graphQuestion", args, TASK_CONTRACTS.graphQuestion); }
  async dashboardSpec(args) { return await this.#run("dashboardSpec", args, TASK_CONTRACTS.dashboardSpec); }
  async feedbackDraft(args) { return await this.#run("feedbackDraft", args, TASK_CONTRACTS.feedbackDraft); }
  async analysisTask(args) {
    const contract = args.phase === "rpc_discovery"
      ? { taskKind: "rpc-discovery", profileVersion: "qwatch.agent.rpc-discovery@1" }
      : { taskKind: `structured-analysis:${args.phase}`, profileVersion: "qwatch.agent.legacy-structured-worker@1" };
    return await this.#run("analysisTask", args, contract);
  }

  async #run(method, args, contract) {
    if (!this.#model) throw new Error("Agent Broker is not ready");
    const agentRunId = `agent-run-${randomUUID()}`;
    const startedAt = new Date().toISOString();
    const startedNs = process.hrtime.bigint();
    const correlationId = typeof args.correlationId === "string" && args.correlationId ? args.correlationId : agentRunId;
    const rootAgentRunId = typeof args.rootAgentRunId === "string" && args.rootAgentRunId ? args.rootAgentRunId : agentRunId;
    const telemetry = { ...this.#model, threadId: args.threadId ?? null, turnIds: [], toolLineage: [], tokenUsage: {} };
    await this.#publish({
      action: "start",
      agentRunId,
      parentAgentRunId: args.parentAgentRunId ?? null,
      rootAgentRunId,
      correlationId,
      taskKind: contract.taskKind,
      profileVersion: contract.profileVersion,
      ...this.#model,
      scope: scopeFor(args),
      input: serializableInput(args),
      startedAt,
    });
    const runtimeArgs = { ...args, agentTelemetry: telemetry };
    delete runtimeArgs.correlationId;
    delete runtimeArgs.parentAgentRunId;
    delete runtimeArgs.rootAgentRunId;
    let output;
    try {
      output = await this.#runtime[method](runtimeArgs);
    } catch (error) {
      const completedAt = new Date().toISOString();
      const status = /interrupted/i.test(error instanceof Error ? error.message : "") ? "interrupted" : "failed";
      await this.#publish({
        action: "finish",
        agentRunId,
        status,
        resolvedModel: telemetry.resolvedModel,
        threadId: telemetry.threadId,
        turnIds: telemetry.turnIds,
        error: safeError(error),
        toolLineage: telemetry.toolLineage,
        tokenUsage: telemetry.tokenUsage,
        durationMs: Number((process.hrtime.bigint() - startedNs) / 1_000_000n),
        completedAt,
      });
      throw error;
    }
    const completedAt = new Date().toISOString();
    await this.#publish({
      action: "finish",
      agentRunId,
      status: "completed",
      resolvedModel: telemetry.resolvedModel,
      threadId: telemetry.threadId,
      turnIds: telemetry.turnIds,
      output,
      toolLineage: telemetry.toolLineage,
      tokenUsage: telemetry.tokenUsage,
      durationMs: Number((process.hrtime.bigint() - startedNs) / 1_000_000n),
      completedAt,
    });
    return output;
  }
}
