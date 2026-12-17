/**
 * Landing page for Supabase invitation and password-reset links. Both drop the
 * user here with a session established from the URL. The account has no usable
 * password yet, so this page lets them choose one.
 */
import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { supabase } from "@/lib/supabase";
import { Header } from "@/components/Header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Loader2, KeyRound, AlertTriangle, CheckCircle2 } from "lucide-react";

type Phase = "checking" | "ready" | "invalid" | "done";

/**
 * Two link styles land here:
 *
 * 1. token_hash links (?token_hash=...&type=invite|recovery). The token is
 *    verified only when the form is submitted, so mail security that opens
 *    links to scan them (SafeLinks, Proofpoint) spends nothing.
 *
 * 2. Legacy hash links (#access_token=...). supabase-js establishes the session
 *    on load; kept for old emails still in flight.
 */

export default function SetPassword() {
  const [, setLocation] = useLocation();
  const [phase, setPhase] = useState<Phase>("checking");
  const [email, setEmail] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [tokenHash, setTokenHash] = useState<string | null>(null);
  const [tokenType, setTokenType] = useState<string>("invite");

  useEffect(() => {
    let active = true;

    (async () => {
      const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
      const query = new URLSearchParams(window.location.search);

      // token_hash style: nothing to verify yet — that happens on submit,
      // so a mail scanner opening this page cannot spend the token.
      const th = query.get("token_hash");
      if (th) {
        if (!active) return;
        setTokenHash(th);
        setTokenType(query.get("type") || "invite");
        setPhase("ready");
        return;
      }

      // Supabase reports link problems in the URL rather than by throwing.
      const urlError = hash.get("error_description") || query.get("error_description");
      if (urlError) {
        if (!active) return;
        setError(decodeURIComponent(urlError.replace(/\+/g, " ")));
        setPhase("invalid");
        return;
      }

      // supabase-js consumes the token from the URL on load; give it a moment
      // and then confirm a session actually materialised.
      for (let attempt = 0; attempt < 10; attempt++) {
        const { data } = await supabase.auth.getSession();
        if (!active) return;
        if (data.session?.user) {
          setEmail(data.session.user.email ?? null);
          setPhase("ready");
          return;
        }
        await new Promise(r => setTimeout(r, 200));
      }
      if (active) setPhase("invalid");
    })();

    return () => { active = false; };
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (password.length < 12) {
      setError("Use at least 12 characters. Length matters more than symbols.");
      return;
    }
    if (password !== confirm) {
      setError("The two passwords don't match.");
      return;
    }

    setSaving(true);

    // token_hash flow: spend the token now, at the moment of real use.
    if (tokenHash) {
      const { data, error: verifyError } = await supabase.auth.verifyOtp({
        type: tokenType as any,
        token_hash: tokenHash,
      });
      if (verifyError) {
        setSaving(false);
        setError(
          "This link has expired or was already used. Ask for a new one — " +
          "each link works once, and a newer invitation replaces older ones.",
        );
        return;
      }
      setTokenHash(null);
      if (data.user?.email) setEmail(data.user.email);
    }

    const { error: updateError } = await supabase.auth.updateUser({ password });
    setSaving(false);

    if (updateError) {
      setError(updateError.message);
      return;
    }
    setPhase("done");
    setTimeout(() => setLocation("/admin"), 1800);
  }

  const shell = (children: React.ReactNode) => (
    <div className="min-h-screen bg-background text-foreground flex flex-col font-sans">
      <Header />
      <main className="flex-1 flex items-center justify-center px-4 py-12">{children}</main>
    </div>
  );

  if (phase === "checking") {
    return shell(
      <div className="flex flex-col items-center gap-3 text-muted-foreground">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
        <p className="text-sm">Verifying your link…</p>
      </div>
    );
  }

  if (phase === "invalid") {
    return shell(
      <Card className="w-full max-w-md bg-card/50 border-border/50">
        <CardHeader className="text-center">
          <div className="flex justify-center mb-4"><AlertTriangle className="h-10 w-10 text-destructive" /></div>
          <CardTitle className="text-2xl font-display">This link isn't valid</CardTitle>
          <CardDescription>
            {error || "Invitation and reset links are single use and expire. Ask the owner to send a new one."}
          </CardDescription>
        </CardHeader>
        <CardContent className="text-center">
          <Button variant="outline" onClick={() => setLocation("/login")}>Go to sign in</Button>
        </CardContent>
      </Card>
    );
  }

  if (phase === "done") {
    return shell(
      <Card className="w-full max-w-md bg-card/50 border-border/50">
        <CardHeader className="text-center">
          <div className="flex justify-center mb-4"><CheckCircle2 className="h-10 w-10 text-primary" /></div>
          <CardTitle className="text-2xl font-display">Password set</CardTitle>
          <CardDescription>You're signed in. Taking you to the admin panel…</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  return shell(
    <Card className="w-full max-w-md bg-card/50 border-border/50">
      <CardHeader className="text-center">
        <div className="flex justify-center mb-4">
          <div className="flex items-center gap-2 px-3 py-1 rounded-full border border-primary/20 bg-primary/5">
            <KeyRound className="h-4 w-4 text-primary" />
            <span className="text-xs font-mono text-primary">CHOOSE A PASSWORD</span>
          </div>
        </div>
        <CardTitle className="text-2xl font-display">Set your password</CardTitle>
        <CardDescription>
          {email ? <>You're setting the password for <span className="text-foreground">{email}</span>.</> : "Choose a password for your account."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-4">
          {error && (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <div className="space-y-2">
            <Label htmlFor="password">New password</Label>
            <Input id="password" type="password" autoComplete="new-password"
              value={password} onChange={e => setPassword(e.target.value)} />
            <p className="text-xs text-muted-foreground">
              At least 12 characters. A passphrase of a few random words is stronger
              than a short password with symbols, and easier to remember.
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="confirm">Confirm password</Label>
            <Input id="confirm" type="password" autoComplete="new-password"
              value={confirm} onChange={e => setConfirm(e.target.value)} />
          </div>
          <Button type="submit" className="w-full" disabled={saving}>
            {saving ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Saving…</> : "Set password and continue"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
