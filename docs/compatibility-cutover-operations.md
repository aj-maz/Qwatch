# Compatibility cutover operations

## Active chain

M10 is a three-step successor chain over `qwatch.world.m9c.23-conversation-thread-recovery@1`:

1. `qwatch.world.m10.01-http-router@1` binds `compatibilityHttpApi` to `qwatch.compat.current-http-api@2`.
2. `qwatch.world.m10.02-reactive-projections@1` binds `compatibilityRealtime` to `qwatch.compat.current-convex-realtime@2`.
3. `qwatch.world.m10.03-unchanged-react@1` binds `currentReactApp` to `qwatch.ui.current-react-app@2`.

Each revision changes exactly one logical binding. The React source is unchanged; Convex remains the push transport for the nine compatibility reads while Core events/objects are the rebuild source and the sequence-fenced projection bridge defines the native projection boundary.

## HTTP contract

`core-plane/src/compatibility-contract.mjs` is the executable exhaustive Section 20 route list. The World Router matches the concrete route before forwarding and adds `x-qwatch-compatibility-contract: section-20`. It otherwise preserves the request method, encoded path/query, body bytes, upstream status, end-to-end response headers, streaming cadence, and response bytes. Correlation and World headers remain additive.

Do not add a compatibility route only in an Agent API handler. Add it to the contract table and its exact forwarding fixture in the same change.

## Reactive contract

The nine names and minimum result shapes are declared in `REACTIVE_READ_CONTRACTS`. `ReactiveProjectionBridge`:

- rebuilds a keyed read at a declared Core event watermark;
- rejects unknown names, invalid shapes, event gaps, and backwards watermarks;
- retains argument-scoped snapshots;
- emits push callbacks only when serialized projection bytes change;
- exposes the applied watermark for readiness/backfill checks.

Polling is not a valid replacement. The unchanged client continues to use the Convex subscriptions already present in `src/`; the compatibility binding treats those tables/functions as delivery projections, not an independent source of truth.

## Readiness and inspection

~~~sh
curl -fsS http://127.0.0.1:4500/health/ready
~~~

The response must show `ok: true`, `mirrorHealthy: true`, `agentBrokerReady: true`, and `worldRevisionId: qwatch.world.m10.03-unchanged-react@1`.

Run the focused gate with:

~~~sh
node --test core-plane/test/m10-compatibility-contract.test.mjs core-plane/test/bootstrap-m10-compatibility-cutover.test.mjs
npm run build
~~~

Live smoke coverage must include selecting an analyzed DAO, rendering its dashboard, opening its graph and live health, creating a conversation, seeing the optimistic user message, and seeing the persisted reactive title/message plus streamed assistant response.

## Rollback

Use active-pointer compare-and-swap; never delete or reverse projection data:

- UI binding only: point to `qwatch.world.m10.02-reactive-projections@1`.
- Reactive binding: point to `qwatch.world.m10.01-http-router@1` and configure the current Convex URL back to its prior service if the transport changed.
- Entire M10 cutover: point to `qwatch.world.m9c.23-conversation-thread-recovery@1` and restore the prior Vite proxy/Convex environment.

Existing runs remain pinned to their starting World. Preserve all M10 catalog versions, Worlds, events, projection state, and the test conversation as conformance evidence.
