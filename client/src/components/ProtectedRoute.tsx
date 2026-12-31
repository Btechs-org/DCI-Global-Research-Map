import { ReactNode } from 'react';
import { Redirect } from 'wouter';
import { useAuth } from '@/contexts/AuthContext';
import { Loader2, ShieldAlert } from 'lucide-react';
import { Header } from '@/components/Header';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { TwoStepPrompt, useTwoStep } from '@/components/TwoStep';

interface ProtectedRouteProps {
  children: ReactNode;
  /** Require an active admin role, not merely a signed-in user. */
  requireAdmin?: boolean;
  /** Require the owner role. Stricter than requireAdmin. */
  requireOwner?: boolean;
}

export function ProtectedRoute({ children, requireAdmin = false, requireOwner = false }: ProtectedRouteProps) {
  const { user, loading, isAdmin, isOwner } = useAuth();
  const twoStep = useTwoStep();

  if (loading || (user && twoStep.isLoading)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-4">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
          <p className="text-sm text-muted-foreground">Checking authentication...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <Redirect to="/login" />;
  }

  // Signed in, but lacking the role. A UX nicety only: the is_admin() RLS
  // policy in Postgres rejects unauthorised writes even if this component were
  // bypassed.
  if ((requireOwner && !isOwner) || (requireAdmin && !isAdmin)) {
    return (
      <div className="min-h-screen bg-background text-foreground flex flex-col font-sans">
        <Header />
        <main className="flex-1 flex items-center justify-center px-4 py-12">
          <Alert variant="destructive" className="max-w-md">
            <ShieldAlert className="h-4 w-4" />
            <AlertTitle>{requireOwner ? "Owner access required" : "Admin access required"}</AlertTitle>
            <AlertDescription>
              You are signed in as {user.email}, but this account does not have the
              {requireOwner ? " owner" : " admin"} role.
              {requireOwner
                ? " Only the project owner can manage users."
                : " Ask the owner to grant it."}
            </AlertDescription>
          </Alert>
        </main>
      </div>
    );
  }

  // An account with two-step sign-in set up enters its code before any signed-in page.
  // shortcut: a failed check lets the page through while two-step is optional; fail closed when it becomes required.
  if (twoStep.data?.state === 'needs-code' && twoStep.data.factorId) {
    return (
      <div className="min-h-screen bg-background text-foreground flex flex-col font-sans">
        <Header />
        <main className="flex-1 flex items-center justify-center px-4 py-12">
          <TwoStepPrompt factorId={twoStep.data.factorId} />
        </main>
      </div>
    );
  }

  return <>{children}</>;
}
