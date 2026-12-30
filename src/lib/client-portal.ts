import type { DataStore } from "./data/store";
import { getSupabase } from "./data/supabase-client";
import type { ClientFile, ClientMessage, InvoiceItem, InvoiceStatus, Quote } from "./types";

/**
 * The client-facing side of the portal. Clients are outside users with no access to any table: in live mode
 * everything goes through the client_portal_* database functions (migration 0007), which return only listed
 * columns for the signed-in client. The demo version mirrors them over the browser-only sample data.
 */
export interface Portal {
  id: string;
  client_id: string;
  business_id: string;
  client_name: string;
  business_name: string;
  logo_url: string | null;
  currency: string;
}

export interface PortalInvoice {
  id: string;
  number: string;
  issue_date: string;
  due_date: string;
  status: InvoiceStatus;
  items: InvoiceItem[];
  tax_rate: number;
  total: number;
  amount_paid: number;
  /** "/pay/<token>", or null when the invoice can't be paid online. */
  pay_path: string | null;
  payments: { amount: number; paid_at: string; method: string | null }[];
}

export type PortalQuote = Pick<Quote, "id" | "number" | "title" | "issue_date" | "valid_until" | "status" | "items" | "tax_rate" | "total" | "notes" | "revision" | "responded_at" | "responded_by_name" | "response_note"> & { expired: boolean };
export type PortalFile = Pick<ClientFile, "id" | "name" | "storage_path" | "mime_type" | "size_bytes" | "from_client" | "uploaded_by" | "created_at">;
export type PortalMessage = Pick<ClientMessage, "id" | "from_client" | "author_name" | "body" | "read_at" | "created_at">;

export interface PortalData {
  invoices: PortalInvoice[];
  quotes: PortalQuote[];
  files: PortalFile[];
  messages: PortalMessage[];
}

export interface PortalApi {
  list(): Promise<Portal[]>;
  data(p: Portal): Promise<PortalData>;
  respond(p: Portal, quote: PortalQuote, approve: boolean, note: string): Promise<void>;
  sendMessage(p: Portal, body: string): Promise<void>;
  markRead(p: Portal): Promise<void>;
  upload(p: Portal, file: File): Promise<void>;
  fileUrl(f: PortalFile): Promise<string | null>;
}

export const MAX_FILE_MB = 25;
export const FILE_ACCEPT = ".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.csv,.txt,.md,.png,.jpg,.jpeg,.webp,.gif,.zip";

/** Returns a message when a file can't be shared, or null when it's fine. */
export function fileProblem(f: { name: string; size: number }): string | null {
  const ext = f.name.includes(".") ? `.${f.name.split(".").pop()!.toLowerCase()}` : "";
  if (!ext || !FILE_ACCEPT.split(",").includes(ext)) return `${f.name} isn't a supported file type.`;
  if (f.size > MAX_FILE_MB * 1024 * 1024) return `${f.name} is larger than ${MAX_FILE_MB} MB.`;
  if (f.size === 0) return `${f.name} is empty.`;
  return null;
}

/** A quote can be approved until the end of its last valid day. */
export function quoteExpired(q: Pick<Quote, "status" | "valid_until">, today = new Date()): boolean {
  if (q.status !== "sent" || !q.valid_until) return false;
  const [y, m, d] = q.valid_until.split("-").map(Number);
  return today >= new Date(y, m - 1, d + 1);
}

/** Exact amounts: people are paying these, so never round. */
export const exactMoney = (v: number, currency: string) => new Intl.NumberFormat("en-US", { style: "currency", currency }).format(v);

export function nextNumber(prefix: string, existing: string[], start = 1000) {
  const nums = existing.map((n) => parseInt(n.replace(/\D/g, ""), 10)).filter((n) => !Number.isNaN(n));
  return `${prefix}-${(nums.length ? Math.max(...nums) : start) + 1}`;
}

// --- Invitation token, kept while someone creates and confirms their login ---
const INVITE_KEY = "owneros-portal-invite";
export const getPendingInvite = () => (typeof window === "undefined" ? null : window.localStorage.getItem(INVITE_KEY));
export function setPendingInvite(token: string | null) {
  if (token) window.localStorage.setItem(INVITE_KEY, token);
  else window.localStorage.removeItem(INVITE_KEY);
}

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await getSupabase().rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const inviteInfo = (token: string) => rpc<{ business_name: string; email: string } | null>("client_portal_invite_info", { p_token: token });
export const acceptInvite = (token: string) => rpc<string>("client_portal_accept", { p_token: token });

export const livePortalApi: PortalApi = {
  list: () => rpc<Portal[]>("client_portal_list"),
  data: (p) => rpc<PortalData>("client_portal_data", { p_access: p.id }),
  respond: (p, q, approve, note) => rpc("client_portal_respond_quote", { p_access: p.id, p_quote: q.id, p_revision: q.revision, p_approve: approve, p_note: note || null }),
  sendMessage: (p, body) => rpc("client_portal_send_message", { p_access: p.id, p_body: body }),
  markRead: (p) => rpc("client_portal_mark_read", { p_access: p.id }),
  async upload(p, file) {
    const path = `${p.business_id}/client-files/${p.client_id}/${crypto.randomUUID()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-120)}`;
    const { error } = await getSupabase().storage.from("vault").upload(path, file, { upsert: false });
    if (error) throw new Error(error.message);
    await rpc("client_portal_add_file", { p_access: p.id, p_path: path, p_name: file.name, p_mime: file.type || null, p_size: file.size });
  },
  async fileUrl(f) {
    // Always a download, so an uploaded file never opens as a web page.
    const { data } = await getSupabase().storage.from("vault").createSignedUrl(f.storage_path, 600, { download: f.name });
    return data?.signedUrl ?? null;
  },
};

const DEMO_CLIENT = { access: "cp-northwind", client: "c-northwind", name: "Olivia Bennett", email: "olivia@northwindhealth.example" };

export function demoPortalApi(store: DataStore, business: { id: string; name: string; logo_url: string | null; currency: string }): PortalApi {
  const cid = DEMO_CLIENT.client;
  const notify = (what: string, body: string) =>
    store.insert("notifications", { user_id: null, employee_id: null, kind: "client_portal", title: `Northwind Health ${what}`, body: body.slice(0, 200), link: `/clients?client=${cid}&portal=1`, read: false });
  return {
    async list() {
      await store.refresh("client_portal_users");
      if (!store.get("client_portal_users").some((u) => u.id === DEMO_CLIENT.access && u.status === "active")) return [];
      return [{ id: DEMO_CLIENT.access, client_id: cid, business_id: business.id, client_name: "Northwind Health", business_name: business.name, logo_url: business.logo_url, currency: business.currency }];
    },
    async data() {
      await store.refresh("invoices", "payments", "quotes", "client_files", "client_messages");
      const mine = <T extends { client_id: string | null }>(rows: T[]) => rows.filter((r) => r.client_id === cid);
      return {
        invoices: mine(store.get("invoices")).filter((i) => ["sent", "partial", "paid"].includes(i.status)).sort((a, b) => b.issue_date.localeCompare(a.issue_date))
          .map((i) => ({ ...i, pay_path: null, payments: store.get("payments").filter((p) => p.invoice_id === i.id) })),
        quotes: mine(store.get("quotes")).filter((q) => ["sent", "approved", "declined"].includes(q.status)).sort((a, b) => b.issue_date.localeCompare(a.issue_date)).map((q) => ({ ...q, expired: quoteExpired(q) })),
        files: mine(store.get("client_files")).sort((a, b) => b.created_at.localeCompare(a.created_at)),
        messages: mine(store.get("client_messages")).sort((a, b) => a.created_at.localeCompare(b.created_at)),
      };
    },
    async respond(_p, q, approve, note) {
      await store.update("quotes", q.id, { status: approve ? "approved" : "declined", responded_at: new Date().toISOString(), responded_by_name: DEMO_CLIENT.name, responded_by_email: DEMO_CLIENT.email, response_note: note || null });
      await notify(`${approve ? "approved" : "declined"} quote ${q.number}`, q.title);
    },
    async sendMessage(_p, body) {
      await store.insert("client_messages", { client_id: cid, from_client: true, author_name: DEMO_CLIENT.name, body, read_at: null });
      await notify("sent you a message", body);
    },
    async markRead() {
      const at = new Date().toISOString();
      await Promise.all(store.get("client_messages").filter((m) => m.client_id === cid && !m.from_client && !m.read_at).map((m) => store.update("client_messages", m.id, { read_at: at })));
    },
    async upload(_p, file) {
      const path = await store.adapter.uploadFile(business.id, file, `client-files/${cid}`);
      await store.insert("client_files", { client_id: cid, name: file.name, storage_path: path, mime_type: file.type || null, size_bytes: file.size, from_client: true, uploaded_by: DEMO_CLIENT.name });
      await notify("shared a file", file.name);
    },
    fileUrl: (f) => store.adapter.fileUrl(f.storage_path),
  };
}
