"use client";
import * as React from "react";
import Link from "next/link";
import { AlertOctagon, AlertTriangle, Info, Check, X, ListPlus, ArrowUpRight } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { useInsightActions } from "@/lib/hooks";
import type { Insight } from "@/lib/insights";
import { useQuickActions } from "@/components/forms/quick-actions";
import { cn } from "@/lib/utils";

export const SEVERITY = {
  critical: { icon: AlertOctagon, cls: "text-[#dc3c3d]", label: "Critical" },
  warning: { icon: AlertTriangle, cls: "text-[#c98a00] dark:text-[#fbb315]", label: "Needs attention" },
  info: { icon: Info, cls: "text-muted-foreground", label: "Info" },
} as const;

export function InsightRow({ insight, compact, rank }: { insight: Insight; compact?: boolean; rank?: number }) {
  const { setStatus } = useInsightActions();
  const { open } = useQuickActions();
  const S = SEVERITY[insight.severity];
  return (
    <div className={cn("group flex items-start gap-3 rounded-lg py-2.5", !compact && "border-b last:border-0")}>
      {rank ? (
        <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-[11px] font-semibold text-primary-foreground">{rank}</span>
      ) : (
        <Tooltip content={S.label}>
          <S.icon className={cn("mt-0.5 size-4 shrink-0", S.cls)} aria-label={S.label} />
        </Tooltip>
      )}
      <div className="min-w-0 flex-1">
        <Link href={insight.link} className="block text-[13px] font-medium leading-snug hover:underline">{insight.title}</Link>
        <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{insight.detail}</p>
      </div>
      <div className="flex shrink-0 items-center gap-0.5 opacity-100 transition sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
        {insight.action?.taskTitle && (
          <Tooltip content="Turn into a task">
            <Button size="icon-sm" variant="ghost" aria-label="Turn into a task" onClick={() => open("task", { task: { title: insight.action!.taskTitle, client_id: insight.action!.clientId ?? null, description: insight.detail } })}>
              <ListPlus className="size-3.5" />
            </Button>
          </Tooltip>
        )}
        <Tooltip content="Mark complete">
          <Button size="icon-sm" variant="ghost" aria-label="Mark complete" onClick={async () => { await setStatus(insight, "done"); toast.success("Marked complete"); }}>
            <Check className="size-3.5" />
          </Button>
        </Tooltip>
        <Tooltip content="Dismiss">
          <Button size="icon-sm" variant="ghost" aria-label="Dismiss" onClick={async () => { await setStatus(insight, "dismissed"); toast("Dismissed"); }}>
            <X className="size-3.5" />
          </Button>
        </Tooltip>
        <Tooltip content="Open">
          <Button size="icon-sm" variant="ghost" asChild aria-label="Open">
            <Link href={insight.link}><ArrowUpRight className="size-3.5" /></Link>
          </Button>
        </Tooltip>
      </div>
    </div>
  );
}
