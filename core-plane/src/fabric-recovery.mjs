import { createHash } from "node:crypto";

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalize(value[key])]));
}

function canonicalJson(value) {
  return `${JSON.stringify(canonicalize(value), null, 2)}\n`;
}

const ID_PATTERN = /^[a-z0-9][a-z0-9._-]{2,127}$/;
const PROJECT_PATTERN = /^[a-z0-9](?:[a-z0-9_-]{0,61}[a-z0-9])?$/;

export function validateFabricDeploymentManifest(manifest) {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) throw new Error("Fabric deployment manifest is required");
  const allowed = new Set(["schemaVersion", "deploymentId", "worldRevisionId", "project", "services", "volumes"]);
  for (const key of Object.keys(manifest)) if (!allowed.has(key)) throw new Error(`Fabric deployment manifest.${key} is not allowed`);
  if (manifest.schemaVersion !== "qwatch-fabric-deployment-v1") throw new Error("Invalid Fabric deployment schemaVersion");
  if (!ID_PATTERN.test(manifest.deploymentId ?? "")) throw new Error("Invalid Fabric deploymentId");
  if (typeof manifest.worldRevisionId !== "string" || !manifest.worldRevisionId) throw new Error("Fabric worldRevisionId is required");
  if (!PROJECT_PATTERN.test(manifest.project ?? "")) throw new Error("Invalid Fabric project");
  if (!Array.isArray(manifest.services) || manifest.services.length < 1 || manifest.services.length > 16) throw new Error("Fabric deployment requires 1-16 services");
  if (!Array.isArray(manifest.volumes) || manifest.volumes.length > 16) throw new Error("Fabric deployment volumes must be bounded");
  const images = new Set();
  for (const service of manifest.services) {
    if (!service || typeof service.image !== "string" || !service.image.startsWith("qwatch-fabric/")) throw new Error("Fabric deployment images must use qwatch-fabric/");
    images.add(service.image);
  }
  const names = new Set();
  for (const volume of manifest.volumes) {
    const volumeAllowed = new Set(["name", "datasetId", "mountTarget", "helperImage", "sourceWatermark"]);
    if (!volume || typeof volume !== "object" || Array.isArray(volume)) throw new Error("Fabric volume registration is invalid");
    for (const key of Object.keys(volume)) if (!volumeAllowed.has(key)) throw new Error(`Fabric volume.${key} is not allowed`);
    if (!PROJECT_PATTERN.test(volume.name ?? "") || names.has(volume.name)) throw new Error("Invalid or duplicate Fabric volume name");
    names.add(volume.name);
    if (!ID_PATTERN.test(volume.datasetId ?? "")) throw new Error("Invalid Fabric datasetId");
    if (typeof volume.mountTarget !== "string" || !volume.mountTarget.startsWith("/") || volume.mountTarget.includes("..")) throw new Error("Invalid Fabric volume mountTarget");
    if (!images.has(volume.helperImage)) throw new Error("Fabric volume helperImage must be a declared service image");
  }
  return canonicalize(manifest);
}

function deploymentRow(row) {
  return row ? { deploymentId: row.deployment_id, worldRevisionId: row.world_revision_id, project: row.project_name, manifestObjectId: row.manifest_object_id, manifestHash: row.manifest_hash, declaredAt: new Date(row.declared_at).toISOString() } : null;
}

function imageRow(row) {
  return { imageArchiveId: row.image_archive_id, deploymentId: row.deployment_id, image: row.image_reference, daemonImageId: row.daemon_image_id, archiveObjectId: row.archive_object_id, archiveHash: row.archive_hash, size: Number(row.size_bytes), capturedAt: new Date(row.captured_at).toISOString() };
}

function volumeRow(row) {
  return { volumeId: row.volume_id, deploymentId: row.deployment_id, datasetId: row.dataset_id, qualifiedName: row.qualified_name, mountTarget: row.mount_target, helperImage: row.helper_image, snapshotMethod: row.snapshot_method, registeredAt: new Date(row.registered_at).toISOString() };
}

function snapshotRow(row) {
  return { snapshotId: row.snapshot_id, volumeId: row.volume_id, archiveObjectId: row.archive_object_id, byteHash: row.byte_hash, size: Number(row.size_bytes), sourceWatermark: row.source_watermark, capturedAt: new Date(row.captured_at).toISOString() };
}

export class PostgresFabricRecoveryRegistry {
  constructor({ pool }) { this.pool = pool; }

  async declareDeployment(record) {
    const result = await this.pool.query("INSERT INTO qwatch_core.fabric_deployments(deployment_id,world_revision_id,project_name,manifest_object_id,manifest_hash,declared_at) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT (deployment_id) DO NOTHING", [record.deploymentId, record.worldRevisionId, record.project, record.manifestObjectId, record.manifestHash, record.declaredAt]);
    const stored = await this.getDeployment(record.deploymentId);
    if (JSON.stringify(canonicalize(stored)) !== JSON.stringify(canonicalize(record))) throw new Error("Conflicting immutable Fabric deployment");
    return { record: stored, created: result.rowCount === 1 };
  }

  async getDeployment(deploymentId) {
    const result = await this.pool.query("SELECT * FROM qwatch_core.fabric_deployments WHERE deployment_id=$1", [deploymentId]);
    if (!result.rows[0]) throw new Error(`Unknown Fabric deployment: ${deploymentId}`);
    return deploymentRow(result.rows[0]);
  }

  async registerImage(record) {
    const result = await this.pool.query("INSERT INTO qwatch_core.fabric_image_archives(image_archive_id,deployment_id,image_reference,daemon_image_id,archive_object_id,archive_hash,size_bytes,captured_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (image_archive_id) DO NOTHING", [record.imageArchiveId, record.deploymentId, record.image, record.daemonImageId, record.archiveObjectId, record.archiveHash, record.size, record.capturedAt]);
    const rows = await this.pool.query("SELECT * FROM qwatch_core.fabric_image_archives WHERE image_archive_id=$1", [record.imageArchiveId]);
    const stored = imageRow(rows.rows[0]);
    if (JSON.stringify(canonicalize(stored)) !== JSON.stringify(canonicalize(record))) throw new Error("Conflicting immutable Fabric image archive");
    return { record: stored, created: result.rowCount === 1 };
  }

  async registerVolume(record) {
    const result = await this.pool.query("INSERT INTO qwatch_core.fabric_volumes(volume_id,deployment_id,dataset_id,qualified_name,mount_target,helper_image,snapshot_method,registered_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (volume_id) DO NOTHING", [record.volumeId, record.deploymentId, record.datasetId, record.qualifiedName, record.mountTarget, record.helperImage, record.snapshotMethod, record.registeredAt]);
    const rows = await this.pool.query("SELECT * FROM qwatch_core.fabric_volumes WHERE volume_id=$1", [record.volumeId]);
    const stored = volumeRow(rows.rows[0]);
    if (JSON.stringify(canonicalize(stored)) !== JSON.stringify(canonicalize(record))) throw new Error("Conflicting immutable Fabric volume registration");
    return { record: stored, created: result.rowCount === 1 };
  }

  async registerSnapshot(record) {
    const result = await this.pool.query("INSERT INTO qwatch_core.fabric_snapshots(snapshot_id,volume_id,archive_object_id,byte_hash,size_bytes,source_watermark,captured_at) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (snapshot_id) DO NOTHING", [record.snapshotId, record.volumeId, record.archiveObjectId, record.byteHash, record.size, record.sourceWatermark, record.capturedAt]);
    const rows = await this.pool.query("SELECT * FROM qwatch_core.fabric_snapshots WHERE snapshot_id=$1", [record.snapshotId]);
    const stored = snapshotRow(rows.rows[0]);
    if (JSON.stringify(canonicalize(stored)) !== JSON.stringify(canonicalize(record))) throw new Error("Conflicting immutable Fabric snapshot");
    return { record: stored, created: result.rowCount === 1 };
  }

  async bundle(deploymentId) {
    const deployment = await this.getDeployment(deploymentId);
    const [images, volumes] = await Promise.all([
      this.pool.query("SELECT * FROM qwatch_core.fabric_image_archives WHERE deployment_id=$1 ORDER BY image_reference", [deploymentId]),
      this.pool.query("SELECT * FROM qwatch_core.fabric_volumes WHERE deployment_id=$1 ORDER BY qualified_name", [deploymentId]),
    ]);
    const volumeRecords = volumes.rows.map(volumeRow);
    const snapshots = [];
    for (const volume of volumeRecords) {
      const result = await this.pool.query("SELECT * FROM qwatch_core.fabric_snapshots WHERE volume_id=$1 ORDER BY captured_at DESC,snapshot_id DESC LIMIT 1", [volume.volumeId]);
      if (result.rows[0]) snapshots.push(snapshotRow(result.rows[0]));
    }
    return { deployment, images: images.rows.map(imageRow), volumes: volumeRecords, snapshots };
  }
}

export class FabricProtectedClient {
  constructor({ baseUrl, token, fetchImpl = fetch }) {
    if (!baseUrl || !token) throw new Error("Protected Fabric URL and token are required");
    this.baseUrl = baseUrl.replace(/\/$/, "");
    this.token = token;
    this.fetchImpl = fetchImpl;
  }

  async request(path, { json, bytes, responseBytes = false, timeoutMs = 15 * 60_000 } = {}) {
    const response = await this.fetchImpl(`${this.baseUrl}${path}`, { method: "POST", headers: { authorization: `Bearer ${this.token}`, "content-type": bytes ? "application/x-tar" : "application/json" }, body: bytes ?? JSON.stringify(json ?? {}), signal: AbortSignal.timeout(timeoutMs) });
    if (responseBytes && response.ok) return { bytes: Buffer.from(await response.arrayBuffer()), headers: response.headers };
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error ?? `Protected Fabric interface returned ${response.status}`);
    return body;
  }

  async exportImage(image) { return await this.request("/images/export", { json: { image }, responseBytes: true }); }
  async importImage(bytes) { return await this.request("/images/import", { bytes }); }
  async exportVolume(volume, image) { return (await this.request("/volumes/export", { json: { volume, image }, responseBytes: true })).bytes; }
  async importVolume(volume, image, bytes) { return await this.request(`/volumes/import?volume=${encodeURIComponent(volume)}&image=${encodeURIComponent(image)}`, { bytes }); }
  async reconcileStack(manifest) { return await this.request("/stacks/reconcile", { json: { manifest } }); }
}

export class FabricRecoveryService {
  constructor({ store, registry = new PostgresFabricRecoveryRegistry({ pool: store.pool }), fabricClient }) {
    this.store = store;
    this.registry = registry;
    this.fabricClient = fabricClient;
  }

  async metadataEvent({ eventType, worldRevisionId, correlationId, payload, causationId = null }) {
    const object = await this.store.putObject({ bytes: canonicalJson({ schemaVersion: "qwatch-fabric-recovery-event-v1", ...payload }), mediaType: "application/json", provenance: { kind: "fabric-recovery-event", eventType, correlationId } });
    return await this.store.appendEvent({ eventType, scope: { kind: "installation" }, worldRevisionId, actor: { kind: "kernel", id: "kernel.fabric-reconciler@1" }, correlationId, causationId, payloadObjectId: object.objectId, occurredAt: new Date().toISOString(), recordedAt: new Date().toISOString(), provenance: { registry: "qwatch.fabric.recovery-registry@1" } });
  }

  async declare(rawManifest) {
    const manifest = validateFabricDeploymentManifest(rawManifest);
    await this.store.getWorldRevision(manifest.worldRevisionId);
    const object = await this.store.putObject({ bytes: canonicalJson(manifest), mediaType: "application/json", createdAt: new Date().toISOString(), provenance: { kind: "fabric-deployment-manifest", deploymentId: manifest.deploymentId } });
    const declaredAt = object.createdAt;
    const record = { deploymentId: manifest.deploymentId, worldRevisionId: manifest.worldRevisionId, project: manifest.project, manifestObjectId: object.objectId, manifestHash: object.byteHash, declaredAt };
    const declared = await this.registry.declareDeployment(record);
    for (const volume of manifest.volumes) {
      const qualifiedName = `qwatch-fabric-${manifest.project}-${volume.name}`;
      await this.registry.registerVolume({ volumeId: `fabric-volume-${sha256(`${manifest.deploymentId}:${qualifiedName}`).slice(0, 48)}`, deploymentId: manifest.deploymentId, datasetId: volume.datasetId, qualifiedName, mountTarget: volume.mountTarget, helperImage: volume.helperImage, snapshotMethod: "docker-volume-tar-v1", registeredAt: declaredAt });
    }
    if (declared.created) await this.metadataEvent({ eventType: "fabric.deployment.declared", worldRevisionId: manifest.worldRevisionId, correlationId: manifest.deploymentId, payload: { deploymentId: manifest.deploymentId, manifestObjectId: object.objectId, manifestHash: object.byteHash, project: manifest.project } });
    return { deployment: declared.record, manifest };
  }

  async inspect(deploymentId) {
    const bundle = await this.registry.bundle(deploymentId);
    const manifest = JSON.parse((await this.store.getObject(bundle.deployment.manifestObjectId)).bytes.toString("utf8"));
    return { ...bundle, manifest };
  }

  async capture(deploymentId) {
    const bundle = await this.inspect(deploymentId);
    const capturedAt = new Date().toISOString();
    const images = [];
    for (const image of [...new Set(bundle.manifest.services.map((service) => service.image))].sort()) {
      const existing = bundle.images.find((entry) => entry.image === image);
      if (existing) {
        images.push(existing);
        continue;
      }
      const archive = await this.fabricClient.exportImage(image);
      const object = await this.store.putObject({ bytes: archive.bytes, mediaType: "application/vnd.docker.image.rootfs.diff.tar", createdAt: capturedAt, provenance: { kind: "protected-fabric-image", deploymentId, image } });
      const imageArchiveId = `fabric-image-${sha256(`${deploymentId}:${image}`).slice(0, 48)}`;
      const registered = await this.registry.registerImage({ imageArchiveId, deploymentId, image, daemonImageId: archive.headers.get("x-qwatch-image-id") || null, archiveObjectId: object.objectId, archiveHash: object.byteHash, size: object.size, capturedAt: object.createdAt });
      images.push(registered.record);
    }
    const snapshots = [];
    for (const volume of bundle.volumes) {
      const bytes = await this.fabricClient.exportVolume(volume.qualifiedName, volume.helperImage);
      const object = await this.store.putObject({ bytes, mediaType: "application/x-tar", createdAt: capturedAt, provenance: { kind: "protected-fabric-volume", deploymentId, volumeId: volume.volumeId } });
      const declaration = bundle.manifest.volumes.find((entry) => `qwatch-fabric-${bundle.manifest.project}-${entry.name}` === volume.qualifiedName);
      const record = { snapshotId: `fabric-snapshot-${sha256(`${volume.volumeId}:${object.objectId}`).slice(0, 48)}`, volumeId: volume.volumeId, archiveObjectId: object.objectId, byteHash: object.byteHash, size: object.size, sourceWatermark: declaration?.sourceWatermark ?? null, capturedAt: object.createdAt };
      snapshots.push((await this.registry.registerSnapshot(record)).record);
    }
    await this.metadataEvent({ eventType: "fabric.snapshot.captured", worldRevisionId: bundle.deployment.worldRevisionId, correlationId: deploymentId, payload: { deploymentId, imageArchiveObjectIds: images.map((entry) => entry.archiveObjectId), snapshotObjectIds: snapshots.map((entry) => entry.archiveObjectId) } });
    return { deploymentId, images, snapshots };
  }

  async reconstruct(deploymentId) {
    const bundle = await this.inspect(deploymentId);
    const snapshotByVolume = new Map(bundle.snapshots.map((snapshot) => [snapshot.volumeId, snapshot]));
    if (bundle.images.length === 0) throw new Error("Fabric deployment has no protected image archives");
    if (bundle.volumes.some((volume) => !snapshotByVolume.has(volume.volumeId))) throw new Error("Fabric deployment has an unsnapshotted durable volume");
    for (const image of bundle.images) await this.fabricClient.importImage((await this.store.getObject(image.archiveObjectId)).bytes);
    for (const volume of bundle.volumes) {
      const snapshot = snapshotByVolume.get(volume.volumeId);
      await this.fabricClient.importVolume(volume.qualifiedName, volume.helperImage, (await this.store.getObject(snapshot.archiveObjectId)).bytes);
    }
    const reconciled = await this.fabricClient.reconcileStack({ project: bundle.manifest.project, services: bundle.manifest.services });
    await this.metadataEvent({ eventType: "fabric.deployment.reconstructed", worldRevisionId: bundle.deployment.worldRevisionId, correlationId: deploymentId, payload: { deploymentId, manifestHash: bundle.deployment.manifestHash, restoredImageCount: bundle.images.length, restoredVolumeCount: bundle.volumes.length, services: reconciled.deployments?.map((entry) => ({ service: entry.service, manifestHash: entry.manifestHash })) ?? [] } });
    return { deploymentId, worldRevisionId: bundle.deployment.worldRevisionId, manifestHash: bundle.deployment.manifestHash, restoredImages: bundle.images.length, restoredVolumes: bundle.volumes.length, reconciliation: reconciled };
  }
}
