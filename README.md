# OwnerOS

An AI-powered business operating system for owners, as a website. Owners and managers get one place for finances, clients, tasks, team, time tracking, goals, documents and growth. Employees get a separate portal with only their own work.

## Run it

```bash
npm install
npm run dev        # http://localhost:3000
```

With no environment variables it runs in **demo mode**: a fictional agency ("Halcyon Studio") with sample data stored only in your browser, clearly labeled as demo data. Use the banner to switch between the owner view and the employee portal.

## Go live

1. Create a Supabase project. Run `supabase/migrations/0001_schema.sql`, `0002_security.sql`, `0003_ai_providers_and_connectors.sql`, then the rest of the numbered files in order, including `0005_bank_accounting_sync.sql` (SQL editor or `supabase db push`).
2. Copy `.env.example` to `.env.local` and fill in the Supabase values, `SUPABASE_SERVICE_ROLE_KEY`, `TOKEN_ENCRYPTION_KEY` and `APP_URL`.
3. In Supabase Auth, add `{APP_URL}/update-password` as a redirect URL (password resets and invites).
4. Deploy (Vercel works out of the box). Set the same variables there.
5. Optional: add `AI_GATEWAY_API_KEY` for OwnerOS AI, and the credentials for each integration you want. Until then, the AI uses built-in rules over your own data and says so.
6. Optional: set `CRON_SECRET` so the daily background sync (`vercel.json`) can run.

## What's inside

| Area | Pages |
|---|---|
| Command | Overview dashboard, daily briefing, My Business, Financials (overview, analytics, forecast, invoices, expenses, reports, data sources), OwnerOS AI |
| Relationships | Clients & pipeline, Quick Dial, Inbox highlights |
| Operations | Tasks & projects, Team operations (directory, delegation, time, timesheets, workforce analytics, audit log, policies), Team pulse |
| Growth | Goals, Business Vault, Growth intelligence, Reports |
| Employee portal | Home, my tasks, projects, schedule, time clock, timesheets, activity, profile |

## Security model

- **Row-level security on every table** (forced). Employees can read only their own record, tasks, time, timesheets and documents shared with employees. Financial tables are owner-only.
- **Server-side secrets only.** OAuth tokens are encrypted with AES-256-GCM before storage, in a table no browser client can read. OAuth uses signed, expiring state plus an httpOnly nonce cookie.
- **Read-only financial access.** Integrations request read scopes. OwnerOS never initiates payments or transfers.
- **No automatic email.** The AI drafts; "Save as draft" puts a draft in your mailbox; you send it.
- **AI guardrails.** Answers come only from your data via tools that respect your role. It proposes tasks; you confirm each one. Tool data is treated as data, not instructions.
- **Audit log** for time edits, timesheet decisions, permission changes and connections.
- **Time is not automatically payable.** Hours become payable only after a timesheet is approved.
- Server routes check the bearer token, business membership and role, and are rate limited. Competitor research only fetches public addresses (private and metadata IPs are blocked).

## Integrations

Everything lives on the **Integrations** page (owners and managers). Each card says whether it is available, connect-only or planned; nothing is shown as connected unless the provider confirmed it.

### AI providers (ChatGPT, Claude, Grok)

Each owner or manager connects their own API key in Integrations or Settings → AI providers. None of these providers offers a sign-in that grants API access to third-party apps, and consumer subscriptions (ChatGPT Plus, Claude Pro, SuperGrok) don't include the API, so the key is billed by the provider to the person's own API account. The key is checked against the provider, encrypted with `TOKEN_ENCRYPTION_KEY`, stored in a table no browser can read, and only ever used from the server. People choose a default AI, an AI per task, a model, a monthly spending limit and which business areas may be shared. The OwnerOS AI page has a provider selector and a side-by-side compare mode. Employees never get AI access through a connected provider.

### Business connectors

| Integration | Status | Access | Credentials |
|---|---|---|---|
| Gmail | syncs | read mail (incremental), create drafts | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` |
| Google Calendar | syncs | events; creates events only after confirmation | same |
| Google Drive | syncs | read-only files (`drive.readonly` is a restricted scope: Google verification needed for public use) | same |
| Google Docs | syncs | read docs; creates a doc only after confirmation | same |
| Google Sheets | syncs | read sheets; appends rows only after confirmation | same |
| Outlook / Microsoft Calendar | syncs | mail (delta), events | `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, `MICROSOFT_TENANT_ID` |
| OneDrive | syncs | read-only files | same |
| Excel | syncs | read workbooks; appends rows only after confirmation | same |
| Microsoft Teams | syncs | read chats (`Chat.Read` needs admin consent in most tenants) | same |
| QuickBooks Online | syncs | invoices, sales receipts, payments, purchases, bills, balances, Profit and Loss (reads only) | `QUICKBOOKS_CLIENT_ID`, `QUICKBOOKS_CLIENT_SECRET`, `QUICKBOOKS_ENVIRONMENT` |
| Xero | syncs | invoices, bills, payments, spend transactions, Bank Summary, Profit and Loss (read-only scopes) | `XERO_CLIENT_ID`, `XERO_CLIENT_SECRET` |
| Bank accounts (Plaid) | syncs | read-only balances and transactions | `PLAID_CLIENT_ID`, `PLAID_SECRET`, `PLAID_ENV`, optional `PLAID_COUNTRY_CODES` |
| Stripe, HubSpot | connect only | tokens stored; data sync not built yet | see `.env.example` |
| Slack, Dropbox, Zoom | planned | listed, not connectable | — |

Register `{APP_URL}/api/integrations/{id}/callback` as a redirect URL with Google and Microsoft for every id you enable (e.g. `gmail`, `google_drive`, `google_docs`, `google_sheets`, `google_calendar`, `outlook`, `microsoft_calendar`, `onedrive`, `excel`, `teams`), and with the other providers as before.

### Bank and accounting data

- **One source of truth.** A business connects one accounting company at a time. While it's connected, bank data updates cash and the Bank tab but not expenses, because the books already contain the same purchases. Without accounting software, settled bank spending counts as expenses (transfers, card and loan payments, and anything already entered by hand are left out), and the owner can switch any transaction on or off.
- **Totals match the books.** Documents don't show payroll, journal entries, credits or sales tax, so the difference from the service's own Profit and Loss is stored as one "Other activity" record per month.
- **Not covered:** bank deposits don't create revenue, refunds don't reduce "cash collected", and accounts in another currency than the business are listed but not added to totals. A company whose books use another currency is refused with an explanation.
- Synced invoices and expenses are read-only in OwnerOS while connected. History covers 24 months, plus older unpaid invoices.
- Callback URLs: `{APP_URL}/api/integrations/quickbooks/callback`, `{APP_URL}/api/integrations/xero/callback`. Plaid's webhook (`{APP_URL}/api/integrations/webhooks/plaid`) is registered automatically.
- Xero apps need the granular scopes listed on the Xero card (required for apps created since March 2026).

Sync runs on connect, on demand ("Sync now"), when the Integrations page or the AI needs fresh data, daily via cron, and on provider webhooks (Microsoft Graph subscriptions and Google Calendar/Drive channels, HTTPS only; set `INTEGRATION_WEBHOOKS=off` to disable). Syncs are incremental (Gmail history, Calendar sync tokens, Drive changes, Graph delta), deduplicated, retried on rate limits, recorded in a history, and one failing account never affects the others. Expired or revoked access shows "Reconnect".

Several accounts per service are supported. Synced content is visible to the owner and to the person who connected the account; managers see it only if it's shared. Per account, AI access can be switched off.

## Tests

```bash
npm test                      # unit tests (crypto, connectors, sync, provider errors)
# database permissions (needs Postgres): apply supabase/tests/supabase_stub.sql + migrations, then
psql -v ON_ERROR_STOP=1 -f supabase/tests/integrations_rls.sql
psql -v ON_ERROR_STOP=1 -f supabase/tests/bank_accounting_rls.sql   # on its own fresh database
```

## Stack

Next.js 16 (App Router) · React 19 · TypeScript · Tailwind CSS 4 · Radix UI · Supabase (Auth, Postgres + RLS, Storage) · Recharts · AI SDK 7 via Vercel AI Gateway.
