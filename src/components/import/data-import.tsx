"use client";
import * as React from "react";
import Papa from "papaparse";
import { FileSpreadsheet, Upload, CheckCircle2, AlertTriangle, Download } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Field } from "@/components/app/primitives";
import { SimpleSelect } from "@/components/forms/form-utils";
import { useStore, useTable } from "@/lib/data/store";
import { downloadFile, toCsv, formatNumber } from "@/lib/utils";

type Cell = string | number | boolean | Date | null;
type Kind = "date" | "month" | "money" | "text" | "email";

interface TargetField { key: string; label: string; kind: Kind; required?: boolean; aliases: string[] }
interface Target { id: "expenses" | "invoices" | "financial_records" | "clients"; label: string; description: string; fields: TargetField[] }

export const IMPORT_TARGETS: Target[] = [
  {
    id: "expenses", label: "Expenses", description: "One row per expense.",
    fields: [
      { key: "date", label: "Date", kind: "date", required: true, aliases: ["date", "transaction date", "posted", "posting date"] },
      { key: "amount", label: "Amount", kind: "money", required: true, aliases: ["amount", "total", "debit", "cost", "value"] },
      { key: "category", label: "Category", kind: "text", aliases: ["category", "type", "account"] },
      { key: "vendor", label: "Vendor", kind: "text", aliases: ["vendor", "payee", "merchant", "supplier", "name"] },
      { key: "description", label: "Description", kind: "text", aliases: ["description", "memo", "notes", "details"] },
    ],
  },
  {
    id: "invoices", label: "Invoices", description: "One row per invoice. Clients are matched by name or company.",
    fields: [
      { key: "number", label: "Invoice #", kind: "text", required: true, aliases: ["invoice", "invoice #", "invoice number", "number", "no", "num"] },
      { key: "client", label: "Client", kind: "text", aliases: ["client", "customer", "company", "customer name", "bill to"] },
      { key: "issue_date", label: "Issue date", kind: "date", required: true, aliases: ["issue date", "date", "invoice date", "created"] },
      { key: "due_date", label: "Due date", kind: "date", aliases: ["due date", "due"] },
      { key: "total", label: "Total", kind: "money", required: true, aliases: ["total", "amount", "invoice total", "value"] },
      { key: "amount_paid", label: "Amount paid", kind: "money", aliases: ["paid", "amount paid", "payments"] },
    ],
  },
  {
    id: "financial_records", label: "Monthly totals", description: "Historical monthly figures: revenue, expenses, cash balance, payables.",
    fields: [
      { key: "period", label: "Month", kind: "month", required: true, aliases: ["month", "period", "date"] },
      { key: "kind", label: "Type", kind: "text", required: true, aliases: ["type", "kind", "metric"] },
      { key: "amount", label: "Amount", kind: "money", required: true, aliases: ["amount", "value", "total"] },
      { key: "category", label: "Category", kind: "text", aliases: ["category", "account"] },
    ],
  },
  {
    id: "clients", label: "Clients", description: "One row per client or customer.",
    fields: [
      { key: "name", label: "Contact name", kind: "text", required: true, aliases: ["name", "contact", "contact name", "full name"] },
      { key: "company", label: "Company", kind: "text", aliases: ["company", "organization", "business", "account"] },
      { key: "email", label: "Email", kind: "email", aliases: ["email", "e-mail", "email address"] },
      { key: "phone", label: "Phone", kind: "text", aliases: ["phone", "phone number", "mobile", "tel"] },
      { key: "category", label: "Category", kind: "text", aliases: ["category", "segment", "industry", "type"] },
    ],
  },
];

const RECORD_KINDS: Record<string, string> = { revenue: "revenue", income: "revenue", sales: "revenue", expense: "expense", expenses: "expense", costs: "expense", cash: "cash_balance", "cash balance": "cash_balance", cash_balance: "cash_balance", payables: "accounts_payable", "accounts payable": "accounts_payable", accounts_payable: "accounts_payable", ap: "accounts_payable" };

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9#]+/g, " ").trim();

function toIsoDate(v: Cell): string | null {
  if (v == null || v === "") return null;
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  if (typeof v === "number") {
    // Excel serial date
    if (v > 20000 && v < 80000) return new Date(Math.round((v - 25569) * 86400 * 1000)).toISOString().slice(0, 10);
    return null;
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${(m[3] ?? "1").padStart(2, "0")}`;
  m = s.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{2,4})$/); // assume US M/D/Y
  if (m) { const y = m[3].length === 2 ? `20${m[3]}` : m[3]; return `${y}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`; }
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

function toMoney(v: Cell): number | null {
  if (v == null || v === "") return null;
  if (typeof v === "number") return v;
  const s = String(v).trim();
  const neg = /^\(.*\)$/.test(s) || s.startsWith("-");
  const n = Number(s.replace(/[^0-9.]/g, ""));
  if (!isFinite(n) || s.replace(/[^0-9]/g, "") === "") return null;
  return neg ? -n : n;
}

interface Parsed { headers: string[]; rows: Cell[][] }

async function parseFile(file: File): Promise<Parsed> {
  if (file.size > 10 * 1024 * 1024) throw new Error("Files up to 10 MB are supported.");
  const name = file.name.toLowerCase();
  let grid: Cell[][];
  if (name.endsWith(".xlsx")) {
    const { readSheet } = await import("read-excel-file/browser");
    grid = (await readSheet(file)) as unknown as Cell[][];
  } else if (name.endsWith(".csv") || name.endsWith(".txt")) {
    const text = await file.text();
    const res = Papa.parse<string[]>(text, { skipEmptyLines: true });
    grid = res.data;
  } else {
    throw new Error("Upload a .csv or .xlsx file. Older .xls files can be re-saved as .xlsx.");
  }
  const [head, ...rows] = grid;
  if (!head?.length) throw new Error("The file looks empty.");
  return { headers: head.map((h) => String(h ?? "").trim()), rows: rows.filter((r) => r.some((c) => c !== null && c !== "")) };
}

function autoMap(target: Target, headers: string[]): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  const used = new Set<number>();
  for (const f of target.fields) {
    let idx = headers.findIndex((h, i) => !used.has(i) && f.aliases.includes(norm(h)));
    if (idx < 0) idx = headers.findIndex((h, i) => !used.has(i) && f.aliases.some((a) => norm(h).includes(a)));
    out[f.key] = idx >= 0 ? idx : null;
    if (idx >= 0) used.add(idx);
  }
  return out;
}

interface RowResult { values: Record<string, unknown>; errors: string[] }

export function DataImport({ defaultTarget = "expenses", targets }: { defaultTarget?: Target["id"]; targets?: Target["id"][] }) {
  const store = useStore();
  const clients = useTable("clients").data;
  const available = IMPORT_TARGETS.filter((t) => !targets || targets.includes(t.id));
  const [targetId, setTargetId] = React.useState<Target["id"]>(defaultTarget);
  const target = IMPORT_TARGETS.find((t) => t.id === targetId)!;
  const [file, setFile] = React.useState<File | null>(null);
  const [parsed, setParsed] = React.useState<Parsed | null>(null);
  const [mapping, setMapping] = React.useState<Record<string, number | null>>({});
  const [error, setError] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [done, setDone] = React.useState<number | null>(null);

  const onFile = async (f: File) => {
    setError(""); setDone(null); setFile(f);
    try {
      const p = await parseFile(f);
      setParsed(p);
      setMapping(autoMap(target, p.headers));
    } catch (e) {
      setParsed(null); setError((e as Error).message);
    }
  };
  React.useEffect(() => { if (parsed) setMapping(autoMap(target, parsed.headers)); }, [targetId]); // eslint-disable-line react-hooks/exhaustive-deps

  const results: RowResult[] = React.useMemo(() => {
    if (!parsed) return [];
    return parsed.rows.map((row) => {
      const values: Record<string, unknown> = {};
      const errors: string[] = [];
      for (const f of target.fields) {
        const idx = mapping[f.key];
        const raw = idx == null ? null : row[idx] ?? null;
        let v: unknown = raw;
        if (f.kind === "date" || f.kind === "month") {
          const d = toIsoDate(raw);
          v = d && f.kind === "month" ? `${d.slice(0, 7)}-01` : d;
          if (raw != null && raw !== "" && !d) errors.push(`${f.label}: unreadable date`);
        } else if (f.kind === "money") {
          v = toMoney(raw);
          if (raw != null && raw !== "" && v == null) errors.push(`${f.label}: not a number`);
        } else {
          v = raw == null || raw === "" ? null : String(raw).trim();
          if (f.kind === "email" && v && !/^\S+@\S+\.\S+$/.test(v as string)) errors.push("Email looks invalid");
        }
        if (f.required && (v == null || v === "")) errors.push(`${f.label} is missing`);
        values[f.key] = v;
      }
      if (target.id === "financial_records" && values.kind) {
        const k = RECORD_KINDS[norm(String(values.kind))];
        if (!k) errors.push("Type must be revenue, expense, cash balance, or payables");
        values.kind = k;
      }
      return { values, errors };
    });
  }, [parsed, mapping, target]);

  const valid = results.filter((r) => r.errors.length === 0);
  const missingRequired = target.fields.filter((f) => f.required && mapping[f.key] == null);

  const findClient = (name: unknown) => {
    if (!name) return null;
    const n = norm(String(name));
    return clients.find((c) => norm(c.company ?? "") === n || norm(c.name) === n)?.id ?? null;
  };

  const runImport = async () => {
    setBusy(true);
    try {
      const v = valid.map((r) => r.values);
      if (target.id === "expenses") {
        await store.insertMany("expenses", v.map((x) => ({ date: x.date as string, amount: Math.abs(x.amount as number), category: (x.category as string) || "Other", vendor: (x.vendor as string) ?? null, description: (x.description as string) ?? null, recurring: false, recurrence: null, receipt_path: null, source: "import" as const })));
      } else if (target.id === "invoices") {
        await store.insertMany("invoices", v.map((x) => {
          const total = x.total as number;
          const paid = Math.min((x.amount_paid as number) ?? 0, total);
          const due = (x.due_date as string) ?? (x.issue_date as string);
          return { number: String(x.number), client_id: findClient(x.client), project_id: null, issue_date: x.issue_date as string, due_date: due, status: paid >= total ? "paid" as const : paid > 0 ? "partial" as const : "sent" as const, items: [{ description: "Imported invoice", quantity: 1, unit_price: total }], tax_rate: 0, total, amount_paid: paid, notes: x.client && !findClient(x.client) ? `Client on file: ${x.client}` : null, source: "import" as const };
        }));
      } else if (target.id === "financial_records") {
        await store.insertMany("financial_records", v.map((x) => ({ period: x.period as string, kind: x.kind as "revenue", amount: x.amount as number, category: (x.category as string) ?? null, source: "import" as const })));
      } else {
        await store.insertMany("clients", v.map((x) => ({ name: x.name as string, company: (x.company as string) ?? null, email: (x.email as string) ?? null, phone: (x.phone as string) ?? null, category: (x.category as string) ?? null, status: "active" as const, tags: ["imported"], notes: null, preferences: null, website: null, last_interaction_at: null, next_follow_up: null, important: false })));
      }
      setDone(valid.length);
      toast.success(`Imported ${valid.length} ${target.label.toLowerCase()}`);
      setParsed(null); setFile(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const template = () => {
    const header = target.fields.map((f) => f.label);
    const sample: Record<Target["id"], string[]> = {
      expenses: ["2026-11-03", "129.00", "Software", "Figma", "Team plan"],
      invoices: ["INV-1001", "Acme Co", "2026-11-01", "2026-12-01", "4500", "0"],
      financial_records: ["2026-10", "revenue", "48000", ""],
      clients: ["Jamie Rivera", "Acme Co", "jamie@example.com", "555-0100", "Retail"],
    };
    const rows = [Object.fromEntries(header.map((h, i) => [h, sample[target.id][i] ?? ""]))];
    downloadFile(`owneros-${target.id}-template.csv`, toCsv(rows));
  };

  return (
    <div className="grid gap-5">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-[220px_1fr]">
        <Field label="Import into">
          <SimpleSelect value={targetId} onChange={(v) => setTargetId(v as Target["id"])} options={available.map((t) => ({ value: t.id, label: t.label }))} />
        </Field>
        <Field label="File" hint={`${target.description} CSV or Excel (.xlsx), up to 10 MB.`}>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" asChild>
              <label className="cursor-pointer"><Upload className="size-3.5" /> {file ? "Choose another file" : "Choose file"}<input type="file" accept=".csv,.xlsx,.txt" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void onFile(f); e.target.value = ""; }} /></label>
            </Button>
            {file && <span className="flex items-center gap-1.5 text-[13px] text-muted-foreground"><FileSpreadsheet className="size-3.5" />{file.name}</span>}
            <Button variant="ghost" size="sm" onClick={template}><Download className="size-3.5" /> Template</Button>
          </div>
        </Field>
      </div>

      {error && <p className="flex items-center gap-2 rounded-lg bg-danger-soft px-3 py-2 text-[13px] text-danger"><AlertTriangle className="size-4" />{error}</p>}
      {done != null && <p className="flex items-center gap-2 rounded-lg bg-success-soft px-3 py-2 text-[13px] text-success"><CheckCircle2 className="size-4" />Imported {done} rows. They are labeled “Imported” wherever they appear.</p>}

      {parsed && (
        <>
          <div>
            <div className="mb-2 text-[12.5px] font-medium">Match columns</div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {target.fields.map((f) => (
                <Field key={f.key} label={`${f.label}${f.required ? " *" : ""}`}>
                  <SimpleSelect value={mapping[f.key] == null ? undefined : String(mapping[f.key])} allowNone="Not in file" onChange={(v) => setMapping((m) => ({ ...m, [f.key]: v ? Number(v) : null }))} options={parsed.headers.map((h, i) => ({ value: String(i), label: h || `Column ${i + 1}` }))} />
                </Field>
              ))}
            </div>
          </div>
          <div>
            <div className="mb-2 flex flex-wrap items-center gap-2 text-[12.5px]">
              <span className="font-medium">Preview</span>
              <Badge variant="success">{formatNumber(valid.length)} ready</Badge>
              {results.length - valid.length > 0 && <Badge variant="danger">{results.length - valid.length} with problems (skipped)</Badge>}
            </div>
            <div className="max-h-80 overflow-auto rounded-xl border scrollbar-thin">
              <Table>
                <TableHeader><TableRow>{target.fields.map((f) => <TableHead key={f.key}>{f.label}</TableHead>)}<TableHead>Check</TableHead></TableRow></TableHeader>
                <TableBody>
                  {results.slice(0, 50).map((r, i) => (
                    <TableRow key={i}>
                      {target.fields.map((f) => <TableCell key={f.key} className="tabular">{r.values[f.key] == null ? <span className="text-muted-foreground">—</span> : String(r.values[f.key])}</TableCell>)}
                      <TableCell>{r.errors.length ? <span className="text-xs text-danger">{r.errors.join("; ")}</span> : <CheckCircle2 className="size-3.5 text-success" />}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            {results.length > 50 && <p className="mt-1.5 text-xs text-muted-foreground">Showing the first 50 of {results.length} rows.</p>}
          </div>
          <div className="flex items-center justify-end gap-2">
            {missingRequired.length > 0 && <span className="text-xs text-danger">Match {missingRequired.map((f) => f.label).join(", ")} to continue.</span>}
            <Button variant="outline" onClick={() => { setParsed(null); setFile(null); }}>Cancel</Button>
            <Button disabled={busy || valid.length === 0 || missingRequired.length > 0} onClick={runImport}>{busy ? "Importing…" : `Import ${valid.length} rows`}</Button>
          </div>
        </>
      )}
    </div>
  );
}
