export class FabricExtensionClient {
  constructor({ baseUrl, token, fetchImpl = fetch }) {
    if (!baseUrl || !token) throw new Error("Protected Fabric extension URL and token are required");
    this.baseUrl = baseUrl.replace(/\/$/, "");
    this.token = token;
    this.fetchImpl = fetchImpl;
  }

  async #call(path, body, timeoutMs) {
    const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${this.token}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const value = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(value.error ?? `Protected Fabric extension endpoint returned ${response.status}`);
    return value;
  }

  async build(definition) {
    return await this.#call("/extensions/build", { extensionId: definition.extensionId, requestHash: definition.requestHash, source: definition.source }, 20 * 60_000);
  }

  async run({ imageDigest, arguments: args, networkPolicy = "none" }) {
    return await this.#call("/extensions/run", { imageDigest, arguments: args, networkPolicy }, 3 * 60_000);
  }
}
