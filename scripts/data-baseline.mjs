import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  chmod,
  lstat,
  mkdir,
  readFile,
  readdir,
  readlink,
  rename,
  symlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const EXPECTED_TABLES = [
  "daos",
  "evidenceSources",
  "daoRuns",
  "runEvidenceSources",
  "runPhases",
  "runEvents",
  "artifacts",
  "manifests",
  "graphSnapshots",
  "graphNodes",
  "graphEdges",
  "graphUncertainties",
  "graphJobs",
  "dashboards",
  "adminInputRequests",
  "adminFeedbackEvents",
  "learningProposals",
  "daoLearnings",
  "conversations",
  "rpcProviders",
  "rpcSecretStaging",
  "messages",
];

const REFERENCE_FIELDS = {
  daos: { latestRunId: "daoRuns", latestManifestId: "manifests", activeGraphSnapshotId: "graphSnapshots" },
  evidenceSources: { daoId: "daos" },
  daoRuns: { daoId: "daos", parentRunId: "daoRuns" },
  runEvidenceSources: { daoId: "daos", runId: "daoRuns", evidenceSourceId: "evidenceSources" },
  runPhases: { runId: "daoRuns", outputArtifactId: "artifacts" },
  runEvents: { runId: "daoRuns" },
  artifacts: { runId: "daoRuns" },
  manifests: { daoId: "daos", runId: "daoRuns" },
  graphSnapshots: { daoId: "daos", runId: "daoRuns", parentSnapshotId: "graphSnapshots" },
  graphNodes: { daoId: "daos", runId: "daoRuns", snapshotId: "graphSnapshots" },
  graphEdges: { daoId: "daos", runId: "daoRuns", snapshotId: "graphSnapshots" },
  graphUncertainties: { daoId: "daos", runId: "daoRuns", snapshotId: "graphSnapshots" },
  graphJobs: { daoId: "daos", runId: "daoRuns" },
  dashboards: { daoId: "daos", runId: "daoRuns", conversationId: "conversations" },
  adminInputRequests: {
    daoId: "daos",
    runId: "daoRuns",
    dashboardId: "dashboards",
    answeredByFeedbackId: "adminFeedbackEvents",
  },
  adminFeedbackEvents: { daoId: "daos", runId: "daoRuns", dashboardId: "dashboards", requestId: "adminInputRequests" },
  learningProposals: { daoId: "daos", runId: "daoRuns", dashboardId: "dashboards", sourceFeedbackIds: "adminFeedbackEvents[]" },
  daoLearnings: { daoId: "daos", sourceProposalId: "learningProposals" },
  conversations: { daoId: "daos", runId: "daoRuns", graphSnapshotId: "graphSnapshots" },
  rpcProviders: { daoId: "daos" },
  rpcSecretStaging: { conversationId: "conversations", daoId: "daos" },
  messages: { conversationId: "conversations", daoId: "daos", runId: "daoRuns", graphSnapshotId: "graphSnapshots" },
};

const DEFAULT_REPOSITORY_ROOT = fileURLToPath(new URL("..", import.meta.url));

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalize(value[key])]));
}

function canonicalJson(value, pretty = false) {
  return `${JSON.stringify(canonicalize(value), null, pretty ? 2 : undefined)}${pretty ? "\n" : ""}`;
}

async function writeJson(target, value) {
  await mkdir(path.dirname(target), { recursive: true });
  const temporary = `${target}.tmp-${process.pid}`;
  await writeFile(temporary, canonicalJson(value, true), { mode: 0o600 });
  await rename(temporary, target);
}

function safeRelativePath(value, label = "relative path") {
  if (typeof value !== "string" || value.length === 0 || path.isAbsolute(value)) throw new Error(`Invalid ${label}: ${value}`);
  const normalized = path.normalize(value);
  if (normalized === ".." || normalized.startsWith(`..${path.sep}`)) throw new Error(`${label} escapes its root: ${value}`);
  return normalized.split(path.sep).join("/");
}

export async function writeConvexExport({ tables, goldenSelection }, outputDirectory) {
  await mkdir(outputDirectory, { recursive: true });
  for (const table of EXPECTED_TABLES) {
    const documents = tables[table] ?? [];
    const directory = path.join(outputDirectory, table);
    await mkdir(directory, { recursive: true });
    const content = documents.map((document) => JSON.stringify(document)).join("\n");
    await writeFile(path.join(directory, "documents.jsonl"), `${content}${content ? "\n" : ""}`, { mode: 0o600 });
  }
  if (goldenSelection) await writeJson(path.join(outputDirectory, "golden-selection.json"), goldenSelection);
}

export async function readConvexExport(exportDirectory) {
  const tables = {};
  const ids = new Map();
  for (const table of EXPECTED_TABLES) {
    const target = path.join(exportDirectory, table, "documents.jsonl");
    let content;
    try {
      content = await readFile(target, "utf8");
    } catch (error) {
      if (error?.code === "ENOENT") throw new Error(`Convex export is missing ${table}/documents.jsonl`);
      throw error;
    }
    const documents = [];
    for (const [index, line] of content.split(/\r?\n/).entries()) {
      if (!line.trim()) continue;
      let document;
      try {
        document = JSON.parse(line);
      } catch {
        throw new Error(`Invalid JSON in ${table}/documents.jsonl line ${index + 1}`);
      }
      if (!document || typeof document !== "object" || Array.isArray(document)) throw new Error(`Invalid document in ${table} line ${index + 1}`);
      if (typeof document._id !== "string" || document._id.length === 0) throw new Error(`Missing _id in ${table} line ${index + 1}`);
      if (!Number.isFinite(document._creationTime)) throw new Error(`Missing _creationTime for ${table}:${document._id}`);
      if (ids.has(document._id)) throw new Error(`Duplicate logical ID ${document._id} in ${table} and ${ids.get(document._id).table}`);
      ids.set(document._id, { table, document });
      documents.push(document);
    }
    tables[table] = documents;
  }
  return { tables, ids };
}

function validateReferences(dataset) {
  const references = [];
  for (const [table, rules] of Object.entries(REFERENCE_FIELDS)) {
    for (const document of dataset.tables[table]) {
      for (const [field, targetShape] of Object.entries(rules)) {
        const targetTable = targetShape.replace(/\[\]$/, "");
        const values = targetShape.endsWith("[]") ? document[field] ?? [] : [document[field]];
        if (!Array.isArray(values)) throw new Error(`${table}:${document._id}.${field} must be an array`);
        for (const value of values) {
          if (value === undefined || value === null) continue;
          const target = dataset.ids.get(value);
          if (!target || target.table !== targetTable) {
            throw new Error(`Broken reference ${table}:${document._id}.${field} -> ${targetTable}:${value}`);
          }
          references.push({ table, id: document._id, field, targetTable, targetId: value });
        }
      }
    }
  }
  return references;
}

async function validateArtifacts(dataset, artifactRoot) {
  if (!artifactRoot) {
    return dataset.tables.artifacts.map((artifact) => ({
      artifactId: artifact._id,
      relativePath: safeRelativePath(artifact.relativePath, "artifact path"),
      status: "not_checked",
    }));
  }
  const root = path.resolve(artifactRoot);
  const results = [];
  for (const artifact of dataset.tables.artifacts) {
    const relativePath = safeRelativePath(artifact.relativePath, "artifact path");
    const target = path.resolve(root, relativePath);
    if (target !== root && !target.startsWith(`${root}${path.sep}`)) throw new Error(`Artifact path escapes root: ${artifact.relativePath}`);
    try {
      const content = await readFile(target);
      const actualHash = sha256(content);
      const status = content.length !== artifact.size
        ? "size_mismatch"
        : actualHash !== artifact.contentHash
          ? "hash_mismatch"
          : "verified";
      results.push({ artifactId: artifact._id, relativePath, status, actualHash, actualSize: content.length });
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
      results.push({ artifactId: artifact._id, relativePath, status: "missing" });
    }
  }
  return results;
}

async function readGoldenSelection(exportDirectory, goldenSelectionPath) {
  const target = goldenSelectionPath ?? path.join(exportDirectory, "golden-selection.json");
  try {
    return JSON.parse(await readFile(target, "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

function validateGoldenSelection(selection, dataset) {
  if (!selection) return [];
  if (selection.schemaVersion !== "qwatch-golden-selection-v1" || !Array.isArray(selection.selections)) {
    throw new Error("Golden selection must use qwatch-golden-selection-v1");
  }
  const scenarios = new Set();
  return selection.selections.map((entry) => {
    if (!entry || typeof entry.scenario !== "string" || typeof entry.table !== "string" || typeof entry.id !== "string") {
      throw new Error("Invalid golden selection entry");
    }
    if (scenarios.has(entry.scenario)) throw new Error(`Duplicate golden scenario: ${entry.scenario}`);
    scenarios.add(entry.scenario);
    const target = dataset.ids.get(entry.id);
    if (!target || target.table !== entry.table) throw new Error(`Golden selection does not resolve: ${entry.scenario}`);
    return entry;
  });
}

export async function verifyConvexExport({ exportDirectory, artifactRoot, goldenSelectionPath, strictArtifacts = true }) {
  const dataset = await readConvexExport(exportDirectory);
  const references = validateReferences(dataset);
  const artifacts = await validateArtifacts(dataset, artifactRoot);
  const artifactFailures = artifacts.filter((artifact) => artifact.status !== "verified");
  if (strictArtifacts && artifactFailures.length) {
    throw new Error(`Artifact verification failed: ${artifactFailures.map((entry) => `${entry.artifactId}:${entry.status}`).join(", ")}`);
  }
  const goldenSelection = validateGoldenSelection(await readGoldenSelection(exportDirectory, goldenSelectionPath), dataset);
  const tableCounts = Object.fromEntries(EXPECTED_TABLES.map((table) => [table, dataset.tables[table].length]));
  const ordering = Object.fromEntries(EXPECTED_TABLES.map((table) => [table, dataset.tables[table].map((document) => document._id)]));
  return {
    schemaVersion: "qwatch-convex-export-verification-v1",
    tableCounts,
    totalDocuments: Object.values(tableCounts).reduce((total, count) => total + count, 0),
    referenceCount: references.length,
    artifactChecks: artifacts,
    goldenSelection,
    orderingHash: `sha256:${sha256(canonicalJson(ordering))}`,
  };
}

async function walkFilesystem(root, relativeDirectory = "") {
  const entries = [];
  const absoluteDirectory = path.join(root, relativeDirectory);
  const children = await readdir(absoluteDirectory, { withFileTypes: true });
  children.sort((left, right) => left.name.localeCompare(right.name));
  for (const child of children) {
    const relativePath = safeRelativePath(path.join(relativeDirectory, child.name), "snapshot path");
    const absolutePath = path.join(root, relativePath);
    const info = await lstat(absolutePath);
    const mode = info.mode & 0o777;
    if (child.isDirectory()) {
      entries.push({ path: relativePath, type: "directory", mode });
      entries.push(...await walkFilesystem(root, relativePath));
    } else if (child.isFile()) {
      const content = await readFile(absolutePath);
      entries.push({ path: relativePath, type: "file", mode, size: content.length, byteHash: sha256(content), content });
    } else if (child.isSymbolicLink()) {
      const target = await readlink(absolutePath);
      if (path.isAbsolute(target)) throw new Error(`Absolute symlink is not portable: ${relativePath}`);
      const resolvedTarget = path.resolve(path.dirname(absolutePath), target);
      if (resolvedTarget !== root && !resolvedTarget.startsWith(`${root}${path.sep}`)) throw new Error(`Symlink escapes snapshot root: ${relativePath}`);
      entries.push({ path: relativePath, type: "symlink", mode, target });
    } else {
      throw new Error(`Unsupported filesystem entry: ${relativePath}`);
    }
  }
  return entries;
}

async function publishSnapshotObject(objectsDirectory, entry) {
  const target = path.join(objectsDirectory, entry.byteHash);
  await mkdir(objectsDirectory, { recursive: true });
  try {
    await writeFile(target, entry.content, { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (error?.code !== "EEXIST") throw error;
    if (sha256(await readFile(target)) !== entry.byteHash) throw new Error(`Snapshot object collision: ${entry.byteHash}`);
  }
}

export async function captureFilesystemSnapshot({ sourceDirectory, outputDirectory, label, capturedAt = null }) {
  const sourceRoot = path.resolve(sourceDirectory);
  const entriesWithContent = await walkFilesystem(sourceRoot);
  const objectsDirectory = path.join(outputDirectory, "objects", "sha256");
  for (const entry of entriesWithContent) if (entry.type === "file") await publishSnapshotObject(objectsDirectory, entry);
  const entries = entriesWithContent.map(({ content, ...entry }) => entry);
  const payload = {
    schemaVersion: "qwatch-filesystem-snapshot-v1",
    label,
    capturedAt,
    entries,
  };
  const manifest = { ...payload, snapshotHash: `sha256:${sha256(canonicalJson(payload))}` };
  await writeJson(path.join(outputDirectory, "manifest.json"), manifest);
  return manifest;
}

export async function verifyFilesystemSnapshot(snapshotDirectory) {
  const manifest = JSON.parse(await readFile(path.join(snapshotDirectory, "manifest.json"), "utf8"));
  const { snapshotHash, ...payload } = manifest;
  const expected = `sha256:${sha256(canonicalJson(payload))}`;
  if (snapshotHash !== expected) throw new Error(`Snapshot manifest hash mismatch: ${snapshotHash}`);
  for (const entry of manifest.entries) {
    safeRelativePath(entry.path, "snapshot path");
    if (entry.type !== "file") continue;
    const content = await readFile(path.join(snapshotDirectory, "objects", "sha256", entry.byteHash));
    if (content.length !== entry.size || sha256(content) !== entry.byteHash) throw new Error(`Snapshot object mismatch: ${entry.path}`);
  }
  return { snapshotHash, entryCount: manifest.entries.length, fileCount: manifest.entries.filter((entry) => entry.type === "file").length };
}

async function ensureEmptyTarget(targetDirectory) {
  try {
    const info = await lstat(targetDirectory);
    if (!info.isDirectory()) throw new Error(`Restore target is not a directory: ${targetDirectory}`);
    if ((await readdir(targetDirectory)).length) throw new Error(`Restore target is not empty: ${targetDirectory}`);
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
    await mkdir(targetDirectory, { recursive: false, mode: 0o700 });
  }
}

export async function verifyRestoredFilesystem(snapshotDirectory, targetDirectory) {
  const manifest = JSON.parse(await readFile(path.join(snapshotDirectory, "manifest.json"), "utf8"));
  const actualEntries = (await walkFilesystem(path.resolve(targetDirectory))).map(({ content, ...entry }) => entry);
  if (canonicalJson(actualEntries) !== canonicalJson(manifest.entries)) throw new Error("Restored filesystem differs from snapshot manifest");
  return { snapshotHash: manifest.snapshotHash, entryCount: actualEntries.length };
}

export async function restoreFilesystemSnapshot({ snapshotDirectory, targetDirectory }) {
  await verifyFilesystemSnapshot(snapshotDirectory);
  await ensureEmptyTarget(targetDirectory);
  const manifest = JSON.parse(await readFile(path.join(snapshotDirectory, "manifest.json"), "utf8"));
  const directories = manifest.entries.filter((entry) => entry.type === "directory").sort((left, right) => left.path.split("/").length - right.path.split("/").length);
  for (const entry of directories) {
    const target = path.join(targetDirectory, entry.path);
    await mkdir(target, { recursive: true, mode: 0o700 });
  }
  for (const entry of manifest.entries.filter((candidate) => candidate.type === "file")) {
    const content = await readFile(path.join(snapshotDirectory, "objects", "sha256", entry.byteHash));
    const target = path.join(targetDirectory, entry.path);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content, { flag: "wx", mode: entry.mode });
    await chmod(target, entry.mode);
  }
  for (const entry of manifest.entries.filter((candidate) => candidate.type === "symlink")) {
    const target = path.join(targetDirectory, entry.path);
    await mkdir(path.dirname(target), { recursive: true });
    await symlink(entry.target, target);
  }
  for (const entry of [...directories].reverse()) await chmod(path.join(targetDirectory, entry.path), entry.mode);
  return await verifyRestoredFilesystem(snapshotDirectory, targetDirectory);
}

export function createLiveCapturePlan({ repositoryRoot = DEFAULT_REPOSITORY_ROOT, outputRoot = "runtime-baseline" } = {}) {
  const volumeOutput = execFileSync("docker", ["compose", "config", "--volumes"], {
    cwd: repositoryRoot,
    encoding: "utf8",
  });
  const volumes = volumeOutput.trim().split(/\r?\n/).filter(Boolean).sort();
  const absoluteOutputRoot = path.resolve(repositoryRoot, outputRoot);
  return {
    schemaVersion: "qwatch-live-baseline-plan-v1",
    executesChanges: false,
    sourceMountMode: "read_only",
    outputRoot,
    logicalExport: {
      format: "Convex snapshot ZIP with <table>/documents.jsonl",
      includeFileStorage: true,
      destination: path.join(absoluteOutputRoot, "convex-snapshot.zip"),
      requiresConsistentExportWatermark: true,
      command: ["npx", "convex", "export", "--include-file-storage", "--path", path.join(absoluteOutputRoot, "convex-snapshot.zip")],
      operatorActionRequired: "Provide the self-hosted deployment URL and admin key through the Convex CLI environment; never write the key into the plan.",
    },
    volumes: volumes.map((name) => {
      const composeVolume = `qwatch_${name}`;
      const destination = path.join(absoluteOutputRoot, "volumes", name);
      return {
        name,
        composeVolume,
        destination,
        sourceMountMode: "read_only",
        requiresQuiescedCopy: ["analysis-data", "codex-home", "convex-data", "core-objects", "core-postgres-data", "postgres-data", "repo-work"].includes(name),
        containsSecrets: ["convex-config", "codex-home", "core-objects"].includes(name),
        rebuildable: name === "node-modules",
        copyCommandTemplate: [
          "docker", "run", "--rm", "--network", "none", "--read-only",
          "--mount", `type=volume,src=${composeVolume},dst=/source,readonly`,
          "--mount", `type=bind,src=${destination},dst=/destination`,
          "postgres:17-alpine", "sh", "-c", "cd /source && tar cf /destination/snapshot.tar .",
        ],
      };
    }),
    safeguards: [
      "Do not inventory live Postgres or Convex storage as a consistent backup; use the logical export and a quiesced volume copy.",
      "Mount every source volume read-only and write only to a fresh output directory.",
      "Keep convex-config, codex-home, and core-objects snapshots outside Git with operator-only permissions.",
      "Restore only into a new empty target and verify hashes before any service uses it.",
    ],
  };
}

function optionValue(args, name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (command === "verify-export") {
    const exportDirectory = args[0];
    if (!exportDirectory) throw new Error("verify-export requires an export directory");
    const result = await verifyConvexExport({
      exportDirectory,
      artifactRoot: optionValue(args, "--artifact-root"),
      goldenSelectionPath: optionValue(args, "--golden-selection"),
      strictArtifacts: !args.includes("--allow-artifact-mismatches"),
    });
    process.stdout.write(canonicalJson(result, true));
    return;
  }
  if (command === "snapshot-filesystem") {
    const [sourceDirectory, outputDirectory] = args;
    if (!sourceDirectory || !outputDirectory) throw new Error("snapshot-filesystem requires source and output directories");
    process.stdout.write(canonicalJson(await captureFilesystemSnapshot({
      sourceDirectory,
      outputDirectory,
      label: optionValue(args, "--label") ?? path.basename(sourceDirectory),
      capturedAt: new Date().toISOString(),
    }), true));
    return;
  }
  if (command === "verify-snapshot") {
    if (!args[0]) throw new Error("verify-snapshot requires a snapshot directory");
    process.stdout.write(canonicalJson(await verifyFilesystemSnapshot(args[0]), true));
    return;
  }
  if (command === "restore-snapshot") {
    if (!args[0] || !args[1]) throw new Error("restore-snapshot requires snapshot and target directories");
    process.stdout.write(canonicalJson(await restoreFilesystemSnapshot({ snapshotDirectory: args[0], targetDirectory: args[1] }), true));
    return;
  }
  if (command === "plan-live") {
    process.stdout.write(canonicalJson(createLiveCapturePlan({ outputRoot: optionValue(args, "--output") ?? "runtime-baseline" }), true));
    return;
  }
  throw new Error("Usage: data-baseline.mjs <verify-export|snapshot-filesystem|verify-snapshot|restore-snapshot|plan-live>");
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write(`${error.stack ?? error.message}\n`);
    process.exitCode = 1;
  });
}
