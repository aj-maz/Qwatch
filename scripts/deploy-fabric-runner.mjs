import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const read = async (relativePath) => await readFile(path.join(root, relativePath), "utf8");
const input = {
  dockerfile: await read("repo-runner/Dockerfile"),
  files: [
    { path: "repo-runner/package.json", content: await read("repo-runner/package.json") },
    { path: "repo-runner/src/command.mjs", content: await read("repo-runner/src/command.mjs") },
    { path: "repo-runner/src/server.mjs", content: await read("repo-runner/src/server.mjs") },
  ],
};
const baseUrl = (process.env.QWATCH_CORE_URL ?? "http://127.0.0.1:4500").replace(/\/$/, "");
const token = process.env.QWATCH_CORE_TOKEN ?? "qwatch-local-core-mirror";
const response = await fetch(`${baseUrl}/internal/core/runner/deploy`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(input), signal: AbortSignal.timeout(15 * 60_000) });
const result = await response.json().catch(() => ({}));
if (!response.ok) throw new Error(result.error ?? `Runner deployment returned ${response.status}`);
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
