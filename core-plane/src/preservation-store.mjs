import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, readFile, rm, rename, writeFile } from "node:fs/promises";
import path from "node:path";

const WORLD_SCOPES = new Set(["installation", "dao", "case", "run"]);
const CATALOG_KINDS = new Set(["capability", "workflow", "agent-profile", "schema", "dataset", "image", "deployment", "tool-catalog"]);
const CAPABILITY_STATES = new Set(["draft", "built", "published", "staged", "active", "rejected", "superseded"]);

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

function safeToken(value, name) {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,255}$/.test(value) || value.includes("..")) {
    throw new Error(`Invalid ${name}: ${value}`);
  }
  return value;
}

function scopeKey(scope) {
  if (!scope || !WORLD_SCOPES.has(scope.kind)) throw new Error(`Invalid scope kind: ${scope?.kind}`);
  if (scope.kind === "installation") {
    if (scope.id !== undefined && scope.id !== null && scope.id !== "installation") throw new Error("Installation scope cannot have a custom ID");
    return "installation";
  }
  return `${scope.kind}:${safeToken(scope.id, "scope ID")}`;
}

async function exists(target) {
  try {
    await readFile(target);
    return true;
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
}

async function syncDirectory(directory) {
  try {
    const handle = await open(directory, "r");
    await handle.sync();
    await handle.close();
  } catch {
    // Some platforms do not support syncing directory handles.
  }
}

async function atomicWrite(target, content, { replace = false } = {}) {
  await mkdir(path.dirname(target), { recursive: true });
  const temporary = `${target}.tmp-${process.pid}-${randomUUID()}`;
  await writeFile(temporary, content, { flag: "wx", mode: 0o600 });
  if (!replace && await exists(target)) {
    const current = await readFile(target);
    await rm(temporary);
    if (!current.equals(Buffer.from(content))) throw new Error(`Immutable record already exists: ${target}`);
    return false;
  }
  await rename(temporary, target);
  await syncDirectory(path.dirname(target));
  return true;
}

function recordFile(directory, ...identity) {
  return path.join(directory, `${sha256(identity.join("\0"))}.json`);
}

export class FilePreservationStore {
  constructor(root) {
    this.root = path.resolve(root);
    this.paths = {
      objects: path.join(this.root, "objects", "sha256"),
      objectMetadata: path.join(this.root, "object-metadata"),
      catalog: path.join(this.root, "catalog"),
      worlds: path.join(this.root, "worlds"),
      pointers: path.join(this.root, "active-worlds"),
      events: path.join(this.root, "events.jsonl"),
    };
    this.events = [];
    this.eventIds = new Set();
    this.scopeSequences = new Map();
    this.queue = Promise.resolve();
  }

  static async open(root) {
    const store = new FilePreservationStore(root);
    await Promise.all(Object.values(store.paths).filter((target) => !target.endsWith(".jsonl")).map((target) => mkdir(target, { recursive: true })));
    await store.#loadJournal();
    return store;
  }

  async #loadJournal() {
    let content = "";
    try {
      content = await readFile(this.paths.events, "utf8");
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
    for (const [index, line] of content.split(/\r?\n/).entries()) {
      if (!line) continue;
      let event;
      try {
        event = JSON.parse(line);
      } catch {
        throw new Error(`Corrupt event journal at line ${index + 1}`);
      }
      if (event.globalSequence !== this.events.length + 1) throw new Error(`Non-contiguous global event sequence at ${event.eventId}`);
      if (this.eventIds.has(event.eventId)) throw new Error(`Duplicate event ID: ${event.eventId}`);
      const key = scopeKey(event.scope);
      const expectedScopeSequence = (this.scopeSequences.get(key) ?? 0) + 1;
      if (event.scopeSequence !== expectedScopeSequence) throw new Error(`Non-contiguous scope event sequence at ${event.eventId}`);
      this.events.push(event);
      this.eventIds.add(event.eventId);
      this.scopeSequences.set(key, event.scopeSequence);
    }
  }

  #serialized(operation) {
    const result = this.queue.then(operation, operation);
    this.queue = result.catch(() => {});
    return result;
  }

  async putObject({ bytes, mediaType, semanticHash = null, createdAt, createdByRunId = null, provenance = {} }) {
    const content = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
    if (typeof mediaType !== "string" || !mediaType) throw new Error("Object mediaType is required");
    const byteHash = sha256(content);
    const objectId = `sha256:${byteHash}`;
    const objectPath = path.join(this.paths.objects, byteHash);
    const metadataPath = recordFile(this.paths.objectMetadata, objectId);
    await mkdir(this.paths.objects, { recursive: true });
    try {
      await writeFile(objectPath, content, { flag: "wx", mode: 0o600 });
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      if (sha256(await readFile(objectPath)) !== byteHash) throw new Error(`Stored object bytes are corrupt: ${objectId}`);
    }
    const metadata = {
      objectId,
      mediaType,
      byteHash,
      semanticHash,
      size: content.length,
      createdAt: createdAt ?? new Date().toISOString(),
      createdByRunId,
      provenance,
      storageLocations: [{ kind: "file", key: `objects/sha256/${byteHash}` }],
    };
    await atomicWrite(metadataPath, canonicalJson(metadata, true));
    return metadata;
  }

  async getObject(objectId) {
    const metadata = await this.getObjectMetadata(objectId);
    const content = await readFile(path.join(this.paths.objects, metadata.byteHash));
    if (content.length !== metadata.size || sha256(content) !== metadata.byteHash) throw new Error(`Stored object verification failed: ${objectId}`);
    return { metadata, bytes: content };
  }

  async getObjectMetadata(objectId) {
    safeToken(objectId, "object ID");
    try {
      return JSON.parse(await readFile(recordFile(this.paths.objectMetadata, objectId), "utf8"));
    } catch (error) {
      if (error?.code === "ENOENT") throw new Error(`Unknown object: ${objectId}`);
      throw error;
    }
  }

  async publishCatalogVersion({ kind, id, version, lifecycleState = "published", manifestObjectId, createdAt, createdByAgentRunId = null, metadata = {} }) {
    if (!CATALOG_KINDS.has(kind)) throw new Error(`Invalid catalog kind: ${kind}`);
    safeToken(id, "catalog ID");
    safeToken(version, "catalog version");
    if (!CAPABILITY_STATES.has(lifecycleState)) throw new Error(`Invalid lifecycle state: ${lifecycleState}`);
    if (manifestObjectId) await this.getObjectMetadata(manifestObjectId);
    const record = { kind, id, version, lifecycleState, manifestObjectId: manifestObjectId ?? null, createdAt: createdAt ?? new Date().toISOString(), createdByAgentRunId, metadata };
    await atomicWrite(recordFile(this.paths.catalog, kind, id, version), canonicalJson(record, true));
    return record;
  }

  async getCatalogVersion(kind, id, version) {
    try {
      return JSON.parse(await readFile(recordFile(this.paths.catalog, kind, id, version), "utf8"));
    } catch (error) {
      if (error?.code === "ENOENT") throw new Error(`Unknown catalog version: ${kind}/${id}@${version}`);
      throw error;
    }
  }

  async createWorldRevision(world) {
    safeToken(world.worldRevisionId, "World revision ID");
    const key = scopeKey(world.scope);
    if (world.parentWorldRevisionId) await this.getWorldRevision(world.parentWorldRevisionId);
    for (const binding of Object.values(world.capabilityBindings ?? {})) {
      await this.getCatalogVersion("capability", binding.id, binding.version);
    }
    const record = {
      worldRevisionId: world.worldRevisionId,
      parentWorldRevisionId: world.parentWorldRevisionId ?? null,
      scope: world.scope,
      scopeKey: key,
      rootAgentProfileVersion: world.rootAgentProfileVersion,
      cognitiveRouterVersion: world.cognitiveRouterVersion,
      capabilityBindings: world.capabilityBindings ?? {},
      workflowBindings: world.workflowBindings ?? {},
      toolCatalogVersion: world.toolCatalogVersion ?? null,
      imageDigests: world.imageDigests ?? {},
      deploymentBindings: world.deploymentBindings ?? {},
      datasetBindings: world.datasetBindings ?? {},
      resourceBindings: world.resourceBindings ?? {},
      schedules: world.schedules ?? [],
      subscriptions: world.subscriptions ?? [],
      compatibilityBindings: world.compatibilityBindings ?? {},
      createdByAgentRunId: world.createdByAgentRunId ?? null,
      createdAt: world.createdAt ?? new Date().toISOString(),
    };
    await atomicWrite(recordFile(this.paths.worlds, world.worldRevisionId), canonicalJson(record, true));
    return record;
  }

  async getWorldRevision(worldRevisionId) {
    try {
      return JSON.parse(await readFile(recordFile(this.paths.worlds, worldRevisionId), "utf8"));
    } catch (error) {
      if (error?.code === "ENOENT") throw new Error(`Unknown World revision: ${worldRevisionId}`);
      throw error;
    }
  }

  async getActiveWorld(scope) {
    const key = scopeKey(scope);
    try {
      return JSON.parse(await readFile(recordFile(this.paths.pointers, key), "utf8"));
    } catch (error) {
      if (error?.code === "ENOENT") return null;
      throw error;
    }
  }

  async setActiveWorld({ scope, worldRevisionId, expectedCurrent = undefined, changedAt, actor = "operator" }) {
    return await this.#serialized(async () => {
      const world = await this.getWorldRevision(worldRevisionId);
      const key = scopeKey(scope);
      if (world.scopeKey !== key) throw new Error(`World ${worldRevisionId} belongs to ${world.scopeKey}, not ${key}`);
      const current = await this.getActiveWorld(scope);
      if (expectedCurrent !== undefined && (current?.worldRevisionId ?? null) !== expectedCurrent) {
        throw new Error(`Active World compare-and-swap failed for ${key}`);
      }
      const pointer = { scope, scopeKey: key, worldRevisionId, previousWorldRevisionId: current?.worldRevisionId ?? null, changedAt: changedAt ?? new Date().toISOString(), actor };
      await atomicWrite(recordFile(this.paths.pointers, key), canonicalJson(pointer, true), { replace: true });
      return pointer;
    });
  }

  async appendEvent(input) {
    return await this.#serialized(async () => {
      const eventId = input.eventId ?? randomUUID();
      safeToken(eventId, "event ID");
      if (this.eventIds.has(eventId)) throw new Error(`Duplicate event ID: ${eventId}`);
      if (input.worldRevisionId) await this.getWorldRevision(input.worldRevisionId);
      if (input.payloadObjectId) await this.getObjectMetadata(input.payloadObjectId);
      if (input.causationId && !this.eventIds.has(input.causationId)) throw new Error(`Unknown causation event: ${input.causationId}`);
      const key = scopeKey(input.scope);
      const event = {
        eventId,
        eventType: safeToken(input.eventType, "event type"),
        globalSequence: this.events.length + 1,
        scopeSequence: (this.scopeSequences.get(key) ?? 0) + 1,
        occurredAt: input.occurredAt ?? new Date().toISOString(),
        recordedAt: input.recordedAt ?? new Date().toISOString(),
        worldRevisionId: input.worldRevisionId ?? null,
        scope: input.scope,
        actor: input.actor,
        correlationId: input.correlationId ?? eventId,
        causationId: input.causationId ?? null,
        payloadObjectId: input.payloadObjectId ?? null,
        provenance: input.provenance ?? {},
      };
      const handle = await open(this.paths.events, "a", 0o600);
      await handle.write(`${JSON.stringify(event)}\n`);
      await handle.sync();
      await handle.close();
      this.events.push(event);
      this.eventIds.add(eventId);
      this.scopeSequences.set(key, event.scopeSequence);
      return event;
    });
  }

  listEvents({ scope = null, correlationId = null } = {}) {
    const key = scope ? scopeKey(scope) : null;
    return this.events.filter((event) => (!key || scopeKey(event.scope) === key) && (!correlationId || event.correlationId === correlationId));
  }
}
