import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { buildLegacyFilesystemImportPlan, buildRpcResourceMigrationPlan } from "../core-plane/src/legacy-files-resources.mjs";
import { legacyExportFixture } from "./fixtures/legacy-export-fixture.mjs";

const roots = [];
after(async () => Promise.all(roots.map((root) => rm(root, { recursive: true, force: true }))));

async function fixtureRoots() {
  const root = await mkdtemp(path.join(os.tmpdir(), "qwatch-m2b-"));
  roots.push(root);
  const analysisRoot = path.join(root, "analysis");
  const workspaceRoot = path.join(root, "workspaces");
  await mkdir(path.join(analysisRoot, "runs/run-1/artifacts/assembly"), { recursive: true });
  await mkdir(path.join(analysisRoot, "graph-job-cache/aa"), { recursive: true });
  await mkdir(path.join(workspaceRoot, "run-1/primary/out"), { recursive: true });
  await mkdir(path.join(workspaceRoot, "run-1/primary/.git/refs/heads"), { recursive: true });
  await writeFile(path.join(analysisRoot, "runs/run-1/artifacts/assembly/manifest.json"), "verified\n");
  await writeFile(path.join(analysisRoot, "runs/run-1/artifacts/assembly/report.md"), "actual!!\n");
  await writeFile(path.join(analysisRoot, `graph-job-cache/aa/${"a".repeat(64)}.json`), "{}\n");
  await writeFile(path.join(workspaceRoot, "run-1/primary/source.sol"), "contract Fixture {}\n");
  await writeFile(path.join(workspaceRoot, "run-1/primary/out/build.json"), "{\"ok\":true}\n");
  await writeFile(path.join(workspaceRoot, "run-1/primary/.git/HEAD"), "ref: refs/heads/main\n");
  await writeFile(path.join(workspaceRoot, "run-1/primary/.git/refs/heads/main"), `${"b".repeat(40)}\n`);
  return { analysisRoot, workspaceRoot };
}

test("imports analysis objects and registered runner outputs while inventorying rebuildable workspaces", async () => {
  const { analysisRoot, workspaceRoot } = await fixtureRoots();
  const verified = Buffer.from("verified\n");
  const artifacts = [
    { _id: "artifact-verified", runId: "run-1", phase: "assembly", kind: "manifest", relativePath: "runs/run-1/artifacts/assembly/manifest.json", contentHash: (await import("node:crypto")).createHash("sha256").update(verified).digest("hex"), size: verified.length, mimeType: "application/json" },
    { _id: "artifact-mismatch", runId: "run-1", phase: "assembly", kind: "report", relativePath: "runs/run-1/artifacts/assembly/report.md", contentHash: "0".repeat(64), size: 9, mimeType: "text/markdown" },
    { _id: "artifact-missing", runId: "run-1", phase: "assembly", kind: "diff", relativePath: "runs/run-1/artifacts/assembly/missing.json", contentHash: "1".repeat(64), size: 2, mimeType: "application/json" },
  ];
  const plan = await buildLegacyFilesystemImportPlan({
    analysisRoot,
    workspaceRoot,
    artifacts,
    registeredRunnerPaths: ["run-1/primary/out/build.json"],
    logicalImportBatchId: "qwatch.import.convex.fixture@1",
    importedAt: "2026-08-12T11:00:00.000Z",
  });
  assert.equal(plan.mismatchCount, 1);
  assert.equal(plan.missingCount, 1);
  assert.equal(plan.bindings.find((entry) => entry.metadata.artifactId === "artifact-verified").verificationStatus, "verified");
  assert.equal(plan.bindings.find((entry) => entry.classification === "graph_job_cache").publishBytes, true);
  assert.equal(plan.bindings.find((entry) => entry.legacyPath.endsWith("out/build.json")).classification, "registered_runner_output");
  const source = plan.bindings.find((entry) => entry.legacyPath.endsWith("source.sol"));
  assert.equal(source.verificationStatus, "inventory_only");
  assert.equal(source.publishBytes, false);
  assert.equal(source.rebuildable, true);
  assert.deepEqual(plan.report.workspaces, [{ workspacePath: "run-1/primary", headReference: "refs/heads/main", commitSha: "b".repeat(40) }]);
  assert.equal(plan.report.exceptions.length, 2);
  assert(!JSON.stringify(plan.report).includes("contract Fixture"));
});

test("moves usable RPC endpoints behind opaque resources and leaves expired staging audit-only", () => {
  const fixture = legacyExportFixture({ artifactHash: "a".repeat(64), artifactSize: 1 });
  const privateEndpoint = "https://rpc.example.invalid/private-token";
  fixture.tables.rpcProviders[0].endpoint = privateEndpoint;
  fixture.tables.rpcSecretStaging[0].endpoint = "https://staged.example.invalid/staged-token";
  fixture.tables.rpcSecretStaging.push({ ...fixture.tables.rpcSecretStaging[0], _id: "rpc_stage_expired", secretRef: "secret-expired", endpoint: "https://expired.example.invalid/token", expiresAt: 34 });
  const plan = buildRpcResourceMigrationPlan({ tables: fixture.tables, logicalImportBatchId: "qwatch.import.convex.fixture@1", watermark: 35, importedAt: "2026-08-12T11:00:00.000Z" });
  assert.equal(plan.report.activeCount, 1);
  assert.equal(plan.report.stagedCount, 1);
  assert.equal(plan.report.auditOnlyCount, 1);
  assert(plan.resources.find((resource) => resource.lifecycleState === "active").secretBytes.equals(Buffer.from(privateEndpoint)));
  assert.equal(plan.resources.find((resource) => resource.lifecycleState === "expired").secretBytes, null);
  const visible = JSON.stringify({ report: plan.report, projections: plan.projections, metadata: plan.resources.map((resource) => resource.sanitizedMetadata) });
  assert(!visible.includes(privateEndpoint));
  assert(!visible.includes("staged-token"));
  assert(!visible.includes("expired.example"));
  assert(!Object.hasOwn(plan.projections.rpcProviders[0], "endpoint"));
  assert.match(plan.projections.rpcProviders[0].resourceRef, /^resource:[0-9a-f]{64}$/);
  assert.equal(plan.projections.rpcSecretStaging.find((row) => row._id === "rpc_stage_expired").resourceRef, undefined);
});
