import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildSnapshot } from "../ai/snapshot";
import { SNAPSHOT_TABLES, type InsightInputTables } from "../ai/types";
import { readAll } from "../data/paged";
import { DEFAULT_SETTINGS } from "../data/seed";
import type { Business, Role } from "../types";

/** Loads the tables the assistant reasons over using the caller's own RLS-scoped client. */
export async function loadSnapshot(sb: SupabaseClient, business: Business, role: Role) {
  const entries = await Promise.all(
    Object.entries(SNAPSHOT_TABLES).map(async ([key, table]) => {
      const data = await readAll((a, b) => sb.from(table).select("*").eq("business_id", business.id).order("id").range(a, b), 20_000).catch(() => []);
      return [key, data] as const; // tables a role can't read simply come back empty
    }),
  );
  const tables = Object.fromEntries(entries) as unknown as InsightInputTables;
  const settings = { ...DEFAULT_SETTINGS, ...(business.settings ?? {}) };
  return { tables, snapshot: buildSnapshot(tables, { role, settings, currency: business.currency ?? "USD", businessName: business.name }) };
}
