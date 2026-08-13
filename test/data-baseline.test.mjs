import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import {
  captureFilesystemSnapshot,
  createLiveCapturePlan,
  readConvexExport,
  restoreFilesystemSnapshot,
  verifyConvexExport,
  verifyFilesystemSnapshot,
  writeConvexExport,
} from "../scripts/data-baseline.mjs";
import { legacyExportFixture } from "./fixtures/legacy-export-fixture.mjs";

const temporaryDirectories = [];
const artifactBytes = Buffer.from('{"schemaVersion":"1.3.0","fixture":true}\n');
const artifactHash = createHash("sha256").update(artifactBytes).digest("hex");

async function temporaryDirectory() {
  const directory = await mkdtemp(path.join(os.tmpdir(), "qwatch-data-baseline-"));
  temporaryDirectories.push(directory);
  return directory;
}

after(async () => {
  await Promise.all(temporaryDirectories.map((directory) => rm(directory, { recursive: true, force: true })));
});

test("round-trips all logical tables with stable IDs, creation times, references, artifacts, and golden records", async () => {
  const root = await temporaryDirectory();
  const firstExport = path.join(root, "first-export");
  const secondExport = path.join(root, "second-export");
  const artifactRoot = path.join(root, "analysis-data");
  const artifactPath = path.join(artifactRoot, "runs/run_completed/artifacts/assembly/manifest.json");
  await mkdir(path.dirname(artifactPath), { recursive: true });
  await writeFile(artifactPath, artifactBytes);

  const fixture = legacyExportFixture({ artifactHash, artifactSize: artifactBytes.length });
  await writeConvexExport(fixture, firstExport);
  await assert.rejects(
    () => verifyConvexExport({ exportDirectory: firstExport }),
    /artifact_manifest:not_checked/,
  );
  const firstVerification = await verifyConvexExport({ exportDirectory: firstExport, artifactRoot });
  assert.equal(Object.keys(firstVerification.tableCounts).length, 22);
  assert.equal(firstVerification.tableCounts.daoRuns, 7);
  assert.equal(firstVerification.artifactChecks[0].status, "verified");
  assert.equal(firstVerification.goldenSelection.length, 11);

  const imported = await readConvexExport(firstExport);
  await writeConvexExport({ tables: imported.tables, goldenSelection: fixture.goldenSelection }, secondExport);
  const secondVerification = await verifyConvexExport({ exportDirectory: secondExport, artifactRoot });
  assert.deepEqual(secondVerification.tableCounts, firstVerification.tableCounts);
  assert.equal(secondVerification.orderingHash, firstVerification.orderingHash);
  for (const table of Object.keys(imported.tables)) {
    assert.equal(
      await readFile(path.join(firstExport, table, "documents.jsonl"), "utf8"),
      await readFile(path.join(secondExport, table, "documents.jsonl"), "utf8"),
      table,
    );
  }
});

test("captures, verifies, and restores a filesystem only through immutable objects and a fresh target", async () => {
  const root = await temporaryDirectory();
  const source = path.join(root, "source-volume");
  const snapshot = path.join(root, "snapshot");
  const restored = path.join(root, "restored-volume");
  await mkdir(path.join(source, "nested"), { recursive: true });
  await writeFile(path.join(source, "nested", "artifact.json"), artifactBytes, { mode: 0o640 });
  await writeFile(path.join(source, "index.txt"), "immutable index\n", { mode: 0o600 });
  await symlink("nested/artifact.json", path.join(source, "artifact-link"));

  const manifest = await captureFilesystemSnapshot({
    sourceDirectory: source,
    outputDirectory: snapshot,
    label: "analysis-data-fixture",
    capturedAt: "2026-08-12T00:00:00.000Z",
  });
  const verified = await verifyFilesystemSnapshot(snapshot);
  assert.equal(verified.snapshotHash, manifest.snapshotHash);
  assert.equal(verified.fileCount, 2);

  const restoredResult = await restoreFilesystemSnapshot({ snapshotDirectory: snapshot, targetDirectory: restored });
  assert.equal(restoredResult.snapshotHash, manifest.snapshotHash);
  assert.equal(await readFile(path.join(restored, "artifact-link"), "utf8"), artifactBytes.toString("utf8"));
  assert.equal(await readFile(path.join(source, "index.txt"), "utf8"), "immutable index\n");

  await writeFile(path.join(snapshot, "objects", "sha256", manifest.entries.find((entry) => entry.path === "index.txt").byteHash), "tampered\n");
  await assert.rejects(() => verifyFilesystemSnapshot(snapshot), /Snapshot object mismatch/);
});

test("produces a dry live plan with all named volumes and secret/quiescence safeguards", () => {
  const plan = createLiveCapturePlan({ outputRoot: "runtime-baseline/test" });
  assert.equal(plan.executesChanges, false);
  assert.equal(plan.sourceMountMode, "read_only");
  assert.deepEqual(plan.volumes.map((volume) => volume.name), [
    "analysis-data",
    "codex-home",
    "convex-config",
    "convex-data",
    "core-objects",
    "core-postgres-data",
    "fabric-daemon-data",
    "node-modules",
    "postgres-data",
    "repair-work",
    "repo-work",
  ]);
  assert(plan.volumes.find((volume) => volume.name === "postgres-data").requiresQuiescedCopy);
  assert(plan.volumes.find((volume) => volume.name === "core-postgres-data").requiresQuiescedCopy);
  assert(plan.volumes.find((volume) => volume.name === "fabric-daemon-data").requiresQuiescedCopy);
  assert(plan.volumes.find((volume) => volume.name === "repair-work").requiresQuiescedCopy);
  assert(plan.volumes.find((volume) => volume.name === "core-objects").containsSecrets);
  assert(plan.volumes.find((volume) => volume.name === "codex-home").containsSecrets);
});
