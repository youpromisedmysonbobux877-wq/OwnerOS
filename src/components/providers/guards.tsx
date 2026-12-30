"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { useSession } from "@/lib/session";
import { LogoMark } from "@/components/app/logo";
import type { Role } from "@/lib/types";

export function FullScreenLoader({ label = "Loading OwnerOS…" }: { label?: string }) {
  return (
    <div className="flex min-h-svh flex-col items-center justify-center gap-4">
      <LogoMark className="size-9 animate-pulse" />
      <p className="text-sm text-muted-foreground">{label}</p>
    </div>
  );
}

/** Client-side routing guard. Data access itself is enforced server-side by row-level security. */
export function RequireRole({ roles, children }: { roles: Role[]; children: React.ReactNode }) {
  const { status, role, store } = useSession();
  const router = useRouter();
  React.useEffect(() => {
    if (status === "signed_out") router.replace("/login");
    else if (status === "needs_onboarding") router.replace("/onboarding");
    else if (status === "client_portal") router.replace("/client");
    else if (status === "ready" && !roles.includes(role)) router.replace(role === "employee" ? "/portal" : "/dashboard");
  }, [status, role, roles, router]);
  if (status !== "ready" || !roles.includes(role) || !store) return <FullScreenLoader />;
  return <>{children}</>;
}
