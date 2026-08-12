import { createHash } from "node:crypto";
import { lstat, readFile, readdir, readlink } from "node:fs/promises";
import path from "node:path";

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

function stableId(kind, ...parts) {
  return `${kind}:${sha256(parts.join("\0"))}`;
}

function safeRelative(value) {
  const normalized = path.normalize(value).split(path.sep).join("/");
  if (!normalized || normalized === ".." || normalized.startsWith("../") || path.isAbsolute(value)) throw new Error(`Unsafe legacy path: ${value}`);
  return normalized;
}

async function walk(root, relative = "") {
  const entries = [];
  const children = await readdir(path.join(root, relative), { withFileTypes: true });
  children.sort((left, right) => left.name.localeCompare(right.name));
  for (const child of children) {
    const legacyPath = safeRelative(path.join(relative, child.name));
    const target = path.join(root, legacyPath);
    const stat = await lstat(target);
    if (child.isDirectory()) entries.push(...await walk(root, legacyPath));
    else if (child.isFile()) {
      const bytes = await readFile(target);
      entries.push({ legacyPath, entryType: "file", bytes, size: bytes.length, actualByteHash: sha256(bytes), mode: stat.mode & 0o777 });
    } else if (child.isSymbolicLink()) {
      const linkTarget = await readlink(target);
      if (path.isAbsolute(linkTarget) || path.normalize(path.join(path.dirname(legacyPath), linkTarget)).startsWith("..")) throw new Error(`Escaping workspace symlink: ${legacyPath}`);
      entries.push({ legacyPath, entryType: "symlink", linkTarget, size: null, actualByteHash: null, mode: stat.mode & 0o777 });
    } else throw new Error(`Unsupported filesystem entry: ${legacyPath}`);
  }
  return entries;
}

function rootHash(entries) {
  return `sha256:${sha256(canonicalJson(entries.map(({ bytes: _bytes, ...entry }) => entry)))}`;
}

function analysisClassification(legacyPath, registered) {
  if (registered.has(legacyPath)) return "registered_artifact";
  if (/^graph-job-cache\/[0-9a-f]{2}\/[0-9a-f]{64}\.json$/.test(legacyPath)) return "graph_job_cache";
  if (/\/graph\/jobs\/[0-9a-f]{64}\.json$/.test(legacyPath)) return "registered_runner_output";
  return "analysis_object";
}

function workspaceRevisions(entries) {
  const byPath = new Map(entries.filter((entry) => entry.entryType === "file").map((entry) => [entry.legacyPath, entry]));
  return entries
    .filter((entry) => entry.entryType === "file" && entry.legacyPath.endsWith("/.git/HEAD"))
    .map((entry) => {
      const workspacePath = entry.legacyPath.slice(0, -"/.git/HEAD".length);
      const head = entry.bytes.toString("utf8").trim();
      const reference = head.startsWith("ref: ") ? head.slice(5) : null;
      const resolved = reference ? byPath.get(`${workspacePath}/.git/${reference}`)?.bytes.toString("utf8").trim() : head;
      return { workspacePath, headReference: reference, commitSha: /^[0-9a-f]{40}$/i.test(resolved ?? "") ? resolved.toLowerCase() : null };
    })
    .sort((left, right) => left.workspacePath.localeCompare(right.workspacePath));
}

export async function buildLegacyFilesystemImportPlan({ analysisRoot, workspaceRoot, artifacts = [], registeredRunnerPaths = [], logicalImportBatchId = null, importedAt = new Date().toISOString() }) {
  const [analysisEntries, workspaceEntries] = await Promise.all([walk(path.resolve(analysisRoot)), walk(path.resolve(workspaceRoot))]);
  const artifactByPath = new Map(artifacts.map((artifact) => [safeRelative(artifact.relativePath), artifact]));
  const runnerPaths = new Set(registeredRunnerPaths.map(safeRelative));
  const bindings = [];
  const foundArtifacts = new Set();
  for (const entry of analysisEntries) {
    const artifact = artifactByPath.get(entry.legacyPath);
    if (artifact) foundArtifacts.add(entry.legacyPath);
    let verificationStatus = "unverified";
    if (artifact && entry.entryType === "file") {
      verificationStatus = entry.size !== artifact.size ? "size_mismatch" : entry.actualByteHash !== artifact.contentHash ? "hash_mismatch" : "verified";
    }
    bindings.push({
      ...entry,
      sourceKind: "analysis-data",
      classification: analysisClassification(entry.legacyPath, artifactByPath),
      expectedLegacyHash: artifact?.contentHash ?? null,
      verificationStatus,
      rebuildable: false,
      publishBytes: entry.entryType === "file",
      metadata: artifact ? { artifactId: artifact._id, runId: artifact.runId, phase: artifact.phase, kind: artifact.kind, mimeType: artifact.mimeType } : {},
    });
  }
  for (const [legacyPath, artifact] of artifactByPath) {
    if (foundArtifacts.has(legacyPath)) continue;
    bindings.push({
      legacyPath,
      entryType: "missing",
      bytes: null,
      size: null,
      actualByteHash: null,
      mode: null,
      sourceKind: "analysis-data",
      classification: "registered_artifact",
      expectedLegacyHash: artifact.contentHash,
      verificationStatus: "missing",
      rebuildable: false,
      publishBytes: false,
      metadata: { artifactId: artifact._id, runId: artifact.runId, phase: artifact.phase, kind: artifact.kind, mimeType: artifact.mimeType },
    });
  }
  for (const entry of workspaceEntries) {
    const publishBytes = entry.entryType === "file" && runnerPaths.has(entry.legacyPath);
    bindings.push({
      ...entry,
      sourceKind: "repo-work",
      classification: publishBytes ? "registered_runner_output" : "workspace_inventory",
      expectedLegacyHash: null,
      verificationStatus: publishBytes ? "unverified" : "inventory_only",
      rebuildable: true,
      publishBytes,
      metadata: {},
    });
  }
  bindings.sort((left, right) => left.sourceKind.localeCompare(right.sourceKind) || left.legacyPath.localeCompare(right.legacyPath));
  const analysisRootHash = rootHash(analysisEntries);
  const workspaceRootHash = rootHash(workspaceEntries);
  const expectationHash = sha256(canonicalJson(artifacts.map((artifact) => ({ id: artifact._id, path: artifact.relativePath, hash: artifact.contentHash, size: artifact.size }))));
  const fileImportBatchId = `qwatch.import.files.${sha256(`${logicalImportBatchId ?? ""}\0${analysisRootHash}\0${workspaceRootHash}\0${expectationHash}`).slice(0, 16)}@1`;
  for (const binding of bindings) binding.bindingId = stableId("legacy-file", fileImportBatchId, binding.sourceKind, binding.legacyPath);
  const mismatchCount = bindings.filter((binding) => ["hash_mismatch", "size_mismatch"].includes(binding.verificationStatus)).length;
  const missingCount = bindings.filter((binding) => binding.verificationStatus === "missing").length;
  const report = {
    schemaVersion: "qwatch-legacy-files-import-report-v1",
    fileImportBatchId,
    logicalImportBatchId,
    analysisRootHash,
    workspaceRootHash,
    fileCount: bindings.length,
    publishedObjectCount: bindings.filter((binding) => binding.publishBytes).length,
    mismatchCount,
    missingCount,
    importedAt: new Date(importedAt).toISOString(),
    workspaces: workspaceRevisions(workspaceEntries),
    registeredRunnerPaths: [...runnerPaths].sort(),
    exceptions: bindings.filter((binding) => ["hash_mismatch", "size_mismatch", "missing"].includes(binding.verificationStatus)).map((binding) => ({ bindingId: binding.bindingId, legacyPath: binding.legacyPath, status: binding.verificationStatus, expectedLegacyHash: binding.expectedLegacyHash, actualByteHash: binding.actualByteHash })),
  };
  return { ...report, bindings, report };
}

function sanitize(document, resourceRef, lifecycleState) {
  const projection = structuredClone(document);
  delete projection.endpoint;
  delete projection.secretRef;
  projection.resourceState = lifecycleState;
  if (resourceRef) projection.resourceRef = resourceRef;
  return projection;
}

export function buildRpcResourceMigrationPlan({ tables, logicalImportBatchId, watermark, importedAt = new Date().toISOString() }) {
  if (!Number.isFinite(watermark)) throw new Error("RPC resource migration requires a numeric export watermark");
  const resources = [];
  const projections = { rpcProviders: [], rpcSecretStaging: [] };
  const add = (table, document, lifecycleState, reusable) => {
    const endpoint = typeof document.endpoint === "string" && document.endpoint ? document.endpoint : null;
    const fingerprint = document.endpointFingerprint ?? (endpoint ? sha256(endpoint) : null);
    if (!fingerprint) throw new Error(`RPC record lacks endpoint fingerprint: ${table}:${document._id}`);
    const sourceRecordId = stableId("legacy-record", "convex", table, document._id);
    const resourceId = stableId("resource", "rpc", table, document._id, fingerprint);
    const scope = document.daoId ? { kind: "dao", id: document.daoId } : { kind: "installation" };
    const resourceRef = reusable && endpoint ? resourceId : null;
    resources.push({
      resourceId,
      resourceKind: "rpc-endpoint",
      scope,
      endpointFingerprint: fingerprint,
      sanitizedMetadata: sanitize(document, null, lifecycleState),
      lifecycleState,
      sourceRecordId,
      secretBytes: resourceRef ? Buffer.from(endpoint) : null,
    });
    projections[table].push(sanitize(document, resourceRef, lifecycleState));
  };
  for (const provider of tables.rpcProviders ?? []) {
    const reusable = provider.enabled !== false && provider.status !== "forgotten" && typeof provider.endpoint === "string";
    add("rpcProviders", provider, reusable ? "active" : "forgotten", reusable);
  }
  for (const staging of tables.rpcSecretStaging ?? []) {
    const reusable = staging.expiresAt > watermark && staging.consumedAt === undefined && typeof staging.endpoint === "string";
    add("rpcSecretStaging", staging, reusable ? "staged" : "expired", reusable);
  }
  const report = {
    schemaVersion: "qwatch-rpc-resource-migration-report-v1",
    logicalImportBatchId,
    watermark,
    importedAt: new Date(importedAt).toISOString(),
    resourceCount: resources.length,
    activeCount: resources.filter((resource) => resource.lifecycleState === "active").length,
    stagedCount: resources.filter((resource) => resource.lifecycleState === "staged").length,
    auditOnlyCount: resources.filter((resource) => !resource.secretBytes).length,
    resourceIds: resources.map((resource) => resource.resourceId),
  };
  return { resources, projections, report };
}

async function appendEventOnce(store, input) {
  const existing = await store.pool.query("SELECT 1 FROM qwatch_core.events WHERE event_id=$1", [input.eventId]);
  if (existing.rowCount) return;
  try {
    await store.appendEvent(input);
  } catch (error) {
    if (error?.code !== "23505") throw error;
    const committed = await store.pool.query("SELECT 1 FROM qwatch_core.events WHERE event_id=$1", [input.eventId]);
    if (!committed.rowCount) throw error;
  }
}

export async function applyLegacyFilesAndResources(store, { filesystemPlan, resourcePlan, worldRevisionId }) {
  const active = worldRevisionId ? { worldRevisionId } : await store.getActiveWorld({ kind: "installation" });
  if (!active?.worldRevisionId) throw new Error("A World revision is required for filesystem/resource import");
  const existing = await store.pool.query("SELECT report_object_id FROM qwatch_core.legacy_file_import_batches WHERE file_import_batch_id=$1", [filesystemPlan.fileImportBatchId]);
  if (existing.rowCount) return { alreadyImported: true, reportObjectId: existing.rows[0].report_object_id };

  const completedBindings = [];
  for (const binding of filesystemPlan.bindings) {
    let objectId = null;
    if (binding.publishBytes) {
      const object = await store.putObject({ bytes: binding.bytes, mediaType: binding.metadata.mimeType ?? "application/octet-stream", createdAt: filesystemPlan.importedAt, provenance: { kind: "legacy-file", sourceKind: binding.sourceKind, legacyPath: binding.legacyPath } });
      objectId = object.objectId;
    }
    completedBindings.push({ ...binding, objectId });
  }
  const completedResources = [];
  for (const resource of resourcePlan.resources) {
    let secretObjectId = null;
    if (resource.secretBytes) {
      const object = await store.putObject({ bytes: resource.secretBytes, mediaType: "application/vnd.qwatch.secret", createdAt: resourcePlan.report.importedAt, provenance: { kind: "protected-resource-secret", resourceId: resource.resourceId } });
      secretObjectId = object.objectId;
    }
    completedResources.push({ ...resource, secretObjectId });
  }
  const combinedReport = { schemaVersion: "qwatch-files-resources-import-report-v1", filesystem: filesystemPlan.report, resources: resourcePlan.report };
  const reportObject = await store.putObject({ bytes: canonicalJson(combinedReport, true), mediaType: "application/json", createdAt: filesystemPlan.importedAt, provenance: { kind: "legacy-files-resources-report", fileImportBatchId: filesystemPlan.fileImportBatchId } });
  const client = await store.pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["qwatch_core.legacy_files_resources_import"]);
    await client.query(
      `INSERT INTO qwatch_core.legacy_file_import_batches(file_import_batch_id,logical_import_batch_id,analysis_root_hash,workspace_root_hash,file_count,published_object_count,mismatch_count,missing_count,report_object_id,imported_at)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [filesystemPlan.fileImportBatchId, filesystemPlan.logicalImportBatchId, filesystemPlan.analysisRootHash, filesystemPlan.workspaceRootHash, filesystemPlan.fileCount, filesystemPlan.publishedObjectCount, filesystemPlan.mismatchCount, filesystemPlan.missingCount, reportObject.objectId, filesystemPlan.importedAt],
    );
    for (const binding of completedBindings) {
      await client.query(
        `INSERT INTO qwatch_core.legacy_file_bindings(binding_id,file_import_batch_id,source_kind,legacy_path,entry_type,classification,object_id,actual_byte_hash,expected_legacy_hash,size_bytes,verification_status,rebuildable,metadata)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [binding.bindingId, filesystemPlan.fileImportBatchId, binding.sourceKind, binding.legacyPath, binding.entryType, binding.classification, binding.objectId, binding.actualByteHash, binding.expectedLegacyHash, binding.size, binding.verificationStatus, binding.rebuildable, JSON.stringify({ ...binding.metadata, mode: binding.mode, linkTarget: binding.linkTarget })],
      );
    }
    for (const resource of completedResources) {
      await client.query(
        `INSERT INTO qwatch_core.resources(resource_id,resource_kind,scope_kind,scope_id,endpoint_fingerprint,sanitized_metadata,secret_object_id,lifecycle_state,source_legacy_record_id,imported_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [resource.resourceId, resource.resourceKind, resource.scope.kind, resource.scope.id ?? null, resource.endpointFingerprint, JSON.stringify(resource.sanitizedMetadata), resource.secretObjectId, resource.lifecycleState, resource.sourceRecordId, resourcePlan.report.importedAt],
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  for (const binding of completedBindings.filter((entry) => ["hash_mismatch", "size_mismatch", "missing"].includes(entry.verificationStatus))) {
    await appendEventOnce(store, {
      eventId: `migration-file-${sha256(binding.bindingId).slice(0, 32)}`,
      eventType: binding.verificationStatus === "missing" ? "migration.artifact.missing" : "migration.artifact.hash_mismatch",
      scope: { kind: "installation" }, worldRevisionId: active.worldRevisionId,
      actor: { kind: "migration", milestone: "M2B" }, correlationId: filesystemPlan.fileImportBatchId,
      payloadObjectId: reportObject.objectId, occurredAt: filesystemPlan.importedAt, recordedAt: filesystemPlan.importedAt,
      provenance: { bindingId: binding.bindingId, legacyPath: binding.legacyPath },
    });
  }
  await appendEventOnce(store, {
    eventId: `migration-files-import-${sha256(filesystemPlan.fileImportBatchId).slice(0, 32)}`,
    eventType: "migration.files_resources.imported", scope: { kind: "installation" }, worldRevisionId: active.worldRevisionId,
    actor: { kind: "migration", milestone: "M2B" }, correlationId: filesystemPlan.fileImportBatchId,
    payloadObjectId: reportObject.objectId, occurredAt: filesystemPlan.importedAt, recordedAt: filesystemPlan.importedAt,
  });
  return { alreadyImported: false, reportObjectId: reportObject.objectId };
}

export async function resolveLegacyFile(store, sourceKind, legacyPath) {
  const result = await store.pool.query(
    `SELECT b.*,o.media_type FROM qwatch_core.legacy_file_bindings b LEFT JOIN qwatch_core.objects o ON o.object_id=b.object_id
     WHERE b.source_kind=$1 AND b.legacy_path=$2 ORDER BY b.file_import_batch_id DESC LIMIT 1`,
    [sourceKind, safeRelative(legacyPath)],
  );
  return result.rows[0] ?? null;
}
