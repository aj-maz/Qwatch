import { createServer } from "node:http";

import { ConvexHttpClient } from "convex/browser";
import { api } from "../convex/_generated/api.js";

import { AgentBroker } from "./agent-broker.mjs";
import { recoverableThreadErrorKind } from "./codex-app-server.mjs";
import {
  buildConversationContinuity,
  contextTurnLimit,
  shouldCompactConversation,
} from "./conversation-memory.mjs";
import { dashboardConversationDisposition } from "./conversation-scope.mjs";
import {
  feedbackCapability,
  publicCatalog,
  validateDashboardSpec,
  validateSchemaValue,
} from "./dashboard-dsl.mjs";
import { discoverGithubOrganization } from "./github-organization.mjs";
import { SystemRepairController } from "./system-repair.mjs";
import { getCoreAgentRunActivity } from "./core-agent-runs.mjs";
import { postCoreShadowDocuments } from "./core-shadow.mjs";
import {
  agentRpcMessage,
  endpointFingerprint,
  extractRpcEndpoints,
  newRpcSecretRef,
  redactExactSecrets,
  redactRpcEndpoints,
} from "./rpc-redaction.mjs";

const port = Number(process.env.PORT ?? 4500);
const convexUrl = process.env.CONVEX_URL;
const daoServiceToken = process.env.DAO_SERVICE_TOKEN;
const internalAgentToken = process.env.INTERNAL_AGENT_TOKEN;
const toolGatewayUrl = process.env.QWATCH_TOOL_GATEWAY_URL;
const toolGatewayToken = process.env.QWATCH_TOOL_GATEWAY_TOKEN;
const coreShadowUrl = process.env.CORE_SHADOW_URL;
const coreShadowToken = process.env.CORE_MIRROR_TOKEN;
const systemRepairEnabled = process.env.QWATCH_SYSTEM_REPAIR_ENABLED !== "false";

if (!convexUrl || !daoServiceToken || !internalAgentToken || !toolGatewayUrl || !toolGatewayToken) {
  throw new Error("CONVEX_URL, DAO_SERVICE_TOKEN, INTERNAL_AGENT_TOKEN, QWATCH_TOOL_GATEWAY_URL, and QWATCH_TOOL_GATEWAY_TOKEN are required");
}
if (systemRepairEnabled && (!process.env.QWATCH_CORE_URL || !coreShadowToken)) throw new Error("QWATCH_CORE_URL and CORE_MIRROR_TOKEN are required when system repair is enabled");

const convex = new ConvexHttpClient(convexUrl);
const codex = new AgentBroker();
const systemRepairs = new SystemRepairController({ broker: codex, convex, api, daoServiceToken, coreUrl: process.env.QWATCH_CORE_URL, coreToken: coreShadowToken });
let activeLoginId = null;

function requestCorrelation(request) {
  return typeof request.headers["x-qwatch-correlation-id"] === "string" ? request.headers["x-qwatch-correlation-id"] : `legacy-${Date.now()}`;
}

async function mirrorEntries(request, label, entries) {
  const correlationId = requestCorrelation(request);
  await postCoreShadowDocuments({ url: coreShadowUrl, token: coreShadowToken, correlationId, mutationKey: `${correlationId}:${label}` }, entries)
    .catch((error) => console.error("Core shadow publication failed", error));
}

async function mirrorBestEffort(label, operation) {
  try {
    await operation();
  } catch (error) {
    console.error(`Core shadow snapshot failed for ${label}`, error);
  }
}

async function mirrorConversation(request, conversationId, label) {
  await mirrorBestEffort(label, async () => {
    const [conversation, messages] = await Promise.all([
      convex.query(api.conversations.get, { conversationId }),
      convex.query(api.messages.list, { conversationId }),
    ]);
    await mirrorEntries(request, label, [["conversations", conversation], ["messages", messages]]);
  });
}

async function mirrorRun(request, runId, label) {
  if (!runId) return;
  await mirrorBestEffort(label, async () => {
    const details = await convex.query(api.daoRuns.get, { runId });
    if (!details) return;
    await mirrorEntries(request, label, [["daos", details.dao], ["daoRuns", details.run], ["runEvidenceSources", details.sources], ["runPhases", details.phases], ["runEvents", details.events], ["artifacts", details.artifacts], ["manifests", details.manifest]]);
  });
}

async function mirrorDao(request, daoId, label) {
  if (!daoId) return;
  await mirrorBestEffort(label, async () => {
    const details = await convex.query(api.daoRuns.getDao, { daoId });
    if (!details) return;
    await mirrorEntries(request, label, [["daos", details.dao], ["evidenceSources", details.sources], ["daoRuns", details.runs], ["graphSnapshots", details.activeGraphSnapshot]]);
  });
}

async function mirrorDashboard(request, runId, label) {
  await mirrorBestEffort(label, async () => {
    const details = await convex.query(api.dashboards.shadowForRun, { token: daoServiceToken, runId });
    if (!details) return;
    await mirrorEntries(request, label, [["dashboards", details.dashboards], ["adminFeedbackEvents", details.feedback], ["adminInputRequests", details.inputRequests], ["learningProposals", details.proposals], ["daoLearnings", details.activeLearnings]]);
  });
}

codex.on("notification", (message) => {
  if (message.method === "account/login/completed") {
    activeLoginId = null;
  }
});

codex.on("exit", (error) => {
  console.error(error.message);
  process.exit(1);
});

function sendJson(response, status, value) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(value));
}

function startJsonStream(response) {
  response.writeHead(200, {
    "Content-Type": "application/x-ndjson; charset=utf-8",
    "Cache-Control": "no-store, no-transform",
    "X-Accel-Buffering": "no",
  });
  response.flushHeaders();
}

function writeJsonLine(response, value) {
  if (!response.writableEnded && !response.destroyed) {
    response.write(`${JSON.stringify(value)}\n`);
  }
}

async function readJson(request, maxBytes = 32_768) {
  const chunks = [];
  let size = 0;

  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) throw new HttpError(413, "Request body is too large");
    chunks.push(chunk);
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw new HttpError(400, "Request body must be valid JSON");
  }
}

function canonicalGithubUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new HttpError(400, "Enter a valid GitHub repository URL");
  }
  if (url.protocol !== "https:" || url.hostname.toLowerCase() !== "github.com") {
    throw new HttpError(400, "Only public https://github.com repositories are supported");
  }
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts.length !== 2 || !/^[A-Za-z0-9_.-]+$/.test(parts[0]) || !/^[A-Za-z0-9_.-]+(?:\.git)?$/.test(parts[1])) {
    throw new HttpError(400, "Use a repository URL such as https://github.com/owner/repository");
  }
  const repository = parts[1].replace(/\.git$/i, "");
  return `https://github.com/${parts[0]}/${repository}`;
}

function repositoryRole(value) {
  const allowed = new Set(["contract_source", "deployment_registry", "subgraph", "sdk", "documentation", "governance", "application", "unknown"]);
  return typeof value === "string" && allowed.has(value) ? value : "unknown";
}

function requireInternalAgent(request) {
  if (request.headers["x-qwatch-internal-token"] !== internalAgentToken) {
    throw new HttpError(401, "Unauthorized internal agent request");
  }
}

function parseJsonReply(reply) {
  const trimmed = reply.trim();
  const unfenced = trimmed.startsWith("```")
    ? trimmed.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "")
    : trimmed;
  try {
    const value = JSON.parse(unfenced);
    if (!value || Array.isArray(value) || typeof value !== "object") {
      throw new Error("not an object");
    }
    return value;
  } catch {
    throw new HttpError(502, "Codex returned invalid structured analysis");
  }
}

function readableChatReply(reply) {
  const trimmed = reply.trim();
  const unfenced = trimmed.startsWith("```")
    ? trimmed.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "")
    : trimmed;
  try {
    const value = JSON.parse(unfenced);
    return typeof value?.answerMarkdown === "string" && value.answerMarkdown.trim()
      ? value.answerMarkdown.trim()
      : reply;
  } catch {
    return reply;
  }
}

async function requireAccount() {
  const status = await codex.getAccount();
  if (!status.account || status.account.type !== "chatgpt") {
    throw new HttpError(401, "Authenticate with ChatGPT first");
  }
  return status.account;
}

function dashboardChangeId(change, index) {
  return [change.kind, change.id, change.roleId, change.address, index]
    .filter((entry) => entry !== undefined && entry !== null)
    .join(":");
}

function dashboardEvidence(runDetails) {
  const manifestDocument = runDetails.manifest;
  const manifest = manifestDocument?.manifest;
  if (!manifest) return null;
  const changes = (manifest.previous_manifest_diff?.changes ?? []).slice(0, 100).map((change, index) => ({
    id: `change:${dashboardChangeId(change, index)}`,
    targetKind: "material_change",
    ...change,
  }));
  const attentionTargets = [
    ...changes.map((change) => ({ id: change.id, targetKind: "attention_item", kind: change.kind })),
    ...(manifest.governance_surface?.orphaned_powers ?? []).slice(0, 100).map((power, index) => ({
      id: `authority:${power.role}:${power.holder}:${index}`,
      targetKind: "attention_item",
      kind: "external_authority",
      role: power.role,
      holder: power.holder,
    })),
    ...(manifest.contracts ?? []).filter((contract) => contract.verification?.match !== "full_match").slice(0, 100).map((contract) => ({
      id: `verification:${contract.id}`,
      targetKind: "attention_item",
      kind: "verification_gap",
      contractId: contract.id,
    })),
    ...((manifest.contracts?.length ?? 0) > 0 && (manifest.monitoring_plan?.watch_events?.length ?? 0) === 0
      ? [{ id: "monitoring:no-watch-targets", targetKind: "attention_item", kind: "monitoring_gap" }]
      : []),
    ...(manifest.run?.warnings ?? []).slice(0, 50).map((_warning, index) => ({
      id: `warning:${index}`,
      targetKind: "attention_item",
      kind: "data_quality",
    })),
  ];
  const authorityTargets = (manifest.roles ?? []).flatMap((role) =>
    (role.holders ?? []).map((holder) => ({
      id: holder.address,
      targetKind: "authority_holder",
      roleId: role.id,
      identity: holder.identity ?? "unknown",
    })),
  ).slice(0, 200);
  return {
    manifestHash: manifestDocument.contentHash,
    run: manifest.run,
    summary: {
      contractCount: manifest.contracts?.length ?? 0,
      fullSourceMatches: (manifest.contracts ?? []).filter((contract) => contract.verification?.match === "full_match").length,
      privilegedFunctionCount: manifest.privileged_functions?.length ?? 0,
      roleCount: manifest.roles?.length ?? 0,
      orphanedPowerCount: manifest.governance_surface?.orphaned_powers?.length ?? 0,
      watchTargetCount: manifest.monitoring_plan?.watch_events?.length ?? 0,
      warnings: manifest.run?.warnings ?? [],
      graph: manifest.knowledge_graph,
    },
    changes,
    orphanedPowers: manifest.governance_surface?.orphaned_powers ?? [],
    roles: (manifest.roles ?? []).slice(0, 100).map((role) => ({
      id: role.id,
      holders: role.holders,
      semantic: role.semantic,
    })),
    verificationGaps: (manifest.contracts ?? []).filter((contract) => contract.verification?.match !== "full_match").slice(0, 100).map((contract) => ({
      id: contract.id,
      name: contract.contractName,
      address: contract.address,
      status: contract.status,
      verification: contract.verification,
    })),
    datasetTargets: {
      "attention.list": attentionTargets,
      "changes.material": changes,
      "authority.exposure": authorityTargets,
      "verification.coverage": [],
      "admin_input.open_requests": [],
    },
  };
}

function normalizeDashboardIntent(value) {
  const candidate = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const text = (entry, fallback, maxLength) => typeof entry === "string" && entry.trim() ? entry.trim().slice(0, maxLength) : fallback;
  return {
    audience: text(candidate.audience, "DAO administrators", 100),
    objective: text(candidate.objective, "Triage the most important security and governance concerns", 200),
    horizon: text(candidate.horizon, "current baseline", 100),
  };
}

function actorIdFor(account) {
  return account.email ?? "chatgpt-admin";
}

async function stageRpcEndpoints({ message, conversation, account }) {
  const matches = extractRpcEndpoints(message);
  if (!matches.length) return { displayMessage: message, agentMessage: message, secrets: [] };
  const staged = [];
  for (const match of matches) {
    const requestedRef = newRpcSecretRef();
    const result = await convex.mutation(api.rpcProviders.stage, {
      token: daoServiceToken,
      secretRef: requestedRef,
      endpoint: match.endpoint,
      endpointFingerprint: endpointFingerprint(match.endpoint),
      actorId: actorIdFor(account),
      conversationId: conversation._id,
      daoId: conversation.daoId ?? undefined,
      expiresAt: Date.now() + 24 * 60 * 60_000,
      now: Date.now(),
    });
    staged.push({ endpoint: match.endpoint, secretRef: result.secretRef });
  }
  const displayMessage = redactRpcEndpoints(message, matches);
  return {
    displayMessage,
    agentMessage: agentRpcMessage(displayMessage, staged),
    secrets: staged.map((item) => item.endpoint),
  };
}

async function conversationForRequest(conversationId, runId, daoId = null, graphSnapshotId = null) {
  if (conversationId) {
    const conversation = await convex.query(api.conversations.get, { conversationId });
    if (!conversation) throw new HttpError(404, "Conversation was not found");
    if (daoId && (conversation.daoId ?? null) !== daoId) {
      throw new HttpError(400, "Conversation does not belong to the selected DAO");
    }
    if (!daoId && (conversation.runId ?? null) !== (runId ?? null)) {
      throw new HttpError(400, "Conversation does not belong to the selected DAO run");
    }
    return conversation;
  }
  const created = await convex.mutation(api.conversations.create, {
    token: daoServiceToken,
    daoId: daoId ?? undefined,
    runId: daoId ? undefined : runId ?? undefined,
    graphSnapshotId: graphSnapshotId ?? undefined,
    now: Date.now(),
  });
  return await convex.query(api.conversations.get, { conversationId: created.conversationId });
}

async function conversationForDashboard(conversationId, runId, daoId) {
  if (conversationId) {
    const conversation = await convex.query(api.conversations.get, { conversationId });
    const disposition = dashboardConversationDisposition(conversation, { runId, daoId });
    if (disposition === "missing") throw new HttpError(404, "Conversation was not found");
    if (disposition === "wrong_dao") throw new HttpError(400, "Conversation does not belong to the selected DAO");
    if (disposition === "reuse") return conversation;
  }

  // Dashboards are immutable evidence views for one baseline. A DAO-wide chat or
  // a task from another baseline must not be attached to the generated artifact.
  return await conversationForRequest(null, runId);
}

async function conversationContinuity(conversation) {
  const messages = await convex.query(api.messages.list, {
    daoId: conversation.daoId ?? undefined,
    runId: conversation.runId ?? undefined,
    conversationId: conversation._id,
  });
  return buildConversationContinuity({ summary: conversation.memorySummary, messages });
}

async function compactConversationIfNeeded(conversation, correlationId) {
  if (!shouldCompactConversation(conversation, contextTurnLimit())) return conversation;
  try {
    const continuity = await conversationContinuity(conversation);
    const summary = await codex.summarizeConversation({
      previousSummary: conversation.memorySummary,
      messages: continuity?.recentConversation ?? [],
      runId: conversation.runId ?? null,
      correlationId,
    });
    const now = Date.now();
    await convex.mutation(api.conversations.storeCompaction, {
      token: daoServiceToken,
      conversationId: conversation._id,
      summary,
      now,
    });
    return {
      ...conversation,
      codexThreadId: undefined,
      memorySummary: summary,
      memoryUpdatedAt: now,
      turnsSinceCompaction: 0,
      contextGeneration: (conversation.contextGeneration ?? 0) + 1,
      updatedAt: now,
    };
  } catch (error) {
    console.error("Qwatch conversation compaction failed; retaining the current task", error);
    return conversation;
  }
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host ?? "localhost"}`);

  try {
    if (request.method === "GET" && url.pathname === "/health") {
      sendJson(response, 200, { ok: true, webSearch: codex.webSearchEnabled ? "live" : "disabled" });
      return;
    }

    if (request.method === "GET" && url.pathname === "/auth/status") {
      const status = await codex.getAccount();
      const account = status.account?.type === "chatgpt" ? status.account : null;
      sendJson(response, 200, {
        authenticated: Boolean(account),
        account,
        loginPending: Boolean(activeLoginId),
      });
      return;
    }

    if (request.method === "POST" && url.pathname === "/auth/start") {
      const status = await codex.getAccount();
      if (status.account?.type === "chatgpt") {
        sendJson(response, 200, { authenticated: true, account: status.account });
        return;
      }

      if (activeLoginId) {
        await codex.cancelLogin(activeLoginId).catch(() => undefined);
      }

      const login = await codex.startDeviceLogin();
      activeLoginId = login.loginId;
      sendJson(response, 200, {
        authenticated: false,
        loginId: login.loginId,
        verificationUrl: login.verificationUrl,
        userCode: login.userCode,
      });
      return;
    }

    if (request.method === "POST" && url.pathname === "/auth/logout") {
      await codex.logout();
      activeLoginId = null;
      sendJson(response, 200, { authenticated: false });
      return;
    }

    if (request.method === "POST" && url.pathname === "/conversations") {
      await requireAccount();
      const body = await readJson(request);
      const daoId = typeof body.daoId === "string" ? body.daoId : null;
      const runId = typeof body.runId === "string" ? body.runId : null;
      if (daoId) {
        const daoDetails = await convex.query(api.daoRuns.getDao, { daoId });
        if (!daoDetails) throw new HttpError(404, "Selected DAO was not found");
      }
      if (runId) {
        const runDetails = await convex.query(api.daoRuns.get, { runId });
        if (!runDetails) throw new HttpError(404, "Selected DAO analysis run was not found");
        if (daoId && runDetails.run.daoId !== daoId) throw new HttpError(400, "Selected run does not belong to the DAO");
      }
      const result = await convex.mutation(api.conversations.create, {
        token: daoServiceToken,
        daoId: daoId ?? undefined,
        runId: runId ?? undefined,
        now: Date.now(),
      });
      await mirrorConversation(request, result.conversationId, "conversation-created");
      sendJson(response, 201, result);
      return;
    }

    if (request.method === "GET" && url.pathname === "/dashboards/catalog") {
      await requireAccount();
      sendJson(response, 200, publicCatalog());
      return;
    }

    const agentActivityMatch = url.pathname.match(/^\/bootstrap\/runs\/([^/]+)\/agent-activity$/);
    if (request.method === "GET" && agentActivityMatch) {
      await requireAccount();
      const runId = agentActivityMatch[1];
      const runDetails = await convex.query(api.daoRuns.get, { runId });
      if (!runDetails) throw new HttpError(404, "Selected DAO analysis run was not found");
      const agents = await getCoreAgentRunActivity({
        url: process.env.CORE_AGENT_RUN_URL,
        token: coreShadowToken,
        runId,
      });
      sendJson(response, 200, {
        generatedAt: new Date().toISOString(),
        run: {
          status: runDetails.run.status,
          currentPhase: runDetails.run.currentPhase ?? null,
          progress: runDetails.run.progress,
          attempt: runDetails.run.attempt,
          updatedAt: runDetails.run.updatedAt,
        },
        phases: runDetails.phases.map((phase) => ({
          name: phase.name,
          status: phase.status,
          attempt: phase.attempt,
          startedAt: phase.startedAt ?? null,
          completedAt: phase.completedAt ?? null,
          updatedAt: phase.updatedAt,
        })),
        events: runDetails.events.slice(-30).map((event) => ({
          sequence: event.sequence,
          kind: event.kind,
          phase: event.phase ?? null,
          message: event.message,
          createdAt: event.createdAt,
        })),
        agents,
      });
      return;
    }

    if (request.method === "POST" && url.pathname === "/dashboards/generate") {
      const account = await requireAccount();
      const body = await readJson(request, 131_072);
      const runId = typeof body.runId === "string" ? body.runId : "";
      const conversationId = typeof body.conversationId === "string" ? body.conversationId : null;
      if (!runId) throw new HttpError(400, "Select a completed DAO run first");
      const runDetails = await convex.query(api.daoRuns.get, { runId });
      if (!runDetails) throw new HttpError(404, "Selected DAO analysis run was not found");
      const evidence = dashboardEvidence(runDetails);
      if (!evidence) throw new HttpError(409, "Complete the DAO baseline before generating a dashboard");
      const [conversation, activeLearnings] = await Promise.all([
        conversationForDashboard(conversationId, runId, runDetails.run.daoId),
        convex.query(api.dashboards.listActiveLearnings, { runId }),
      ]);
      const intent = normalizeDashboardIntent(body.intent);
      const result = await codex.dashboardSpec({
        runId,
        intent,
        catalog: publicCatalog(),
        evidence,
        activeLearnings: activeLearnings.slice(0, 100).map((entry) => ({ kind: entry.kind, value: entry.value })),
        threadId: conversation.codexThreadId ?? null,
        correlationId: requestCorrelation(request),
      });
      const rawSpec = parseJsonReply(result.reply);
      const spec = validateDashboardSpec(rawSpec);
      if (spec.inputRequests.length > 0 && !spec.blocks.some((block) => block.component === "input.request.queue") && spec.blocks.length < 12) {
        spec.blocks.push({
          id: "admin-input-needed",
          title: "Admin input needed",
          description: "Questions whose answers would materially improve Qwatch's understanding.",
          component: "input.request.queue",
          componentVersion: 1,
          data: { dataset: "admin_input.open_requests", params: { limit: 8 } },
          layout: { columns: 12, order: spec.blocks.length, zone: "full", emphasis: "high" },
          interactions: [],
        });
      }
      const enrichedRequests = spec.inputRequests.map((inputRequest) => {
        const capability = feedbackCapability(inputRequest.capability);
        return {
          ...inputRequest,
          answerSchema: capability.inputSchema,
          expiresAt: inputRequest.expiresAt ? Date.parse(inputRequest.expiresAt) : undefined,
        };
      });
      const created = await convex.mutation(api.dashboards.create, {
        token: daoServiceToken,
        runId,
        conversationId: conversation._id,
        spec,
        inputRequests: enrichedRequests,
        manifestHash: evidence.manifestHash,
        actorId: actorIdFor(account),
        now: Date.now(),
      });
      await convex.mutation(api.conversations.setThread, {
        token: daoServiceToken,
        conversationId: conversation._id,
        threadId: result.threadId,
        title: conversation.title === "New thread" ? `Dashboard: ${spec.title}`.slice(0, 80) : undefined,
        now: Date.now(),
      });
      await mirrorDashboard(request, runId, "dashboard-created");
      await mirrorConversation(request, conversation._id, "dashboard-conversation-updated");
      sendJson(response, 201, { ...created, spec, conversationId: conversation._id, threadId: result.threadId });
      return;
    }

    if (request.method === "POST" && url.pathname === "/feedback/interpret") {
      await requireAccount();
      const body = await readJson(request, 32_768);
      const runId = typeof body.runId === "string" ? body.runId : "";
      const conversationId = typeof body.conversationId === "string" ? body.conversationId : null;
      const message = typeof body.message === "string" ? body.message.trim() : "";
      const capabilityRef = typeof body.capabilityId === "string" ? body.capabilityId : "";
      const target = body.target && typeof body.target === "object" && !Array.isArray(body.target)
        ? { kind: String(body.target.kind ?? ""), id: String(body.target.id ?? "") }
        : null;
      if (!runId || !message || !capabilityRef || !target?.kind || !target.id) throw new HttpError(400, "Incomplete feedback interpretation request");
      if (message.length > 4_000) throw new HttpError(400, "Feedback message is too long");
      const capability = feedbackCapability(capabilityRef);
      if (!capability.targetKinds.includes(target.kind)) throw new HttpError(400, `${capabilityRef} cannot target ${target.kind}`);
      const runDetails = await convex.query(api.daoRuns.get, { runId });
      if (!runDetails) throw new HttpError(404, "Selected DAO analysis run was not found");
      const conversation = await conversationForRequest(conversationId, runId, runDetails.run.daoId);
      const result = await codex.feedbackDraft({
        runId,
        capability,
        target,
        message,
        threadId: conversation.codexThreadId ?? null,
        correlationId: requestCorrelation(request),
      });
      const draft = validateSchemaValue(parseJsonReply(result.reply), capability.inputSchema, "feedback", { allowMissing: true });
      await convex.mutation(api.conversations.setThread, {
        token: daoServiceToken,
        conversationId: conversation._id,
        threadId: result.threadId,
        now: Date.now(),
      });
      sendJson(response, 200, { draft, conversationId: conversation._id, threadId: result.threadId });
      return;
    }

    if (request.method === "POST" && url.pathname === "/feedback") {
      const account = await requireAccount();
      const body = await readJson(request, 65_536);
      const runId = typeof body.runId === "string" ? body.runId : "";
      const capabilityRef = typeof body.capabilityId === "string" ? body.capabilityId : "";
      const targetKind = typeof body.targetKind === "string" ? body.targetKind : "";
      const targetId = typeof body.targetId === "string" ? body.targetId.trim().slice(0, 300) : "";
      if (!runId || !capabilityRef || !targetKind || !targetId) throw new HttpError(400, "Incomplete feedback event");
      const capability = feedbackCapability(capabilityRef);
      if (!capability.targetKinds.includes(targetKind)) throw new HttpError(400, `${capabilityRef} cannot target ${targetKind}`);
      const value = validateSchemaValue(body.value ?? {}, capability.inputSchema, "feedback");
      const runDetails = await convex.query(api.daoRuns.get, { runId });
      if (!runDetails) throw new HttpError(404, "Selected DAO analysis run was not found");
      const evidenceRefs = [value.evidenceRef].filter((entry) => typeof entry === "string").slice(0, 20);
      const result = await convex.mutation(api.dashboards.recordFeedback, {
        token: daoServiceToken,
        runId,
        dashboardId: typeof body.dashboardId === "string" ? body.dashboardId : undefined,
        requestId: typeof body.requestId === "string" ? body.requestId : undefined,
        actorId: actorIdFor(account),
        source: body.source === "conversation" ? "conversation" : "inline",
        targetKind,
        targetId,
        capabilityId: capabilityRef,
        value,
        reason: typeof value.reason === "string" ? value.reason : typeof value.resolution === "string" ? value.resolution : undefined,
        evidenceRefs,
        manifestHash: runDetails.manifest?.contentHash,
        now: Date.now(),
      });
      await mirrorDashboard(request, runId, "feedback-recorded");
      sendJson(response, 201, result);
      return;
    }

    const proposalReviewMatch = url.pathname.match(/^\/learning-proposals\/([^/]+)\/review$/);
    if (request.method === "POST" && proposalReviewMatch) {
      const account = await requireAccount();
      const body = await readJson(request);
      if (!["approved", "rejected"].includes(body.status)) throw new HttpError(400, "Review status must be approved or rejected");
      const shadowRunId = await convex.query(api.dashboards.shadowRunForProposal, { token: daoServiceToken, proposalId: proposalReviewMatch[1] });
      const result = await convex.mutation(api.dashboards.reviewProposal, {
        token: daoServiceToken,
        proposalId: proposalReviewMatch[1],
        status: body.status,
        actorId: actorIdFor(account),
        now: Date.now(),
      });
      if (shadowRunId) await mirrorDashboard(request, shadowRunId, "learning-reviewed");
      sendJson(response, 200, result);
      return;
    }

    const inputDismissMatch = url.pathname.match(/^\/admin-input-requests\/([^/]+)\/dismiss$/);
    if (request.method === "POST" && inputDismissMatch) {
      const account = await requireAccount();
      const shadowRunId = await convex.query(api.dashboards.shadowRunForInputRequest, { token: daoServiceToken, requestId: inputDismissMatch[1] });
      const result = await convex.mutation(api.dashboards.dismissInputRequest, {
        token: daoServiceToken,
        requestId: inputDismissMatch[1],
        actorId: actorIdFor(account),
        now: Date.now(),
      });
      if (shadowRunId) await mirrorDashboard(request, shadowRunId, "input-request-dismissed");
      sendJson(response, 200, result);
      return;
    }

    if (request.method === "POST" && url.pathname === "/chat") {
      const account = await requireAccount();
      const body = await readJson(request);
      const message = typeof body.message === "string" ? body.message.trim() : "";
      const conversationId = typeof body.conversationId === "string" ? body.conversationId : null;
      const daoId = typeof body.daoId === "string" ? body.daoId : null;
      const requestedRunId = typeof body.runId === "string" ? body.runId : null;

      if (!message) throw new HttpError(400, "Message is required");
      if (message.length > 8_000) throw new HttpError(400, "Message is too long");

      let context = null;
      let runDetails = null;
      let graphSnapshotId = null;
      let runId = requestedRunId;
      if (daoId) {
        const daoDetails = await convex.query(api.daoRuns.getDao, { daoId });
        if (!daoDetails) throw new HttpError(404, "Selected DAO was not found");
        graphSnapshotId = requestedRunId ? null : daoDetails.activeGraphSnapshot?._id ?? null;
        runId = requestedRunId ?? daoDetails.activeGraphSnapshot?.runId ?? daoDetails.dao.latestRunId ?? null;
      }
      if (runId) {
        runDetails = await convex.query(api.daoRuns.get, { runId });
        if (!runDetails) throw new HttpError(404, "Selected DAO analysis run was not found");
        if (daoId && runDetails.run.daoId !== daoId) throw new HttpError(400, "Selected run does not belong to the DAO");
        const manifest = runDetails.manifest?.manifest;
        context = manifest
          ? {
              run: manifest.run,
              contracts: manifest.contracts?.slice(0, 100),
              privilegedFunctions: manifest.privileged_functions?.slice(0, 200),
              roles: manifest.roles?.slice(0, 100),
              governanceSurface: manifest.governance_surface,
              monitoringPlan: manifest.monitoring_plan,
            }
          : {
              run: {
                id: runDetails.run._id,
                repoUrl: runDetails.run.repoUrl,
                commitSha: runDetails.run.commitSha,
                status: runDetails.run.status,
                currentPhase: runDetails.run.currentPhase,
                progress: runDetails.run.progress,
                warnings: runDetails.run.warnings,
              },
              recentEvents: runDetails.events.slice(-20).map((event) => ({ kind: event.kind, phase: event.phase, message: event.message })),
            };
      }

      let conversation = await conversationForRequest(conversationId, requestedRunId, daoId);
      conversation = await compactConversationIfNeeded(conversation, requestCorrelation(request));
      const rpcInput = await stageRpcEndpoints({ message, conversation, account });
      const memory = await conversationContinuity(conversation);
      await convex.mutation(api.messages.insertUser, {
        token: daoServiceToken,
        body: rpcInput.displayMessage,
        daoId: daoId ?? undefined,
        runId: runId ?? undefined,
        graphSnapshotId: graphSnapshotId ?? undefined,
        conversationId: conversation._id,
      });
      await mirrorConversation(request, conversation._id, "chat-user-message");
      startJsonStream(response);
      writeJsonLine(response, {
        type: "accepted",
        conversationId: conversation._id,
      });

      try {
        const codexResult = await codex.chat({
          message: rpcInput.agentMessage,
          threadId: conversation.codexThreadId ?? null,
          context,
          runId,
          memory,
          correlationId: requestCorrelation(request),
          onProgress: (activity) => writeJsonLine(response, {
            type: "activity",
            activity: {
              ...activity,
              label: redactExactSecrets(activity.label ?? "", rpcInput.secrets),
              detail: activity.detail ? redactExactSecrets(activity.detail, rpcInput.secrets) : undefined,
              delta: activity.delta ? redactExactSecrets(activity.delta, rpcInput.secrets) : undefined,
              failure: activity.failure ? {
                ...activity.failure,
                summary: redactExactSecrets(activity.failure.summary ?? "Tool execution failed", rpcInput.secrets),
              } : undefined,
            },
          }),
        });
        const result = { ...codexResult, reply: redactExactSecrets(readableChatReply(codexResult.reply), rpcInput.secrets) };
        await convex.mutation(api.conversations.recordTurn, {
          token: daoServiceToken,
          conversationId: conversation._id,
          threadId: result.threadId,
          title: conversation.title === "New thread" ? rpcInput.displayMessage.slice(0, 80) : undefined,
          contextRecovered: result.contextRecovered,
          now: Date.now(),
        });
        await convex.mutation(api.messages.insertAssistant, {
          token: daoServiceToken,
          body: result.reply,
          daoId: daoId ?? undefined,
          runId: runId ?? undefined,
          graphSnapshotId: graphSnapshotId ?? undefined,
          conversationId: conversation._id,
        });
        await mirrorConversation(request, conversation._id, "chat-assistant-message");
        writeJsonLine(response, { type: "complete", ...result, conversationId: conversation._id });
      } catch (error) {
        const recoveryKind = recoverableThreadErrorKind(error);
        console.error(error);
        writeJsonLine(response, {
          type: "error",
          error: recoveryKind === "context_exhausted"
            ? "The agent exhausted a fresh context even after automatic recovery. Please retry; your saved Qwatch memory is intact."
            : "Codex could not complete this response. Please retry.",
          ...(recoveryKind ? { code: recoveryKind } : {}),
        });
      } finally {
        response.end();
      }
      return;
    }

    if (request.method === "POST" && url.pathname === "/graph/ask") {
      await requireAccount();
      const body = await readJson(request);
      const daoId = typeof body.daoId === "string" ? body.daoId : "";
      const requestedRunId = typeof body.runId === "string" ? body.runId : null;
      const conversationId = typeof body.conversationId === "string" ? body.conversationId : null;
      const question = typeof body.question === "string" ? body.question.trim() : "";
      const selectedNodeKey = typeof body.selectedNodeKey === "string" ? body.selectedNodeKey.slice(0, 300) : null;
      const visibleNodeKeys = Array.isArray(body.visibleNodeKeys)
        ? body.visibleNodeKeys.filter((key) => typeof key === "string").slice(0, 80)
        : [];
      if (!daoId && !requestedRunId) throw new HttpError(400, "Select a DAO knowledge graph first");
      if (!question) throw new HttpError(400, "Question is required");
      if (question.length > 2_000) throw new HttpError(400, "Question is too long");

      const graph = daoId
        ? await convex.query(api.knowledgeGraph.getForDao, { daoId, runId: requestedRunId ?? undefined })
        : await convex.query(api.knowledgeGraph.getForRun, { runId: requestedRunId });
      const runId = graph?.snapshot.runId ?? requestedRunId;
      const runDetails = runId ? await convex.query(api.daoRuns.get, { runId }) : null;
      if (!runDetails) throw new HttpError(404, "Selected DAO analysis run was not found");
      if (!graph) throw new HttpError(404, "The knowledge graph has not been built for this DAO");
      let conversation = await conversationForRequest(conversationId, requestedRunId, daoId || null);
      conversation = await compactConversationIfNeeded(conversation, requestCorrelation(request));
      const memory = await conversationContinuity(conversation);

      const result = await codex.graphQuestion({
        runId,
        question,
        visibleNodeKeys,
        selectedNodeKey,
        threadId: conversation.codexThreadId ?? null,
        memory,
        correlationId: requestCorrelation(request),
      });
      const value = parseJsonReply(result.reply);
      const answerMarkdown = typeof value.answerMarkdown === "string" ? value.answerMarkdown.trim() : "";
      if (!answerMarkdown) throw new HttpError(502, "Codex returned an empty graph answer");

      const nodesByKey = new Map(graph.nodes.map((node) => [node.key, node]));
      const edgesByKey = new Map(graph.edges.map((edge) => [edge.key, edge]));
      const selectedKeys = new Set(
        (Array.isArray(value.nodeKeys) ? value.nodeKeys : [])
          .filter((key) => typeof key === "string" && nodesByKey.has(key))
          .slice(0, 60),
      );
      const selectedEdges = (Array.isArray(value.edgeKeys) ? value.edgeKeys : [])
        .filter((key) => typeof key === "string" && edgesByKey.has(key))
        .slice(0, 120)
        .map((key) => edgesByKey.get(key));
      for (const edge of selectedEdges) {
        selectedKeys.add(edge.fromKey);
        selectedKeys.add(edge.toKey);
      }
      if (selectedKeys.size === 0 && selectedNodeKey && nodesByKey.has(selectedNodeKey)) selectedKeys.add(selectedNodeKey);
      const connectingEdges = graph.edges
        .filter((edge) => selectedKeys.has(edge.fromKey) && selectedKeys.has(edge.toKey))
        .slice(0, 120);
      const finalEdges = [...new Map([...selectedEdges, ...connectingEdges].map((edge) => [edge.key, edge])).values()];
      const selectedNodes = [...selectedKeys].map((key) => nodesByKey.get(key)).filter(Boolean).slice(0, 80);

      await convex.mutation(api.conversations.recordTurn, {
        token: daoServiceToken,
        conversationId: conversation._id,
        threadId: result.threadId,
        title: conversation.title === "New thread" ? question.slice(0, 80) : undefined,
        contextRecovered: result.contextRecovered,
        now: Date.now(),
      });
      await convex.mutation(api.messages.send, {
        body: question,
        reply: answerMarkdown,
        daoId: daoId || undefined,
        runId,
        graphSnapshotId: graph.snapshot._id,
        conversationId: conversation._id,
      });
      await mirrorConversation(request, conversation._id, "graph-answer-messages");
      sendJson(response, 200, {
        answerMarkdown,
        threadId: result.threadId,
        conversationId: conversation._id,
        suggestedQuery: typeof value.suggestedQuery === "string" ? value.suggestedQuery.slice(0, 200) : null,
        graph: { nodes: selectedNodes, edges: finalEdges },
      });
      return;
    }

    if (request.method === "POST" && url.pathname === "/daos/from-github-organization") {
      await requireAccount();
      const body = await readJson(request);
      const organizationUrl = typeof body.organizationUrl === "string" ? body.organizationUrl.trim() : "";
      if (!organizationUrl) throw new HttpError(400, "GitHub organization URL is required");
      let discovery;
      try {
        discovery = await discoverGithubOrganization(organizationUrl);
      } catch (error) {
        const message = error instanceof Error ? error.message : "GitHub organization discovery failed";
        const status = /rate limit/i.test(message) ? 429 : /not found/i.test(message) ? 404 : /organization URL/i.test(message) ? 400 : 502;
        throw new HttpError(status, message);
      }
      const result = await convex.mutation(api.daoRuns.bootstrapOrganization, {
        token: daoServiceToken,
        name: discovery.name,
        organizationUrl: discovery.organizationUrl,
        organizationLogin: discovery.organizationLogin,
        repositories: discovery.repositories,
        discoverySummary: discovery.summary,
        now: Date.now(),
      });
      await mirrorDao(request, result.daoId, "organization-created");
      await mirrorRun(request, result.runId, "organization-run-created");
      sendJson(response, 202, result);
      return;
    }

    if (request.method === "POST" && url.pathname === "/daos") {
      await requireAccount();
      const body = await readJson(request);
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (!name) throw new HttpError(400, "DAO name is required");
      const result = await convex.mutation(api.daoRuns.createDao, {
        token: daoServiceToken,
        name,
        now: Date.now(),
      });
      await mirrorDao(request, result.daoId, "dao-created");
      sendJson(response, 201, result);
      return;
    }

    const daoRepositoriesMatch = url.pathname.match(/^\/daos\/([^/]+)\/repositories$/);
    if (request.method === "POST" && daoRepositoriesMatch) {
      await requireAccount();
      const body = await readJson(request);
      const supplied = Array.isArray(body.repositories) ? body.repositories : [];
      const repositories = supplied.map((repository) => ({
        repoUrl: canonicalGithubUrl(typeof repository?.repoUrl === "string" ? repository.repoUrl.trim() : ""),
        role: repositoryRole(repository?.role),
        label: typeof repository?.label === "string" ? repository.label.trim() : undefined,
      }));
      if (!repositories.length) throw new HttpError(400, "Provide at least one repository");
      const result = await convex.mutation(api.daoRuns.addRepositories, {
        token: daoServiceToken,
        daoId: daoRepositoriesMatch[1],
        repositories,
        now: Date.now(),
      });
      await mirrorDao(request, daoRepositoriesMatch[1], "dao-repositories-added");
      sendJson(response, 201, result);
      return;
    }

    const daoRunsMatch = url.pathname.match(/^\/daos\/([^/]+)\/runs$/);
    if (request.method === "POST" && daoRunsMatch) {
      await requireAccount();
      const body = await readJson(request);
      const sourceIds = Array.isArray(body.sourceIds) ? body.sourceIds.filter((id) => typeof id === "string") : undefined;
      const result = await convex.mutation(api.daoRuns.createForDao, {
        token: daoServiceToken,
        daoId: daoRunsMatch[1],
        sourceIds,
        now: Date.now(),
      });
      await mirrorDao(request, daoRunsMatch[1], "dao-run-created");
      await mirrorRun(request, result.runId, "dao-run-created");
      sendJson(response, 202, result);
      return;
    }

    const daoAnalyzeMatch = url.pathname.match(/^\/daos\/([^/]+)\/analyze$/);
    if (request.method === "POST" && daoAnalyzeMatch) {
      await requireAccount();
      const body = await readJson(request);
      const supplied = Array.isArray(body.repositories) ? body.repositories : [];
      const repositories = supplied.length ? supplied.map((repository) => ({
        repoUrl: canonicalGithubUrl(typeof repository?.repoUrl === "string" ? repository.repoUrl.trim() : ""),
        role: repositoryRole(repository?.role),
        label: typeof repository?.label === "string" ? repository.label.trim() : undefined,
      })) : undefined;
      const result = await convex.mutation(api.daoRuns.analyzeDao, {
        token: daoServiceToken,
        daoId: daoAnalyzeMatch[1],
        repositories,
        now: Date.now(),
      });
      await mirrorDao(request, daoAnalyzeMatch[1], "dao-analysis-created");
      await mirrorRun(request, result.runId, "dao-analysis-created");
      sendJson(response, 202, result);
      return;
    }

    if (request.method === "POST" && url.pathname === "/bootstrap/runs") {
      await requireAccount();
      const body = await readJson(request);
      const repoUrl = canonicalGithubUrl(typeof body.repoUrl === "string" ? body.repoUrl.trim() : "");
      const result = await convex.mutation(api.daoRuns.create, {
        token: daoServiceToken,
        repoUrl,
        now: Date.now(),
      });
      await mirrorDao(request, result.daoId, "bootstrap-run-created");
      await mirrorRun(request, result.runId, "bootstrap-run-created");
      sendJson(response, 202, result);
      return;
    }

    const retryMatch = url.pathname.match(/^\/bootstrap\/runs\/([^/]+)\/retry$/);
    if (request.method === "POST" && retryMatch) {
      await requireAccount();
      await convex.mutation(api.daoRuns.retry, {
        token: daoServiceToken,
        runId: retryMatch[1],
        now: Date.now(),
      });
      await mirrorRun(request, retryMatch[1], "run-retried");
      sendJson(response, 202, { queued: true });
      return;
    }

    const repositoryMatch = url.pathname.match(/^\/bootstrap\/runs\/([^/]+)\/repositories$/);
    if (request.method === "POST" && repositoryMatch) {
      await requireAccount();
      const body = await readJson(request);
      const repoUrl = canonicalGithubUrl(typeof body.repoUrl === "string" ? body.repoUrl.trim() : "");
      const allowedRoles = new Set(["contract_source", "deployment_registry", "subgraph", "sdk", "documentation", "governance", "application", "unknown"]);
      const role = typeof body.role === "string" && allowedRoles.has(body.role) ? body.role : "unknown";
      const result = await convex.mutation(api.daoRuns.addRepositoryAndCreateSuccessor, {
        token: daoServiceToken,
        runId: repositoryMatch[1],
        repoUrl,
        role,
        discoveredFrom: "Added by the user from the Qwatch investigation workspace",
        createdBy: "user",
        now: Date.now(),
      });
      await mirrorDao(request, result.daoId, "repository-successor-created");
      await mirrorRun(request, result.runId, "repository-successor-created");
      sendJson(response, 202, result);
      return;
    }

    const reverifyMatch = url.pathname.match(/^\/bootstrap\/runs\/([^/]+)\/reverify$/);
    if (request.method === "POST" && reverifyMatch) {
      await requireAccount();
      const body = await readJson(request);
      const reason = typeof body.reason === "string" && body.reason.trim()
        ? body.reason.trim().slice(0, 500)
        : "Manual re-verification requested with currently available providers and analyzers";
      const result = await convex.mutation(api.daoRuns.createSuccessor, {
        token: daoServiceToken,
        runId: reverifyMatch[1],
        reason,
        createdBy: "user",
        now: Date.now(),
      });
      await mirrorDao(request, result.daoId, "reverify-successor-created");
      await mirrorRun(request, result.runId, "reverify-successor-created");
      sendJson(response, 202, result);
      return;
    }

    const cancelMatch = url.pathname.match(/^\/bootstrap\/runs\/([^/]+)\/cancel$/);
    if (request.method === "POST" && cancelMatch) {
      await requireAccount();
      await convex.mutation(api.daoRuns.cancel, {
        token: daoServiceToken,
        runId: cancelMatch[1],
        now: Date.now(),
      });
      await mirrorRun(request, cancelMatch[1], "run-cancelled");
      sendJson(response, 200, { cancelled: true });
      return;
    }

    const graphRebuildMatch = url.pathname.match(/^\/bootstrap\/runs\/([^/]+)\/graph\/rebuild$/);
    if (request.method === "POST" && graphRebuildMatch) {
      await requireAccount();
      await convex.mutation(api.daoRuns.rebuildGraph, {
        token: daoServiceToken,
        runId: graphRebuildMatch[1],
        now: Date.now(),
      });
      await mirrorRun(request, graphRebuildMatch[1], "graph-rebuild-queued");
      sendJson(response, 202, { queued: true });
      return;
    }

    if (request.method === "POST" && url.pathname === "/internal/system-repairs") {
      requireInternalAgent(request);
      if (!systemRepairEnabled) throw new HttpError(503, "System repair is disabled");
      await requireAccount();
      const body = await readJson(request, 16_384);
      if (typeof body.runId !== "string" || typeof body.phase !== "string" || typeof body.message !== "string") throw new HttpError(400, "Invalid system repair request");
      void systemRepairs.request({ runId: body.runId, phase: body.phase, message: body.message, stack: typeof body.stack === "string" ? body.stack : "" })
        .then((result) => console.log("System repair finished", { runId: body.runId, ...result }))
        .catch((error) => console.error("System repair controller failed", error));
      sendJson(response, 202, { accepted: true, runId: body.runId });
      return;
    }

    if (request.method === "POST" && url.pathname === "/internal/agent/tasks") {
      requireInternalAgent(request);
      await requireAccount();
      const body = await readJson(request, 1_048_576);
      const runId = typeof body.runId === "string" ? body.runId : "";
      const phase = typeof body.phase === "string" ? body.phase : "";
      const instructions = typeof body.instructions === "string" ? body.instructions : "";
      if (!runId || !["intake", "extraction", "rpc_discovery", "interpretation", "graph"].includes(phase) || !instructions) {
        throw new HttpError(400, "Invalid structured analysis task");
      }
      const result = await codex.analysisTask({
        runId,
        phase,
        instructions,
        evidence: body.evidence,
        threadId: typeof body.threadId === "string" ? body.threadId : null,
        correlationId: requestCorrelation(request),
      });
      sendJson(response, 200, {
        threadId: result.threadId,
        value: parseJsonReply(result.reply),
      });
      return;
    }

    throw new HttpError(404, "Not found");
  } catch (error) {
    const recoveryKind = recoverableThreadErrorKind(error);
    const status = error instanceof HttpError ? error.status : recoveryKind === "context_exhausted" ? 503 : 500;
    console.error(error);
    sendJson(response, status, {
      error: recoveryKind === "context_exhausted"
        ? "The agent exhausted a fresh context even after automatic recovery. Please retry; your saved Qwatch memory is intact."
        : status === 500 ? "Agent API request failed" : error.message,
      ...(recoveryKind ? { code: recoveryKind } : {}),
    });
  }
});

await codex.start();
server.listen(port, "0.0.0.0", () => {
  console.log(`Qwatch Agent API listening on http://0.0.0.0:${port}`);
});
