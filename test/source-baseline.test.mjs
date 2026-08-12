import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { captureSourceBaseline, verifySourceBaseline } from "../scripts/source-baseline.mjs";

const temporaryDirectories = [];

async function temporaryDirectory() {
  const directory = await mkdtemp(path.join(os.tmpdir(), "qwatch-source-baseline-"));
  temporaryDirectories.push(directory);
  return directory;
}

after(async () => {
  await Promise.all(temporaryDirectories.map((directory) => rm(directory, { recursive: true, force: true })));
});

test("captures a deterministic and self-verifying source baseline", async () => {
  const firstDirectory = await temporaryDirectory();
  const secondDirectory = await temporaryDirectory();
  const frozenManifest = JSON.parse(await readFile(new URL("../baseline/qwatch.world.source-baseline@1/manifest.json", import.meta.url), "utf8"));
  const first = await captureSourceBaseline({ outputDirectory: firstDirectory, commit: frozenManifest.sourceCommit });
  const second = await captureSourceBaseline({ outputDirectory: secondDirectory, commit: frozenManifest.sourceCommit });

  assert.equal(first.manifest.worldId, "qwatch.world.source-baseline@1");
  assert.match(first.manifest.sourceCommit, /^[0-9a-f]{40}$/);
  assert.match(first.manifest.bundleHash, /^sha256:[0-9a-f]{64}$/);
  assert.deepEqual(first.manifest, second.manifest);
  assert.deepEqual(first.manifest, frozenManifest);
  assert.equal(
    await readFile(path.join(firstDirectory, "compose.resolved.json"), "utf8"),
    await readFile(path.join(secondDirectory, "compose.resolved.json"), "utf8"),
  );

  const inventory = first.manifest.inventories;
  assert.equal(inventory.convex.tables.length, 22);
  assert.equal(inventory.capabilities.publicAliases.length, 14);
  assert.deepEqual(inventory.capabilities.internalAliases, ["deployment_extract", "repository_facts", "workspace_intake"]);
  assert.deepEqual(inventory.phaseOrder, ["intake", "graph", "extraction", "resolution", "matching", "facts", "interpretation", "assembly"]);
  assert.equal(inventory.dashboardCatalog.components.length, 5);
  assert.equal(inventory.dashboardCatalog.datasets.length, 5);
  assert.equal(inventory.dashboardCatalog.feedbackCapabilities.length, 7);
  assert.equal(inventory.images.length, 8);
  assert(inventory.images.every((image) => typeof image.reference === "string" && image.reference.length > 0));

  const verification = await verifySourceBaseline(firstDirectory);
  assert.equal(verification.bundleHash, first.manifest.bundleHash);
  assert.equal(verification.objectCount, first.manifest.objects.length);
  assert(first.manifest.objects.some((object) => object.logicalPath === "@generated/compose.resolved.json"));
  assert(first.manifest.objects.some((object) => object.categories.includes("agent-profile-source")));
});
