# Qwatch

A Docker-first React app using shadcn/ui conventions, a self-hosted Convex backend, Postgres, and a dedicated Codex Agent API. The local Agent API authenticates with your ChatGPT account through Codex's device authorization flow and keeps credentials outside the browser.

The **Bootstrapping DAO** workspace turns a public smart-contract GitHub repository into a repeatable security baseline: a versioned JSON manifest, a human-readable report, a change diff, and an indexer-ready monitoring plan. The chat is scoped to the selected run, so Codex can answer questions using the resulting evidence without treating repository text as trusted instructions.

## Start

You only need Docker Desktop (or Docker Engine with Compose):

```bash
docker compose up --build
```

Open:

- App: http://localhost:5475
- Convex dashboard: http://localhost:6791
- Convex API: http://localhost:33210
- Agent API: http://localhost:4500
- Postgres: `localhost:5433` (`convex` / `convex-local-only`)

The first start downloads/builds the images and dependencies. After that, edits under `src/` hot-reload Vite and edits under `convex/` are pushed automatically by `convex dev`.

To enable deterministic on-chain checks, provide read-only RPC endpoints keyed by chain ID:

```bash
RPC_URLS_JSON='{"1":"https://your-ethereum-rpc","8453":"https://your-base-rpc"}' docker compose up --build
```

Without an RPC for a detected chain, a run still completes as a partial repository-only baseline and records the missing chain evidence as a warning.

On first visit the frontend only shows ChatGPT authentication. Select **Continue with ChatGPT**, copy the one-time code, and complete the sign-in in the page that opens. Codex credentials are stored in the private `codex-home` Docker volume; they are never returned to React or saved in Convex.

This is intentionally a local, single-user development architecture. Do not expose the Agent API port publicly without adding application-level sessions, CSRF protection, per-user credential isolation, and TLS.

## DAO analysis architecture

- `app` renders authentication, run creation/progress, report downloads, and run-scoped chat on port 5475.
- `agent-api` owns ChatGPT/Codex authentication and a persistent investigator thread per DAO run. The thread sees the cloned repository through a read-only mount and receives the Qwatch capability catalog through a local stdio MCP server; credentials never enter the browser, Convex, or the repository runner.
- `dao-orchestrator` owns the capability registry and leases queued runs from Convex. The existing seven-phase bootstrap recipe now invokes that registry instead of calling runner endpoints directly, so deterministic automation and Codex use the same implementations.
- `repo-runner` clones and compiles untrusted public repositories as a non-root user on an isolated Docker network. It has no Codex, Convex, database, or RPC credentials.
- `convex-backend` persists DAOs, runs, phase checkpoints, ordered events, artifact metadata, manifests, and run-scoped messages in local Postgres.
- `analysis-data` stores the orchestrator's atomic, content-hashed final phase artifacts. A separate runner-only `repo-work` volume holds cloned repositories and a commit/compiler-keyed compilation cache so retries and later runs can reuse deterministic work without giving repository build scripts access to persisted manifests.

After intake, Codex classifies the repository and proposes a route from a finite capability catalog. The harness checks evidence and dependency rules before accepting that plan. A library with no deployment claims can skip all deployment-specific work; if any address claim exists, on-chain resolution, matching, and deterministic fact extraction become mandatory trust gates even if the planner proposes skipping them. Codex never receives arbitrary runner access or runner credentials.

The first investigator capability set is intentionally small:

- `run_get_context` returns pinned run, phase, chain snapshot, warning, and artifact metadata.
- `repository_search` and `repository_read` provide exact, bounded access to the complete pinned source tree. The thread can also use local `rg` and `git` directly against its read-only repository mount.
- `artifact_read` returns a content-hashed run artifact after checking that it belongs to the selected run.
- `build_compile` and `analysis_slither` execute inside the isolated repository runner and return bounded summaries plus full artifact references.

Every capability call is pinned to the repository URL and commit stored in Convex; model-supplied repository or commit overrides are ignored. Tool responses include a `toolRunId`, status, timestamps, and artifact provenance. App Server receives a sanitized environment with only a separate, least-privilege capability token; the Convex service token and orchestrator-to-Agent token are not inherited by Codex or its shell commands. This is the foundation for the later evidence/knowledge graph, not the graph itself.

The deterministic trust gate resolves proxies, compares runtime bytecode after handling metadata, immutables, and linked libraries, falls back to Sourcify or bytecode selectors, replays ownership/role evidence when RPCs are configured, and then lets Codex annotate only IDs already present in the fact tables. Final assembly validates those references and emits a diff against the DAO's previous compatible manifest.

The end result is useful beyond the bootstrap screen: `monitoring_plan` can configure an event indexer, future runs can surface upgrades and permission drift, the manifest can provide evidence-linked context to the agent, and downstream scoring can discount uncertain fields because every interpretation includes confidence and basis.

Run local checks with:

```bash
npm run build
npm --prefix dao-orchestrator test
npm --prefix agent-api test
docker compose config --quiet
```

The dashboard asks for an admin key. Print the automatically generated local key with:

```bash
docker compose run --rm --no-deps --entrypoint cat convex-init /convex-config/admin-key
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
