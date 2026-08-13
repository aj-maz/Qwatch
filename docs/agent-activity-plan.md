# Live agent activity plan

Status: complete — M15 verified

## Objective

Make a selected DAO run understandable while it is executing. The dashboard should show the pipeline's current phase, recent durable run events, and the latest state of every root AgentRun and delegated child AgentRun without exposing private reasoning, prompts, credentials, tool arguments, tool results, or raw command output.

## Safety and data contract

- Core PostgreSQL remains the source of truth for AgentRun lifecycle and parent/root lineage.
- The public projection is scoped to one DAO run, bounded, ordered by most recent activity, and contains only operational metadata plus the existing allow-listed tool lineage fields.
- Agent input/output objects, error objects, thread IDs, turn IDs, correlation IDs, token usage, and World object identifiers remain private.
- Convex remains the source of truth for the pipeline phase and human-readable run events.
- The dashboard polls a read-only Agent API endpoint and retains the last successful snapshot across transient failures.

## M15 — Live main-agent and sub-agent activity

- [x] Add and test a bounded, redacted Core AgentRun activity projection for a run scope.
- [x] Add and test the authenticated Core client helper used by Agent API.
- [x] Expose a read-only Agent API endpoint that combines run stage/events with AgentRun activity.
- [x] Add a dashboard panel with main/sub-agent hierarchy, status, latest safe tool summary, timestamps, and recent pipeline logs.
- [x] Show the panel before a generated operational dashboard exists as well as after generation.
- [x] Verify typecheck/build and focused Core/Agent API tests.
- [x] Verify the live panel in the local app with browser control.
- [x] Write the implementation report and commit the milestone.

## Acceptance checklist

1. Selecting a DAO run exposes its latest pipeline phase and recent event messages without opening service logs.
2. Root AgentRuns are labeled as main agents and children are visibly nested as sub-agents.
3. A running agent shows its latest allow-listed tool activity; terminal agents show their final status and duration.
4. Refreshing the page reconstructs the same activity from durable records.
5. The endpoint never returns prompts, input/output/error payloads, credentials, raw tool arguments/results, thread IDs, turn IDs, or token usage.
6. Empty, loading, transient-error, running, completed, and failed states remain legible.
