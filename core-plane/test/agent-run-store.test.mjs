import assert from "node:assert/strict";
import test from "node:test";

import { validateAgentRunUpdate } from "../src/agent-run-store.mjs";

test("validates pinned AgentRun starts and bounded terminal telemetry", () => {
  const started = validateAgentRunUpdate({
    action: "start", agentRunId: "agent-run-fixture", correlationId: "correlation-fixture", taskKind: "graph-question",
    profileVersion: "qwatch.agent.graph-investigator@1", modelTier: "sol", resolvedModel: "gpt-fixture-sol",
    reasoningEffort: "medium", scope: { kind: "run", id: "run-fixture" }, input: { question: "why" },
    startedAt: "2026-08-12T12:00:00.000Z",
  });
  assert.equal(started.rootAgentRunId, "agent-run-fixture");
  assert.deepEqual(started.scope, { kind: "run", id: "run-fixture" });

  const finished = validateAgentRunUpdate({
    action: "finish", agentRunId: "agent-run-fixture", status: "completed", resolvedModel: "gpt-fixture-sol", threadId: "thread-fixture",
    turnIds: ["turn-fixture"], output: { reply: "answer" }, toolLineage: [{ type: "mcpToolCall", tool: "knowledge_graph_query" }],
    tokenUsage: { inputTokens: 12, outputTokens: 4 }, durationMs: 20, completedAt: "2026-08-12T12:00:00.020Z",
  });
  assert.equal(finished.status, "completed");
  assert.equal(finished.durationMs, 20);
  assert.equal(validateAgentRunUpdate({ action: "checkpoint", agentRunId: "agent-run-fixture", resolvedModel: "gpt-fixture-sol", threadId: "thread-fixture", turnIds: ["turn-fixture"], tokenUsage: { inputTokens: 1 }, checkpointedAt: "2026-08-12T12:00:00.010Z" }).action, "checkpoint");
  assert.equal(validateAgentRunUpdate({ action: "signal", agentRunId: "agent-run-fixture", signalId: "signal-fixture", signalKind: "steer", content: { message: "focus" }, recordedAt: "2026-08-12T12:00:00.015Z" }).signalKind, "steer");
});

test("rejects unpinned or malformed AgentRun lifecycle updates", () => {
  const start = { action: "start", agentRunId: "agent-run", correlationId: "correlation", taskKind: "chat", profileVersion: "profile@1", modelTier: "sol", resolvedModel: "model", reasoningEffort: "medium", scope: { kind: "installation" }, input: {}, startedAt: "2026-08-12T12:00:00.000Z" };
  assert.throws(() => validateAgentRunUpdate({ ...start, modelTier: "unknown" }), /modelTier/);
  assert.throws(() => validateAgentRunUpdate({ ...start, reasoningEffort: "automatic" }), /reasoningEffort/);
  assert.throws(() => validateAgentRunUpdate({ ...start, scope: { kind: "run" } }), /scope/);
  assert.throws(() => validateAgentRunUpdate({ action: "finish", agentRunId: "agent-run", status: "running", durationMs: 1, completedAt: "2026-08-12T12:00:00.000Z" }), /terminal status/);
  const finish = { action: "finish", agentRunId: "agent-run", status: "completed", resolvedModel: "model", output: {}, durationMs: 1, completedAt: "2026-08-12T12:00:00.000Z" };
  assert.throws(() => validateAgentRunUpdate({ ...finish, tokenUsage: { inputTokens: "secret" } }), /tokenUsage/);
  assert.throws(() => validateAgentRunUpdate({ ...finish, toolLineage: [{ type: "mcpToolCall", arguments: { secret: "no" } }] }), /toolLineage/);
  assert.throws(() => validateAgentRunUpdate({ ...finish, output: undefined }), /completed output/);
});
