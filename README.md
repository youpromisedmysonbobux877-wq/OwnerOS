# OwnerOS

An AI-powered business operating system for owners, as a website. Owners and managers get one place for finances, clients, tasks, team, time tracking, goals, documents and growth. Employees get a separate portal with only their own work.

## Run it

```bash
npm install
npm run dev        # http://localhost:3000
```

With no environment variables it runs in **demo mode**: a fictional agency ("Halcyon Studio") with sample data stored only in your browser, clearly labeled as demo data. Use the banner to switch between the owner view and the employee portal.

## Go live

1. Create a Supabase project. Run `supabase/migrations/0001_schema.sql`, `0002_security.sql`, `0003_ai_providers_and_connectors.sql`, then the remaining files in number order (SQL editor or `supabase db push`).
2. Copy `.env.example` to `.env.local` and fill in the Supabase values, `SUPABASE_SERVICE_ROLE_KEY`, `TOKEN_ENCRYPTION_KEY` and `APP_URL`.
3. In Supabase Auth, add `{APP_URL}/update-password` as a redirect URL (password resets and invites).
4. Deploy (Vercel works out of the box). Set the same variables there.
5. Optional: add `AI_GATEWAY_API_KEY` for OwnerOS AI, and the credentials for each integration you want. Until then, the AI uses built-in rules over your own data and says so.
6. Optional: set `CRON_SECRET` so the daily jobs (`vercel.json`: background sync, invoice reminders and the weekly summary email) can run.
7. Optional: for outgoing email, verify a domain in [Resend](https://resend.com) and set `RESEND_API_KEY` and `EMAIL_FROM`.

## What's inside

| Area | Pages |
|---|---|
| Command | Overview dashboard, daily briefing, My Business, Financials (overview, analytics, forecast, invoices, expenses, reports, data sources), OwnerOS AI |
| Relationships | Clients & pipeline, Quick Dial, Online booking, Inbox highlights |
| Operations | Tasks & projects, Team operations (directory, delegation, time, timesheets, workforce analytics, audit log, policies), Team pulse, Automations |
| Growth | Goals, Business Vault, Growth intelligence, Reports |
| Employee portal | Home, my tasks, projects, schedule, time clock, timesheets, activity, profile |

## Security model

- **Row-level security on every table** (forced). Employees can read only their own record, tasks, time, timesheets and documents shared with employees. Financial tables are owner-only.
- **Server-side secrets only.** OAuth tokens are encrypted with AES-256-GCM before storage, in a table no browser client can read. OAuth uses signed, expiring state plus an httpOnly nonce cookie.
- **Money stays yours.** Accounting and bank integrations request read scopes. Online invoice payments go from the client to the business's own Stripe account through Stripe Checkout; OwnerOS never sees card details and its key can't pay out or refund. Payments are recorded only after Stripe confirms them, once each.
- **No surprise email.** The AI only drafts. OwnerOS sends email when you press send, or on a schedule the owner switched on (late-invoice reminders and the weekly summary to yourself are off by default).
- **AI guardrails.** Answers come only from your data via tools that respect your role. It proposes tasks; you confirm each one. Tool data is treated as data, not instructions.
- **Audit log** for time edits, timesheet decisions, permission changes and connections.
- **Time is not automatically payable.** Hours become payable only after a timesheet is approved.
- Server routes check the bearer token, business membership and role, and are rate limited. Competitor research only fetches public addresses (private and metadata IPs are blocked).

## Client portal

Each client can get a private page at `/client` to view and pay invoices, approve or decline quotes, share files and message the business. The owner manages it in **Clients → Client portal**, or in the Client portal tab of a client.

- **Setup:** run `supabase/migrations/0007_client_portal.sql` (after `0004`), and add `{APP_URL}/client/accept` as a redirect URL in Supabase Auth. Keep "Confirm email" switched on. Set up custom SMTP in Supabase so confirmation emails reach clients. There are no new environment variables: invitations and notices use `RESEND_API_KEY` and `EMAIL_FROM`. Without them, the owner copies the invitation link instead.
- **Access:** clients are not business members and can't read any table. They only call the `client_portal_*` database functions, which check their access every time and return listed fields for that one client. Accepting an invitation needs both the link and a confirmed login with the invited address. Links work once and for 14 days.
- **Clients see:** sent, partly paid and paid invoices, sent and answered quotes, shared files and messages. They don't see drafts, void invoices, invoice notes, or any CRM notes, tags or deals.
- **Who does what:** only the owner can invite people and manage quotes, because both reveal prices. Managers can message and share files.
- **Quotes:** only the client can approve one. Editing a sent quote starts a new version, and an approved quote is locked.

## Automations

Owners turn these on under **Automations**: when a deal reaches a stage, a client changes status, a project is completed, an invoice is paid, or someone joins the team, OwnerOS can create a project, add tasks, draft an invoice, update the client's status, or post a notification.

Live workspaces run them inside Postgres (`0009_automations.sql`), so they need no environment variables or background jobs and also react to changes made by webhooks and syncs. The demo runs the same rules in the browser (`src/lib/automations.ts`); change both together. All steps of an automation succeed or none are kept, each runs once per record, multi-row imports are ignored, and automations never start each other, send email or move money.

## Integrations

Everything lives on the **Integrations** page (owners and managers). Each card says whether it is available, connect-only or planned; nothing is shown as connected unless the provider confirmed it.

### AI providers (ChatGPT, Claude, Grok)

Each owner or manager connects their own API key in Integrations or Settings → AI providers. None of these providers offers a sign-in that grants API access to third-party apps, and consumer subscriptions (ChatGPT Plus, Claude Pro, SuperGrok) don't include the API, so the key is billed by the provider to the person's own API account. The key is checked against the provider, encrypted with `TOKEN_ENCRYPTION_KEY`, stored in a table no browser can read, and only ever used from the server. People choose a default AI, an AI per task, a model, a monthly spending limit and which business areas may be shared. The OwnerOS AI page has a provider selector and a side-by-side compare mode. Employees never get AI access through a connected provider.

### Business connectors

| Integration | Status | Access | Credentials |
|---|---|---|---|
| Gmail | syncs | read mail (incremental), create drafts | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` |
| Google Calendar | syncs | events; creates events after confirmation, and for online bookings when chosen as the booking calendar | same |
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

## Online invoice payments

Financials → Online payments. The owner pastes a Stripe key limited to two permissions (Checkout Sessions: Write, Webhook Endpoints: Write). OwnerOS checks it by opening and closing a trial checkout, encrypts it, and registers its own webhook at `{APP_URL}/api/payments/webhook/{id}`. No Stripe environment variables are needed, and each business is paid into its own account. (The Stripe entry on the Integrations page is a separate, read-only connection.)

- Every sent invoice gets a stable public page, `/pay/{token}`. The Pay button opens Stripe Checkout for the balance at that moment.
- Payments are confirmed by webhook, when the client returns, and by a daily check (`/api/payments/cron`). `record_checkout_payment()` records each one once.
- Reminders go out daily on the schedule the owner sets, once per step, at most three days late. Emails about an invoice are listed in its panel.
- Not covered: refunds are not deducted automatically (the owner gets a notification), and invoices synced from accounting software have no pay link or reminders.
- `APP_URL` must be the public HTTPS address, and `/pay` and `/api/payments/webhook` must be reachable without a Vercel login.

## Weekly summary email

Owners turn it on in Settings → Notifications, pick a day, preview it, or send themselves one. It covers the seven full days before that day: what changed compared with the week before, who owes money, and what to do next. It is off by default.

- Every figure is computed from the business's records. AI only writes the opening lines and the reason beside each step. If it is unavailable, or its text contains a figure that isn't in the facts, plain built-in wording is used.
- AI provider, spending limit and data sharing follow the person's settings in Integrations → AI providers ("Weekly summary email").
- `/api/weekly-summary/cron` runs daily at 12:00 UTC and sends the summaries due that day in each owner's time zone. Each week is sent at most once. Failures are retried on the next two days.
- It needs migration `0006_weekly_summary.sql`, `CRON_SECRET`, `SUPABASE_SERVICE_ROLE_KEY`, `APP_URL` and the email-sending variables.

## Online booking

Owners set up a public page under **Online Booking** (services, opening hours, days off, notice, gaps). Clients open `{APP_URL}/book/{address}`, pick a free time and leave their details. In demo mode, try it at `/book/demo`.

- Each booking is saved with an event on the OwnerOS calendar, a client record (matched by exact email, otherwise a new lead) and a notification, in one database transaction. A lock per business means two people can't get the same time.
- If the owner picks a connected Google or Microsoft calendar, its live events block times and each booking is added to it. If that calendar needs reconnecting, times come from its last sync, the owner sees a warning, and affected bookings show "Try again".
- **Confirmations:** the one email sent without a person approving it is the booking confirmation, and the owner can switch it off. It goes out as a calendar invitation from the connected calendar, or through the shared email helper (`RESEND_API_KEY`, `EMAIL_FROM`) when there is no invitation. With neither, the client is told that no email was sent.
- Clients cancel with their private link (`/book/manage/{token}`); the event is removed from both calendars.
- Changes made to a booking directly in Google or Microsoft don't update the booking in OwnerOS.
- Nothing new to configure: it uses `APP_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `TOKEN_ENCRYPTION_KEY` and the Google/Microsoft credentials above. Migration: `0008_online_booking.sql`.

## Tests

```bash
npm test                      # unit tests (crypto, connectors, sync, provider errors)
# database permissions (needs Postgres): apply supabase/tests/supabase_stub.sql + migrations, then
psql -v ON_ERROR_STOP=1 -f supabase/tests/integrations_rls.sql
psql -v ON_ERROR_STOP=1 -f supabase/tests/payments.sql      # on its own fresh database
# online payments against a real database API: see supabase/tests/payments_api_setup.sql
psql -v ON_ERROR_STOP=1 -f supabase/tests/client_portal_rls.sql   # on a fresh database
psql -v ON_ERROR_STOP=1 -f supabase/tests/bank_accounting_rls.sql   # on its own fresh database
psql -v ON_ERROR_STOP=1 -f supabase/tests/weekly_summary_rls.sql   # on a fresh database
psql -v ON_ERROR_STOP=1 -f supabase/tests/booking_and_grants.sql   # on a fresh database
psql -v ON_ERROR_STOP=1 -f supabase/tests/automations.sql          # in its own fresh database
```

## Stack

Next.js 16 (App Router) · React 19 · TypeScript · Tailwind CSS 4 · Radix UI · Supabase (Auth, Postgres + RLS, Storage) · Recharts · AI SDK 7 via Vercel AI Gateway.
