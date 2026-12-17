@AGENTS.md

# JohnsAI — notes for Claude Code

Private AI assistant for John Sachdeva (John Tailor, Sesanova). Single user. Next.js 16 (App Router) + Vercel AI SDK v7 + Supabase.

## Layout
- `src/app/(app)/` signed-in pages: chat (`/`, `/c/[id]`), `/knowledge`, `/profile`, `/orders`, `/files`
- `src/app/api/` route handlers; all wrapped in `guarded()` from `src/lib/api.ts`
- `src/lib/ai/` models (IDs only in `models.ts`), router, fallback, tools, prompt
- `src/lib/orders/checker.ts` pure rule engine (unit-tested); `source.ts` reads orders; `run.ts` runs checks
- `src/lib/files/` extraction, ingest, exact spreadsheet maths (`sheet-query.ts`)
- `scripts/import-history.ts` AI-history → draft knowledge; `scripts/lib/parse-history.ts` parsers
- `src/lib/memory/` learning from chats (`learn.ts`), recall before answers (`recall.ts`), daily review (`daily.ts`), pure helpers (`text.ts`); `scripts/memory-acceptance.ts`
- `src/lib/chat/` reliable replies: `runs.ts` (ai_chat_runs, idempotency), `live.ts` (in-memory replay; one process), `recover.ts`; routes `api/chat/[id]/stream|stop|status`
- `src/lib/memory/interview.ts` + `topics.ts`, page `/teach`: questions JohnsAI asks John; answers → `learnFromAnswer`
- `src/lib/voice/` + `src/components/voice/` Talk mode, speech, voice settings
- `src/lib/integrations/` Google (Gmail, Calendar), Airtable, n8n; `src/lib/actions.ts` approval flow; `src/components/ActionCard.tsx`
- `supabase/migrations/` SQL; all JohnsAI tables are `ai_*`

## Rules
- AI SDK v7: `streamText({ instructions, ... })` (not `system`), `toUIMessageStream({ stream: result.stream })`, `Output.object` for structured output. Check `node_modules/ai/docs` before using an API you're unsure of.
- Next 16: `proxy.ts` (not middleware). `cacheComponents` is off on purpose.
- Never call provider SDKs outside `src/lib/ai/` (scripts excepted). Model IDs only in `models.ts`/env.
- Server secrets only in server code (`import "server-only"`). The browser never queries Supabase directly; `ai_*` tables have RLS on and no policies.
- CRM tables (customers, orders, item_measurements, …) are READ-ONLY for JohnsAI. Never write to them.
- CRM reads go through `src/lib/crm.ts`. Customer names may be shown to the model (John asked for lookups by name); email, phone and address only via `get_customer_contact`. `query_crm` runs as the `ai_reader` role, which cannot read contact columns or `ai_*` tables.
- Anything that sends or changes something outside JohnsAI (email, calendar, Airtable, n8n) must go through `proposeAction()` in `src/lib/actions.ts` and run only from the approve route. Direct writes allowed without approval: Gmail drafts and Gmail labels/read/archive (reversible). Never trash or mark spam.
- Pass/fail in the order checker comes from `checker.ts` only. The model explains; it never overrides.
- Only `approved` knowledge is used in answers. What the learner extracts from chats is approved immediately by default (John's choice; Settings → Memory, `ai_settings.memory.autoApprove`), with the replaced version retired and Undo restoring it. History imports stay `draft`. Memory recall goes into the instructions for every provider (shared memory); never per-provider memory.
- Partial updates (PATCH) only write the keys the client sent: zod `.partial()` still fills `.default()` values.
- Chat replies must not be tied to the HTTP connection: no `req.signal` as abortSignal; only `/api/chat/[id]/stop` aborts. Run JohnsAI as a single process.
- Auto routing (`router.ts`): Claude by default; Grok only for live public info not about John's data. Don't route on bare time words.
- Customer by name: `find_customer` checks the CRM, then every Airtable customer table, before Gmail/files. Airtable contact fields are hidden like CRM contact columns.
- UI: no green (John's preference). Use the tokens in `globals.css`.
- Run `pnpm typecheck && pnpm test && pnpm build` before committing.
