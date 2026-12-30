"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AuthCard } from "@/components/app/auth-card";
import { Field, Spinner } from "@/components/app/primitives";
import { FullScreenLoader } from "@/components/providers/guards";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { errorText } from "@/components/client-portal/shared";
import { acceptInvite, getPendingInvite, inviteInfo, setPendingInvite } from "@/lib/client-portal";
import { getSupabase, supabaseConfigured } from "@/lib/data/supabase-client";
import { setStoredMode, useSession } from "@/lib/session";

type State =
  | { step: "loading" | "missing" | "invalid" | "confirm" }
  | { step: "sign_up" | "sign_in" }
  | { step: "accept" | "other_account"; signedInAs: string };

function Accept() {
  const params = useSearchParams();
  const router = useRouter();
  const { refresh } = useSession();
  const fromUrl = params.get("invite");
  const [token, setToken] = React.useState<string | null>(null);
  const [info, setInfo] = React.useState<{ business_name: string; email: string } | null>(null);
  const [state, setState] = React.useState<State>({ step: "loading" });
  const [name, setName] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [error, setError] = React.useState("");
  const [notice, setNotice] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    let live = true;
    (async () => {
      const t = fromUrl ?? getPendingInvite();
      if (!t || !supabaseConfigured) return live && setState({ step: "missing" });
      try {
        // getUser first: it also finishes the sign-in when someone arrives from the confirmation email.
        const { data } = await getSupabase().auth.getUser();
        const found = await inviteInfo(t);
        if (!live) return;
        if (!found) { setPendingInvite(null); return setState({ step: "invalid" }); }
        setPendingInvite(t); // survives the round trip through the confirmation email
        setToken(t);
        setInfo(found);
        const me = data.user?.email?.toLowerCase();
        setState(!me ? { step: "sign_up" } : me === found.email ? { step: "accept", signedInAs: me } : { step: "other_account", signedInAs: me });
      } catch (e) {
        if (live) { setError(errorText(e)); setState({ step: "missing" }); }
      }
    })();
    return () => { live = false; };
  }, [fromUrl]);

  const finish = async () => {
    await acceptInvite(token!);
    setPendingInvite(null);
    setStoredMode("live");
    await refresh();
    router.replace("/client");
  };
  const attempt = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try { await fn(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void attempt(async () => {
      const auth = getSupabase().auth;
      if (state.step === "sign_in") {
        const { error } = await auth.signInWithPassword({ email: info!.email, password });
        if (error) throw error;
        return finish();
      }
      if (password.length < 10) throw new Error("Use at least 10 characters for your password.");
      const { data, error } = await auth.signUp({ email: info!.email, password, options: { data: { full_name: name.trim() }, emailRedirectTo: `${window.location.origin}/client/accept` } });
      if (error) throw error;
      if (data.session) return finish();
      if (data.user && !data.user.identities?.length) {
        setNotice("You already have a login with this email. Sign in with it.");
        setPassword("");
        return setState({ step: "sign_in" });
      }
      setState({ step: "confirm" });
    });
  };

  if (state.step === "loading") return <FullScreenLoader label="Opening your invitation…" />;
  if (state.step === "missing" || state.step === "invalid") return (
    <AuthCard title={state.step === "invalid" ? "This invitation no longer works" : "Open your invitation link"} subtitle={state.step === "invalid" ? "It may have expired, been replaced or already been used. Ask the business for a new one." : "Go back to the invitation you received and open its link again. If you just confirmed your email, you can sign in there."}>
      {error && <p role="alert" className="mb-4 text-sm text-destructive">{error}</p>}
      <Button className="w-full" variant="outline" asChild><Link href="/login">Go to sign in</Link></Button>
    </AuthCard>
  );
  const title = `${info!.business_name} invited you`;
  if (state.step === "confirm") return (
    <AuthCard title="Confirm your email" subtitle={`We sent a link to ${info!.email}. Open it to finish setting up your portal.`}>
      <p className="text-[13px] text-muted-foreground">If it opens on another device, open your invitation again afterwards and sign in.</p>
      <Button className="mt-4 w-full" variant="outline" onClick={() => setState({ step: "sign_in" })}>I&apos;ve confirmed it</Button>
    </AuthCard>
  );
  if (state.step === "accept" || state.step === "other_account") return (
    <AuthCard title={title} subtitle={state.step === "accept" ? `You're signed in as ${state.signedInAs}.` : `This invitation is for ${info!.email}, but you're signed in as ${state.signedInAs}.`}>
      {error && <p role="alert" className="mb-4 text-sm text-destructive">{error}</p>}
      {state.step === "accept" ? <Button className="w-full" disabled={busy} onClick={() => void attempt(finish)}>{busy && <Spinner />} Open your portal</Button>
        : <Button className="w-full" disabled={busy} onClick={() => void attempt(async () => { await getSupabase().auth.signOut(); setState({ step: "sign_up" }); })}>Sign out and continue</Button>}
    </AuthCard>
  );
  const signUp = state.step === "sign_up";
  return (
    <AuthCard title={title} subtitle="View invoices, approve quotes, share files and send messages in one private place."
      footer={<button className="font-medium text-foreground underline-offset-4 hover:underline" onClick={() => { setError(""); setNotice(""); setState({ step: signUp ? "sign_in" : "sign_up" }); }}>{signUp ? "I already have a login" : "Create a login instead"}</button>}>
      <form onSubmit={submit} className="grid gap-4">
        {notice && <p className="text-[13px] text-muted-foreground">{notice}</p>}
        <Field label="Email"><Input aria-label="Email" type="email" autoComplete="username" value={info!.email} readOnly /></Field>
        {signUp && <Field label="Your name"><Input aria-label="Your name" required autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} /></Field>}
        <Field label={signUp ? "Choose a password" : "Password"} hint={signUp ? "At least 10 characters" : undefined}><Input aria-label="Password" type="password" required autoComplete={signUp ? "new-password" : "current-password"} value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        {!signUp && <Link href="/reset-password" className="-mt-1 text-right text-xs text-muted-foreground hover:text-foreground">Forgot password?</Link>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button type="submit" disabled={busy}>{busy && <Spinner />} {signUp ? "Create login" : "Sign in"}</Button>
      </form>
    </AuthCard>
  );
}

export default function AcceptInvitePage() {
  return <React.Suspense fallback={<FullScreenLoader label="Opening your invitation…" />}><Accept /></React.Suspense>;
}
