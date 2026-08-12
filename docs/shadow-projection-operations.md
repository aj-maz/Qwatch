# Shadow projection operations

The compatibility services now publish exact post-mutation Convex documents to an authenticated Core ingress. Core appends an immutable event and content-addressed document before updating the rebuildable shadow projection. Each mutation immediately compares its submitted document with the materialized record and stores an immutable `mutation-echo` comparison.

## Export-to-replay comparison

For a full epoch comparison, retain:

- the M2A initial logical export used as projection seed; and
- a new consistent logical export captured at a declared comparison watermark.

Mount both read-only and replay all Core shadow mutations:

~~~text
docker compose run --rm --no-deps \
  --mount type=bind,src=<absolute-initial-export>,dst=/comparison/initial,readonly \
  --mount type=bind,src=<absolute-current-export>,dst=/comparison/current,readonly \
  world-router npm run shadow:rebuild-compare -- \
  /comparison/initial /comparison/current
~~~

Exit code 0 means every document value/shape and table order matches. Exit code 2 means the comparison was persisted with explicit missing, unexpected, shape/value, or ordering differences. Do not approve cutover with unexplained differences.

## Operational checks

The router readiness check fails after a Core publication error handled by the ingress. Inspect the latest comparison state with protected database access:

~~~sql
SELECT comparison_kind, match, compared_at, differences
FROM qwatch_core.projection_comparisons
ORDER BY compared_at DESC;
~~~

Compatibility response delivery remains available when a service-side best-effort snapshot fails, and the producer logs the failure. The next exact snapshot for the same scope repairs materialization because mutation publication is idempotent and replayable. Before cutover, treat any producer error or failed comparison as a migration blocker.

Rollback disables `CORE_SHADOW_URL` on the Agent API/orchestrator or routes directly to the Agent API. Legacy Convex remains canonical; journal objects, comparisons, and derived projections stay isolated and should be retained for diagnosis.
