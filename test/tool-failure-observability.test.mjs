import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("chat failure activity exposes visible and keyboard-accessible context", async () => {
  const source = await readFile(new URL("../src/App.tsx", import.meta.url), "utf8");
  assert.match(source, /role="tooltip"/);
  assert.match(source, /aria-describedby=\{tooltipId\}/);
  assert.match(source, /aria-label=\{`\$\{activity\.failure\.stage\}: \$\{activity\.failure\.summary\}`\}/);
  assert.match(source, /activity\.failure\.stage\}: \{activity\.failure\.summary/);
  assert.match(source, /streamEvent\.activity\.status === "complete" && streamEvent\.activity\.toolName/);
  assert.match(source, /entry\.status === "failed" && entry\.toolName === streamEvent\.activity\.toolName/);
  assert.match(source, /recovered: true/);
  assert.match(source, /recovered on retry/);
});
