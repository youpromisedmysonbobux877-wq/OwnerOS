"use client";
import * as React from "react";
import Link from "next/link";
import { AuthCard } from "@/components/app/auth-card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Field, Spinner } from "@/components/app/primitives";
import { getSupabase, supabaseConfigured } from "@/lib/data/supabase-client";

export default function ResetPasswordPage() {
  const [email, setEmail] = React.useState("");
  const [sent, setSent] = React.useState(false);
  const [error, setError] = React.useState("");
  const [pending, setPending] = React.useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPending(true);
    setError("");
    try {
      const { error } = await getSupabase().auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/update-password` });
      if (error) throw error;
      setSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send the reset email.");
    } finally {
      setPending(false);
    }
  };
  return (
    <AuthCard title="Reset your password" subtitle="We'll email you a secure link." footer={<Link href="/login" className="hover:text-foreground">Back to sign in</Link>}>
      {sent ? (
        <p className="text-sm text-muted-foreground">If an account exists for {email}, a reset link is on its way.</p>
      ) : (
        <form onSubmit={submit} className="grid gap-4">
          <Field label="Email"><Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} disabled={!supabaseConfigured} /></Field>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <Button type="submit" disabled={pending || !supabaseConfigured}>{pending && <Spinner />} Send reset link</Button>
        </form>
      )}
    </AuthCard>
  );
}
