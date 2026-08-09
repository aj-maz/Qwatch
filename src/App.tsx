import { useEffect, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery } from "convex/react";
import { Bot, Database, LoaderCircle, Send, Sparkles } from "lucide-react";

import { api } from "../convex/_generated/api";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

function App() {
  const messages = useQuery(api.messages.list);
  const sendMessage = useMutation(api.messages.send);
  const [draft, setDraft] = useState("");
  const [isSending, setIsSending] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages?.length]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const body = draft.trim();
    if (!body || isSending) return;

    setDraft("");
    setIsSending(true);
    try {
      await sendMessage({ body });
    } catch (error) {
      setDraft(body);
      console.error(error);
    } finally {
      setIsSending(false);
    }
  }

  return (
    <main className="min-h-svh bg-background text-foreground">
      <div className="mx-auto flex min-h-svh w-full max-w-5xl flex-col px-4 sm:px-6">
        <header className="flex h-20 shrink-0 items-center justify-between border-b border-border/70">
          <div className="flex items-center gap-3">
            <div className="grid size-10 place-items-center rounded-2xl bg-primary text-primary-foreground shadow-lg shadow-primary/15">
              <Sparkles className="size-5" />
            </div>
            <div>
              <h1 className="font-semibold tracking-tight">Qwatch Agent</h1>
              <p className="text-xs text-muted-foreground">Lovably underqualified</p>
            </div>
          </div>
          <div className="flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5 text-xs text-muted-foreground shadow-sm">
            <span className="size-2 rounded-full bg-emerald-500 shadow-[0_0_0_3px] shadow-emerald-500/15" />
            Local Convex + Postgres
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
                  <h2 className="text-2xl font-semibold tracking-tight">Ask me absolutely anything</h2>
                  <p className="mt-2 text-sm leading-6 text-muted-foreground">
                    I have no AI, no wisdom, and no idea what I’m doing. Your messages are stored live in Convex, though.
                  </p>
                </div>
              </div>
            ) : (
              <div className="mx-auto flex max-w-3xl flex-col gap-6">
                {messages.map((message) => (
                  <article
                    key={message._id}
                    className={cn(
                      "flex gap-3",
                      message.role === "user" && "flex-row-reverse",
                    )}
                  >
                    <div
                      className={cn(
                        "grid size-9 shrink-0 place-items-center rounded-xl border border-border bg-card",
                        message.role === "user" && "border-primary bg-primary text-primary-foreground",
                      )}
                    >
                      {message.role === "assistant" ? (
                        <Bot className="size-4" />
                      ) : (
                        <span className="text-xs font-semibold">YOU</span>
                      )}
                    </div>
                    <div
                      className={cn(
                        "max-w-[78%] rounded-2xl px-4 py-3 text-sm leading-6 shadow-sm",
                        message.role === "assistant"
                          ? "rounded-tl-sm border border-border bg-card"
                          : "rounded-tr-sm bg-primary text-primary-foreground",
                      )}
                    >
                      {message.body}
                    </div>
                  </article>
                ))}
                <div ref={endRef} />
              </div>
            )}
          </div>

          <div className="sticky bottom-0 bg-background/90 pb-5 pt-3 backdrop-blur-xl">
            <form
              onSubmit={handleSubmit}
              className="mx-auto max-w-3xl rounded-3xl border border-border bg-card p-2 shadow-xl shadow-black/5"
            >
              <Textarea
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    event.currentTarget.form?.requestSubmit();
                  }
                }}
                placeholder="Type a message…"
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
            <p className="mt-2 text-center text-[11px] text-muted-foreground">
              Enter to send · Shift + Enter for a new line
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}

export default App;
