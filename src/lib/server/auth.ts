import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Business, Role } from "../types";

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const ANON = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
}

export function errorResponse(e: unknown) {
  if (e instanceof HttpError) return json({ error: e.message }, e.status);
  console.error(e);
  return json({ error: "Something went wrong." }, 500);
}

/** A Supabase client that acts as the signed-in user, so row-level security applies to every query. */
export function userClient(token: string): SupabaseClient {
  if (!URL || !ANON) throw new HttpError(503, "Supabase isn't configured on the server.");
  return createClient(URL, ANON, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false, autoRefreshToken: false } });
}

/** Service-role client for the few server tasks that need it (invites, token storage). Never exposed to the browser. */
export function adminClient(): SupabaseClient {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!URL || !key) throw new HttpError(503, "SUPABASE_SERVICE_ROLE_KEY isn't configured on the server.");
  // While rendering a page, React answers a repeated identical GET from memory, so a read after a write would be stale.
  // Requests that carry their own abort signal are exempt.
  const freshFetch: typeof fetch = (input, init) => fetch(input, { ...init, cache: "no-store", signal: init?.signal ?? new AbortController().signal });
  return createClient(URL, key, { global: { fetch: freshFetch }, auth: { persistSession: false, autoRefreshToken: false } });
}

export interface AuthContext { userId: string; email: string | null; token: string; sb: SupabaseClient; businessId: string; role: Role; business: Business; employeeId: string | null }

/** Verifies the bearer token, then checks membership of the requested business and the allowed roles. */
export async function requireMember(req: Request, businessId: string | null | undefined, roles: Role[] = ["owner", "manager", "employee"]): Promise<AuthContext> {
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) throw new HttpError(401, "Sign in required.");
  businessId = businessId || req.headers.get("x-business-id");
  if (!businessId || !/^[0-9a-f-]{36}$/i.test(businessId)) throw new HttpError(400, "Missing business.");
  const sb = userClient(token);
  const { data: u, error } = await sb.auth.getUser(token);
  if (error || !u.user) throw new HttpError(401, "Your session has expired. Sign in again.");
  const { data: m } = await sb.from("business_members").select("role, employee_id, businesses(*)").eq("business_id", businessId).eq("user_id", u.user.id).maybeSingle();
  if (!m) throw new HttpError(403, "You don't have access to this business.");
  const role = m.role as Role;
  if (!roles.includes(role)) throw new HttpError(403, "Your role doesn't allow this.");
  return { userId: u.user.id, email: u.user.email ?? null, token, sb, businessId, role, business: m.businesses as unknown as Business, employeeId: (m.employee_id as string | null) ?? null };
}

/** Simple per-instance rate limit to blunt abuse of costly endpoints. */
const hits = new Map<string, number[]>();
export function rateLimit(key: string, max: number, windowMs: number) {
  const now = Date.now();
  const arr = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (arr.length >= max) throw new HttpError(429, "Too many requests. Try again in a minute.");
  arr.push(now);
  hits.set(key, arr);
}
