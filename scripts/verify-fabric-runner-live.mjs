const baseUrl = (process.env.QWATCH_CORE_URL ?? "http://127.0.0.1:4500").replace(/\/$/, "");
const token = process.env.QWATCH_RUNNER_TOKEN ?? "qwatch-local-repo-runner";
const runId = process.env.QWATCH_RUNNER_FIXTURE_ID ?? "run-m7-live";
const repoUrl = process.env.QWATCH_RUNNER_FIXTURE_URL ?? "https://github.com/transmissions11/solmate";

async function call(path, body) {
  const response = await fetch(`${baseUrl}/internal/core/runner${path}`, { method: "POST", headers: { "content-type": "application/json", "x-qwatch-runner-token": token }, body: JSON.stringify(body), signal: AbortSignal.timeout(5 * 60_000) });
  const value = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(value.error ?? `Runner ${path} returned ${response.status}`);
  return value;
}

const intake = await call("/tasks/intake", { runId, repoUrl });
if (intake.artifact?.objectId !== `sha256:${intake.artifact?.contentHash}`) throw new Error("Core artifact object ID does not match runner content hash");
const commitSha = intake.profile?.repo?.commit;
if (!/^[0-9a-f]{40}$/.test(commitSha ?? "")) throw new Error("Runner did not pin a full commit SHA");
const search = await call("/capabilities/repository/search", { runId, repoUrl, commitSha, query: "contract Auth", glob: "*.sol", maxResults: 10 });
if (!search.matches?.length) throw new Error("Pinned fixture search produced no exact match");
const first = search.matches[0];
const read = await call("/capabilities/repository/read", { runId, repoUrl, commitSha, path: first.path, startLine: first.line, maxLines: 3 });
if (!read.content?.includes("contract Auth")) throw new Error("Pinned fixture exact read does not contain the search evidence");

process.stdout.write(`${JSON.stringify({ runId, repoUrl, commitSha, profileObjectId: intake.artifact.objectId, profileHash: intake.artifact.contentHash, inventory: intake.profile.inventory, searchMatch: { path: first.path, line: first.line, column: first.column }, read: { startLine: read.startLine, endLine: read.endLine, content: read.content }, schemaVersions: [intake.profile.schemaVersion, search.schemaVersion, read.schemaVersion] }, null, 2)}\n`);
