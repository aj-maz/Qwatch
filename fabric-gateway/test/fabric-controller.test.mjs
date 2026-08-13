import assert from "node:assert/strict";
import test from "node:test";

import { buildContextTar, decodeDockerLogs, FabricController, validateRootlessInfo } from "../src/fabric-controller.mjs";

function dockerLogs(stdout = "", stderr = "") {
  const frame = (stream, value) => { const body = Buffer.from(value); const header = Buffer.alloc(8); header[0] = stream; header.writeUInt32BE(body.length, 4); return Buffer.concat([header, body]); };
  return Buffer.concat([frame(1, stdout), frame(2, stderr)]);
}

class FakeDocker {
  constructor() {
    this.networks = new Map();
    this.volumes = new Map();
    this.containers = new Map();
    this.createdConfigs = [];
    this.builds = [];
    this.oneShotResults = [];
  }

  async info() { return { ID: "fabric-daemon-fixture", Name: "fabric", ServerVersion: "28.0.0", DockerRootDir: "/home/rootless/.local/share/docker", SecurityOptions: ["name=rootless", "name=seccomp"], Containers: this.containers.size, Images: this.builds.length }; }
  async buildImage(input) { this.builds.push(input); return { image: input.image, imageId: "sha256:fixture", steps: 2 }; }
  async inspectImage() { return { Id: `sha256:${(this.builds.length === 0 ? "a" : "b").repeat(64)}` }; }
  async inspectNetwork(name) { return this.networks.get(name) ?? null; }
  async createNetwork(name, labels) { this.networks.set(name, { name, labels }); return { Id: `network-${name}` }; }
  async removeNetwork(name) { this.networks.delete(name); return {}; }
  async inspectVolume(name) { return this.volumes.get(name) ?? null; }
  async createVolume(name, labels) { this.volumes.set(name, { name, labels }); return { Name: name }; }
  async inspectContainer(name) { return this.containers.get(name) ?? null; }
  async createContainer(name, config) { const value = { Id: `container-${name}`, Config: config, State: { Running: false }, name }; this.containers.set(name, value); this.createdConfigs.push(config); return { Id: value.Id }; }
  async startContainer(id) { const value = [...this.containers.values()].find((container) => container.Id === id); value.State.Running = true; }
  async waitContainer(id) { const value = [...this.containers.values()].find((container) => container.Id === id); const result = this.oneShotResults[0] ?? { exitCode: 0, stdout: "", stderr: "" }; value.oneShotResult = result; return { StatusCode: result.exitCode }; }
  async containerLogs(id) { const value = [...this.containers.values()].find((container) => container.Id === id); const result = value.oneShotResult ?? { stdout: "", stderr: "" }; this.oneShotResults.shift(); return dockerLogs(result.stdout, result.stderr); }
  async removeContainer(id) { const match = [...this.containers.entries()].find(([, container]) => container.Id === id || container.name === id); if (match) this.containers.delete(match[0]); return {}; }
  async listContainers(project) { return [...this.containers.values()].filter((container) => container.Config.Labels["qwatch.fabric.project"] === project).map((container) => ({ Id: container.Id, Names: [`/${container.name}`], Image: container.Config.Image, State: container.State.Running ? "running" : "created", Status: container.State.Running ? "Up" : "Created", Labels: container.Config.Labels })); }
}

test("requires a dedicated rootless daemon identity", () => {
  assert.equal(validateRootlessInfo({ Name: "fabric", DockerRootDir: "/home/rootless/.local/share/docker", SecurityOptions: ["name=rootless"] }).ok, true);
  assert.deepEqual(validateRootlessInfo({ Name: "host", DockerRootDir: "/var/lib/docker", SecurityOptions: [] }).issues, ["daemon is not rootless", "daemon data root is not the dedicated Fabric root"]);
});

test("builds a deterministic bounded tar context in the Fabric namespace", async () => {
  const docker = new FakeDocker();
  const controller = new FabricController({ docker });
  const first = buildContextTar({ dockerfile: "FROM busybox\n", files: [{ path: "hello.txt", content: "hello" }] });
  const second = buildContextTar({ dockerfile: "FROM busybox\n", files: [{ path: "hello.txt", content: "hello" }] });
  assert.deepEqual(first, second);
  assert.equal(first.subarray(0, 100).toString("utf8").replaceAll("\0", ""), "Dockerfile");
  const result = await controller.buildImage({ image: "qwatch-fabric/hello:v1", dockerfile: "FROM busybox\n", files: [{ path: "hello.txt", content: "hello" }] });
  assert.equal(result.imageId, "sha256:fixture");
  assert.equal(result.contextHash.length, 64);
  await assert.rejects(controller.buildImage({ image: "host/escape:v1", dockerfile: "FROM busybox\n" }), /qwatch-fabric/);
  assert.throws(() => buildContextTar({ dockerfile: "FROM busybox\n", files: [{ path: "../secret", content: "x" }] }), /Unsafe/);
});

test("builds, tests, and invokes extensions as disposable least-authority containers", async () => {
  const docker = new FakeDocker();
  docker.oneShotResults.push({ exitCode: 0, stdout: "tests passed\n", stderr: "" }, { exitCode: 0, stdout: '{"organizationUrl":"https://cactus.example"}\n', stderr: "" });
  const controller = new FabricController({ docker });
  const built = await controller.buildExtension({ extensionId: "qwatch.extension.cactus", requestHash: "c".repeat(64), source: { dockerfile: "FROM node:22-alpine\nRUN true", files: [{ path: "index.mjs", content: "console.log('{}')" }], testCommand: ["node", "--test"] } });
  assert.equal(built.verified, true);
  assert.equal(built.image, `qwatch-fabric/extensions/cactus:${"c".repeat(16)}`);
  assert.match(built.imageDigest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(built.test.exitCode, 0);
  const invoked = await controller.runExtension({ imageDigest: built.imageDigest, arguments: { runId: "run_cactus" }, networkPolicy: "egress" });
  assert.deepEqual(invoked.result, { organizationUrl: "https://cactus.example" });
  assert.equal(docker.containers.size, 0);
  const [testConfig, invokeConfig] = docker.createdConfigs.slice(-2);
  for (const config of [testConfig, invokeConfig]) {
    assert.equal(config.HostConfig.ReadonlyRootfs, true);
    assert.deepEqual(config.HostConfig.CapDrop, ["ALL"]);
    assert.deepEqual(config.HostConfig.SecurityOpt, ["no-new-privileges"]);
    assert.deepEqual(config.HostConfig.Mounts, []);
    assert.equal(config.HostConfig.Memory, 512 * 1024 * 1024);
    assert.equal(config.HostConfig.NanoCpus, 500 * 1_000_000);
    assert.equal(config.HostConfig.PidsLimit, 64);
    assert.equal("PortBindings" in config.HostConfig, false);
    assert.equal("Privileged" in config.HostConfig, false);
  }
  assert.equal(testConfig.HostConfig.NetworkMode, "none");
  assert.equal("Dns" in testConfig.HostConfig, false);
  assert.equal(invokeConfig.HostConfig.NetworkMode, "bridge");
  assert.deepEqual(invokeConfig.HostConfig.Dns, ["1.1.1.1", "8.8.8.8"]);
  assert(invokeConfig.Env[0].startsWith("QWATCH_CAPABILITY_INPUT="));
});

test("fails closed on extension tests, malformed JSON, and excessive output", async () => {
  const docker = new FakeDocker();
  const controller = new FabricController({ docker });
  docker.oneShotResults.push({ exitCode: 1, stdout: "", stderr: "assertion failed" });
  await assert.rejects(controller.buildExtension({ extensionId: "qwatch.extension.bad", requestHash: "d".repeat(64), source: { dockerfile: "FROM scratch\nENTRYPOINT [\"true\"]", files: [], testCommand: ["false"] } }), /tests failed/);
  assert.equal(docker.containers.size, 0);
  docker.oneShotResults.push({ exitCode: 0, stdout: "not-json", stderr: "" });
  await assert.rejects(controller.runExtension({ imageDigest: `sha256:${"a".repeat(64)}`, arguments: { runId: "run_bad" } }), /one JSON value/);
  assert.throws(() => decodeDockerLogs(dockerLogs("x".repeat(1025)), { maxBytes: 1024 }), /output exceeds/);
});

test("reconciles only private least-privilege stacks with mandatory limits", async () => {
  const docker = new FakeDocker();
  const controller = new FabricController({ docker });
  const manifest = { project: "fixture", services: [{ name: "web", image: "qwatch-fabric/hello:v1", command: ["sh", "-c", "httpd -f -p 8080"], volumes: [{ name: "data", target: "/data" }] }] };
  const first = await controller.reconcileStack(manifest);
  const second = await controller.reconcileStack(manifest);
  assert.equal(first.deployments.length, 1);
  assert.equal(second.deployments[0].manifestHash, first.deployments[0].manifestHash);
  assert.equal(docker.createdConfigs.length, 1);
  const config = docker.createdConfigs[0];
  assert.deepEqual(config.HostConfig.CapDrop, ["ALL"]);
  assert.deepEqual(config.HostConfig.SecurityOpt, ["no-new-privileges"]);
  assert.equal(config.HostConfig.ReadonlyRootfs, true);
  assert.equal(config.HostConfig.NetworkMode, "qwatch-fabric-fixture");
  assert.equal(config.HostConfig.Memory, 512 * 1024 * 1024);
  assert.equal(config.HostConfig.NanoCpus, 500 * 1_000_000);
  assert.equal(config.HostConfig.PidsLimit, 128);
  assert.equal("Binds" in config.HostConfig, false);
  assert.equal("PortBindings" in config.HostConfig, false);
  assert.equal("Privileged" in config.HostConfig, false);
  assert.deepEqual((await controller.inspectStack({ project: "fixture" })).services.map((service) => service.service), ["web"]);
  await assert.rejects(controller.reconcileStack({ project: "bad", services: [{ name: "web", image: "qwatch-fabric/hello:v1", privileged: true }] }), /not allowed/);
  await assert.rejects(controller.reconcileStack({ project: "bad", services: [{ name: "web", image: "qwatch-fabric/hello:v1", memoryMiB: 4096 }] }), /memoryMiB/);
  assert.deepEqual(await controller.removeStack({ project: "fixture" }), { project: "fixture", removedContainers: 1, retainedVolumes: true });
  assert.equal(docker.volumes.size, 1);
});

test("materializes the protected repository runner with gateway-only ingress", async () => {
  const docker = new FakeDocker();
  const controller = new FabricController({ docker });
  const result = await controller.reconcileRepositoryRunner({ token: "runner-token-at-least-sixteen" });
  assert.equal(result.gateway.kind, "fabric-control-only");
  assert.equal(result.gateway.port, 14600);
  const config = docker.createdConfigs[0];
  assert.equal(config.Image, "qwatch-fabric/repository-runner:v1");
  assert.deepEqual(config.HostConfig.PortBindings, { "4600/tcp": [{ HostIp: "0.0.0.0", HostPort: "14600" }] });
  assert.equal(config.HostConfig.ReadonlyRootfs, true);
  assert.deepEqual(config.HostConfig.CapDrop, ["ALL"]);
  assert.deepEqual(config.HostConfig.SecurityOpt, ["no-new-privileges"]);
  assert.deepEqual(config.HostConfig.Mounts, [{ Type: "volume", Source: "qwatch-fabric-repository-runner-work", Target: "/work", ReadOnly: false }]);
  assert.match(config.HostConfig.Tmpfs["/tmp"], /nosuid,nodev/);
  assert.equal(config.HostConfig.Memory, 2048 * 1024 * 1024);
  assert.equal(config.HostConfig.NanoCpus, 2000 * 1_000_000);
  assert.equal(config.HostConfig.PidsLimit, 256);
  assert(config.Env.some((entry) => entry.startsWith("RUNNER_TOKEN=")));
  assert.equal(config.Env.some((entry) => /CORE|RPC|DATABASE/.test(entry)), false);
  await controller.buildImage({ image: "qwatch-fabric/repository-runner:v1", dockerfile: "FROM busybox\n" });
  const updated = await controller.reconcileRepositoryRunner({ token: "runner-token-at-least-sixteen" });
  assert.notEqual(updated.manifestHash, result.manifestHash);
  assert.equal(docker.createdConfigs.length, 2);
  await assert.rejects(controller.reconcileRepositoryRunner({ image: "qwatch-fabric/other:v1", token: "runner-token-at-least-sixteen" }), /Invalid protected/);
});
