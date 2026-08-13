# M15 — Live agent activity

## Outcome

The selected DAO dashboard now explains what Qwatch is doing while a run executes. A durable activity panel combines the current pipeline phase and recent human-readable run events with every run-scoped AgentRun, including parent/root lineage, status, model tier, reasoning effort, elapsed time, and the latest safe tool summary.

The panel renders before an operational dashboard has been generated and remains above generated dashboard content afterward. It refreshes every three seconds, preserves the last successful snapshot during transient disconnects, and reconstructs the same view after a page refresh from Core PostgreSQL and Convex records.

## Privacy boundary

Core publishes a new bounded run-scoped projection rather than exposing recovery envelopes or lifecycle objects. The projection omits AgentRun inputs, outputs, errors, object IDs, thread IDs, turn IDs, correlation IDs, token usage, tool item IDs, tool arguments, tool results, command output, and reasoning. Tool activity is reduced to optional type, server, tool, status, and duration fields.

Agent API verifies that the requested run exists, obtains the Core projection through the authenticated internal boundary, and combines it with the run's public operational status, phase summaries, and last 30 durable events. The browser receives no Core credential.

## Live acceptance evidence

Browser verification against `http://localhost:5475/` confirmed:

- the selected run rendered 53 AgentRuns: 50 roots labeled as main agents and three children labeled as sub-agents;
- the system-maintainer and integration-reviewer parent/child lineage was visibly nested;
- the current pipeline stage, progress, attempt, recent phase transitions, repair lifecycle, latest tool summaries, and timestamps were legible;
- a terminal run with two still-running Core records used the accurate label `2 unfinished agent records` instead of claiming they were active;
- the current assembly failure (`Value is too large (1.06 MiB > maximum size 1 MiB)`) became immediately visible in the recent log;
- the 390 × 844 responsive check had a 390 px document width with no horizontal overflow;
- the live page produced no console warnings or errors; and
- an envelope audit found none of `inputObjectId`, `outputObjectId`, `errorObjectId`, `threadId`, `turnIds`, `tokenUsage`, or `itemId`.

The surfaced assembly failure belongs to the analyzed run and predates this read-only panel; it is retained as evidence rather than hidden or relabeled.

## Verification

The complete `npm test` baseline passed:

- frontend TypeScript and Vite production build passed;
- migration/data/repair policy: 16 passed;
- Core Plane: 53 passed and four environment-specific PostgreSQL tests skipped;
- Agent API: 58 passed;
- DAO orchestrator: 49 passed;
- repository runner: seven passed;
- Fabric gateway: 11 passed; and
- Fabric, clean-bootstrap, production Compose, and rendered Compose validation passed.

Focused tests cover projection bounding/redaction, Core route authentication and run/limit forwarding, and the authenticated Agent API client envelope.

## Known limits

- AgentRun semantic activity is intentionally limited to task/profile metadata and the most recent safe tool summary. Raw reasoning and tool payloads are not a supported observability feature.
- A service interruption can leave a Core AgentRun in `running` until recovery or lifecycle reconciliation finishes. When the parent DAO run is terminal, the UI calls these `unfinished agent records`.
- The activity endpoint returns at most 100 AgentRuns, each with at most the latest 12 safe tool entries; the panel renders at most 24 agents and the latest 14 pipeline events at once.
