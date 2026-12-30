"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AuthCard } from "@/components/app/auth-card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Field, Spinner } from "@/components/app/primitives";
import { getSupabase, supabaseConfigured } from "@/lib/data/supabase-client";
import { setStoredMode, useSession } from "@/lib/session";

// Starting the demo remounts this page, so where to go next can't live in component state.
let demoTarget: string | null = null;

export default function LoginPage() {
  const router = useRouter();
  const { startDemo, refresh, status, role } = useSession();
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [error, setError] = React.useState("");
  const [pending, setPending] = React.useState(false);

  React.useEffect(() => {
    if (status === "ready") router.replace(demoTarget ?? (role === "employee" ? "/portal" : "/dashboard"));
    if (status === "client_portal") router.replace("/client");
    if (status === "needs_onboarding") router.replace("/onboarding");
  }, [status, role, router]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setPending(true);
    demoTarget = null;
    try {
      setStoredMode("live");
      const { error } = await getSupabase().auth.signInWithPassword({ email, password });
      if (error) throw error;
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not sign in.");
    } finally {
      setPending(false);
    }
  };

  return (
    <AuthCard
      title="Sign in to OwnerOS"
      subtitle="Owners, managers, employees, and clients all sign in here."
      footer={<>New to OwnerOS? <Link href="/signup" className="font-medium text-foreground underline-offset-4 hover:underline">Create an account</Link></>}
    >
      {!supabaseConfigured && (
        <div className="mb-5 rounded-lg border bg-warning-soft px-3 py-2.5 text-xs text-warning">
          Accounts aren&apos;t connected on this deployment yet (Supabase keys missing). You can explore the full demo below.
        </div>
      )}
      <form onSubmit={submit} className="grid gap-4">
        <Field label="Email"><Input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} disabled={!supabaseConfigured} /></Field>
        <Field label="Password">
          <Input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} disabled={!supabaseConfigured} />
        </Field>
        <div className="-mt-1 text-right">
          <Link href="/reset-password" className="text-xs text-muted-foreground hover:text-foreground">Forgot password?</Link>
        </div>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button type="submit" disabled={pending || !supabaseConfigured}>{pending && <Spinner />} Sign in</Button>
      </form>
      <div className="my-5 flex items-center gap-3 text-xs text-muted-foreground"><span className="h-px flex-1 bg-border" />or<span className="h-px flex-1 bg-border" /></div>
      <div className="grid gap-2">
        <Button variant="outline" onClick={() => { demoTarget = null; startDemo("owner"); router.push("/dashboard"); }}>Explore demo as an owner</Button>
        <Button variant="ghost" size="sm" onClick={() => { demoTarget = null; startDemo("employee"); router.push("/portal"); }}>Explore demo as an employee</Button>
        <Button variant="ghost" size="sm" onClick={() => { demoTarget = "/client"; startDemo("owner"); router.push("/client"); }}>Explore demo as a client</Button>
      </div>
    </AuthCard>
  );
}
