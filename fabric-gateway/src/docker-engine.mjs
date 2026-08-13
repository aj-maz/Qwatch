import { randomUUID } from "node:crypto";

const REQUEST_TIMEOUT_MS = 30_000;

function encodeFilters(filters) {
  return encodeURIComponent(JSON.stringify(filters));
}

export class DockerEngineClient {
  constructor({ baseUrl, fetchImpl = fetch }) {
    if (!baseUrl) throw new Error("FABRIC_DOCKER_URL is required");
    this.baseUrl = baseUrl.replace(/\/$/, "");
    this.fetchImpl = fetchImpl;
  }

  async request(method, pathname, { body, headers = {}, timeoutMs = REQUEST_TIMEOUT_MS, allowNotFound = false, text = false, buffer = false } = {}) {
    const response = await this.fetchImpl(`${this.baseUrl}${pathname}`, { method, body, headers, signal: AbortSignal.timeout(timeoutMs) });
    if (buffer && response.ok) return Buffer.from(await response.arrayBuffer());
    const raw = await response.text();
    if (allowNotFound && response.status === 404) return null;
    if (!response.ok) {
      let message = raw;
      try { message = JSON.parse(raw).message ?? raw; } catch {}
      throw new Error(`Fabric Docker API ${method} ${pathname} returned ${response.status}: ${String(message).slice(0, 500)}`);
    }
    if (text) return raw;
    return raw ? JSON.parse(raw) : {};
  }

  async info() {
    return await this.request("GET", "/info");
  }

  async buildImage({ image, context }) {
    const output = await this.request("POST", `/build?t=${encodeURIComponent(image)}&rm=1&forcerm=1`, { body: context, headers: { "content-type": "application/x-tar" }, timeoutMs: 15 * 60_000, text: true });
    const messages = output.split("\n").filter(Boolean).map((line) => {
      try { return JSON.parse(line); } catch { return { stream: line }; }
    });
    const failure = messages.find((message) => message.error || message.errorDetail?.message);
    if (failure) throw new Error(`Fabric image build failed: ${failure.error ?? failure.errorDetail.message}`);
    const imageId = [...messages].reverse().find((message) => message.aux?.ID)?.aux.ID ?? null;
    return { image, imageId, steps: messages.filter((message) => message.stream).length };
  }

  async inspectImage(image) {
    return await this.request("GET", `/images/${encodeURIComponent(image)}/json`, { allowNotFound: true });
  }

  async exportImage(image) {
    const metadata = await this.inspectImage(image);
    if (!metadata) throw new Error(`Fabric image is missing: ${image}`);
    const bytes = await this.request("GET", `/images/${encodeURIComponent(image)}/get`, { timeoutMs: 15 * 60_000, buffer: true });
    return { bytes, imageId: metadata.Id ?? null };
  }

  async importImage(bytes) {
    return await this.request("POST", "/images/load?quiet=1", { body: bytes, headers: { "content-type": "application/x-tar" }, timeoutMs: 15 * 60_000, text: true });
  }

  async inspectNetwork(name) {
    return await this.request("GET", `/networks/${encodeURIComponent(name)}`, { allowNotFound: true });
  }

  async createNetwork(name, labels) {
    return await this.request("POST", "/networks/create", { body: JSON.stringify({ Name: name, Driver: "bridge", Internal: false, Attachable: false, Labels: labels }), headers: { "content-type": "application/json" } });
  }

  async removeNetwork(name) {
    return await this.request("DELETE", `/networks/${encodeURIComponent(name)}`, { allowNotFound: true });
  }

  async inspectVolume(name) {
    return await this.request("GET", `/volumes/${encodeURIComponent(name)}`, { allowNotFound: true });
  }

  async createVolume(name, labels) {
    return await this.request("POST", "/volumes/create", { body: JSON.stringify({ Name: name, Driver: "local", Labels: labels }), headers: { "content-type": "application/json" } });
  }

  async exportVolume({ volume, image }) {
    if (!await this.inspectVolume(volume)) throw new Error(`Fabric volume is missing: ${volume}`);
    if (!await this.inspectImage(image)) throw new Error(`Fabric helper image is missing: ${image}`);
    const name = `qwatch-snapshot-${randomUUID()}`;
    const created = await this.createContainer(name, {
      Image: image,
      Cmd: ["true"],
      Labels: { "qwatch.fabric.protected-operation": "volume-export" },
      HostConfig: { NetworkMode: "none", ReadonlyRootfs: true, CapDrop: ["ALL"], SecurityOpt: ["no-new-privileges"], Mounts: [{ Type: "volume", Source: volume, Target: "/snapshot", ReadOnly: true }] },
    });
    try {
      return await this.request("GET", `/containers/${encodeURIComponent(created.Id)}/archive?path=${encodeURIComponent("/snapshot")}`, { timeoutMs: 15 * 60_000, buffer: true });
    } finally {
      await this.removeContainer(created.Id);
    }
  }

  async importVolume({ volume, image, bytes, labels = {} }) {
    if (!await this.inspectImage(image)) throw new Error(`Fabric helper image is missing: ${image}`);
    if (!await this.inspectVolume(volume)) await this.createVolume(volume, labels);
    const name = `qwatch-restore-${randomUUID()}`;
    const created = await this.createContainer(name, {
      Image: image,
      Cmd: ["true"],
      Labels: { "qwatch.fabric.protected-operation": "volume-import" },
      // Docker's archive API rejects extraction when the container rootfs is
      // read-only, even when every archive entry lands on a writable volume
      // mount. The helper is disposable and remains networkless,
      // capability-free, no-new-privileges, and limited to this named volume.
      HostConfig: { NetworkMode: "none", ReadonlyRootfs: false, CapDrop: ["ALL"], SecurityOpt: ["no-new-privileges"], Mounts: [{ Type: "volume", Source: volume, Target: "/snapshot", ReadOnly: false }] },
    });
    try {
      await this.request("PUT", `/containers/${encodeURIComponent(created.Id)}/archive?path=${encodeURIComponent("/")}`, { body: bytes, headers: { "content-type": "application/x-tar" }, timeoutMs: 15 * 60_000 });
      return { volume, restoredBytes: bytes.length };
    } finally {
      await this.removeContainer(created.Id);
    }
  }

  async inspectContainer(name) {
    return await this.request("GET", `/containers/${encodeURIComponent(name)}/json`, { allowNotFound: true });
  }

  async createContainer(name, config) {
    return await this.request("POST", `/containers/create?name=${encodeURIComponent(name)}`, { body: JSON.stringify(config), headers: { "content-type": "application/json" } });
  }

  async startContainer(id) {
    return await this.request("POST", `/containers/${encodeURIComponent(id)}/start`);
  }

  async waitContainer(id, { timeoutMs = 120_000 } = {}) {
    return await this.request("POST", `/containers/${encodeURIComponent(id)}/wait?condition=not-running`, { timeoutMs });
  }

  async containerLogs(id, { timeoutMs = 30_000 } = {}) {
    return await this.request("GET", `/containers/${encodeURIComponent(id)}/logs?stdout=1&stderr=1&timestamps=0`, { timeoutMs, buffer: true });
  }

  async removeContainer(id) {
    return await this.request("DELETE", `/containers/${encodeURIComponent(id)}?force=1&v=0`, { allowNotFound: true });
  }

  async listContainers(project) {
    const filters = encodeFilters({ label: [`qwatch.fabric.project=${project}`] });
    return await this.request("GET", `/containers/json?all=1&filters=${filters}`);
  }
}
