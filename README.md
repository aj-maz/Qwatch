# Qwatch

A Docker-first React app using shadcn/ui conventions, a self-hosted Convex backend, Postgres, and a dedicated Codex Agent API. The local Agent API authenticates with your ChatGPT account through Codex's device authorization flow and keeps credentials outside the browser.

The **DAO workspace** is the durable protocol boundary. Paste a public GitHub organization URL and Qwatch creates or refreshes the DAO, discovers its active source repositories, prioritizes contract-bearing candidates, assigns initial evidence roles, and starts an analysis automatically. Repositories can still be managed manually for corrections and edge cases. Each run produces a versioned JSON manifest, human-readable report, change diff, indexer-ready monitoring plan, and evidence-backed protocol knowledge graph. Chat and graph exploration are scoped to the DAO's current published knowledge, while every answer and historical revision retains its exact run, graph snapshot, repository, and commit provenance.

## Start

You only need Docker Desktop (or Docker Engine with Compose):

```bash
docker compose up --build
```

Open:

- App: http://localhost:5475
- Agent handbook: http://localhost:5476/docs
- Convex dashboard: http://localhost:6791
- Convex API: http://localhost:33210
- Agent API: http://localhost:4500
- Postgres: `localhost:5433` (`convex` / `convex-local-only`)

The first start downloads/builds the images and dependencies. After that, edits under `src/` hot-reload Vite and edits under `convex/` are pushed automatically by `convex dev`.

Public GitHub organization discovery works without authentication. GitHub limits unauthenticated REST API access, so a token is recommended for regular use or large organizations:

```bash
GITHUB_TOKEN=github_pat_... docker compose up --build
```

Qwatch treats read-only RPC endpoints as runtime resources. You can paste a private RPC directly into a DAO chat; Qwatch stores it locally in a backend-only provider record, displays `***` in durable chat history, validates its chain ID, and makes it available without restarting services. Environment providers are also supported:

```bash
RPC_URLS_JSON='{"1":"https://your-ethereum-rpc","8453":"https://your-base-rpc"}' docker compose up --build
```

When a required chain has no provider, the investigator can search current official chain documentation and register a public candidate after deterministic chain, network, and health validation. Set `RPC_DISCOVERY_ENABLED=false` to disable that behavior. When no provider is available, the run completes as a partial repository-only baseline and records the missing chain evidence as a warning. RPC calls are restricted to a central read-only method allowlist; Qwatch never signs or broadcasts transactions.

On first visit the frontend only shows ChatGPT authentication. Select **Continue with ChatGPT**, copy the one-time code, and complete the sign-in in the page that opens. Codex credentials are stored in the private `codex-home` Docker volume; they are never returned to React or saved in Convex.

This is intentionally a local, single-user development architecture. Do not expose the Agent API port publicly without adding application-level sessions, CSRF protection, per-user credential isolation, and TLS.

## DAO analysis architecture

### Multi-repository evidence and revisions

DAOs can exist before any repository is attached. Repository management and analysis are separate operations: sources may be added in batches, and starting an analysis snapshots all selected enabled sources into an immutable run. The same repository may be evidence for more than one DAO because repository URLs are not DAO identities.

The organization onboarding flow uses GitHub's public organization and source-repository APIs, excludes forks, archived, disabled, private, and empty repositories, then ranks contract, deployment, governance, subgraph, SDK, documentation, and application evidence. The current isolated runner accepts 50 repositories per analysis; if an organization exceeds that boundary, Qwatch records and displays the omitted count instead of silently claiming complete coverage. Manual source management remains available to refine the next revision.

Repositories are protocol evidence sources with an explicit role: `contract_source`, `deployment_registry`, `subgraph`, `sdk`, `documentation`, `governance`, `application`, or `unknown`. Every analysis snapshots the enabled evidence-source set in `runEvidenceSources`; intake resolves and persists a full commit for each repository. The primary contract source remains mounted at `repo/` for compatibility, while related repositories are mounted below `repositories/<workspaceKey>/`.

Every completed graph snapshot remains linked to its originating run. The newest eligible revision is promoted atomically as the DAO's current graph, so an older run finishing late cannot replace newer knowledge. The DAO workspace queries that promoted graph by default; selecting a historical run provides time-travel without merging stale facts into the current view.

Adding a repository never rewrites a completed baseline. The UI and the bounded `evidence_repository_add` investigator capability persist the source and create a queued successor run linked through `parentRunId` and `revision`. This lets a conversation turn newly discovered evidence into work while preserving the audit history. Repository search spans all pinned sources by default and returns workspace-qualified paths.

The deterministic graph seed creates repository and source-file nodes, connects compiled contracts to their exact repository source, and carries workspace key, repository URL, commit, and evidence-source ID in graph provenance. Semantic enrichment is instructed to traverse the whole source set so SDK packages, indexed entities, applications, documentation concepts, and governance mechanisms can be connected to on-chain contracts without treating cross-repository claims as deterministic facts.

- `app` renders authentication, run creation/progress, report downloads, run-scoped chat, and a Neo4j-style interactive graph explorer on port 5475. The explorer searches bounded neighborhoods, supports pan/zoom and node expansion, exposes evidence and properties, and can ask Codex to focus the canvas on the exact subgraph supporting an answer.
- `agent-api` owns ChatGPT/Codex authentication. Pipeline analysis uses fresh ephemeral workers whose durable inputs and outputs are content-addressed jobs. User conversations keep durable rolling summaries and recent exchanges in Convex; their Codex threads are disposable execution contexts. Qwatch proactively compacts and rotates a conversation after eight turns by default (`QWATCH_CONTEXT_TURN_LIMIT`), and automatically replaces and retries a task once if Codex reports a missing or exhausted context. Every replacement receives the durable summary, bounded recent conversation, selected-run manifest orientation, and the same run-scoped capability catalog—including the knowledge graph. Credentials never enter the browser, Convex, or the repository runner.
- `world-router` is the public compatibility boundary on port 4500. It pins every forwarded request to the active immutable World, preserves legacy JSON/NDJSON response bytes, and records credential-free request/response hashes plus returned IDs in the Core journal. Its liveness and readiness endpoints are separate.
- `dao-orchestrator` owns the capability registry and leases queued runs from Convex. The eight-phase bootstrap recipe invokes that registry instead of calling runner endpoints directly, so deterministic automation and Codex use the same implementations.
- `repo-runner` clones and compiles untrusted public repositories as a non-root user on an isolated Docker network. It has no Codex, Convex, database, or RPC credentials.
- `convex-backend` persists DAOs, runs, phase checkpoints, ordered events, artifact metadata, manifests, evidence-backed graph snapshots/nodes/edges, independent conversations with their Codex thread IDs, and conversation-scoped messages in local Postgres.
- `analysis-data` stores the orchestrator's atomic, content-hashed final phase artifacts. A separate runner-only `repo-work` volume holds cloned repositories and a commit/compiler-keyed compilation cache so retries and later runs can reuse deterministic work without giving repository build scripts access to persisted manifests.

The migration kernel lives under `core-plane/`. PostgreSQL is authoritative for immutable object metadata, catalog versions, World revisions, ordered events, and atomic active-World pointers; protected content-addressed bytes live in `core-objects`. The current Compose stack is registered and activated as `qwatch.world.legacy-wrapped@1`. The file-backed adapter remains the fast conformance implementation used by invariant and router tests.

The Stage 2 logical importer consumes only an extracted Convex export, never Convex's internal PostgreSQL layout. It preserves every source document, `_id`, `_creationTime`, table position, dependency order, and reference as immutable `legacyRef` records. See `docs/legacy-convex-import-operations.md` for the protected operator workflow; the current live dataset is not imported automatically during normal startup.

The paired filesystem/resource importer publishes verified analysis and registered runner bytes to Core objects, inventories rebuildable workspaces, records mismatches instead of blessing them, and replaces visible RPC endpoints with opaque protected resource references. Its operator workflow is in `docs/legacy-files-resources-operations.md`.

New compatibility mutations are shadow-published as immutable Core events and objects, then materialized into exact Convex-shaped projection records with per-mutation comparisons. Full replay comparison against a consistent logical export is documented in `docs/shadow-projection-operations.md`; compatibility reads still come from legacy Convex at this stage.

All model-backed compatibility paths now execute through the Agent Broker. At startup it discovers the available Sol model and verifies medium reasoning support; each chat, structured analysis, graph question, dashboard composition, feedback interpretation, and context compaction records a World-pinned AgentRun with protected input/output objects and bounded thread, turn, tool, token, duration, and status lineage. See `docs/agent-broker-operations.md` for inspection and rollback procedures.

## Generated DAO dashboards and admin learning

The Dashboard workspace uses the versioned catalog in `dashboard/catalog.json`. Codex composes a declarative `qwatch-dashboard-v1` spec from registered components, datasets, and feedback capabilities; it never generates React, database queries, permissions, or mutations. The Agent API validates component/dataset compatibility, feedback targets, collection fields, layout bounds, and agent-created admin input requests before saving a dashboard.

Dashboard datasets are hydrated from the selected manifest and immutable run evidence in Convex. Inline forms and natural-language feedback share the same capability-owned JSON schema. Natural-language input is only used to prefill a draft; the server validates it again before recording an append-only admin feedback event. Feedback can update the current attention state and may create a pending learning proposal. DAO memory, priority policy, dashboard preference, identity mapping, and playbook lessons become active only after an administrator approves them in the **What Qwatch learned** panel. Observed chain and repository facts are never overwritten by administrator feedback.

After intake, Codex classifies the repository and proposes a route from a finite capability catalog. The harness checks evidence and dependency rules before accepting that plan. A library with no deployment claims can skip all deployment-specific work; if any address claim exists, on-chain resolution, matching, and deterministic fact extraction become mandatory trust gates even if the planner proposes skipping them. Codex never receives arbitrary runner access or runner credentials.

The first investigator capability set is intentionally small:

- `run_get_context` returns pinned run, phase, chain snapshot, warning, and artifact metadata.
- `repository_search` and `repository_read` provide exact, bounded access to the complete pinned source tree. The thread can also use local `rg` and `git` directly against its read-only repository mount.
- `artifact_read` returns a content-hashed run artifact after checking that it belongs to the selected run.
- `knowledge_graph_query` provides bounded queries over validated nodes and relationships, with filters for node kind, relation, key, and text.
- `build_compile` and `analysis_slither` execute inside the isolated repository runner and return bounded summaries plus full artifact references.
- `rpc_provider_status` lists and probes eligible providers without exposing endpoint credentials.
- `rpc_provider_register`, `rpc_provider_register_public`, and `rpc_provider_forget` let the investigator validate, save, discover, rotate, and remove runtime providers through bounded backend operations.
- `governance_proposal_read` extracts a Tally proposal's executable calls and verifies them against the governor's on-chain creation event, state, and target bytecode.
- `evidence_repository_add` persists a related repository and creates an immutable successor investigation.
- `investigation_reverify` creates a successor over the exact pinned evidence set when new provider/compiler/analyzer support makes a previously skipped trust gate runnable. Exact-pinned successors reuse immutable intake and extraction checkpoints, then resume at the first live trust gate instead of spending another model turn rediscovering the same addresses.

The autonomy boundary protects external state rather than blocking investigation. Codex may autonomously perform read-only RPC calls, explorer lookups, compilation, static analysis, repository ingestion, and immutable local successor runs. It still cannot broadcast transactions, modify upstream repositories, expose secrets, or perform destructive local mutations.

Live Codex web search is enabled by default (`QWATCH_WEB_SEARCH_ENABLED=false` disables it). The investigator searches autonomously for time-sensitive, niche, externally referenced, or repository-missing evidence; prefers primary sources; cites direct URLs; treats pages as untrusted input; and never submits secrets or private repository content in queries. Web findings discover and corroborate evidence but do not replace pinned repositories, explicit-block RPC facts, or bytecode matching.

The worker runs up to four investigations concurrently by default (`MAX_CONCURRENT_RUNS`, bounded to 1–8), so slow model-backed interpretation cannot block deterministic resolution or bytecode matching for an independent successor.

Runtime providers are selected by explicit user preference, scope, health, feature support, and latency. Public providers are paced through a per-provider queue and retried with sanitized provenance recorded at the observed block. Matching compiles the pinned repository as checked in, then may run up to three bounded historical compiler variants derived from Sourcify-verified deployment metadata. Explorer verification and reproducible repository compilation remain separate evidence rungs; Qwatch only emits `repo_compile` when the locally compiled runtime actually matches.

Every capability call is pinned to the repository URL and commit stored in Convex; model-supplied repository or commit overrides are ignored. Tool responses include a `toolRunId`, status, timestamps, and artifact provenance. App Server receives a sanitized environment with only a separate, least-privilege capability token; the Convex service token and orchestrator-to-Agent token are not inherited by Codex or its shell commands.

Knowledge-graph creation is a revision-driven pipeline, not a Codex conversation. Immediately after intake pins every repository commit, deterministic compiler, ABI, inheritance, authorization, package, source, and Slither fragments are built and published as a valid graph snapshot before deployment-specific phases run. Semantic enrichment is split into fresh, stateless, content-addressed jobs scoped to individual repository revisions plus one integration job. Unchanged repository jobs are reused from the graph cache; a changed repository invalidates only its own jobs and the integration job.

Each job returns a bounded graph patch and explicit uncertainties rather than recreating or transporting the full graph. Failed enrichment becomes an open uncertainty while the deterministic snapshot remains available. Convex writes byte-bounded batches with pacing and retry, builds snapshots side-by-side, and atomically promotes only a completed snapshot; queries never expose `building` snapshots. Full artifacts remain under `artifacts/graph/`, while graph records retain compact evidence references. Adding a repository or ingesting a new commit creates a new source revision and runs the same pipeline. The explorer exposes open uncertainty counts, and graph questions still require exact keys from `knowledge_graph_query`. Neo4j is intentionally not required at this stage—Convex is the canonical store until traversal workloads justify another projection.

The deterministic trust gate resolves proxies, compares runtime bytecode after handling metadata, immutables, and linked libraries, falls back to Sourcify or bytecode selectors, replays ownership/role evidence when RPCs are configured, and then lets Codex annotate only IDs already present in the fact tables. Final assembly validates those references and emits a diff against the DAO's previous compatible manifest.

The end result is useful beyond the bootstrap screen: `monitoring_plan` can configure an event indexer, future runs can surface upgrades and permission drift, the manifest can provide evidence-linked context to the agent, and downstream scoring can discount uncertain fields because every interpretation includes confidence and basis.

Run local checks with:

```bash
npm run test:baseline
```

That command builds and typechecks the React app, runs the Agent API, DAO orchestrator, and repository-runner contract suites, and validates the resolved Docker Compose configuration.

The public agent handbook lives under `docs-site/`. Run it independently with:

```bash
npm install --prefix docs-site
npm run docs:dev
```

Validate its navigation, source trails, TypeScript, and production build with:

```bash
npm run docs:test
```

Capture and verify the immutable source baseline with:

```bash
node scripts/source-baseline.mjs capture --observe-images
node scripts/source-baseline.mjs verify baseline/qwatch.world.source-baseline@1
```

The deterministic manifest and content-addressed source objects are independent of the checkout path. Local Docker image IDs and registry digests are recorded separately in `runtime-observations.json` and do not change the bundle hash.

Preview the non-destructive logical-data and named-volume capture plan with:

```bash
node scripts/data-baseline.mjs plan-live --output runtime-baseline/migration-1
```

The command prints a plan only. It does not export data, stop services, mount volumes, or write credentials. See `docs/migration-baseline-operations.md` before executing a live capture or restore rehearsal.

The dashboard asks for an admin key. Print the automatically generated local key with:

```bash
docker compose run --rm --no-deps --entrypoint cat convex-key-init /convex-config/admin-key
```

## Stop and reset

Stop while keeping local data:

```bash
docker compose down
```

Delete all local Postgres, Convex, dependency, and generated-key volumes:

```bash
docker compose down --volumes
```

The credentials and fixed instance secret in `compose.yaml` are development-only. Replace them before using this stack outside a local machine.
