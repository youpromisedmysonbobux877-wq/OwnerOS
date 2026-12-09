import * as React from "react";
import { cn } from "@/lib/utils";

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "flex h-9 w-full min-w-0 rounded-lg border border-input bg-card hover:border-border-strong transition-[color,border-color,box-shadow] duration-200 px-3 py-1 text-sm shadow-xs outline-none placeholder:text-muted-foreground/70 file:border-0 file:bg-transparent file:text-sm file:font-medium disabled:cursor-not-allowed disabled:opacity-50 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/20 focus-visible:shadow-[0_0_0_1px_var(--ring),0_0_24px_-6px_color-mix(in_oklab,var(--brand)_50%,transparent)] aria-invalid:border-destructive",
        className,
      )}
      {...props}
    />
  );
}
export { Input };
