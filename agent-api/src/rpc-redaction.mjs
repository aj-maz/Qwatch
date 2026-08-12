import { createHash, randomUUID } from "node:crypto";

const URL_PATTERN = /https?:\/\/[^\s<>"'`]+/gi;
const RPC_CONTEXT_PATTERN = /\b(?:rpc|endpoint|provider|node|alchemy|infura|quicknode|ankr|chainstack|ethereum|mainnet|sepolia|optimism|arbitrum|polygon|base|avalanche|bsc|binance|gnosis|fantom|celo)\b/i;
const RPC_HOST_PATTERN = /(?:alchemy\.com|infura\.io|quiknode\.pro|quicknode\.com|ankr\.com|chainstack\.com|drpc\.org|llamarpc\.com|blastapi\.io|onfinality\.io|publicnode\.com)$/i;
const RPC_KEY_PATTERN = /(?:^|[?&])(?:api[_-]?key|token|key|project[_-]?id|secret)=/i;
const PUBLIC_EVIDENCE_HOST_PATTERN = /^(?:github\.com|www\.tally\.xyz)$/i;
const DOCUMENTATION_HOST_PATTERN = /^(?:docs\.|documentation\.|developer\.)/i;
const DOCUMENTATION_PATH_PATTERN = /^\/(?:docs?|documentation|guides?|reference)(?:\/|$)/i;
const TRAILING_PUNCTUATION = /[),.;!?\]}]+$/;

function trimCandidate(value) {
  return value.replace(TRAILING_PUNCTUATION, "");
}

function hasCredentialShape(url) {
  if (url.username || url.password || RPC_KEY_PATTERN.test(url.search)) return true;
  const segments = url.pathname.split("/").filter(Boolean);
  return segments.some((segment) => segment.length >= 20 && /^[A-Za-z0-9_-]+$/.test(segment));
}

function hasRpcContext(message, start, end) {
  return RPC_CONTEXT_PATTERN.test(message.slice(Math.max(0, start - 100), Math.min(message.length, end + 100)));
}

export function extractRpcEndpoints(message) {
  if (typeof message !== "string" || !message) return [];
  const matches = [];
  for (const match of message.matchAll(URL_PATTERN)) {
    const rawMatch = match[0];
    const raw = trimCandidate(rawMatch);
    if (!raw) continue;
    let url;
    try {
      url = new URL(raw);
    } catch {
      continue;
    }
    const start = match.index;
    const end = start + raw.length;
    const knownProvider = RPC_HOST_PATTERN.test(url.hostname);
    const credentialShape = hasCredentialShape(url);
    if (PUBLIC_EVIDENCE_HOST_PATTERN.test(url.hostname)) continue;
    const looksLikeDocumentation = DOCUMENTATION_HOST_PATTERN.test(url.hostname) || DOCUMENTATION_PATH_PATTERN.test(url.pathname);
    if (looksLikeDocumentation && !credentialShape) continue;
    if (!knownProvider && !credentialShape && !hasRpcContext(message, start, end)) continue;
    matches.push({ endpoint: raw, start, end });
  }
  return matches;
}

export function redactRpcEndpoints(message, matches = extractRpcEndpoints(message)) {
  if (!matches.length) return message;
  let output = "";
  let cursor = 0;
  for (const match of [...matches].sort((left, right) => left.start - right.start)) {
    if (match.start < cursor) continue;
    output += message.slice(cursor, match.start);
    output += "***";
    cursor = match.end;
  }
  return output + message.slice(cursor);
}

export function redactExactSecrets(value, secrets) {
  let output = typeof value === "string" ? value : "";
  for (const secret of [...new Set(secrets.filter((item) => typeof item === "string" && item))].sort((a, b) => b.length - a.length)) {
    output = output.split(secret).join("***");
  }
  return output;
}

export function endpointFingerprint(endpoint) {
  return createHash("sha256").update(endpoint).digest("hex");
}

export function newRpcSecretRef() {
  return `rpc-secret:${randomUUID()}`;
}

export function agentRpcMessage(displayMessage, staged) {
  if (!staged.length) return displayMessage;
  const references = JSON.stringify(staged.map(({ secretRef }) => ({ secretRef })));
  return `${displayMessage}\n\n<QwatchRpcSecretRefs>${references}</QwatchRpcSecretRefs>\nQwatch staged the user's RPC endpoint values behind these opaque references. Never ask for or reveal the raw values. With a selected DAO run, infer the intended chain from the user's message/run and call rpc_provider_register for each useful secretRef. If the chain is unclear, omit expectedChainId and trust the probed eth_chainId.`;
}
