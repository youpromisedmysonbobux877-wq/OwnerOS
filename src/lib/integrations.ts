/** Catalog of supported integrations: what each connects, how, and which credentials the server needs.
 *  Secrets are only ever read on the server (route handlers); the browser never sees them. */
export interface IntegrationDef {
  id: string;
  name: string;
  category: "Accounting" | "Payments" | "Banking" | "Email" | "Calendar" | "CRM" | "AI";
  description: string;
  access: string;
  auth: "oauth2" | "link" | "api_key";
  scopes: string[];
  env: { name: string; note: string }[];
  docs: string;
  readOnly: boolean;
}

export const INTEGRATIONS: IntegrationDef[] = [
  {
    id: "quickbooks", name: "QuickBooks Online", category: "Accounting",
    description: "Import invoices, payments, expenses, and account balances.", access: "Read-only accounting data",
    auth: "oauth2", scopes: ["com.intuit.quickbooks.accounting"], readOnly: true,
    env: [{ name: "QUICKBOOKS_CLIENT_ID", note: "From the Intuit Developer app" }, { name: "QUICKBOOKS_CLIENT_SECRET", note: "Server only" }, { name: "QUICKBOOKS_ENVIRONMENT", note: "sandbox or production" }],
    docs: "https://developer.intuit.com/app/developer/qbo/docs/develop/authentication-and-authorization/oauth-2.0",
  },
  {
    id: "xero", name: "Xero", category: "Accounting",
    description: "Import invoices, bills, bank transactions, and reports.", access: "Read-only accounting data",
    auth: "oauth2", scopes: ["offline_access", "accounting.transactions.read", "accounting.reports.read", "accounting.contacts.read"], readOnly: true,
    env: [{ name: "XERO_CLIENT_ID", note: "From the Xero developer portal" }, { name: "XERO_CLIENT_SECRET", note: "Server only" }],
    docs: "https://developer.xero.com/documentation/guides/oauth2/auth-flow",
  },
  {
    id: "stripe", name: "Stripe", category: "Payments",
    description: "Sync charges, payouts, subscriptions, and MRR.", access: "Read-only (restricted key or Connect OAuth)",
    auth: "oauth2", scopes: ["read_only"], readOnly: true,
    env: [{ name: "STRIPE_CONNECT_CLIENT_ID", note: "Stripe Connect platform client ID" }, { name: "STRIPE_SECRET_KEY", note: "Platform secret key, server only" }],
    docs: "https://docs.stripe.com/connect/oauth-reference",
  },
  {
    id: "plaid", name: "Plaid", category: "Banking",
    description: "Read balances and transactions from supported bank accounts.", access: "Read-only balances and transactions — no transfers",
    auth: "link", scopes: ["transactions", "balance"], readOnly: true,
    env: [{ name: "PLAID_CLIENT_ID", note: "From the Plaid dashboard" }, { name: "PLAID_SECRET", note: "Server only" }, { name: "PLAID_ENV", note: "sandbox, development, or production" }],
    docs: "https://plaid.com/docs/link/",
  },
  {
    id: "gmail", name: "Gmail", category: "Email",
    description: "Surface important emails and draft replies for your review.", access: "Read mail; create drafts. Never sends without your approval.",
    auth: "oauth2", scopes: ["https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/gmail.compose"], readOnly: false,
    env: [{ name: "GOOGLE_CLIENT_ID", note: "Google Cloud OAuth client" }, { name: "GOOGLE_CLIENT_SECRET", note: "Server only" }],
    docs: "https://developers.google.com/workspace/gmail/api/auth/scopes",
  },
  {
    id: "outlook", name: "Outlook / Microsoft 365", category: "Email",
    description: "Surface important emails and draft replies for your review.", access: "Read mail; create drafts. Never sends without your approval.",
    auth: "oauth2", scopes: ["offline_access", "Mail.Read", "Mail.ReadWrite"], readOnly: false,
    env: [{ name: "MICROSOFT_CLIENT_ID", note: "Entra ID app registration" }, { name: "MICROSOFT_CLIENT_SECRET", note: "Server only" }, { name: "MICROSOFT_TENANT_ID", note: "common, or your tenant" }],
    docs: "https://learn.microsoft.com/graph/auth-v2-user",
  },
  {
    id: "google_calendar", name: "Google Calendar", category: "Calendar",
    description: "Show meetings in briefings and add events you schedule.", access: "Read and create events",
    auth: "oauth2", scopes: ["https://www.googleapis.com/auth/calendar.events"], readOnly: false,
    env: [{ name: "GOOGLE_CLIENT_ID", note: "Same Google OAuth client as Gmail" }, { name: "GOOGLE_CLIENT_SECRET", note: "Server only" }],
    docs: "https://developers.google.com/workspace/calendar/api/auth",
  },
  {
    id: "microsoft_calendar", name: "Microsoft Calendar", category: "Calendar",
    description: "Show meetings in briefings and add events you schedule.", access: "Read and create events",
    auth: "oauth2", scopes: ["offline_access", "Calendars.ReadWrite"], readOnly: false,
    env: [{ name: "MICROSOFT_CLIENT_ID", note: "Same Entra ID app as Outlook" }, { name: "MICROSOFT_CLIENT_SECRET", note: "Server only" }],
    docs: "https://learn.microsoft.com/graph/api/resources/calendar",
  },
  {
    id: "hubspot", name: "HubSpot", category: "CRM",
    description: "Import contacts, companies, and deals into Clients & Relationships.", access: "Read-only CRM objects",
    auth: "oauth2", scopes: ["crm.objects.contacts.read", "crm.objects.companies.read", "crm.objects.deals.read"], readOnly: true,
    env: [{ name: "HUBSPOT_CLIENT_ID", note: "HubSpot public app" }, { name: "HUBSPOT_CLIENT_SECRET", note: "Server only" }],
    docs: "https://developers.hubspot.com/docs/api/oauth-quickstart-guide",
  },
];

export const SHARED_ENV = [
  { name: "NEXT_PUBLIC_SUPABASE_URL", note: "Supabase project URL (public)" },
  { name: "NEXT_PUBLIC_SUPABASE_ANON_KEY", note: "Supabase anon/publishable key (public, protected by RLS)" },
  { name: "SUPABASE_SERVICE_ROLE_KEY", note: "Server only — used to store OAuth tokens and send invites" },
  { name: "TOKEN_ENCRYPTION_KEY", note: "32-byte base64 key used to encrypt OAuth tokens at rest (AES-256-GCM)" },
  { name: "NEXT_PUBLIC_APP_URL", note: "Public URL of this deployment, used for OAuth redirect URIs" },
];
