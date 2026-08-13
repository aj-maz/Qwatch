import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("DAO investigator creates and immediately uses missing safe read-only capabilities", async () => {
  const source = await readFile(new URL("../src/codex-app-server.mjs", import.meta.url), "utf8");
  assert.match(source, /use capability_create instead of recommending that a developer add one/);
  assert.match(source, /QWATCH_CAPABILITY_INPUT/);
  assert.match(source, /Consume capability_create's smoke result immediately/);
  assert.match(source, /use capability_invoke for more calls/);
  assert.match(source, /correct the capability and retry while a concrete fix remains/);
  assert.match(source, /Never self-extend for signing, broadcasting, upstream writes, private credentials/);
  assert.match(source, /threadToolSignatures/);
});
