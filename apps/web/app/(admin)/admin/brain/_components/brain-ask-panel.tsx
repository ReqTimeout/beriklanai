"use client";

import { useState, useRef, useEffect, useTransition } from "react";
import { Send, Sparkles, Bot, User, Loader2, Lightbulb } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AdminBadge } from "@/components/admin/admin-badge";
import { askBrain } from "@/lib/api/admin";

interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: string;
  meta?: {
    model?: string;
    duration_ms?: number;
    tier?: string;
    sources?: Array<{ client_id?: string; title?: string; snippet?: string }>;
  };
  pending?: boolean;
  error?: boolean;
}

const SUGGESTED = [
  "Show top campaigns",
  "Optimization tips",
  "Budget recommendations",
  "Performance trends",
];

export function BrainAskPanel() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [pending, startTransition] = useTransition();
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  const submit = (question: string) => {
    const trimmed = question.trim();
    if (!trimmed || pending) return;
    const now = new Date().toISOString();
    const userMsg: Message = {
      id: `u-${Date.now()}`,
      role: "user",
      content: trimmed,
      timestamp: now,
    };
    const placeholderId = `a-${Date.now()}`;
    setMessages((m) => [
      ...m,
      userMsg,
      { id: placeholderId, role: "assistant", content: "", timestamp: now, pending: true },
    ]);
    setInput("");

    startTransition(async () => {
      try {
        const res = await askBrain(trimmed);
        if (!res?.ok) {
          throw new Error(res?.answer ?? "Brain tidak merespon");
        }
        setMessages((m) =>
          m.map((msg) =>
            msg.id === placeholderId
              ? {
                  ...msg,
                  content: res.answer ?? "(no answer)",
                  pending: false,
                  timestamp: new Date().toISOString(),
                  meta: {
                    model: res.model,
                    duration_ms: res.duration_ms,
                    tier: res.tier,
                    sources: res.sources,
                  },
                }
              : msg,
          ),
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        toast.error("Brain error", { description: msg });
        setMessages((m) =>
          m.map((mm) =>
            mm.id === placeholderId
              ? { ...mm, content: msg, error: true, pending: false, timestamp: new Date().toISOString() }
              : mm,
          ),
        );
      }
    });
  };

  return (
    <div className="space-y-4">
      <div
        ref={scrollRef}
        className="space-y-4 h-96 overflow-y-auto p-4 rounded-lg bg-muted/30"
      >
        {messages.length === 0 && (
          <div className="flex items-center justify-center h-full text-sm text-muted-foreground">
            Ask questions about your campaigns and get instant insights
          </div>
        )}
        {messages.map((m) => (
          <div
            key={m.id}
            className={`flex gap-3 ${
              m.role === "user" ? "justify-end" : "justify-start"
            }`}
          >
            {m.role === "assistant" && (
              <div className="flex-shrink-0 w-8 h-8 rounded-full bg-primary flex items-center justify-center text-primary-foreground">
                🤖
              </div>
            )}
            <div
              className={`max-w-[80%] rounded-lg p-3 ${
                m.role === "user"
                  ? "bg-primary text-primary-foreground"
                  : m.error
                    ? "border border-destructive/30 bg-destructive/5 text-destructive"
                    : "bg-background border"
              }`}
            >
              {m.pending ? (
                <div className="text-muted-foreground flex items-center gap-2 text-sm">
                  <Loader2 className="size-3 animate-spin" />
                  Brain sedang berpikir...
                </div>
              ) : (
                <>
                  <div className="text-sm whitespace-pre-wrap leading-relaxed">
                    {m.content}
                  </div>
                  <div className="flex items-center gap-2 mt-1">
                    <div className="text-xs opacity-70">
                      {new Date(m.timestamp).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}
                    </div>
                    {m.meta && (
                      <div className="flex flex-wrap items-center gap-1">
                        {m.meta.model && (
                          <AdminBadge tone="slate" label={m.meta.model} className="text-[9px]" />
                        )}
                        {m.meta.tier && (
                          <AdminBadge tone="blue" label={m.meta.tier} className="text-[9px]" />
                        )}
                        {m.meta.duration_ms != null && (
                          <span className="text-xs text-muted-foreground">
                            {(m.meta.duration_ms / 1000).toFixed(1)}s
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  {m.meta?.sources && m.meta.sources.length > 0 && (
                    <div className="mt-2 space-y-1 border-t border-border/40 pt-2">
                      <p className="text-muted-foreground text-xs font-medium uppercase tracking-wider">
                        Sources
                      </p>
                      <ul className="space-y-1 text-xs">
                        {m.meta.sources.slice(0, 3).map((s, i) => (
                          <li key={i} className="text-muted-foreground truncate">
                            <span className="font-medium text-foreground/80">
                              {s.client_id ?? s.title}
                            </span>
                            {s.snippet && ` — ${s.snippet}`}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </>
              )}
            </div>
            {m.role === "user" && (
              <div className="flex-shrink-0 w-8 h-8 rounded-full bg-muted flex items-center justify-center">
                👤
              </div>
            )}
          </div>
        ))}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit(input);
        }}
        className="flex gap-2"
      >
        <Input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              submit(input);
            }
          }}
          placeholder="Ask about campaign performance, optimization tips..."
          disabled={pending}
          className="flex-1"
        />
        <Button type="submit" disabled={pending || !input.trim()} size="sm">
          Send 🚀
        </Button>
      </form>

      <div className="flex flex-wrap gap-2">
        {SUGGESTED.map((suggestion) => (
          <Button
            key={suggestion}
            variant="outline"
            size="sm"
            onClick={() => setInput(suggestion)}
            disabled={pending}
            className="text-xs"
          >
            <Lightbulb className="size-3 mr-1" />
            {suggestion}
          </Button>
        ))}
      </div>
    </div>
  );
}
