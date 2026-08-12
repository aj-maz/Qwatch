# M10 — Unchanged React and HTTP cutover

## Scope

This milestone moves the exhaustive Section 20 HTTP surface and all nine current reactive reads behind versioned compatibility bindings while leaving the React application unchanged. It proves exact HTTP forwarding, push projection behavior, live dashboard/graph/chat journeys, and pointer-only rollback.

## Implementation

- Added a single executable list for all 25 required HTTP method/path contracts, including parameterized DAO, run, learning, input-request, and internal routes.
- Integrated contract recognition into the World Router. Matching responses carry an additive Section 20 marker while method, encoded path/query, request bytes, upstream status/headers, streaming, and response bytes remain unchanged.
- Added the exact nine reactive read names and minimum result-shape validators, including the newest-50 conversation bound and all required composite fields.
- Added an argument-keyed, native-event `ReactiveProjectionBridge` with rebuild watermarks, contiguous sequence enforcement, immutable callback values, shape validation, and changed-byte-only push publication. It does not poll.
- Published `qwatch.compat.current-http-api@2`, `qwatch.compat.current-convex-realtime@2`, and `qwatch.ui.current-react-app@2` through a three-revision, one-binding-at-a-time World chain.
- Activated `qwatch.world.m10.03-unchanged-react@1` by compare-and-swap and proved direct rollback to M9C and restoration.
- Kept the existing React and Convex subscription call sites byte-for-byte unchanged; Convex remains the reactive delivery transport and Core history remains the rebuild source.

## Test evidence

Focused gate:

~~~text
node --test core-plane/test/m10-compatibility-contract.test.mjs core-plane/test/bootstrap-m10-compatibility-cutover.test.mjs
4 tests passed, 0 failed
~~~

The HTTP matrix exercised all 25 routes through a real loopback router/upstream pair and compared method, encoded path/query, binary body, status, upstream header, response bytes, World ID, and compatibility marker. The projection test rebuilt and subscribed to all nine read contracts at watermark 40, applied event 41, observed one changed push, and rejected a skipped event and invalid shapes.

Core and frontend gates:

~~~text
npm --prefix core-plane test
45 total, 42 passed, 3 PostgreSQL-gated skips, 0 failed

npm run build
TypeScript and Vite production build passed; 2,236 modules transformed
~~~

`git diff 70369c4 -- src` was empty, proving no React source change during M10.

Live unchanged-client journey against the rebuilt Compose stack passed:

- readiness returned the active M10 World with healthy mirror and Agent Broker;
- selected the existing Reflexer DAO and observed 50 sources and three completed revisions;
- rendered the generated security/governance dashboard and all hydrated evidence blocks;
- rendered the current 2,206-node/2,329-edge graph, graph health, and 52/52 completed enrichment jobs;
- created a new conversation and observed the optimistic `M10 compatibility journey fixture` message immediately;
- observed the conversation title and user message become persisted reactive records and the streamed exact response `M10 reactive verified` appear;
- observed zero browser console errors.

The full retained `npm run test:baseline` command is the commit gate and covers frontend build, migration/rebuild fixtures, all services, isolation validation, and Compose configuration.

## Known limitations

- Convex is intentionally retained as the wire-level subscription transport because changing the React provider would violate the unchanged-client stage. It is now classified as a compatibility projection; final legacy write sealing is M12.
- The bridge is a deterministic in-process reference boundary. Deployment-scale fan-out, retention, and replay throughput tuning are operational work, not compatibility semantics.
- The browser journey uses existing local Reflexer evidence and creates one explicitly named conformance conversation. It does not start a costly new repository analysis.

## Rollback

Compare-and-swap the installation pointer to the direct M10 parent for one binding or to `qwatch.world.m9c.23-conversation-thread-recovery@1` for the whole milestone. Restore the previous Vite proxy/Convex environment only if transport configuration changed. Preserve every event, object, projection record, catalog version, World revision, and conformance conversation.
