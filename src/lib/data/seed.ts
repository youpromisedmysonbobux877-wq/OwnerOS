/* Demo dataset for OwnerOS. Every value here is fictional sample data and the UI labels it "Demo data".
   Dates are generated relative to today so the demo always looks current. */
import { addDays, addMonths, format, startOfMonth, subDays, subMonths, setHours, setMinutes, startOfWeek } from "date-fns";
import { DEFAULT_HOURS } from "../booking";
import type { Business, Tables, TableName, InvoiceItem } from "../types";

export const DEMO_BUSINESS_ID = "demo-business";
export const DEMO_OWNER_USER_ID = "demo-owner";
export const DEMO_EMPLOYEE_USER_ID = "demo-employee";

function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

const d = (date: Date) => format(date, "yyyy-MM-dd");
const iso = (date: Date) => date.toISOString();

export const DEFAULT_SETTINGS: Business["settings"] = {
  overtime_weekly_threshold: 40,
  overtime_daily_threshold: null,
  overtime_multiplier: 1.5,
  paid_break_minutes: 15,
  auto_deduct_unpaid_breaks: true,
  forgot_clock_out_hours: 10,
  health_weights: { recency: 35, payments: 30, engagement: 20, pipeline: 15 },
  contact_stale_days: 30,
  expense_spike_pct: 20,
};

export function demoBusiness(): Business {
  return {
    id: DEMO_BUSINESS_ID,
    owner_id: DEMO_OWNER_USER_ID,
    name: "Halcyon Studio",
    logo_url: null,
    industry: "Design & digital agency",
    website: "https://example.com",
    description:
      "Independent brand and digital product studio helping growth-stage companies with identity, websites, and ongoing design retainers.",
    location: "Austin, TX",
    employee_count: 8,
    size: "Small (2–10)",
    revenue_model: "Project fees + monthly retainers",
    currency: "USD",
    goals_summary: "Reach $100k monthly revenue, grow retainers to 50% of revenue, hire a second developer.",
    brand_color: null,
    settings: DEFAULT_SETTINGS,
    created_at: iso(subMonths(new Date(), 14)),
  };
}

type Db = { [K in TableName]: Tables[K][] };

export function buildDemoData(): Db {
  const r = rng(42);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const B = DEMO_BUSINESS_ID;
  let n = 0;
  const id = (p: string) => `${p}-${(++n).toString(36)}`;
  const created = iso(subMonths(today, 13));
  const base = { business_id: B, created_at: created };

  // ---------- Employees ----------
  const emp = (
    key: string,
    full_name: string,
    title: string,
    department: string,
    role: "owner" | "manager" | "employee",
    rate: number,
    startMonthsAgo: number,
    manager: string | null,
    user_id: string | null = null,
  ) => ({
    ...base,
    id: key,
    user_id,
    full_name,
    avatar_url: null,
    title,
    department,
    email: `${full_name.split(" ")[0].toLowerCase()}@halcyon.example`,
    phone: `(512) 555-01${Math.floor(r() * 90 + 10)}`,
    status: "active" as const,
    start_date: d(subMonths(today, startMonthsAgo)),
    manager_id: manager,
    role,
    hourly_rate: rate,
    weekly_hours_target: 40,
  });
  const employees = [
    emp("e-alex", "Alex Morgan", "Founder & Creative Director", "Leadership", "owner", 95, 60, null, DEMO_OWNER_USER_ID),
    emp("e-jordan", "Jordan Reyes", "Head of Operations", "Operations", "manager", 58, 40, "e-alex"),
    emp("e-maya", "Maya Chen", "Senior Product Designer", "Design", "employee", 52, 30, "e-jordan", DEMO_EMPLOYEE_USER_ID),
    emp("e-diego", "Diego Alvarez", "Brand Designer", "Design", "employee", 38, 9, "e-jordan"),
    emp("e-priya", "Priya Patel", "Lead Developer", "Engineering", "employee", 64, 26, "e-jordan"),
    emp("e-sam", "Sam Okafor", "Front-end Developer", "Engineering", "employee", 46, 14, "e-priya"),
    emp("e-lena", "Lena Fischer", "Marketing Strategist", "Marketing", "employee", 44, 18, "e-jordan"),
    emp("e-grace", "Grace Kim", "Office & Finance Coordinator", "Operations", "employee", 32, 11, "e-jordan"),
  ];

  // ---------- Clients ----------
  const cl = (
    key: string,
    name: string,
    company: string,
    category: string,
    status: "lead" | "prospect" | "active" | "inactive" | "former",
    tags: string[],
    lastDaysAgo: number | null,
    followInDays: number | null,
    important = false,
    notes: string | null = null,
    preferences: string | null = null,
  ) => ({
    ...base,
    id: key,
    name,
    company,
    email: `${name.split(" ")[0].toLowerCase()}@${company.toLowerCase().replace(/[^a-z]/g, "")}.example`,
    phone: `(415) 555-0${Math.floor(r() * 900 + 100)}`,
    website: `https://${company.toLowerCase().replace(/[^a-z]/g, "")}.example`,
    category,
    status,
    tags,
    notes,
    preferences,
    last_interaction_at: lastDaysAgo == null ? null : iso(subDays(now, lastDaysAgo)),
    next_follow_up: followInDays == null ? null : d(addDays(today, followInDays)),
    important,
  });
  const clients = [
    cl("c-northwind", "Olivia Bennett", "Northwind Health", "Healthcare", "active", ["retainer", "enterprise"], 3, 4, true, "Largest retainer client. Quarterly roadmap review each March/June/Sept/Dec.", "Prefers concise weekly email updates on Fridays."),
    cl("c-atlas", "Marcus Lee", "Atlas Logistics", "Logistics", "active", ["website"], 41, -2, true, "Website rebuild phase 2 under discussion.", "Likes calls over email."),
    cl("c-bloom", "Sofia Rossi", "Bloom Botanicals", "Retail", "active", ["brand", "e-commerce"], 9, 6, false, "Rebrand launched last quarter; Shopify storefront next."),
    cl("c-vertex", "Daniel Kim", "Vertex Capital", "Finance", "active", ["retainer"], 15, 12, true, "Monthly design retainer, pitch decks and investor materials."),
    cl("c-lumen", "Hannah Wright", "Lumen Education", "Education", "active", ["ux"], 52, null, false, "UX audit delivered. Payment slow on last two invoices."),
    cl("c-harbor", "Ethan Brooks", "Harbor & Pine", "Hospitality", "inactive", ["brand"], 120, null, false, "Brand refresh in 2025. Possible re-engagement for new location."),
    cl("c-solace", "Ava Thompson", "Solace Wellness", "Healthcare", "prospect", ["website"], 6, 2, false, "Proposal sent for website redesign."),
    cl("c-quill", "Noah Garcia", "Quill Legal", "Professional services", "lead", ["inbound"], 2, 1, false, "Inbound lead from website form — needs discovery call."),
    cl("c-orbit", "Mia Johnson", "Orbit Fitness", "Fitness", "active", ["app", "retainer"], 22, 5, false, "Mobile app UI retainer."),
    cl("c-cedar", "Liam Wilson", "Cedar & Stone", "Real estate", "former", ["website"], 200, null, false, null),
    cl("c-pulse", "Chloe Martin", "Pulse Analytics", "SaaS", "lead", ["referral"], 12, 3, false, "Referral from Daniel Kim (Vertex)."),
    cl("c-terra", "Lucas Anderson", "Terra Foods", "Food & beverage", "prospect", ["packaging"], 33, -5, false, "Packaging design inquiry; follow-up overdue."),
  ];

  // ---------- Products / services ----------
  const products = [
    { ...base, id: "p-brand", name: "Brand identity", kind: "service" as const, price: 18000, description: "Strategy, logo system, guidelines", active: true },
    { ...base, id: "p-web", name: "Website design & build", kind: "service" as const, price: 32000, description: "Marketing site design and development", active: true },
    { ...base, id: "p-retainer", name: "Design retainer", kind: "subscription" as const, price: 8500, description: "Monthly embedded design support", active: true },
    { ...base, id: "p-ux", name: "UX audit", kind: "service" as const, price: 7500, description: "Two-week product audit with recommendations", active: true },
    { ...base, id: "p-content", name: "Content strategy", kind: "service" as const, price: 5000, description: "Messaging and content plan", active: true },
  ];

  // ---------- Invoices + payments (13 months + current) ----------
  const invoices: Tables["invoices"][] = [];
  const payments: Tables["payments"][] = [];
  const retainers: [string, number][] = [
    ["c-northwind", 12000],
    ["c-vertex", 8500],
    ["c-orbit", 6500],
  ];
  const projectClients = ["c-atlas", "c-bloom", "c-lumen", "c-harbor", "c-cedar", "c-northwind", "c-bloom"];
  let invNo = 1040;
  for (let m = 13; m >= 0; m--) {
    const monthStart = startOfMonth(subMonths(today, m));
    const growth = 1 + (13 - m) * 0.025;
    const make = (clientId: string, items: InvoiceItem[], dayOffset: number) => {
      const issue = addDays(monthStart, dayOffset);
      if (issue > today) return;
      const total = Math.round(items.reduce((s, i) => s + i.quantity * i.unit_price, 0));
      const due = addDays(issue, 30);
      const ageDays = (today.getTime() - issue.getTime()) / 86400000;
      let status: Tables["invoices"]["status"] = "paid";
      let paid = total;
      if (m === 0 || (m === 1 && r() < 0.6) || (clientId === "c-lumen" && m <= 2)) {
        status = "sent";
        paid = 0;
      }
      if (clientId === "c-atlas" && m === 2) {
        status = "partial";
        paid = Math.round(total * 0.5);
      }
      const inv = {
        ...base,
        id: id("inv"),
        client_id: clientId,
        project_id: null,
        number: `INV-${invNo++}`,
        issue_date: d(issue),
        due_date: d(due),
        status,
        items,
        tax_rate: 0,
        total,
        amount_paid: paid,
        notes: null,
        source: "demo" as const,
        created_at: iso(issue),
      };
      invoices.push(inv);
      if (paid > 0) {
        const paidAt = addDays(issue, Math.min(Math.floor(12 + r() * 25), Math.max(1, Math.floor(ageDays))));
        payments.push({ ...base, id: id("pay"), invoice_id: inv.id, amount: paid, paid_at: iso(paidAt > today ? today : paidAt), method: r() > 0.5 ? "ACH" : "Card", created_at: iso(paidAt) });
      }
    };
    retainers.forEach(([c, amt], i) => {
      if (c === "c-orbit" && m > 8) return;
      make(c, [{ description: "Monthly design retainer", quantity: 1, unit_price: amt, product_id: "p-retainer" }], 1 + i);
    });
    const pc = projectClients[(13 - m) % projectClients.length];
    const productPick = [products[0], products[1], products[3], products[4]][Math.floor(r() * 4)];
    make(pc, [{ description: productPick.name + " — milestone", quantity: 1, unit_price: Math.round((productPick.price! * (0.45 + r() * 0.35) * growth) / 100) * 100, product_id: productPick.id }], 10 + Math.floor(r() * 8));
    if (r() > 0.35) {
      const p2 = products[Math.floor(r() * 2)];
      const c2 = projectClients[(16 - m) % projectClients.length];
      make(c2, [{ description: p2.name + " — phase", quantity: 1, unit_price: Math.round((p2.price! * (0.3 + r() * 0.3) * growth) / 100) * 100, product_id: p2.id }], 18 + Math.floor(r() * 6));
    }
  }
  // An overdue invoice from Atlas and Lumen for alerting
  invoices.push({
    ...base,
    id: id("inv"),
    client_id: "c-lumen",
    project_id: null,
    number: `INV-${invNo++}`,
    issue_date: d(subDays(today, 58)),
    due_date: d(subDays(today, 28)),
    status: "sent",
    items: [{ description: "UX audit — final report", quantity: 1, unit_price: 7500, product_id: "p-ux" }],
    tax_rate: 0,
    total: 7500,
    amount_paid: 0,
    notes: "Second reminder sent.",
    source: "demo",
    created_at: iso(subDays(today, 58)),
  });

  // ---------- Expenses ----------
  const expenses: Tables["expenses"][] = [];
  const recurring: [string, string, number, string][] = [
    ["Studio rent", "Rent & facilities", 6200, "Eastside Properties"],
    ["Payroll", "Payroll", 23500, "Gusto"],
    ["Design & dev software", "Software", 1850, "Various SaaS"],
    ["Business insurance", "Insurance", 640, "Hiscox"],
  ];
  for (let m = 13; m >= 0; m--) {
    const monthStart = startOfMonth(subMonths(today, m));
    const growth = 1 + (13 - m) * 0.012;
    recurring.forEach(([desc, cat, amt, vendor], i) => {
      const date = addDays(monthStart, i);
      if (date > today) return;
      expenses.push({ ...base, id: id("exp"), date: d(date), vendor, category: cat, amount: Math.round(amt * (cat === "Payroll" ? growth : 1)), description: desc, recurring: true, recurrence: "monthly", receipt_path: null, source: "demo", created_at: iso(date) });
    });
    const variable: [string, string, number, number][] = [
      ["Contractors", "Freelance illustrator / dev support", 2500, 3500],
      ["Marketing", "Paid social + events", 900, 1600],
      ["Travel", "Client visits", 300, 1400],
      ["Meals", "Client lunches", 150, 400],
      ["Equipment", "Hardware & peripherals", 0, 1800],
    ];
    variable.forEach(([cat, desc, min, span], i) => {
      const date = addDays(monthStart, 8 + i * 3);
      if (date > today) return;
      let amt = Math.round(min + r() * span);
      if (cat === "Contractors" && m === 1) amt = 9800; // spike for the alert demo
      if (amt <= 0) return;
      expenses.push({ ...base, id: id("exp"), date: d(date), vendor: cat === "Contractors" ? "Freelance network" : null, category: cat, amount: amt, description: desc, recurring: false, recurrence: null, receipt_path: null, source: "demo", created_at: iso(date) });
    });
  }

  // ---------- Financial records: cash balances + payables ----------
  const financial_records: Tables["financial_records"][] = [];
  let cash = 148000;
  for (let m = 13; m >= 0; m--) {
    cash += Math.round((r() - 0.25) * 14000);
    financial_records.push({ ...base, id: id("fr"), period: d(startOfMonth(subMonths(today, m))), kind: "cash_balance", amount: cash, category: "Operating account", source: "demo", created_at: created });
  }
  financial_records.push({ ...base, id: id("fr"), period: d(startOfMonth(today)), kind: "accounts_payable", amount: 11850, category: "Vendor bills", source: "demo", created_at: created });

  // ---------- Projects ----------
  const proj = (key: string, name: string, client: string | null, status: "planning" | "active" | "on_hold" | "completed", startAgo: number, dueIn: number, budget: number, members: string[], description: string) => ({
    ...base,
    id: key,
    client_id: client,
    name,
    description,
    status,
    start_date: d(subDays(today, startAgo)),
    due_date: d(addDays(today, dueIn)),
    budget,
    member_ids: members,
  });
  const projects = [
    proj("pr-atlas", "Atlas website rebuild — phase 2", "c-atlas", "active", 40, 18, 32000, ["e-priya", "e-sam", "e-maya"], "Rebuild of the shipment tracking portal and marketing site."),
    proj("pr-bloom", "Bloom storefront", "c-bloom", "active", 25, 35, 24000, ["e-diego", "e-sam", "e-lena"], "Shopify storefront and product photography direction."),
    proj("pr-northwind", "Northwind Q1 design roadmap", "c-northwind", "active", 12, 9, 12000, ["e-maya", "e-jordan"], "Quarterly roadmap and patient-portal design system updates."),
    proj("pr-solace", "Solace website proposal", "c-solace", "planning", 5, 12, 0, ["e-lena", "e-alex"], "Discovery and proposal for a website redesign."),
    proj("pr-brand", "Halcyon rebrand (internal)", null, "on_hold", 60, 60, 0, ["e-diego", "e-lena"], "Refresh of our own brand and case studies."),
    proj("pr-orbit", "Orbit app UI sprint 7", "c-orbit", "active", 8, -1, 6500, ["e-maya", "e-priya"], "Workout tracking flows and onboarding."),
  ];

  // ---------- Tasks ----------
  const tasks: Tables["tasks"][] = [];
  const task_assignments: Tables["task_assignments"][] = [];
  const t = (
    title: string,
    project: string | null,
    assignees: string[],
    status: Tables["tasks"]["status"],
    priority: Tables["tasks"]["priority"],
    dueIn: number | null,
    est: number,
    description = "",
    client: string | null = null,
  ) => {
    const tid = id("t");
    tasks.push({
      ...base,
      id: tid,
      project_id: project,
      client_id: client,
      title,
      description: description || null,
      priority,
      status,
      start_date: d(subDays(today, 5)),
      due_date: dueIn == null ? null : d(addDays(today, dueIn)),
      estimated_hours: est,
      notes: null,
      attachments: [],
      recurring: null,
      position: tasks.length,
      created_by: "Alex Morgan",
      completed_at: status === "completed" ? iso(subDays(now, Math.floor(r() * 6))) : null,
      created_at: iso(subDays(now, 10)),
    });
    assignees.forEach((e) => task_assignments.push({ ...base, id: id("ta"), task_id: tid, employee_id: e }));
    return tid;
  };
  t("Finalize tracking portal wireframes", "pr-atlas", ["e-maya"], "in_progress", "high", 1, 6, "Incorporate feedback from Marcus on the shipment detail view.");
  t("Build shipment search API integration", "pr-atlas", ["e-priya"], "in_progress", "high", 4, 14);
  t("Responsive QA for marketing pages", "pr-atlas", ["e-sam"], "assigned", "medium", 7, 8);
  t("Migrate blog content", "pr-atlas", ["e-sam", "e-lena"], "not_started", "low", 12, 5);
  t("Product photography shot list", "pr-bloom", ["e-diego"], "completed", "medium", -3, 3);
  t("Storefront theme customization", "pr-bloom", ["e-sam"], "in_progress", "high", 9, 20);
  t("Launch email campaign copy", "pr-bloom", ["e-lena"], "under_review", "medium", 2, 4, "Three-email launch sequence.");
  t("Northwind roadmap presentation", "pr-northwind", ["e-maya", "e-jordan"], "in_progress", "urgent", 2, 10, "Prepare for quarterly review meeting.", "c-northwind");
  t("Patient portal component audit", "pr-northwind", ["e-maya"], "assigned", "medium", 6, 6);
  t("Solace discovery questionnaire", "pr-solace", ["e-lena"], "completed", "medium", -2, 2);
  t("Solace proposal & estimate", "pr-solace", ["e-alex"], "in_progress", "high", 3, 5, "", "c-solace");
  t("Orbit onboarding flow v2", "pr-orbit", ["e-maya"], "in_progress", "high", -2, 12, "Sprint goal: onboarding and first workout.");
  t("Orbit design QA with Priya", "pr-orbit", ["e-priya"], "assigned", "medium", -1, 4);
  t("Case study: Bloom rebrand", "pr-brand", ["e-lena", "e-diego"], "not_started", "low", 20, 8);
  t("Follow up on Lumen overdue invoice", null, ["e-grace"], "assigned", "high", -4, 1, "Invoice is 28 days past due.", "c-lumen");
  t("Monthly bookkeeping close", null, ["e-grace"], "in_progress", "medium", 3, 6);
  t("Update employee handbook", null, ["e-jordan"], "not_started", "low", 14, 4);
  t("Quarterly contractor review", null, ["e-jordan"], "completed", "medium", -6, 3);
  t("Prepare Vertex investor deck", null, ["e-diego", "e-maya"], "under_review", "high", 1, 10, "", "c-vertex");
  t("Discovery call prep — Quill Legal", null, ["e-alex"], "not_started", "medium", 1, 1, "", "c-quill");
  t("Atlas analytics dashboard spec", "pr-atlas", ["e-priya"], "completed", "medium", -5, 6);
  t("Bloom checkout UX review", "pr-bloom", ["e-maya"], "completed", "medium", -1, 3);

  const task_comments: Tables["task_comments"][] = [
    { ...base, id: id("tc"), task_id: tasks[6].id, author_name: "Lena Fischer", kind: "submission", body: "Draft sequence ready for review — link in the shared folder.", created_at: iso(subDays(now, 1)) },
    { ...base, id: id("tc"), task_id: tasks[18].id, author_name: "Diego Alvarez", kind: "submission", body: "Deck v2 uploaded. Slides 8–12 need updated figures from Daniel.", created_at: iso(subDays(now, 0.5)) },
    { ...base, id: id("tc"), task_id: tasks[4].id, author_name: "Jordan Reyes", kind: "feedback", body: "Great shot list — approved.", created_at: iso(subDays(now, 3)) },
  ];

  // ---------- Deals ----------
  const deal = (title: string, client: string | null, value: number, stage: string, closeIn: number, next: string) => ({
    ...base,
    id: id("deal"),
    client_id: client,
    title,
    value,
    stage,
    expected_close: d(addDays(today, closeIn)),
    next_action: next,
    position: 0,
  });
  const deals = [
    deal("Quill Legal — website", "c-quill", 28000, "New Lead", 45, "Book discovery call"),
    deal("Pulse Analytics — product UX", "c-pulse", 22000, "Contacted", 40, "Send case studies"),
    deal("Terra Foods — packaging system", "c-terra", 16000, "Meeting Scheduled", 30, "Follow up — meeting slipped"),
    deal("Solace Wellness — website redesign", "c-solace", 34000, "Proposal Sent", 14, "Walk through proposal"),
    deal("Atlas — phase 3 analytics", "c-atlas", 26000, "Negotiation", 21, "Confirm scope with Marcus"),
    deal("Harbor & Pine — new location brand", "c-harbor", 12000, "Contacted", 60, "Re-engage Ethan"),
    deal("Northwind — retainer expansion", "c-northwind", 48000, "Negotiation", 10, "Send revised retainer terms"),
    deal("Bloom storefront", "c-bloom", 24000, "Active Client", -20, "Deliver milestone 2"),
    deal("Vertex investor materials", "c-vertex", 9000, "Completed", -40, "—"),
    deal("Cedar & Stone listing site", "c-cedar", 15000, "Lost Opportunity", -90, "—"),
  ];

  // ---------- Quick Dial contacts ----------
  const contact = (name: string, company: string, category: Tables["contacts"]["category"], pinned: boolean, client: string | null = null) => ({
    ...base,
    id: id("ct"),
    name,
    company,
    phone: `(512) 555-0${Math.floor(r() * 900 + 100)}`,
    email: `${name.split(" ")[0].toLowerCase()}@${company.toLowerCase().replace(/[^a-z]/g, "")}.example`,
    category,
    avatar_url: null,
    notes: null,
    pinned,
    position: 0,
    client_id: client,
  });
  const contacts = [
    contact("Olivia Bennett", "Northwind Health", "Client", true, "c-northwind"),
    contact("Daniel Kim", "Vertex Capital", "Client", true, "c-vertex"),
    contact("Rachel Stone", "Stone & Co. CPAs", "Advisor", true),
    contact("Marcus Lee", "Atlas Logistics", "Client", true, "c-atlas"),
    contact("Jordan Reyes", "Halcyon Studio", "Employee", true),
    contact("Ben Carter", "Foundry Ventures", "Investor", true),
    contact("Nina Alvarez", "PrintWorks", "Supplier", false),
    contact("Tom Becker", "Becker Law", "Advisor", false),
    contact("Kate Huang", "Signal Partners", "Partner", true),
    contact("Priya Patel", "Halcyon Studio", "Employee", false),
  ].map((c, i) => ({ ...c, position: i }));

  // ---------- Interactions ----------
  const client_interactions: Tables["client_interactions"][] = [];
  clients.forEach((c) => {
    if (!c.last_interaction_at) return;
    const last = new Date(c.last_interaction_at);
    const kinds = ["email", "call", "meeting", "note"] as const;
    for (let i = 0; i < 4; i++) {
      const at = subDays(last, i * (12 + Math.floor(r() * 20)));
      client_interactions.push({
        ...base,
        id: id("ci"),
        client_id: c.id,
        kind: kinds[(i + c.name.length) % 4],
        summary: [
          "Weekly status update sent",
          "Call about upcoming milestones",
          "Review meeting — feedback captured",
          "Internal note: budget conversation next quarter",
        ][i],
        occurred_at: iso(at),
        created_at: iso(at),
      });
    }
  });

  // ---------- Events & shifts ----------
  const at = (dayOffset: number, h: number, m = 0) => setMinutes(setHours(addDays(today, dayOffset), h), m);
  const ev = (title: string, day: number, h: number, dur: number, client: string | null, attendees: string[], location: string | null = "Zoom") => ({
    ...base,
    id: id("ev"),
    title,
    start_at: iso(at(day, h)),
    end_at: iso(at(day, h, dur)),
    client_id: client,
    location,
    notes: null,
    attendee_ids: attendees,
    source: "demo" as const,
  });
  const events = [
    ev("Northwind quarterly roadmap review", 2, 10, 60, "c-northwind", ["e-alex", "e-maya", "e-jordan"]),
    ev("Quill Legal discovery call", 1, 14, 30, "c-quill", ["e-alex"]),
    ev("Team stand-up", 0, 9, 15, null, employees.map((e) => e.id), "Studio"),
    ev("Atlas sprint demo", 3, 15, 45, "c-atlas", ["e-priya", "e-sam", "e-maya"]),
    ev("Solace proposal walkthrough", 4, 11, 45, "c-solace", ["e-alex", "e-lena"]),
    ev("1:1 Jordan / Alex", 0, 16, 30, null, ["e-alex", "e-jordan"], "Studio"),
  ];
  const shifts: Tables["shifts"][] = [];
  const weekStart = startOfWeek(today, { weekStartsOn: 1 });
  employees.slice(1).forEach((e) => {
    for (let i = 0; i < 10; i++) {
      const day = addDays(weekStart, i + (i >= 5 ? 2 : 0));
      shifts.push({ ...base, id: id("sh"), employee_id: e.id, start_at: iso(setHours(day, 9)), end_at: iso(setHours(day, 17)), notes: null });
    }
  });

  // ---------- Time entries + breaks (last 3 weeks) ----------
  const time_entries: Tables["time_entries"][] = [];
  const break_records: Tables["break_records"][] = [];
  const workers = employees.filter((e) => e.role !== "owner");
  for (let day = 20; day >= 0; day--) {
    const date = subDays(today, day);
    const dow = date.getDay();
    if (dow === 0 || dow === 6) continue;
    workers.forEach((e) => {
      if (r() < 0.05 && day > 0) return; // occasional day off
      const startMin = 8 * 60 + 30 + Math.floor(r() * 60);
      const inAt = day === 0 ? new Date(now.getTime() - (60 + Math.floor(r() * 180)) * 60000) : setMinutes(setHours(date, 0), startMin);
      const lengthMin = 7.5 * 60 + Math.floor(r() * 150) + (e.id === "e-maya" ? 50 : 0);
      let outAt: Date | null = new Date(inAt.getTime() + lengthMin * 60000);
      if (day === 0) {
        if (e.id === "e-sam" || e.id === "e-diego") return; // not in yet today
        outAt = null;
      }
      if (outAt && outAt > now) outAt = null;
      const project = projects.find((p) => p.member_ids.includes(e.id));
      const entryId = id("te");
      time_entries.push({
        ...base,
        id: entryId,
        employee_id: e.id,
        project_id: project?.id ?? null,
        clock_in: iso(inAt),
        clock_out: outAt ? iso(outAt) : null,
        notes: null,
        edited: false,
        edit_reason: null,
        flagged: false,
        flag_reason: null,
        created_at: iso(inAt),
      });
      const lunch = new Date(inAt.getTime() + 4 * 3600000);
      if (lunch < (outAt ?? now)) {
        const lunchEnd = new Date(lunch.getTime() + (30 + Math.floor(r() * 20)) * 60000);
        break_records.push({ ...base, id: id("br"), time_entry_id: entryId, employee_id: e.id, start_at: iso(lunch), end_at: iso(lunchEnd < now ? lunchEnd : now), paid: false, created_at: iso(lunch) });
      }
    });
  }
  // Sam forgot to clock out yesterday-ish: an open entry from 2 days ago
  const forgotDay = subDays(today, today.getDay() === 1 ? 3 : 1);
  time_entries.push({ ...base, id: id("te"), employee_id: "e-sam", project_id: "pr-bloom", clock_in: iso(setHours(forgotDay, 9)), clock_out: null, notes: null, edited: false, edit_reason: null, flagged: false, flag_reason: null, created_at: iso(setHours(forgotDay, 9)) });
  // One flagged entry by Maya
  const mayaEntry = time_entries.find((x) => x.employee_id === "e-maya" && x.clock_out && new Date(x.clock_in) < subDays(today, 3));
  if (mayaEntry) {
    mayaEntry.flagged = true;
    mayaEntry.flag_reason = "Forgot to clock out for lunch — actual end time was 6:10 PM.";
  }

  // ---------- Timesheets ----------
  const lastWeekStart = subDays(weekStart, 7);
  const timesheets: Tables["timesheets"][] = workers.map((e, i) => ({
    ...base,
    id: `ts-${e.id}-${d(lastWeekStart)}`,
    employee_id: e.id,
    period_start: d(lastWeekStart),
    period_end: d(addDays(lastWeekStart, 6)),
    status: i < 3 ? "approved" : i < 6 ? "submitted" : "open",
    submitted_at: i < 6 ? iso(addDays(lastWeekStart, 7)) : null,
    total_hours: null,
    created_at: iso(addDays(lastWeekStart, 7)),
  }));
  const timesheet_approvals: Tables["timesheet_approvals"][] = timesheets
    .filter((x) => x.status === "approved")
    .map((x) => ({ ...base, id: id("tsa"), timesheet_id: x.id, actor_name: "Jordan Reyes", action: "approved" as const, comment: null, created_at: iso(addDays(lastWeekStart, 8)) }));

  // ---------- Goals ----------
  const goal = (title: string, description: string, metric: Tables["goals"]["metric"], target: number, current: number, unit: string, startAgo: number, dueIn: number, priority: Tables["goals"]["priority"], owner: string | null, projectIds: string[], status: "active" | "completed" = "active") => ({
    ...base,
    id: id("g"),
    title,
    description,
    metric,
    target_value: target,
    current_value: current,
    unit,
    start_date: d(subDays(today, startAgo)),
    target_date: d(addDays(today, dueIn)),
    priority,
    owner_employee_id: owner,
    project_ids: projectIds,
    status,
    history: Array.from({ length: 6 }, (_, i) => ({ date: d(subMonths(today, 5 - i)), value: Math.round(current * (0.6 + i * 0.08)) })),
  });
  const goals = [
    goal("Reach $100k monthly revenue", "Grow monthly invoiced revenue to $100,000.", "monthly_revenue", 100000, 0, "USD", 120, 180, "high", "e-alex", []),
    goal("Grow to 12 active clients", "Expand the active client roster.", "active_clients", 12, 0, "clients", 90, 150, "medium", "e-alex", []),
    goal("Profit margin above 20%", "Improve margin through pricing and utilization.", "profit_margin", 20, 0, "%", 60, 120, "high", "e-jordan", []),
    goal("Hire a second developer", "Recruit and onboard a mid-level developer.", "manual", 1, 0, "hire", 30, 45, "medium", "e-jordan", [], "active"),
    goal("Launch Halcyon rebrand", "Ship our refreshed brand and three new case studies.", "manual", 100, 35, "%", 60, 30, "low", "e-lena", ["pr-brand"]),
    goal("Ship Bloom storefront", "Launch the Bloom storefront on schedule.", "manual", 100, 100, "%", 90, -5, "medium", "e-sam", ["pr-bloom"], "completed"),
  ];
  const milestones: Tables["milestones"][] = [];
  const ms = (g: number, title: string, dueIn: number, done: boolean) =>
    milestones.push({ ...base, id: id("ms"), goal_id: goals[g].id, title, due_date: d(addDays(today, dueIn)), done });
  ms(0, "Sign Northwind retainer expansion", 10, false);
  ms(0, "Close Solace website", 14, false);
  ms(0, "Two new retainers", 90, false);
  ms(2, "Raise retainer pricing 8%", 30, false);
  ms(2, "Utilization above 75%", 60, true);
  ms(3, "Publish job description", -10, true);
  ms(3, "Final interviews", 14, false);
  ms(4, "Brand guidelines", -20, true);
  ms(4, "New website case studies", 25, false);

  // ---------- Documents ----------
  const doc = (name: string, category: string, folder: string, expiresIn: number | null, tags: string[], text: string | null, client: string | null = null, access: ("owner" | "manager" | "employee")[] = ["owner", "manager"], mime = "application/pdf") => ({
    ...base,
    id: id("doc"),
    name,
    folder,
    category,
    tags,
    notes: null,
    storage_path: null,
    mime_type: mime,
    size_bytes: Math.floor(80000 + r() * 900000),
    expires_at: expiresIn == null ? null : d(addDays(today, expiresIn)),
    client_id: client,
    project_id: null,
    access,
    extracted_text: text,
    summary: null,
    uploaded_by: "Alex Morgan",
    created_at: iso(subDays(now, Math.floor(r() * 200))),
  });
  const documents = [
    doc("Northwind Health — Master Services Agreement.pdf", "Contracts", "Clients", 210, ["msa", "retainer"], "Master Services Agreement between Halcyon Studio and Northwind Health. Monthly retainer fee: $12,000. Term: 12 months, auto-renews unless either party gives 60 days written notice. Payment terms: net 30.", "c-northwind"),
    doc("Freelance network — vendor agreement.pdf", "Vendor agreements", "Vendors", 44, ["contractor"], "Vendor agreement with Freelance Network LLC for on-demand illustration and development support. Annual value up to $60,000. Expires on the date listed. Either party may terminate with 30 days notice."),
    doc("Eastside Properties — studio lease.pdf", "Contracts", "Facilities", 395, ["lease"], "Commercial lease for 2,100 sq ft studio. Monthly rent $6,200. Lease term ends on the date listed with option to renew for 3 years."),
    doc("General liability insurance policy.pdf", "Insurance documents", "Insurance", 21, ["insurance"], "General liability and professional indemnity policy. Coverage $2M aggregate. Policy renewal due on the date listed."),
    doc("Texas business license.pdf", "Licenses and permits", "Compliance", 160, ["license"], null),
    doc("2025 federal tax return.pdf", "Tax documents", "Tax", null, ["tax", "2025"], null),
    doc("Solace Wellness — website proposal.pdf", "Proposals", "Clients", null, ["proposal"], "Proposal for Solace Wellness website redesign. Investment: $34,000 across discovery, design, and build. Timeline 10 weeks.", "c-solace", ["owner", "manager"]),
    doc("Employee handbook 2026.docx", "Employee documents", "HR", null, ["handbook"], null, null, ["owner", "manager", "employee"], "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
    doc("Halcyon business plan 2027.docx", "Business plans", "Strategy", null, ["plan"], null, null, ["owner"], "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
    doc("Brand guidelines.pdf", "Marketing materials", "Marketing", null, ["brand"], null, null, ["owner", "manager", "employee"]),
  ];

  // ---------- Emails (sample inbox) ----------
  const em = (from: string, email: string, subject: string, snippet: string, hoursAgo: number, category: Tables["emails"]["category"], action: boolean, important: boolean, client: string | null, unread = true) => ({
    ...base,
    id: id("em"),
    provider: "demo",
    thread_id: null,
    from_name: from,
    from_email: email,
    subject,
    snippet,
    body: snippet,
    received_at: iso(new Date(now.getTime() - hoursAgo * 3600000)),
    unread,
    category,
    action_required: action,
    important,
    client_id: client,
    source: "demo" as const,
  });
  const emails = [
    em("Olivia Bennett", "olivia@northwindhealth.example", "Agenda for Thursday's roadmap review", "Hi Alex — can you send the agenda by Wednesday EOD? We'd also like to discuss expanding the retainer to include the patient app.", 3, "client", true, true, "c-northwind"),
    em("Marcus Lee", "marcus@atlaslogistics.example", "Phase 3 scope questions", "We reviewed the analytics proposal. Can we get a revised estimate that phases the dashboard work over two quarters?", 20, "opportunity", true, true, "c-atlas"),
    em("Hannah Wright", "hannah@lumeneducation.example", "Re: Invoice INV-past due", "Apologies for the delay — our finance team is processing it this week. Could you resend the invoice PDF?", 26, "financial", true, false, "c-lumen"),
    em("Noah Garcia", "noah@quilllegal.example", "Website redesign inquiry", "We're a 30-person firm looking to redesign our site in Q1. Do you have availability for a call this week?", 30, "opportunity", true, true, "c-quill"),
    em("Stripe", "notifications@stripe.example", "Payout of $18,400 is on the way", "Your payout is scheduled to arrive in 2 business days.", 40, "financial", false, false, null, false),
    em("Rachel Stone", "rachel@stonecpas.example", "Q4 estimated tax payment reminder", "Reminder that Q4 estimated payments are due January 15. Let me know if you'd like to review numbers.", 50, "financial", true, false, null),
    em("Jordan Reyes", "jordan@halcyon.example", "Contractor budget for December", "Contractor spend is running high this month — want to review before we approve more hours?", 6, "internal", true, false, null),
    em("Daniel Kim", "daniel@vertexcapital.example", "Intro: Chloe at Pulse Analytics", "Chloe is looking for a product design partner — I told her you're the best. Connecting you two here.", 72, "opportunity", false, true, "c-vertex", false),
    em("Gusto", "no-reply@gusto.example", "Payroll processed", "Payroll for this period was processed successfully.", 96, "financial", false, false, null, false),
    em("Sofia Rossi", "sofia@bloombotanicals.example", "Loving the storefront progress!", "The new product pages look amazing. Quick question on the checkout flow timing.", 12, "client", true, false, "c-bloom"),
    em("Figma", "news@figma.example", "What's new this month", "New features for design systems and dev handoff.", 110, "other", false, false, null, false),
  ];

  const competitors = [
    { ...base, id: id("cmp"), name: "Brightline Creative", website: "https://brightline.example", products: "Brand, web, video", pricing: "Project-based, ~$25k–$60k websites (from their public site)", positioning: "Full-service creative for mid-market", marketing: "Awards, conference talks", notes: "Entered manually — verify before relying on it.", sources: [], researched_at: null },
    { ...base, id: id("cmp"), name: "Pixel & Grain", website: "https://pixelgrain.example", products: "Shopify storefronts, e-commerce design", pricing: "Packages from $12k", positioning: "E-commerce specialists", marketing: "Shopify partner directory, case studies", notes: "Entered manually.", sources: [], researched_at: null },
  ];

  const integrations: Tables["integrations"][] = [];

  // ---------- Online booking ----------
  const booking_pages: Tables["booking_pages"][] = [{
    ...base, id: "bp-1", slug: "halcyon-studio", enabled: true, title: "Book time with Halcyon Studio", intro: "Pick a time that suits you and we'll take it from there.",
    timezone: typeof Intl === "undefined" ? "UTC" : Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", hours: DEFAULT_HOURS, blocked_dates: [], slot_step_minutes: 30, buffer_minutes: 15,
    min_notice_minutes: 240, max_days_ahead: 60, calendar_integration_id: null, send_invites: true, updated_at: created,
  }];
  const booking_services: Tables["booking_services"][] = [
    { ...base, id: "bs-1", name: "Intro call", description: "Tell us what you're working on and see if we're a fit.", duration_minutes: 30, price_label: "Free", location: "Video call", active: true, position: 0 },
    { ...base, id: "bs-2", name: "UX consultation", description: "A working session on one page or flow.", duration_minutes: 60, price_label: "$180", location: "Austin studio, 1200 E 6th St", active: true, position: 1 },
  ];
  const nextWeekday = (n: number) => { let day = 1; for (let left = n; ; day++) { const w = addDays(today, day).getDay(); if (w !== 0 && w !== 6 && --left === 0) return day; } };
  const booked = (name: string, email: string, day: number, h: number, service: (typeof booking_services)[number], notes: string | null): Tables["bookings"] => {
    const event = { ...ev(`${service.name} with ${name}`, day, h, service.duration_minutes, null, ["e-alex"], service.location ?? null), notes };
    events.push(event as (typeof events)[number]);
    return {
      ...base, id: id("bk"), service_id: service.id, service_name: service.name, client_id: null, event_id: event.id, name, email, phone: null, notes, start_at: event.start_at, end_at: event.end_at,
      location: service.location, timezone: booking_pages[0].timezone, status: "confirmed", cancelled_at: null, cancelled_by: null, manage_token: id("bt"), calendar_integration_id: null,
      external_event_id: null, calendar_status: "none", calendar_error: null, invited: false, emailed: false,
    };
  };
  const bookings: Tables["bookings"][] = [
    booked("Rosa Delgado", "rosa@fernwood.example", nextWeekday(2), 13, booking_services[0], "We're opening a second location and need a new site."),
    booked("Theo Park", "theo@parkandco.example", nextWeekday(3), 9, booking_services[1], null),
  ];

  const notifications: Tables["notifications"][] = [
    { ...base, id: id("n"), user_id: null, employee_id: null, kind: "timesheet_submitted", title: "3 timesheets need approval", body: "Priya, Sam and Lena submitted last week's timesheets.", link: "/team?tab=timesheets", read: false, created_at: iso(subDays(now, 1)) },
    { ...base, id: id("n"), user_id: null, employee_id: null, kind: "task_completed", title: "Bloom checkout UX review completed", body: "Maya Chen marked the task complete.", link: "/tasks", read: false, created_at: iso(subDays(now, 1)) },
    { ...base, id: id("n"), user_id: null, employee_id: "e-maya", kind: "task_assigned", title: "New task: Patient portal component audit", body: "Assigned by Jordan Reyes.", link: "/portal/tasks", read: false, created_at: iso(subDays(now, 2)) },
    { ...base, id: id("n"), user_id: null, employee_id: "e-maya", kind: "feedback", title: "Feedback on Bloom checkout UX review", body: "Jordan: Nice work, approved.", link: "/portal/activity", read: true, created_at: iso(subDays(now, 1)) },
  ];

  return {
    locations: [
      { ...base, id: "loc-1", name: "Austin studio", address: "1200 E 6th St, Austin, TX", is_primary: true },
    ],
    products,
    revenue_streams: [
      { ...base, id: "rs-1", name: "Monthly retainers", model: "Recurring", notes: "Northwind, Vertex, Orbit" },
      { ...base, id: "rs-2", name: "Project work", model: "Fixed fee milestones", notes: "Brand, web, UX audits" },
    ],
    vendors: [
      { ...base, id: "v-1", name: "Eastside Properties", category: "Rent & facilities", email: "leasing@eastside.example", phone: null, notes: null },
      { ...base, id: "v-2", name: "Freelance network", category: "Contractors", email: null, phone: null, notes: "Illustration and overflow development" },
      { ...base, id: "v-3", name: "Gusto", category: "Payroll", email: null, phone: null, notes: null },
      { ...base, id: "v-4", name: "PrintWorks", category: "Production", email: "orders@printworks.example", phone: null, notes: null },
    ],
    employees,
    clients,
    client_interactions,
    deals,
    contacts,
    invoices,
    payments,
    expenses,
    financial_records,
    projects,
    tasks,
    task_assignments,
    task_comments,
    events,
    shifts,
    time_entries,
    break_records,
    timesheets,
    timesheet_approvals,
    goals,
    milestones,
    documents,
    notifications,
    integrations,
    integration_items: [],
    bank_accounts: [],
    bank_transactions: [],
    integration_sync_runs: [],
    ai_provider_connections: [],
    ai_preferences: [],
    ai_usage: [],
    emails,
    ai_conversations: [],
    ai_messages: [],
    ai_recommendations: [],
    competitors,
    audit_logs: [],
    client_portal_users: [
      { ...base, id: "cp-northwind", client_id: "c-northwind", email: "olivia@northwindhealth.example", user_id: "demo-client", status: "active" as const, token_expires_at: null, accepted_at: iso(subDays(now, 40)), last_seen_at: iso(subDays(now, 1)) },
    ],
    quotes: [
      { ...base, id: "q-portal", client_id: "c-northwind", number: "Q-1002", title: "Patient portal redesign", issue_date: d(subDays(today, 3)), valid_until: d(addDays(today, 27)), status: "sent" as const, items: [{ description: "Discovery and user interviews", quantity: 1, unit_price: 4800 }, { description: "UX and interface design", quantity: 1, unit_price: 14500 }, { description: "Usability testing rounds", quantity: 2, unit_price: 1600 }], tax_rate: 0, total: 22500, notes: "Work can start two weeks after approval. Half is billed at the start and half on delivery.", revision: 1, sent_at: iso(subDays(now, 3)), responded_at: null, responded_by_name: null, responded_by_email: null, response_note: null, invoice_id: null, source: "demo" as const, created_at: iso(subDays(now, 3)) },
      { ...base, id: "q-report", client_id: "c-northwind", number: "Q-1001", title: "Annual report design", issue_date: d(subDays(today, 45)), valid_until: d(subDays(today, 15)), status: "approved" as const, items: [{ description: "Annual report design, 32 pages", quantity: 1, unit_price: 6200 }], tax_rate: 0, total: 6200, notes: null, revision: 1, sent_at: iso(subDays(now, 45)), responded_at: iso(subDays(now, 41)), responded_by_name: "Olivia Bennett", responded_by_email: "olivia@northwindhealth.example", response_note: "Looks good, please go ahead.", invoice_id: null, source: "demo" as const, created_at: iso(subDays(now, 45)) },
    ],
    client_files: [
      { ...base, id: "cf-1", client_id: "c-northwind", name: "Q4 roadmap review.pdf", storage_path: "demo/cf-1", mime_type: "application/pdf", size_bytes: 842000, from_client: false, uploaded_by: "Alex Morgan", created_at: iso(subDays(now, 6)) },
      { ...base, id: "cf-2", client_id: "c-northwind", name: "Updated logo files.zip", storage_path: "demo/cf-2", mime_type: "application/zip", size_bytes: 3120000, from_client: true, uploaded_by: "Olivia Bennett", created_at: iso(subDays(now, 2)) },
    ],
    client_messages: [
      { ...base, id: "cm-3", client_id: "c-northwind", from_client: true, author_name: "Olivia Bennett", body: "Thanks! I've added our updated logo files. Could testing start before the end of next month?", read_at: null, created_at: iso(subDays(now, 1)) },
      { ...base, id: "cm-2", client_id: "c-northwind", from_client: false, author_name: "Alex Morgan", body: "Hi Olivia, I've sent over the quote for the patient portal redesign. Happy to walk you through it.", read_at: iso(subDays(now, 2)), created_at: iso(subDays(now, 3)) },
    ],
    automations: [],
    automation_runs: [],
    role_permissions: [{ ...base, id: id("rp"), role: "manager" as const, permission: "approve_timesheets", allowed: true }],
    booking_pages,
    booking_services,
    bookings,
  };
}
