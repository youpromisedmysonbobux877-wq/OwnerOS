import * as React from "react";
import { cn } from "@/lib/utils";

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "flex min-h-20 w-full rounded-lg border border-input bg-card hover:border-border-strong transition-[color,border-color,box-shadow] duration-200 px-3 py-2 text-sm shadow-xs outline-none placeholder:text-muted-foreground/70 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/20 focus-visible:shadow-[0_0_0_1px_var(--ring),0_0_24px_-6px_color-mix(in_oklab,var(--brand)_50%,transparent)] disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}
export { Textarea };
