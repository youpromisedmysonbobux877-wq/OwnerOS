import { describe, expect, it } from "vitest";
import { latestBalance } from "@/lib/finance";
import { readAll } from "@/lib/data/paged";
import type { FinancialRecord } from "@/lib/types";

const r = (o: Partial<FinancialRecord>): FinancialRecord => ({ id: "x", business_id: "b", period: "2026-12-01", kind: "cash_balance", amount: 0, category: null, source: "connected", created_at: "", ...o });

describe("cash balance", () => {
  it("adds up every connected bank, using each one's latest figure", () => {
    expect(latestBalance([
      r({ integration_id: "a", external_id: "cash:bank:2026-11", period: "2026-11-01", amount: 1 }), r({ integration_id: "a", external_id: "cash:bank:2026-12", amount: 100 }), r({ integration_id: "b", external_id: "cash:bank:2026-12", amount: 50 }),
    ], "cash_balance")).toEqual({ amount: 150, from: "bank" });
  });
  it("prefers the bank over the same money seen through the books", () => {
    expect(latestBalance([r({ integration_id: "a", external_id: "cash:bank:2026-12", amount: 100 }), r({ integration_id: "q", external_id: "cash:books:2026-12", amount: 90 })], "cash_balance")).toEqual({ amount: 100, from: "bank" });
    expect(latestBalance([r({ integration_id: "q", external_id: "cash:books:2026-12", amount: 90 })], "cash_balance")).toEqual({ amount: 90, from: "books" });
  });
  it("uses the latest figure entered by hand when nothing connected is as recent", () => {
    const hand = r({ source: "manual", amount: 7 });
    expect(latestBalance([hand, r({ source: "import", period: "2026-10-01", amount: 3 })], "cash_balance")).toEqual({ amount: 7, from: "recorded" });
    expect(latestBalance([hand, r({ integration_id: "a", external_id: "cash:bank:2026-11", period: "2026-11-01", amount: 1 })], "cash_balance")).toEqual({ amount: 7, from: "recorded" });
    expect(latestBalance([], "cash_balance")).toBeNull();
  });
});

describe("readAll", () => {
  it("keeps reading past Supabase's 1,000-row limit", async () => {
    const rows = Array.from({ length: 2300 }, (_, i) => i);
    const got = await readAll<number>((a, b) => Promise.resolve({ data: rows.slice(a, b + 1), error: null }));
    expect(got).toEqual(rows);
    expect(await readAll<number>((a, b) => Promise.resolve({ data: rows.slice(a, b + 1), error: null }), 1500)).toHaveLength(1500);
  });
});
