/**
 * Public member signup.
 *
 * A member account has no backend access. It lets a person see the status of
 * what they submitted and take part in discussion: comments, rebuttals,
 * citations, interest.
 *
 * Nothing chosen on this page confers privilege: the database trigger assigns
 * role='member' whatever the payload. Any working email address is welcome. The
 * verified-affiliation badge is not advertised, because entity_domains is empty
 * and the lookup returns NULL; it sets itself on confirmation if staff register
 * domains.
 */
import { useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Link, useLocation } from 'wouter';
import { useAuth } from '@/contexts/AuthContext';
import { Header } from '@/components/Header';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Loader2, UserPlus, AlertTriangle, MailCheck } from 'lucide-react';
import { Turnstile, type TurnstileHandle } from '@/components/Turnstile';
import { AuthMethods } from '@/components/AuthMethods';

const TURNSTILE_SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined;

const signupSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(2, 'Display name must be at least 2 characters')
    .max(60, 'Display name must be 60 characters or fewer')
    // Built with the constructor so the Unicode property classes (any
    // script's letters, not just A–Z) pass the project's older TS target.
    .regex(new RegExp("^[\\p{L}\\p{N} ._'\\-]+$", 'u'), 'Letters, numbers, spaces, and . _ \' - only'),
  email: z.string().email('Please enter a valid email address'),
  password: z
    .string()
    .min(12, 'Use at least 12 characters')
    .max(128, 'Password is too long'),
  confirm: z.string(),
  isPseudonymous: z.boolean().default(false),
}).refine(d => d.password === d.confirm, { message: 'Passwords do not match', path: ['confirm'] });

type SignupFormData = z.infer<typeof signupSchema>;

export default function Signup() {
  const [, setLocation] = useLocation();
  const { signUp, user, loading: authLoading } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const turnstileRef = useRef<TurnstileHandle>(null);

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors },
  } = useForm<SignupFormData>({
    resolver: zodResolver(signupSchema),
    defaultValues: { isPseudonymous: false },
  });

  const isPseudonymous = watch('isPseudonymous');

  // Already signed in — a member goes to their dashboard, staff to admin.
  if (!authLoading && user) {
    setLocation(user.role === 'member' ? '/dashboard' : '/admin');
    return null;
  }

  async function onSubmit(data: SignupFormData) {
    setError(null);
    setIsLoading(true);
    try {
      const { error } = await signUp({
        email: data.email,
        password: data.password,
        displayName: data.displayName,
        isPseudonymous: data.isPseudonymous,
        captchaToken,
      });
      if (error) setError(error.message);
      else setSent(true);
    } catch (err: any) {
      setError(err?.message ?? 'Something went wrong. Please try again.');
    } finally {
      turnstileRef.current?.reset();
      setCaptchaToken(null);
      setIsLoading(false);
    }
  }

  if (sent) {
    return (
      <div className="min-h-screen bg-background text-foreground flex flex-col font-sans">
        <Header />
        <main className="flex-1 flex items-center justify-center px-4 py-12">
          <Card className="w-full max-w-md bg-card/50 border-border/50">
            <CardHeader>
              <MailCheck className="h-8 w-8 text-primary mb-2" />
              <CardTitle className="font-display">Check your email</CardTitle>
              <CardDescription>
                If that address can be registered, a confirmation link is on its way.
                Open it to activate your account.
              </CardDescription>
            </CardHeader>
            <CardContent className="text-sm text-muted-foreground space-y-3">
              <p>
                Once confirmed you can submit research straight away. Every submission
                is reviewed before it appears on the map.
              </p>
              <p>
                Taking part in discussion — comments and rebuttals — opens up 24 hours
                after you join, a small delay that keeps throwaway accounts from
                flooding the map.
              </p>
              <Link href="/login" className="text-primary hover:underline block pt-2">
                Go to sign in
              </Link>
            </CardContent>
          </Card>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col font-sans">
      <Header />
      <main className="flex-1 flex items-center justify-center px-4 py-12">
        <Card className="w-full max-w-md bg-card/50 border-border/50">
          <CardHeader>
            <div className="flex items-center gap-2 mb-1">
              <UserPlus className="h-5 w-5 text-primary" />
              <CardTitle className="font-display">Create an account</CardTitle>
            </div>
            <CardDescription>
              Track your submissions and take part in discussion around research on the map.
              An account cannot edit the map itself.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {/* The quickest ways in, first. Both create the account on first
                use; the display name and pseudonym choice below can be set
                later from the profile. */}
            <AuthMethods />

            <div className="relative my-6">
              <div className="absolute inset-0 flex items-center">
                <span className="w-full border-t border-border/50" />
              </div>
              <div className="relative flex justify-center">
                <span className="bg-card px-2 text-xs text-muted-foreground">
                  or choose a display name and password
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
                <Label htmlFor="displayName">Display name</Label>
                <Input id="displayName" autoComplete="nickname" placeholder="How you appear publicly"
                       {...register('displayName')} />
                {errors.displayName && <p className="text-xs text-destructive">{errors.displayName.message}</p>}
              </div>

              <div className="flex items-start gap-2 rounded-md border border-border/50 bg-muted/20 p-3">
                <Checkbox
                  id="isPseudonymous"
                  checked={isPseudonymous}
                  onCheckedChange={(v) => setValue('isPseudonymous', v === true)}
                />
                <div className="space-y-1">
                  <Label htmlFor="isPseudonymous" className="text-sm font-medium cursor-pointer">
                    This is a pseudonym
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    Pseudonymous researchers are welcome. Your email is never shown publicly either way.
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="email">Email</Label>
                <Input id="email" type="email" autoComplete="email" placeholder="you@example.com"
                       {...register('email')} />
                {errors.email && <p className="text-xs text-destructive">{errors.email.message}</p>}
                <p className="text-xs text-muted-foreground">
                  Any email address works. Used to confirm your account and tell you
                  about your submissions — never shown publicly.
                </p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="password">Password</Label>
                <Input id="password" type="password" autoComplete="new-password" {...register('password')} />
                {errors.password && <p className="text-xs text-destructive">{errors.password.message}</p>}
              </div>

              <div className="space-y-2">
                <Label htmlFor="confirm">Confirm password</Label>
                <Input id="confirm" type="password" autoComplete="new-password" {...register('confirm')} />
                {errors.confirm && <p className="text-xs text-destructive">{errors.confirm.message}</p>}
              </div>

              {TURNSTILE_SITE_KEY && (
                <Turnstile
                  ref={turnstileRef}
                  siteKey={TURNSTILE_SITE_KEY}
                  onToken={setCaptchaToken}
                  className="flex justify-center"
                />
              )}

              <Button type="submit" className="w-full" disabled={isLoading}>
                {isLoading ? (
                  <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Creating account…</>
                ) : (
                  'Create account'
                )}
              </Button>

              <p className="text-xs text-center text-muted-foreground">
                Already have an account?{' '}
                <Link href="/login" className="text-primary hover:underline">Sign in</Link>
              </p>
            </form>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
