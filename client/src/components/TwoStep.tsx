/**
 * Two-step sign-in with an authenticator app: the prompt for a code after
 * sign-in, and the card that turns it on or off. Nothing here grants access:
 * Supabase issues the stronger session, and the database requires it of staff
 * (sql/phase-r-1-require-two-step.sql).
 */
import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Loader2, ShieldCheck } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/lib/supabase';
import { cleanCode, qrSrc, twoStepState } from '@/lib/two-step';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

/** Where this session stands, and the authenticator to check a code against. */
export function useTwoStep() {
  const { session } = useAuth();
  return useQuery({
    // A verified code replaces the session token, which re-runs this.
    queryKey: ['two-step', session?.access_token ?? null],
    enabled: !!session,
    queryFn: async () => {
      const [level, factors, required] = await Promise.all([
        supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
        supabase.auth.mfa.listFactors(),
        supabase.rpc('two_step_required'),
      ]);
      if (level.error) throw level.error;
      if (factors.error) throw factors.error;
      // PGRST202: the database has no such function yet (before phase R-1), so nothing is required.
      if (required.error && required.error.code !== 'PGRST202') throw required.error;
      return {
        state: twoStepState(level.data),
        factorId: factors.data.totp[0]?.id ?? null,
        /** The database's answer for this account: staff, and either enrolled or past the date. */
        required: required.data === true,
      };
    },
  });
}

function CodeField({ id, value, onChange, disabled }: { id: string; value: string; onChange: (v: string) => void; disabled: boolean }) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>6-digit code</Label>
      <Input
        id={id}
        inputMode="numeric"
        autoComplete="one-time-code"
        placeholder="123456"
        className="font-mono tracking-widest"
        value={value}
        onChange={(e) => onChange(cleanCode(e.target.value))}
        disabled={disabled}
      />
    </div>
  );
}

function ErrorNote({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <Alert variant="destructive">
      <AlertTriangle className="h-4 w-4" />
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}

const WRONG_CODE = 'That code did not work. Check the app for the current code and try again.';

/** Shown in place of a protected page until the code is entered. */
export function TwoStepPrompt({ factorId }: { factorId: string }) {
  const { logout } = useAuth();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
    if (error) { setError(WRONG_CODE); setCode(''); }
    setBusy(false);
  }

  return (
    <Card className="w-full max-w-md bg-card/50 border-border/50">
      <CardHeader>
        <CardTitle className="font-display flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-primary" /> Enter your code
        </CardTitle>
        <CardDescription>Open your authenticator app and enter the 6-digit code for the DCI Global Research Map.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-4">
          <ErrorNote message={error} />
          <CodeField id="two-step-code" value={code} onChange={setCode} disabled={busy} />
          <Button type="submit" className="w-full" disabled={busy || code.length !== 6}>
            {busy && <Loader2 className="h-4 w-4 animate-spin" />} Continue
          </Button>
          <Button type="button" variant="ghost" className="w-full" onClick={() => logout()}>
            Sign out
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

type Setup = { factorId: string; qr: string; secret: string };

/** Turns two-step sign-in on or off for the signed-in account. */
export function TwoStepCard() {
  const twoStep = useTwoStep();
  const queryClient = useQueryClient();
  const [setup, setSetup] = useState<Setup | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['two-step'] });

  async function start() {
    setBusy(true);
    setError(null);
    // A setup that was started and abandoned blocks a new one, so clear it first.
    const { data: existing } = await supabase.auth.mfa.listFactors();
    for (const f of existing?.all ?? []) {
      if (f.factor_type === 'totp' && f.status === 'unverified') await supabase.auth.mfa.unenroll({ factorId: f.id });
    }
    const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Authenticator app' });
    if (error) setError(error.message);
    else setSetup({ factorId: data.id, qr: qrSrc(data.totp.qr_code), secret: data.totp.secret });
    setBusy(false);
  }

  async function confirm(e: FormEvent) {
    e.preventDefault();
    if (!setup) return;
    setBusy(true);
    setError(null);
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: setup.factorId, code });
    if (error) { setError(WRONG_CODE); setCode(''); }
    else { setSetup(null); setCode(''); await refresh(); }
    setBusy(false);
  }

  async function turnOff() {
    const factorId = twoStep.data?.factorId;
    if (!factorId) return;
    setBusy(true);
    setError(null);
    const { error } = await supabase.auth.mfa.unenroll({ factorId });
    if (error) setError(error.message);
    // The session keeps its stronger level until it is renewed.
    else { await supabase.auth.refreshSession(); await refresh(); }
    setBusy(false);
  }

  const on = twoStep.data?.state === 'verified' && !!twoStep.data.factorId;

  return (
    <Card className="bg-card/50 border-border/50">
      <CardHeader className="flex flex-row items-start justify-between">
        <div>
          <CardTitle className="font-display">Two-step sign-in</CardTitle>
          <CardDescription>
            After you sign in, the site also asks for a code from an authenticator app on your phone,
            such as Google Authenticator, Microsoft Authenticator or 1Password.
          </CardDescription>
        </div>
        <Badge variant={on ? 'default' : 'outline'}>{on ? 'On' : 'Off'}</Badge>
      </CardHeader>
      <CardContent className="space-y-4">
        <ErrorNote message={error ?? (twoStep.error ? 'Could not check two-step sign-in. Reload the page to try again.' : null)} />

        {on && twoStep.data?.required ? (
          <p className="text-sm text-muted-foreground">
            Required for admin accounts. If you change phones, ask the owner to reset it and you can set it up again.
          </p>
        ) : on ? (
          <Button variant="outline" onClick={turnOff} disabled={busy}>
            {busy && <Loader2 className="h-4 w-4 animate-spin" />} Turn off
          </Button>
        ) : setup ? (
          <form onSubmit={confirm} className="space-y-4 max-w-sm">
            <p className="text-sm text-muted-foreground">
              1. Scan this with your authenticator app. 2. Enter the code the app shows.
            </p>
            <img src={setup.qr} alt="QR code to scan with an authenticator app" className="h-44 w-44 rounded-md border border-border bg-white p-2" />
            <p className="text-xs text-muted-foreground">
              Cannot scan? Enter this key in the app instead:{' '}
              <span className="font-mono break-all text-foreground">{setup.secret}</span>
            </p>
            <CodeField id="two-step-setup-code" value={code} onChange={setCode} disabled={busy} />
            <div className="flex gap-2">
              <Button type="submit" disabled={busy || code.length !== 6}>
                {busy && <Loader2 className="h-4 w-4 animate-spin" />} Turn on
              </Button>
              <Button type="button" variant="ghost" onClick={() => { setSetup(null); setCode(''); setError(null); }} disabled={busy}>
                Cancel
              </Button>
            </div>
          </form>
        ) : (
          <Button onClick={start} disabled={busy || twoStep.isLoading}>
            {busy && <Loader2 className="h-4 w-4 animate-spin" />} Set up two-step sign-in
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
