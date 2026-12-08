"use client";
import * as React from "react";
import { ThemeProvider } from "next-themes";
import { Toaster } from "sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { SessionProvider } from "@/lib/session";

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
      <TooltipProvider>
        <SessionProvider>{children}</SessionProvider>
        <Toaster position="bottom-right" toastOptions={{ className: "!rounded-xl !border !text-[13px]" }} />
      </TooltipProvider>
    </ThemeProvider>
  );
}
