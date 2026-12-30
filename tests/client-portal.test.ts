import { describe, expect, it } from "vitest";
import { exactMoney, fileProblem, nextNumber, quoteExpired } from "@/lib/client-portal";

describe("client portal helpers", () => {
  it("keeps a quote open through its last valid day", () => {
    const q = { status: "sent" as const, valid_until: "2026-12-30" };
    expect(quoteExpired(q, new Date(2026, 11, 30, 23, 59))).toBe(false);
    expect(quoteExpired(q, new Date(2026, 11, 31, 0, 0))).toBe(true);
    expect(quoteExpired({ ...q, status: "approved" }, new Date(2027, 5, 1))).toBe(false);
    expect(quoteExpired({ status: "sent", valid_until: null }, new Date(2030, 0, 1))).toBe(false);
  });
  it("shows clients exact amounts", () => {
    expect(exactMoney(1234.5, "USD")).toBe("$1,234.50");
  });
  it("numbers quotes and invoices after the highest one", () => {
    expect(nextNumber("Q", [])).toBe("Q-1001");
    expect(nextNumber("INV", ["INV-1040", "INV-1100", "draft"])).toBe("INV-1101");
  });
  it("refuses unsafe, oversized and empty files", () => {
    expect(fileProblem({ name: "Contract.PDF", size: 10 })).toBeNull();
    expect(fileProblem({ name: "page.html", size: 10 })).toMatch(/supported/);
    expect(fileProblem({ name: "logo.svg", size: 10 })).toMatch(/supported/);
    expect(fileProblem({ name: "noextension", size: 10 })).toMatch(/supported/);
    expect(fileProblem({ name: "big.zip", size: 26 * 1024 * 1024 })).toMatch(/larger/);
    expect(fileProblem({ name: "empty.txt", size: 0 })).toMatch(/empty/);
  });
});
