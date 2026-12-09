"use client";
import * as React from "react";
import { PageHeader, DemoTag } from "@/components/app/primitives";
import { RequireRole } from "@/components/providers/guards";
import { IntegrationsHub } from "@/components/integrations/hub";

export default function IntegrationsPage() {
  return (
    <RequireRole roles={["owner", "manager"]}>
      <PageHeader title={<span className="inline-flex items-center gap-2">Integrations <DemoTag /></span>} description="Connect the tools your business already runs on, and the AI providers you want to use inside OwnerOS." />
      <React.Suspense fallback={null}><IntegrationsHub /></React.Suspense>
    </RequireRole>
  );
}
