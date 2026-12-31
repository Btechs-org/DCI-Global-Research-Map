/**
 * Where an invitation link lands. The address is still /set-password because
 * links already sent point here, but nothing is set: accounts have no passwords.
 * The page signs the person in and sends them on.
 *
 * Two link styles arrive:
 *
 * 1. token_hash links (?token_hash=...&type=invite|recovery). The token is
 *    spent only when the button is pressed, so mail security that opens links
 *    to scan them (SafeLinks, Proofpoint) spends nothing.
 *
 * 2. Legacy hash links (#access_token=...). supabase-js establishes the session
 *    on load; kept for old emails still in flight.
 */
import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { supabase } from "@/lib/supabase";
import { Header } from "@/components/Header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Loader2, AlertTriangle, ShieldCheck } from "lucide-react";

type Phase = "checking" | "ready" | "invalid";

export default function AcceptInvitation() {
  const [, setLocation] = useLocation();
  const [phase, setPhase] = useState<Phase>("checking");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tokenHash, setTokenHash] = useState<string | null>(null);
  const [tokenType, setTokenType] = useState<string>("invite");

  useEffect(() => {
    let active = true;

    (async () => {
      const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
      const query = new URLSearchParams(window.location.search);

      // token_hash style: nothing to verify yet. That happens on the button,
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
        if (data.session?.user) { setLocation("/admin"); return; }
        await new Promise(r => setTimeout(r, 200));
      }
      if (active) setPhase("invalid");
    })();

    return () => { active = false; };
  }, [setLocation]);

  async function accept() {
    if (!tokenHash) return;
    setBusy(true);
    setError(null);
    // Spend the token now, at the moment of real use.
    const { error: verifyError } = await supabase.auth.verifyOtp({ type: tokenType as any, token_hash: tokenHash });
    setBusy(false);
    if (verifyError) {
      setError(
        "This link has expired or was already used. Ask for a new one: " +
        "each link works once, and a newer invitation replaces older ones.",
      );
      setPhase("invalid");
      return;
    }
    // Staff land on the admin console, which asks them to set up two-step sign-in.
    setLocation("/admin");
  }

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col font-sans">
      <Header />
      <main className="flex-1 flex items-center justify-center px-4 py-12">
        {phase === "checking" ? (
          <div className="flex flex-col items-center gap-3 text-muted-foreground">
            <Loader2 className="h-8 w-8 animate-spin text-primary" />
            <p className="text-sm">Verifying your link…</p>
          </div>
        ) : phase === "invalid" ? (
          <Card className="w-full max-w-md bg-card/50 border-border/50">
            <CardHeader className="text-center">
              <div className="flex justify-center mb-4"><AlertTriangle className="h-10 w-10 text-destructive" /></div>
              <CardTitle className="font-display">This link cannot be used</CardTitle>
              <CardDescription>{error ?? "The link is missing, expired or already used."}</CardDescription>
            </CardHeader>
            <CardContent className="flex justify-center">
              <Button variant="outline" onClick={() => setLocation("/login")}>Go to sign in</Button>
            </CardContent>
          </Card>
        ) : (
          <Card className="w-full max-w-md bg-card/50 border-border/50">
            <CardHeader className="text-center">
              <div className="flex justify-center mb-4"><ShieldCheck className="h-10 w-10 text-primary" /></div>
              <CardTitle className="font-display">Accept your invitation</CardTitle>
              <CardDescription>
                Continue to finish joining. There is no password to choose: next time, sign in with
                Google or a one-time code sent to this email address.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {error && (
                <Alert variant="destructive">
                  <AlertTriangle className="h-4 w-4" />
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}
              <Button className="w-full" onClick={accept} disabled={busy}>
                {busy && <Loader2 className="h-4 w-4 animate-spin" />} Continue
              </Button>
            </CardContent>
          </Card>
        )}
      </main>
    </div>
  );
}
