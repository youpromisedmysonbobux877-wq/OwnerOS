/** Catalog of supported integrations: what each connects, how, and which credentials the server needs.
 *  Secrets are only ever read on the server (route handlers); the browser never sees them. */
export type HubCategory = "ai" | "communication" | "documents" | "productivity" | "finance" | "payments" | "other";

export const HUB_CATEGORIES: { id: HubCategory; label: string }[] = [
  { id: "ai", label: "AI Providers" },
  { id: "communication", label: "Email & Communication" },
  { id: "documents", label: "Documents & Cloud Storage" },
  { id: "productivity", label: "Productivity & Calendar" },
  { id: "finance", label: "Finance & Accounting" },
  { id: "payments", label: "Payments" },
  { id: "other", label: "Other Business Tools" },
];

export interface IntegrationDef {
  id: string;
  name: string;
  category: "Accounting" | "Payments" | "Banking" | "Email" | "Calendar" | "CRM" | "AI" | "Documents" | "Communication" | "Video";
  /** Where it appears in the Integrations hub. */
  hub: HubCategory;
  /**
   * available: connects and syncs data into OwnerOS.
   * connect_only: secure connection works, but OwnerOS doesn't import its data yet.
   * planned: not built. Shown as planned, never as connectable.
   */
  availability: "available" | "connect_only" | "planned";
  /** Several accounts of this service can be connected at once. */
  multiAccount?: boolean;
  /** What OwnerOS does with it, in plain words. */
  capabilities?: string[];
  /** What each permission lets OwnerOS do, shown before authorizing. */
  permissions?: string[];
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
    id: "quickbooks", hub: "finance", availability: "available", name: "QuickBooks Online", category: "Accounting",
    description: "Keeps invoices, payments, expenses, cash and unpaid bills up to date from your books.", access: "Read-only accounting data",
    auth: "oauth2", scopes: ["com.intuit.quickbooks.accounting"], readOnly: true,
    capabilities: ["Syncs the last 24 months of invoices, payments, purchases and bills, then only what changed", "Matches customers to your clients, and adds any that are missing", "Makes monthly revenue and expenses agree with QuickBooks' Profit and Loss, including payroll and journal entries", "Shows bank balances and unpaid bills"],
    permissions: ["QuickBooks has one accounting permission that covers reading and writing (com.intuit.quickbooks.accounting). OwnerOS only reads."],
    env: [{ name: "QUICKBOOKS_CLIENT_ID", note: "From the Intuit Developer app" }, { name: "QUICKBOOKS_CLIENT_SECRET", note: "Server only" }, { name: "QUICKBOOKS_ENVIRONMENT", note: "sandbox or production" }],
    docs: "https://developer.intuit.com/app/developer/qbo/docs/develop/authentication-and-authorization/oauth-2.0",
  },
  {
    id: "xero", hub: "finance", availability: "available", name: "Xero", category: "Accounting",
    description: "Keeps invoices, payments, bills, spending and cash up to date from your books.", access: "Read-only accounting data",
    auth: "oauth2", scopes: ["offline_access", "accounting.invoices.read", "accounting.payments.read", "accounting.banktransactions.read", "accounting.contacts.read", "accounting.settings.read", "accounting.reports.profitandloss.read", "accounting.reports.banksummary.read"], readOnly: true,
    capabilities: ["Syncs the last 24 months of invoices, payments, bills and spending, then only what changed", "Matches customers to your clients, and adds any that are missing", "Makes monthly revenue and expenses agree with Xero's Profit and Loss, including payroll and journals", "Shows bank balances and unpaid bills"],
    permissions: ["Read invoices, bills, payments and bank transactions", "Read contacts and your organisation's settings (currency and account names)", "Read the Profit and Loss and Bank Summary reports"],
    env: [{ name: "XERO_CLIENT_ID", note: "From the Xero developer portal" }, { name: "XERO_CLIENT_SECRET", note: "Server only" }],
    docs: "https://developer.xero.com/documentation/guides/oauth2/auth-flow",
  },
  {
    id: "stripe", hub: "payments", availability: "connect_only", name: "Stripe", category: "Payments",
    description: "Sync charges, payouts, subscriptions, and MRR.", access: "Read-only (restricted key or Connect OAuth)",
    auth: "oauth2", scopes: ["read_only"], readOnly: true,
    env: [{ name: "STRIPE_CONNECT_CLIENT_ID", note: "Stripe Connect platform client ID" }, { name: "STRIPE_SECRET_KEY", note: "Platform secret key, server only" }],
    docs: "https://docs.stripe.com/connect/oauth-reference",
  },
  {
    id: "plaid", hub: "finance", availability: "available", multiAccount: true, name: "Bank accounts (Plaid)", category: "Banking",
    description: "Read balances and transactions from supported bank accounts.", access: "Read-only balances and transactions — no transfers",
    auth: "link", scopes: ["transactions", "balance"], readOnly: true,
    capabilities: ["Shows balances and up to 24 months of transactions, updated as your bank reports them", "Keeps your cash balance current", "Counts settled spending as expenses when no accounting service is connected. Transfers and card payments are left out."],
    permissions: ["Read account names, last digits and balances", "Read transactions. OwnerOS never sees your bank password and can't move money."],
    env: [{ name: "PLAID_CLIENT_ID", note: "From the Plaid dashboard" }, { name: "PLAID_SECRET", note: "Server only" }, { name: "PLAID_ENV", note: "sandbox or production" }],
    docs: "https://plaid.com/docs/link/",
  },
  {
    id: "gmail", hub: "communication", availability: "available", multiAccount: true, name: "Gmail", category: "Email",
    description: "Surface important emails and draft replies for your review.", access: "Read mail; create drafts. Never sends without your approval.",
    auth: "oauth2", scopes: ["https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/gmail.compose"], readOnly: false,
    env: [{ name: "GOOGLE_CLIENT_ID", note: "Google Cloud OAuth client" }, { name: "GOOGLE_CLIENT_SECRET", note: "Server only" }],
    docs: "https://developers.google.com/workspace/gmail/api/auth/scopes",
    capabilities: ["Syncs the last 30 days of inbox mail, then only what's new", "Flags important mail and mail that needs a reply", "Matches senders to your clients", "Saves reply drafts to Gmail for you to review and send"],
    permissions: ["Read your email (gmail.readonly)", "Create drafts (gmail.compose). OwnerOS never sends: drafts wait in Gmail for you."],
  },
  {
    id: "outlook", hub: "communication", availability: "available", multiAccount: true, name: "Outlook / Microsoft 365", category: "Email",
    description: "Surface important emails and draft replies for your review.", access: "Read mail; create drafts. Never sends without your approval.",
    auth: "oauth2", scopes: ["offline_access", "User.Read", "Mail.Read", "Mail.ReadWrite"], readOnly: false,
    env: [{ name: "MICROSOFT_CLIENT_ID", note: "Entra ID app registration" }, { name: "MICROSOFT_CLIENT_SECRET", note: "Server only" }, { name: "MICROSOFT_TENANT_ID", note: "common, or your tenant" }],
    docs: "https://learn.microsoft.com/graph/auth-v2-user",
    capabilities: ["Syncs recent inbox mail with Microsoft Graph delta queries", "Flags important mail and mail that needs a reply", "Matches senders to your clients", "Saves reply drafts to Outlook for you to review and send"],
    permissions: ["Sign you in and read your basic profile (User.Read)", "Read mail (Mail.Read)", "Create reply drafts (Mail.ReadWrite). OwnerOS never sends."],
  },
  {
    id: "google_calendar", hub: "productivity", availability: "available", multiAccount: true, name: "Google Calendar", category: "Calendar",
    description: "Show meetings in briefings and add events you schedule.", access: "Read and create events",
    auth: "oauth2", scopes: ["https://www.googleapis.com/auth/calendar.events", "https://www.googleapis.com/auth/calendar.calendars.readonly"], readOnly: false,
    env: [{ name: "GOOGLE_CLIENT_ID", note: "Same Google OAuth client as Gmail" }, { name: "GOOGLE_CLIENT_SECRET", note: "Server only" }],
    docs: "https://developers.google.com/workspace/calendar/api/auth",
    capabilities: ["Syncs meetings from 30 days ago onward, incrementally", "Links meetings to clients by attendee email", "Creates events after you confirm them, and for online bookings if you choose this calendar"],
    permissions: ["See the name of your calendar, to tell accounts apart (calendar.calendars.readonly)", "See and create events on your calendars (calendar.events)"],
  },
  {
    id: "microsoft_calendar", hub: "productivity", availability: "available", multiAccount: true, name: "Microsoft Calendar", category: "Calendar",
    description: "Show meetings in briefings and add events you schedule.", access: "Read and create events",
    auth: "oauth2", scopes: ["offline_access", "User.Read", "Calendars.ReadWrite"], readOnly: false,
    env: [{ name: "MICROSOFT_CLIENT_ID", note: "Same Entra ID app as Outlook" }, { name: "MICROSOFT_CLIENT_SECRET", note: "Server only" }],
    docs: "https://learn.microsoft.com/graph/api/resources/calendar",
    capabilities: ["Syncs meetings with calendar delta queries", "Links meetings to clients by attendee email", "Creates events after you confirm them, and for online bookings if you choose this calendar"],
    permissions: ["Sign you in and read your basic profile (User.Read)", "Read and create calendar events (Calendars.ReadWrite)"],
  },
  {
    id: "hubspot", hub: "other", availability: "connect_only", name: "HubSpot", category: "CRM",
    description: "Import contacts, companies, and deals into Clients & Relationships.", access: "Read-only CRM objects",
    auth: "oauth2", scopes: ["crm.objects.contacts.read", "crm.objects.companies.read", "crm.objects.deals.read"], readOnly: true,
    env: [{ name: "HUBSPOT_CLIENT_ID", note: "HubSpot public app" }, { name: "HUBSPOT_CLIENT_SECRET", note: "Server only" }],
    docs: "https://developers.hubspot.com/docs/api/oauth-quickstart-guide",
  },
  {
    id: "google_drive", name: "Google Drive", category: "Documents", hub: "documents", availability: "available", multiAccount: true,
    description: "Browse and search your Drive, preview files, and let OwnerOS AI read the ones you ask about.", access: "Read-only access to files",
    auth: "oauth2", scopes: ["https://www.googleapis.com/auth/drive.readonly"], readOnly: true,
    env: [{ name: "GOOGLE_CLIENT_ID", note: "Same Google OAuth client as Gmail" }, { name: "GOOGLE_CLIENT_SECRET", note: "Server only" }],
    docs: "https://developers.google.com/workspace/drive/api/guides/api-specific-auth",
    capabilities: ["Indexes file names, types and folders (contents stay in Drive)", "Incremental sync with the Drive changes feed", "Reads Docs, Sheets, Slides and text files on demand", "Link files to clients and projects"],
    permissions: ["See and download your Drive files (drive.readonly). Google lists this as a restricted scope: production apps need Google's verification."],
  },
  {
    id: "google_docs", name: "Google Docs", category: "Documents", hub: "documents", availability: "available", multiAccount: true,
    description: "Read and summarize documents, and create new ones when you confirm.", access: "Read documents; create documents you approve",
    auth: "oauth2", scopes: ["https://www.googleapis.com/auth/documents", "https://www.googleapis.com/auth/drive.metadata.readonly"], readOnly: false,
    env: [{ name: "GOOGLE_CLIENT_ID", note: "Same Google OAuth client as Gmail" }, { name: "GOOGLE_CLIENT_SECRET", note: "Server only" }],
    docs: "https://developers.google.com/workspace/docs/api/auth",
    capabilities: ["Lists your recent documents", "Reads a document's text for summaries and AI analysis", "Creates a new document only after you confirm. OwnerOS doesn't edit existing documents."],
    permissions: ["See, edit, create and delete your Google Docs (documents). OwnerOS only reads and creates.", "See file names and folders in Drive (drive.metadata.readonly)"],
  },
  {
    id: "google_sheets", name: "Google Sheets", category: "Documents", hub: "documents", availability: "available", multiAccount: true,
    description: "Read spreadsheet data for analysis, and add rows when you confirm.", access: "Read spreadsheets; add rows you approve",
    auth: "oauth2", scopes: ["https://www.googleapis.com/auth/spreadsheets", "https://www.googleapis.com/auth/drive.metadata.readonly"], readOnly: false,
    env: [{ name: "GOOGLE_CLIENT_ID", note: "Same Google OAuth client as Gmail" }, { name: "GOOGLE_CLIENT_SECRET", note: "Server only" }],
    docs: "https://developers.google.com/workspace/sheets/api/scopes",
    capabilities: ["Lists your recent spreadsheets", "Reads up to 5 tabs of values for AI analysis", "Appends rows to a sheet only after you confirm"],
    permissions: ["See, edit, create and delete your spreadsheets (spreadsheets). OwnerOS only reads and appends rows you approve.", "See file names and folders in Drive (drive.metadata.readonly)"],
  },
  {
    id: "onedrive", name: "OneDrive", category: "Documents", hub: "documents", availability: "available", multiAccount: true,
    description: "Browse and search OneDrive files and let OwnerOS AI read the ones you ask about.", access: "Read-only access to files",
    auth: "oauth2", scopes: ["offline_access", "User.Read", "Files.Read"], readOnly: true,
    env: [{ name: "MICROSOFT_CLIENT_ID", note: "Same Entra ID app as Outlook" }, { name: "MICROSOFT_CLIENT_SECRET", note: "Server only" }],
    docs: "https://learn.microsoft.com/graph/onedrive-concept-overview",
    capabilities: ["Indexes file names and folders with the OneDrive delta feed", "Reads text, CSV and Excel files on demand", "Link files to clients and projects"],
    permissions: ["Sign you in and read your basic profile (User.Read)", "Read your files (Files.Read)"],
  },
  {
    id: "excel", name: "Microsoft Excel", category: "Documents", hub: "documents", availability: "available", multiAccount: true,
    description: "Analyze Excel workbooks stored in OneDrive, and add rows when you confirm.", access: "Read workbooks; add rows you approve",
    auth: "oauth2", scopes: ["offline_access", "User.Read", "Files.ReadWrite"], readOnly: false,
    env: [{ name: "MICROSOFT_CLIENT_ID", note: "Same Entra ID app as Outlook" }, { name: "MICROSOFT_CLIENT_SECRET", note: "Server only" }],
    docs: "https://learn.microsoft.com/graph/excel-concept-overview",
    capabilities: ["Finds .xlsx workbooks in your OneDrive", "Reads up to 5 worksheets of values for financial and operational analysis", "Appends rows below a sheet's data only after you confirm"],
    permissions: ["Sign you in and read your basic profile (User.Read)", "Read and write your files (Files.ReadWrite). OwnerOS only writes rows you approve."],
  },
  {
    id: "teams", name: "Microsoft Teams", category: "Communication", hub: "communication", availability: "available", multiAccount: true,
    description: "See recent Teams chats and pull out action items and business discussions.", access: "Read your chats",
    auth: "oauth2", scopes: ["offline_access", "User.Read", "Chat.Read"], readOnly: true,
    env: [{ name: "MICROSOFT_CLIENT_ID", note: "Same Entra ID app as Outlook" }, { name: "MICROSOFT_CLIENT_SECRET", note: "Server only" }],
    docs: "https://learn.microsoft.com/graph/api/resources/teams-api-overview",
    capabilities: ["Syncs your recent 1:1 and group chats with their latest message", "Reads a chat's recent messages on demand for summaries and action items", "Channel messages need admin-consented permissions and aren't included"],
    permissions: ["Sign you in and read your basic profile (User.Read)", "Read your chat messages (Chat.Read)"],
  },
  {
    id: "slack", name: "Slack", category: "Communication", hub: "communication", availability: "planned",
    description: "Surface business discussions and action items from Slack channels.", access: "Planned",
    auth: "oauth2", scopes: [], readOnly: true, env: [], docs: "https://api.slack.com/authentication/oauth-v2",
  },
  {
    id: "dropbox", name: "Dropbox", category: "Documents", hub: "documents", availability: "planned",
    description: "Browse and analyze business documents stored in Dropbox.", access: "Planned",
    auth: "oauth2", scopes: [], readOnly: true, env: [], docs: "https://developers.dropbox.com/oauth-guide",
  },
  {
    id: "zoom", name: "Zoom", category: "Video", hub: "productivity", availability: "planned",
    description: "Bring meetings and recordings into your schedule and client history.", access: "Planned",
    auth: "oauth2", scopes: [], readOnly: true, env: [], docs: "https://developers.zoom.us/docs/integrations/oauth/",
  },
];

/** The connections shown on My Business and Settings before the hub existed. Kept exactly as they were. */
export const LEGACY_CONNECTION_IDS = ["quickbooks", "xero", "stripe", "plaid", "gmail", "outlook", "google_calendar", "microsoft_calendar", "hubspot"];

export const SHARED_ENV = [
  { name: "NEXT_PUBLIC_SUPABASE_URL", note: "Supabase project URL (public)" },
  { name: "NEXT_PUBLIC_SUPABASE_ANON_KEY", note: "Supabase anon/publishable key (public, protected by RLS)" },
  { name: "SUPABASE_SERVICE_ROLE_KEY", note: "Server only — used to store OAuth tokens and send invites" },
  { name: "TOKEN_ENCRYPTION_KEY", note: "32-byte base64 key used to encrypt OAuth tokens at rest (AES-256-GCM)" },
  { name: "NEXT_PUBLIC_APP_URL", note: "Public URL of this deployment, used for OAuth redirect URIs" },
  { name: "CRON_SECRET", note: "Random string; Vercel sends it to the scheduled sync job so nobody else can trigger it" },
];
