/**
 * Google sign-in and email one-time codes, shared by /login, /signup and the
 * submission wall. The password form stays where it is; this sits above it.
 *
 * Both methods create an account on first use and sign in after. The
 * handle_new_user() trigger builds the profile and assigns role='member'
 * whatever arrives from the provider.
 *
 * Required in the Supabase dashboard:
 * - Google enabled under Authentication > Providers, with an OAuth client ID
 *   and secret from Google Cloud.
 * - The Magic Link email template must contain {{ .Token }}. Supabase sends a
 *   link by default; the six-digit code only appears if the template asks for
 *   it.
 */
import { useRef, useState } from "react";
import { useLocation } from "wouter";
import { supabase } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Loader2, Mail, ArrowLeft, AlertTriangle } from "lucide-react";
import { Turnstile, type TurnstileHandle } from "@/components/Turnstile";

const TURNSTILE_SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined;

// Apple requires a paid Apple Developer membership, which the project does not
// have. The button stays hidden until the credentials exist.
const APPLE_ENABLED = import.meta.env.VITE_ENABLE_APPLE_SSO === "true";

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden="true">
      <path fill="#4285F4" d="M23.52 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.46a5.52 5.52 0 0 1-2.4 3.62v3h3.88c2.27-2.09 3.58-5.17 3.58-8.65z" />
      <path fill="#34A853" d="M12 24c3.24 0 5.96-1.08 7.94-2.91l-3.88-3c-1.08.72-2.45 1.16-4.06 1.16-3.13 0-5.78-2.11-6.72-4.96H1.26v3.09A12 12 0 0 0 12 24z" />
      <path fill="#FBBC05" d="M5.28 14.29a7.2 7.2 0 0 1 0-4.58V6.62H1.26a12 12 0 0 0 0 10.76l4.02-3.09z" />
      <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.44-3.44C17.95 1.19 15.23 0 12 0A12 12 0 0 0 1.26 6.62l4.02 3.09C6.22 6.86 8.87 4.75 12 4.75z" />
    </svg>
  );
}

export function AuthMethods({ next }: { next?: string }) {
  const [, setLocation] = useLocation();
  const [stage, setStage] = useState<"choose" | "code">("choose");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<null | "google" | "apple" | "send" | "verify">(null);
  const [error, setError] = useState<string | null>(null);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const turnstileRef = useRef<TurnstileHandle>(null);

  // Same rule as the login page: only internal paths are honoured, so a crafted
  // ?next= cannot turn an OAuth round trip into a redirect to another site.
  const destination = next && next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard";
  const redirectTo = `${window.location.origin}${destination}`;

  async function withProvider(provider: "google" | "apple") {
    setError(null);
    setBusy(provider);
    const { error } = await supabase.auth.signInWithOAuth({ provider, options: { redirectTo } });
    // On success the browser leaves this page, so there is nothing to reset.
    if (error) {
      setError(error.message);
      setBusy(null);
    }
  }

  async function sendCode(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy("send");

    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: {
        shouldCreateUser: true,
        emailRedirectTo: redirectTo,
        captchaToken: captchaToken ?? undefined,
      },
    });

    // Single use, whatever the outcome — matching the password form.
    turnstileRef.current?.reset();
    setCaptchaToken(null);

    if (error) setError(error.message);
    else setStage("code");
    setBusy(null);
  }

  async function verifyCode(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy("verify");

    const { error } = await supabase.auth.verifyOtp({
      email: email.trim(),
      token: code.trim(),
      type: "email",
    });

    if (error) {
      setError(error.message);
      setBusy(null);
      return;
    }
    setLocation(destination);
  }

  if (stage === "code") {
    return (
      <div className="space-y-4">
        {error && (
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        <div className="flex items-start gap-2 text-sm text-muted-foreground">
          <Mail className="h-4 w-4 mt-0.5 shrink-0 text-primary" />
          <span>
            We sent a sign-in code to <span className="font-mono">{email}</span>. It expires
            shortly, so check now if you can.
          </span>
        </div>

        <form onSubmit={verifyCode} className="space-y-3">
          <div className="space-y-2">
            <Label htmlFor="otp">Sign-in code</Label>
            <Input
              id="otp"
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="123456"
              value={code}
              onChange={e => setCode(e.target.value)}
              className="font-mono tracking-widest"
            />
          </div>

          <Button type="submit" className="w-full" disabled={busy === "verify" || !code.trim()}>
            {busy === "verify" && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            Continue
          </Button>
        </form>

        <button
          type="button"
          onClick={() => { setStage("choose"); setCode(""); setError(null); }}
          className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1.5"
        >
          <ArrowLeft className="h-3 w-3" />
          Use a different address
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {error && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <Button
        type="button"
        variant="outline"
        className="w-full"
        onClick={() => withProvider("google")}
        disabled={busy !== null}
      >
        {busy === "google"
          ? <Loader2 className="h-4 w-4 mr-2 animate-spin" />
          : <span className="mr-2"><GoogleMark /></span>}
        Continue with Google
      </Button>

      {APPLE_ENABLED && (
        <Button
          type="button"
          variant="outline"
          className="w-full"
          onClick={() => withProvider("apple")}
          disabled={busy !== null}
        >
          {busy === "apple" && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
          Continue with Apple
        </Button>
      )}

      <form onSubmit={sendCode} className="space-y-3">
        <div className="space-y-2">
          <Label htmlFor="otpEmail">Or get a sign-in code by email</Label>
          <Input
            id="otpEmail"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={e => setEmail(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            No password needed. Any email address works, and a new account is created
            the first time you use one.
          </p>
        </div>

        {TURNSTILE_SITE_KEY && (
          <Turnstile
            ref={turnstileRef}
            siteKey={TURNSTILE_SITE_KEY}
            onToken={setCaptchaToken}
            className="flex justify-center"
          />
        )}

        <Button
          type="submit"
          variant="secondary"
          className="w-full"
          disabled={busy !== null || !email.trim()}
        >
          {busy === "send" && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
          Email me a code
        </Button>
      </form>
    </div>
  );
}
