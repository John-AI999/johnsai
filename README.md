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

## Phase 1b: CRM questions, Gmail, Calendar, Airtable, n8n

Run `supabase/migrations/0004_actions_integrations_crm.sql` in the Supabase SQL Editor. It adds the approval, connection and workflow tables, plus a read-only role (`ai_reader`) for John's questions about orders. That role can't change data or read customer email, phone or address.

Everything that sends or changes something shows an approval card in the chat and runs only when John presses **Send** / **Approve**.

### Gmail and Google Calendar

Google only accepts an HTTPS address with a domain name for sign-in, so use `https://<elastic-ip>.sslip.io` (or a real domain) as `APP_URL`, not the bare IP.

1. [Google Cloud console](https://console.cloud.google.com) → new project "JohnsAI".
2. **APIs & Services → Library**: enable **Gmail API** and **Google Calendar API**.
3. **OAuth consent screen**: External; app name JohnsAI; add John's email as a test user; then **Publish app** (In production) so the sign-in doesn't expire every 7 days. John will see a "Google hasn't verified this app" screen once: *Advanced → Go to JohnsAI*.
4. **Credentials → Create credentials → OAuth client ID → Web application**. Authorized redirect URI: `https://<your address>/api/oauth/google/callback` (Settings shows the exact value).
5. Put the client id and secret in `.env.local` with `ENCRYPTION_KEY` (`openssl rand -hex 32`, never change it later) and `APP_TIMEZONE` (John's time zone, e.g. `Asia/Kolkata`).
6. `pnpm build && pm2 restart johnsai`, then **Settings → Connect Google** while signed in as John.

### Airtable

[airtable.com/create/tokens](https://airtable.com/create/tokens) → token with scopes `data.records:read`, `data.records:write`, `schema.bases:read`, and access to John's bases → `AIRTABLE_TOKEN` in `.env.local`. Optional `AIRTABLE_BASES` limits which bases JohnsAI can see.

### n8n

```bash
sudo apt -y install docker.io docker-compose-v2
sudo usermod -aG docker ubuntu && newgrp docker
N8N_HOST=n8n.<elastic-ip>.sslip.io docker compose -f deploy/n8n-compose.yml up -d
```

Add to `/etc/caddy/Caddyfile`, then `sudo systemctl reload caddy`:

```
n8n.<elastic-ip>.sslip.io {
  reverse_proxy localhost:5678
}
```

Open `https://n8n.<elastic-ip>.sslip.io` and create the n8n owner account.

- **JohnsAI → n8n:** start a workflow with a *Webhook* node (POST), activate it, and add its production URL on **Settings → n8n workflows**. JohnsAI sends `{ "input": {...}, "source": "johnsai" }`. Set `N8N_WEBHOOK_SECRET` to have it sent as the `x-johnsai-secret` header, and check it in the workflow.
- **n8n → JohnsAI:** an *HTTP Request* node to `POST <APP_URL>/api/v1/ask` with `Authorization: Bearer <JOHNSAI_API_KEY>` and `{ "question": "..." }`.

## Notifications

Run `supabase/migrations/0005_notifications_email.sql`. The **Notifications** page lists everything automations send in, with an unread count in the menu. n8n (or anything with the API key) adds one with:

```
POST <APP_URL>/api/v1/notify
Authorization: Bearer <JOHNSAI_API_KEY>
{ "title": "...", "summary": "...", "kind": "email|digest|info|alert", "category": "Orders",
  "priority": "low|normal|urgent", "data": { "thread_id": "...", "from": "...", "subject": "..." } }
```

### Phone and browser alerts

1. On the VM: `npx web-push generate-vapid-keys`, and put the two keys in `.env.local` as `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`. Generate them once; changing them later disconnects every device.
2. `pnpm build && pm2 restart johnsai`.
3. On each device, open **Notifications → Turn on phone alerts**. A test alert arrives. On iPhone, first add JohnsAI to the Home Screen (Share → Add to Home Screen) and open it from there.

Urgent notifications are pushed. Set `PUSH_ALL_NOTIFICATIONS=true` to push everything. Tapping an alert opens the Notifications page.

### Email: sorting, alerts and digests

JohnsAI reads new inbox mail with its own Gmail connection (Settings → Connect Google), sorts it into a category (`EMAIL_CATEGORIES`), labels it `JohnsAI/<Category>` in Gmail, and adds a notification when an email is urgent or needs John's reply. It never sends anything on its own. Replies go through the approval card in chat.

Import the ready-made workflows into n8n (**Workflows → ⋯ → Import from File**) from `deploy/n8n/`:

| File | What it does |
|---|---|
| `johnsai-sort-new-email.json` | Every 5 minutes: `POST /api/v1/email/check-new` sorts every inbox email JohnsAI hasn't seen yet. No Gmail login needed in n8n. |
| `johnsai-email-digest.json` | 9:00 and 17:00: `POST /api/v1/email/digest` puts a digest of the last 12 hours in John's inbox. |
| `johnsai-sort-new-email-gmail-trigger.json` | Optional alternative: n8n's own Gmail Trigger sends each new email to `POST /api/v1/email/triage`. Needs a Gmail credential in n8n. |

In each workflow, open the HTTP node, replace `YOUR-APP-ADDRESS` with JohnsAI's address and `PASTE_JOHNSAI_API_KEY` with `JOHNSAI_API_KEY`, then save, test once and activate.

John sees results under **Notifications**. **Reply / instruct** opens the email in a chat ("tell them it ships Friday"), JohnsAI reads the thread and prepares the reply as an approval card. In any chat he can also ask "what came in today?" or "label these as Factory".

## Voice

1. Run `supabase/migrations/0006_settings.sql` in the Supabase SQL Editor (Settings lists it if missing).
2. Nothing else to configure: voice uses the existing `OPENAI_API_KEY` (transcription `MODEL_TRANSCRIBE`, speech `MODEL_TTS`, default `gpt-4o-mini-tts`).
3. In the chat, tap the **wave button** next to the microphone. JohnsAI listens, stops when John pauses, answers out loud while the reply is still being written, then listens again. Tap the circle to interrupt; **✕ End voice chat** (or Esc) goes back to typing.
4. **Settings → Voice**: language John speaks (English by default, so it never guesses another language), voice, speed, how long a pause ends John's turn, and whether every reply is read aloud.
5. Talk mode is tuned for speed: quicker transcription (`MODEL_TRANSCRIBE_FAST`), the fast model of the chosen provider (Claude Haiku in Auto), short spoken answers, and speech that starts at the first phrase. Saved on the server, so iPhone and laptop match. Every reply also has a **Listen** button.

The site must be on HTTPS (it is, via Caddy) or browsers block the microphone. On iPhone, allow the microphone when Safari asks; the screen stays on while talking.

## Teach JohnsAI (questions for John)

1. Run `supabase/migrations/0009_interview.sql`.
2. Nothing else: the daily memory review (n8n, 7:30) writes new questions each morning (`TEACH_QUESTIONS_PER_DAY`, default 5) and sends John a notification (and a phone push if turned on).

John opens **Teach JohnsAI** in the menu, answers by typing or with the mic, or taps "Ask me tomorrow" / "Not relevant". Each answer goes through the same learner as chats and is used from the next message on. Questions cover twelve topics (business, customers, fit, garment defaults, fabrics, pricing, factory, team, communication, decisions, working day, goals), least-covered first, and never repeat what JohnsAI already knows; "Ask me more" gets questions now, optionally on one topic.

## Model routing (Auto)

Claude answers by default (best with the CRM, Airtable, Gmail, calendar, files and memory). Grok is used only for live public information (news, weather, markets, X) when the message is not about John's own data. GPT is the first fallback. A model picked by hand always wins.

## Reliable chat on the phone

1. Run `supabase/migrations/0008_chat_runs.sql` in the Supabase SQL Editor.
2. Keep JohnsAI as **one** pm2 process (the default `pm2 start`, not cluster mode): replies being written are held in that process so a phone can reconnect to them.

What it does:
- Every reply is a server-side "run" with its own request id (shown as **Ref** if something fails). It keeps going if John locks the phone, switches apps or loses signal, and is saved when it finishes.
- John's message is saved before the AI starts, and the reply is saved after every step, so nothing is lost.
- When the phone comes back (network returns, app reopened, page reloaded), the chat reconnects and replays the reply, or loads the finished one. "Stop" ends the reply on the server and keeps what was written.
- Sending the same message twice never starts two replies, creates duplicate approval cards, or learns the same thing twice.
- Problems are logged: `ai_chat_runs` (status, stage, model, error, fallback errors) and `ai_client_errors` (what the browser saw, online/offline, app visible or not).

Check recent problems in Supabase:

```sql
select created_at, status, stage, model, error from ai_chat_runs where status <> 'done' order by created_at desc limit 20;
select created_at, message, stage, online, visibility from ai_client_errors order by created_at desc limit 20;
```

## Memory (learns from every conversation)

1. Run `supabase/migrations/0007_memory.sql` in the Supabase SQL Editor.
2. In n8n, import `deploy/n8n/johnsai-memory-daily.json`, set the address and key, and activate it (runs 7:30 each morning).

How it works:
- **Capture**: every message is saved with its time and conversation id, whichever model answered.
- **Learn**: after each reply, JohnsAI reads what is new and pulls out what John taught (rules, preferences, decisions, instructions, corrections, feedback, reasoning). It compares each item with existing memory: repeats are skipped, changes are marked "Replaces …", conflicts are flagged.
- **Saved straight away**: what it learns is used from the next message on and shown under the reply ("Learned from this chat") with **Undo**. A change replaces the old version, which moves to Knowledge → Outdated (full version history; Undo restores it). To review before use instead, untick Settings → Memory → "Use what it learns straight away".
- **Recall**: before every answer, the most relevant approved items are looked up and given to Claude, GPT or Grok with their source, so all three share one memory. Replies show "From memory" chips; JohnsAI says where a rule came from, and says so when it has nothing.
- **Correct**: the Correct button under any reply saves John's correction as a draft that replaces the wrong item once approved.
- **Daily review** (n8n): learns from any chat it missed, finds contradictions and gaps (as questions in Knowledge → Questions & tests), runs recall tests on new scenarios, and sends a "Memory review" notification.

Acceptance test (John's five-rules test, against the live app):

```bash
pnpm memory:test            # sample rules; or: pnpm memory:test -- --rules johns-rules.json --keep
```

It teaches the rules, approves them, checks a fresh chat applies them to new cases and names the source, checks it admits what it doesn't know, then corrects a rule and checks the new version wins. Report in `exports/`. Test items are deleted afterwards unless `--keep`.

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

Staff users, the Teach JohnsAI interview mode, morning briefing and reminders, image generation. The model never changes CRM data and never decides pass/fail on an order. The rule engine does.
