# OwnerOS

An AI-powered business operating system for owners, as a website. Owners and managers get one place for finances, clients, tasks, team, time tracking, goals, documents and growth. Employees get a separate portal with only their own work.

## Run it

```bash
npm install
npm run dev        # http://localhost:3000
```

With no environment variables it runs in **demo mode**: a fictional agency ("Halcyon Studio") with sample data stored only in your browser, clearly labeled as demo data. Use the banner to switch between the owner view and the employee portal.

## Go live

1. Create a Supabase project. Run `supabase/migrations/0001_schema.sql` then `0002_security.sql` (SQL editor or `supabase db push`).
2. Copy `.env.example` to `.env.local` and fill in the Supabase values, `SUPABASE_SERVICE_ROLE_KEY`, `TOKEN_ENCRYPTION_KEY` and `APP_URL`.
3. In Supabase Auth, add `{APP_URL}/update-password` as a redirect URL (password resets and invites).
4. Deploy (Vercel works out of the box). Set the same variables there.
5. Optional: add `AI_GATEWAY_API_KEY` for OwnerOS AI, and the credentials for each integration you want. Until then, the AI uses built-in rules over your own data and says so.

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

| Integration | Access | Credentials |
|---|---|---|
| QuickBooks Online | read-only accounting | `QUICKBOOKS_CLIENT_ID`, `QUICKBOOKS_CLIENT_SECRET`, `QUICKBOOKS_ENVIRONMENT` |
| Xero | read-only accounting | `XERO_CLIENT_ID`, `XERO_CLIENT_SECRET` |
| Stripe | read-only (Connect) | `STRIPE_CONNECT_CLIENT_ID`, `STRIPE_SECRET_KEY` |
| Plaid | balances and transactions, no transfers | `PLAID_CLIENT_ID`, `PLAID_SECRET`, `PLAID_ENV` (Plaid Link widget still to be added) |
| Gmail / Google Calendar | read mail, create drafts; calendar events | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` |
| Outlook / Microsoft Calendar | read mail, create drafts; calendar events | `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, `MICROSOFT_TENANT_ID` |
| HubSpot | read-only CRM | `HUBSPOT_CLIENT_ID`, `HUBSPOT_CLIENT_SECRET` |

Register `{APP_URL}/api/integrations/{id}/callback` as the redirect URL with each provider. Connecting stores tokens and marks the integration connected; background data sync jobs per provider are the next step.

## Stack

Next.js 16 (App Router) · React 19 · TypeScript · Tailwind CSS 4 · Radix UI · Supabase (Auth, Postgres + RLS, Storage) · Recharts · AI SDK 7 via Vercel AI Gateway.
