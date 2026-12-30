import { describe, expect, it } from "vitest";
import { buildDemoData } from "@/lib/data/seed";
import { RECIPES, runMatchingAutomations, validateAutomation, wonStage } from "@/lib/automations";
import { DEAL_STAGES, type Automation } from "@/lib/types";

// The demo engine. The live engine has the same checks in supabase/tests/automations.sql.
const make = (p: Partial<Automation>): Automation => ({
  id: "a1", business_id: "demo-business", name: "Test", enabled: true, trigger_type: "deal_stage", trigger_config: { stage: "Active Client" }, actions: [], created_at: "2026-01-01T00:00:00Z", ...p,
});
function setup(a: Partial<Automation>) {
  const db = buildDemoData();
  db.automations = [make(a)];
  return db;
}
function moveDeal(db: ReturnType<typeof setup>, id: string, stage: string) {
  const before = db.deals.find((d) => d.id === id)!;
  const after = { ...before, stage };
  db.deals = db.deals.map((d) => (d.id === id ? after : d));
  runMatchingAutomations(db, "deals", before, after);
}

describe("recipes", () => {
  it("are all valid once the won stage is filled in", () => {
    const stage = wonStage([...DEAL_STAGES])!;
    for (const r of RECIPES) expect(validateAutomation({ ...r, trigger_config: r.trigger_type === "deal_stage" ? { stage } : r.trigger_config }), r.name).toBeNull();
  });
  it("does not guess a won stage in a custom pipeline", () => {
    expect(wonStage(["In", "Out"])).toBeNull();
    expect(wonStage(["In", "Closed Won"])).toBe("Closed Won");
  });
});

describe("demo engine", () => {
  const kickoff = RECIPES[0].actions;

  it("creates a linked project, tasks and draft invoice once per deal", () => {
    const db = setup({ actions: kickoff });
    const deal = db.deals.find((d) => d.stage !== "Active Client" && d.value > 0 && d.client_id)!;
    const n = { p: db.projects.length, t: db.tasks.length, i: db.invoices.length };
    moveDeal(db, deal.id, "Active Client");
    moveDeal(db, deal.id, "Negotiation");
    moveDeal(db, deal.id, "Active Client");
    expect([db.projects.length - n.p, db.tasks.length - n.t, db.invoices.length - n.i]).toEqual([1, 3, 1]);
    const [project] = db.projects;
    const [invoice] = db.invoices;
    expect(project).toMatchObject({ name: deal.title, client_id: deal.client_id });
    expect(invoice).toMatchObject({ status: "draft", total: deal.value, project_id: project.id, client_id: deal.client_id });
    expect(db.invoices.filter((i) => i.number === invoice.number)).toHaveLength(1);
    expect(db.tasks.slice(0, 3).every((t) => t.project_id === project.id && !t.title.includes("{"))).toBe(true);
    expect(db.automation_runs).toHaveLength(1);
  });

  it("stays quiet when off, for other stages, and when the stage didn't change", () => {
    const off = setup({ enabled: false, actions: kickoff });
    const id = off.deals.find((d) => d.stage !== "Active Client")!.id;
    moveDeal(off, id, "Active Client");
    expect(off.automation_runs).toHaveLength(0);
    const on = setup({ actions: kickoff });
    moveDeal(on, id, "Lost Opportunity");
    moveDeal(on, on.deals.find((d) => d.stage === "Active Client")!.id, "Active Client");
    expect(on.automation_runs).toHaveLength(0);
  });

  it("skips the invoice when a deal has no value, and can run later", () => {
    const db = setup({ actions: [{ type: "create_invoice", percent: 50, due_days: 14 }] });
    const deal = db.deals.find((d) => d.stage !== "Active Client")!;
    deal.value = 0;
    const count = db.invoices.length;
    moveDeal(db, deal.id, "Active Client");
    expect(db.invoices).toHaveLength(count);
    expect(db.automation_runs[0].status).toBe("skipped");
  });

  it("fires on payment but not when a paid invoice is created", () => {
    const db = setup({ trigger_type: "invoice_paid", trigger_config: {}, actions: [{ type: "notify", message: "{client} paid {invoice}" }] });
    const inv = db.invoices[0];
    runMatchingAutomations(db, "invoices", null, { ...inv, status: "paid" });
    expect(db.automation_runs).toHaveLength(0);
    runMatchingAutomations(db, "invoices", { ...inv, status: "sent" }, { ...inv, status: "paid" });
    expect(db.notifications[0].title).toContain(`paid ${inv.number}`);
  });
});

describe("validateAutomation", () => {
  it("explains what is missing", () => {
    const base = { name: "x", trigger_type: "deal_stage" as const, trigger_config: { stage: "Won" }, actions: [{ type: "notify" as const, message: "hi" }] };
    expect(validateAutomation(base)).toBeNull();
    expect(validateAutomation({ ...base, trigger_config: {} })).toMatch(/stage/);
    expect(validateAutomation({ ...base, actions: [] })).toMatch(/step/);
    expect(validateAutomation({ ...base, trigger_type: "invoice_paid", actions: [{ type: "create_invoice", percent: 100, due_days: 1 }] })).toMatch(/doesn't work/);
  });
});
