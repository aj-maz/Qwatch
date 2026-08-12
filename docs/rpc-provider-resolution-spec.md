# Dynamic RPC provider resolution

Status: proposed
Target: Qwatch local single-user architecture
Last updated: 2026-08-12

## Summary

Qwatch must treat RPC endpoints as runtime resources rather than a compiled list. A user may paste a private RPC endpoint directly into chat. Qwatch stores the endpoint in a backend-only provider record, replaces it with `***` in durable chat state, validates it, and makes it immediately available to the current investigation without restarting services.

When no user or environment provider is available, the agent may search current official chain documentation for a public RPC, submit the candidate to Qwatch, and use it only after deterministic server-side validation.

The design intentionally optimizes for a low-friction local experience. User RPC endpoints are rotatable convenience credentials, not high-value secrets. Version 1 prevents routine disclosure through chat history, model context, tool output, and application logs, but does not require a dedicated external secrets manager or encrypted-at-rest storage.

## Goals

- Accept natural chat messages such as “Use `https://provider.example/v2/key` for Ethereum.”
- Persist `***`, never the complete endpoint, in Qwatch messages, conversation titles, and summaries.
- Store the usable endpoint in a backend-only record with no public read API.
- Let the agent associate, validate, list, replace, and forget providers through bounded capabilities.
- Let the agent discover public endpoints from official web sources when no provider is available.
- Make newly registered providers usable by active and successor runs without an orchestrator restart.
- Preserve provider, chain, and observed-block provenance in run artifacts and manifests without exposing credentials.
- Keep all RPC execution read-only.

## Non-goals

- Enterprise secret management, hardware-backed encryption, or protection from an administrator with filesystem/database access.
- Guaranteeing removal from Docker volume snapshots, database backups, upstream proxy logs, or third-party provider logs.
- Automatically obtaining paid provider accounts or API keys.
- Treating an endpoint as trusted merely because the agent found it on the web.
- Broadcasting transactions, signing payloads, or enabling wallet operations.
- Selecting one permanent provider globally when a healthier provider may be chosen for a later run.

## User experience

### User-provided endpoint

1. The user pastes an RPC endpoint in a normal chat message.
2. Before durable message storage or a persistent Codex turn, the Agent API extracts likely RPC endpoint spans and stages each endpoint in the backend.
3. The Agent API substitutes `***` in the display message and substitutes an opaque reference in the agent message, for example `rpc-secret:abc123`.
4. The agent calls `rpc_provider_register` with the opaque reference and an expected chain when the chain is known from the message or selected run.
5. The orchestrator probes the endpoint. The reported `eth_chainId`, not the user's label, is authoritative.
6. On success, the provider becomes immediately eligible. If a completed run lacked RPC evidence, the agent may call `investigation_reverify`.
7. The assistant confirms the chain, sanitized hostname, and result. It never repeats the complete endpoint.

Example durable transcript:

```text
User: Use *** for Ethereum mainnet.
Qwatch: Saved and verified your RPC for Ethereum (chain 1) at provider.example.
```

Posting an endpoint is sufficient consent to save and probe it. No additional confirmation dialog is required.

### Public endpoint discovery

1. Qwatch determines that a run needs chain `N` and has no healthy eligible provider.
2. The agent searches the web, preferring the chain's official documentation or official repository.
3. The agent calls `rpc_provider_register_public` with the candidate endpoint and its documentation URL.
4. Qwatch validates network location, reported chain ID, freshness, and minimum method support.
5. A successful candidate is cached and becomes eligible. A failed candidate remains audit metadata for a bounded period but is never selected.
6. If no suitable public endpoint is found, the agent explains that the analysis is partial and asks the user to paste a private RPC.

### Rotation and deletion

- A newly supplied healthy user provider for a chain becomes the preferred provider by default.
- The superseded provider remains disabled so prior run provenance can still resolve its provider ID.
- “Forget/remove my RPC for Ethereum” invokes `rpc_provider_forget`, deletes the stored endpoint value, and leaves a credential-free tombstone for historical provenance.
- Listing providers shows chain, kind, scope, host, health, and last check time, never endpoint paths, query strings, user information, or API keys.

## End-to-end flow

```mermaid
sequenceDiagram
    participant U as User
    participant A as Agent API
    participant B as Backend store
    participant C as Codex agent
    participant O as Orchestrator
    participant R as RPC endpoint

    U->>A: Chat message containing RPC URL
    A->>A: Extract URL and create redacted message
    A->>B: Stage raw endpoint; receive opaque secretRef
    A->>C: Redacted text plus secretRef
    C->>O: rpc_provider_register(secretRef, expectedChainId)
    O->>B: Resolve secretRef internally
    O->>R: eth_chainId and read-only health probes
    R-->>O: Chain and block data
    O->>B: Activate sanitized provider metadata
    O-->>C: providerId, chainId, host, health
    A->>B: Save redacted user message and assistant reply
    A-->>U: Render transcript containing ***
```

## Chat ingress and redaction

Redaction belongs in the Agent API request path, before the message is used for a conversation title, sent to a persistent Codex thread, or written through `messages.send`. Prompt instructions alone are not an acceptable redaction mechanism.

### Extraction

The ingress extractor scans for HTTP(S) endpoint candidates when at least one of these signals exists:

- Nearby text includes `rpc`, `endpoint`, `provider`, `node`, `alchemy`, `infura`, `quicknode`, `ankr`, or a recognized chain name.
- The URL host/path matches a known RPC-provider shape.
- A JSON-like key is named `rpc`, `rpcUrl`, `rpc_url`, or `endpoint`.
- The URL contains likely credential material in user info, path, or query parameters.

The extractor supports multiple endpoints in one message. It preserves punctuation around a URL and replaces only the URL span. Endpoint values are limited to 4,096 characters.

Ambiguous ordinary links must not be redacted merely because they are URLs. If the ingress extractor misses an endpoint and the agent receives it, the agent must use `rpc_provider_register` directly; the Agent API then uses the capability's registered secret fingerprints to redact the durable message and assistant reply before storage. This fallback may leave the raw value in the transient/persistent Codex task, so deterministic ingress extraction is the expected path.

### Representations

For every turn, the Agent API maintains three representations:

| Representation | Contents | Destination |
| --- | --- | --- |
| Raw request | Original user text | Request memory and secret staging only |
| Agent message | Redacted prose plus opaque `secretRef` metadata | Codex turn |
| Display message | Exact prose with endpoint spans replaced by `***` | Convex messages, titles, summaries, and UI |

The opaque reference is metadata, not a resolvable URL. It must be scoped to the authenticated local account and expire after 24 hours if it is never registered.

### Output and log filtering

- Before returning or storing an assistant reply, replace any exact staged/stored endpoint value with `***`.
- Error construction must use provider IDs and sanitized hosts, never full URLs.
- Capability results must never include a full endpoint.
- Application logging must exclude raw request bodies and capability arguments for RPC registration calls.
- Sanitized host means hostname plus an explicit non-default port. It excludes user info, path, query, and fragment.

## Persistence model

Add an internal `rpcProviders` table:

```ts
rpcProviders: {
  providerId: string,                 // stable opaque public identifier
  endpoint: string | undefined,       // full backend-only URL; absent after forgetting
  endpointFingerprint: string,        // SHA-256 of canonical full endpoint
  endpointHost: string,               // sanitized host for display/provenance
  chainId: number | undefined,        // set from successful eth_chainId probe
  expectedChainId: number | undefined,
  kind: "user_private" | "environment" | "discovered_public",
  scope: "global" | "dao",
  daoId: Id<"daos"> | undefined,
  source: "chat" | "environment" | "agent_web",
  documentationUrl: string | undefined,
  enabled: boolean,
  preferred: boolean,
  status: "staged" | "healthy" | "degraded" | "invalid" | "forgotten",
  reportedBlockNumber: number | undefined,
  supportedFeatures: string[],        // e.g. basic, logs, archive
  latencyMs: number | undefined,
  failureCount: number,
  lastErrorCode: string | undefined,  // bounded enum/sanitized message
  lastCheckedAt: number | undefined,
  createdAt: number,
  updatedAt: number,
}
```

Indexes:

- `by_provider_id(providerId)`
- `by_chain_and_enabled(chainId, enabled)`
- `by_dao_and_chain(daoId, chainId)`
- `by_fingerprint(endpointFingerprint)`

Add an internal `rpcSecretStaging` table or equivalent Agent API-owned store:

```ts
rpcSecretStaging: {
  secretRef: string,
  endpoint: string,
  endpointFingerprint: string,
  actorId: string,
  conversationId: Id<"conversations">,
  expiresAt: number,
  consumedAt: number | undefined,
}
```

Only internal queries/mutations authenticated by `DAO_SERVICE_TOKEN` may read endpoint values. Browser-callable queries return sanitized provider descriptions only. Version 1 may store endpoint values as plaintext in the local Convex database. At-rest encryption can be added later without changing capability contracts by wrapping the internal endpoint field.

Environment providers remain supported. `RPC_URLS_JSON` is parsed into `environment` provider records or an equivalent live source, but its values are never returned by APIs. Environment providers do not require database persistence.

## Agent capabilities

All RPC capabilities require `runId` so authorization and DAO scope can be derived from the selected investigation. General chat without a selected DAO cannot mutate RPC providers in version 1.

### `rpc_provider_status`

Extend the existing capability.

Input:

```json
{
  "runId": "run id",
  "chainIds": [1, 10],
  "probe": true
}
```

Output contains only sanitized descriptions and probe results:

```json
{
  "providers": [{
    "providerId": "rpc_...",
    "chainId": 1,
    "kind": "user_private",
    "scope": "global",
    "endpointHost": "provider.example",
    "status": "healthy",
    "supportedFeatures": ["basic", "logs"],
    "lastCheckedAt": 0
  }],
  "selection": [{ "chainId": 1, "providerId": "rpc_...", "reason": "preferred_user_provider" }]
}
```

### `rpc_provider_register`

Registers a user-provided provider. This is a local state mutation and must not be annotated as read-only.

Input accepts exactly one of `secretRef` or `endpoint`:

```json
{
  "runId": "run id",
  "secretRef": "rpc-secret:...",
  "expectedChainId": 1,
  "scope": "global",
  "prefer": true
}
```

The direct `endpoint` form is a fallback for values the ingress extractor did not stage. The response returns `providerId`, reported chain, sanitized host, health, features, and a `redactionFingerprint`; it never returns the endpoint.

### `rpc_provider_register_public`

Registers a public candidate discovered on the web.

```json
{
  "runId": "run id",
  "endpoint": "https://public-rpc.example",
  "expectedChainId": 10,
  "documentationUrl": "https://official-chain.example/docs/rpc"
}
```

The capability accepts only HTTPS endpoints with no embedded credentials. The documentation URL is required and must be HTTP(S). The server records it as provenance but independently validates the endpoint.

### `rpc_provider_forget`

```json
{
  "runId": "run id",
  "providerId": "rpc_..."
}
```

Only `user_private` providers may be forgotten through chat. The mutation deletes `endpoint`, sets `status` to `forgotten`, disables selection, and retains sanitized historical metadata. The response never contains the former endpoint.

### Capability behavior

- Registration is idempotent by endpoint fingerprint and scope.
- Supplying an expected chain that differs from `eth_chainId` returns `chain_id_mismatch` and does not activate the provider.
- A healthy replacement with `prefer: true` disables the prior preferred user provider for the same scope and chain.
- Tool errors use bounded codes such as `invalid_url`, `unreachable`, `chain_id_mismatch`, `unsupported_rpc`, and `unsafe_public_endpoint`.
- The agent is instructed to use a staged secret reference promptly, never put it into web search, and never ask the user to resend an endpoint after successful registration.

## Validation and RPC safety

### Common validation

- Parse with the platform URL parser and reject malformed URLs or fragments.
- Permit HTTP and HTTPS for user/environment providers. Prefer HTTPS in user-facing guidance.
- Resolve redirects manually with a small limit and revalidate every target.
- Bound response bytes, JSON depth, request time, retries, and concurrent calls.
- Probe `eth_chainId` and `eth_blockNumber`; require a matching integer chain ID.
- Probe `eth_getBlockByNumber` for the reported head before marking the provider healthy.
- Optionally test `eth_getLogs` and an old block to classify `logs` and `archive` support. Missing optional support degrades features rather than invalidating basic reads.
- Never include endpoint values in thrown errors.

### Network policy

- User-provided and environment endpoints may resolve to loopback or private addresses so local nodes remain usable.
- Agent-discovered public endpoints must use HTTPS, resolve only to public addresses, contain no user info or likely credentials, and may not redirect to loopback, link-local, private, or reserved networks.
- DNS resolution must be repeated at connection time for discovered endpoints to reduce rebinding risk.

### Method policy

Centralize an allowlist at the registry call boundary. Initial methods:

```text
eth_chainId
eth_blockNumber
eth_getBlockByNumber
eth_getCode
eth_getStorageAt
eth_call
eth_getLogs
eth_getTransactionByHash
eth_getTransactionReceipt
eth_getBlockByHash
```

Any method that signs, submits, broadcasts, unlocks, mutates node state, or accesses node administration is rejected before network execution. New read methods require an explicit code change and test.

## Runtime provider registry and selection

Replace the immutable startup `Map<chainId, provider>` with an async resolver backed by environment configuration plus internal provider records. Calls that currently use `get(chainId)` become async `resolve({ chainId, daoId, requiredFeatures })` calls.

Selection is deterministic:

1. Healthy preferred DAO-scoped `user_private` provider.
2. Healthy preferred global `user_private` provider.
3. Healthy environment provider.
4. Healthy DAO-scoped non-preferred user provider.
5. Healthy global non-preferred user provider.
6. Healthy `discovered_public` provider.
7. Degraded provider that still supports all required features.

Within one tier, choose the most recently healthy provider, then lowest measured latency, then stable `providerId` ordering. A provider with a recent failure receives exponential cooldown. Selection may fail over during a run, but each observation records the provider actually used.

The resolver may cache sanitized records and resolved endpoint values for up to 30 seconds. Registration, replacement, and forgetting must invalidate the relevant chain/scope cache immediately.

The hardcoded `OFFICIAL_PUBLIC_PROVIDERS` map is removed. `ALLOW_PUBLIC_RPC_FALLBACK` is deprecated in favor of `RPC_DISCOVERY_ENABLED` (default `true`). `RPC_URLS_JSON` remains as a convenient operator override.

## Agent discovery policy

After extraction determines a run's chain IDs and before the resolution trust gate:

1. Call `rpc_provider_status` for all required chains.
2. For each missing chain, start a bounded provider-discovery agent task when `RPC_DISCOVERY_ENABLED=true`.
3. Search official chain documentation first. Use recognized chain registries only to locate official documentation, not as sufficient evidence by themselves.
4. Register no more than three candidates per chain and stop after the first healthy candidate unless required features are missing.
5. Do not search for, transmit, or infer user credential values.
6. If discovery fails, continue with a repository-only partial baseline and record a structured missing-provider warning.

Interactive investigation follows the same policy. If a provider becomes available after a run skipped resolution, the agent calls `investigation_reverify` to create an immutable successor.

## Provenance

Every live-chain observation records:

- `providerId`
- provider kind
- sanitized endpoint host
- chain ID
- explicit block number and block hash where available
- RPC method or evidence operation
- observation timestamp

It never records the full endpoint. Historical manifests remain meaningful after a provider is rotated or forgotten because the credential-free provider tombstone retains its ID, kind, and host.

## Failure behavior

- Invalid endpoint: do not activate; save the chat message redacted; tell the user the sanitized reason.
- Chain mismatch: do not silently bind to either chain; report expected and observed chain IDs.
- Rate limiting: retry with bounded backoff, mark degraded, and fail over when another eligible provider exists.
- Provider unavailable during a run: fail over within the same required feature set and record both attempts in run events.
- No provider: complete a partial repository-only baseline and surface one actionable request for a user RPC.
- Agent discovery unavailable: behave exactly like “no provider”; never block repository analysis.
- Backend save succeeds but Codex turn fails: retain the staged secret for 24 hours and store no raw chat message. A retry reuses the same fingerprint/ref rather than duplicating the provider.

## Required implementation changes

### Agent API

- Add an RPC endpoint extractor/redactor module with exact-span replacement.
- Stage detected endpoints through an internal backend mutation before `codex.chat`.
- Pass redacted text plus secret refs to Codex.
- Use the display message for conversation title and `messages.send`.
- Filter assistant replies and RPC-related errors before storage/response.
- Add instructions describing the registration, discovery, re-verification, and forgetting flow.

### Convex backend

- Add `rpcProviders` and `rpcSecretStaging` tables and indexes.
- Add token-protected internal queries/mutations for stage, consume, register metadata, list sanitized records, update health, replace, and forget.
- Ensure no browser-callable function returns `endpoint` or staging values.
- Include both tables in local reset/cleanup behavior.

### DAO orchestrator

- Replace the hardcoded provider map with the async dynamic resolver.
- Add the registration/public-registration/forget capabilities and extend status.
- Put URL resolution, validation, probing, pacing, failover, sanitization, and method allowlisting in the registry.
- Resolve a provider at call time rather than constructing `rpcUrls` once at startup.
- Add the bounded pre-resolution discovery hook.

### Frontend

- No special input form is required for version 1.
- Render the backend-persisted redacted message, as today.
- Add a small note near chat input: “RPC credentials pasted here are stored locally and hidden from Qwatch chat history. Rotate them if needed.”
- Optionally render a provider confirmation card using sanitized metadata returned by the assistant/capability.

## Testing and acceptance criteria

### Unit tests

- Extract one or multiple RPC URLs without consuming adjacent punctuation.
- Do not redact ordinary GitHub, documentation, proposal, or explorer URLs without RPC signals.
- Redact URLs containing credentials in path, query, or user info.
- Canonical fingerprints deduplicate the same exact endpoint while preserving credential-sensitive differences.
- Sanitization never returns path, query, fragment, or user info.
- Reject mismatched chain IDs and unsafe agent-discovered network targets.
- Allow a user-supplied local/private endpoint.
- Reject every non-allowlisted RPC method.
- Provider selection follows the documented precedence and health cooldown.

### Integration tests

- Send a private RPC in `/chat`; assert the raw value exists only in secret/provider storage and not in `messages`, `conversations.title`, memory summaries, API replies, or captured logs.
- Assert the persistent Codex turn receives a secret ref and redacted prose, not the endpoint.
- Register a staged endpoint; assert it is usable by `rpc_provider_status` immediately without process restart.
- Register a provider with the wrong expected chain; assert it remains inactive and the response contains no endpoint.
- Rotate a provider; assert new runs select the replacement and old manifests retain sanitized provenance.
- Forget a provider; assert its endpoint is deleted and it cannot be selected.
- Register a valid public candidate with official provenance; assert discovery selection works.
- Attempt to register a discovered endpoint resolving to a private address; assert rejection before an RPC request.
- Complete a run without an RPC; register one in chat; invoke `investigation_reverify`; assert the successor resumes at the first live trust gate.

### Definition of done

- No public RPC URL is compiled into Qwatch source as an operational fallback.
- A user can paste a private RPC in chat and use it during the same conversation.
- Durable Qwatch chat surfaces show `***` instead of the endpoint.
- The full value is accessible only through token-protected backend operations and registry execution.
- Agent-discovered providers are validated and provenance-linked before use.
- All live calls pass through the central read-only method allowlist.
- Existing repository-only analysis continues when discovery and all providers fail.

## Delivery sequence

1. Add persistence, sanitized internal APIs, and registry tests.
2. Make the provider registry async/dynamic and migrate environment providers.
3. Add chat ingress staging/redaction and output filtering.
4. Add agent registration, status, and forget capabilities.
5. Add re-verification behavior for newly available providers.
6. Add bounded public discovery and remove the hardcoded public map.
7. Update README configuration, privacy language, and operational guidance.
