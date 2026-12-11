import "server-only";
import { db } from "@/lib/db/supabase";
import { decrypt, encrypt } from "@/lib/secret";

/**
 * Gmail + Google Calendar over plain REST (no SDK). One connected account (John's).
 * Tokens are stored encrypted in ai_connections and refreshed automatically.
 */

export const GOOGLE_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/gmail.modify", // read, draft, send (no permanent delete)
  "https://www.googleapis.com/auth/calendar.events",
];

export const TIMEZONE = process.env.APP_TIMEZONE ?? "Asia/Kolkata";

interface Tokens {
  access_token: string;
  refresh_token?: string;
  expires_at: number; // ms
}

function clientCreds() {
  const id = process.env.GOOGLE_CLIENT_ID;
  const secret = process.env.GOOGLE_CLIENT_SECRET;
  if (!id || !secret) throw new Error("Google is not set up: add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to .env.local");
  return { id, secret };
}

export function redirectUri() {
  const base = process.env.APP_URL;
  if (!base) throw new Error("Set APP_URL in .env.local");
  return `${base.replace(/\/$/, "")}/api/oauth/google/callback`;
}

export function authUrl(state: string) {
  const { id } = clientCreds();
  const p = new URLSearchParams({
    client_id: id,
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: GOOGLE_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

async function tokenRequest(body: Record<string, string>) {
  const { id, secret } = clientCreds();
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: id, client_secret: secret, ...body }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`Google sign-in failed: ${j.error_description ?? j.error ?? r.status}`);
  return j as { access_token: string; refresh_token?: string; expires_in: number; scope: string; id_token?: string };
}

export async function connectWithCode(code: string) {
  const t = await tokenRequest({ code, grant_type: "authorization_code", redirect_uri: redirectUri() });
  if (!t.refresh_token) throw new Error("Google did not return a refresh token. Remove JohnsAI's access in your Google account and connect again.");
  const me = await fetch("https://openidconnect.googleapis.com/v1/userinfo", { headers: { authorization: `Bearer ${t.access_token}` } }).then((r) => r.json());
  const tokens: Tokens = { access_token: t.access_token, refresh_token: t.refresh_token, expires_at: Date.now() + t.expires_in * 1000 };
  const { error } = await db().from("ai_connections").upsert({
    provider: "google",
    account_email: me.email ?? null,
    tokens_enc: encrypt(JSON.stringify(tokens)),
    scopes: t.scope,
    connected_at: new Date().toISOString(),
  });
  if (error) throw new Error(error.message);
  return me.email as string | undefined;
}

export async function googleStatus() {
  const { data } = await db().from("ai_connections").select("account_email, connected_at").eq("provider", "google").maybeSingle();
  return data;
}

export async function disconnectGoogle() {
  const { data } = await db().from("ai_connections").select("tokens_enc").eq("provider", "google").maybeSingle();
  if (data) {
    try {
      const t = JSON.parse(decrypt(data.tokens_enc)) as Tokens;
      await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(t.refresh_token ?? t.access_token)}`, { method: "POST" });
    } catch {
      // revoke is best-effort
    }
  }
  await db().from("ai_connections").delete().eq("provider", "google");
}

class NotConnected extends Error {}

async function accessToken(): Promise<string> {
  const { data } = await db().from("ai_connections").select("tokens_enc").eq("provider", "google").maybeSingle();
  if (!data) throw new NotConnected("Gmail and Calendar are not connected yet. Connect them in Settings.");
  const t = JSON.parse(decrypt(data.tokens_enc)) as Tokens;
  if (t.expires_at - 60_000 > Date.now()) return t.access_token;
  const fresh = await tokenRequest({ refresh_token: t.refresh_token!, grant_type: "refresh_token" });
  const next: Tokens = { access_token: fresh.access_token, refresh_token: t.refresh_token, expires_at: Date.now() + fresh.expires_in * 1000 };
  await db().from("ai_connections").update({ tokens_enc: encrypt(JSON.stringify(next)) }).eq("provider", "google");
  return next.access_token;
}

async function g<T = Record<string, unknown>>(url: string, init: RequestInit = {}): Promise<T> {
  const r = await fetch(url, {
    ...init,
    headers: { authorization: `Bearer ${await accessToken()}`, "content-type": "application/json", ...(init.headers ?? {}) },
  });
  if (r.status === 204) return {} as T;
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Google API error ${r.status}: ${(j as { error?: { message?: string } }).error?.message ?? ""}`);
  return j as T;
}

/* ------------------------------- Gmail -------------------------------- */

const GM = "https://gmail.googleapis.com/gmail/v1/users/me";

interface GPart {
  mimeType?: string;
  body?: { data?: string };
  parts?: GPart[];
  headers?: { name: string; value: string }[];
}
interface GMessage {
  id: string;
  threadId: string;
  snippet?: string;
  labelIds?: string[];
  internalDate?: string;
  payload?: GPart;
}

const b64 = (s: string) => Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
const header = (m: GMessage, name: string) =>
  m.payload?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? "";

function bodyText(p?: GPart): string {
  if (!p) return "";
  if (p.mimeType === "text/plain" && p.body?.data) return b64(p.body.data);
  for (const c of p.parts ?? []) {
    const t = bodyText(c);
    if (t) return t;
  }
  if (p.mimeType === "text/html" && p.body?.data)
    return b64(p.body.data).replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
  return "";
}

export async function gmailSearch(query: string, max = 15) {
  const list = await g<{ messages?: { id: string }[] }>(`${GM}/messages?${new URLSearchParams({ q: query, maxResults: String(Math.min(max, 30)) })}`);
  const msgs = await Promise.all(
    (list.messages ?? []).map((m) =>
      g<GMessage>(`${GM}/messages/${m.id}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Date`),
    ),
  );
  return msgs.map((m) => ({
    id: m.id,
    thread_id: m.threadId,
    from: header(m, "From"),
    to: header(m, "To"),
    subject: header(m, "Subject"),
    date: header(m, "Date"),
    unread: m.labelIds?.includes("UNREAD") ?? false,
    snippet: m.snippet,
  }));
}

export async function gmailThread(threadId: string) {
  const t = await g<{ messages: GMessage[] }>(`${GM}/threads/${threadId}?format=full`);
  return {
    thread_id: threadId,
    messages: t.messages.map((m) => ({
      id: m.id,
      from: header(m, "From"),
      to: header(m, "To"),
      cc: header(m, "Cc"),
      subject: header(m, "Subject"),
      date: header(m, "Date"),
      text: bodyText(m.payload).slice(0, 8000),
    })),
  };
}

/** One message in full: who, what, when, and the plain text. */
export async function gmailGetMessage(messageId: string) {
  const m = await g<GMessage>(`${GM}/messages/${messageId}?format=full`);
  return {
    message_id: m.id,
    thread_id: m.threadId,
    from: header(m, "From"),
    to: header(m, "To"),
    subject: header(m, "Subject"),
    date: header(m, "Date"),
    received_at: m.internalDate ? new Date(Number(m.internalDate)).toISOString() : null,
    labels: m.labelIds ?? [],
    text: bodyText(m.payload).slice(0, 12000),
  };
}

interface GLabel {
  id: string;
  name: string;
  type: string;
}

export async function gmailListLabels() {
  const r = await g<{ labels: GLabel[] }>(`${GM}/labels`);
  return r.labels.map((l) => ({ id: l.id, name: l.name, system: l.type === "system" }));
}

/** Label id for a name, creating the label if it doesn't exist (e.g. "JohnsAI/Orders"). */
export async function gmailEnsureLabel(name: string): Promise<string> {
  const labels = await gmailListLabels();
  const found = labels.find((l) => l.name.toLowerCase() === name.toLowerCase());
  if (found) return found.id;
  const created = await g<GLabel>(`${GM}/labels`, {
    method: "POST",
    body: JSON.stringify({ name, labelListVisibility: "labelShow", messageListVisibility: "show" }),
  });
  return created.id;
}

/** Add or remove labels on whole threads. "UNREAD", "INBOX", "STARRED", "IMPORTANT" are Gmail's built-in labels. */
export async function gmailLabelThreads(threadIds: string[], add: string[] = [], remove: string[] = []) {
  const builtIn = new Set(["UNREAD", "INBOX", "STARRED", "IMPORTANT", "SPAM", "TRASH"]);
  const toId = async (n: string) => (builtIn.has(n.toUpperCase()) ? n.toUpperCase() : gmailEnsureLabel(n));
  const addIds = await Promise.all(add.map(toId));
  const labels = remove.length ? await gmailListLabels() : [];
  const removeIds = remove
    .map((n) => (builtIn.has(n.toUpperCase()) ? n.toUpperCase() : labels.find((l) => l.name.toLowerCase() === n.toLowerCase())?.id))
    .filter((x): x is string => Boolean(x));
  if (addIds.includes("TRASH") || addIds.includes("SPAM")) throw new Error("Moving mail to Trash or Spam isn't allowed from JohnsAI.");
  for (const id of threadIds) {
    await g(`${GM}/threads/${id}/modify`, { method: "POST", body: JSON.stringify({ addLabelIds: addIds, removeLabelIds: removeIds }) });
  }
  return { threads: threadIds.length, added: add, removed: remove };
}

export interface EmailDraft {
  to: string;
  cc?: string;
  subject: string;
  body: string;
  reply_to_thread_id?: string;
}

const encWord = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`);

async function buildRaw(e: EmailDraft) {
  const headers = [`To: ${e.to}`];
  if (e.cc) headers.push(`Cc: ${e.cc}`);
  let subject = e.subject;
  if (e.reply_to_thread_id) {
    const t = await g<{ messages: GMessage[] }>(`${GM}/threads/${e.reply_to_thread_id}?format=metadata&metadataHeaders=Message-ID&metadataHeaders=Subject&metadataHeaders=References`);
    const last = t.messages[t.messages.length - 1];
    const msgId = header(last, "Message-ID");
    if (msgId) headers.push(`In-Reply-To: ${msgId}`, `References: ${[header(last, "References"), msgId].filter(Boolean).join(" ")}`);
    if (!subject) subject = header(last, "Subject");
    if (subject && !/^re:/i.test(subject)) subject = `Re: ${subject}`;
  }
  headers.push(`Subject: ${encWord(subject)}`, "MIME-Version: 1.0", "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64");
  const raw = `${headers.join("\r\n")}\r\n\r\n${Buffer.from(e.body, "utf8").toString("base64").replace(/.{76}/g, "$&\r\n")}`;
  return Buffer.from(raw, "utf8").toString("base64url");
}

export async function gmailCreateDraft(e: EmailDraft) {
  const raw = await buildRaw(e);
  const d = await g<{ id: string; message: { id: string } }>(`${GM}/drafts`, {
    method: "POST",
    body: JSON.stringify({ message: { raw, threadId: e.reply_to_thread_id } }),
  });
  return { draft_id: d.id };
}

export async function gmailSend(e: EmailDraft) {
  const raw = await buildRaw(e);
  const m = await g<{ id: string; threadId: string }>(`${GM}/messages/send`, {
    method: "POST",
    body: JSON.stringify({ raw, threadId: e.reply_to_thread_id }),
  });
  return { message_id: m.id, thread_id: m.threadId };
}

/* ------------------------------ Calendar ------------------------------ */

const CAL = "https://www.googleapis.com/calendar/v3/calendars/primary";

interface GEvent {
  id: string;
  summary?: string;
  description?: string;
  location?: string;
  status?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  attendees?: { email: string; responseStatus?: string }[];
  htmlLink?: string;
}

const slim = (e: GEvent) => ({
  id: e.id,
  title: e.summary ?? "(no title)",
  start: e.start?.dateTime ?? e.start?.date,
  end: e.end?.dateTime ?? e.end?.date,
  all_day: Boolean(e.start?.date),
  location: e.location,
  attendees: e.attendees?.map((a) => a.email),
  description: e.description?.slice(0, 500),
});

export async function calendarList(from: string, to: string) {
  const p = new URLSearchParams({ timeMin: new Date(from).toISOString(), timeMax: new Date(to).toISOString(), singleEvents: "true", orderBy: "startTime", maxResults: "100", timeZone: TIMEZONE });
  const r = await g<{ items?: GEvent[] }>(`${CAL}/events?${p}`);
  return (r.items ?? []).filter((e) => e.status !== "cancelled").map(slim);
}

/** Gaps of at least `minutes` between busy events inside [from, to]. Working hours are up to the caller. */
export async function calendarFreeSlots(from: string, to: string, minutes: number) {
  const events = await calendarList(from, to);
  const busy = events
    .filter((e) => !e.all_day && e.start && e.end)
    .map((e) => [Date.parse(e.start!), Date.parse(e.end!)] as const)
    .sort((a, b) => a[0] - b[0]);
  const slots: { start: string; end: string }[] = [];
  let cursor = Date.parse(from);
  const stop = Date.parse(to);
  for (const [s, e] of [...busy, [stop, stop] as const]) {
    if (s - cursor >= minutes * 60_000) slots.push({ start: new Date(cursor).toISOString(), end: new Date(Math.min(s, stop)).toISOString() });
    cursor = Math.max(cursor, e);
    if (cursor >= stop) break;
  }
  return { timezone_for_display: TIMEZONE, slots, busy_events: events.length };
}

export interface EventInput {
  title: string;
  start: string; // ISO with offset
  end: string;
  description?: string;
  location?: string;
  attendees?: string[];
}

function toGoogle(e: Partial<EventInput>) {
  const out: Record<string, unknown> = {};
  if (e.title !== undefined) out.summary = e.title;
  if (e.description !== undefined) out.description = e.description;
  if (e.location !== undefined) out.location = e.location;
  if (e.start) out.start = { dateTime: e.start, timeZone: TIMEZONE };
  if (e.end) out.end = { dateTime: e.end, timeZone: TIMEZONE };
  if (e.attendees) out.attendees = e.attendees.map((email) => ({ email }));
  return out;
}

export async function calendarCreate(e: EventInput) {
  const sendUpdates = e.attendees?.length ? "all" : "none";
  return slim(await g<GEvent>(`${CAL}/events?sendUpdates=${sendUpdates}`, { method: "POST", body: JSON.stringify(toGoogle(e)) }));
}

export async function calendarUpdate(id: string, patch: Partial<EventInput>) {
  return slim(await g<GEvent>(`${CAL}/events/${encodeURIComponent(id)}?sendUpdates=all`, { method: "PATCH", body: JSON.stringify(toGoogle(patch)) }));
}

export async function calendarDelete(id: string) {
  await g(`${CAL}/events/${encodeURIComponent(id)}?sendUpdates=all`, { method: "DELETE" });
  return { deleted: id };
}

export async function calendarGet(id: string) {
  return slim(await g<GEvent>(`${CAL}/events/${encodeURIComponent(id)}`));
}

export { NotConnected };
