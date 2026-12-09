"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Check, ImagePlus } from "lucide-react";
import { toast } from "sonner";
import { Logo } from "@/components/app/logo";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Field, Spinner } from "@/components/app/primitives";
import { SimpleSelect } from "@/components/forms/form-utils";
import { useSession } from "@/lib/session";
import { imageToDataUrl } from "@/lib/image";
import { cn } from "@/lib/utils";
import { FullScreenLoader } from "@/components/providers/guards";
import { INDUSTRIES, SIZES, REVENUE_MODELS, CURRENCIES } from "@/lib/constants";

const STEPS = ["Your business", "Size & location", "Model & goals", "Connect data"];

export default function OnboardingPage() {
  const router = useRouter();
  const { status, createBusiness, mode, profile } = useSession();
  const [step, setStep] = React.useState(0);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState("");
  const [v, setV] = React.useState({
    name: "", logo_url: "", industry: "", website: "", description: "",
    location: "", employee_count: "", size: "", currency: "USD",
    revenue_model: "", goals_summary: "", details: "",
  });
  const set = (k: keyof typeof v, val: string) => setV((s) => ({ ...s, [k]: val }));

  React.useEffect(() => {
    if (status === "signed_out") router.replace("/signup");
    if (mode === "demo" && status === "ready") router.replace("/dashboard");
  }, [status, mode, router]);
  if (status === "loading") return <FullScreenLoader />;

  const next = () => {
    setError("");
    if (step === 0 && !v.name.trim()) return setError("Your business needs a name.");
    if (step === 0 && v.website && !/^https?:\/\//.test(v.website)) return setError("Website should start with https://");
    setStep((s) => s + 1);
  };

  const finish = async () => {
    setPending(true);
    try {
      await createBusiness({
        name: v.name.trim(),
        logo_url: v.logo_url || null,
        industry: v.industry || null,
        website: v.website || null,
        description: [v.description, v.details].filter(Boolean).join("\n\n") || null,
        location: v.location || null,
        employee_count: v.employee_count ? Number(v.employee_count) : null,
        size: v.size || null,
        currency: v.currency,
        revenue_model: v.revenue_model || null,
        goals_summary: v.goals_summary || null,
      });
      toast.success("Your workspace is ready");
      router.replace("/dashboard");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create the business.");
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="min-h-svh">
      <header className="mx-auto flex h-16 max-w-3xl items-center justify-between px-6">
        <Logo />
        <span className="text-xs text-muted-foreground">{profile?.email}</span>
      </header>
      <div className="mx-auto max-w-xl px-6 pt-6 pb-20">
        <ol className="mb-8 flex items-center gap-2">
          {STEPS.map((s, i) => (
            <li key={s} className="flex flex-1 flex-col gap-2">
              <span className={cn("h-1 rounded-full transition-[background-color,box-shadow] duration-500", i <= step ? "bg-brand shadow-[0_0_10px_-1px_var(--brand)]" : "bg-muted")} />
              <span className={cn("text-[11px] font-medium", i === step ? "text-foreground" : "text-muted-foreground")}>{s}</span>
            </li>
          ))}
        </ol>
        <h1 className="text-gradient text-[26px] leading-tight font-semibold tracking-[-0.03em]">
          {["Tell us about your business", "Where and how big", "How you make money", "Bring in your data"][step]}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {[
            "This personalizes your dashboard and gives OwnerOS AI context.",
            "Used for currency, team setup, and benchmarks.",
            "Your goals become trackable targets on the Goals page.",
            "Connect services or import files any time from My Business. Nothing is connected without your approval.",
          ][step]}
        </p>
        <div className="mt-8 grid gap-5">
          {step === 0 && (
            <>
              <div className="flex items-center gap-4">
                <label className="flex size-16 cursor-pointer items-center justify-center overflow-hidden rounded-xl border border-dashed bg-card hover:bg-muted">
                  {v.logo_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={v.logo_url} alt="Logo" className="size-full object-cover" />
                  ) : (
                    <ImagePlus className="size-5 text-muted-foreground" />
                  )}
                  <input type="file" accept="image/*" className="hidden" onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    try { set("logo_url", await imageToDataUrl(f)); } catch (err) { setError((err as Error).message); }
                  }} />
                </label>
                <div className="text-sm"><div className="font-medium">Logo</div><div className="text-xs text-muted-foreground">Optional · square works best</div></div>
              </div>
              <Field label="Business name"><Input value={v.name} onChange={(e) => set("name", e.target.value)} autoFocus /></Field>
              <Field label="Industry"><SimpleSelect value={v.industry || undefined} placeholder="Choose an industry" onChange={(x) => set("industry", x ?? "")} options={INDUSTRIES.map((i) => ({ value: i, label: i }))} /></Field>
              <Field label="Website"><Input value={v.website} placeholder="https://" onChange={(e) => set("website", e.target.value)} /></Field>
              <Field label="Description"><Textarea value={v.description} onChange={(e) => set("description", e.target.value)} placeholder="What you do and who you serve" /></Field>
            </>
          )}
          {step === 1 && (
            <>
              <Field label="Primary location"><Input value={v.location} placeholder="City, region" onChange={(e) => set("location", e.target.value)} /></Field>
              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                <Field label="Number of employees"><Input type="number" min={0} value={v.employee_count} onChange={(e) => set("employee_count", e.target.value)} /></Field>
                <Field label="Business size"><SimpleSelect value={v.size || undefined} placeholder="Choose" onChange={(x) => set("size", x ?? "")} options={SIZES.map((i) => ({ value: i, label: i }))} /></Field>
              </div>
              <Field label="Currency"><SimpleSelect value={v.currency} onChange={(x) => set("currency", x ?? "USD")} options={CURRENCIES.map((c) => ({ value: c, label: c }))} /></Field>
            </>
          )}
          {step === 2 && (
            <>
              <Field label="Revenue model"><SimpleSelect value={v.revenue_model || undefined} placeholder="Choose" onChange={(x) => set("revenue_model", x ?? "")} options={REVENUE_MODELS.map((i) => ({ value: i, label: i }))} /></Field>
              <Field label="Business goals" hint="e.g. Reach $100k monthly revenue, hire two people, launch a product"><Textarea value={v.goals_summary} onChange={(e) => set("goals_summary", e.target.value)} /></Field>
              <Field label="Anything else OwnerOS should know?"><Textarea value={v.details} onChange={(e) => set("details", e.target.value)} placeholder="Busy seasons, key products, biggest challenges…" /></Field>
            </>
          )}
          {step === 3 && (
            <div className="grid gap-2">
              {[
                ["Accounting", "QuickBooks or Xero — read-only sync of invoices, expenses, and balances"],
                ["Payments", "Stripe — payouts and customer revenue (read-only)"],
                ["Email & calendar", "Gmail, Outlook, Google Calendar, Microsoft Calendar"],
                ["Spreadsheets", "Import CSV or Excel files of past revenue and expenses"],
              ].map(([t, d]) => (
                <div key={t} className="surface surface-interactive flex items-start gap-3 rounded-xl border p-4">
                  <Check className="mt-0.5 size-4 text-brand" />
                  <div><div className="text-sm font-medium">{t}</div><div className="text-xs text-muted-foreground">{d}</div></div>
                </div>
              ))}
              <p className="mt-2 text-xs text-muted-foreground">You&apos;ll find these under My Business → Connections after setup. You can also start by entering data manually.</p>
            </div>
          )}
          {error && <p className="text-sm text-destructive">{error}</p>}
          <div className="flex justify-between pt-2">
            <Button variant="ghost" onClick={() => setStep((s) => Math.max(0, s - 1))} disabled={step === 0}>Back</Button>
            {step < STEPS.length - 1 ? (
              <Button onClick={next}>Continue</Button>
            ) : (
              <Button onClick={finish} disabled={pending}>{pending && <Spinner />} Create my workspace</Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
