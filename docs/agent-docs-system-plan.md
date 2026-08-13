# Agent documentation system plan

Status: complete — M1, M2, and M3 delivered

## Audience and writing contract

The public documentation must help four readers without forcing them through the implementation specification:

1. A curious user who wants a trustworthy ten-minute mental model.
2. An operator who needs to run, diagnose, reset, and recover the system.
3. A contributor who needs to follow evidence, trust, and execution boundaries in the code.
4. A capability author who needs to extend the agent without bypassing the World or Fabric contracts.

Every conceptual page starts with plain language, introduces exact system vocabulary only after the mental model, distinguishes current behavior from intended evolution, and ends with a source trail. Diagrams must have nearby prose that conveys the same information for accessibility.

## Information architecture

- **Start here** — orientation, ten-minute tour, first analysis, and reading paths.
- **Concepts** — World, Capability, Fabric, evidence, and the agent’s autonomy boundary.
- **Architecture** — system map, Core Plane, Fabric Plane, data flow, and trust boundaries.
- **Analysis pipeline** — the eight-phase recipe, adaptive routing, checkpoints, uncertainty, and recovery.
- **Extend Qwatch** — capability lifecycle, local self-extension, tools, and external data systems.
- **Operate Qwatch** — local development, clean bootstrap, observability, and troubleshooting.
- **Reference** — services, records, state machines, glossary, and links to normative specifications.

## Milestones and acceptance tests

### M1 — Navigable Fumadocs foundation

- [x] Add an independently runnable Next.js + Fumadocs application under `docs-site/`.
- [x] Configure typed MDX collections, sidebar metadata, dark/light themes, and local search.
- [x] Add a branded landing/orientation page and a “ten-minute tour”.
- [x] Add an accessible diagram component with graceful source-code fallback.
- [x] Document authoring and local run commands.
- [x] Pass type checking, production build, and a content-structure validation script.
- [x] Commit the milestone with an implementation report.

### M2 — Architecture and pipeline atlas

- [x] Explain World, Capability, Fabric, Core, Agent Broker, and evidence in progressive layers.
- [x] Document all eight analysis phases, including fixed order and adaptive behavior.
- [x] Visualize request routing, capability execution, data ownership, and failure recovery.
- [x] Mark current implementation, safety invariants, and future architecture distinctly.
- [x] Add exact source trails to implementation files and normative docs.
- [x] Pass content link, frontmatter, and production-build checks.
- [x] Commit the milestone with an implementation report.

### M3 — Contributor and operator handbook

- [x] Document capability creation, testing, publication, activation, and rollback.
- [x] Explain external databases as capability-owned projections rather than hidden authority.
- [x] Add local setup, clean bootstrap, common failure modes, and inspection workflows.
- [x] Add service, record, state-machine, security-boundary, and glossary reference pages.
- [x] Add project-level commands and Compose integration for running the docs.
- [x] Run the full Qwatch baseline plus docs-specific validation and build.
- [x] Commit the milestone with an implementation report.

## Content quality gates

- No page may describe a planned behavior as already implemented.
- Every acronym is expanded on first use or linked to the glossary.
- Every diagram has a prose explanation and avoids being the only carrier of meaning.
- Security and recovery pages describe terminal failure conditions, not only happy paths.
- Capability examples preserve immutable inputs, bounded authority, isolated execution, and content-addressed outputs.
- Navigation depth stays at three levels or fewer.
- Internal implementation reports remain available as primary-source trails; the public docs summarize rather than duplicate them.

## Definition of done

The docs are complete when a new reader can accurately answer: what Qwatch is, what a World is, where capabilities execute, how an organization analysis moves through the system, which failures recover automatically, how to add a capability safely, where state is stored, and how to run and diagnose the local stack.
