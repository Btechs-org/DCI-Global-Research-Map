/**
 * Administrator notification centre. Reads through /api/notifications:
 * notification_outbox is service_role only because the payloads carry
 * contributor email addresses, and the server gates it with requireAdmin. The
 * page also surfaces delivery failures, with the provider's error text from
 * notification_delivery_attempts.
 */
import { useState } from 'react';
import { Link } from 'wouter';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { Header } from '@/components/Header';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  Loader2, AlertTriangle, RefreshCw, UserPlus, FileText, CheckCircle2, XCircle, Mail,
} from 'lucide-react';

interface Notification {
  id: string;
  event_type: string;
  recipient_kind: 'admins' | 'contributor';
  recipient_email: string | null;
  payload: Record<string, any>;
  status: string;
  attempts: number;
  last_error: string | null;
  created_at: string;
  sent_at: string | null;
  read_at: string | null;
  next_attempt_at: string | null;
}

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'unread', label: 'Unread' },
  { id: 'registrations', label: 'Registrations' },
  { id: 'submissions', label: 'Submissions' },
  { id: 'failures', label: 'Failures' },
] as const;

const KIND: Record<string, { label: string; icon: typeof FileText; tone: string }> = {
  account_verified:    { label: 'NEW REGISTRATION',    icon: UserPlus,     tone: 'text-sky-400 border-sky-400/30 bg-sky-400/10' },
  submission_created:  { label: 'NEW SUBMISSION',      icon: FileText,     tone: 'text-emerald-500 border-emerald-500/30 bg-emerald-500/10' },
  submission_ack:      { label: 'ACKNOWLEDGEMENT',     icon: Mail,         tone: 'text-muted-foreground border-border' },
  submission_approved: { label: 'SUBMISSION APPROVED', icon: CheckCircle2, tone: 'text-muted-foreground border-border' },
  submission_denied:   { label: 'SUBMISSION DECLINED', icon: XCircle,      tone: 'text-muted-foreground border-border' },
};

function when(iso: string): string {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 60) return `${mins || 1} min ago`;
  if (mins < 1440) return `${Math.round(mins / 60)} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

async function authedFetch(path: string, init?: RequestInit) {
  const { data: { session } } = await supabase.auth.getSession();
  const res = await fetch(path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.ok === false) throw new Error(body.error ?? `Request failed (${res.status})`);
  return body;
}

export default function AdminNotifications() {
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<string>('all');
  const [busyId, setBusyId] = useState<string | null>(null);

  const { data, isLoading, error } = useQuery<{ items: Notification[]; counts: Record<string, number> }>({
    queryKey: ['admin_notifications', filter],
    queryFn: () => authedFetch(`/api/notifications?filter=${filter}`),
  });

  async function markAllRead() {
    await authedFetch('/api/notifications/read', { method: 'POST', body: JSON.stringify({}) });
    await queryClient.invalidateQueries({ queryKey: ['admin_notifications'] });
  }

  async function retry(id: string) {
    setBusyId(id);
    try {
      await authedFetch('/api/notifications/retry', { method: 'POST', body: JSON.stringify({ id }) });
      await queryClient.invalidateQueries({ queryKey: ['admin_notifications'] });
    } finally {
      setBusyId(null);
    }
  }

  const counts = data?.counts ?? {};

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col font-sans">
      <Header />
      <main className="flex-1 container mx-auto px-4 py-10 space-y-6 max-w-5xl">

        <div>
          <h1 className="text-3xl font-display font-bold tracking-tight">Notifications</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Everything the outbox has queued, sent or failed to send.
          </p>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {[
            { label: 'Unread', n: counts.unread ?? 0, tone: '' },
            { label: 'Queued', n: counts.pending ?? 0, tone: 'text-amber-500' },
            { label: 'Sent', n: counts.sent ?? 0, tone: 'text-emerald-500' },
            { label: 'Delivery failed', n: counts.failed ?? 0, tone: 'text-destructive' },
          ].map(c => (
            <Card key={c.label} className="bg-card/50 border-border/50">
              <CardContent className="pt-5">
                <div className={`text-2xl font-display font-bold ${c.tone}`}>{c.n}</div>
                <div className="text-xs text-muted-foreground">{c.label}</div>
              </CardContent>
            </Card>
          ))}
        </div>

        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div className="flex gap-2 flex-wrap">
            {FILTERS.map(f => (
              <Button
                key={f.id}
                size="sm"
                variant={filter === f.id ? 'secondary' : 'outline'}
                onClick={() => setFilter(f.id)}
              >
                {f.label}
              </Button>
            ))}
          </div>
          <Button size="sm" variant="ghost" onClick={markAllRead}>Mark all as read</Button>
        </div>

        {error && (
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertDescription>{(error as Error).message}</AlertDescription>
          </Alert>
        )}

        {isLoading ? (
          <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>
        ) : !data?.items.length ? (
          <p className="text-sm text-muted-foreground py-8 text-center">
            Nothing here. Notifications appear as accounts are verified and research is submitted.
          </p>
        ) : (
          <div className="space-y-2">
            {data.items.map(n => {
              const meta = KIND[n.event_type] ?? { label: n.event_type.toUpperCase(), icon: Mail, tone: 'text-muted-foreground border-border' };
              const Icon = meta.icon;
              const broken = n.status === 'failed' || n.status === 'abandoned';
              const p = n.payload ?? {};
              const title = p.title ?? p.name ?? p.email ?? 'Notification';

              return (
                <Card
                  key={n.id}
                  className={`bg-card/50 ${broken ? 'border-destructive/40' : 'border-border/50'} ${!n.read_at ? 'border-l-2 border-l-primary' : ''}`}
                >
                  <CardContent className="pt-4 pb-4">
                    <div className="flex items-start justify-between gap-4 flex-wrap">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 mb-1 flex-wrap">
                          <span className={`text-[10px] font-mono tracking-wide border rounded px-1.5 py-0.5 ${meta.tone}`}>
                            {meta.label}
                          </span>
                          {!n.read_at && <span className="h-1.5 w-1.5 rounded-full bg-primary" aria-label="Unread" />}
                          {n.status === 'pending' && (
                            <span className="text-[10px] text-amber-500">queued</span>
                          )}
                        </div>

                        <h3 className="font-medium truncate flex items-center gap-2">
                          <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                          {title}
                        </h3>

                        <p className="text-xs text-muted-foreground mt-0.5">
                          {n.recipient_kind === 'admins' ? 'To administrators' : `To ${n.recipient_email}`}
                          {' · '}{when(n.created_at)}
                          {n.attempts > 0 && ` · attempt ${n.attempts}`}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {n.event_type === 'submission_created' && (
                          <Link href="/admin/review"><Button size="sm">Review</Button></Link>
                        )}
                        {n.event_type === 'account_verified' && (
                          <Link href="/admin/users"><Button size="sm" variant="outline">View user</Button></Link>
                        )}
                        {broken && (
                          <Button size="sm" variant="outline" onClick={() => retry(n.id)} disabled={busyId === n.id}>
                            {busyId === n.id
                              ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              : <><RefreshCw className="h-3.5 w-3.5 mr-1.5" /> Retry now</>}
                          </Button>
                        )}
                      </div>
                    </div>

                    {/* The provider's own words: a bounce reason says whether
                        to fix the address, the domain or the quota. */}
                    {broken && n.last_error && (
                      <p className="mt-3 pt-3 border-t border-destructive/20 font-mono text-xs text-destructive leading-relaxed break-words">
                        {n.last_error}
                      </p>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}

        <p className="text-xs text-muted-foreground">
          Administrator alerts go to every active owner and admin account. Changing who is
          notified is a matter of changing someone's role, not a deploy.
        </p>
      </main>
    </div>
  );
}
