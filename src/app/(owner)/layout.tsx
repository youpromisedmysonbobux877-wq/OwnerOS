"use client";
import { RequireRole } from "@/components/providers/guards";
import { AppShell } from "@/components/app/app-shell";

export default function OwnerLayout({ children }: { children: React.ReactNode }) {
  return (
    <RequireRole roles={["owner", "manager"]}>
      <AppShell variant="owner">{children}</AppShell>
    </RequireRole>
  );
}
