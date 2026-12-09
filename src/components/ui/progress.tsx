import * as React from "react";
import { cn } from "@/lib/utils";

function Progress({
  value,
  className,
  indicatorClassName,
}: {
  value: number;
  className?: string;
  indicatorClassName?: string;
}) {
  const v = Math.max(0, Math.min(100, value || 0));
  return (
    <div
      role="progressbar"
      aria-valuenow={Math.round(v)}
      aria-valuemin={0}
      aria-valuemax={100}
      className={cn("relative h-1.5 w-full overflow-hidden rounded-full bg-muted", className)}
    >
      <div
        className={cn("h-full rounded-full bg-[linear-gradient(90deg,var(--brand),color-mix(in_oklab,var(--brand)_55%,var(--aurora)))] transition-[width] duration-700 ease-out-soft", indicatorClassName)}
        style={{ width: `${v}%` }}
      />
    </div>
  );
}
export { Progress };
