# Tool failure observability plan

Status: M19A complete

## Failure exposed by the HAI governor investigation

The live chat activity stream marks failed tools with a red icon but forwards only the tool name. The execution boundary knows the bounded failure reason, yet the completion notification and React activity row discard it. Normal agent self-correction therefore looks like unexplained platform failure.

## M19A — Safe failure context in chat activity

- [x] Capture a bounded, sanitized failure summary at the dynamic tool execution boundary without forwarding arguments, raw output, commands, or credentials.
- [x] Merge that summary into the matching failed completion activity and preserve tool/stage context.
- [x] Show a concise visible reason plus a keyboard-accessible tooltip with detailed context.
- [x] Distinguish a recovered retry sequence from an unresolved terminal tool failure when later attempts of the same tool succeed.
- [x] Add Agent API and React tests for safe details, secret redaction, tooltip accessibility, and retry recovery.
- [x] Run the relevant suites and production build, write the implementation report, and commit the milestone.
