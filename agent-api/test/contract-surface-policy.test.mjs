import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("DAO chat policy invokes contract discovery and preserves the ownership boundary", async () => {
  const source = await readFile(new URL("../src/codex-app-server.mjs", import.meta.url), "utf8");
  assert.match(source, /call contract_surface_discover before answering/);
  assert.match(source, /never convert deployment evidence into an ownership claim/);
  assert.match(source, /confirmed\/probable\/contextual\/unresolved\/rejected distinctions/);
});
