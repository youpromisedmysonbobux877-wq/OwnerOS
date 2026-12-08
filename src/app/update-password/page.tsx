"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { AuthCard } from "@/components/app/auth-card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Field, Spinner } from "@/components/app/primitives";
import { getSupabase } from "@/lib/data/supabase-client";

export default function UpdatePasswordPage() {
  const router = useRouter();
  const [pw, setPw] = React.useState("");
  const [pw2, setPw2] = React.useState("");
  const [error, setError] = React.useState("");
  const [pending, setPending] = React.useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pw.length < 10) return setError("Use at least 10 characters.");
    if (pw !== pw2) return setError("Passwords don't match.");
    setPending(true);
    const { error } = await getSupabase().auth.updateUser({ password: pw });
    setPending(false);
    if (error) return setError(error.message);
    router.replace("/login");
  };
  return (
    <AuthCard title="Choose a new password" subtitle="You're setting a password for your OwnerOS login.">
      <form onSubmit={submit} className="grid gap-4">
        <Field label="New password"><Input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
        <Field label="Confirm password"><Input type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></Field>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button type="submit" disabled={pending}>{pending && <Spinner />} Save password</Button>
      </form>
    </AuthCard>
  );
}
