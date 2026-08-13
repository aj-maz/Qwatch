import assert from "node:assert/strict";
import test from "node:test";

import {
  agentToolLineage,
  codexProgressEvent,
  codexLaunchArgs,
  DAO_INTERNET_RESEARCH_POLICY,
  dynamicToolSpecs,
  dynamicToolSignature,
  agentTaskWorkspace,
  recoverableThreadErrorKind,
  runWithThreadRecovery,
  safeToolFailureContext,
} from "../src/codex-app-server.mjs";

test("grants isolated write authority only below the repair root and within explicit paths", () => {
  assert.deepEqual(agentTaskWorkspace({ workspaceMode: "isolated-read", workspacePath: "/qwatch-repairs/repair-1" }), { cwd: "/qwatch-repairs/repair-1", sandbox: "read-only", writeScope: [] });
  assert.deepEqual(agentTaskWorkspace({ workspaceMode: "isolated-proposal", workspacePath: "/qwatch-repairs/repair-1", writeScope: ["repo-runner/src"] }), { cwd: "/qwatch-repairs/repair-1", sandbox: "read-only", writeScope: ["repo-runner/src"] });
  assert.deepEqual(agentTaskWorkspace({ workspaceMode: "isolated-write", workspacePath: "/qwatch-repairs/repair-1", writeScope: ["repo-runner/src", "repo-runner/test"] }), { cwd: "/qwatch-repairs/repair-1", sandbox: "workspace-write", writeScope: ["repo-runner/src", "repo-runner/test"] });
  assert.throws(() => agentTaskWorkspace({ workspaceMode: "isolated-write", workspacePath: "/workspace", writeScope: ["repo-runner/src"] }), /outside the repair root/);
  assert.throws(() => agentTaskWorkspace({ workspaceMode: "isolated-write", workspacePath: "/qwatch-repairs/repair-1", writeScope: ["../escape"] }), /bounded relative write scope/);
});

test("captures bounded tool lineage without arguments, results, or command output", () => {
  assert.deepEqual(agentToolLineage([
    { id: "tool-1", type: "mcpToolCall", server: "qwatch_dao", tool: "knowledge_graph_query", status: "completed", arguments: { secret: "no" }, result: "no" },
    { id: "cmd-1", type: "commandExecution", status: "completed", command: "secret", aggregatedOutput: "no", durationMs: 12.8 },
    { id: "reply-1", type: "agentMessage", text: "ignored" },
  ]), [
    { itemId: "tool-1", type: "mcpToolCall", server: "qwatch_dao", tool: "knowledge_graph_query", status: "completed", durationMs: undefined },
    { itemId: "cmd-1", type: "commandExecution", server: undefined, tool: undefined, status: "completed", durationMs: 12 },
  ]);
});

test("turn notifications expose readable summaries and bounded tool activity", () => {
  assert.deepEqual(
    codexProgressEvent({
      method: "item/reasoning/summaryTextDelta",
      params: { itemId: "reason-1", summaryIndex: 0, delta: "Checking the verified contracts" },
    }),
    {
      id: "reasoning:reason-1:0",
      kind: "reasoning",
      label: "Reasoning summary",
      delta: "Checking the verified contracts",
      status: "running",
    },
  );
  assert.deepEqual(
    codexProgressEvent({
      method: "item/started",
      params: { item: { id: "tool-1", type: "mcpToolCall", server: "qwatch_dao", tool: "knowledge_graph_query" } },
    }),
    {
      id: "item:tool-1",
      kind: "tool",
      label: "Using an investigation tool",
      detail: "qwatch_dao · Knowledge Graph Query",
      toolName: "knowledge_graph_query",
      status: "running",
    },
  );
});

test("failed tool progress exposes bounded safe context without raw credentials", () => {
  const failure = safeToolFailureContext("capability_create", new Error("tool.inputSchema.pattern is not allowed; Bearer super-secret-token; api_key=abcdefghijklmnopqrstuv; https://example.com/path?token=secret"));
  assert.deepEqual(failure, {
    stage: "Contract validation",
    summary: "tool.inputSchema.pattern is not allowed; Bearer [redacted]; api_key=[redacted]; https://example.com/path",
  });
  assert.deepEqual(codexProgressEvent({
    method: "item/completed",
    params: { item: { id: "tool-failed", type: "dynamicToolCall", tool: "capability_create", status: "failed" } },
  }, { failure }), {
    id: "item:tool-failed",
    kind: "tool",
    label: "Tool failed",
    detail: "Capability Create",
    toolName: "capability_create",
    failure,
    status: "failed",
  });
  assert.deepEqual(safeToolFailureContext("repository_search", new Error("Command failed: rg --json -- Governor( .; regex parse error: unclosed group")), {
    stage: "Search query",
    summary: "The search pattern is not a valid regular expression.",
  });
  assert.deepEqual(safeToolFailureContext("capability_create", new Error("Build test command failed: docker run --env SECRET=do-not-show image")), {
    stage: "Build and offline tests",
    summary: "The bounded tool process failed before returning a usable result.",
  });
});

test("raw reasoning and command output are never forwarded as progress", () => {
  assert.equal(codexProgressEvent({ method: "item/reasoning/textDelta", params: { delta: "private" } }), null);
  assert.equal(codexProgressEvent({ method: "item/commandExecution/outputDelta", params: { delta: "secret output" } }), null);
});

test("enables native live web search for the investigator by default", () => {
  const args = codexLaunchArgs();
  assert.equal(args.includes("--search"), true);
  assert.equal(args.includes('tools.web_search={ context_size="high" }'), true);
  assert.equal(args.includes("code_mode_host"), false);
  assert.equal(args.some((value) => value.includes("mcp_servers.qwatch_dao")), false);
  assert.equal(args.at(-2), "app-server");
  assert.equal(args.at(-1), "--stdio");
});

test("compiles exact World catalog definitions into App Server dynamic tools", () => {
  assert.deepEqual(dynamicToolSpecs([{ name: "repository_search", description: "Search pinned sources", inputSchema: { type: "object", required: ["runId"] }, annotations: { readOnlyHint: true } }]), [{ type: "function", name: "repository_search", description: "Search pinned sources", inputSchema: { type: "object", required: ["runId"] } }]);
  assert.throws(() => dynamicToolSpecs([{ name: "broken" }]), /definition is invalid/);
  assert.equal(dynamicToolSignature([{ name: "a", description: "first", inputSchema: { type: "object" } }]), dynamicToolSignature([{ name: "a", description: "first", inputSchema: { type: "object" } }]));
  assert.notEqual(dynamicToolSignature([{ name: "a", description: "first", inputSchema: { type: "object" } }]), dynamicToolSignature([{ name: "b", description: "second", inputSchema: { type: "object" } }]));
});

test("can disable web search without weakening the read-only sandbox", () => {
  const args = codexLaunchArgs({ webSearchEnabled: false });
  assert.equal(args.includes("--search"), false);
  assert.equal(args.includes('web_search="disabled"'), true);
});

test("research policy requires provenance and protects sensitive data", () => {
  assert.match(DAO_INTERNET_RESEARCH_POLICY, /primary and official sources/);
  assert.match(DAO_INTERNET_RESEARCH_POLICY, /Never put secrets/);
  assert.match(DAO_INTERNET_RESEARCH_POLICY, /Cite direct source URLs/);
  assert.match(DAO_INTERNET_RESEARCH_POLICY, /never replaces deterministic repository pinning/);
});

test("classifies Codex context exhaustion as recoverable", () => {
  assert.equal(
    recoverableThreadErrorKind(new Error("Codex ran out of room in the model's context window. Start a new thread.")),
    "context_exhausted",
  );
  assert.equal(recoverableThreadErrorKind(new Error("thread not found")), "thread_not_found");
  assert.equal(recoverableThreadErrorKind(new Error("RPC request failed")), null);
});

test("retries a persisted task exactly once with a fresh task", async () => {
  const starts = [];
  const turns = [];
  const result = await runWithThreadRecovery({
    threadId: "old-thread",
    startThread: async () => {
      starts.push("start");
      return "fresh-thread";
    },
    runTurn: async (threadId, state) => {
      turns.push({ threadId, ...state });
      if (threadId === "old-thread") throw new Error("Codex ran out of room in the model's context window");
      return "recovered answer";
    },
  });
  assert.deepEqual(starts, ["start"]);
  assert.equal(result.threadId, "fresh-thread");
  assert.equal(result.reply, "recovered answer");
  assert.equal(result.contextRecovered, true);
  assert.equal(result.recoveryReason, "context_exhausted");
  assert.deepEqual(turns.map(({ threadId, fresh }) => ({ threadId, fresh })), [
    { threadId: "old-thread", fresh: false },
    { threadId: "fresh-thread", fresh: true },
  ]);
});

test("does not retry unrelated failures", async () => {
  await assert.rejects(
    runWithThreadRecovery({
      threadId: "old-thread",
      startThread: async () => "unused",
      runTurn: async () => { throw new Error("RPC request failed"); },
    }),
    /RPC request failed/,
  );
});
