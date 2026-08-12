import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer, request as httpRequest } from "node:http";
import path from "node:path";

const root = path.resolve(process.env.STATIC_ROOT ?? "/app/dist"); const port = Number(process.env.PORT ?? 5475); const api = new URL(process.env.AGENT_API_URL ?? "http://world-router:4400");
const types = { ".css": "text/css; charset=utf-8", ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml" };
const server = createServer(async (request, response) => {
  if (request.url.startsWith("/agent-api/")) { const target = new URL(request.url.slice("/agent-api".length), api); const proxy = httpRequest(target, { method: request.method, headers: { ...request.headers, host: api.host } }, (upstream) => { response.writeHead(upstream.statusCode, upstream.headers); upstream.pipe(response); }); proxy.on("error", () => { response.writeHead(502); response.end("API unavailable"); }); request.pipe(proxy); return; }
  const pathname = decodeURIComponent(new URL(request.url, "http://static.invalid").pathname); let target = path.resolve(root, `.${pathname}`); if (!target.startsWith(`${root}${path.sep}`) && target !== root) { response.writeHead(400); response.end("Invalid path"); return; }
  try { if ((await stat(target)).isDirectory()) target = path.join(target, "index.html"); await stat(target); } catch { target = path.join(root, "index.html"); }
  response.writeHead(200, { "content-type": types[path.extname(target)] ?? "application/octet-stream", "cache-control": target.endsWith("index.html") ? "no-cache" : "public, max-age=31536000, immutable" }); createReadStream(target).pipe(response);
});
server.listen(port, "0.0.0.0", () => console.log(`Qwatch static UI listening on ${port}`));
