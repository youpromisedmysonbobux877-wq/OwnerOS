"use client";
import * as React from "react";
import { AlertTriangle, ArrowDownRight, ArrowUpRight, FlaskConical, Inbox, Loader2, Minus, ShieldCheck, PencilLine, Upload, Calculator } from "lucide-react";
import { cn } from "@/lib/utils";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip } from "@/components/ui/tooltip";
import { useSession } from "@/lib/session";
import type { DataSource } from "@/lib/types";

export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  eyebrow?: React.ReactNode;
}) {
  return (
    <div className="mb-7 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {eyebrow && <div className="mb-2 text-xs font-medium text-muted-foreground">{eyebrow}</div>}
        <h1 className={cn("text-[24px] leading-tight font-semibold tracking-[-0.03em] text-balance sm:text-[26px]", typeof title === "string" && "text-gradient")}>{title}</h1>
        {description && <p className="mt-1.5 max-w-2xl text-[13.5px] leading-relaxed text-muted-foreground text-pretty">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

const SOURCE_META: Record<DataSource, { label: string; icon: React.ComponentType<{ className?: string }>; cls: string; tip: string }> = {
  demo: { label: "Demo data", icon: FlaskConical, cls: "bg-warning-soft text-warning", tip: "Fictional sample data for exploring OwnerOS. Not real business information." },
  connected: { label: "Verified · connected", icon: ShieldCheck, cls: "bg-success-soft text-success", tip: "Synced from a connected account." },
  manual: { label: "Manually entered", icon: PencilLine, cls: "bg-secondary text-muted-foreground", tip: "Entered by someone on your team." },
  import: { label: "Imported", icon: Upload, cls: "bg-brand-soft text-brand", tip: "Imported from a CSV or Excel file." },
  estimate: { label: "Estimate", icon: Calculator, cls: "bg-brand-soft text-brand", tip: "Calculated projection — not an actual result." },
};

export function SourceBadge({ source, className }: { source: DataSource; className?: string }) {
  const m = SOURCE_META[source];
  const Icon = m.icon;
  return (
    <Tooltip content={m.tip}>
      <span className={cn("inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium whitespace-nowrap", m.cls, className)}>
        <Icon className="size-3" />
        {m.label}
      </span>
    </Tooltip>
  );
}

/** Shows "Demo data" in demo mode, nothing in live mode (live rows carry their own source badges). */
export function DemoTag({ className }: { className?: string }) {
  const { mode } = useSession();
  if (mode !== "demo") return null;
  return <SourceBadge source="demo" className={className} />;
}

export function Delta({ value, invert, suffix = "%", className }: { value: number | null; invert?: boolean; suffix?: string; className?: string }) {
  if (value == null || !Number.isFinite(value)) return <span className={cn("text-xs text-muted-foreground", className)}>—</span>;
  const up = value > 0.05;
  const down = value < -0.05;
  const good = invert ? down : up;
  const bad = invert ? up : down;
  const Icon = up ? ArrowUpRight : down ? ArrowDownRight : Minus;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 text-xs font-medium tabular",
        good && "text-success",
        bad && "text-destructive",
        !good && !bad && "text-muted-foreground",
        className,
      )}
    >
      <Icon className="size-3.5" />
      {Math.abs(value).toFixed(1)}
      {suffix}
    </span>
  );
}

export function StatCard({
  label,
  value,
  delta,
  deltaLabel,
  invert,
  hint,
  icon: Icon,
  className,
  loading,
  footer,
}: {
  label: string;
  value: React.ReactNode;
  delta?: number | null;
  deltaLabel?: string;
  invert?: boolean;
  hint?: React.ReactNode;
  icon?: React.ComponentType<{ className?: string }>;
  className?: string;
  loading?: boolean;
  footer?: React.ReactNode;
}) {
  return (
    <Card className={cn("surface-interactive group/stat relative overflow-hidden p-4", className)}>
      <span aria-hidden className="pointer-events-none absolute inset-x-6 top-0 h-px bg-[linear-gradient(90deg,transparent,color-mix(in_oklab,var(--brand)_70%,transparent),transparent)] opacity-0 transition-opacity duration-500 group-hover/stat:opacity-100" />
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12px] font-medium text-muted-foreground">{label}</span>
        {Icon && <Icon className="size-3.5 text-muted-foreground/70 transition-colors duration-300 group-hover/stat:text-brand" />}
      </div>
      {loading ? (
        <Skeleton className="mt-2.5 h-7 w-28" />
      ) : (
        <div className="mt-1.5 text-[22px] font-semibold tracking-[-0.03em] leading-tight tabular">{value}</div>
      )}
      {(delta !== undefined || hint) && (
        <div className="mt-1.5 flex items-center gap-1.5 text-xs text-muted-foreground">
          {delta !== undefined && <Delta value={delta ?? null} invert={invert} />}
          {deltaLabel && <span>{deltaLabel}</span>}
          {hint && <span className="truncate">{hint}</span>}
        </div>
      )}
      {footer}
    </Card>
  );
}

export function EmptyState({
  icon: Icon = Inbox,
  title,
  description,
  action,
  className,
}: {
  icon?: React.ComponentType<{ className?: string }>;
  title: string;
  description?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center justify-center rounded-xl border border-dashed border-border-strong bg-[radial-gradient(60%_80%_at_50%_0%,color-mix(in_oklab,var(--brand)_6%,transparent),transparent)] px-6 py-12 text-center", className)}>
      <div className="mb-3 flex size-10 items-center justify-center rounded-full border bg-card shadow-[inset_0_1px_0_var(--edge-light)]">
        <Icon className="size-5 text-muted-foreground" />
      </div>
      <div className="text-sm font-medium">{title}</div>
      {description && <p className="mt-1 max-w-sm text-[13px] text-muted-foreground">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="flex items-start gap-3 rounded-xl border border-destructive/30 bg-danger-soft p-4 text-sm">
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" />
      <div className="flex-1">
        <div className="font-medium text-destructive">Something went wrong</div>
        <div className="mt-0.5 text-muted-foreground">{message}</div>
      </div>
      {onRetry && (
        <Button size="sm" variant="outline" onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  );
}

export function LoadingBlock({ rows = 3, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn("space-y-2", className)}>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-10 w-full" />
      ))}
    </div>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn("size-4 animate-spin", className)} />;
}

export function SectionCard({
  title,
  description,
  action,
  children,
  className,
  contentClassName,
  tag,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  contentClassName?: string;
  tag?: React.ReactNode;
}) {
  return (
    <Card className={cn("flex flex-col", className)}>
      <div className="flex items-start justify-between gap-3 px-5 pt-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="text-[14px] font-semibold tracking-[-0.015em]">{title}</h3>
            {tag}
          </div>
          {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
        </div>
        {action}
      </div>
      <div className={cn("flex-1 px-5 pb-5 pt-3", contentClassName)}>{children}</div>
    </Card>
  );
}

export function Field({ label, children, hint, error, className }: { label: string; children: React.ReactNode; hint?: string; error?: string; className?: string }) {
  return (
    <div className={cn("grid gap-1.5", className)}>
      <label className="text-[12.5px] font-medium text-foreground/85">{label}</label>
      {children}
      {error ? <p className="text-xs text-destructive">{error}</p> : hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

export function StatusDot({ tone }: { tone: "good" | "warning" | "critical" | "neutral" | "brand" }) {
  return (
    <span
      className={cn(
        "inline-block size-1.5 rounded-full",
        tone === "good" && "bg-[#0aac23]",
        tone === "warning" && "bg-[#fbb315]",
        tone === "critical" && "bg-[#dc3c3d]",
        tone === "neutral" && "bg-muted-foreground/50",
        tone === "brand" && "bg-brand",
      )}
    />
  );
}
