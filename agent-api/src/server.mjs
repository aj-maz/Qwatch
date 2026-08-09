import { createServer } from "node:http";

import { ConvexHttpClient } from "convex/browser";
import { api } from "../convex/_generated/api.js";

import { CodexAppServer } from "./codex-app-server.mjs";

const port = Number(process.env.PORT ?? 4500);
const convexUrl = process.env.CONVEX_URL;

if (!convexUrl) {
  throw new Error("CONVEX_URL is required");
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

async function readJson(request) {
  const chunks = [];
  let size = 0;

  for await (const chunk of request) {
    size += chunk.length;
    if (size > 32_768) throw new HttpError(413, "Request body is too large");
    chunks.push(chunk);
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw new HttpError(400, "Request body must be valid JSON");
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
      const threadId = typeof body.threadId === "string" ? body.threadId : null;

      if (!message) throw new HttpError(400, "Message is required");
      if (message.length > 8_000) throw new HttpError(400, "Message is too long");

      const result = await codex.chat({ message, threadId });
      await convex.mutation(api.messages.send, { body: message, reply: result.reply });
      sendJson(response, 200, result);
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
