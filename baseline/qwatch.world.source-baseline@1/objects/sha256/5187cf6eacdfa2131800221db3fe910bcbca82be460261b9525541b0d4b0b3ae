import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export const READ_ONLY_RPC_METHODS = new Set([
  "eth_chainId",
  "eth_blockNumber",
  "eth_getBlockByNumber",
  "eth_getBlockByHash",
  "eth_getCode",
  "eth_getStorageAt",
  "eth_call",
  "eth_getLogs",
  "eth_getTransactionByHash",
  "eth_getTransactionReceipt",
]);

function endpointFingerprint(endpoint) {
  return createHash("sha256").update(endpoint).digest("hex");
}

function endpointHost(endpoint) {
  try {
    const url = new URL(endpoint);
    const defaultPort = (url.protocol === "https:" && (!url.port || url.port === "443")) || (url.protocol === "http:" && (!url.port || url.port === "80"));
    return defaultPort || !url.port ? url.hostname : `${url.hostname}:${url.port}`;
  } catch {
    return "invalid";
  }
}

function parsedEndpoint(value, { publicEndpoint = false } = {}) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("invalid_url");
  }
  if (!(["http:", "https:"].includes(url.protocol)) || url.hash) throw new Error("invalid_url");
  if (publicEndpoint) {
    const credentialLikePath = url.pathname.split("/").filter(Boolean).some((segment) => segment.length >= 20 && /^[A-Za-z0-9_-]+$/.test(segment));
    if (url.protocol !== "https:" || url.username || url.password || url.search || credentialLikePath) throw new Error("unsafe_public_endpoint");
  }
  return url;
}

function privateIpv4(address) {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;
  const [a, b] = parts;
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
}

function privateIp(address) {
  const value = address.replace(/^\[|\]$/g, "");
  const version = isIP(value);
  if (version === 4) return privateIpv4(value);
  if (version === 6) {
    const normalized = value.toLowerCase();
    if (normalized.startsWith("::ffff:")) return privateIpv4(normalized.slice(7));
    return normalized === "::" || normalized === "::1" || normalized.startsWith("fc") || normalized.startsWith("fd") || /^fe[89ab]/.test(normalized) || normalized.startsWith("ff");
  }
  return true;
}

async function withDeadline(promise, timeoutMs, code) {
  let timeout;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error(code)), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

async function assertPublicEndpoint(url, resolveHost, dnsTimeoutMs) {
  if (/^(?:localhost|.*\.localhost)$/i.test(url.hostname)) throw new Error("unsafe_public_endpoint");
  let addresses;
  try {
    addresses = isIP(url.hostname)
      ? [{ address: url.hostname }]
      : await withDeadline(resolveHost(url.hostname, { all: true }), dnsTimeoutMs, "dns_timeout");
  } catch {
    throw new Error("unsafe_public_endpoint");
  }
  if (!addresses.length || addresses.some((entry) => privateIp(entry.address))) throw new Error("unsafe_public_endpoint");
}

function errorCode(error) {
  const message = String(error?.message ?? error ?? "");
  if (/invalid_url/.test(message)) return "invalid_url";
  if (/unsafe_public_endpoint/.test(message)) return "unsafe_public_endpoint";
  if (/chain_id_mismatch/.test(message)) return "chain_id_mismatch";
  if (/method_not_allowed/.test(message)) return "method_not_allowed";
  if (/unsupported_rpc|rpc_error|invalid_rpc_response|response_too_large/.test(message)) return "unsupported_rpc";
  if (/rate|capacity|too many|429/i.test(message)) return "rate_limited";
  if (/timeout|abort/i.test(message)) return "timeout";
  return "unreachable";
}

async function jsonRpc(fetchImpl, endpoint, method, params, { requestTimeoutMs, maxAttempts }) {
  if (!READ_ONLY_RPC_METHODS.has(method)) throw new Error("method_not_allowed");
  let lastError;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      const response = await fetchImpl(endpoint, {
        method: "POST",
        redirect: "error",
        headers: { "Content-Type": "application/json", "User-Agent": "Qwatch-DAO-Security/0.1" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(requestTimeoutMs),
      });
      const text = await response.text();
      if (text.length > 5 * 1024 * 1024) throw new Error("response_too_large");
      let body;
      try {
        body = JSON.parse(text || "{}");
      } catch {
        throw new Error("invalid_rpc_response");
      }
      if (!response.ok || body.error) throw new Error(response.status === 429 ? "rate_limited" : "rpc_error");
      return body.result;
    } catch (error) {
      lastError = error;
      if (attempt < maxAttempts - 1) {
        const rateLimited = errorCode(error) === "rate_limited";
        await new Promise((resolve) => setTimeout(resolve, rateLimited ? 2_000 * (attempt + 1) : 250 * (attempt + 1)));
      }
    }
  }
  throw new Error(errorCode(lastError));
}

function publicDescription(provider) {
  return {
    id: provider.id,
    providerId: provider.id,
    chainId: provider.chainId,
    name: provider.name,
    kind: provider.kind,
    scope: provider.scope,
    endpointHost: provider.endpointHost,
    rateLimited: provider.rateLimited,
    documentationUrl: provider.documentationUrl ?? null,
    preferred: provider.preferred,
    status: provider.status,
    supportedFeatures: provider.supportedFeatures ?? [],
    latencyMs: provider.latencyMs,
    failureCount: provider.failureCount ?? 0,
    lastErrorCode: provider.lastErrorCode,
    lastCheckedAt: provider.lastCheckedAt,
  };
}

function tier(provider, daoId) {
  if (provider.kind === "user_private" && provider.scope === "dao" && provider.daoId === daoId && provider.preferred) return 1;
  if (provider.kind === "user_private" && provider.scope === "global" && provider.preferred) return 2;
  if (provider.kind === "environment") return 3;
  if (provider.kind === "user_private" && provider.scope === "dao" && provider.daoId === daoId) return 4;
  if (provider.kind === "user_private" && provider.scope === "global") return 5;
  if (provider.kind === "discovered_public") return 6;
  return 99;
}

export function createRpcProviderRegistry({
  configuredUrls = {},
  persistedProviders = [],
  fetchImpl = fetch,
  resolveHost = lookup,
  dnsTimeoutMs = 5_000,
  requestTimeoutMs = 8_000,
  maxAttempts = 2,
  registrationTimeoutMs = 30_000,
} = {}) {
  const providers = new Map();
  const queues = new Map();
  const lastStartedAt = new Map();

  function put(provider) {
    if (!provider?.url || !Number.isInteger(Number(provider.chainId))) return null;
    const normalized = {
      ...provider,
      id: provider.id ?? provider.providerId,
      chainId: Number(provider.chainId),
      endpointHost: provider.endpointHost ?? endpointHost(provider.url),
      enabled: provider.enabled !== false,
      preferred: provider.preferred === true,
      status: provider.status ?? "healthy",
      scope: provider.scope ?? "global",
      supportedFeatures: provider.supportedFeatures ?? ["basic"],
      failureCount: provider.failureCount ?? 0,
    };
    providers.set(normalized.id, normalized);
    return normalized;
  }

  for (const [chainIdText, url] of Object.entries(configuredUrls)) {
    const chainId = Number(chainIdText);
    if (!Number.isInteger(chainId) || typeof url !== "string" || !url) continue;
    try {
      parsedEndpoint(url);
      put({
        id: `environment-${chainId}`,
        chainId,
        name: `Environment RPC for chain ${chainId}`,
        url,
        kind: "environment",
        rateLimited: false,
        preferred: true,
        status: "healthy",
      });
    } catch {
      // Invalid environment values are ignored and will surface as no provider.
    }
  }
  for (const provider of persistedProviders) {
    put({ ...provider, id: provider.providerId, url: provider.endpoint, rateLimited: provider.kind === "discovered_public" });
  }

  function eligible(chainId, { daoId, requiredFeatures = [] } = {}) {
    const now = Date.now();
    return [...providers.values()]
      .filter((provider) => provider.enabled && provider.status !== "forgotten" && provider.chainId === Number(chainId))
      .filter((provider) => provider.scope !== "dao" || provider.daoId === daoId)
      .filter((provider) => requiredFeatures.every((feature) => provider.supportedFeatures.includes(feature)))
      .filter((provider) => !provider.cooldownUntil || provider.cooldownUntil <= now)
      .sort((left, right) => tier(left, daoId) - tier(right, daoId)
        || (right.lastCheckedAt ?? 0) - (left.lastCheckedAt ?? 0)
        || (left.latencyMs ?? Number.MAX_SAFE_INTEGER) - (right.latencyMs ?? Number.MAX_SAFE_INTEGER)
        || left.id.localeCompare(right.id));
  }

  async function scheduledCall(provider, method, params) {
    const previous = queues.get(provider.id) ?? Promise.resolve();
    const minimumIntervalMs = provider.rateLimited ? 500 : 0;
    const current = previous.catch(() => {}).then(async () => {
      const elapsed = Date.now() - (lastStartedAt.get(provider.id) ?? 0);
      if (elapsed < minimumIntervalMs) await new Promise((resolve) => setTimeout(resolve, minimumIntervalMs - elapsed));
      lastStartedAt.set(provider.id, Date.now());
      try {
        if (provider.kind === "discovered_public") await assertPublicEndpoint(parsedEndpoint(provider.url, { publicEndpoint: true }), resolveHost, dnsTimeoutMs);
        const result = await jsonRpc(fetchImpl, provider.url, method, params, { requestTimeoutMs, maxAttempts });
        provider.failureCount = 0;
        provider.lastErrorCode = undefined;
        return result;
      } catch (error) {
        provider.failureCount = (provider.failureCount ?? 0) + 1;
        provider.lastErrorCode = errorCode(error);
        provider.cooldownUntil = Date.now() + Math.min(60_000, 1_000 * (2 ** Math.min(provider.failureCount, 6)));
        throw new Error(provider.lastErrorCode);
      }
    });
    queues.set(provider.id, current.catch(() => {}));
    return await current;
  }

  async function validateAndPut({ endpoint, expectedChainId, kind, scope = "global", daoId, documentationUrl, preferred = false }) {
    const publicEndpoint = kind === "discovered_public";
    const url = parsedEndpoint(endpoint, { publicEndpoint });
    if (publicEndpoint) await assertPublicEndpoint(url, resolveHost, dnsTimeoutMs);
    const startedAt = Date.now();
    let reportedChainId;
    let blockNumber;
    try {
      const [chainHex, blockHex] = await Promise.all([
        jsonRpc(fetchImpl, endpoint, "eth_chainId", [], { requestTimeoutMs, maxAttempts }),
        jsonRpc(fetchImpl, endpoint, "eth_blockNumber", [], { requestTimeoutMs, maxAttempts }),
      ]);
      reportedChainId = Number.parseInt(chainHex, 16);
      blockNumber = Number.parseInt(blockHex, 16);
      if (!Number.isInteger(reportedChainId) || !Number.isInteger(blockNumber)) throw new Error("invalid_rpc_response");
      if (Number.isInteger(expectedChainId) && reportedChainId !== Number(expectedChainId)) throw new Error("chain_id_mismatch");
      const head = await jsonRpc(fetchImpl, endpoint, "eth_getBlockByNumber", [blockHex, false], { requestTimeoutMs, maxAttempts });
      if (!head || typeof head !== "object") throw new Error("invalid_rpc_response");
    } catch (error) {
      throw new Error(errorCode(error));
    }
    const fingerprint = endpointFingerprint(endpoint);
    const identityHash = createHash("sha256").update(`${fingerprint}:${scope}:${scope === "dao" ? daoId : "global"}`).digest("hex");
    const id = `rpc_${identityHash.slice(0, 20)}`;
    if (kind === "user_private" && preferred) {
      for (const existing of providers.values()) {
        if (existing.kind === "user_private" && existing.chainId === reportedChainId && existing.scope === scope && existing.daoId === (scope === "dao" ? daoId : undefined)) {
          existing.enabled = false;
          existing.preferred = false;
        }
      }
    }
    const provider = put({
      id,
      chainId: reportedChainId,
      expectedChainId: Number.isInteger(expectedChainId) ? Number(expectedChainId) : undefined,
      name: `${kind === "user_private" ? "User" : "Discovered public"} RPC for chain ${reportedChainId}`,
      url: endpoint,
      endpointFingerprint: fingerprint,
      kind,
      scope,
      daoId: scope === "dao" ? daoId : undefined,
      rateLimited: publicEndpoint,
      documentationUrl,
      preferred,
      status: "healthy",
      supportedFeatures: ["basic"],
      reportedBlockNumber: blockNumber,
      latencyMs: Date.now() - startedAt,
      failureCount: 0,
      lastCheckedAt: Date.now(),
    });
    return provider;
  }

  return {
    get(chainId, options = {}) {
      return eligible(chainId, options)[0] ?? null;
    },
    describe(chainIds, options = {}) {
      const requested = Array.isArray(chainIds) && chainIds.length ? new Set(chainIds.map(Number)) : null;
      return [...providers.values()]
        .filter((provider) => provider.enabled && (!requested || requested.has(provider.chainId)))
        .filter((provider) => provider.scope !== "dao" || provider.daoId === options.daoId)
        .sort((left, right) => left.chainId - right.chainId || tier(left, options.daoId) - tier(right, options.daoId) || left.id.localeCompare(right.id))
        .map(publicDescription);
    },
    async call(chainId, method, params, options = {}) {
      if (!READ_ONLY_RPC_METHODS.has(method)) throw new Error("method_not_allowed");
      const candidates = eligible(chainId, options);
      if (!candidates.length) throw new Error(`no_provider_for_chain_${Number(chainId)}`);
      let lastError;
      for (const provider of candidates) {
        try {
          return { result: await scheduledCall(provider, method, params), provider };
        } catch (error) {
          lastError = error;
        }
      }
      throw new Error(errorCode(lastError));
    },
    async probe(chainId, options = {}) {
      const provider = eligible(chainId, options)[0];
      if (!provider) return { chainId: Number(chainId), available: false, reason: "no_provider" };
      try {
        const [reportedChainId, blockNumber] = await Promise.all([
          scheduledCall(provider, "eth_chainId", []),
          scheduledCall(provider, "eth_blockNumber", []),
        ]);
        const numericChainId = Number.parseInt(reportedChainId, 16);
        provider.lastCheckedAt = Date.now();
        provider.reportedBlockNumber = Number.parseInt(blockNumber, 16);
        provider.status = numericChainId === Number(chainId) ? "healthy" : "invalid";
        return {
          chainId: Number(chainId),
          available: numericChainId === Number(chainId),
          reportedChainId: numericChainId,
          blockNumber: provider.reportedBlockNumber,
          provider: publicDescription(provider),
          reason: numericChainId === Number(chainId) ? null : "chain_id_mismatch",
        };
      } catch (error) {
        return { chainId: Number(chainId), available: false, provider: publicDescription(provider), reason: errorCode(error) };
      }
    },
    async registerUser(input) {
      return await withDeadline(validateAndPut({ ...input, kind: "user_private" }), registrationTimeoutMs, "registration_timeout");
    },
    async registerPublic(input) {
      return await withDeadline(
        validateAndPut({ ...input, kind: "discovered_public", scope: "global", preferred: false }),
        registrationTimeoutMs,
        "registration_timeout",
      );
    },
    forget(providerId) {
      const provider = providers.get(providerId);
      if (!provider || provider.kind !== "user_private") throw new Error("provider_not_found");
      provider.url = undefined;
      provider.enabled = false;
      provider.preferred = false;
      provider.status = "forgotten";
      return publicDescription(provider);
    },
    persistable(provider) {
      return {
        providerId: provider.id,
        endpoint: provider.url,
        endpointFingerprint: provider.endpointFingerprint ?? endpointFingerprint(provider.url),
        endpointHost: provider.endpointHost,
        chainId: provider.chainId,
        expectedChainId: provider.expectedChainId,
        kind: provider.kind,
        scope: provider.scope,
        daoId: provider.daoId,
        source: provider.kind === "user_private" ? "chat" : "agent_web",
        documentationUrl: provider.documentationUrl,
        preferred: provider.preferred,
        status: provider.status,
        reportedBlockNumber: provider.reportedBlockNumber,
        supportedFeatures: provider.supportedFeatures,
        latencyMs: provider.latencyMs,
        failureCount: provider.failureCount,
        lastErrorCode: provider.lastErrorCode,
        lastCheckedAt: provider.lastCheckedAt,
      };
    },
  };
}

export { endpointFingerprint, endpointHost };
