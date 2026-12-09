"use client";
import * as React from "react";
import { Tabs as T } from "radix-ui";
import { cn } from "@/lib/utils";

const Tabs = T.Root;
function TabsList({ className, ...props }: React.ComponentProps<typeof T.List>) {
  return (
    <T.List
      className={cn("inline-flex h-9 items-center gap-0.5 rounded-lg border bg-muted/60 p-[3px] text-muted-foreground overflow-x-auto max-w-full scrollbar-thin", className)}
      {...props}
    />
  );
}
function TabsTrigger({ className, ...props }: React.ComponentProps<typeof T.Trigger>) {
  return (
    <T.Trigger
      className={cn(
        "inline-flex h-full items-center justify-center gap-1.5 rounded-md px-3 text-[13px] font-medium whitespace-nowrap transition-all outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/30 disabled:opacity-50 data-[state=active]:bg-card-solid data-[state=active]:text-foreground data-[state=active]:shadow-[inset_0_1px_0_var(--edge-light),0_1px_3px_rgba(0,0,0,0.12)] [&_svg]:size-3.5",
        className,
      )}
      {...props}
    />
  );
}
function TabsContent({ className, ...props }: React.ComponentProps<typeof T.Content>) {
  return <T.Content className={cn("outline-none mt-4 data-[state=active]:animate-page-in", className)} {...props} />;
}
export { Tabs, TabsList, TabsTrigger, TabsContent };
