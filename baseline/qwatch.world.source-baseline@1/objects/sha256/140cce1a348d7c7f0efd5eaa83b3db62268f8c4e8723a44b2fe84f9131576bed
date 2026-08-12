# M0A — Executable baseline contract

Status: complete

Completed: 2026-08-12

## Scope

This milestone makes the current compatibility baseline executable through one root command and adds the missing repository-runner HTTP boundary coverage. It does not change application runtime behavior or persistent data.

## Implementation

- Added `npm run test:baseline` (also exposed as `npm test`) at the repository root.
- The root gate builds and typechecks the React app, runs every service test suite, and validates the resolved Compose model.
- Added the repo-runner `node --test` script.
- Added child-process HTTP tests against the real repo-runner server for:
  - public, non-cacheable health output;
  - exact runner-token enforcement;
  - recognition and JSON parsing for all seven current runner routes;
  - the 64 KiB request-body limit;
  - unknown-route behavior; and
  - rejection of non-HTTPS/non-public-GitHub repository URLs before workspace access.
- Updated the README to use the single baseline command.

## Test evidence

Command:

~~~text
npm run test:baseline
~~~

Result:

- React TypeScript build and Vite production build: passed.
- Agent API: 32 passed, 0 failed.
- DAO orchestrator: 34 passed, 0 failed.
- Repository runner: 5 passed, 0 failed.
- `docker compose config --quiet`: passed.

## Known limitations

- The runner tests cover the unauthenticated/authenticated HTTP boundary without cloning or compiling a remote repository. Deterministic source-baseline fixtures are part of M0B; full pinned runner parity is part of M7.
- Compose is structurally validated but not booted in this milestone. Boot/readiness and restore rehearsal remain in M0B/M0C.
- Vite reports the existing warning that the main JavaScript bundle exceeds 500 KiB after minification. The build succeeds and this milestone does not redesign or split the compatibility UI.
- The HTTP tests need permission to open a temporary loopback listener.

## Rollback

Revert the milestone commit. No database, volume, service, or external state migration is required.
