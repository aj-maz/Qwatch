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

function send(response, status, body) {
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  response.end(JSON.stringify(body));
}

export function createFabricGatewayServer({ fabricController, gatewayToken }) {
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
    if (request.method !== "POST" || request.url !== "/v1/tools/call") return send(response, 404, { error: "Not found" });
    try {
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
  const server = createFabricGatewayServer({ fabricController, gatewayToken });
  server.listen(port, "0.0.0.0", () => console.log(`Qwatch Fabric Gateway listening on http://0.0.0.0:${port}`));
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
