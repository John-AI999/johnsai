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
- `supabase/migrations/` SQL; all JohnsAI tables are `ai_*`

## Rules
- AI SDK v7: `streamText({ instructions, ... })` (not `system`), `toUIMessageStream({ stream: result.stream })`, `Output.object` for structured output. Check `node_modules/ai/docs` before using an API you're unsure of.
- Next 16: `proxy.ts` (not middleware). `cacheComponents` is off on purpose.
- Never call provider SDKs outside `src/lib/ai/` (scripts excepted). Model IDs only in `models.ts`/env.
- Server secrets only in server code (`import "server-only"`). The browser never queries Supabase directly; `ai_*` tables have RLS on and no policies.
- CRM tables (customers, orders, item_measurements, …) are READ-ONLY for JohnsAI. Never write to them.
- Never send customer names, phones, emails or addresses to a model. Use customer_no / order refs.
- Pass/fail in the order checker comes from `checker.ts` only. The model explains; it never overrides.
- Only `approved` knowledge is used in answers. Anything the AI learns is saved as `draft`.
- UI: no green (John's preference). Use the tokens in `globals.css`.
- Run `pnpm typecheck && pnpm test && pnpm build` before committing.
