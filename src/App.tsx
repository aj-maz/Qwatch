import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQuery } from "convex/react";
import type { Id } from "../convex/_generated/dataModel";
import {
  Bot,
  BrainCircuit,
  Check,
  CheckCircle2,
  CircleAlert,
  Copy,
  Database,
  ExternalLink,
  Globe2,
  Hammer,
  LayoutDashboard,
  LoaderCircle,
  LogOut,
  MessageSquare,
  Network,
  Plus,
  Send,
  ShieldCheck,
  Sparkles,
} from "lucide-react";

import { api } from "../convex/_generated/api";
import { Button } from "@/components/ui/button";
import { BootstrapSidebar } from "@/components/bootstrap-sidebar";
import { AssistantMessageContent } from "@/components/message-content";
import { DaoDashboard } from "@/components/dao-dashboard";
import { KnowledgeGraphExplorer } from "@/components/knowledge-graph-explorer";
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

type ChatActivity = {
  id: string;
  kind: "status" | "reasoning" | "plan" | "search" | "tool" | "workspace" | "memory";
  label: string;
  detail?: string;
  delta?: string;
  toolName?: string;
  failure?: {
    stage: string;
    summary: string;
    recovered?: boolean;
  };
  status: "running" | "complete" | "failed";
};

type ChatStreamEvent =
  | { type: "accepted"; conversationId: Id<"conversations"> }
  | { type: "activity"; activity: ChatActivity }
  | { type: "complete"; reply: string; threadId: string; conversationId: Id<"conversations"> }
  | { type: "error"; error: string; code?: string };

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

async function streamChat(
  body: { message: string; conversationId: Id<"conversations"> | null; daoId: Id<"daos"> | null },
  onEvent: (event: ChatStreamEvent) => void,
) {
  const response = await fetch("/agent-api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(data.error ?? "Agent API request failed");
  }
  if (!response.body) throw new Error("Chat response stream is unavailable");

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let completed = false;

  const consumeLine = (line: string) => {
    if (!line.trim()) return;
    const event = JSON.parse(line) as ChatStreamEvent;
    onEvent(event);
    if (event.type === "error") throw new Error(event.error);
    if (event.type === "complete") completed = true;
  };

  while (true) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) consumeLine(line);
    if (done) break;
  }
  consumeLine(buffer);
  if (!completed) throw new Error("Chat response ended before Codex completed");
}

function AgentActivity({ activities }: { activities: ChatActivity[] }) {
  const iconFor = (activity: ChatActivity) => {
    if (activity.status === "complete") return <CheckCircle2 className="size-3.5 text-emerald-600" />;
    if (activity.status === "failed") return <CircleAlert className="size-3.5 text-red-600" />;
    if (activity.kind === "search") return <Globe2 className="size-3.5 text-sky-600" />;
    if (activity.kind === "tool" || activity.kind === "workspace") return <Hammer className="size-3.5 text-amber-600" />;
    if (activity.kind === "reasoning" || activity.kind === "plan") return <BrainCircuit className="size-3.5 text-violet-600" />;
    return <LoaderCircle className="size-3.5 animate-spin text-primary" />;
  };

  const activityIcon = (activity: ChatActivity) => {
    if (activity.status !== "failed" || !activity.failure) return <span className="mt-0.5 shrink-0">{iconFor(activity)}</span>;
    const tooltipId = `failure-${activity.id.replace(/[^A-Za-z0-9_-]/g, "-")}`;
    const outcome = activity.failure.recovered ? "Recovered: a later attempt of this tool succeeded." : "Unresolved in this attempt; the agent may retry with corrected input.";
    return (
      <span className="group relative mt-0.5 shrink-0">
        <button
          type="button"
          className="rounded-sm outline-none ring-offset-background focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          aria-label={`${activity.failure.stage}: ${activity.failure.summary}`}
          aria-describedby={tooltipId}
          title={`${activity.failure.stage}: ${activity.failure.summary}`}
        >
          {iconFor(activity)}
        </button>
        <span
          id={tooltipId}
          role="tooltip"
          className="pointer-events-none absolute left-0 top-6 z-50 hidden w-80 rounded-lg border border-border bg-popover p-3 text-left text-[11px] leading-5 text-popover-foreground shadow-xl group-hover:block group-focus-within:block"
        >
          <span className="block font-semibold">{activity.detail ?? activity.toolName ?? "Tool failure"}</span>
          <span className="mt-1 block"><span className="font-medium">Stage:</span> {activity.failure.stage}</span>
          <span className="block"><span className="font-medium">Reason:</span> {activity.failure.summary}</span>
          <span className={cn("mt-1 block", activity.failure.recovered ? "text-emerald-700" : "text-muted-foreground")}>{outcome}</span>
        </span>
      </span>
    );
  };

  return (
    <div className="flex gap-3">
      <div className="grid size-9 shrink-0 place-items-center rounded-xl border border-border bg-card">
        <Bot className="size-4" />
      </div>
      <div className="w-full max-w-[92%] overflow-visible rounded-2xl rounded-tl-sm border border-border bg-card shadow-sm">
        <div className="flex items-center justify-between border-b border-border/70 bg-muted/35 px-4 py-2.5">
          <div className="flex items-center gap-2 text-xs font-medium">
            <LoaderCircle className="size-3.5 animate-spin" />
            Codex activity
          </div>
          <span className="text-[10px] uppercase tracking-wider text-muted-foreground">Live</span>
        </div>
        <div className="space-y-3 px-4 py-3">
          {activities.slice(-6).map((activity) => (
            <div key={activity.id} className="flex items-start gap-2.5 text-xs">
              {activityIcon(activity)}
              <div className="min-w-0">
                <p className="font-medium text-foreground">{activity.label}</p>
                {activity.detail ? (
                  <p className="mt-0.5 line-clamp-3 whitespace-pre-wrap leading-5 text-muted-foreground">{activity.detail}</p>
                ) : null}
                {activity.failure ? (
                  <p className={cn("mt-1 line-clamp-2 leading-5", activity.failure.recovered ? "text-emerald-700" : "text-red-700")}>
                    {activity.failure.stage}: {activity.failure.summary}
                    {activity.failure.recovered ? " · recovered on retry" : ""}
                  </p>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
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
  const [selectedDaoId, setSelectedDaoId] = useState<Id<"daos"> | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<Id<"daoRuns"> | null>(null);
  const [selectedConversationId, setSelectedConversationId] = useState<Id<"conversations"> | null>(null);
  const [activeView, setActiveView] = useState<"chat" | "dashboard" | "graph">("chat");
  const conversations = useQuery(api.conversations.list, { daoId: selectedDaoId ?? undefined });
  const messages = useQuery(
    api.messages.list,
    selectedConversationId
      ? { conversationId: selectedConversationId }
      : { daoId: selectedDaoId ?? undefined },
  );
  const [draft, setDraft] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [activities, setActivities] = useState<ChatActivity[]>([]);
  const [optimisticMessage, setOptimisticMessage] = useState<{
    body: string;
    existingMessageIds: Set<string>;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isCreatingThread, setIsCreatingThread] = useState(false);
  const historyRef = useRef<HTMLDivElement>(null);
  const shouldFollowLatestRef = useRef(true);

  useEffect(() => {
    if (!shouldFollowLatestRef.current) return;
    const frame = window.requestAnimationFrame(() => {
      const history = historyRef.current;
      if (history) history.scrollTop = history.scrollHeight;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [messages?.length, activities.length, optimisticMessage]);

  useEffect(() => {
    shouldFollowLatestRef.current = true;
    setSelectedConversationId(null);
  }, [selectedDaoId]);

  useEffect(() => {
    shouldFollowLatestRef.current = true;
  }, [selectedConversationId]);

  async function createThread() {
    if (isCreatingThread) return;
    setIsCreatingThread(true);
    setError(null);
    try {
      const result = await apiRequest<{ conversationId: Id<"conversations"> }>("/conversations", {
        method: "POST",
        body: JSON.stringify({ daoId: selectedDaoId }),
      });
      setSelectedConversationId(result.conversationId);
      setActiveView("chat");
    } catch (threadError) {
      setError(threadError instanceof Error ? threadError.message : "Could not create a new thread");
    } finally {
      setIsCreatingThread(false);
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const message = draft.trim();
    if (!message || isSending) return;

    setDraft("");
    setError(null);
    shouldFollowLatestRef.current = true;
    setOptimisticMessage({
      body: message,
      existingMessageIds: new Set((messages ?? []).map((entry) => String(entry._id))),
    });
    setActivities([
      { id: "request", kind: "status", label: "Sending your message", status: "running" },
    ]);
    setIsSending(true);
    let messageWasAccepted = false;
    try {
      await streamChat({ message, conversationId: selectedConversationId, daoId: selectedDaoId }, (streamEvent) => {
        if (streamEvent.type === "accepted" || streamEvent.type === "complete") {
          messageWasAccepted = true;
          setSelectedConversationId(streamEvent.conversationId);
          if (streamEvent.type === "accepted") {
            setActivities((current) => current.map((activity) => (
              activity.id === "request"
                ? { ...activity, label: "Message saved", status: "complete" }
                : activity
            )));
          }
        }
        if (streamEvent.type === "activity") {
          setActivities((current) => {
            const recovered = streamEvent.activity.status === "complete" && streamEvent.activity.toolName
              ? current.map((entry) => entry.status === "failed" && entry.toolName === streamEvent.activity.toolName && entry.failure
                ? { ...entry, failure: { ...entry.failure, recovered: true } }
                : entry)
              : current;
            const existing = recovered.find((entry) => entry.id === streamEvent.activity.id);
            const detail = streamEvent.activity.delta
              ? `${existing?.detail ?? ""}${streamEvent.activity.delta}`.slice(-1_200)
              : streamEvent.activity.detail ?? existing?.detail;
            const merged = { ...existing, ...streamEvent.activity, detail } as ChatActivity;
            delete merged.delta;
            return [...recovered.filter((entry) => entry.id !== merged.id), merged].slice(-10);
          });
        }
      });
    } catch (sendError) {
      if (!messageWasAccepted) setDraft(message);
      const reason = sendError instanceof Error ? sendError.message : "Could not complete the response";
      setError(messageWasAccepted ? `${reason} Your message was saved.` : reason);
    } finally {
      setIsSending(false);
      setOptimisticMessage(null);
      setActivities([]);
    }
  }

  const optimisticWasPersisted = optimisticMessage
    ? (messages ?? []).some((message) => (
        message.role === "user"
        && message.body === optimisticMessage.body
        && !optimisticMessage.existingMessageIds.has(String(message._id))
      ))
    : false;
  const hasVisibleMessages = (messages?.length ?? 0) > 0 || Boolean(optimisticMessage);

  return (
    <main className="min-h-svh bg-background text-foreground">
      <div className="mx-auto flex min-h-svh w-full flex-col lg:flex-row">
        <BootstrapSidebar
          selectedDaoId={selectedDaoId}
          selectedRunId={selectedRunId}
          onSelectDao={setSelectedDaoId}
          onSelectRun={setSelectedRunId}
          request={apiRequest}
          compact={activeView === "dashboard"}
        />
        <div className="flex min-w-0 flex-1 flex-col lg:h-svh lg:min-h-0">
        <header className="grid shrink-0 grid-cols-[1fr_auto] items-center gap-3 border-b border-border/70 px-4 py-3 sm:flex sm:h-20 sm:justify-between sm:px-6 sm:py-0">
          <div className="flex items-center gap-3">
            <div className="grid size-10 place-items-center rounded-2xl bg-primary text-primary-foreground shadow-lg shadow-primary/15">
              <Sparkles className="size-5" />
            </div>
            <div>
              <h1 className="font-semibold tracking-tight">Qwatch Agent</h1>
              <p className="text-xs text-muted-foreground">Powered by your Codex</p>
            </div>
          </div>
          <nav className="order-3 col-span-2 grid w-full grid-cols-3 items-center rounded-xl border border-border bg-muted/40 p-1 sm:order-none sm:flex sm:w-auto" aria-label="Workspace view">
            <button
              type="button"
              onClick={() => setActiveView("dashboard")}
              className={cn("flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground", activeView === "dashboard" && "bg-background text-foreground shadow-sm")}
            >
              <LayoutDashboard className="size-3.5" /> Dashboard
            </button>
            <button
              type="button"
              onClick={() => setActiveView("chat")}
              className={cn("flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground", activeView === "chat" && "bg-background text-foreground shadow-sm")}
            >
              <MessageSquare className="size-3.5" /> Chat
            </button>
            <button
              type="button"
              onClick={() => setActiveView("graph")}
              className={cn("flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground", activeView === "graph" && "bg-background text-foreground shadow-sm")}
            >
              <Network className="size-3.5" /> Graph
            </button>
          </nav>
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

        {activeView !== "dashboard" ? <div className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border/70 bg-card/60 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <MessageSquare className="size-3.5 shrink-0 text-muted-foreground" />
            <select
              value={selectedConversationId ?? ""}
              onChange={(event) => setSelectedConversationId((event.target.value || null) as Id<"conversations"> | null)}
              className="max-w-72 truncate rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs text-foreground outline-none focus:border-ring"
              aria-label="Conversation thread"
            >
              <option value="">DAO conversation history</option>
              {(conversations ?? []).map((conversation) => (
                <option key={conversation._id} value={conversation._id}>{conversation.title ?? "Untitled thread"}</option>
              ))}
            </select>
            {selectedDaoId ? <span className="hidden text-[10px] text-muted-foreground sm:inline">Uses this DAO’s current repositories, tools, and graph</span> : null}
          </div>
          <Button type="button" variant="ghost" className="h-8 border border-border bg-background px-3 text-xs" onClick={createThread} disabled={isCreatingThread}>
            {isCreatingThread ? <LoaderCircle className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
            New thread
          </Button>
        </div> : null}

        {activeView === "dashboard" ? (
          selectedRunId ? (
            <DaoDashboard
              runId={selectedRunId}
              conversationId={selectedConversationId}
              onConversationCreated={setSelectedConversationId}
              request={apiRequest}
            />
          ) : (
            <section className="grid min-h-0 flex-1 place-items-center px-6 text-center text-muted-foreground">
              <div>
                <LayoutDashboard className="mx-auto size-10 opacity-40" />
                <h2 className="mt-4 text-lg font-semibold text-foreground">Select a DAO run</h2>
                <p className="mt-2 max-w-sm text-sm leading-6">Choose a completed security baseline to compose an evidence-backed operational dashboard.</p>
              </div>
            </section>
          )
        ) : activeView === "graph" ? (
          selectedDaoId ? (
            <KnowledgeGraphExplorer
              daoId={selectedDaoId}
              conversationId={selectedConversationId}
              onConversationCreated={setSelectedConversationId}
              request={apiRequest}
            />
          ) : (
            <section className="grid min-h-0 flex-1 place-items-center bg-slate-950 px-6 text-center text-slate-400">
              <div>
                <Network className="mx-auto size-10 text-slate-600" />
                <h2 className="mt-4 text-lg font-semibold text-slate-200">Select a DAO workspace</h2>
                <p className="mt-2 max-w-sm text-sm leading-6">Choose a DAO from the left to explore its current consolidated knowledge graph.</p>
              </div>
            </section>
          )
        ) : (
        <section className="flex min-h-0 flex-1 flex-col px-4 sm:px-6">
          <div
            ref={historyRef}
            onScroll={(event) => {
              const history = event.currentTarget;
              const distanceFromBottom = history.scrollHeight - history.scrollTop - history.clientHeight;
              shouldFollowLatestRef.current = distanceFromBottom < 80;
            }}
            className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain py-8"
          >
            {messages === undefined && !optimisticMessage ? (
              <div className="grid h-full min-h-80 place-items-center text-muted-foreground">
                <LoaderCircle className="size-5 animate-spin" />
              </div>
            ) : !hasVisibleMessages ? (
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
                {(messages ?? []).map((message) => (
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
                {optimisticMessage && !optimisticWasPersisted ? (
                  <article className="flex flex-row-reverse gap-3">
                    <div className="grid size-9 shrink-0 place-items-center rounded-xl border border-primary bg-primary text-primary-foreground">
                      <span className="text-xs font-semibold">YOU</span>
                    </div>
                    <div className="max-w-[78%] whitespace-pre-wrap rounded-2xl rounded-tr-sm bg-primary px-4 py-3 text-sm leading-6 text-primary-foreground shadow-sm">
                      {optimisticMessage.body}
                    </div>
                  </article>
                ) : null}
                {isSending ? <AgentActivity activities={activities} /> : null}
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
            <p className="mt-2 text-center text-[11px] text-muted-foreground">
              Enter to send · RPC credentials are stored locally and hidden from chat history
            </p>
          </div>
        </section>
        )}
        </div>
      </div>
    </main>
  );
}

function App() {
  const [auth, setAuth] = useState<AuthStatus | null>(null);

  useEffect(() => {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith("qwatch-codex-thread:")) localStorage.removeItem(key);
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
