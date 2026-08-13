import { spawn } from "node:child_process";

export const activeChildren = new Set();

export function killChildTree(child) {
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    child.kill("SIGKILL");
  }
}

export function createCommandRunner(spawnImpl = spawn) {
  return async function commandRunner(commandName, args, options = {}) {
    return await new Promise((resolve, reject) => {
      const child = spawnImpl(commandName, args, {
        cwd: options.cwd,
        env: {
          PATH: process.env.PATH,
          HOME: "/tmp/qwatch-runner",
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_TERMINAL_PROMPT: "0",
        },
        stdio: ["ignore", "pipe", "pipe"],
        detached: true,
      });
      activeChildren.add(child);
      const stdout = [];
      const stderr = [];
      let outputSize = 0;
      let settled = false;
      const maxOutput = options.maxOutput ?? 2 * 1024 * 1024;
      const finish = (operation) => {
        if (settled) return;
        settled = true;
        activeChildren.delete(child);
        clearTimeout(timeout);
        operation();
      };
      const timeout = setTimeout(() => {
        killChildTree(child);
        finish(() => reject(new Error(`${commandName} timed out`)));
      }, options.timeoutMs ?? 120_000);

      const collect = (target) => (chunk) => {
        outputSize += chunk.length;
        if (outputSize > maxOutput) {
          killChildTree(child);
          return;
        }
        target.push(chunk);
      };
      child.stdout.on("data", collect(stdout));
      child.stderr.on("data", collect(stderr));
      child.on("error", (error) => finish(() => reject(error)));
      // `exit` only means the process ended; stdout/stderr may still have
      // unread bytes. `close` fires after stdio closes.
      child.on("close", (code, signal) => finish(() => {
        const out = Buffer.concat(stdout).toString("utf8");
        const err = Buffer.concat(stderr).toString("utf8");
        if (outputSize > maxOutput) reject(new Error(`${commandName} produced too much output`));
        else if (!(options.allowedExitCodes ?? [0]).includes(code)) reject(new Error(`${commandName} failed (${signal ?? code}): ${err.slice(-2_000)}`));
        else resolve({ stdout: out, stderr: err });
      }));
    });
  };
}

export const command = createCommandRunner();
