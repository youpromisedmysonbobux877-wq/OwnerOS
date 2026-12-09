"use client";
import * as React from "react";
import { ThemeProvider } from "next-themes";
import { Toaster } from "sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { SessionProvider } from "@/lib/session";
import { AmbientField, CursorSpotlight, MagneticButtons } from "@/components/app/ambient";

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
      <AmbientField />
      <CursorSpotlight />
      <MagneticButtons />
      <TooltipProvider>
        <SessionProvider>{children}</SessionProvider>
        <Toaster position="bottom-right" toastOptions={{ className: "!rounded-xl !border !border-border-strong !bg-popover/90 !text-popover-foreground !text-[13px] !shadow-2xl !backdrop-blur-xl" }} />
      </TooltipProvider>
    </ThemeProvider>
  );
}
