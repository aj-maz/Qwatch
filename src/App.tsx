import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQuery } from "convex/react";
import type { Id } from "../convex/_generated/dataModel";
import {
  Bot,
  Check,
  Copy,
  Database,
  ExternalLink,
  LoaderCircle,
  LogOut,
  Send,
  ShieldCheck,
  Sparkles,
} from "lucide-react";

import { api } from "../convex/_generated/api";
import { Button } from "@/components/ui/button";
import { BootstrapSidebar } from "@/components/bootstrap-sidebar";
import { AssistantMessageContent } from "@/components/message-content";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

type ChatGptAccount = {
  type: "chatgpt";
  email: string | null;
  planType: string;
};

type AuthStatus = {
  authenticated: boolean;
  account: ChatGptAccount | null;
  loginPending: boolean;
};

type DeviceLogin = {
  loginId: string;
  verificationUrl: string;
  userCode: string;
};

const THREAD_STORAGE_PREFIX = "qwatch-codex-thread:v2:";

async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/agent-api${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...init?.headers,
    },
  });
  const data = (await response.json()) as T & { error?: string };
  if (!response.ok) throw new Error(data.error ?? "Agent API request failed");
  return data;
}

function LoginScreen({ onAuthenticated }: { onAuthenticated: (status: AuthStatus) => void }) {
  const [login, setLogin] = useState<DeviceLogin | null>(null);
  const [isStarting, setIsStarting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const interval = window.setInterval(async () => {
      try {
        const status = await apiRequest<AuthStatus>("/auth/status");
        if (status.authenticated) onAuthenticated(status);
      } catch {
        // Keep the login screen stable while the local API restarts.
      }
    }, 2_000);
    return () => window.clearInterval(interval);
  }, [onAuthenticated]);

  async function startLogin() {
    setIsStarting(true);
    setError(null);
    try {
      const result = await apiRequest<DeviceLogin & { authenticated: boolean }>("/auth/start", {
        method: "POST",
      });
      if (result.authenticated) {
        onAuthenticated(await apiRequest<AuthStatus>("/auth/status"));
      } else {
        setLogin(result);
      }
    } catch (loginError) {
      setError(loginError instanceof Error ? loginError.message : "Could not start ChatGPT login");
    } finally {
      setIsStarting(false);
    }
  }

  async function copyCode() {
    if (!login) return;
    await navigator.clipboard.writeText(login.userCode);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1_500);
  }

  return (
    <main className="grid min-h-svh place-items-center bg-background px-4 text-foreground">
      <section className="w-full max-w-md rounded-[2rem] border border-border bg-card p-7 text-center shadow-2xl shadow-black/5 sm:p-10">
        <div className="mx-auto grid size-16 place-items-center rounded-3xl bg-primary text-primary-foreground shadow-lg shadow-primary/20">
          <Sparkles className="size-7" />
        </div>
        <h1 className="mt-6 text-2xl font-semibold tracking-tight">Connect ChatGPT to continue</h1>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">
          Qwatch uses your Codex access as its intelligence provider. Your OpenAI credentials stay inside the local Agent API container.
        </p>

        {login ? (
          <div className="mt-7 space-y-4">
            <div className="rounded-2xl border border-border bg-muted/50 p-4 text-left">
              <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">One-time code</p>
              <div className="mt-2 flex items-center justify-between gap-3">
                <code className="text-xl font-semibold tracking-[0.16em]">{login.userCode}</code>
                <Button type="button" variant="ghost" size="icon" onClick={copyCode} aria-label="Copy code">
                  {copied ? <Check className="size-4 text-emerald-600" /> : <Copy className="size-4" />}
                </Button>
              </div>
            </div>
            <Button asChild className="w-full">
              <a href={login.verificationUrl} target="_blank" rel="noreferrer">
                Open ChatGPT sign in
                <ExternalLink className="size-4" />
              </a>
            </Button>
            <Button type="button" variant="ghost" className="w-full" onClick={startLogin} disabled={isStarting}>
              {isStarting ? <LoaderCircle className="size-4 animate-spin" /> : null}
              Use a new code
            </Button>
            <div className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
              <LoaderCircle className="size-3.5 animate-spin" />
              Waiting for authentication…
            </div>
          </div>
        ) : (
          <Button className="mt-7 w-full" onClick={startLogin} disabled={isStarting}>
            {isStarting ? <LoaderCircle className="size-4 animate-spin" /> : <ShieldCheck className="size-4" />}
            Continue with ChatGPT
          </Button>
        )}

        {error ? <p className="mt-4 text-sm text-red-600">{error}</p> : null}
        <p className="mt-6 text-[11px] leading-5 text-muted-foreground">
          Local single-user development flow. Tokens are never exposed to the React app or stored in Convex.
        </p>
      </section>
    </main>
  );
}

function Chat({ account, onLogout }: { account: ChatGptAccount; onLogout: () => Promise<void> }) {
  const [selectedRunId, setSelectedRunId] = useState<Id<"daoRuns"> | null>(null);
  const messages = useQuery(api.messages.list, { runId: selectedRunId ?? undefined });
  const [draft, setDraft] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [threadId, setThreadId] = useState<string | null>(() => localStorage.getItem(`${THREAD_STORAGE_PREFIX}general`));
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages?.length]);

  useEffect(() => {
    setThreadId(localStorage.getItem(`${THREAD_STORAGE_PREFIX}${selectedRunId ?? "general"}`));
  }, [selectedRunId]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const message = draft.trim();
    if (!message || isSending) return;

    setDraft("");
    setError(null);
    setIsSending(true);
    try {
      const result = await apiRequest<{ reply: string; threadId: string }>("/chat", {
        method: "POST",
        body: JSON.stringify({ message, threadId, runId: selectedRunId }),
      });
      setThreadId(result.threadId);
      localStorage.setItem(`${THREAD_STORAGE_PREFIX}${selectedRunId ?? "general"}`, result.threadId);
    } catch (sendError) {
      setDraft(message);
      setError(sendError instanceof Error ? sendError.message : "Could not send message");
    } finally {
      setIsSending(false);
    }
  }

  return (
    <main className="min-h-svh bg-background text-foreground">
      <div className="mx-auto flex min-h-svh w-full max-w-[96rem] flex-col lg:flex-row">
        <BootstrapSidebar selectedRunId={selectedRunId} onSelectRun={setSelectedRunId} request={apiRequest} />
        <div className="flex min-h-svh min-w-0 flex-1 flex-col px-4 sm:px-6">
        <header className="flex h-20 shrink-0 items-center justify-between border-b border-border/70">
          <div className="flex items-center gap-3">
            <div className="grid size-10 place-items-center rounded-2xl bg-primary text-primary-foreground shadow-lg shadow-primary/15">
              <Sparkles className="size-5" />
            </div>
            <div>
              <h1 className="font-semibold tracking-tight">Qwatch Agent</h1>
              <p className="text-xs text-muted-foreground">Powered by your Codex</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="hidden items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5 text-xs text-muted-foreground shadow-sm sm:flex">
              <span className="size-2 rounded-full bg-emerald-500 shadow-[0_0_0_3px] shadow-emerald-500/15" />
              {account.email ?? "ChatGPT connected"}
            </div>
            <Button type="button" variant="ghost" size="icon" onClick={onLogout} aria-label="Sign out">
              <LogOut className="size-4" />
            </Button>
          </div>
        </header>

        <section className="flex min-h-0 flex-1 flex-col">
          <div className="flex-1 overflow-y-auto py-8">
            {messages === undefined ? (
              <div className="grid h-full min-h-80 place-items-center text-muted-foreground">
                <LoaderCircle className="size-5 animate-spin" />
              </div>
            ) : messages.length === 0 ? (
              <div className="mx-auto grid min-h-[55vh] max-w-md place-items-center text-center">
                <div>
                  <div className="mx-auto mb-5 grid size-16 place-items-center rounded-3xl border border-border bg-card shadow-sm">
                    <Bot className="size-7 text-primary" />
                  </div>
                  <h2 className="text-2xl font-semibold tracking-tight">Your Codex is ready</h2>
                  <p className="mt-2 text-sm leading-6 text-muted-foreground">
                    Start a conversation. Messages are stored in local Convex and responses come from your ChatGPT Codex account.
                  </p>
                </div>
              </div>
            ) : (
              <div className="mx-auto flex max-w-3xl flex-col gap-6">
                {messages.map((message) => (
                  <article key={message._id} className={cn("flex gap-3", message.role === "user" && "flex-row-reverse")}>
                    <div
                      className={cn(
                        "grid size-9 shrink-0 place-items-center rounded-xl border border-border bg-card",
                        message.role === "user" && "border-primary bg-primary text-primary-foreground",
                      )}
                    >
                      {message.role === "assistant" ? <Bot className="size-4" /> : <span className="text-xs font-semibold">YOU</span>}
                    </div>
                    <div
                      className={cn(
                        "rounded-2xl px-4 py-3 text-sm leading-6 shadow-sm",
                        message.role === "assistant"
                          ? "w-full max-w-[92%] rounded-tl-sm border border-border bg-card"
                          : "max-w-[78%] whitespace-pre-wrap rounded-tr-sm bg-primary text-primary-foreground",
                      )}
                    >
                      {message.role === "assistant" ? <AssistantMessageContent body={message.body} /> : message.body}
                    </div>
                  </article>
                ))}
                {isSending ? (
                  <div className="flex items-center gap-3 text-sm text-muted-foreground">
                    <div className="grid size-9 place-items-center rounded-xl border border-border bg-card">
                      <Bot className="size-4" />
                    </div>
                    <LoaderCircle className="size-4 animate-spin" />
                    Codex is thinking…
                  </div>
                ) : null}
                <div ref={endRef} />
              </div>
            )}
          </div>

          <div className="sticky bottom-0 bg-background/90 pb-5 pt-3 backdrop-blur-xl">
            <form onSubmit={handleSubmit} className="mx-auto max-w-3xl rounded-3xl border border-border bg-card p-2 shadow-xl shadow-black/5">
              <Textarea
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    event.currentTarget.form?.requestSubmit();
                  }
                }}
                placeholder="Message your Codex…"
                aria-label="Message"
                className="min-h-14 border-0 bg-transparent shadow-none focus-visible:ring-0"
              />
              <div className="flex items-center justify-between px-2 pb-1">
                <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Database className="size-3.5" />
                  Saved locally
                </div>
                <Button type="submit" size="icon" disabled={!draft.trim() || isSending} aria-label="Send message">
                  {isSending ? <LoaderCircle className="size-4 animate-spin" /> : <Send className="size-4" />}
                </Button>
              </div>
            </form>
            {error ? <p className="mt-2 text-center text-xs text-red-600">{error}</p> : null}
            <p className="mt-2 text-center text-[11px] text-muted-foreground">Enter to send · Shift + Enter for a new line</p>
          </div>
        </section>
        </div>
      </div>
    </main>
  );
}

function App() {
  const [auth, setAuth] = useState<AuthStatus | null>(null);

  useEffect(() => {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith("qwatch-codex-thread:") && !key.startsWith(THREAD_STORAGE_PREFIX)) {
        localStorage.removeItem(key);
      }
    }
    apiRequest<AuthStatus>("/auth/status")
      .then(setAuth)
      .catch(() => setAuth({ authenticated: false, account: null, loginPending: false }));
  }, []);

  async function logout() {
    await apiRequest("/auth/logout", { method: "POST" });
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith("qwatch-codex-thread:")) localStorage.removeItem(key);
    }
    setAuth({ authenticated: false, account: null, loginPending: false });
  }

  if (!auth) {
    return (
      <main className="grid min-h-svh place-items-center bg-background text-muted-foreground">
        <LoaderCircle className="size-6 animate-spin" />
      </main>
    );
  }

  if (!auth.authenticated || !auth.account) {
    return <LoginScreen onAuthenticated={setAuth} />;
  }

  return <Chat account={auth.account} onLogout={logout} />;
}

export default App;
