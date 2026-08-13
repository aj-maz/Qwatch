# M13C — Contributor and operator handbook

## Outcome

The public Fumadocs handbook is complete at 36 pages. Contributors now have a contract-first capability lifecycle, implementation/test checklist, an exact account of current run-local self-extension, and a safe pattern for adding Neo4j or another external system as a declared projection. Operators have local startup, selective clean bootstrap, layered observability, symptom-driven troubleshooting, and sealed production/recovery procedures.

The reference section indexes concrete services, native and compatibility records, exact state machines, credential/network/mount boundaries, and system vocabulary. Navigation remains at three levels or fewer, and every deep technical page is required to end with a source trail.

## Runtime integration

- Added root `docs:dev`, `docs:build`, and `docs:test` commands.
- Added a multi-stage standalone Next.js image and `.dockerignore` under `docs-site/`.
- Added the public `docs` Compose service on port 5476 with an HTTP health check.
- Added the handbook URL and authoring/validation commands to the project README.
- Declared Vite explicitly in the docs package after the isolated container build proved it had previously been resolved only through the host workspace.

## Verification

- `npm run docs:test` — passed: content validation, Fumadocs generation, TypeScript, and a 40-page Next.js static build containing 36 documentation routes.
- `docker compose build docs` — passed from the isolated Docker context.
- Standalone container smoke test — passed: `/docs` returned HTTP 200 on a temporary host port.
- `npm run test:baseline` — passed: product build, 14 migration tests, 52 Core tests with four environment-specific PostgreSQL skips, 49 Agent API tests, 47 DAO orchestrator tests, six repository runner tests, 11 Fabric Gateway tests, and all Fabric/bootstrap/production Compose validators.
- Browser inspection — passed for contributor, operator, and reference navigation; external-database and state-machine visuals; desktop rendering; and mobile rendering at 390 × 844 with no document overflow.

## Content guarantees

- Current behavior and intended evolution are visibly separated.
- Diagrams have prose/captions and server-rendered SVG output.
- Destructive reset instructions explicitly preserve `qwatch_codex-home` and warn which evidence is lost.
- Self-extension is described as a proven run-local fixture, not a general autonomous production builder.
- External databases are allowed only with dataset identity, scoped credentials, source watermarks, and rebuild/snapshot contracts.

## Completion

A new reader can now use the handbook to answer the definition-of-done questions in `docs/agent-docs-system-plan.md`, run the system, test a clean bootstrap, understand the eight-phase pipeline, locate durable authority, and design a capability without bypassing World or Fabric boundaries.
