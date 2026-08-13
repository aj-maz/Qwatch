import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import test from "node:test";

import { createCommandRunner } from "../src/command.mjs";

test("waits for child stdio closure after process exit before publishing command output", async () => {
  const expected = "de5a2d0fc17b9419a80751b8d22e3dd92e19e7f7\n";
  const spawnFixture = () => {
    const child = new EventEmitter();
    child.pid = 42;
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => {};
    queueMicrotask(() => {
      child.emit("exit", 0, null);
      queueMicrotask(() => {
        child.stdout.end(expected);
        child.stderr.end();
        child.emit("close", 0, null);
      });
    });
    return child;
  };

  const command = createCommandRunner(spawnFixture);
  const result = await command("git", ["rev-parse", "HEAD"]);
  assert.equal(result.stdout, expected);
});
