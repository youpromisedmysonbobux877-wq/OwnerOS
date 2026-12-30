"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, LineChart, Users, Sparkles, Clock, FolderLock, Target, ShieldCheck, Briefcase } from "lucide-react";
import { Logo } from "@/components/app/logo";
import { BrandHomeLink } from "@/components/app/brand-home-link";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/app/theme-toggle";
import { useSession } from "@/lib/session";

const FEATURES = [
  { icon: LineChart, title: "Financial command center", body: "Revenue, expenses, cash, receivables, and transparent forecasts — with every estimate labeled." },
  { icon: Sparkles, title: "OwnerOS AI", body: "An advisor that reads your authorized data, separates facts from assumptions, and never invents numbers." },
  { icon: Users, title: "Clients & relationships", body: "CRM, pipeline, Quick Dial, and relationship health built on signals you can see and tune." },
  { icon: Briefcase, title: "Team operations", body: "Delegate work, track progress, and give every employee a secure portal of their own." },
  { icon: Clock, title: "Time clock & timesheets", body: "Server-timestamped clock-in, breaks, overtime rules, approvals, and a full audit trail." },
  { icon: FolderLock, title: "Business Vault", body: "Contracts, licenses, and policies in one place, with role-based access and expiry reminders." },
  { icon: Target, title: "Goals & growth", body: "Measurable goals that update from your real numbers, plus milestones and risk flags." },
  { icon: ShieldCheck, title: "Secure by design", body: "Row-level security, strict business isolation, read-only financial access, server-side keys." },
];

export default function Landing() {
  const { startDemo, status } = useSession();
  const router = useRouter();
  return (
    <div className="relative min-h-svh overflow-hidden">
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[1000px] bg-[radial-gradient(65%_55%_at_50%_30%,color-mix(in_oklab,var(--brand)_11%,transparent),transparent_80%)]" />
      {/* Horizon grid: a faint perspective plane under the hero, masked so it fades into the field. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-[120px] h-[620px] opacity-60 [mask-image:radial-gradient(60%_70%_at_50%_30%,black,transparent_75%)] [background-image:linear-gradient(to_right,var(--border)_1px,transparent_1px),linear-gradient(to_bottom,var(--border)_1px,transparent_1px)] [background-size:56px_56px]"
      />
      <header className="relative z-10 mx-auto flex h-16 max-w-6xl items-center justify-between px-6">
        <BrandHomeLink href="/"><Logo /></BrandHomeLink>
        <div className="flex items-center gap-2">
          <ThemeToggle />
          {status === "ready" ? (
            <Button size="sm" asChild><Link href="/dashboard">Open dashboard</Link></Button>
          ) : (
            <>
              <Button size="sm" variant="ghost" asChild><Link href="/login">Sign in</Link></Button>
              <Button size="sm" asChild><Link href="/signup">Get started</Link></Button>
            </>
          )}
        </div>
      </header>
      <section className="stagger relative mx-auto max-w-4xl px-6 pt-20 pb-20 text-center sm:pt-28">
        <div>
          <div className="glass mx-auto mb-6 inline-flex items-center gap-2 rounded-full border bg-card px-3 py-1 text-xs text-muted-foreground shadow-[inset_0_1px_0_var(--edge-light)]">
            <span className="size-1.5 rounded-full bg-brand shadow-[0_0_10px_var(--brand)]" /> The operating system for business owners
          </div>
        </div>
        <h1 className="text-gradient text-balance text-4xl leading-[1.05] font-semibold tracking-[-0.045em] sm:text-[64px]">Run your entire business from one calm, intelligent dashboard.</h1>
        <p className="mx-auto mt-5 max-w-2xl text-pretty text-[15px] text-muted-foreground sm:text-lg">
          Finances, clients, employees, hours, projects, documents, and goals — connected, and explained by an AI advisor that knows the difference between your data and a guess.
        </p>
        <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
          <Button size="lg" asChild>
            <Link href="/signup">Create your workspace <ArrowRight className="size-4" /></Link>
          </Button>
          <Button
            size="lg"
            variant="outline"
            onClick={() => {
              startDemo("owner");
              router.push("/dashboard");
            }}
          >
            Explore the demo
          </Button>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">The demo uses a fictional company. Nothing you do there touches real data.</p>
      </section>
      <section className="relative mx-auto max-w-6xl px-6 pb-24">
        <div className="hairline-gradient mb-14" />
        <div className="surface reveal-on-scroll grid grid-cols-1 gap-px overflow-hidden rounded-2xl border bg-border sm:grid-cols-2 lg:grid-cols-4">
          {FEATURES.map((f) => (
            <div key={f.title} className="group/feature relative bg-card-solid/90 p-6 transition-colors duration-300 hover:bg-card-solid/60">
              <span aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(80%_60%_at_0%_0%,color-mix(in_oklab,var(--brand)_10%,transparent),transparent)] opacity-0 transition-opacity duration-500 group-hover/feature:opacity-100" />
              <span className="relative flex size-9 items-center justify-center rounded-lg border bg-card shadow-[inset_0_1px_0_var(--edge-light)] transition-colors duration-300 group-hover/feature:border-[color-mix(in_oklab,var(--brand)_40%,var(--border))]">
                <f.icon className="size-[18px] text-brand" />
              </span>
              <h3 className="relative mt-4 text-sm font-semibold">{f.title}</h3>
              <p className="relative mt-1.5 text-[13px] leading-relaxed text-muted-foreground">{f.body}</p>
            </div>
          ))}
        </div>
        <div className="mt-10 flex flex-col items-center justify-between gap-3 border-t pt-8 text-xs text-muted-foreground sm:flex-row">
          <BrandHomeLink href="/"><Logo className="opacity-80" /></BrandHomeLink>
          <span>OwnerOS never initiates payments or sends email without your explicit approval.</span>
        </div>
      </section>
    </div>
  );
}
