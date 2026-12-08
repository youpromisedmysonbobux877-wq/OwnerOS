"use client";
import { PageHeader } from "@/components/app/primitives";
import { Briefing } from "@/components/dashboard/briefing";
import { useSession } from "@/lib/session";
import { RequireRole } from "@/components/providers/guards";

export default function BriefingPage() {
  const { profile } = useSession();
  return (
    <RequireRole roles={["owner"]}>
      <PageHeader eyebrow="CEO morning briefing" title={`Your Business Today, ${profile?.full_name.split(" ")[0]}`} description="Everything that changed or needs you, in one place. Mark items complete, dismiss them, or turn them into tasks." />
      <Briefing full />
    </RequireRole>
  );
}
