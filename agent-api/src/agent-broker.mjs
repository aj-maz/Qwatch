import { createHash, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";

import { DEFAULT_AGENT_PROFILE_BY_VERSION } from "../../shared/agent-profiles.mjs";
import { CodexAppServer } from "./codex-app-server.mjs";
import { getCoreRecoverableAgentRuns, postCoreAgentRunUpdate } from "./core-agent-runs.mjs";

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

export function resolveAgentModel(modelList, { tier, effort }) {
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

export function resolveLegacyAgentModel(modelList, options = {}) {
  return resolveAgentModel(modelList, { tier: options.tier ?? "sol", effort: options.effort ?? "medium" });
}

export function validateAgentTask(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Invalid AgentTask");
  const profile = DEFAULT_AGENT_PROFILE_BY_VERSION.get(input.profileVersion);
  if (!profile) throw new Error(`Unknown AgentTask profile: ${input.profileVersion}`);
  if (typeof input.parentAgentRunId !== "string" || !input.parentAgentRunId) throw new Error("AgentTask parentAgentRunId is required");
  if (typeof input.rootAgentRunId !== "string" || !input.rootAgentRunId) throw new Error("AgentTask rootAgentRunId is required");
  if (typeof input.objective !== "string" || !input.objective.trim() || input.objective.length > 20_000) throw new Error("AgentTask objective is required");
  const reasoningEffort = input.reasoningEffort ?? profile.defaultEffort;
  if (!profile.supportedEfforts.includes(reasoningEffort)) throw new Error(`${input.profileVersion} does not permit ${reasoningEffort} effort`);
  const workspaceMode = input.workspaceMode ?? "read-only";
  if (!["read-only", "isolated-read", "isolated-proposal", "isolated-write"].includes(workspaceMode)) throw new Error("Invalid AgentTask workspaceMode");
  return {
    ...input,
    objective: input.objective.trim(),
    profile,
    reasoningEffort,
    workspaceMode,
    writeScope: input.writeScope ?? null,
    childSpawningAllowed: input.childSpawningAllowed === true,
    evidenceSnapshot: input.evidenceSnapshot ?? null,
    contextReferences: input.contextReferences ?? [],
    hypotheses: input.hypotheses ?? [],
    nonGoals: input.nonGoals ?? [],
    successConditions: input.successConditions ?? [],
    resultSchema: input.resultSchema ?? null,
  };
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
  #models;
  #loadRecoverable;
  #tasks = new Map();
  #recovered = new Map();

  constructor({
    runtime = new CodexAppServer(),
    coreUrl = process.env.CORE_AGENT_RUN_URL,
    coreToken = process.env.CORE_MIRROR_TOKEN,
    publisher = (update) => postCoreAgentRunUpdate({ url: coreUrl, token: coreToken, update }),
    recoveryLoader = coreUrl && coreToken ? () => getCoreRecoverableAgentRuns({ url: coreUrl, token: coreToken }) : async () => [],
  } = {}) {
    super();
    this.#runtime = runtime;
    this.#publish = publisher;
    this.#loadRecoverable = recoveryLoader;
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
    this.#models = await this.#runtime.call("model/list", { limit: 100, includeHidden: false });
    this.#model = resolveLegacyAgentModel(this.#models);
    const recoverable = await this.#loadRecoverable();
    for (const run of recoverable) this.#recovered.set(run.agentRunId, { taskId: run.agentRunId, agentRunId: run.agentRunId, status: "waiting_recovery", recovered: true, ...run });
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

  async spawn(rawTask) {
    const task = validateAgentTask(rawTask);
    const selection = resolveAgentModel(this.#models, { tier: task.profile.modelTier, effort: task.reasoningEffort });
    const taskId = `agent-task-${randomUUID()}`;
    const agentRunId = `agent-run-${randomUUID()}`;
    const state = { taskId, agentRunId, status: "starting", task, telemetry: null, result: null };
    this.#tasks.set(taskId, state);
    const args = { ...task, profile: task.profile, parentAgentRunId: task.parentAgentRunId, rootAgentRunId: task.rootAgentRunId, correlationId: task.correlationId ?? taskId, runId: task.runId ?? null };
    state.promise = this.#run("agentTask", args, { taskKind: `delegated:${task.profile.id}`, profileVersion: `${task.profile.id}@${task.profile.version}` }, { agentRunId, selection, onTelemetry: (telemetry) => { state.telemetry = telemetry; state.status = "running"; } })
      .then((output) => (state.result = { taskId, agentRunId, status: "completed", output }))
      .catch((error) => (state.result = { taskId, agentRunId, status: /interrupted/i.test(error.message) ? "interrupted" : "failed", error: safeError(error) }));
    return { taskId, agentRunId, status: state.status, profileVersion: `${task.profile.id}@${task.profile.version}`, ...selection };
  }

  async spawnRoot(rawTask) {
    const task = validateAgentTask({ ...rawTask, parentAgentRunId: "root-bootstrap", rootAgentRunId: "root-bootstrap" });
    const selection = resolveAgentModel(this.#models, { tier: task.profile.modelTier, effort: task.reasoningEffort });
    const taskId = `agent-task-${randomUUID()}`;
    const agentRunId = `agent-run-${randomUUID()}`;
    const state = { taskId, agentRunId, status: "starting", task, telemetry: null, result: null };
    this.#tasks.set(taskId, state);
    const args = { ...task, parentAgentRunId: null, rootAgentRunId: agentRunId, correlationId: task.correlationId ?? taskId, runId: task.runId ?? null };
    state.promise = this.#run("agentTask", args, { taskKind: `root:${task.profile.id}`, profileVersion: `${task.profile.id}@${task.profile.version}` }, { agentRunId, selection, onTelemetry: (telemetry) => { state.telemetry = telemetry; state.status = "running"; } })
      .then((output) => (state.result = { taskId, agentRunId, status: "completed", output }))
      .catch((error) => (state.result = { taskId, agentRunId, status: /interrupted/i.test(error.message) ? "interrupted" : "failed", error: safeError(error) }));
    return { taskId, agentRunId, status: state.status, profileVersion: `${task.profile.id}@${task.profile.version}`, ...selection };
  }

  async spawnMany(tasks) {
    if (!Array.isArray(tasks) || tasks.length < 1 || tasks.length > 16) throw new Error("AgentTask batch must contain 1-16 tasks");
    return await Promise.all(tasks.map((task) => this.spawn(task)));
  }

  inspect(taskId) {
    const state = this.#tasks.get(taskId) ?? [...this.#recovered.values()].find((entry) => entry.taskId === taskId || entry.agentRunId === taskId);
    if (!state) throw new Error(`Unknown AgentTask: ${taskId}`);
    return { taskId: state.taskId, agentRunId: state.agentRunId, status: state.result?.status ?? state.status, profileVersion: state.task?.profile ? `${state.task.profile.id}@${state.task.profile.version}` : state.profileVersion, threadId: state.telemetry?.threadId ?? state.threadId ?? null, turnIds: state.telemetry?.turnIds ?? state.turnIds ?? [], recovered: state.recovered === true };
  }

  async await(taskId) {
    const state = this.#tasks.get(taskId);
    if (state) return await state.promise;
    const recovered = [...this.#recovered.values()].find((entry) => entry.taskId === taskId || entry.agentRunId === taskId);
    if (recovered) return { ...this.inspect(taskId), input: recovered.input };
    throw new Error(`Unknown AgentTask: ${taskId}`);
  }

  async message(taskId, message) { return await this.#signal(taskId, "message", message); }
  async steer(taskId, message) { return await this.#signal(taskId, "steer", message); }
  async interrupt(taskId) { return await this.#signal(taskId, "interrupt", null); }

  recoveredTasks() {
    return [...this.#recovered.values()].map((entry) => ({ ...entry }));
  }

  async #signal(taskId, signalKind, message) {
    const live = this.#tasks.get(taskId);
    const recovered = live ? null : [...this.#recovered.values()].find((entry) => entry.taskId === taskId || entry.agentRunId === taskId);
    const state = live ?? recovered;
    if (!state) throw new Error(`Unknown AgentTask: ${taskId}`);
    if (signalKind !== "interrupt" && (typeof message !== "string" || !message.trim() || message.length > 8_000)) throw new Error("AgentTask message is required");
    await this.#publish({ action: "signal", agentRunId: state.agentRunId, signalId: `agent-signal-${randomUUID()}`, signalKind, content: signalKind === "interrupt" ? null : { message: message.trim() }, recordedAt: new Date().toISOString() });
    const threadId = live?.telemetry?.threadId;
    const turnId = live?.telemetry?.turnIds?.at(-1);
    if (!threadId || !turnId) return { taskId, agentRunId: state.agentRunId, status: "queued_for_recovery" };
    if (signalKind === "interrupt") await this.#runtime.interruptAgentTask({ threadId, turnId });
    else await this.#runtime.steerAgentTask({ threadId, turnId, message: message.trim() });
    return { taskId, agentRunId: state.agentRunId, status: "delivered", signalKind };
  }

  async #run(method, args, contract, { agentRunId = `agent-run-${randomUUID()}`, selection = this.#model, onTelemetry } = {}) {
    if (!this.#model) throw new Error("Agent Broker is not ready");
    const startedAt = new Date().toISOString();
    const startedNs = process.hrtime.bigint();
    const correlationId = typeof args.correlationId === "string" && args.correlationId ? args.correlationId : agentRunId;
    const rootAgentRunId = typeof args.rootAgentRunId === "string" && args.rootAgentRunId ? args.rootAgentRunId : agentRunId;
    const telemetry = { agentRunId, ...selection, threadId: args.threadId ?? null, turnIds: [], toolLineage: [], tokenUsage: {} };
    onTelemetry?.(telemetry);
    await this.#publish({
      action: "start",
      agentRunId,
      parentAgentRunId: args.parentAgentRunId ?? null,
      rootAgentRunId,
      correlationId,
      taskKind: contract.taskKind,
      profileVersion: contract.profileVersion,
      ...selection,
      scope: scopeFor(args),
      input: serializableInput(args),
      startedAt,
    });
    telemetry.onCheckpoint = async () => await this.#publish({ action: "checkpoint", agentRunId, resolvedModel: telemetry.resolvedModel, threadId: telemetry.threadId, turnIds: telemetry.turnIds, toolLineage: telemetry.toolLineage, tokenUsage: telemetry.tokenUsage, checkpointedAt: new Date().toISOString() });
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
