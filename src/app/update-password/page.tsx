"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { AuthCard } from "@/components/app/auth-card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Field, Spinner } from "@/components/app/primitives";
import { getSupabase, supabaseConfigured } from "@/lib/data/supabase-client";
import { setStoredMode, useSession } from "@/lib/session";

export default function UpdatePasswordPage() {
  const router = useRouter();
  const [pw, setPw] = React.useState("");
  const [pw2, setPw2] = React.useState("");
  const [error, setError] = React.useState("");
  const [pending, setPending] = React.useState(false);
  const [signingIn, setSigningIn] = React.useState(false);
  const { refresh } = useSession();
  const refreshRef = React.useRef(refresh);
  React.useEffect(() => { refreshRef.current = refresh; });
  // Invitation links carry the session in the URL hash. The browser client only finishes "?code=" links (password
  // resets), so invitations are signed in here. The hash is cleared first, so tokens don't stay in the address bar.
  React.useEffect(() => {
    const hash = new URLSearchParams(window.location.hash.slice(1));
    const access_token = hash.get("access_token");
    const refresh_token = hash.get("refresh_token");
    const failed = hash.get("error_description");
    if (!access_token && !failed) return;
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    void (async () => {
      if (access_token && refresh_token && ["invite", "recovery"].includes(hash.get("type") ?? "") && supabaseConfigured) {
        setSigningIn(true); // signing in reloads the form, so hold off typing until it's done
        setStoredMode("live");
        const { error } = await getSupabase().auth.setSession({ access_token, refresh_token });
        if (!error) await refreshRef.current();
        setSigningIn(false);
        if (!error) return;
      }
      setError("This link has expired or was already used. Ask for a new one.");
    })();
  }, []);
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
        <Field label="New password"><Input type="password" autoComplete="new-password" disabled={signingIn} value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
        <Field label="Confirm password"><Input type="password" autoComplete="new-password" disabled={signingIn} value={pw2} onChange={(e) => setPw2(e.target.value)} /></Field>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button type="submit" disabled={pending || signingIn}>{(pending || signingIn) && <Spinner />} Save password</Button>
      </form>
    </AuthCard>
  );
}
