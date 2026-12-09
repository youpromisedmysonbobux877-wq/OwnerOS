"use client";
import * as React from "react";
import { Tooltip as T } from "radix-ui";
import { cn } from "@/lib/utils";

function TooltipProvider(props: React.ComponentProps<typeof T.Provider>) {
  return <T.Provider delayDuration={200} {...props} />;
}
function Tooltip({ content, children, side = "top" }: { content: React.ReactNode; children: React.ReactNode; side?: "top" | "right" | "bottom" | "left" }) {
  return (
    <T.Root>
      <T.Trigger asChild>{children}</T.Trigger>
      <T.Portal>
        <T.Content
          side={side}
          sideOffset={6}
          className={cn(
            "z-50 max-w-xs rounded-md border border-border-strong floating px-2 py-1 text-xs text-popover-foreground shadow-lg animate-in fade-in-0 zoom-in-95",
          )}
        >
          {content}
        </T.Content>
      </T.Portal>
    </T.Root>
  );
}
export { Tooltip, TooltipProvider };
