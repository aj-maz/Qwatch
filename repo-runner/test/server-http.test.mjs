import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";

const runnerToken = "qwatch-repo-runner-contract-test";
const runnerPath = fileURLToPath(new URL("../src/server.mjs", import.meta.url));
const runnerDirectory = fileURLToPath(new URL("..", import.meta.url));

let baseUrl;
let runner;
let runnerStderr = "";

async function reservePort() {
  const socket = createServer();
  socket.unref();
  socket.listen(0, "127.0.0.1");
  await once(socket, "listening");
  const address = socket.address();
  assert(address && typeof address === "object");
  const { port } = address;
  socket.close();
  await once(socket, "close");
  return port;
}

async function waitForRunner(child) {
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error(`Repository runner did not become ready. ${runnerStderr}`));
    }, 5_000);
    timeout.unref();

    const onData = (chunk) => {
      if (!chunk.toString("utf8").includes("Qwatch repository runner listening")) return;
      clearTimeout(timeout);
      child.off("exit", onExit);
      resolve();
    };
    const onExit = (code, signal) => {
      clearTimeout(timeout);
      child.stdout.off("data", onData);
      reject(new Error(`Repository runner exited before readiness (${signal ?? code}). ${runnerStderr}`));
    };

    child.stdout.on("data", onData);
    child.once("exit", onExit);
  });
}

async function request(path, options = {}) {
  const response = await fetch(`${baseUrl}${path}`, options);
  const body = await response.json();
  return { response, body };
}

before(async () => {
  const port = await reservePort();
  baseUrl = `http://127.0.0.1:${port}`;
  runner = spawn(process.execPath, [runnerPath], {
    cwd: runnerDirectory,
    env: {
      ...process.env,
      PORT: String(port),
      RUNNER_TOKEN: runnerToken,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  runner.stderr.on("data", (chunk) => {
    runnerStderr = `${runnerStderr}${chunk.toString("utf8")}`.slice(-8_000);
  });
  await waitForRunner(runner);
});

after(async () => {
  if (!runner || runner.exitCode !== null) return;
  runner.kill("SIGTERM");
  await once(runner, "exit");
});

test("health is public, bounded JSON, and non-cacheable", async () => {
  const { response, body } = await request("/health");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^application\/json\b/);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(body, { ok: true });
});

test("task and capability routes require the exact runner token", async () => {
  for (const token of [undefined, "incorrect-token"]) {
    const headers = token ? { "x-qwatch-runner-token": token } : {};
    const { response, body } = await request("/tasks/intake", {
      method: "POST",
      headers,
      body: "{}",
    });
    assert.equal(response.status, 401);
    assert.deepEqual(body, { error: "Unauthorized runner request" });
  }
});

test("all compatibility routes parse authenticated JSON requests", async () => {
  const routes = [
    "/tasks/intake",
    "/tasks/extraction",
    "/tasks/compile",
    "/tasks/facts",
    "/capabilities/repository/search",
    "/capabilities/repository/read",
    "/capabilities/analysis/slither",
  ];

  for (const route of routes) {
    const { response, body } = await request(route, {
      method: "POST",
      headers: { "x-qwatch-runner-token": runnerToken },
      body: "{",
    });
    assert.equal(response.status, 400, route);
    assert.deepEqual(body, { error: "Request body must be valid JSON" }, route);
  }
});

test("the HTTP boundary rejects oversized bodies and unknown routes", async () => {
  const oversized = await request("/tasks/intake", {
    method: "POST",
    headers: { "x-qwatch-runner-token": runnerToken },
    body: "x".repeat(64 * 1024 + 1),
  });
  assert.equal(oversized.response.status, 413);
  assert.deepEqual(oversized.body, { error: "Request body is too large" });

  const unknown = await request("/tasks/not-a-capability", {
    method: "POST",
    headers: { "x-qwatch-runner-token": runnerToken },
    body: "{}",
  });
  assert.equal(unknown.response.status, 404);
  assert.deepEqual(unknown.body, { error: "Not found" });
});

test("intake rejects non-public-GitHub repository URLs before workspace access", async () => {
  const { response, body } = await request("/tasks/intake", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-qwatch-runner-token": runnerToken,
    },
    body: JSON.stringify({
      runId: "run-0001",
      repoUrl: "http://github.com/openai/openai",
    }),
  });
  assert.equal(response.status, 400);
  assert.deepEqual(body, { error: "Only public GitHub repository URLs are accepted" });
});
