# M17B — Agent-callable contract discovery

## Outcome

The main DAO investigator and its World-pinned children can now call `contract_surface_discover` to find the contracts relevant to an investigation. The tool operates on an existing run's immutable facts artifact, so the completed run does not need to be rerun merely to use improved adjudication logic.

The capability accepts disposition, chain, minimum-confidence, and maximum-result filters. It returns the complete source summary alongside the filtered claims, making excluded noise and uncertainty visible even when the agent asks only for high-confidence contracts.

Future assembly output includes the same compact `contract_surface` structure. Manifest downloads and chat therefore share one evidence model, and dashboard/report renderers can adopt that structure without duplicating raw deployed bytecode.

## World and capability publication

M17B preserves every earlier immutable catalog:

- capability: `qwatch.contract.surface-discover@1`;
- schema: `qwatch.schema.tool.contract_surface_discover@1`;
- tool catalog: `qwatch.tool-catalog.contract-surface@1`;
- active successor World: `qwatch.world.contract-surface@1`; and
- parent World: `qwatch.world.parity-complete@1`.

The bootstrap derives the new catalog from the parent's pinned catalog and appends only the new alias. This preserves prior native-tool cutovers. Re-running bootstrap is idempotent, and rollback remains an installation World-pointer operation.

The old M5 and M9A catalog builders now explicitly preserve their historical 14-tool manifests; importing the new shared definition cannot mutate their immutable bytes during a restart.

## Agent behavior

DAO chat policy now requires `contract_surface_discover` before answering questions about protocol contract addresses, deployed contract surfaces, or DAO ownership. It instructs the agent to preserve `confirmed`, `probable`, `contextual`, `unresolved`, and `rejected` distinctions and forbids turning deployment evidence into an ownership claim.

The tool is read-only. Its capability manifest forbids ownership inference and raw-bytecode output and bounds a response to 200 claims. Tool calls still require a running AgentRun pinned to a World, and the World gateway records the request, result, capability version, and credential scope.

## Live verification

All rebuilt services are healthy. The authenticated live catalog returned:

- World: `qwatch.world.contract-surface@1`;
- catalog: `qwatch.tool-catalog.contract-surface@1`;
- public tool count: 15; and
- `contract_surface_discover` present with the expected bounded input schema.

A bounded live AgentRun invoked the tool through the authenticated World gateway against completed run `js7dd4f6t7fphmgfxrxwcnfdq58ccagg`. Tool run `tool-run-06cd9e6e-2665-47e7-878f-f16013d78e1a` completed with:

- 655 raw address candidates;
- 46 chain-qualified unique claims;
- 37 claims with runtime code;
- 26 confirmed, nine probable, two contextual, eight unresolved, and one rejected;
- 609 chain-unknown candidates aggregated rather than returned;
- 37 Optimism confirmed/probable/contextual claims matched by the live filter; and
- no truncation.

Every sampled claim reported ownership as `unclassified`. The verification AgentRun was durably completed after the call; no synthetic agent remains running.

## Verification

The complete `npm test` baseline passed:

- frontend TypeScript and Vite production build;
- migration/data/repair policy: 16 passed;
- Core Plane: 54 passed and four environment-specific PostgreSQL tests skipped;
- Agent API: 59 passed;
- DAO orchestrator: 57 passed;
- repository runner: seven passed;
- Fabric gateway: 11 passed; and
- Fabric isolation, clean-bootstrap, production-seal, and rendered Compose validation.

Focused regressions additionally prove immutable successor publication, idempotent activation, historical catalog stability, source-artifact discovery, filter bounds, raw-bytecode exclusion, agent-policy invocation, and the ownership boundary.

## Architectural boundary

This milestone gives the agent a real new discovery capability; it does not pretend that arbitrary agent-written code is automatically trusted. Qwatch's existing Fabric and run-local World substrate can host dynamically created extensions, but promoting a self-authored capability still requires a verified image/build receipt, bounded schema, capability record, tool catalog, and World activation. Contract discovery is now available through that same World-pinned interface as a reviewed first-class capability.
