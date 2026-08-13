# M18D — Rootless egress DNS hardening

## Live falsification

The first real Cactus acceptance caused the investigator to author and retry a bounded resolver. Its latest OCI image built successfully and its offline fixture tests passed, but every explicit-egress smoke invocation returned Python `urlopen` error `Name does not resolve`. The isolated daemon had Docker's default bridge, yet nested rootless containers did not inherit a usable DNS resolver.

The controller behaved correctly throughout: every smoke assertion failed, six completed attempts recorded bounded failure provenance, and no run-local World pointer was created.

## Fix

One-shot containers with `networkPolicy: egress` now receive the bounded public resolver list `1.1.1.1`, `8.8.8.8` in their Docker HostConfig. Test containers and default invocations remain `NetworkMode: none` and receive no DNS configuration. No mount, capability, port, host namespace, resource, output, or timeout boundary changed.

## Verification

The complete Fabric Gateway suite passed: 14 tests, zero failures. Regression assertions inspect the exact create-container config and prove DNS authority is absent for `none` and present only for `egress`.

After deployment, the real agent-authored image `sha256:5ef6d516860f15e5d62d589cdea4dad5fcdba995e89c6f03e482f783fe4810f6` fetched `https://gov.summer.fi/dao` with HTTP 200. The result reported final URL `https://gov.summer.fi/dao`, page title `Lazy Summer DAO (Official) - V2`, response size 185,143 bytes, an OpenZeppelin Governor signal, and Base chain 8453 governor/timelock candidates. This replay verified transport only; the acceptance retry must still let the controller independently smoke-validate and publish the capability before any result is trusted as active.

## Next step

Repeat the live investigator turn through `capability_create`, verify run-local activation and stable re-invocation, then execute the complete Qwatch baseline.
