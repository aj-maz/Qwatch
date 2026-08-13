# M19A implementation report — tool failure observability

## Outcome

The live agent activity panel now explains failed investigation tools instead of rendering an unexplained red icon. Each failed attempt shows a short, sanitized stage and reason inline. Hovering the icon—or focusing it from the keyboard—opens a tooltip with the tool, stage, reason, and whether the failure was later recovered.

Normal self-correction is now visible as a sequence: a failed attempt retains its explanation, and a later successful call to the same tool marks the earlier failure as recovered on retry.

## Failure exposed by the HAI investigation

The HAI governor investigation succeeded overall, but its intermediate activity contained four failed repository searches and five rejected capability-creation attempts. The backend knew why the calls failed, while the browser received only a failed status and tool name. Contract-validation feedback such as an unsupported schema keyword therefore appeared identical to an unexplained platform failure.

The dynamic tool boundary now attaches a bounded failure context to the matching activity item before the raw error is returned privately to the investigator. Completion events preserve that context through the streaming API and React merge path.

## Safety boundary

- Failure details are capped at 360 characters.
- Bearer values, common credential assignments, URL query strings and fragments, and long opaque values are redacted.
- Raw command failures are replaced with a generic bounded-process explanation.
- Tool arguments, command output, and model reasoning remain absent from dashboard progress events.
- The chat route applies its existing exact RPC-secret redaction to the nested failure summary as a second boundary.

## Interface behavior

- The row displays `stage: reason` without requiring a hover.
- The failed icon is a real focusable button with `aria-label`, `aria-describedby`, and a `role="tooltip"` detail panel.
- Hover and keyboard focus both reveal the tooltip.
- A later successful attempt of the same tool changes the outcome to `recovered on retry`; otherwise the attempt remains explicitly unresolved.

## Verification

- Full repository baseline: 223 passed, 0 failed, 4 PostgreSQL-only skips; all Compose contract validators passed.
- Agent API suite: 61 passed, 0 failed.
- Migration/UI contract suite: 17 passed, 0 failed.
- TypeScript and Vite production build: passed. Vite retained its existing advisory about the main chunk exceeding 500 kB.
- `git diff --check`: passed.
- Local deployment: agent API restarted healthy, dashboard returned HTTP 200, and Core readiness returned `ok: true`, mirror healthy, and agent broker ready.
