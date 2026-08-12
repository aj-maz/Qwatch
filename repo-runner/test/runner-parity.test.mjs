import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { chmod, mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import test from "node:test";

const exec = promisify(execFile);
const serverPath = fileURLToPath(new URL("../src/server.mjs", import.meta.url));
const serverRoot = fileURLToPath(new URL("..", import.meta.url));
const token = "qwatch-runner-parity";

async function reservePort() {
  const socket = createServer();
  socket.listen(0, "127.0.0.1");
  await once(socket, "listening");
  const port = socket.address().port;
  socket.close();
  await once(socket, "close");
  return port;
}

async function createFixture(root) {
  const bin = path.join(root, "bin");
  const repo = path.join(root, "runs/run-parity/repo");
  await mkdir(bin, { recursive: true });
  await mkdir(path.join(repo, "deployments/mainnet"), { recursive: true });
  await mkdir(path.join(repo, "artifacts/contracts/Fixture.sol"), { recursive: true });
  await writeFile(path.join(repo, "README.md"), "# Fixture\nGovernance at 0x1111111111111111111111111111111111111111.\n");
  await writeFile(path.join(repo, "deployments/mainnet/Fixture.json"), `${JSON.stringify({ address: "0x2222222222222222222222222222222222222222" })}\n`);
  await writeFile(path.join(repo, "Fixture.sol"), "contract Fixture { function owner() external view returns (address) {} }\n");
  await writeFile(path.join(repo, "artifacts/contracts/Fixture.sol/Fixture.json"), `${JSON.stringify({ contractName: "Fixture", sourceName: "Fixture.sol", abi: [{ type: "function", name: "owner", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] }], deployedBytecode: "0x6000", storageLayout: { storage: [], types: {} } })}\n`);
  await exec("git", ["init", "-q"], { cwd: repo });
  await exec("git", ["config", "user.name", "Qwatch Fixture"], { cwd: repo });
  await exec("git", ["config", "user.email", "fixture@qwatch.invalid"], { cwd: repo });
  await exec("git", ["remote", "add", "origin", "https://github.com/qwatch/runner-fixture"], { cwd: repo });
  await exec("git", ["add", "."], { cwd: repo });
  await exec("git", ["commit", "-q", "-m", "fixture"], { cwd: repo, env: { ...process.env, GIT_AUTHOR_DATE: "2026-08-12T00:00:00Z", GIT_COMMITTER_DATE: "2026-08-12T00:00:00Z" } });
  await symlink("/etc/passwd", path.join(repo, "escape"));
  const slither = path.join(bin, "slither");
  await writeFile(slither, `#!/usr/bin/env node\nconst fs=require("node:fs");const p=process.argv[process.argv.indexOf("--json")+1];fs.writeFileSync(p,JSON.stringify({results:{detectors:[{check:"fixture-check",impact:"Low",confidence:"High",description:"Pinned fixture finding",elements:[]}]}}));\n`);
  await chmod(slither, 0o755);
}

async function startRunner(root) {
  const port = await reservePort();
  const child = spawn(process.execPath, [serverPath], { cwd: serverRoot, env: { ...process.env, PATH: `${path.join(root, "bin")}:${process.env.PATH}`, PORT: String(port), RUNNER_TOKEN: token, RUNNER_ROOT: root }, stdio: ["ignore", "pipe", "pipe"] });
  let diagnostics = "";
  child.stderr.on("data", (chunk) => { diagnostics += chunk.toString("utf8"); });
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`runner timeout: ${diagnostics}`)), 5_000);
    child.stdout.on("data", (chunk) => {
      if (chunk.toString("utf8").includes("Qwatch repository runner listening")) { clearTimeout(timeout); resolve(); }
    });
    child.once("exit", (code) => reject(new Error(`runner exited ${code}: ${diagnostics}`)));
  });
  return { child, baseUrl: `http://127.0.0.1:${port}` };
}

async function call(baseUrl, route, body) {
  const response = await fetch(`${baseUrl}${route}`, { method: "POST", headers: { "content-type": "application/json", "x-qwatch-runner-token": token }, body: JSON.stringify(body) });
  const value = await response.json();
  assert.equal(response.status, 200, JSON.stringify(value));
  return value;
}

test("versioned runner candidate matches pinned legacy fixture bytes and bounds", async (t) => {
  const legacyRoot = await mkdtemp(path.join(os.tmpdir(), "qwatch-runner-legacy-"));
  const candidateRoot = await mkdtemp(path.join(os.tmpdir(), "qwatch-runner-candidate-"));
  await Promise.all([createFixture(legacyRoot), createFixture(candidateRoot)]);
  const [legacy, candidate] = await Promise.all([startRunner(legacyRoot), startRunner(candidateRoot)]);
  t.after(async () => {
    for (const runner of [legacy, candidate]) { runner.child.kill("SIGTERM"); await once(runner.child, "exit"); }
    await Promise.all([rm(legacyRoot, { recursive: true, force: true }), rm(candidateRoot, { recursive: true, force: true })]);
  });
  const commitSha = (await exec("git", ["rev-parse", "HEAD"], { cwd: path.join(legacyRoot, "runs/run-parity/repo") })).stdout.trim();
  const envelope = { runId: "run-parity", repoUrl: "https://github.com/qwatch/runner-fixture", commitSha };
  const operations = [
    ["/tasks/intake", envelope],
    ["/tasks/extraction", envelope],
    ["/capabilities/repository/search", { ...envelope, query: "owner", glob: "*.sol", maxResults: 10 }],
    ["/capabilities/repository/read", { ...envelope, path: "Fixture.sol", startLine: 1, maxLines: 10 }],
    ["/tasks/compile", envelope],
    ["/capabilities/analysis/slither", envelope],
  ];
  for (const [route, input] of operations) {
    const [legacyValue, candidateValue] = await Promise.all([call(legacy.baseUrl, route, input), call(candidate.baseUrl, route, input)]);
    assert.deepEqual(candidateValue, legacyValue, route);
  }
  const compile = await call(legacy.baseUrl, "/tasks/compile", envelope);
  const factsInput = { ...envelope, artifactIds: compile.result.artifacts.map((artifact) => artifact.id) };
  assert.deepEqual(await call(candidate.baseUrl, "/tasks/facts", factsInput), await call(legacy.baseUrl, "/tasks/facts", factsInput));

  const escaped = await fetch(`${candidate.baseUrl}/capabilities/repository/read`, { method: "POST", headers: { "content-type": "application/json", "x-qwatch-runner-token": token }, body: JSON.stringify({ ...envelope, path: "escape" }) });
  assert.equal(escaped.status, 400);
  assert.match((await escaped.json()).error, /escaped/);
});
