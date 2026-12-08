"use client";
import { RequireRole } from "@/components/providers/guards";
import { AppShell } from "@/components/app/app-shell";

export default function PortalLayout({ children }: { children: React.ReactNode }) {
  return (
    <RequireRole roles={["employee", "manager"]}>
      <AppShell variant="employee">{children}</AppShell>
    </RequireRole>
  );
}
