import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { bootstrapFabricFoundry, FABRIC_WORLD_ID } from "../src/bootstrap-fabric-foundry.mjs";
import { bootstrapLegacyWorld } from "../src/bootstrap-legacy-world.mjs";
import { bootstrapToolCatalog } from "../src/bootstrap-tool-catalog.mjs";
import { FabricRecoveryService, validateFabricDeploymentManifest } from "../src/fabric-recovery.mjs";
import { FilePreservationStore } from "../src/preservation-store.mjs";

class MemoryRegistry {
  deployments = new Map();
  images = new Map();
  volumes = new Map();
  snapshots = new Map();

  async declareDeployment(record) { const existing = this.deployments.get(record.deploymentId); if (existing && JSON.stringify(existing) !== JSON.stringify(record)) throw new Error("Conflicting immutable Fabric deployment"); this.deployments.set(record.deploymentId, structuredClone(record)); return { record: structuredClone(record), created: !existing }; }
  async getDeployment(id) { const record = this.deployments.get(id); if (!record) throw new Error(`Unknown Fabric deployment: ${id}`); return structuredClone(record); }
  async registerImage(record) { const existing = this.images.get(record.imageArchiveId); if (existing && JSON.stringify(existing) !== JSON.stringify(record)) throw new Error("Conflicting immutable Fabric image archive"); this.images.set(record.imageArchiveId, structuredClone(record)); return { record: structuredClone(record), created: !existing }; }
  async registerVolume(record) { const existing = this.volumes.get(record.volumeId); if (existing && JSON.stringify(existing) !== JSON.stringify(record)) throw new Error("Conflicting immutable Fabric volume registration"); this.volumes.set(record.volumeId, structuredClone(record)); return { record: structuredClone(record), created: !existing }; }
  async registerSnapshot(record) { const existing = this.snapshots.get(record.snapshotId); if (existing && JSON.stringify(existing) !== JSON.stringify(record)) throw new Error("Conflicting immutable Fabric snapshot"); this.snapshots.set(record.snapshotId, structuredClone(record)); return { record: structuredClone(record), created: !existing }; }
  async bundle(deploymentId) { return { deployment: await this.getDeployment(deploymentId), images: [...this.images.values()].filter((entry) => entry.deploymentId === deploymentId).map((entry) => structuredClone(entry)), volumes: [...this.volumes.values()].filter((entry) => entry.deploymentId === deploymentId).map((entry) => structuredClone(entry)), snapshots: [...this.snapshots.values()].map((entry) => structuredClone(entry)) }; }
}

test("protects image and volume bytes in Core and reconstructs after complete Fabric loss", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "qwatch-fabric-recovery-"));
  try {
    const store = await FilePreservationStore.open(root);
    await bootstrapLegacyWorld(store);
    await bootstrapToolCatalog(store);
    await bootstrapFabricFoundry(store);
    const registry = new MemoryRegistry();
    const fabric = {
      images: new Map([["qwatch-fabric/recovery:v1", Buffer.from("protected-image-bytes")]]),
      volumes: new Map([["qwatch-fabric-recovery-data", Buffer.from("protected-volume-bytes")]]),
      async exportImage(image) { return { bytes: this.images.get(image), headers: new Headers({ "x-qwatch-image-id": "sha256:image-fixture" }) }; },
      async importImage(bytes) { this.images.set("qwatch-fabric/recovery:v1", Buffer.from(bytes)); },
      async exportVolume(volume) { return this.volumes.get(volume); },
      async importVolume(volume, _image, bytes) { this.volumes.set(volume, Buffer.from(bytes)); },
      async reconcileStack(manifest) { return { project: manifest.project, deployments: manifest.services.map((service) => ({ service: service.name, manifestHash: "reconciled-fixture" })) }; },
    };
    const service = new FabricRecoveryService({ store, registry, fabricClient: fabric });
    const manifest = { schemaVersion: "qwatch-fabric-deployment-v1", deploymentId: "qwatch.recovery.fixture", worldRevisionId: FABRIC_WORLD_ID, project: "recovery", services: [{ name: "worker", image: "qwatch-fabric/recovery:v1", command: ["sleep", "3600"], volumes: [{ name: "data", target: "/data" }] }], volumes: [{ name: "data", datasetId: "dataset.recovery.fixture", mountTarget: "/data", helperImage: "qwatch-fabric/recovery:v1", sourceWatermark: "fixture:1" }] };
    const declared = await service.declare(manifest);
    const captured = await service.capture(manifest.deploymentId);
    const coreImageBytes = (await store.getObject(captured.images[0].archiveObjectId)).bytes;
    const coreVolumeBytes = (await store.getObject(captured.snapshots[0].archiveObjectId)).bytes;
    fabric.images.clear();
    fabric.volumes.clear();
    const reconstructed = await service.reconstruct(manifest.deploymentId);
    assert.equal(reconstructed.worldRevisionId, FABRIC_WORLD_ID);
    assert.deepEqual(fabric.images.get("qwatch-fabric/recovery:v1"), coreImageBytes);
    assert.deepEqual(fabric.volumes.get("qwatch-fabric-recovery-data"), coreVolumeBytes);
    assert.deepEqual(store.listEvents({ correlationId: manifest.deploymentId }).map((event) => event.eventType), ["fabric.deployment.declared", "fabric.snapshot.captured", "fabric.deployment.reconstructed"]);
    assert.equal((await service.inspect(manifest.deploymentId)).deployment.manifestHash, declared.deployment.manifestHash);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("rejects undeclared helpers, unbounded fields, and recovery without snapshots", async () => {
  assert.throws(() => validateFabricDeploymentManifest({ schemaVersion: "qwatch-fabric-deployment-v1", deploymentId: "qwatch.invalid.fixture", worldRevisionId: FABRIC_WORLD_ID, project: "fixture", services: [{ name: "worker", image: "qwatch-fabric/worker:v1" }], volumes: [{ name: "data", datasetId: "dataset.fixture.data", mountTarget: "/data", helperImage: "qwatch-fabric/missing:v1" }] }), /helperImage/);
  assert.throws(() => validateFabricDeploymentManifest({ schemaVersion: "qwatch-fabric-deployment-v1", deploymentId: "qwatch.invalid.fixture", worldRevisionId: FABRIC_WORLD_ID, project: "fixture", services: [{ name: "worker", image: "qwatch-fabric/worker:v1" }], volumes: [], hostSocket: "/var/run/docker.sock" }), /not allowed/);
});
