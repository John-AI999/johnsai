"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { useEffect, useMemo, useRef, useState } from "react";
import { Markdown } from "./Markdown";
import { VoiceButton } from "./VoiceButton";
import { ActionCard } from "./ActionCard";
import { Speaker, unlockAudio } from "./voice/audio";
import { TalkMode } from "./voice/TalkMode";
import { LearnedStrip } from "./memory/LearnedStrip";
import { CorrectBox } from "./memory/CorrectBox";
import { DEFAULT_VOICE, type VoiceSettings } from "@/lib/voice/settings";

type Mode = "auto" | "claude" | "gpt" | "grok";
const MODES: { id: Mode; label: string }[] = [
  { id: "auto", label: "Auto" },
  { id: "claude", label: "Claude" },
  { id: "gpt", label: "GPT" },
  { id: "grok", label: "Grok" },
];

const TOOL_LABEL: Record<string, string> = {
  search_knowledge: "Checked John's knowledge",
  search_files: "Searched files",
  list_files: "Listed files",
  describe_spreadsheet: "Read spreadsheet",
  query_spreadsheet: "Calculated from spreadsheet",
  check_order: "Ran order checker",
  propose_knowledge: "Saved a draft for approval",
  find_customer: "Looked up customer",
  get_order: "Opened order",
  get_customer_contact: "Read contact details",
  query_crm: "Queried orders",
  gmail_search: "Searched Gmail",
  gmail_read_thread: "Read email",
  gmail_create_draft: "Saved Gmail draft",
  gmail_send: "Prepared email",
  gmail_list_labels: "Read Gmail labels",
  gmail_label: "Organised email",
  recent_emails: "Checked new email",
  calendar_list: "Checked calendar",
  calendar_free_slots: "Found free time",
  calendar_create_event: "Prepared event",
  calendar_update_event: "Prepared change",
  calendar_delete_event: "Prepared cancellation",
  airtable_list_bases: "Listed Airtable bases",
  airtable_get_schema: "Read Airtable tables",
  airtable_query: "Read Airtable",
  airtable_create_record: "Prepared Airtable record",
  airtable_update_record: "Prepared Airtable change",
  list_workflows: "Listed workflows",
  run_workflow: "Workflow",
  web_search: "Searched the web",
  x_search: "Searched X",
};

interface Meta {
  model?: string;
  provider?: string;
  fellBack?: boolean;
  memory?: { id: string; title: string; source: string }[];
}

interface Attached {
  id: string;
  name: string;
  status: string;
  error?: string;
}

const SUGGESTIONS = [
  "What do you know about how I run Sesanova?",
  "Check order ",
  "Summarise the Excel I just uploaded",
  "What is my rule for trouser length?",
];

export function Chat({ id, initialMessages, initialMode = "auto" }: { id: string; initialMessages: UIMessage[]; initialMode?: Mode }) {
  const [mode, setMode] = useState<Mode>(initialMode);
  const [input, setInput] = useState("");
  const [files, setFiles] = useState<Attached[]>([]);
  const [uploading, setUploading] = useState(false);
  const transport = useMemo(() => new DefaultChatTransport({ api: "/api/chat" }), []);

  const { messages, sendMessage, status, stop, regenerate, error, resumeStream, setMessages, clearError } = useChat({
    id,
    messages: initialMessages,
    transport,
    // Reopening the chat (or the phone waking up) reconnects to a reply still being written.
    resume: initialMessages.length > 0,
    onFinish: ({ isDisconnect }) => {
      if (isDisconnect) return void recover("disconnect");
      window.dispatchEvent(new Event("johnsai:chats-changed"));
      setLearnTick((t) => t + 1);
    },
    onError: (e) => {
      report(e.message, "stream");
      void recover("error");
    },
  });

  // --- connection recovery ---
  const [conn, setConn] = useState<"ok" | "offline" | "reconnecting">("ok");
  const [failure, setFailure] = useState<{ ref: string; reason: string | null; model: string | null } | null>(null);
  const recovering = useRef(false);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastProgress = useRef(0);

  function report(message: string, stage: string) {
    void fetch("/api/chat/log", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ conversationId: id, message: message.slice(0, 2000), stage, online: navigator.onLine, visibility: document.visibilityState }),
      keepalive: true,
    }).catch(() => {});
  }

  /** Find out what happened on the server and bring this screen up to date. */
  async function recover(reason: string) {
    if (recovering.current) return;
    recovering.current = true;
    if (retryTimer.current) clearTimeout(retryTimer.current);
    setConn(navigator.onLine ? "reconnecting" : "offline");
    try {
      const st = await fetch(`/api/chat/${id}/status`, { cache: "no-store" }).then((r) => {
        if (!r.ok) throw new Error(`status ${r.status}`);
        return r.json();
      });
      if (st.running) {
        // Still being written on the server: drop the dead connection and replay it.
        clearError();
        await resumeStream();
      } else {
        const j = await fetch(`/api/conversations/${id}`, { cache: "no-store" }).then((r) => r.json());
        if (Array.isArray(j.messages) && j.messages.length) setMessages(j.messages);
        if (st.last?.status === "error" || st.last?.status === "interrupted") setFailure({ ref: st.last.id, reason: st.last.error, model: st.last.model });
        else setFailure(null);
        clearError();
      }
      setConn("ok");
    } catch (e) {
      report(`recover(${reason}) failed: ${e instanceof Error ? e.message : e}`, "recover");
      setConn(navigator.onLine ? "reconnecting" : "offline");
      retryTimer.current = setTimeout(() => {
        recovering.current = false;
        void recover("retry");
      }, 3000);
      return;
    }
    recovering.current = false;
  }

  useEffect(() => {
    lastProgress.current = Date.now();
  }, [messages]);

  useEffect(() => {
    const onOnline = () => {
      if (conn !== "ok" || error) void recover("online");
    };
    const onOffline = () => setConn("offline");
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      // Back in the app: if a reply was in progress or had failed, check it.
      if (error || conn !== "ok") return void recover("visible");
      if (status === "streaming" || status === "submitted") {
        const seen = lastProgress.current;
        setTimeout(() => {
          if (lastProgress.current === seen) void recover("stalled");
        }, 2500);
      }
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      document.removeEventListener("visibilitychange", onVisible);
    };
  });

  function stopReply() {
    void fetch(`/api/chat/${id}/stop`, { method: "POST" }).catch(() => {});
    stop();
  }
  const [learnTick, setLearnTick] = useState(0);
  const [correcting, setCorrecting] = useState<string | null>(null);

  const busy = status === "submitted" || status === "streaming";

  // --- voice ---
  const speaker = useMemo(() => new Speaker(), []);
  const [voice, setVoice] = useState<VoiceSettings>(DEFAULT_VOICE);
  const [talk, setTalk] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [sayingIndex, setSayingIndex] = useState<number | null>(null);
  /** Index of the reply that should be read aloud as it streams (-1: none). */
  const followFrom = useRef(-1);

  useEffect(() => {
    fetch("/api/voice")
      .then((r) => (r.ok ? r.json() : null))
      .then((v) => v && setVoice(v))
      .catch(() => {});
    const off = speaker.on((on) => {
      setSpeaking(on);
      if (!on) setSayingIndex(null);
    });
    return () => {
      off();
      speaker.stop();
    };
  }, [speaker]);

  useEffect(() => {
    const i = messages.length - 1;
    const last = messages[i];
    if (!last || last.role !== "assistant" || followFrom.current < 0 || i < followFrom.current) return;
    if (!talk && voice.readAloud !== "always") return;
    const text = last.parts.filter((p) => p.type === "text").map((p) => (p as { text: string }).text).join("");
    speaker.follow(`reply-${i}`, text, !busy);
  }, [messages, busy, talk, voice.readAloud, speaker]);

  function listenTo(i: number, text: string) {
    unlockAudio();
    if (sayingIndex === i && speaking) return speaker.stop();
    followFrom.current = -1;
    speaker.say(text);
    setSayingIndex(i);
  }
  const bottom = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, status]);

  useEffect(() => {
    const t = textarea.current;
    if (!t) return;
    t.style.height = "auto";
    t.style.height = Math.min(t.scrollHeight, 220) + "px";
  }, [input]);

  async function upload(list: FileList | null) {
    if (!list?.length) return;
    setUploading(true);
    const fd = new FormData();
    Array.from(list).slice(0, 10).forEach((f) => fd.append("files", f));
    try {
      const r = await fetch("/api/files", { method: "POST", body: fd });
      const j = await r.json();
      setFiles((cur) => [...cur, ...((j.files ?? []) as Attached[])]);
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  function send(text: string, spoken = false) {
    const t = text.trim();
    if (!t || busy || uploading) return;
    const fileIds = files.filter((f) => f.status === "ready").map((f) => f.id);
    const names = files.filter((f) => f.status === "ready").map((f) => f.name);
    const full = names.length ? `${t}\n\n_Attached: ${names.join(", ")}_` : t;
    if (messages.length === 0 && window.location.pathname === "/") window.history.replaceState(null, "", `/c/${id}`);
    speaker.stop();
    setFailure(null);
    if (voice.readAloud === "always") unlockAudio();
    followFrom.current = messages.length + 1;
    sendMessage({ text: full }, { body: { mode, fileIds, voice: spoken } });
    setInput("");
    setFiles([]);
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-rule px-4 py-2 md:px-8">
        <div className="flex rounded-lg border border-rule bg-card p-0.5 text-sm" role="radiogroup" aria-label="Model">
          {MODES.map((m) => (
            <button
              key={m.id}
              role="radio"
              aria-checked={mode === m.id}
              onClick={() => setMode(m.id)}
              className={`rounded-md px-2.5 py-1 ${mode === m.id ? "bg-ink text-paper" : "text-ink-2 hover:text-ink"}`}
            >
              {m.label}
            </button>
          ))}
        </div>
        <span className="hidden text-xs text-ink-3 sm:block">
          {mode === "auto" ? "Picks the best model for each question" : `Always uses ${MODES.find((m) => m.id === mode)?.label}`}
        </span>
      </div>

      <div className="flex-1 overflow-y-auto px-4 md:px-8">
        <div className="mx-auto max-w-3xl py-6">
          {messages.length === 0 && (
            <div className="pt-10 text-center md:pt-20">
              <h2 className="font-serif text-3xl font-semibold tracking-tight">Good to see you, John.</h2>
              <p className="mt-2 text-ink-2">Ask anything — about Sesanova, an order, a file, or the day ahead.</p>
              <div className="mx-auto mt-8 grid max-w-xl gap-2 sm:grid-cols-2">
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    onClick={() => (s.endsWith(" ") ? (setInput(s), textarea.current?.focus()) : send(s))}
                    className="rounded-lg border border-rule bg-card px-3 py-2.5 text-left text-sm text-ink-2 hover:border-accent hover:text-ink"
                  >
                    {s.endsWith(" ") ? `${s}…` : s}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m, idx) => {
            const meta = (m.metadata ?? {}) as Meta;
            const text = m.parts.filter((p) => p.type === "text").map((p) => (p as { text: string }).text).join("");
            const tools = m.parts.filter((p) => p.type.startsWith("tool-"));
            return (
              <div key={m.id} className={`mb-6 ${m.role === "user" ? "flex justify-end" : ""}`}>
                {m.role === "user" ? (
                  <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-accent-soft px-4 py-2.5 text-[15px] whitespace-pre-wrap text-ink">
                    {text}
                  </div>
                ) : (
                  <div>
                    {tools.length > 0 && (
                      <div className="mb-2 flex flex-wrap gap-1.5">
                        {tools.map((t, i) => {
                          const name = t.type.slice(5);
                          const state = (t as { state?: string }).state;
                          return (
                            <span key={i} className="rounded-full border border-rule bg-paper-2 px-2 py-0.5 text-xs text-ink-2">
                              {TOOL_LABEL[name] ?? name}
                              {state && state !== "output-available" && state !== "output-error" ? "…" : ""}
                              {state === "output-error" ? " (failed)" : ""}
                            </span>
                          );
                        })}
                      </div>
                    )}
                    {text && <Markdown text={text} />}
                    {tools.map((t, i) => {
                      const out = (t as { output?: { pendingActionId?: string } }).output;
                      return out?.pendingActionId ? <ActionCard key={`a${i}`} id={out.pendingActionId} /> : null;
                    })}
                    {meta.memory && meta.memory.length > 0 && (
                      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-ink-3">
                        <span>From memory:</span>
                        {meta.memory.map((k) => (
                          <a key={k.id} href="/knowledge?status=approved" title={`Source: ${k.source}`} className="rounded-full border border-rule px-2 py-0.5 text-ink-2 hover:border-accent hover:text-ink">
                            {k.title}
                          </a>
                        ))}
                      </div>
                    )}
                    {correcting === m.id && (
                      <CorrectBox conversationId={id} messageId={m.id} onSaved={() => setLearnTick((t) => t + 1)} onClose={() => setCorrecting(null)} />
                    )}
                    {meta.model && (
                      <div className="mt-2 flex items-center gap-3 text-xs text-ink-3">
                        <span title={meta.fellBack ? "The first-choice model failed, so another answered" : undefined}>
                          {meta.model}
                          {meta.fellBack ? " · fallback" : ""}
                        </span>
                        <button onClick={() => navigator.clipboard.writeText(text)} className="hover:text-ink">
                          Copy
                        </button>
                        <button onClick={() => listenTo(idx, text)} className="hover:text-ink">
                          {sayingIndex === idx && speaking ? "Stop" : "Listen"}
                        </button>
                        <button onClick={() => setCorrecting(correcting === m.id ? null : m.id)} className="hover:text-ink">
                          Correct
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {status === "submitted" && <div className="mb-6 text-sm text-ink-3">Thinking…</div>}
          {messages.length > 0 && <LearnedStrip conversationId={id} tick={learnTick} />}
          {conn !== "ok" && (
            <div className="mb-6 rounded-lg border border-warn/40 bg-warn-soft p-3 text-sm text-warn" role="status">
              {conn === "offline"
                ? "You're offline. Your message is saved — I'll pick the reply back up when you're connected."
                : "Reconnecting… the reply keeps going on the server."}
            </div>
          )}
          {conn === "ok" && failure && !busy && (
            <div className="mb-6 rounded-lg border border-bad/40 bg-bad-soft p-3 text-sm text-bad">
              That reply didn&apos;t finish{failure.reason ? `: ${failure.reason}` : ""}.{" "}
              <button
                onClick={() => {
                  setFailure(null);
                  regenerate({ body: { mode, fileIds: [] } });
                }}
                className="underline"
              >
                Try again
              </button>
              <span className="ml-2 text-xs opacity-70">Ref {failure.ref.slice(0, 8)}</span>
            </div>
          )}
          {conn === "ok" && error && !failure && (
            <div className="mb-6 rounded-lg border border-bad/40 bg-bad-soft p-3 text-sm text-bad">
              Lost the connection.{" "}
              <button onClick={() => recover("button")} className="underline">
                Reconnect
              </button>
            </div>
          )}
          <div ref={bottom} />
        </div>
      </div>

      <div className="border-t border-rule bg-paper px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:px-8">
        <div className="mx-auto max-w-3xl">
          {files.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-1.5">
              {files.map((f) => (
                <span
                  key={f.id ?? f.name}
                  title={f.error}
                  className={`flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs ${
                    f.status === "ready" ? "border-rule bg-card text-ink-2" : "border-bad/40 bg-bad-soft text-bad"
                  }`}
                >
                  {f.name}
                  {f.status !== "ready" && ` — failed${f.error ? `: ${f.error}` : ""}`}
                  <button onClick={() => setFiles((c) => c.filter((x) => x !== f))} aria-label={`Remove ${f.name}`}>
                    ✕
                  </button>
                </span>
              ))}
            </div>
          )}
          {talk ? (
            <TalkMode
              speaker={speaker}
              busy={busy}
              failed={Boolean(error)}
              pauseSeconds={voice.pauseSeconds}
              onSend={(t) => send(t, true)}
              onStopReply={() => stopReply()}
              onExit={() => {
                setTalk(false);
                speaker.stop();
              }}
            />
          ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              send(input);
            }}
            className="flex items-end gap-2 rounded-2xl border border-rule bg-card p-2 shadow-sm focus-within:border-accent"
          >
            <input
              ref={fileInput}
              type="file"
              multiple
              hidden
              accept=".pdf,.docx,.xls,.xlsx,.csv,.txt,.md,.png,.jpg,.jpeg,.webp,image/*"
              onChange={(e) => upload(e.target.files)}
            />
            <button
              type="button"
              onClick={() => fileInput.current?.click()}
              disabled={uploading}
              title="Attach files"
              aria-label="Attach files"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-rule text-ink-2 hover:border-accent hover:text-accent disabled:opacity-40"
            >
              {uploading ? (
                <span className="h-3 w-3 animate-spin rounded-full border-2 border-ink-3 border-t-transparent" />
              ) : (
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <path d="M10.5 4.5 5.4 9.6a1.5 1.5 0 0 0 2.1 2.1l5.3-5.3a3 3 0 0 0-4.2-4.2L3.3 7.5a4.5 4.5 0 0 0 6.4 6.4l3.8-3.8" />
                </svg>
              )}
            </button>
            <textarea
              ref={textarea}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  send(input);
                }
              }}
              rows={1}
              placeholder={uploading ? "Reading your files…" : "Message JohnsAI"}
              className="max-h-56 min-h-9 flex-1 resize-none bg-transparent px-1 py-1.5 text-[15px] text-ink placeholder:text-ink-3 focus:outline-none"
            />
            <VoiceButton disabled={busy} onText={(t) => setInput((cur) => (cur ? `${cur} ${t}` : t))} />
            <button
              type="button"
              onClick={() => {
                unlockAudio();
                setTalk(true);
              }}
              disabled={busy || uploading}
              title="Talk with JohnsAI — it listens and answers out loud"
              aria-label="Start a voice conversation"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-rule text-ink-2 hover:border-accent hover:text-accent disabled:opacity-40"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4" />
              </svg>
            </button>
            {busy ? (
              <button
                type="button"
                onClick={() => stopReply()}
                className="h-9 shrink-0 rounded-full border border-rule px-3 text-sm text-ink-2 hover:text-ink"
              >
                Stop
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim() || uploading}
                className="h-9 shrink-0 rounded-full bg-accent px-4 text-sm font-medium text-accent-ink disabled:opacity-40"
              >
                Send
              </button>
            )}
          </form>
          )}
          <p className="mt-1.5 text-center text-[11px] text-ink-3">
            JohnsAI can be wrong. Check anything that goes to the factory or a customer.
          </p>
        </div>
      </div>
    </div>
  );
}
