import { useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Link, useLocation } from 'wouter';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/lib/supabase';
import { Header } from '@/components/Header';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Loader2, Shield, AlertTriangle } from 'lucide-react';
import { Turnstile, type TurnstileHandle } from '@/components/Turnstile';
import { AuthMethods } from '@/components/AuthMethods';

/** Public half of the Turnstile pair. Unset locally means no widget. */
const TURNSTILE_SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined;

const loginSchema = z.object({
  email: z.string().email('Please enter a valid email address'),
  password: z.string().min(1, 'Please enter your password'),
});

type LoginFormData = z.infer<typeof loginSchema>;

export default function Login() {
  const [, setLocation] = useLocation();
  const { login, user, loading: authLoading } = useAuth();
  /**
   * Where to land after signing in. A `?next=` parameter wins over the role
   * default, so someone sent here from the submission form is returned to it.
   * Only internal paths are honoured: anything not starting with a single slash
   * is discarded, which prevents an open redirect.
   */
  const nextParam = (): string | null => {
    const raw = new URLSearchParams(window.location.search).get('next');
    if (!raw || !raw.startsWith('/') || raw.startsWith('//')) return null;
    return raw;
  };
  const destinationFor = (role?: string) =>
    nextParam() ?? (role === 'member' ? '/dashboard' : '/admin');
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [resetMode, setResetMode] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetSent, setResetSent] = useState(false);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const turnstileRef = useRef<TurnstileHandle>(null);

  /**
   * Self-service reset. The email lands the user on /set-password, the page
   * invitation links use. The response is identical whether or not the account
   * exists, so the form cannot be used to enumerate accounts.
   */
  async function sendReset(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setIsLoading(true);
    try {
      await supabase.auth.resetPasswordForEmail(resetEmail.trim(), {
        redirectTo: `${window.location.origin}/set-password`,
        ...(captchaToken ? { captchaToken } : {}),
      });
    } catch {
      /* deliberately indistinguishable from success */
    } finally {
      // Single-use, whatever the outcome.
      turnstileRef.current?.reset();
      setIsLoading(false);
      setResetSent(true);
    }
  }

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<LoginFormData>({
    resolver: zodResolver(loginSchema),
  });

  // Redirect if already logged in
  if (!authLoading && user) {
    setLocation(destinationFor(user.role));
    return null;
  }

  async function onSubmit(data: LoginFormData) {
    setError(null);
    setIsLoading(true);

    try {
      const { error } = await login(data.email, data.password, captchaToken);
      if (error) {
        setError(error.message);
      } else {
        // The profile is loaded by login(); read it fresh so a member is not
        // bounced into the admin console's access-denied screen.
        const { data: { session } } = await supabase.auth.getSession();
        const { data: prof } = session
          ? await supabase.from('profiles').select('role').eq('id', session.user.id).maybeSingle()
          : { data: null };
        setLocation(destinationFor(prof?.role));
      }
    } catch (err: any) {
      setError(err.message || 'An unexpected error occurred');
    } finally {
      // The token is spent on the attempt, pass or fail. Without this, a retry
      // after a mistyped password would be rejected by Supabase for a stale
      // token.
      turnstileRef.current?.reset();
      setIsLoading(false);
    }
  }

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col font-sans">
      <Header />

      <main className="flex-1 flex items-center justify-center px-4 py-12">
        <Card className="w-full max-w-md bg-card/50 border-border/50">
          <CardHeader className="text-center">
            <div className="flex justify-center mb-4">
              <div className="flex items-center gap-2 px-3 py-1 rounded-full border border-primary/20 bg-primary/5">
                <Shield className="h-4 w-4 text-primary" />
                <span className="text-xs font-mono text-primary">ACCOUNT ACCESS</span>
              </div>
            </div>
            <CardTitle className="text-2xl font-display">Sign In</CardTitle>
            <CardDescription>
              Members land on their dashboard; staff on the admin console.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {resetMode ? (
              resetSent ? (
                <div className="space-y-4 text-center">
                  <p className="text-sm text-muted-foreground">
                    If an account exists for that address, a password reset link is on
                    its way. The link opens a page where you choose a new password.
                  </p>
                  <Button variant="outline" className="w-full"
                    onClick={() => { setResetMode(false); setResetSent(false); }}>
                    Back to sign in
                  </Button>
                </div>
              ) : (
                <form onSubmit={sendReset} className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="resetEmail">Email</Label>
                    <Input
                      id="resetEmail"
                      type="email"
                      placeholder="admin@example.com"
                      value={resetEmail}
                      onChange={e => setResetEmail(e.target.value)}
                      disabled={isLoading}
                      required
                    />
                  </div>
                  {TURNSTILE_SITE_KEY && (
                    <Turnstile
                      siteKey={TURNSTILE_SITE_KEY}
                      onToken={setCaptchaToken}
                      className="flex justify-center"
                    />
                  )}
                  <Button type="submit" className="w-full" disabled={isLoading}>
                    {isLoading
                      ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Sending…</>
                      : 'Send reset link'}
                  </Button>
                  <Button type="button" variant="ghost" className="w-full"
                    onClick={() => setResetMode(false)}>
                    Back to sign in
                  </Button>
                </form>
              )
            ) : (
            <>
              {/* Google and email codes first: the paths a new contributor
                  should take. The password form stays below for accounts that
                  already have one. */}
              <AuthMethods next={nextParam() ?? undefined} />

              <div className="relative my-6">
                <div className="absolute inset-0 flex items-center">
                  <span className="w-full border-t border-border/50" />
                </div>
                <div className="relative flex justify-center">
                  <span className="bg-card px-2 text-xs text-muted-foreground">
                    or sign in with a password
                  </span>
                </div>
              </div>

            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
              {error && (
                <Alert variant="destructive">
                  <AlertTriangle className="h-4 w-4" />
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}

              <div className="space-y-2">
                <Label htmlFor="email">Email</Label>
                <Input
                  id="email"
                  type="email"
                  placeholder="admin@example.com"
                  {...register('email')}
                  disabled={isLoading}
                />
                {errors.email && (
                  <p className="text-sm text-destructive">{errors.email.message}</p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="password">Password</Label>
                <Input
                  id="password"
                  type="password"
                  placeholder="Enter your password"
                  {...register('password')}
                  disabled={isLoading}
                />
                {errors.password && (
                  <p className="text-sm text-destructive">{errors.password.message}</p>
                )}
                <div className="text-right">
                  <button
                    type="button"
                    onClick={() => { setResetMode(true); setError(null); }}
                    className="text-xs text-muted-foreground hover:text-primary transition-colors"
                  >
                    Forgot password?
                  </button>
                </div>
              </div>

              <p className="text-xs text-center text-muted-foreground">
                New here?{' '}
                <Link href="/signup" className="text-primary hover:underline">Create an account</Link>
              </p>

              {TURNSTILE_SITE_KEY && (
                <Turnstile
                  siteKey={TURNSTILE_SITE_KEY}
                  onToken={setCaptchaToken}
                  className="flex justify-center"
                />
              )}

              <Button type="submit" className="w-full" disabled={isLoading}>
                {isLoading ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Signing in...
                  </>
                ) : (
                  'Sign In'
                )}
              </Button>
            </form>
            </>
            )}
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
