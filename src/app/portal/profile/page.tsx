"use client";
import * as React from "react";
import { toast } from "sonner";
import { useTheme } from "next-themes";
import { PageHeader, SectionCard, Field } from "@/components/app/primitives";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Avatar } from "@/components/ui/avatar";
import { SimpleSelect } from "@/components/forms/form-utils";
import { useMe } from "@/components/portal/me";
import { useSession } from "@/lib/session";
import { imageToDataUrl } from "@/lib/image";

export default function MyProfilePage() {
  const { me, profile } = useMe();
  const { updateProfile, business } = useSession();
  const { theme, setTheme } = useTheme();
  const [v, setV] = React.useState({ full_name: "", phone: "", avatar_url: null as string | null });
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => { if (profile) setV({ full_name: profile.full_name, phone: profile.phone ?? "", avatar_url: profile.avatar_url }); }, [profile]);
  const save = async () => {
    if (!v.full_name.trim()) return toast.error("Name is required.");
    setBusy(true);
    try { await updateProfile({ full_name: v.full_name.trim(), phone: v.phone || null, avatar_url: v.avatar_url }); toast.success("Profile saved"); }
    catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <>
      <PageHeader title="My Profile" description="Your personal details and preferences." />
      <div className="grid max-w-3xl gap-4">
        <SectionCard title="Personal details">
          <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
            <div className="flex items-center gap-3">
              <label className="cursor-pointer"><Avatar name={v.full_name || "?"} src={v.avatar_url} size={56} /><input type="file" accept="image/*" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; if (f) try { setV({ ...v, avatar_url: await imageToDataUrl(f, 160) }); } catch (x) { toast.error((x as Error).message); } }} /></label>
              <span className="text-xs text-muted-foreground">Click your photo to change it</span>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Full name"><Input value={v.full_name} onChange={(e) => setV({ ...v, full_name: e.target.value })} /></Field>
              <Field label="Phone"><Input value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} /></Field>
              <Field label="Email" hint="Contact your manager to change your sign-in email."><Input value={profile?.email ?? ""} disabled /></Field>
            </div>
            <div className="flex justify-end"><Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save"}</Button></div>
          </form>
        </SectionCard>
        <SectionCard title="Role at work" description="Managed by your employer">
          <dl className="grid grid-cols-[140px_1fr] gap-y-2 text-[13px]">
            <dt className="text-muted-foreground">Business</dt><dd>{business?.name}</dd>
            <dt className="text-muted-foreground">Title</dt><dd>{me?.title ?? "—"}</dd>
            <dt className="text-muted-foreground">Department</dt><dd>{me?.department ?? "—"}</dd>
            <dt className="text-muted-foreground">Weekly hours</dt><dd>{me?.weekly_hours_target ? `${me.weekly_hours_target}h` : "—"}</dd>
          </dl>
        </SectionCard>
        <SectionCard title="Appearance">
          <Field label="Theme" className="max-w-56"><SimpleSelect value={theme ?? "system"} onChange={(t) => setTheme(t ?? "system")} options={[{ value: "system", label: "Match my device" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} /></Field>
        </SectionCard>
      </div>
    </>
  );
}
