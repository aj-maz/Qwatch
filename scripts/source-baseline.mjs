import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const WORLD_ID = "qwatch.world.source-baseline@1";
const SCHEMA_VERSION = "qwatch-source-baseline-v1";
const INTERNAL_CAPABILITY_ALIASES = ["deployment_extract", "repository_facts", "workspace_intake"];
const DEFAULT_REPOSITORY_ROOT = fileURLToPath(new URL("..", import.meta.url));

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .filter((key) => value[key] !== undefined)
      .map((key) => [key, canonicalize(value[key])]),
  );
}

function canonicalJson(value, { pretty = false } = {}) {
  return `${JSON.stringify(canonicalize(value), null, pretty ? 2 : undefined)}${pretty ? "\n" : ""}`;
}

function git(repositoryRoot, args, options = {}) {
  return execFileSync("git", args, {
    cwd: repositoryRoot,
    encoding: options.encoding ?? "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", options.allowFailure ? "ignore" : "pipe"],
  });
}

function trackedTree(repositoryRoot, commit) {
  const output = git(repositoryRoot, ["ls-tree", "-r", "-z", commit], { encoding: "buffer" });
  return output
    .toString("utf8")
    .split("\0")
    .filter(Boolean)
    .map((entry) => {
      const match = entry.match(/^(\d+) (\w+) ([0-9a-f]+)\t(.+)$/);
      if (!match || match[2] !== "blob") throw new Error(`Unsupported Git tree entry: ${entry}`);
      return { mode: match[1], type: match[2], gitBlobSha: match[3], path: match[4] };
    })
    .sort((left, right) => left.path.localeCompare(right.path));
}

function categoriesFor(sourcePath) {
  const categories = ["source"];
  if (sourcePath === "compose.yaml") categories.push("compose-source");
  if (/^convex\/[^/]+\.ts$/.test(sourcePath)) categories.push("convex-function-bundle");
  if (sourcePath === "convex/schema.ts") categories.push("convex-schema");
  if (sourcePath === "dashboard/catalog.json") categories.push("dashboard-catalog");
  if (["dao-orchestrator/src/capabilities.mjs", "agent-api/src/dao-tools-mcp.mjs"].includes(sourcePath)) {
    categories.push("capability-definitions");
  }
  if (/^agent-api\/src\/.*\.mjs$/.test(sourcePath) || sourcePath === "dao-orchestrator/src/phases.mjs") {
    categories.push("agent-profile-source");
  }
  if (["dao-orchestrator/src/lib.mjs", "dao-orchestrator/src/server.mjs", "dao-orchestrator/src/phases.mjs", "convex/daoRuns.ts"].includes(sourcePath)) {
    categories.push("workflow-recipe-source");
  }
  if (/^src\//.test(sourcePath)) categories.push("compatibility-ui-source");
  if (/(?:^|\/)(?:Dockerfile|package(?:-lock)?\.json)$/.test(sourcePath)) categories.push("service-build-source");
  return categories.sort();
}

function mediaTypeFor(sourcePath) {
  if (sourcePath.endsWith(".json")) return "application/json";
  if (sourcePath.endsWith(".md")) return "text/markdown";
  if (sourcePath.endsWith(".yaml") || sourcePath.endsWith(".yml")) return "application/yaml";
  if (sourcePath.endsWith(".css")) return "text/css";
  if (/\.(?:js|mjs|ts|tsx)$/.test(sourcePath)) return "text/javascript";
  return "application/octet-stream";
}

async function publishObject(objectsDirectory, content) {
  const byteHash = sha256(content);
  const target = path.join(objectsDirectory, byteHash);
  await mkdir(objectsDirectory, { recursive: true });
  try {
    await writeFile(target, content, { flag: "wx", mode: 0o644 });
  } catch (error) {
    if (error?.code !== "EEXIST") throw error;
    const existing = await readFile(target);
    if (!existing.equals(content)) throw new Error(`Object collision for ${byteHash}`);
  }
  return { objectId: `sha256:${byteHash}`, byteHash, size: content.length };
}

function committedText(sourceByPath, sourcePath) {
  const value = sourceByPath.get(sourcePath);
  if (!value) throw new Error(`Required baseline source is missing: ${sourcePath}`);
  return value.toString("utf8");
}

function extractArrayStrings(source, declaration) {
  const start = source.indexOf(declaration);
  if (start < 0) throw new Error(`Missing declaration: ${declaration}`);
  const open = source.indexOf("[", start);
  const close = source.indexOf("];", open);
  if (open < 0 || close < 0) throw new Error(`Malformed declaration: ${declaration}`);
  return [...source.slice(open, close).matchAll(/["']([^"']+)["']/g)].map((match) => match[1]);
}

function extractInventories(sourceByPath) {
  const schemaSource = committedText(sourceByPath, "convex/schema.ts");
  const tables = [...schemaSource.matchAll(/^\s{2}([A-Za-z][A-Za-z0-9]*):\s*defineTable\s*\(/gm)]
    .map((match) => match[1])
    .sort();

  const convexFunctions = [];
  for (const [sourcePath, content] of sourceByPath) {
    if (!/^convex\/[^/]+\.ts$/.test(sourcePath) || sourcePath === "convex/schema.ts") continue;
    const source = content.toString("utf8");
    for (const match of source.matchAll(/export const\s+([A-Za-z][A-Za-z0-9]*)\s*=\s*(query|mutation|internalQuery|internalMutation|action|internalAction)\s*\(/g)) {
      convexFunctions.push({ module: sourcePath.slice("convex/".length, -".ts".length), name: match[1], kind: match[2] });
    }
  }
  convexFunctions.sort((left, right) => `${left.module}:${left.name}`.localeCompare(`${right.module}:${right.name}`));

  const capabilitySource = committedText(sourceByPath, "dao-orchestrator/src/capabilities.mjs");
  const capabilityStart = capabilitySource.indexOf("export const CAPABILITY_DEFINITIONS");
  const capabilityEnd = capabilitySource.indexOf("\n];", capabilityStart);
  if (capabilityStart < 0 || capabilityEnd < 0) throw new Error("Capability definitions are malformed");
  const capabilities = [...capabilitySource.slice(capabilityStart, capabilityEnd).matchAll(/\bname:\s*["']([^"']+)["']/g)]
    .map((match) => match[1]);
  const switchAliases = [...capabilitySource.matchAll(/case\s+["']([^"']+)["']\s*:/g)].map((match) => match[1]);
  const internalCapabilityAliases = [...new Set(switchAliases.filter((name) => !capabilities.includes(name)))].sort();
  if (canonicalJson(internalCapabilityAliases) !== canonicalJson(INTERNAL_CAPABILITY_ALIASES)) {
    throw new Error(`Internal capability aliases changed: ${internalCapabilityAliases.join(", ")}`);
  }

  const phaseOrder = extractArrayStrings(committedText(sourceByPath, "dao-orchestrator/src/lib.mjs"), "export const PHASES");
  const dashboard = JSON.parse(committedText(sourceByPath, "dashboard/catalog.json"));
  const dashboardCatalog = {
    schemaVersion: dashboard.schemaVersion,
    catalogVersion: dashboard.catalogVersion,
    components: (dashboard.components ?? []).map((entry) => entry.id).sort(),
    datasets: (dashboard.datasets ?? []).map((entry) => entry.id).sort(),
    feedbackCapabilities: (dashboard.feedbackCapabilities ?? [])
      .map((entry) => `${entry.id}@${entry.version}`)
      .sort(),
  };
  const agentProfileSources = [...sourceByPath.keys()]
    .filter((sourcePath) => categoriesFor(sourcePath).includes("agent-profile-source"))
    .sort();

  return {
    convex: { tables, functions: convexFunctions },
    capabilities: { publicAliases: capabilities, internalAliases: internalCapabilityAliases },
    dashboardCatalog,
    phaseOrder,
    agentProfileSources,
  };
}

function normalizeCompose(value, repositoryRoot) {
  if (Array.isArray(value)) return value.map((entry) => normalizeCompose(entry, repositoryRoot));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, normalizeCompose(entry, repositoryRoot)]));
  }
  if (typeof value !== "string") return value;
  if (value === repositoryRoot) return ".";
  if (value.startsWith(`${repositoryRoot}${path.sep}`)) return `.${value.slice(repositoryRoot.length)}`;
  return value;
}

function resolvedCompose(repositoryRoot, committedCompose) {
  const workingCompose = execFileSync("git", ["show", "HEAD:compose.yaml"], {
    cwd: repositoryRoot,
    encoding: "buffer",
  });
  if (!workingCompose.equals(committedCompose)) throw new Error("The requested source commit is not HEAD; Compose resolution requires the checked-out commit");
  const worktreeCompose = execFileSync("git", ["hash-object", "compose.yaml"], { cwd: repositoryRoot, encoding: "utf8" }).trim();
  const headCompose = execFileSync("git", ["rev-parse", "HEAD:compose.yaml"], { cwd: repositoryRoot, encoding: "utf8" }).trim();
  if (worktreeCompose !== headCompose) throw new Error("compose.yaml differs from HEAD; commit or restore it before capture");

  const composeEnvironment = {
    ...process.env,
    GITHUB_TOKEN: "",
    MAX_CONCURRENT_RUNS: "4",
    QWATCH_CONTEXT_TURN_LIMIT: "8",
    QWATCH_WEB_SEARCH_ENABLED: "true",
    RPC_DISCOVERY_ENABLED: "true",
    RPC_URLS_JSON: "{}",
  };
  const output = execFileSync(
    "docker",
    ["compose", "--project-directory", repositoryRoot, "-f", path.join(repositoryRoot, "compose.yaml"), "config", "--format", "json"],
    { cwd: repositoryRoot, env: composeEnvironment, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 },
  );
  return normalizeCompose(JSON.parse(output), repositoryRoot);
}

function imageInventory(compose) {
  return Object.entries(compose.services ?? {})
    .map(([service, definition]) => {
      const reference = definition.image ?? (definition.build ? `${compose.name ?? "qwatch"}-${service}` : null);
      const digestMatch = reference?.match(/@sha256:([0-9a-f]{64})$/i);
      return {
        service,
        reference,
        configuredDigest: digestMatch ? `sha256:${digestMatch[1].toLowerCase()}` : null,
        source: definition.image ? "image" : "build",
      };
    })
    .sort((left, right) => left.service.localeCompare(right.service));
}

function inspectImage(reference) {
  if (!reference) return { status: "not_configured" };
  try {
    const output = execFileSync("docker", ["image", "inspect", reference], {
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const [image] = JSON.parse(output);
    return {
      status: "available",
      imageId: typeof image?.Id === "string" ? image.Id : null,
      repoDigests: Array.isArray(image?.RepoDigests) ? [...image.RepoDigests].sort() : [],
      platform: image ? { architecture: image.Architecture ?? null, os: image.Os ?? null } : null,
    };
  } catch {
    return { status: "unavailable" };
  }
}

async function writeJson(target, value) {
  await mkdir(path.dirname(target), { recursive: true });
  const temporary = `${target}.tmp-${process.pid}`;
  await writeFile(temporary, canonicalJson(value, { pretty: true }), { mode: 0o644 });
  await rename(temporary, target);
}

export async function captureSourceBaseline({
  repositoryRoot = DEFAULT_REPOSITORY_ROOT,
  outputDirectory = path.join(repositoryRoot, "baseline", WORLD_ID),
  commit = "HEAD",
  observeImages = false,
} = {}) {
  repositoryRoot = path.resolve(repositoryRoot);
  outputDirectory = path.resolve(outputDirectory);
  const sourceCommit = git(repositoryRoot, ["rev-parse", `${commit}^{commit}`]).trim();
  const gitTree = git(repositoryRoot, ["rev-parse", `${sourceCommit}^{tree}`]).trim();
  const tree = trackedTree(repositoryRoot, sourceCommit);
  const objectsDirectory = path.join(outputDirectory, "objects", "sha256");
  const sourceByPath = new Map();
  const objects = [];

  for (const entry of tree) {
    const content = git(repositoryRoot, ["show", `${sourceCommit}:${entry.path}`], { encoding: "buffer" });
    sourceByPath.set(entry.path, content);
    const object = await publishObject(objectsDirectory, content);
    objects.push({
      ...object,
      logicalPath: entry.path,
      mediaType: mediaTypeFor(entry.path),
      categories: categoriesFor(entry.path),
      gitMode: entry.mode,
      gitBlobSha: entry.gitBlobSha,
    });
  }

  const compose = resolvedCompose(repositoryRoot, sourceByPath.get("compose.yaml"));
  const composeBytes = Buffer.from(canonicalJson(compose, { pretty: true }));
  const composeObject = await publishObject(objectsDirectory, composeBytes);
  objects.push({
    ...composeObject,
    logicalPath: "@generated/compose.resolved.json",
    mediaType: "application/json",
    categories: ["compose-resolved"],
  });
  objects.sort((left, right) => left.logicalPath.localeCompare(right.logicalPath));

  const images = imageInventory(compose);
  const payload = {
    schemaVersion: SCHEMA_VERSION,
    worldId: WORLD_ID,
    sourceCommit,
    gitTree,
    composeObjectId: composeObject.objectId,
    objects,
    inventories: {
      ...extractInventories(sourceByPath),
      images,
    },
  };
  const bundleHash = sha256(canonicalJson(payload));
  const manifest = { ...payload, bundleHash: `sha256:${bundleHash}` };
  const observations = {
    schemaVersion: "qwatch-source-baseline-runtime-observations-v1",
    worldId: WORLD_ID,
    sourceCommit,
    includedInBundleHash: false,
    imageInspectionRequested: observeImages,
    images: images.map((image) => ({
      service: image.service,
      reference: image.reference,
      observation: observeImages ? inspectImage(image.reference) : { status: "not_observed" },
    })),
  };

  await writeJson(path.join(outputDirectory, "compose.resolved.json"), compose);
  await writeJson(path.join(outputDirectory, "manifest.json"), manifest);
  await writeJson(path.join(outputDirectory, "runtime-observations.json"), observations);
  return { outputDirectory, manifest, observations };
}

export async function verifySourceBaseline(outputDirectory) {
  outputDirectory = path.resolve(outputDirectory);
  const manifest = JSON.parse(await readFile(path.join(outputDirectory, "manifest.json"), "utf8"));
  const { bundleHash, ...payload } = manifest;
  const expectedBundleHash = `sha256:${sha256(canonicalJson(payload))}`;
  if (bundleHash !== expectedBundleHash) throw new Error(`Bundle hash mismatch: expected ${expectedBundleHash}, received ${bundleHash}`);
  for (const object of manifest.objects ?? []) {
    const content = await readFile(path.join(outputDirectory, "objects", "sha256", object.byteHash));
    if (content.length !== object.size) throw new Error(`Object size mismatch: ${object.logicalPath}`);
    if (sha256(content) !== object.byteHash) throw new Error(`Object hash mismatch: ${object.logicalPath}`);
  }
  const composeBytes = await readFile(path.join(outputDirectory, "compose.resolved.json"));
  const composeHash = sha256(composeBytes);
  if (manifest.composeObjectId !== `sha256:${composeHash}`) throw new Error("Resolved Compose object does not match the manifest");
  return { bundleHash, objectCount: manifest.objects.length, sourceCommit: manifest.sourceCommit, worldId: manifest.worldId };
}

function optionValue(args, name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

async function main() {
  const [command = "capture", ...args] = process.argv.slice(2);
  if (command === "capture") {
    const output = optionValue(args, "--output");
    const result = await captureSourceBaseline({
      outputDirectory: output ? path.resolve(output) : undefined,
      commit: optionValue(args, "--commit") ?? "HEAD",
      observeImages: args.includes("--observe-images"),
    });
    process.stdout.write(`${canonicalJson({
      bundleHash: result.manifest.bundleHash,
      objectCount: result.manifest.objects.length,
      outputDirectory: result.outputDirectory,
      sourceCommit: result.manifest.sourceCommit,
      worldId: result.manifest.worldId,
    }, { pretty: true })}`);
    return;
  }
  if (command === "verify") {
    const target = args[0] ? path.resolve(args[0]) : path.join(DEFAULT_REPOSITORY_ROOT, "baseline", WORLD_ID);
    process.stdout.write(canonicalJson(await verifySourceBaseline(target), { pretty: true }));
    return;
  }
  throw new Error(`Unknown command: ${command}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write(`${error.stack ?? error.message}\n`);
    process.exitCode = 1;
  });
}
