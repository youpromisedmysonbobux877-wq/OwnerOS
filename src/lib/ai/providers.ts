/** Catalog of AI providers people can connect with their own credentials.
 *  Client-safe: no secrets here. Adding a provider = one entry here + one adapter in lib/server/ai-providers.ts. */

export type AiProviderId = "openai" | "anthropic" | "xai";
/** "owneros" is the built-in assistant (Vercel AI Gateway, configured by the site operator). */
export type AiChoice = "owneros" | AiProviderId;

export interface AiModelInfo {
  id: string;
  label: string;
  /** Context window in tokens, from the provider's published model list. */
  context?: number;
  /** USD per 1M tokens, from the provider's public price list (December 2026). Used only for estimates and spending limits. */
  price?: { input: number; output: number };
}

export interface AiProviderDef {
  id: AiProviderId;
  name: string;
  product: string;
  vendor: string;
  description: string;
  /** How a connection is authorized. All three use API keys today: none offers third-party OAuth for API access. */
  auth: "api_key";
  keyLabel: string;
  keyPlaceholder: string;
  keyPattern: RegExp;
  consoleUrl: string;
  billingUrl: string;
  limitsUrl: string;
  docsUrl: string;
  /** Plain-language explanation shown before connecting. */
  billingNote: string;
  features: { streaming: boolean; tools: boolean; usageReporting: boolean; providerSpendLimits: boolean };
  defaultModel: string;
  /** Known models with prices; the live list comes from the provider when the key is verified. */
  models: AiModelInfo[];
  brand: { color: string; mark: string };
}

export const AI_PROVIDERS: AiProviderDef[] = [
  {
    id: "openai", name: "OpenAI", product: "ChatGPT models", vendor: "OpenAI",
    description: "GPT models through the OpenAI API, billed to your OpenAI Platform account.",
    auth: "api_key", keyLabel: "OpenAI API key", keyPlaceholder: "sk-…", keyPattern: /^sk-[A-Za-z0-9_\-]{20,}$/,
    consoleUrl: "https://platform.openai.com/api-keys", billingUrl: "https://platform.openai.com/settings/organization/billing",
    limitsUrl: "https://platform.openai.com/settings/organization/limits", docsUrl: "https://platform.openai.com/docs/api-reference/authentication",
    billingNote: "A ChatGPT Plus, Pro or Team subscription does not include API access. API usage is billed separately by OpenAI to the organization that owns the key.",
    features: { streaming: true, tools: true, usageReporting: true, providerSpendLimits: true },
    defaultModel: "gpt-6.2-sol",
    models: [
      { id: "gpt-6.2-sol", label: "GPT-6.2 Sol", price: { input: 2, output: 10 } },
      { id: "gpt-6.2-astra", label: "GPT-6.2 Astra", price: { input: 8, output: 40 } },
      { id: "gpt-6.1-sol", label: "GPT-6.1 Sol", price: { input: 2, output: 10 } },
      { id: "gpt-6-astra", label: "GPT-6 Astra", price: { input: 10, output: 50 } },
    ],
    brand: { color: "#10a37f", mark: "AI" },
  },
  {
    id: "anthropic", name: "Anthropic", product: "Claude", vendor: "Anthropic",
    description: "Claude models through the Claude API, billed to your Claude Console account.",
    auth: "api_key", keyLabel: "Claude API key", keyPlaceholder: "sk-ant-…", keyPattern: /^sk-ant-[A-Za-z0-9_\-]{20,}$/,
    consoleUrl: "https://platform.claude.com/settings/keys", billingUrl: "https://platform.claude.com/settings/billing",
    limitsUrl: "https://platform.claude.com/settings/limits", docsUrl: "https://platform.claude.com/docs/en/api/overview",
    billingNote: "A Claude Pro, Max or Team subscription does not include API access. API usage is billed separately through the Claude Console.",
    features: { streaming: true, tools: true, usageReporting: true, providerSpendLimits: true },
    defaultModel: "claude-opus-5-5",
    models: [
      { id: "claude-opus-5-5", label: "Claude Opus 5.5", context: 1_000_000, price: { input: 4, output: 20 } },
      { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", context: 1_000_000, price: { input: 2, output: 10 } },
      { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", context: 1_000_000, price: { input: 0.1, output: 0.5 } },
      { id: "claude-fable-5-2", label: "Claude Fable 5.2", context: 1_000_000, price: { input: 8, output: 40 } },
    ],
    brand: { color: "#d97757", mark: "A" },
  },
  {
    id: "xai", name: "xAI", product: "Grok", vendor: "xAI",
    description: "Grok models through the xAI API, billed to your xAI console team.",
    auth: "api_key", keyLabel: "xAI API key", keyPlaceholder: "xai-…", keyPattern: /^xai-[A-Za-z0-9_\-]{20,}$/,
    consoleUrl: "https://console.x.ai", billingUrl: "https://console.x.ai", limitsUrl: "https://console.x.ai",
    docsUrl: "https://docs.x.ai/docs/overview",
    billingNote: "An X Premium or SuperGrok subscription does not include API access. API usage is billed separately by xAI to the team that owns the key.",
    features: { streaming: true, tools: true, usageReporting: true, providerSpendLimits: true },
    defaultModel: "grok-4.7",
    models: [
      { id: "grok-4.7", label: "Grok 4.7", context: 500_000, price: { input: 2, output: 6 } },
      { id: "grok-4.6", label: "Grok 4.6", context: 500_000, price: { input: 2, output: 6 } },
      { id: "grok-4.3", label: "Grok 4.3", context: 1_000_000, price: { input: 1.25, output: 2.5 } },
    ],
    brand: { color: "#111111", mark: "X" },
  },
];

export const aiProvider = (id: string) => AI_PROVIDERS.find((p) => p.id === id);
export const isAiProviderId = (id: string): id is AiProviderId => AI_PROVIDERS.some((p) => p.id === id);

export const AI_CHOICE_LABEL: Record<AiChoice, string> = { owneros: "OwnerOS AI", openai: "ChatGPT", anthropic: "Claude", xai: "Grok" };

/** OwnerOS features that can each be routed to a different provider. */
export const AI_TASKS = [
  { id: "chat", label: "Assistant chat", desc: "Questions in OwnerOS AI" },
  { id: "email_draft", label: "Email replies", desc: "Drafting replies in Inbox Highlights" },
  { id: "weekly_summary", label: "Weekly summary email", desc: "Opening lines of the summary emailed to you" },
] as const;
export type AiTaskId = (typeof AI_TASKS)[number]["id"];

/** Areas of business data that can be shared with an external provider. On by default only where it's low-sensitivity. */
export const SHARE_AREAS = [
  { id: "finance", label: "Financials", desc: "Revenue, expenses, invoices, cash", sensitive: true },
  { id: "clients", label: "Clients & pipeline", desc: "Client records, deals, follow-ups", sensitive: false },
  { id: "tasks", label: "Tasks & projects", desc: "Tasks, deadlines, project status", sensitive: false },
  { id: "team", label: "Team", desc: "Employees, workload, time", sensitive: true },
  { id: "goals", label: "Goals", desc: "Business goals and milestones", sensitive: false },
  { id: "documents", label: "Business Vault", desc: "Document names and extracted text", sensitive: true },
  { id: "inbox", label: "Email", desc: "Synced email highlights and connected mailboxes", sensitive: true },
  { id: "connected", label: "Connected files & calendars", desc: "Drive, OneDrive, Docs, Sheets, Excel, calendars, Teams", sensitive: true },
] as const;
export type ShareArea = (typeof SHARE_AREAS)[number]["id"];

/** Default sharing for external providers: the person turns sensitive areas on themselves. */
export function shareDefaults(): Record<ShareArea, boolean> {
  return Object.fromEntries(SHARE_AREAS.map((a) => [a.id, !a.sensitive])) as Record<ShareArea, boolean>;
}

export function modelInfo(provider: string, model: string): AiModelInfo | undefined {
  return aiProvider(provider)?.models.find((m) => m.id === model);
}

/** Estimated cost in USD, or null when the model has no known price. */
export function estimateCost(provider: string, model: string, inputTokens: number, outputTokens: number): number | null {
  const p = modelInfo(provider, model)?.price;
  if (!p) return null;
  return (inputTokens * p.input + outputTokens * p.output) / 1_000_000;
}

/** Cost to count against a spending limit when the model has no known price: the provider's highest listed price. */
export function limitCost(provider: string, inputTokens: number, outputTokens: number): number {
  const prices = (aiProvider(provider)?.models ?? []).flatMap((m) => (m.price ? [m.price] : []));
  const max = (k: "input" | "output") => Math.max(0, ...prices.map((p) => p[k]));
  return (inputTokens * max("input") + outputTokens * max("output")) / 1_000_000;
}
