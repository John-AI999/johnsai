# JohnsAI — P0

John's private AI assistant for John Tailor and Sesanova: chat with Claude, GPT and Grok (auto-routed), voice input, files and exact Excel answers, John's approved knowledge and profile, and an order checker preview that reads the CRM (read-only).

## Run it on the VM (Ubuntu 24.04)

```bash
# 1. Tools (once)
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs git
sudo npm i -g pnpm@10

# 2. Code
git clone https://github.com/John-AI999/johnsai && cd johnsai
pnpm install
cp .env.example .env.local   # then fill it in (see below)
```

### 3. Supabase (once)

In the Supabase dashboard of the CRM project:

1. **SQL Editor** → paste and run `supabase/migrations/0001_johnsai_p0.sql`, then `0003_message_order.sql`. It only adds `ai_*` tables, two search functions and a private `ai-files` storage bucket. It does not touch CRM tables.
2. **Authentication → URL Configuration**: set *Site URL* to the app address (e.g. `https://ai.sesanova.com`, or `http://localhost:3000` while testing) and add `<that address>/auth/callback` to *Redirect URLs*.
3. **Authentication → Users → Add user → Create new user**: add John (and yourself) with a password and tick *Auto Confirm User*. Sign in with email + password; the email-link option is a fallback (Supabase's built-in email service only sends a few emails per hour). Only emails in `ALLOWED_EMAILS` can get in.
4. Run `supabase/migrations/0002_orders_view.sql` too. It creates one read-only view over `orders`, `order_items`, `item_measurements`, `customers` and `garment_types` for the order checker. Set `ORDERS_SOURCE=sample` instead if you want to try the checker on demo orders first.

### 4. Fill `.env.local`

Supabase URL, anon key and service-role key (Project Settings → API); John's Anthropic, OpenAI and xAI keys; `ALLOWED_EMAILS`; `APP_URL`; a random `JOHNSAI_API_KEY` (`openssl rand -hex 32`). Keys live only in this file on the VM.

### 5. Start

```bash
pnpm build && pnpm start          # production, port 3000
# or while developing:
pnpm dev
```

From your laptop: `ssh -L 3000:localhost:3000 ubuntu@<vm-ip>` then open http://localhost:3000.
For John, put it behind HTTPS (Caddy is simplest: `ai.sesanova.com { reverse_proxy localhost:3000 }`) and keep it running with `pm2 start "pnpm start" --name johnsai`.

## Load John's knowledge

```bash
# Try the order checker with demo rules and demo orders (ORDERS_SOURCE=sample)
pnpm seed:demo

# Import AI history (unzip the exports first). Everything arrives as DRAFTS.
pnpm import:history \
  --chatgpt exports/chatgpt/conversations.json \
  --claude  exports/claude/conversations.json \
  --grok    exports/grok/<file>.json \
  --memory  exports/memory-chatgpt.md --memory exports/memory-claude.md --memory exports/memory-grok.md \
  --rules   exports/tailoring-rules.md
# add --dry-run to preview, --limit 50 to try a small batch first
```

Then John reviews on **Knowledge** (approve / edit / reject). Approved items appear on **Profile** and are used in chat. Approved items with an order rule drive the **Order checker**.

Keep the exports on the VM, outside the repo folder (`exports/` is git-ignored).

## n8n

```
POST https://<app>/api/v1/ask
Authorization: Bearer <JOHNSAI_API_KEY>
Content-Type: application/json

{ "question": "Summarise today's flagged orders" }
→ { "answer": "...", "model": "..." }
```

## Checks

```bash
pnpm typecheck && pnpm test && pnpm build
```

## What P0 does not do yet

Gmail, calendar, sending anything, Airtable writes, staff users, the Teach JohnsAI interview mode, image generation. The model never changes CRM data and never decides pass/fail on an order. The rule engine does.
