import type { ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import { useAuth } from '@/contexts/AuthContext';
import { Header } from '@/components/Header';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Loader2, Shield } from 'lucide-react';
import { AuthMethods } from '@/components/AuthMethods';

/**
 * Where to land after signing in. A `?next=` parameter wins over the role
 * default, so someone sent here from the submission form is returned to it.
 * Only internal paths are honoured: anything not starting with a single slash
 * is discarded, which prevents an open redirect.
 */
function nextParam(): string | null {
  const raw = new URLSearchParams(window.location.search).get('next');
  if (!raw || !raw.startsWith('/') || raw.startsWith('//')) return null;
  return raw;
}

/**
 * The one way in, shared by /login and /signup: Google or a one-time code by
 * email. There are no passwords. Either method creates the account on first use.
 */
export function AuthPage({ title, description, footer }: { title: string; description: string; footer: ReactNode }) {
  const [, setLocation] = useLocation();
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  // Already signed in: a member goes to their dashboard, staff to the admin console.
  if (user) {
    setLocation(nextParam() ?? (user.role === 'member' ? '/dashboard' : '/admin'));
    return null;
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
            <CardTitle className="text-2xl font-display">{title}</CardTitle>
            <CardDescription>{description}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <AuthMethods next={nextParam() ?? undefined} />
            <p className="text-xs text-center text-muted-foreground">
              No password needed. Use Google, or we email you a one-time code.
            </p>
            <p className="text-xs text-center text-muted-foreground">{footer}</p>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}

export default function Login() {
  return (
    <AuthPage
      title="Sign In"
      description="Members land on their dashboard; staff on the admin console."
      footer={<>New here? <Link href="/signup" className="text-primary hover:underline">Create an account</Link></>}
    />
  );
}
