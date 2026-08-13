import { createHash } from "node:crypto";

const NAME_PATTERN = /^[a-z0-9](?:[a-z0-9_-]{0,61}[a-z0-9])?$/;
const IMAGE_PATTERN = /^[a-z0-9][a-z0-9._/-]{0,127}(?::[A-Za-z0-9._-]{1,31})?$/;
const MAX_CONTEXT_BYTES = 1024 * 1024;

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
}

function requireName(value, label) {
  if (typeof value !== "string" || !NAME_PATTERN.test(value)) throw new Error(`${label} must be a lowercase Fabric name`);
  return value;
}

function requireImage(value) {
  if (typeof value !== "string" || !IMAGE_PATTERN.test(value) || value.includes("..") || value.startsWith("/")) throw new Error("image must be a bounded userspace image reference");
  return value;
}

function assertAllowedKeys(value, allowed, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${label} must be an object`);
  for (const key of Object.keys(value)) if (!allowed.has(key)) throw new Error(`${label}.${key} is not allowed`);
}

function tarOctal(value, width) {
  return `${value.toString(8).padStart(width - 1, "0")}\0`;
}

function tarEntry(name, bytes) {
  const header = Buffer.alloc(512);
  header.write(name, 0, 100, "utf8");
  header.write(tarOctal(0o644, 8), 100, 8, "ascii");
  header.write(tarOctal(0, 8), 108, 8, "ascii");
  header.write(tarOctal(0, 8), 116, 8, "ascii");
  header.write(tarOctal(bytes.length, 12), 124, 12, "ascii");
  header.write(tarOctal(0, 12), 136, 12, "ascii");
  header.fill(0x20, 148, 156);
  header.write("0", 156, 1, "ascii");
  header.write("ustar\0", 257, 6, "ascii");
  header.write("00", 263, 2, "ascii");
  const checksum = header.reduce((sum, byte) => sum + byte, 0);
  header.write(`${checksum.toString(8).padStart(6, "0")}\0 `, 148, 8, "ascii");
  const padding = Buffer.alloc((512 - (bytes.length % 512)) % 512);
  return Buffer.concat([header, bytes, padding]);
}

export function buildContextTar({ dockerfile, files = [] }) {
  if (typeof dockerfile !== "string" || !dockerfile.trim()) throw new Error("dockerfile is required");
  if (!Array.isArray(files) || files.length > 100) throw new Error("files exceeds the bounded context");
  const entries = [{ path: "Dockerfile", content: dockerfile }, ...files];
  const seen = new Set();
  const chunks = [];
  let size = 0;
  for (const entry of entries) {
    if (!entry || typeof entry.path !== "string" || typeof entry.content !== "string") throw new Error("Fabric build files require path and content strings");
    if (!/^[A-Za-z0-9._/-]{1,240}$/.test(entry.path) || entry.path.startsWith("/") || entry.path.split("/").includes("..")) throw new Error(`Unsafe Fabric build path: ${entry.path}`);
    if (seen.has(entry.path)) throw new Error(`Duplicate Fabric build path: ${entry.path}`);
    seen.add(entry.path);
    const bytes = Buffer.from(entry.content, "utf8");
    size += bytes.length;
    if (size > MAX_CONTEXT_BYTES) throw new Error("Fabric build context exceeds 1 MiB");
    chunks.push(tarEntry(entry.path, bytes));
  }
  return Buffer.concat([...chunks, Buffer.alloc(1024)]);
}

export function validateRootlessInfo(info, { expectedRoot = "/home/rootless/.local/share/docker" } = {}) {
  const securityOptions = Array.isArray(info?.SecurityOptions) ? info.SecurityOptions.map(String) : [];
  const rootless = securityOptions.some((option) => /(?:name=)?rootless/i.test(option));
  const dockerRootDir = String(info?.DockerRootDir ?? "");
  const issues = [];
  if (!rootless) issues.push("daemon is not rootless");
  if (dockerRootDir !== expectedRoot) issues.push("daemon data root is not the dedicated Fabric root");
  if (info?.Name === "") issues.push("daemon identity is missing");
  return { ok: issues.length === 0, rootless, dockerRootDir, issues };
}

function serviceLimits(service) {
  const limits = {
    memoryMiB: service.memoryMiB ?? 512,
    cpuMillis: service.cpuMillis ?? 500,
    pids: service.pids ?? 128,
  };
  if (!Number.isSafeInteger(limits.memoryMiB) || limits.memoryMiB < 64 || limits.memoryMiB > 2048) throw new Error("memoryMiB must be between 64 and 2048");
  if (!Number.isSafeInteger(limits.cpuMillis) || limits.cpuMillis < 50 || limits.cpuMillis > 2000) throw new Error("cpuMillis must be between 50 and 2000");
  if (!Number.isSafeInteger(limits.pids) || limits.pids < 16 || limits.pids > 512) throw new Error("pids must be between 16 and 512");
  return limits;
}

function containerName(project, service) {
  return `qwatch-fabric-${project}-${service}`;
}

export class FabricController {
  constructor({ docker, expectedRoot = "/home/rootless/.local/share/docker" }) {
    this.docker = docker;
    this.expectedRoot = expectedRoot;
  }

  async status() {
    const info = await this.docker.info();
    const boundary = validateRootlessInfo(info, { expectedRoot: this.expectedRoot });
    if (!boundary.ok) throw new Error(`Fabric isolation validation failed: ${boundary.issues.join("; ")}`);
    return { ...boundary, daemonId: info.ID ?? null, serverVersion: info.ServerVersion ?? null, containers: Number(info.Containers ?? 0), images: Number(info.Images ?? 0), resourcePolicy: { maxMemoryMiBPerService: 2048, maxCpuMillisPerService: 2000, maxPidsPerService: 512, privateNetworksOnly: true, bindMounts: false, privileged: false, devices: false, hostNamespace: false, publishedPorts: false } };
  }

  async buildImage({ image, dockerfile, files = [] }) {
    await this.status();
    requireImage(image);
    if (!image.startsWith("qwatch-fabric/")) throw new Error("built images must use the qwatch-fabric/ namespace");
    const context = buildContextTar({ dockerfile, files });
    const result = await this.docker.buildImage({ image, context });
    return { ...result, contextHash: sha256(context), contextBytes: context.length };
  }

  async reconcileStack({ project, services }) {
    await this.status();
    requireName(project, "project");
    if (!Array.isArray(services) || services.length < 1 || services.length > 16) throw new Error("services must contain 1-16 entries");
    const serviceNames = new Set();
    for (const service of services) {
      assertAllowedKeys(service, new Set(["name", "image", "command", "environment", "memoryMiB", "cpuMillis", "pids", "readOnlyRoot", "volumes"]), "service");
      requireName(service?.name, "service.name");
      requireImage(service?.image);
      if (service.command !== undefined && (!Array.isArray(service.command) || service.command.length > 64 || service.command.some((entry) => typeof entry !== "string" || entry.length > 4096))) throw new Error("service.command must be a bounded string array");
      if (service.environment !== undefined && (!Array.isArray(service.environment) || service.environment.length > 100 || service.environment.some((entry) => typeof entry !== "string" || entry.length > 4096))) throw new Error("service.environment must be a bounded string array");
      if (service.readOnlyRoot !== undefined && typeof service.readOnlyRoot !== "boolean") throw new Error("service.readOnlyRoot must be a boolean");
      if (service.volumes !== undefined && (!Array.isArray(service.volumes) || service.volumes.length > 16)) throw new Error("service.volumes must be a bounded array");
      if (serviceNames.has(service.name)) throw new Error(`Duplicate Fabric service: ${service.name}`);
      serviceNames.add(service.name);
    }

    const networkName = `qwatch-fabric-${project}`;
    const labels = { "qwatch.fabric.project": project, "qwatch.fabric.managed": "true" };
    if (!await this.docker.inspectNetwork(networkName)) await this.docker.createNetwork(networkName, labels);

    const deployments = [];
    for (const service of services) {
      const limits = serviceLimits(service);
      const volumes = Array.isArray(service.volumes) ? service.volumes : [];
      const mounts = [];
      for (const volume of volumes) {
        assertAllowedKeys(volume, new Set(["name", "target", "readOnly"]), "volume");
        const volumeName = requireName(volume.name, "volume.name");
        if (typeof volume.target !== "string" || !volume.target.startsWith("/") || volume.target.includes("..")) throw new Error("volume.target must be an absolute container path");
        const qualified = `qwatch-fabric-${project}-${volumeName}`;
        if (!await this.docker.inspectVolume(qualified)) await this.docker.createVolume(qualified, { ...labels, "qwatch.fabric.volume": volumeName });
        mounts.push({ Type: "volume", Source: qualified, Target: volume.target, ReadOnly: volume.readOnly === true });
      }
      const desired = canonical({ project, service: service.name, image: service.image, command: service.command ?? [], environment: service.environment ?? [], limits, readOnlyRoot: service.readOnlyRoot !== false, mounts });
      const manifestHash = sha256(JSON.stringify(desired));
      const name = containerName(project, service.name);
      const existing = await this.docker.inspectContainer(name);
      if (existing && existing.Config?.Labels?.["qwatch.fabric.manifest-hash"] !== manifestHash) await this.docker.removeContainer(existing.Id ?? name);
      let container = existing?.Config?.Labels?.["qwatch.fabric.manifest-hash"] === manifestHash ? existing : null;
      if (!container) {
        const created = await this.docker.createContainer(name, {
          Image: service.image,
          Cmd: service.command ?? undefined,
          Env: service.environment ?? undefined,
          Labels: { ...labels, "qwatch.fabric.service": service.name, "qwatch.fabric.manifest-hash": manifestHash },
          HostConfig: {
            Memory: limits.memoryMiB * 1024 * 1024,
            NanoCpus: limits.cpuMillis * 1_000_000,
            PidsLimit: limits.pids,
            ReadonlyRootfs: service.readOnlyRoot !== false,
            CapDrop: ["ALL"],
            SecurityOpt: ["no-new-privileges"],
            Mounts: mounts,
            NetworkMode: networkName,
          },
          NetworkingConfig: { EndpointsConfig: { [networkName]: {} } },
        });
        container = { Id: created.Id, State: { Running: false } };
      }
      if (!container.State?.Running) await this.docker.startContainer(container.Id ?? name);
      deployments.push({ service: service.name, containerName: name, image: service.image, manifestHash, limits, state: "running" });
    }
    return { project, network: networkName, deployments };
  }

  async reconcileRepositoryRunner({ image = "qwatch-fabric/repository-runner:v1", token, publishedPort = 14600 }) {
    await this.status();
    if (image !== "qwatch-fabric/repository-runner:v1") throw new Error("Invalid protected repository-runner image");
    if (typeof token !== "string" || token.length < 16 || token.length > 256) throw new Error("Invalid protected repository-runner token");
    if (publishedPort !== 14600) throw new Error("Invalid protected repository-runner gateway port");
    const project = "repository-runner";
    const service = "runner";
    const networkName = `qwatch-fabric-${project}`;
    const labels = { "qwatch.fabric.project": project, "qwatch.fabric.managed": "true", "qwatch.fabric.protected-ingress": "repository-runner-v1" };
    if (!await this.docker.inspectNetwork(networkName)) await this.docker.createNetwork(networkName, labels);
    const volumeName = "qwatch-fabric-repository-runner-work";
    if (!await this.docker.inspectVolume(volumeName)) await this.docker.createVolume(volumeName, { ...labels, "qwatch.fabric.volume": "work" });
    const imageMetadata = await this.docker.inspectImage(image);
    if (!imageMetadata?.Id) throw new Error("Protected repository-runner image is missing an immutable image ID");
    const limits = { memoryMiB: 2048, cpuMillis: 2000, pids: 256 };
    const desired = canonical({ project, service, image, imageId: imageMetadata.Id, tokenHash: sha256(token), publishedPort, limits, volumeName });
    const manifestHash = sha256(JSON.stringify(desired));
    const name = containerName(project, service);
    const existing = await this.docker.inspectContainer(name);
    if (existing && existing.Config?.Labels?.["qwatch.fabric.manifest-hash"] !== manifestHash) await this.docker.removeContainer(existing.Id ?? name);
    let container = existing?.Config?.Labels?.["qwatch.fabric.manifest-hash"] === manifestHash ? existing : null;
    if (!container) {
      const created = await this.docker.createContainer(name, {
        Image: image,
        Env: [`RUNNER_TOKEN=${token}`, "PORT=4600", "RUNNER_ROOT=/work"],
        ExposedPorts: { "4600/tcp": {} },
        Labels: { ...labels, "qwatch.fabric.service": service, "qwatch.fabric.manifest-hash": manifestHash },
        HostConfig: {
          Memory: limits.memoryMiB * 1024 * 1024,
          NanoCpus: limits.cpuMillis * 1_000_000,
          PidsLimit: limits.pids,
          ReadonlyRootfs: true,
          CapDrop: ["ALL"],
          SecurityOpt: ["no-new-privileges"],
          Mounts: [{ Type: "volume", Source: volumeName, Target: "/work", ReadOnly: false }],
          Tmpfs: { "/tmp": "rw,exec,nosuid,nodev,size=536870912,mode=1777" },
          NetworkMode: networkName,
          PortBindings: { "4600/tcp": [{ HostIp: "0.0.0.0", HostPort: String(publishedPort) }] },
        },
        NetworkingConfig: { EndpointsConfig: { [networkName]: {} } },
      });
      container = { Id: created.Id, State: { Running: false } };
    }
    if (!container.State?.Running) await this.docker.startContainer(container.Id ?? name);
    return { project, service, containerName: name, image, imageId: imageMetadata.Id, manifestHash, limits, gateway: { kind: "fabric-control-only", port: publishedPort }, volume: volumeName, state: "running" };
  }

  async inspectStack({ project }) {
    await this.status();
    requireName(project, "project");
    const containers = await this.docker.listContainers(project);
    return { project, services: containers.map((container) => ({ id: container.Id, names: container.Names, image: container.Image, state: container.State, status: container.Status, service: container.Labels?.["qwatch.fabric.service"] ?? null, manifestHash: container.Labels?.["qwatch.fabric.manifest-hash"] ?? null })) };
  }

  async removeStack({ project }) {
    await this.status();
    requireName(project, "project");
    const containers = await this.docker.listContainers(project);
    for (const container of containers) await this.docker.removeContainer(container.Id);
    await this.docker.removeNetwork(`qwatch-fabric-${project}`);
    return { project, removedContainers: containers.length, retainedVolumes: true };
  }

  async call(name, args) {
    switch (name) {
      case "fabric_status": assertAllowedKeys(args, new Set(), "arguments"); return await this.status();
      case "fabric_image_build": assertAllowedKeys(args, new Set(["image", "dockerfile", "files"]), "arguments"); return await this.buildImage(args);
      case "fabric_stack_reconcile": assertAllowedKeys(args, new Set(["project", "services"]), "arguments"); return await this.reconcileStack(args);
      case "fabric_stack_inspect": assertAllowedKeys(args, new Set(["project"]), "arguments"); return await this.inspectStack(args);
      case "fabric_stack_remove": assertAllowedKeys(args, new Set(["project"]), "arguments"); return await this.removeStack(args);
      default: throw new Error(`Unsupported Fabric tool: ${name}`);
    }
  }
}
