import { timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";

import { DockerEngineClient } from "./docker-engine.mjs";
import { FabricController } from "./fabric-controller.mjs";

async function readJson(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 2 * 1024 * 1024) throw new Error("Fabric request exceeds 2 MiB");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

async function readBytes(request, maxBytes = 128 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) throw new Error("Protected Fabric archive exceeds 128 MiB");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function send(response, status, body) {
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  response.end(JSON.stringify(body));
}

const RUNNER_PATHS = new Set([
  "/tasks/intake",
  "/tasks/extraction",
  "/tasks/compile",
  "/tasks/facts",
  "/capabilities/repository/search",
  "/capabilities/repository/read",
  "/capabilities/analysis/slither",
]);

async function callRepositoryRunner({ baseUrl, token, path, body, fetchImpl }) {
  if (!RUNNER_PATHS.has(path)) throw new Error("Invalid protected repository-runner path");
  const response = await fetchImpl(`${baseUrl.replace(/\/$/, "")}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-qwatch-runner-token": token },
    body: JSON.stringify(body ?? {}),
    signal: AbortSignal.timeout(15 * 60_000),
  });
  const value = await response.json().catch(() => ({ error: "Repository runner returned invalid JSON" }));
  return { status: response.status, value };
}

export function createFabricGatewayServer({ fabricController, gatewayToken, runnerToken = null, runnerBaseUrl = "http://fabric-daemon:14600", fetchImpl = fetch }) {
  if (!fabricController || !gatewayToken) throw new Error("Fabric controller and gateway token are required");
  return createServer(async (request, response) => {
    if (request.method === "GET" && request.url === "/health/live") return send(response, 200, { ok: true });
    if (request.method === "GET" && request.url === "/health/ready") {
      try { return send(response, 200, { ok: true, fabric: await fabricController.status() }); }
      catch (error) { return send(response, 503, { ok: false, error: error.message }); }
    }
    const expected = `Bearer ${gatewayToken}`;
    const supplied = request.headers.authorization ?? "";
    const left = Buffer.from(supplied);
    const right = Buffer.from(expected);
    if (left.length !== right.length || !timingSafeEqual(left, right)) return send(response, 401, { error: "Unauthorized" });
    const url = new URL(request.url, "http://fabric-gateway.invalid");
    try {
      if (request.method === "POST" && url.pathname === "/v1/protected/images/export") {
        const input = await readJson(request);
        const archive = await fabricController.docker.exportImage(input.image);
        response.writeHead(200, { "content-type": "application/vnd.docker.image.rootfs.diff.tar", "content-length": archive.bytes.length, "cache-control": "no-store", "x-qwatch-image-id": archive.imageId ?? "" });
        response.end(archive.bytes);
        return;
      }
      if (request.method === "POST" && url.pathname === "/v1/protected/images/import") {
        const bytes = await readBytes(request);
        const result = await fabricController.docker.importImage(bytes);
        return send(response, 200, { importedBytes: bytes.length, daemonResult: result.slice(0, 1000) });
      }
      if (request.method === "POST" && url.pathname === "/v1/protected/volumes/export") {
        const input = await readJson(request);
        const bytes = await fabricController.docker.exportVolume({ volume: input.volume, image: input.image });
        response.writeHead(200, { "content-type": "application/x-tar", "content-length": bytes.length, "cache-control": "no-store" });
        response.end(bytes);
        return;
      }
      if (request.method === "POST" && url.pathname === "/v1/protected/volumes/import") {
        const volume = url.searchParams.get("volume");
        const image = url.searchParams.get("image");
        if (!/^qwatch-fabric-[a-z0-9_-]{1,190}$/.test(volume ?? "") || typeof image !== "string" || !image.startsWith("qwatch-fabric/")) throw new Error("Invalid protected volume restore target");
        const bytes = await readBytes(request);
        const result = await fabricController.docker.importVolume({ volume, image, bytes, labels: { "qwatch.fabric.managed": "true", "qwatch.fabric.recovered": "true" } });
        return send(response, 200, result);
      }
      if (request.method === "POST" && url.pathname === "/v1/protected/stacks/reconcile") {
        const input = await readJson(request);
        return send(response, 200, await fabricController.reconcileStack(input.manifest));
      }
      if (request.method === "POST" && url.pathname === "/v1/protected/runner/reconcile") {
        if (!runnerToken) throw new Error("Protected repository-runner token is required");
        const input = await readJson(request);
        return send(response, 200, await fabricController.reconcileRepositoryRunner({ image: input.image, token: runnerToken }));
      }
      if (request.method === "POST" && url.pathname === "/v1/protected/runner/build") {
        const input = await readJson(request);
        return send(response, 200, await fabricController.buildImage({ image: "qwatch-fabric/repository-runner:v1", dockerfile: input.dockerfile, files: input.files }));
      }
      if (request.method === "POST" && url.pathname === "/v1/protected/runner/call") {
        if (!runnerToken) throw new Error("Protected repository-runner token is required");
        const input = await readJson(request);
        const result = await callRepositoryRunner({ baseUrl: runnerBaseUrl, token: runnerToken, path: input.path, body: input.body, fetchImpl });
        return send(response, result.status, result.value);
      }
      if (request.method === "POST" && url.pathname === "/v1/protected/extensions/build") {
        const input = await readJson(request);
        return send(response, 200, await fabricController.buildExtension(input));
      }
      if (request.method === "POST" && url.pathname === "/v1/protected/extensions/run") {
        const input = await readJson(request);
        return send(response, 200, await fabricController.runExtension(input));
      }
      if (request.method !== "POST" || url.pathname !== "/v1/tools/call") return send(response, 404, { error: "Not found" });
      const input = await readJson(request);
      if (typeof input.toolRunId !== "string" || !/^tool-run-[0-9a-f-]{36}$/i.test(input.toolRunId)) throw new Error("Invalid toolRunId");
      if (input.credentialScope?.capabilityId !== "qwatch.fabric.foundry" || input.credentialScope?.agentRunId === undefined || input.credentialScope?.worldRevisionId === undefined) throw new Error("Invalid Fabric credential scope");
      const result = await fabricController.call(input.name, input.arguments ?? {});
      return send(response, 200, { result });
    } catch (error) {
      const status = /required|Invalid|must|exceeds|Unsafe|Duplicate|Unsupported|isolation|bounded|namespace/.test(error.message) ? 400 : 502;
      return send(response, status, { error: error.message || "Fabric operation failed" });
    }
  });
}

export function main() {
  const port = Number(process.env.PORT ?? 4800);
  const gatewayToken = process.env.FABRIC_GATEWAY_TOKEN;
  if (!gatewayToken) throw new Error("FABRIC_GATEWAY_TOKEN is required");
  const fabricController = new FabricController({ docker: new DockerEngineClient({ baseUrl: process.env.FABRIC_DOCKER_URL }), expectedRoot: process.env.FABRIC_EXPECTED_ROOT });
  const server = createFabricGatewayServer({ fabricController, gatewayToken, runnerToken: process.env.FABRIC_RUNNER_TOKEN, runnerBaseUrl: process.env.FABRIC_RUNNER_URL });
  server.listen(port, "0.0.0.0", () => console.log(`Qwatch Fabric Gateway listening on http://0.0.0.0:${port}`));
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
