import { createServer } from "node:http";

import { ConvexHttpClient } from "convex/browser";
import { api } from "../convex/_generated/api.js";

import { CodexAppServer } from "./codex-app-server.mjs";

const port = Number(process.env.PORT ?? 4500);
const convexUrl = process.env.CONVEX_URL;
const daoServiceToken = process.env.DAO_SERVICE_TOKEN;
const internalAgentToken = process.env.INTERNAL_AGENT_TOKEN;
const daoCapabilityToken = process.env.DAO_CAPABILITY_TOKEN;

if (!convexUrl || !daoServiceToken || !internalAgentToken || !daoCapabilityToken) {
  throw new Error("CONVEX_URL, DAO_SERVICE_TOKEN, INTERNAL_AGENT_TOKEN, and DAO_CAPABILITY_TOKEN are required");
}

const convex = new ConvexHttpClient(convexUrl);
const codex = new CodexAppServer();
let activeLoginId = null;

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

async function requireAccount() {
  const status = await codex.getAccount();
  if (!status.account || status.account.type !== "chatgpt") {
    throw new HttpError(401, "Authenticate with ChatGPT first");
  }
  return status.account;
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
      sendJson(response, 200, { ok: true });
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

    if (request.method === "POST" && url.pathname === "/chat") {
      await requireAccount();
      const body = await readJson(request);
      const message = typeof body.message === "string" ? body.message.trim() : "";
      const requestedThreadId = typeof body.threadId === "string" ? body.threadId : null;
      const runId = typeof body.runId === "string" ? body.runId : null;

      if (!message) throw new HttpError(400, "Message is required");
      if (message.length > 8_000) throw new HttpError(400, "Message is too long");

      let context = null;
      let threadId = requestedThreadId;
      let runDetails = null;
      if (runId) {
        runDetails = await convex.query(api.daoRuns.get, { runId });
        if (!runDetails) throw new HttpError(404, "Selected DAO analysis run was not found");
        threadId = runDetails.run.agentThreadId ?? null;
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

      const result = await codex.chat({ message, threadId, context, runId });
      if (runId && !runDetails.run.agentThreadId) {
        await convex.mutation(api.daoRuns.setAgentThread, {
          token: daoServiceToken,
          runId,
          threadId: result.threadId,
          now: Date.now(),
        });
      }
      await convex.mutation(api.messages.send, {
        body: message,
        reply: result.reply,
        runId: runId ?? undefined,
      });
      sendJson(response, 200, result);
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
      sendJson(response, 202, { queued: true });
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
      sendJson(response, 200, { cancelled: true });
      return;
    }

    if (request.method === "POST" && url.pathname === "/internal/agent/tasks") {
      requireInternalAgent(request);
      await requireAccount();
      const body = await readJson(request, 1_048_576);
      const runId = typeof body.runId === "string" ? body.runId : "";
      const phase = typeof body.phase === "string" ? body.phase : "";
      const instructions = typeof body.instructions === "string" ? body.instructions : "";
      if (!runId || !["intake", "extraction", "interpretation"].includes(phase) || !instructions) {
        throw new HttpError(400, "Invalid structured analysis task");
      }
      const result = await codex.analysisTask({
        runId,
        phase,
        instructions,
        evidence: body.evidence,
        threadId: typeof body.threadId === "string" ? body.threadId : null,
      });
      sendJson(response, 200, {
        threadId: result.threadId,
        value: parseJsonReply(result.reply),
      });
      return;
    }

    throw new HttpError(404, "Not found");
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 500;
    console.error(error);
    sendJson(response, status, {
      error: status === 500 ? "Agent API request failed" : error.message,
    });
  }
});

await codex.start();
server.listen(port, "0.0.0.0", () => {
  console.log(`Qwatch Agent API listening on http://0.0.0.0:${port}`);
});
