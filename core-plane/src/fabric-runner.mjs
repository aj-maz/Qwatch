import { createHash } from "node:crypto";

const RUNNER_PATHS = new Set([
  "/tasks/intake",
  "/tasks/extraction",
  "/tasks/compile",
  "/tasks/facts",
  "/capabilities/repository/search",
  "/capabilities/repository/read",
  "/capabilities/analysis/slither",
]);

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

export class FabricRunnerClient {
  constructor({ baseUrl, token, fetchImpl = fetch }) {
    if (!baseUrl || !token) throw new Error("Fabric runner URL and token are required");
    this.baseUrl = baseUrl.replace(/\/$/, "");
    this.token = token;
    this.fetchImpl = fetchImpl;
  }

  async call(path, body) {
    if (!RUNNER_PATHS.has(path)) throw new Error("Invalid Fabric runner path");
    const response = await this.fetchImpl(`${this.baseUrl}/runner/call`, {
      method: "POST",
      headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json" },
      body: JSON.stringify({ path, body }),
      signal: AbortSignal.timeout(15 * 60_000),
    });
    const value = await response.json().catch(() => ({ error: "Fabric runner returned invalid JSON" }));
    return { status: response.status, value };
  }

  async control(operation, body = {}) {
    if (!new Set(["build", "reconcile"]).has(operation)) throw new Error("Invalid Fabric runner control operation");
    const response = await this.fetchImpl(`${this.baseUrl}/runner/${operation}`, { method: "POST", headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(15 * 60_000) });
    const value = await response.json().catch(() => ({ error: "Fabric runner control returned invalid JSON" }));
    if (!response.ok) throw new Error(value.error ?? `Fabric runner control returned ${response.status}`);
    return value;
  }
}

export async function publishRunnerArtifact(store, responseValue, { runnerPath }) {
  const artifact = responseValue?.artifact;
  const value = responseValue?.profile ?? responseValue?.result;
  if (!artifact || value === undefined) return responseValue;
  if (typeof artifact.relativePath !== "string" || !/^runs\/[A-Za-z0-9_-]{6,128}\/artifacts\/[A-Za-z0-9._/-]+$/.test(artifact.relativePath) || artifact.relativePath.includes("..")) throw new Error("Invalid runner artifact path");
  const bytes = Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8");
  if (artifact.size !== bytes.length || artifact.contentHash !== sha256(bytes)) throw new Error("Runner artifact bytes do not match the declared hash and size");
  const object = await store.putObject({ bytes, mediaType: artifact.mimeType ?? "application/json", provenance: { kind: "fabric-runner-artifact", runnerPath, relativePath: artifact.relativePath, contentHash: artifact.contentHash } });
  return { ...responseValue, artifact: { ...artifact, objectId: object.objectId, byteHash: object.byteHash } };
}
