import { EventEmitter } from "node:events";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

const REQUEST_TIMEOUT_MS = 30_000;
const TURN_TIMEOUT_MS = 5 * 60_000;

export class CodexAppServer extends EventEmitter {
  #child;
  #nextId = 1;
  #pending = new Map();
  #turns = new Map();

  async start() {
    this.#child = spawn("codex", ["app-server", "--stdio"], {
      cwd: "/workspace",
      env: process.env,
      stdio: ["pipe", "pipe", "inherit"],
    });

    const lines = createInterface({ input: this.#child.stdout });
    lines.on("line", (line) => this.#handleLine(line));

    this.#child.on("exit", (code, signal) => {
      const error = new Error(`Codex app-server stopped (${signal ?? code ?? "unknown"})`);
      for (const pending of this.#pending.values()) {
        pending.reject(error);
      }
      this.#pending.clear();
      this.emit("exit", error);
    });

    await this.call("initialize", {
      clientInfo: {
        name: "qwatch-agent-api",
        title: "Qwatch Agent API",
        version: "0.1.0",
      },
      capabilities: {
        experimentalApi: true,
        requestAttestation: false,
      },
    });
    this.notify("initialized");
  }

  call(method, params, timeoutMs = REQUEST_TIMEOUT_MS) {
    const id = this.#nextId++;

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error(`Codex request timed out: ${method}`));
      }, timeoutMs);

      this.#pending.set(id, {
        resolve: (result) => {
          clearTimeout(timeout);
          resolve(result);
        },
        reject: (error) => {
          clearTimeout(timeout);
          reject(error);
        },
      });

      this.#write({ id, method, params });
    });
  }

  notify(method, params) {
    this.#write(params === undefined ? { method } : { method, params });
  }

  async getAccount() {
    return await this.call("account/read", { refreshToken: false });
  }

  async startDeviceLogin() {
    return await this.call("account/login/start", { type: "chatgptDeviceCode" });
  }

  async cancelLogin(loginId) {
    return await this.call("account/login/cancel", { loginId });
  }

  async logout() {
    return await this.call("account/logout");
  }

  async chat({ message, threadId }) {
    let activeThreadId = threadId;

    if (!activeThreadId) {
      const started = await this.call("thread/start", {
        cwd: "/workspace",
        approvalPolicy: "never",
        sandbox: "read-only",
        ephemeral: false,
        historyMode: "paginated",
        serviceName: "Qwatch",
        baseInstructions:
          "You are Qwatch, a helpful conversational assistant. Respond directly and clearly to the user.",
        developerInstructions:
          "This is a chat-only experience. Do not run commands, modify files, access the filesystem, or call tools. Give a concise final answer as plain text.",
      });
      activeThreadId = started.thread.id;
    }

    const startedTurn = await this.call("turn/start", {
      threadId: activeThreadId,
      input: [{ type: "text", text: message, text_elements: [] }],
    });

    const completedTurn = await this.#waitForTurn(startedTurn.turn.id);
    if (completedTurn.status === "failed") {
      throw new Error(completedTurn.error?.message ?? "Codex could not complete the turn");
    }

    const replies = completedTurn.items
      .filter((item) => item.type === "agentMessage")
      .map((item) => item.text.trim())
      .filter(Boolean);
    const reply = replies.at(-1);

    if (!reply) {
      throw new Error("Codex completed without an assistant message");
    }

    return { threadId: activeThreadId, reply };
  }

  #waitForTurn(turnId) {
    const state = this.#turns.get(turnId);
    if (state?.completed) return Promise.resolve(state.completed);

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.#turns.delete(turnId);
        reject(new Error("Codex turn timed out"));
      }, TURN_TIMEOUT_MS);

      this.#turns.set(turnId, {
        ...state,
        resolve: (turn) => {
          clearTimeout(timeout);
          this.#turns.delete(turnId);
          resolve(turn);
        },
      });
    });
  }

  #handleLine(line) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      console.warn("Ignoring non-JSON Codex output");
      return;
    }

    if (message.id !== undefined && ("result" in message || "error" in message)) {
      const pending = this.#pending.get(message.id);
      if (!pending) return;
      this.#pending.delete(message.id);

      if (message.error) {
        pending.reject(new Error(message.error.message ?? "Codex request failed"));
      } else {
        pending.resolve(message.result);
      }
      return;
    }

    if (message.method === "turn/completed") {
      const { turn } = message.params;
      const state = this.#turns.get(turn.id);
      if (state?.resolve) {
        state.resolve(turn);
      } else {
        this.#turns.set(turn.id, { completed: turn });
      }
    }

    this.emit("notification", message);
  }

  #write(message) {
    if (!this.#child?.stdin.writable) {
      throw new Error("Codex app-server is not available");
    }
    this.#child.stdin.write(`${JSON.stringify(message)}\n`);
  }
}
