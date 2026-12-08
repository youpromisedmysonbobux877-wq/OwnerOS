"use client";
import * as React from "react";
import Link from "next/link";
import { z } from "zod";
import { AuthCard } from "@/components/app/auth-card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Field, Spinner } from "@/components/app/primitives";
import { getSupabase, supabaseConfigured } from "@/lib/data/supabase-client";
import { setStoredMode } from "@/lib/session";
import { MailCheck } from "lucide-react";

const schema = z.object({
  full_name: z.string().trim().min(1, "Enter your name"),
  email: z.string().email("Enter a valid email"),
  password: z.string().min(10, "Use at least 10 characters").regex(/[A-Za-z]/, "Include a letter").regex(/[0-9]/, "Include a number"),
});

export default function SignupPage() {
  const [v, setV] = React.useState({ full_name: "", email: "", password: "" });
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [error, setError] = React.useState("");
  const [pending, setPending] = React.useState(false);
  const [sent, setSent] = React.useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = schema.safeParse(v);
    if (!r.success) return setErrors(Object.fromEntries(r.error.issues.map((i) => [i.path[0], i.message])));
    setErrors({});
    setError("");
    setPending(true);
    try {
      setStoredMode("live");
      const { data, error } = await getSupabase().auth.signUp({
        email: v.email,
        password: v.password,
        options: { data: { full_name: v.full_name }, emailRedirectTo: `${window.location.origin}/onboarding` },
      });
      if (error) throw error;
      if (data.session) window.location.href = "/onboarding";
      else setSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the account.");
    } finally {
      setPending(false);
    }
  };

  if (sent)
    return (
      <AuthCard title="Check your inbox" subtitle={`We sent a confirmation link to ${v.email}.`}>
        <div className="flex flex-col items-center gap-3 py-4 text-center text-sm text-muted-foreground">
          <MailCheck className="size-8 text-brand" />
          Open the link to verify your email, then you&apos;ll set up your business.
        </div>
      </AuthCard>
    );

  return (
    <AuthCard title="Create your OwnerOS account" subtitle="Set up your business in about two minutes." footer={<>Already have an account? <Link href="/login" className="font-medium text-foreground hover:underline">Sign in</Link></>}>
      {!supabaseConfigured && (
        <div className="mb-5 rounded-lg border bg-warning-soft px-3 py-2.5 text-xs text-warning">
          Sign-up is disabled until Supabase is configured for this deployment. <Link href="/login" className="underline">Try the demo</Link>.
        </div>
      )}
      <form onSubmit={submit} className="grid gap-4">
        <Field label="Full name" error={errors.full_name}><Input value={v.full_name} onChange={(e) => setV({ ...v, full_name: e.target.value })} disabled={!supabaseConfigured} /></Field>
        <Field label="Work email" error={errors.email}><Input type="email" autoComplete="email" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} disabled={!supabaseConfigured} /></Field>
        <Field label="Password" error={errors.password} hint="At least 10 characters with a letter and a number">
          <Input type="password" autoComplete="new-password" value={v.password} onChange={(e) => setV({ ...v, password: e.target.value })} disabled={!supabaseConfigured} />
        </Field>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button type="submit" disabled={pending || !supabaseConfigured}>{pending && <Spinner />} Create account</Button>
        <p className="text-center text-[11px] text-muted-foreground">Employees: ask your employer for an invite link instead.</p>
      </form>
    </AuthCard>
  );
}
