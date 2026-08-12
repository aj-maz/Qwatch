import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { chmod, mkdir, readFile, readdir, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";

const port = Number(process.env.PORT ?? 4600);
const runnerToken = process.env.RUNNER_TOKEN;
const runnerRoot = path.resolve(process.env.RUNNER_ROOT ?? "/work");
const analysisRoot = path.join(runnerRoot, "runs");
const MAX_BODY_BYTES = 64 * 1024;
const MAX_REPO_BYTES = 500 * 1024 * 1024;
const MAX_FILES = 25_000;
const ADDRESS_PATTERN = /0x[a-fA-F0-9]{40}/g;
const activeChildren = new Set();
const repositoryLocks = new Map();

if (!runnerToken) throw new Error("RUNNER_TOKEN is required");

function killChildTree(child) {
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    child.kill("SIGKILL");
  }
}

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.once(signal, () => {
    for (const child of activeChildren) killChildTree(child);
    process.exit(0);
  });
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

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
    if (size > MAX_BODY_BYTES) throw new HttpError(413, "Request body is too large");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw new HttpError(400, "Request body must be valid JSON");
  }
}

function requireRunner(request) {
  if (request.headers["x-qwatch-runner-token"] !== runnerToken) {
    throw new HttpError(401, "Unauthorized runner request");
  }
}

function validateRunId(runId) {
  if (typeof runId !== "string" || !/^[A-Za-z0-9_-]{6,128}$/.test(runId)) {
    throw new HttpError(400, "Invalid run identifier");
  }
  return runId;
}

function validateRepoUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new HttpError(400, "Invalid repository URL");
  }
  const parts = url.pathname.split("/").filter(Boolean);
  if (url.protocol !== "https:" || url.hostname !== "github.com" || parts.length !== 2) {
    throw new HttpError(400, "Only public GitHub repository URLs are accepted");
  }
  return `https://github.com/${parts[0]}/${parts[1].replace(/\.git$/i, "")}`;
}

function runDirectory(runId) {
  return path.join(analysisRoot, validateRunId(runId));
}

async function command(commandName, args, options = {}) {
  return await new Promise((resolve, reject) => {
    const child = spawn(commandName, args, {
      cwd: options.cwd,
      env: {
        PATH: process.env.PATH,
        HOME: "/tmp/qwatch-runner",
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_TERMINAL_PROMPT: "0",
      },
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    });
    activeChildren.add(child);
    const stdout = [];
    const stderr = [];
    let outputSize = 0;
    const maxOutput = options.maxOutput ?? 2 * 1024 * 1024;
    const timeout = setTimeout(() => {
      killChildTree(child);
      reject(new Error(`${commandName} timed out`));
    }, options.timeoutMs ?? 120_000);

    const collect = (target) => (chunk) => {
      outputSize += chunk.length;
      if (outputSize > maxOutput) {
        killChildTree(child);
        return;
      }
      target.push(chunk);
    };
    child.stdout.on("data", collect(stdout));
    child.stderr.on("data", collect(stderr));
    child.on("error", reject);
    child.on("exit", (code, signal) => {
      activeChildren.delete(child);
      clearTimeout(timeout);
      const out = Buffer.concat(stdout).toString("utf8");
      const err = Buffer.concat(stderr).toString("utf8");
      if (outputSize > maxOutput) {
        reject(new Error(`${commandName} produced too much output`));
      } else if (!(options.allowedExitCodes ?? [0]).includes(code)) {
        reject(new Error(`${commandName} failed (${signal ?? code}): ${err.slice(-2_000)}`));
      } else {
        resolve({ stdout: out, stderr: err });
      }
    });
  });
}

async function forgeBuildWithExecutableRepair(repoRoot, compilerOverride = {}) {
  const compilerArgs = [];
  if (compilerOverride.evmVersion) compilerArgs.push("--evm-version", compilerOverride.evmVersion);
  if (Number.isInteger(compilerOverride.optimizerRuns)) compilerArgs.push("--optimizer-runs", String(compilerOverride.optimizerRuns));
  const build = async () => await command("forge", ["build", "--build-info", "--force", "--skip", "test", "--skip", "script", ...compilerArgs], {
    cwd: repoRoot,
    timeoutMs: 12 * 60_000,
    maxOutput: 4 * 1024 * 1024,
  });
  try {
    return await build();
  } catch (error) {
    const match = String(error.message ?? "").match(/["'](\/tmp\/qwatch-runner\/\.svm\/[^"']+\/solc-[0-9.]+)["']:\s*Permission denied/i);
    if (!match) throw error;
    const compilerPath = path.resolve(match[1]);
    const allowedRoot = "/tmp/qwatch-runner/.svm/";
    if (!compilerPath.startsWith(allowedRoot)) throw error;
    await chmod(compilerPath, 0o700);
    return await build();
  }
}

async function walk(root) {
  const results = [];
  const queue = [""];
  let totalBytes = 0;
  const skippedDirectories = new Set([".git", "node_modules", "cache", "out", "artifacts"]);

  while (queue.length) {
    const relativeDirectory = queue.shift();
    const absoluteDirectory = path.join(root, relativeDirectory);
    let entries;
    try {
      entries = await readdir(absoluteDirectory, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const relativePath = path.join(relativeDirectory, entry.name);
      if (entry.isDirectory()) {
        if (!skippedDirectories.has(entry.name)) queue.push(relativePath);
        continue;
      }
      if (!entry.isFile()) continue;
      const info = await stat(path.join(root, relativePath));
      totalBytes += info.size;
      if (totalBytes > MAX_REPO_BYTES) throw new Error("Repository exceeds the 500 MB analysis limit");
      results.push({ path: relativePath.split(path.sep).join("/"), size: info.size });
      if (results.length > MAX_FILES) throw new Error(`Repository exceeds the ${MAX_FILES} file analysis limit`);
    }
  }
  return results;
}

async function walkGenerated(root, relativeRoot) {
  const base = path.join(root, relativeRoot);
  const results = [];
  const queue = [""];
  try {
    await stat(base);
  } catch {
    return results;
  }
  while (queue.length && results.length < 10_000) {
    const relativeDirectory = queue.shift();
    const entries = await readdir(path.join(base, relativeDirectory), { withFileTypes: true });
    for (const entry of entries) {
      const relativePath = path.join(relativeDirectory, entry.name);
      if (entry.isDirectory()) queue.push(relativePath);
      else if (entry.isFile() && entry.name.endsWith(".json")) {
        const info = await stat(path.join(base, relativePath));
        if (info.size <= 20 * 1024 * 1024) results.push(path.join(relativeRoot, relativePath).split(path.sep).join("/"));
      }
    }
  }
  return results;
}

async function readText(root, relativePath, maxBytes = 100_000) {
  const absolutePath = path.join(root, relativePath);
  const buffer = await readFile(absolutePath);
  if (buffer.includes(0)) return "";
  return buffer.subarray(0, maxBytes).toString("utf8");
}

async function safeRepositoryPath(repoRoot, relativePath) {
  if (typeof relativePath !== "string" || relativePath.length === 0 || relativePath.length > 1_000 || path.isAbsolute(relativePath)) {
    throw new HttpError(400, "Invalid repository-relative path");
  }
  const root = await realpath(repoRoot);
  const candidate = await realpath(path.resolve(root, relativePath));
  if (candidate !== root && !candidate.startsWith(`${root}${path.sep}`)) {
    throw new HttpError(400, "Repository path escaped the run workspace");
  }
  return candidate;
}

function detectToolchains(files) {
  const paths = new Set(files.map((file) => file.path));
  const found = [];
  if (paths.has("foundry.toml")) found.push("foundry");
  if ([...paths].some((name) => /^hardhat\.config\.(?:js|cjs|mjs|ts)$/.test(name))) found.push("hardhat");
  if ([...paths].some((name) => /^truffle-config\.(?:js|cjs|ts)$/.test(name))) found.push("truffle");
  return found.length ? found : ["unknown"];
}

function parseCompilerSettings(configs) {
  const versions = new Set();
  let optimizerEnabled = null;
  let optimizerRuns = null;
  for (const { content } of configs) {
    for (const match of content.matchAll(/(?:solc(?:_version)?|version)\s*[:=]\s*["']?([0-9]+\.[0-9]+\.[0-9]+)/gi)) {
      versions.add(match[1]);
    }
    const enabled = content.match(/optimizer(?:_enabled)?\s*[:=]\s*(true|false)/i);
    if (enabled) optimizerEnabled = enabled[1].toLowerCase() === "true";
    const runs = content.match(/\b(?:optimizer_)?runs\b\s*[:=]\s*([0-9]+)/i);
    if (runs) optimizerRuns = Number(runs[1]);
  }
  return { solcVersions: [...versions], optimizerEnabled, optimizerRuns };
}

const NETWORK_IDS = {
  mainnet: 1,
  ethereum: 1,
  sepolia: 11155111,
  optimism: 10,
  "optimism-sepolia": 11155420,
  op_sepolia: 11155420,
  arbitrum: 42161,
  arbitrum_one: 42161,
  base: 8453,
  polygon: 137,
  avalanche: 43114,
  gnosis: 100,
};

function detectNetworks(files) {
  const found = new Map();
  for (const file of files) {
    const parts = file.path.toLowerCase().split("/");
    const broadcastIndex = parts.indexOf("broadcast");
    if (broadcastIndex >= 0) {
      const numeric = parts.find((part, index) => index > broadcastIndex && /^[0-9]+$/.test(part));
      if (numeric) found.set(Number(numeric), { chainId: Number(numeric), source: file.path });
    }
    const deploymentsIndex = parts.indexOf("deployments");
    const deploymentName = deploymentsIndex >= 0 ? parts[deploymentsIndex + 1] : null;
    if (deploymentName && NETWORK_IDS[deploymentName]) {
      found.set(NETWORK_IDS[deploymentName], { chainId: NETWORK_IDS[deploymentName], source: file.path });
    }
  }
  return [...found.values()];
}

function candidateSources(files) {
  return files
    .map((file) => {
      const lower = file.path.toLowerCase();
      if (/(^|\/)(?:test|tests|fixtures?|mocks?|examples?)(\/|$)/.test(lower)) return null;
      if (/^broadcast\/.+\/run-(?:latest|[0-9]+)\.json$/.test(lower)) return { ...file, kind: "foundry_broadcast", reliability: 1 };
      if (/^deployments\/.+\.json$/.test(lower)) return { ...file, kind: "hardhat_deploy", reliability: 0.98 };
      if (/^\.openzeppelin\/.+\.json$/.test(lower)) return { ...file, kind: "openzeppelin_manifest", reliability: 0.95 };
      if (/(^|\/)config\/[^/]+\.json$/.test(lower)) return { ...file, kind: "configuration", reliability: 0.9 };
      if (/(^|\/)subgraph(?:\.[^.]+)?\.(?:yaml|yml|json)$/.test(lower)) return { ...file, kind: "configuration", reliability: 0.9 };
      if (/(?:address|deployment|network).+\.(?:json|ts|js|toml|yaml|yml)$/.test(lower)) return { ...file, kind: "configuration", reliability: 0.75 };
      if (/^readme(?:\.[a-z]+)?$/i.test(file.path)) return { ...file, kind: "documentation", reliability: 0.55 };
      return null;
    })
    .filter(Boolean)
    .sort((a, b) => b.reliability - a.reliability || a.path.localeCompare(b.path));
}

function normalizeRepositoryInputs({ repoUrl, commitSha, repositories }) {
  const supplied = Array.isArray(repositories) ? repositories.slice(0, 50) : [];
  const values = supplied.length ? supplied : [{ repoUrl, commitSha, role: "contract_source", isPrimary: true, workspaceKey: "primary" }];
  const seen = new Set();
  return values.map((value, index) => {
    const canonicalUrl = validateRepoUrl(value.repoUrl);
    const key = typeof value.workspaceKey === "string" && /^[a-z0-9][a-z0-9._-]{0,119}$/i.test(value.workspaceKey)
      ? value.workspaceKey
      : canonicalUrl.split("/").slice(-2).join("--").toLowerCase().replace(/[^a-z0-9._-]+/g, "-");
    if (seen.has(key)) throw new HttpError(400, `Duplicate repository workspace key: ${key}`);
    seen.add(key);
    return {
      evidenceSourceId: typeof value.evidenceSourceId === "string" ? value.evidenceSourceId : null,
      repoUrl: canonicalUrl,
      commitSha: typeof value.commitSha === "string" ? value.commitSha : null,
      role: typeof value.role === "string" ? value.role : "unknown",
      workspaceKey: key,
      isPrimary: value.isPrimary === true || (index === 0 && !values.some((entry) => entry.isPrimary === true)),
    };
  });
}

function repositoryRootFor(runId, repository) {
  return repository.isPrimary
    ? path.join(runDirectory(runId), "repo")
    : path.join(runDirectory(runId), "repositories", repository.workspaceKey);
}

async function withRepositoryLock(key, operation) {
  const prior = repositoryLocks.get(key) ?? Promise.resolve();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const tail = prior.catch(() => {}).then(() => gate);
  repositoryLocks.set(key, tail);
  await prior.catch(() => {});
  try {
    return await operation();
  } finally {
    release();
    if (repositoryLocks.get(key) === tail) repositoryLocks.delete(key);
  }
}

async function ensureRepositoryEntryUnlocked(runId, repository) {
  const root = repositoryRootFor(runId, repository);
  await mkdir(path.dirname(root), { recursive: true });
  let cloneRequired = false;
  try {
    await stat(path.join(root, ".git"));
    const remote = (await command("git", ["remote", "get-url", "origin"], { cwd: root })).stdout.trim().replace(/\.git$/, "");
    cloneRequired = remote !== repository.repoUrl;
  } catch {
    cloneRequired = true;
  }
  if (cloneRequired) {
    await rm(root, { recursive: true, force: true });
    await command("git", ["clone", "--depth", "1", "--no-tags", "--single-branch", repository.repoUrl, root], {
      cwd: path.dirname(root), timeoutMs: 180_000, maxOutput: 512_000,
    });
  }
  if (repository.commitSha) {
    if (!/^[0-9a-f]{40}$/i.test(repository.commitSha)) throw new HttpError(400, "Invalid pinned commit");
    const current = (await command("git", ["rev-parse", "HEAD"], { cwd: root })).stdout.trim();
    if (current !== repository.commitSha) {
      await command("git", ["fetch", "--depth", "1", "origin", repository.commitSha], { cwd: root, timeoutMs: 180_000 });
      await command("git", ["checkout", "--detach", repository.commitSha], { cwd: root });
    }
  }
  const resolvedCommit = (await command("git", ["rev-parse", "HEAD"], { cwd: root })).stdout.trim();
  return { ...repository, root, commitSha: resolvedCommit };
}

async function ensureRepositoryEntry(runId, repository) {
  const root = repositoryRootFor(runId, repository);
  return await withRepositoryLock(root, () => ensureRepositoryEntryUnlocked(runId, repository));
}

async function ensureRepositoryEntries(request) {
  const repositories = normalizeRepositoryInputs(request);
  return await Promise.all(repositories.map((repository) => ensureRepositoryEntry(request.runId, repository)));
}

async function writeArtifact(runId, phase, name, value) {
  const relativePath = `runs/${runId}/artifacts/${phase}/${name}`;
  const absolutePath = path.join(runnerRoot, relativePath);
  await mkdir(path.dirname(absolutePath), { recursive: true });
  const content = `${JSON.stringify(value, null, 2)}\n`;
  const temporaryPath = `${absolutePath}.tmp-${process.pid}`;
  await writeFile(temporaryPath, content, { mode: 0o600 });
  await rename(temporaryPath, absolutePath);
  return {
    relativePath,
    contentHash: createHash("sha256").update(content).digest("hex"),
    size: Buffer.byteLength(content),
    mimeType: "application/json",
  };
}

async function profileRepository(repository) {
  const files = await walk(repository.root);
  const configPaths = files
    .map((file) => file.path)
    .filter((name) => /^(?:foundry\.toml|hardhat\.config\.(?:js|cjs|mjs|ts)|truffle-config\.(?:js|cjs|ts))$/.test(name));
  const configs = await Promise.all(configPaths.map(async (name) => ({ path: name, content: await readText(repository.root, name) })));
  const packagePaths = files.filter((file) => /(^|\/)package\.json$/.test(file.path) && file.size < 2 * 1024 * 1024).slice(0, 100);
  const packages = [];
  for (const packageFile of packagePaths) {
    try {
      const value = JSON.parse(await readText(repository.root, packageFile.path, 2 * 1024 * 1024));
      packages.push({
        path: packageFile.path,
        name: typeof value.name === "string" ? value.name : null,
        version: typeof value.version === "string" ? value.version : null,
        dependencies: Object.keys(value.dependencies ?? {}).slice(0, 500),
        devDependencies: Object.keys(value.devDependencies ?? {}).slice(0, 500),
        peerDependencies: Object.keys(value.peerDependencies ?? {}).slice(0, 500),
      });
    } catch {
      // Malformed package manifests remain visible through repository search.
    }
  }
  const readmePath = files.find((file) => /^readme(?:\.[a-z]+)?$/i.test(file.path))?.path;
  const readme = readmePath ? await readText(repository.root, readmePath, 80_000) : "";
  const interestingFiles = files
    .map((file) => file.path)
    .filter((name) => /(^|\/)(?:contracts?|src|script|scripts|deploy|deployments|broadcast|\.openzeppelin|docs?|config)(\/|$)|readme|package\.json|subgraph|foundry\.toml|hardhat\.config/i.test(name))
    .slice(0, 2_000);
  return {
    evidenceSourceId: repository.evidenceSourceId,
    role: repository.role,
    workspaceKey: repository.workspaceKey,
    isPrimary: repository.isPrimary,
    repo: { url: repository.repoUrl, commit: repository.commitSha },
    toolchains: detectToolchains(files),
    compiler: parseCompilerSettings(configs),
    networks: detectNetworks(files),
    candidateAddressSources: candidateSources(files).slice(0, 500),
    interestingFiles,
    inventory: { fileCount: files.length, analyzedBytes: files.reduce((total, file) => total + file.size, 0) },
    packages,
    readme: readme.slice(0, 40_000),
    configs: configs.map((config) => ({ path: config.path, content: config.content.slice(0, 20_000) })),
  };
}

async function intake(request) {
  const repositories = await ensureRepositoryEntries(request);
  const repositoryProfiles = await Promise.all(repositories.map(profileRepository));
  const primary = repositoryProfiles.find((repository) => repository.isPrimary) ?? repositoryProfiles[0];
  const profile = {
    schemaVersion: "repo-profile-v2",
    repo: primary.repo,
    repositories: repositoryProfiles.map(({ readme, configs, ...repository }) => repository),
    toolchains: primary.toolchains,
    compiler: primary.compiler,
    networks: [...new Map(repositoryProfiles.flatMap((repository) => repository.networks).map((network) => [network.chainId, network])).values()],
    candidateAddressSources: repositoryProfiles.flatMap((repository) => repository.candidateAddressSources.map((source) => ({ ...source, workspaceKey: repository.workspaceKey, role: repository.role }))).slice(0, 2_000),
    interestingFiles: repositoryProfiles.flatMap((repository) => repository.interestingFiles.map((file) => `${repository.workspaceKey}:${file}`)).slice(0, 5_000),
    inventory: {
      repositoryCount: repositoryProfiles.length,
      fileCount: repositoryProfiles.reduce((total, repository) => total + repository.inventory.fileCount, 0),
      analyzedBytes: repositoryProfiles.reduce((total, repository) => total + repository.inventory.analyzedBytes, 0),
    },
  };
  const artifact = await writeArtifact(request.runId, "intake", "repo-profile.json", profile);
  return {
    profile,
    artifact,
    agentEvidence: {
      profile,
      repositories: repositoryProfiles.map(({ readme, configs, ...repository }) => ({
        ...repository,
        readme,
        configs,
      })),
      readme: primary.readme,
      configs: primary.configs,
    },
  };
}

async function ensureRepository({ runId, repoUrl, commitSha }) {
  const repoRoot = path.join(runDirectory(runId), "repo");
  let available = false;
  try {
    await stat(path.join(repoRoot, ".git"));
    available = true;
  } catch {
    if (!repoUrl) throw new Error("Repository workspace is missing and no repository URL was supplied");
    await intake({ runId, repoUrl });
    available = true;
  }
  if (available && commitSha) {
    if (!/^[0-9a-f]{40}$/i.test(commitSha)) throw new HttpError(400, "Invalid pinned commit");
    const current = (await command("git", ["rev-parse", "HEAD"], { cwd: repoRoot })).stdout.trim();
    if (current !== commitSha) {
      await command("git", ["fetch", "--depth", "1", "origin", commitSha], { cwd: repoRoot, timeoutMs: 180_000 });
      await command("git", ["checkout", "--detach", commitSha], { cwd: repoRoot });
      await intake({ runId, repoUrl });
    }
  }
  return repoRoot;
}

function inferChainId(sourcePath, repository) {
  const parts = sourcePath.toLowerCase().split("/").flatMap((part) => [part, part.replace(/\.(?:json|ya?ml|toml|js|ts)$/i, "")]);
  const numeric = parts.find((part) => /^[0-9]{1,10}$/.test(part));
  if (numeric) return Number(numeric);
  if (parts.includes("mainnet") && /(?:optimism|[-_/]on[-_/]op)(?:$|[-_/])/i.test(repository?.repoUrl ?? "")) return 10;
  for (const part of parts) if (NETWORK_IDS[part]) return NETWORK_IDS[part];
  return null;
}

function collectJsonAddresses(value, sourcePath, candidates, repository, reliability, trail = []) {
  if (typeof value === "string") {
    for (const address of value.match(ADDRESS_PATTERN) ?? []) {
      if (/^0x0{40}$/i.test(address)) continue;
      candidates.push({
        address,
        chainId: inferChainId(sourcePath, repository),
        contractName: trail.at(-1) ?? null,
        sourceHint: `${sourcePath}:${trail.join(".")}`,
        confidence: sourcePath.includes(":broadcast/") ? 1 : sourcePath.includes(":deployments/") ? 0.98 : reliability,
        extraction: "structured",
        evidenceSourceId: repository.evidenceSourceId,
        workspaceKey: repository.workspaceKey,
        repoUrl: repository.repoUrl,
        repositoryRole: repository.role,
      });
    }
  } else if (Array.isArray(value)) {
    value.forEach((entry, index) => collectJsonAddresses(entry, sourcePath, candidates, repository, reliability, [...trail, String(index)]));
  } else if (value && typeof value === "object") {
    for (const [key, entry] of Object.entries(value)) {
      collectJsonAddresses(entry, sourcePath, candidates, repository, reliability, [...trail, key]);
    }
  }
}

async function extractCandidates(request) {
  const repositories = await ensureRepositoryEntries(request);
  const candidates = [];
  const fuzzySources = [];

  for (const repository of repositories) {
    const files = await walk(repository.root);
    const sourceFiles = candidateSources(files).slice(0, 1_000);
    for (const source of sourceFiles) {
      const qualifiedPath = `${repository.workspaceKey}:${source.path}`;
      if (source.path.endsWith(".json") && source.size < 10 * 1024 * 1024) {
        try {
          collectJsonAddresses(JSON.parse(await readText(repository.root, source.path, 10 * 1024 * 1024)), qualifiedPath, candidates, repository, source.reliability);
        } catch {
          // Malformed JSON remains available to fuzzy extraction below.
        }
      }
      if (source.kind === "documentation" || source.kind === "configuration") {
        const content = await readText(repository.root, source.path, 80_000);
        fuzzySources.push({
          path: qualifiedPath,
          repository: { evidenceSourceId: repository.evidenceSourceId, workspaceKey: repository.workspaceKey, repoUrl: repository.repoUrl, commitSha: repository.commitSha, role: repository.role },
          content: content.slice(0, 40_000),
        });
        for (const address of content.match(ADDRESS_PATTERN) ?? []) {
          if (/^0x0{40}$/i.test(address)) continue;
          candidates.push({
            address,
            chainId: inferChainId(source.path, repository),
            contractName: null,
            sourceHint: qualifiedPath,
            confidence: source.reliability,
            extraction: "text_regex",
            evidenceSourceId: repository.evidenceSourceId,
            workspaceKey: repository.workspaceKey,
            repoUrl: repository.repoUrl,
            repositoryRole: repository.role,
          });
        }
      }
    }
  }

  const deduplicated = new Map();
  for (const candidate of candidates) {
    const key = `${candidate.chainId ?? "unknown"}:${candidate.address.toLowerCase()}`;
    const existing = deduplicated.get(key);
    if (!existing || candidate.confidence > existing.confidence) deduplicated.set(key, candidate);
  }
  const result = {
    schemaVersion: "address-candidates-v1",
    candidates: [...deduplicated.values()].sort((a, b) => b.confidence - a.confidence),
  };
  const artifact = await writeArtifact(request.runId, "extraction", "address-candidates.json", result);
  return { result, artifact, fuzzySources: fuzzySources.slice(0, 40) };
}

function normalizeBytecode(value) {
  if (typeof value === "string") return value;
  if (value && typeof value.object === "string") return value.object;
  return "";
}

function contractNameFromArtifact(value, sourcePath) {
  if (typeof value.contractName === "string") return value.contractName;
  const target = value.metadata && typeof value.metadata === "string" ? (() => {
    try {
      const metadata = JSON.parse(value.metadata);
      return Object.values(metadata.settings?.compilationTarget ?? {}).at(0);
    } catch {
      return null;
    }
  })() : null;
  return target || path.basename(sourcePath, ".json");
}

async function compileRepository(request) {
  const { runId } = request;
  const repositories = await ensureRepositoryEntries(request);
  const primaryRepository = repositories.find((repository) => repository.isPrimary) ?? repositories[0];
  const repoRoot = primaryRepository.root;
  const files = await walk(repoRoot);
  const toolchains = detectToolchains(files);
  const allowedEvmVersions = new Set(["homestead", "tangerineWhistle", "spuriousDragon", "byzantium", "constantinople", "petersburg", "istanbul", "berlin", "london", "paris", "shanghai", "cancun", "prague"]);
  const compilerOverride = {
    evmVersion: allowedEvmVersions.has(request.evmVersion) ? request.evmVersion : undefined,
    optimizerRuns: Number.isInteger(request.optimizerRuns) && request.optimizerRuns >= 0 && request.optimizerRuns <= 10_000_000
      ? request.optimizerRuns
      : undefined,
  };
  const profile = await readText(runnerRoot, `runs/${runId}/artifacts/intake/repo-profile.json`, 2 * 1024 * 1024)
    .then((content) => JSON.parse(content))
    .catch(() => ({}));
  const cacheKey = createHash("sha256").update(JSON.stringify({
    schema: "multi-repository-compile-v2",
    commit: primaryRepository.commitSha ?? profile.repo?.commit ?? null,
    compiler: profile.compiler ?? {},
    compilerOverride,
    toolchains,
  })).digest("hex");
  const cachePath = path.join(runnerRoot, "cache/compile", `${cacheKey}.json`);
  try {
    const cached = JSON.parse(await readFile(cachePath, "utf8"));
    if (cached.schemaVersion === "compiled-artifacts-v1" && Array.isArray(cached.artifacts) && (cached.compiled || cached.artifacts.length > 0)) {
      const result = {
        ...cached,
        artifacts: cached.artifacts.map((artifact) => ({
          ...artifact,
          evidenceSourceId: artifact.evidenceSourceId ?? primaryRepository.evidenceSourceId,
          workspaceKey: artifact.workspaceKey ?? primaryRepository.workspaceKey,
          repoUrl: artifact.repoUrl ?? primaryRepository.repoUrl,
          commitSha: artifact.commitSha ?? primaryRepository.commitSha,
        })),
        cache: { key: cacheKey, hit: true },
      };
      const artifact = await writeArtifact(runId, "matching", "compiled-artifacts.json", result);
      return { result, artifact };
    }
  } catch {
    // A cache miss simply falls through to an isolated compilation.
  }
  const warnings = [];
  let compiled = false;
  const hasNodeModules = await stat(path.join(repoRoot, "node_modules")).then((info) => info.isDirectory()).catch(() => false);

  if (files.some((file) => file.path === "package.json") && !hasNodeModules) {
    try {
      if (files.some((file) => file.path === "yarn.lock")) {
        await command("yarn", ["install", "--frozen-lockfile", "--ignore-scripts", "--non-interactive"], {
          cwd: repoRoot,
          timeoutMs: 12 * 60_000,
          maxOutput: 4 * 1024 * 1024,
        });
      } else if (files.some((file) => file.path === "package-lock.json")) {
        await command("npm", ["ci", "--ignore-scripts", "--no-audit", "--no-fund"], {
          cwd: repoRoot,
          timeoutMs: 12 * 60_000,
          maxOutput: 4 * 1024 * 1024,
        });
      }
    } catch (error) {
      warnings.push(`Dependency installation failed: ${error.message}`);
    }
  }

  if (toolchains.includes("foundry")) {
    try {
      await forgeBuildWithExecutableRepair(repoRoot, compilerOverride);
      compiled = true;
    } catch (error) {
      warnings.push(`Foundry compilation failed: ${error.message}`);
    }
  }

  if (!compiled && toolchains.includes("hardhat")) {
    try {
      const hasLock = files.some((file) => file.path === "package-lock.json");
      const hasPnpm = files.some((file) => file.path === "pnpm-lock.yaml");
      if (hasPnpm) {
        warnings.push("pnpm Hardhat repositories are detected but dependency installation is not enabled in the runner yet");
      } else {
        await command("npm", [hasLock ? "ci" : "install", "--ignore-scripts", "--no-audit", "--no-fund"], {
          cwd: repoRoot,
          timeoutMs: 10 * 60_000,
          maxOutput: 4 * 1024 * 1024,
        });
        await command("npx", ["--no-install", "hardhat", "compile"], {
          cwd: repoRoot,
          timeoutMs: 12 * 60_000,
          maxOutput: 4 * 1024 * 1024,
        });
        compiled = true;
      }
    } catch (error) {
      warnings.push(`Hardhat compilation failed: ${error.message}`);
    }
  }

  const generatedPaths = [
    ...(await walkGenerated(repoRoot, "out")),
    ...(await walkGenerated(repoRoot, "artifacts/contracts")),
    ...(await walkGenerated(repoRoot, "build/contracts")),
  ];
  const artifacts = [];
  for (const artifactPath of generatedPaths) {
    try {
      const value = JSON.parse(await readText(repoRoot, artifactPath, 20 * 1024 * 1024));
      const deployedBytecode = normalizeBytecode(value.deployedBytecode);
      if (!Array.isArray(value.abi) || !deployedBytecode || deployedBytecode === "0x") continue;
      const contractName = contractNameFromArtifact(value, artifactPath);
      const sourceName = value.sourceName ?? value.ast?.absolutePath ?? artifactPath;
      artifacts.push({
        id: `${sourceName}:${contractName}`,
        evidenceSourceId: primaryRepository.evidenceSourceId,
        workspaceKey: primaryRepository.workspaceKey,
        repoUrl: primaryRepository.repoUrl,
        commitSha: primaryRepository.commitSha,
        contractName,
        sourceName,
        artifactPath,
        abi: value.abi,
        bytecode: value.bytecode,
        deployedBytecode: value.deployedBytecode,
        immutableReferences: value.deployedBytecode?.immutableReferences ?? value.immutableReferences ?? {},
        deployedLinkReferences: value.deployedBytecode?.linkReferences ?? value.deployedLinkReferences ?? {},
        methodIdentifiers: value.methodIdentifiers ?? {},
        storageLayout: value.storageLayout ?? null,
      });
      if (artifacts.length >= 2_000) {
        warnings.push("Compiled artifact inventory was capped at 2,000 contracts");
        break;
      }
    } catch {
      // Build-info and cache JSON files are intentionally ignored.
    }
  }
  const result = {
    schemaVersion: "compiled-artifacts-v1",
    compiled,
    toolchains,
    compiler: { ...(profile.compiler ?? {}), ...compilerOverride },
    artifacts,
    warnings,
    cache: { key: cacheKey, hit: false },
  };
  if (compiled || artifacts.length > 0) {
    await mkdir(path.dirname(cachePath), { recursive: true });
    const cacheTemporaryPath = `${cachePath}.tmp-${process.pid}`;
    await writeFile(cacheTemporaryPath, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });
    await rename(cacheTemporaryPath, cachePath);
  }
  const artifact = await writeArtifact(runId, "matching", "compiled-artifacts.json", result);
  return { result, artifact };
}

function signatureFor(abiEntry) {
  return `${abiEntry.name}(${(abiEntry.inputs ?? []).map((input) => input.type).join(",")})`;
}

function normalizeSlitherFindings(slither) {
  return (slither.results?.detectors ?? []).slice(0, 2_000).map((finding, index) => ({
    id: `slither:${index}:${finding.check ?? "finding"}`,
    check: finding.check ?? null,
    impact: finding.impact ?? null,
    confidence: finding.confidence ?? null,
    description: finding.description ?? null,
    elements: (finding.elements ?? []).slice(0, 50).map((element) => ({
      type: element.type ?? null,
      name: element.name ?? null,
      source: element.source_mapping?.filename_relative ?? null,
      lines: element.source_mapping?.lines ?? [],
    })),
    source: "slither",
  }));
}

async function runSlither({ runId, repoUrl, commitSha }) {
  const repoRoot = await ensureRepository({ runId, repoUrl, commitSha });
  const rawPath = path.join(runDirectory(runId), "artifacts", "analysis", "slither-raw.json");
  const warnings = [];
  let completed = false;
  await mkdir(path.dirname(rawPath), { recursive: true });
  try {
    await command("slither", [".", "--json", rawPath], {
      cwd: repoRoot,
      timeoutMs: 12 * 60_000,
      maxOutput: 4 * 1024 * 1024,
    });
    completed = true;
  } catch (error) {
    warnings.push(`Slither did not complete cleanly: ${error.message}`);
  }

  let findings = [];
  try {
    findings = normalizeSlitherFindings(JSON.parse(await readFile(rawPath, "utf8")));
    completed = true;
  } catch {
    if (warnings.length === 0) warnings.push("Slither did not produce readable JSON output");
  }

  const result = {
    schemaVersion: "slither-analysis-v1",
    completed,
    findings,
    warnings,
  };
  const artifact = await writeArtifact(runId, "analysis", "slither-results.json", result);
  return { result, artifact };
}

async function searchRepository(request) {
  const { query, path: relativePath, glob, maxResults = 100, workspaceKey } = request;
  if (typeof query !== "string" || query.length === 0 || query.length > 500) throw new HttpError(400, "Invalid search query");
  const limit = Number(maxResults);
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw new HttpError(400, "maxResults must be from 1 to 200");
  if (glob !== undefined && (typeof glob !== "string" || glob.length === 0 || glob.length > 500)) throw new HttpError(400, "Invalid search glob");
  const repositories = await ensureRepositoryEntries(request);
  const selected = workspaceKey ? repositories.filter((repository) => repository.workspaceKey === workspaceKey) : repositories;
  if (selected.length === 0) throw new HttpError(404, `Repository workspace was not found: ${workspaceKey}`);
  const matches = [];
  for (const repository of selected) {
    const target = relativePath === undefined ? "." : await safeRepositoryPath(repository.root, relativePath);
    const args = ["--json", "--line-number", "--column", "--color", "never", "--max-count", String(limit)];
    if (glob) args.push("--glob", glob);
    args.push("--", query, target);
    const search = await command("rg", args, {
      cwd: repository.root,
      timeoutMs: 60_000,
      maxOutput: 2 * 1024 * 1024,
      allowedExitCodes: [0, 1],
    });
    for (const line of search.stdout.split("\n")) {
      if (!line) continue;
      try {
        const event = JSON.parse(line);
        if (event.type !== "match") continue;
        const absoluteMatchPath = path.resolve(repository.root, event.data.path?.text ?? "");
        const displayedPath = path.relative(repository.root, absoluteMatchPath).split(path.sep).join("/");
        matches.push({
          workspaceKey: repository.workspaceKey,
          repoUrl: repository.repoUrl,
          commitSha: repository.commitSha,
          role: repository.role,
          path: displayedPath,
          qualifiedPath: `${repository.workspaceKey}:${displayedPath}`,
          line: event.data.line_number,
          column: (event.data.submatches?.[0]?.start ?? 0) + 1,
          text: event.data.lines?.text?.replace(/\r?\n$/, "") ?? "",
        });
        if (matches.length >= limit) break;
      } catch {
        // Ignore non-match diagnostic events.
      }
    }
    if (matches.length >= limit) break;
  }
  return { schemaVersion: "repository-search-v2", query, repositoryCount: selected.length, matches, truncated: matches.length >= limit };
}

async function readRepository(request) {
  const { path: relativePath, startLine = 1, maxLines = 200, workspaceKey } = request;
  const firstLine = Number(startLine);
  const limit = Number(maxLines);
  if (!Number.isInteger(firstLine) || firstLine < 1 || firstLine > 10_000_000) throw new HttpError(400, "Invalid startLine");
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new HttpError(400, "maxLines must be from 1 to 500");
  const repositories = await ensureRepositoryEntries(request);
  const repository = workspaceKey
    ? repositories.find((entry) => entry.workspaceKey === workspaceKey)
    : repositories.find((entry) => entry.isPrimary) ?? repositories[0];
  if (!repository) throw new HttpError(404, `Repository workspace was not found: ${workspaceKey ?? "primary"}`);
  const absolutePath = await safeRepositoryPath(repository.root, relativePath);
  const canonicalRoot = await realpath(repository.root);
  const info = await stat(absolutePath);
  if (!info.isFile()) throw new HttpError(400, "Repository path is not a file");
  if (info.size > 2 * 1024 * 1024) throw new HttpError(413, "Repository file exceeds the 2 MB direct-read limit");
  const content = await readFile(absolutePath, "utf8");
  const lines = content.split(/\r?\n/);
  const selected = lines.slice(firstLine - 1, firstLine - 1 + limit);
  return {
    schemaVersion: "repository-read-v2",
    workspaceKey: repository.workspaceKey,
    repoUrl: repository.repoUrl,
    commitSha: repository.commitSha,
    role: repository.role,
    path: path.relative(canonicalRoot, absolutePath).split(path.sep).join("/"),
    startLine: firstLine,
    endLine: firstLine + selected.length - 1,
    totalLines: lines.length,
    content: selected.map((line, index) => `${firstLine + index}: ${line}`).join("\n"),
    truncated: firstLine - 1 + selected.length < lines.length,
  };
}

async function extractFacts({ runId, repoUrl, commitSha, artifactIds }) {
  await ensureRepository({ runId, repoUrl, commitSha });
  const compiled = await readText(runnerRoot, `runs/${runId}/artifacts/matching/compiled-artifacts.json`, 100 * 1024 * 1024)
    .then((content) => JSON.parse(content))
    .catch(async () => (await compileRepository({ runId, repoUrl, commitSha })).result);
  const selected = new Set(Array.isArray(artifactIds) ? artifactIds : []);
  if (selected.size === 0) {
    const result = {
      schemaVersion: "repo-facts-v1",
      functions: [],
      roles: [],
      storageLayouts: [],
      inheritance: [],
      slitherFindings: [],
      warnings: ["No repository artifact was matched to a deployed contract, so deployed fact extraction was skipped"],
    };
    const artifact = await writeArtifact(runId, "facts", "repo-facts.json", result);
    return { result, artifact };
  }
  const artifacts = compiled.artifacts.filter((artifact) => selected.has(artifact.id));
  const functions = [];
  const storageLayouts = [];
  const warnings = [];
  let slitherFindings = [];
  for (const artifact of artifacts) {
    const selectorBySignature = artifact.methodIdentifiers ?? {};
    for (const entry of artifact.abi.filter((item) => item.type === "function")) {
      const signature = signatureFor(entry);
      const selector = selectorBySignature[signature] ? `0x${selectorBySignature[signature].replace(/^0x/, "")}` : null;
      functions.push({
        id: `${artifact.id}:${selector ?? signature}`,
        artifactId: artifact.id,
        contractName: artifact.contractName,
        selector,
        signature,
        stateMutability: entry.stateMutability,
        gating: { kind: "unknown" },
        privilegedCandidate: /^(?:upgrade|grant|revoke|renounce|transferownership|acceptownership|pause|unpause|set|execute|withdraw|sweep|rescue|mint|burn)/i.test(entry.name),
        source: "abi",
      });
    }
    if (artifact.storageLayout) {
      storageLayouts.push({ artifactId: artifact.id, layout: artifact.storageLayout });
    }
  }

  const repoRoot = path.join(runDirectory(runId), "repo");
  const repoFiles = await walk(repoRoot);
  const solidityFiles = repoFiles.filter((file) => file.path.endsWith(".sol") && file.size < 2 * 1024 * 1024).slice(0, 2_000);
  const roles = [];
  const inheritance = [];
  const semanticEvidence = [];
  const modifierByFunction = new Map();
  const selectedContractNames = new Set(artifacts.map((artifact) => artifact.contractName));
  for (const file of solidityFiles) {
    const source = await readText(repoRoot, file.path, 2 * 1024 * 1024);
    if (semanticEvidence.length < 40 && ([...selectedContractNames].some((name) => source.includes(`contract ${name}`)) || /(?:test|script|deploy)/i.test(file.path))) {
      const lines = source.split("\n");
      const excerpts = lines
        .map((line, index) => ({ line: index + 1, text: line.trim() }))
        .filter((entry) => entry.text && /(?:^\/\/\/|^\/\*\*|@notice|@dev|\bonlyRole\b|\bonlyOwner\b|\bfunction\b|\bgrantRole\b|\btransferOwnership\b|\bupgrade)/.test(entry.text))
        .slice(0, 160);
      if (excerpts.length) semanticEvidence.push({ path: file.path, excerpts });
    }
    for (const match of source.matchAll(/\b(?:contract|abstract\s+contract)\s+([A-Za-z_$][\w$]*)\s+is\s+([^\{]+)/g)) {
      inheritance.push({ contractName: match[1], bases: match[2].split(",").map((name) => name.trim().split(/\s+/)[0]).filter(Boolean), source: file.path });
    }
    for (const match of source.matchAll(/\bbytes32\s+(?:public|private|internal)?\s*(?:constant\s+)?([A-Z][A-Z0-9_]*ROLE)\s*=\s*([^;]+);/g)) {
      const literal = match[2].match(/0x[a-fA-F0-9]{64}/)?.[0] ?? null;
      roles.push({ id: literal ?? `symbol:${match[1]}`, label: match[1], value: literal, definedIn: file.path, expression: match[2].trim(), source: "source" });
    }
    for (const match of source.matchAll(/function\s+([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*([^\{;]*)/g)) {
      const gate = match[2].match(/\bonlyOwner\b/) ? { kind: "owner" } : (() => {
        const role = match[2].match(/\bonlyRole\s*\(([^)]+)\)/);
        return role ? { kind: "role", role: role[1].trim() } : null;
      })();
      if (gate) modifierByFunction.set(match[1], gate);
    }
  }
  for (const fn of functions) {
    const name = fn.signature.split("(")[0];
    if (modifierByFunction.has(name)) fn.gating = modifierByFunction.get(name);
  }
  for (const role of roles) {
    const roleName = role.expression.match(/keccak256\s*\(\s*["']([^"']+)["']\s*\)/)?.[1];
    if (roleName) {
      try {
        const value = (await command("cast", ["keccak", roleName], { timeoutMs: 10_000, maxOutput: 4_096 })).stdout.trim().toLowerCase();
        if (/^0x[0-9a-f]{64}$/.test(value)) {
          role.id = value;
          role.value = value;
        }
      } catch {
        // The symbolic role remains useful if hashing is unavailable.
      }
    }
  }

  const slither = await runSlither({ runId, repoUrl, commitSha });
  slitherFindings = slither.result.findings;
  warnings.push(...slither.result.warnings);

  const result = {
    schemaVersion: "repo-facts-v1",
    functions,
    roles: [...new Map(roles.map((role) => [`${role.id}:${role.definedIn}`, role])).values()],
    storageLayouts,
    inheritance,
    slitherFindings,
    semanticEvidence,
    warnings,
  };
  const artifact = await writeArtifact(runId, "facts", "repo-facts.json", result);
  return { result, artifact };
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host ?? "localhost"}`);
  try {
    if (request.method === "GET" && url.pathname === "/health") {
      sendJson(response, 200, { ok: true });
      return;
    }
    requireRunner(request);
    if (request.method === "POST" && url.pathname === "/tasks/intake") {
      sendJson(response, 200, await intake(await readJson(request)));
      return;
    }
    if (request.method === "POST" && url.pathname === "/tasks/extraction") {
      sendJson(response, 200, await extractCandidates(await readJson(request)));
      return;
    }
    if (request.method === "POST" && url.pathname === "/tasks/compile") {
      sendJson(response, 200, await compileRepository(await readJson(request)));
      return;
    }
    if (request.method === "POST" && url.pathname === "/tasks/facts") {
      sendJson(response, 200, await extractFacts(await readJson(request)));
      return;
    }
    if (request.method === "POST" && url.pathname === "/capabilities/repository/search") {
      sendJson(response, 200, await searchRepository(await readJson(request)));
      return;
    }
    if (request.method === "POST" && url.pathname === "/capabilities/repository/read") {
      sendJson(response, 200, await readRepository(await readJson(request)));
      return;
    }
    if (request.method === "POST" && url.pathname === "/capabilities/analysis/slither") {
      sendJson(response, 200, await runSlither(await readJson(request)));
      return;
    }
    throw new HttpError(404, "Not found");
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 500;
    console.error(error);
    sendJson(response, status, { error: status === 500 ? error.message || "Runner task failed" : error.message });
  }
});

server.listen(port, "0.0.0.0", () => {
  console.log(`Qwatch repository runner listening on http://0.0.0.0:${port}`);
});
