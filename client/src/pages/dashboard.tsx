/**
 * Member dashboard. The summary comes from my_dashboard(), a SECURITY DEFINER
 * RPC that returns only rows belonging to auth.uid().
 */
import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { Header } from '@/components/Header';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { TwoStepCard } from '@/components/TwoStep';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Loader2, GraduationCap, Clock, MessageSquare, ThumbsUp, Quote, FileText,
  CheckCircle2, XCircle, Hourglass, ExternalLink, LogOut, MailWarning,
} from 'lucide-react';

interface DashboardData {
  profile: {
    id: string;
    display_name: string | null;
    is_pseudonymous: boolean;
    bio: string | null;
    role: string;
    account_status: string;
    email_confirmed: boolean;
    can_participate: boolean;
    member_since: string;
    verified_entity: { id: string; name: string; slug: string } | null;
  } | null;
  submissions: Array<{
    id: string;
    submission_type: 'entity' | 'researcher';
    name: string;
    status: 'pending' | 'recommended' | 'approved' | 'denied';
    created_at: string;
    reviewed_at: string | null;
    published_slug: string | null;
  }>;
  counts: { comments: number; votes: number; rebuttals: number; citations: number };
}

const STATUS: Record<string, { label: string; icon: typeof Clock; tone: string }> = {
  pending:     { label: 'Awaiting review',  icon: Hourglass,    tone: 'text-muted-foreground' },
  recommended: { label: 'Recommended',      icon: Clock,        tone: 'text-primary' },
  approved:    { label: 'Published',        icon: CheckCircle2, tone: 'text-emerald-500' },
  denied:      { label: 'Not accepted',     icon: XCircle,      tone: 'text-destructive' },
};

function fmt(d: string) {
  return new Date(d).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

/** One row of public.activity_mine. */
interface ActivityRow {
  kind: 'submission' | 'comment' | 'interest_vote';
  ref_id: string;
  actor_id: string | null;
  title: string | null;
  subtype: string | null;
  status: string | null;
  occurred_at: string;
}

const ACTIVITY_LABEL: Record<string, string> = {
  submission: 'Submitted',
  comment: 'Commented on',
  interest_vote: 'Registered interest in',
};

interface SavedRow {
  subject_type: 'entity' | 'researcher' | 'work';
  subject_id: string;
  created_at: string;
  name: string;
  slug: string | null;
  detail: string | null;
}

export default function Dashboard() {
  const { user, logout } = useAuth();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [pDisplayName, setPDisplayName] = useState('');
  const [pPseudonymous, setPPseudonymous] = useState(false);
  const [pBio, setPBio] = useState('');
  const [hoursLeft, setHoursLeft] = useState<number | null>(null);

  const { data, isLoading, error } = useQuery<DashboardData>({
    queryKey: ['my_dashboard', user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('my_dashboard');
      if (error) throw error;
      return data as DashboardData;
    },
  });

  // activity_mine is a security_invoker view, so RLS decides which rows come
  // back. An admin can read everyone's, so filter by actor here too to keep the
  // page about the signed-in user.
  const { data: activity } = useQuery<ActivityRow[]>({
    queryKey: ['activity_mine', user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('activity_mine')
        .select('kind, ref_id, actor_id, title, subtype, status, occurred_at')
        .eq('actor_id', user!.id)
        .order('occurred_at', { ascending: false })
        .limit(8);
      if (error) throw error;
      return (data ?? []) as ActivityRow[];
    },
  });

  // Saved items hold only a subject id, so the names come from a second pass.
  // Two `in` queries, not a join: saved_items has no foreign key to entities or
  // researchers (one id is text, the other uuid), and PostgREST will not join
  // without a relationship.
  const { data: savedItems } = useQuery<SavedRow[]>({
    queryKey: ['saved_items', user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data: rows, error } = await supabase
        .from('saved_items')
        .select('subject_type, subject_id, created_at')
        .eq('member_id', user!.id)
        .order('created_at', { ascending: false })
        .limit(50);
      if (error) throw error;
      if (!rows?.length) return [];

      const entityIds = rows.filter(r => r.subject_type === 'entity').map(r => r.subject_id);
      const researcherIds = rows.filter(r => r.subject_type === 'researcher').map(r => r.subject_id);

      const [entities, researchers] = await Promise.all([
        entityIds.length
          ? supabase.from('entities').select('id, name, slug, headquarters, country').in('id', entityIds)
          : Promise.resolve({ data: [] as any[] }),
        researcherIds.length
          ? supabase.from('researchers').select('id, name, slug, current_affiliation, country').in('id', researcherIds)
          : Promise.resolve({ data: [] as any[] }),
      ]);

      const byId = new Map<string, any>();
      for (const e of entities.data ?? []) byId.set(`entity:${e.id}`, e);
      for (const r of researchers.data ?? []) byId.set(`researcher:${r.id}`, r);

      return rows.map(r => {
        const hit = byId.get(`${r.subject_type}:${r.subject_id}`);
        return {
          subject_type: r.subject_type,
          subject_id: r.subject_id,
          created_at: r.created_at,
          // A subject can disappear from under a bookmark (an entity merged
          // away, a researcher removed). Say so plainly instead of showing the
          // id.
          name: hit?.name ?? 'No longer on the map',
          slug: hit?.slug ?? null,
          detail: hit?.headquarters ?? hit?.current_affiliation ?? hit?.country ?? null,
        } as SavedRow;
      });
    },
  });

  // Only the three fields a member may change. guard_profile_self_edit()
  // rejects role, is_active, account_status, id and email, and the affiliation
  // badge is awarded by email confirmation, so none of those appear here.
  async function saveProfile() {
    if (!user) return;
    setSaving(true);
    setSaveError(null);
    try {
      const { error } = await supabase
        .from('profiles')
        .update({
          display_name: pDisplayName.trim() || null,
          is_pseudonymous: pPseudonymous,
          bio: pBio.trim() || null,
        })
        .eq('id', user.id);
      if (error) throw error;
      await queryClient.invalidateQueries({ queryKey: ['my_dashboard', user.id] });
      setEditing(false);
    } catch (e: any) {
      setSaveError(e?.message ?? 'Could not save your profile.');
    } finally {
      setSaving(false);
    }
  }

  // Countdown to the 24h participation gate for unverified accounts.
  useEffect(() => {
    if (!data?.profile || data.profile.can_participate || data.profile.verified_entity) {
      setHoursLeft(null);
      return;
    }
    const since = new Date(data.profile.member_since).getTime();
    const left = Math.max(0, Math.ceil((since + 24 * 3600_000 - Date.now()) / 3600_000));
    setHoursLeft(left);
  }, [data]);

  function startEditing() {
    setPDisplayName(p?.display_name ?? '');
    setPPseudonymous(!!p?.is_pseudonymous);
    setPBio(p?.bio ?? '');
    setSaveError(null);
    setEditing(true);
  }

  if (isLoading) {
    return (
      <div className="min-h-screen bg-background text-foreground flex flex-col font-sans">
        <Header />
        <main className="flex-1 flex items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </main>
      </div>
    );
  }

  const p = data?.profile;

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col font-sans">
      <Header />
      <main className="flex-1 container mx-auto px-4 py-10 space-y-8 max-w-4xl">

        <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4">
          <div>
            <h1 className="text-3xl font-display font-bold tracking-tight">
              {p?.display_name ?? 'Your dashboard'}
            </h1>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              {p?.is_pseudonymous && <Badge variant="outline">Pseudonymous</Badge>}
              {p?.verified_entity ? (
                <Link href={`/entity/${p.verified_entity.slug}`}
                      className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-0.5 text-xs text-primary hover:bg-primary/20">
                  <GraduationCap className="h-3.5 w-3.5" />
                  Verified at {p.verified_entity.name}
                </Link>
              ) : (
                <span className="text-xs">No verified institutional affiliation</span>
              )}
              {p && <span className="text-xs">· Member since {fmt(p.member_since)}</span>}
            </div>
          </div>
          <Button variant="outline" size="sm" onClick={logout} className="self-start">
            <LogOut className="mr-2 h-3.5 w-3.5" /> Sign out
          </Button>
        </div>

        {error && (
          <Alert variant="destructive">
            <AlertTitle>Could not load your dashboard</AlertTitle>
            <AlertDescription>{(error as Error).message}</AlertDescription>
          </Alert>
        )}

        {p && !p.email_confirmed && (
          <Alert>
            <MailWarning className="h-4 w-4" />
            <AlertTitle>Confirm your email</AlertTitle>
            <AlertDescription>
              Your address has not been confirmed yet. Open the link we sent to activate your account.
            </AlertDescription>
          </Alert>
        )}
        {p && p.email_confirmed && !p.can_participate && hoursLeft !== null && (
          <Alert>
            <Clock className="h-4 w-4" />
            <AlertTitle>Discussion unlocks in about {hoursLeft} hour{hoursLeft === 1 ? '' : 's'}</AlertTitle>
            <AlertDescription>
              New accounts wait 24 hours before commenting or voting. Submitting research is not
              affected — you can add institutions and researchers right now.
            </AlertDescription>
          </Alert>
        )}
        {p && p.account_status !== 'active' && (
          <Alert variant="destructive">
            <AlertTitle>Account {p.account_status}</AlertTitle>
            <AlertDescription>Participation is paused. Contact the project team if you think this is a mistake.</AlertDescription>
          </Alert>
        )}

        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {[
            { label: 'Submissions', n: data?.submissions.length ?? 0, icon: FileText },
            { label: 'Comments',    n: data?.counts.comments ?? 0,     icon: MessageSquare },
            { label: 'Citations',   n: data?.counts.citations ?? 0,    icon: Quote },
            { label: 'Interest',    n: data?.counts.votes ?? 0,        icon: ThumbsUp },
          ].map(({ label, n, icon: Icon }) => (
            <Card key={label} className="bg-card/50 border-border/50">
              <CardContent className="pt-5">
                <Icon className="h-4 w-4 text-primary mb-2" />
                <div className="text-2xl font-display font-bold">{n}</div>
                <div className="text-xs text-muted-foreground">{label}</div>
              </CardContent>
            </Card>
          ))}
        </div>

        <Card className="bg-card/50 border-border/50">
          <CardHeader className="flex flex-row items-start justify-between">
            <div>
              <CardTitle className="font-display">Your submissions</CardTitle>
              <CardDescription>Institutions and researchers you have added, and where each one stands.</CardDescription>
            </div>
            <Link href="/submit"><Button size="sm">Submit another</Button></Link>
          </CardHeader>
          <CardContent>
            {!data?.submissions.length ? (
              <p className="text-sm text-muted-foreground">
                Nothing yet. Submissions made while signed in appear here with their review status.
              </p>
            ) : (
              <ul className="divide-y divide-border/40">
                {data.submissions.map(s => {
                  const st = STATUS[s.status] ?? STATUS.pending;
                  const Icon = st.icon;
                  return (
                    <li key={s.id} className="py-3">
                      <div className="flex items-center justify-between gap-4">
                        <div className="min-w-0">
                          <div className="font-medium truncate">{s.name}</div>
                          <div className="text-xs text-muted-foreground">
                            {s.submission_type === 'entity' ? 'Institution' : 'Researcher'} · submitted {fmt(s.created_at)}
                          </div>
                        </div>
                        <div className={`flex items-center gap-1.5 text-xs shrink-0 ${st.tone}`}>
                          <Icon className="h-3.5 w-3.5" />
                          {st.label}
                          {s.status === 'approved' && s.published_slug && (
                            <Link href={`/${s.submission_type === 'entity' ? 'entity' : 'researcher'}/${s.published_slug}`}
                                  className="ml-2 inline-flex items-center gap-1 text-primary hover:underline">
                              View <ExternalLink className="h-3 w-3" />
                            </Link>
                          )}
                        </div>
                      </div>

                      {/* Explain a denial and offer a way forward. The
                          reviewer's internal note is not shown. */}
                      {s.status === 'denied' && (
                        <p className="mt-2 text-xs text-muted-foreground leading-relaxed border-t border-border/40 pt-2">
                          This is usually a question of scope or sourcing rather than a judgement on
                          the work itself.{' '}
                          <Link href="/submit" className="text-primary hover:underline">
                            Submit again with additional references
                          </Link>.
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card className="bg-card/50 border-border/50">
          <CardHeader className="flex flex-row items-start justify-between">
            <div>
              <CardTitle className="font-display">Profile</CardTitle>
              <CardDescription>
                How you appear to others. Your email is never shown publicly.
              </CardDescription>
            </div>
            {!editing && (
              <Button size="sm" variant="outline" onClick={startEditing}>Edit</Button>
            )}
          </CardHeader>
          <CardContent>
            {saveError && (
              <Alert variant="destructive" className="mb-4">
                <AlertDescription>{saveError}</AlertDescription>
              </Alert>
            )}

            {!editing ? (
              <dl className="space-y-3 text-sm">
                <div>
                  <dt className="text-xs text-muted-foreground">Display name</dt>
                  <dd>{p?.display_name || <span className="text-muted-foreground">Not set</span>}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Pseudonymous</dt>
                  <dd>{p?.is_pseudonymous ? 'Yes' : 'No'}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">About</dt>
                  <dd className="whitespace-pre-line">
                    {p?.bio || <span className="text-muted-foreground">Nothing yet</span>}
                  </dd>
                </div>
              </dl>
            ) : (
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="pDisplayName">Display name</Label>
                  <Input id="pDisplayName" maxLength={60} value={pDisplayName}
                    onChange={e => setPDisplayName(e.target.value)}
                    placeholder="How you appear publicly" />
                </div>

                <div className="flex items-start gap-3 rounded-md border border-border/50 bg-muted/20 p-3">
                  <Checkbox id="pPseudonymous" checked={pPseudonymous}
                    onCheckedChange={v => setPPseudonymous(v === true)} className="mt-0.5" />
                  <div className="space-y-1">
                    <Label htmlFor="pPseudonymous" className="text-sm font-medium cursor-pointer">
                      This is a pseudonym
                    </Label>
                    <p className="text-xs text-muted-foreground">
                      Pseudonymous researchers are welcome. Your email is never shown publicly
                      either way.
                    </p>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="pBio">About</Label>
                  <Textarea id="pBio" rows={3} maxLength={1000} value={pBio}
                    onChange={e => setPBio(e.target.value)}
                    placeholder="What you work on. Optional." />
                </div>

                <div className="flex gap-2">
                  <Button size="sm" onClick={saveProfile} disabled={saving}>
                    {saving && <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />}
                    Save
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setEditing(false)} disabled={saving}>
                    Cancel
                  </Button>
                </div>

                <p className="text-xs text-muted-foreground">
                  Your role, account status and institutional affiliation are not editable here.
                  The affiliation badge is awarded by confirming an email address at a
                  registered institution, not chosen.
                </p>
              </div>
            )}
          </CardContent>
        </Card>

        <TwoStepCard />

        <Card className="bg-card/50 border-border/50">
          <CardHeader>
            <CardTitle className="font-display">Saved research</CardTitle>
            <CardDescription>
              Your reading list. Private to you — not even administrators can see it.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {!savedItems?.length ? (
              <p className="text-sm text-muted-foreground">
                Nothing saved yet. Use <span className="font-medium">Save</span> on any researcher or
                institution to keep it here.
              </p>
            ) : (
              <ul className="divide-y divide-border/40">
                {savedItems.map(s => (
                  <li key={`${s.subject_type}-${s.subject_id}`} className="py-2.5 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      {s.slug ? (
                        <Link
                          href={`/${s.subject_type === 'entity' ? 'entity' : 'researcher'}/${s.slug}`}
                          className="font-medium hover:text-primary truncate block"
                        >
                          {s.name}
                        </Link>
                      ) : (
                        <span className="font-medium text-muted-foreground truncate block">{s.name}</span>
                      )}
                      <div className="text-xs text-muted-foreground">
                        {s.subject_type === 'entity' ? 'Institution' : s.subject_type === 'researcher' ? 'Researcher' : 'Paper'}
                        {s.detail ? ` · ${s.detail}` : ''}
                      </div>
                    </div>
                    <span className="text-xs text-muted-foreground shrink-0">{fmt(s.created_at)}</span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card className="bg-card/50 border-border/50">
          <CardHeader>
            <CardTitle className="font-display">Your recent activity</CardTitle>
            <CardDescription>
              Everything you have contributed, newest first. Only you and the project team can see this.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {!activity?.length ? (
              <p className="text-sm text-muted-foreground">
                Nothing yet. Submissions, comments and the research you mark as interesting all show up here.
              </p>
            ) : (
              <ul className="divide-y divide-border/40">
                {activity.map(a => (
                  <li key={`${a.kind}-${a.ref_id}-${a.occurred_at}`} className="py-2.5 flex items-start justify-between gap-4">
                    <div className="min-w-0 text-sm">
                      <span className="text-muted-foreground">{ACTIVITY_LABEL[a.kind] ?? a.kind}</span>{' '}
                      <span className="font-medium">{a.title ?? a.subtype ?? 'an entry'}</span>
                      {a.kind === 'submission' && a.status && (
                        <Badge variant="outline" className="ml-2 text-[10px]">
                          {STATUS[a.status]?.label ?? a.status}
                        </Badge>
                      )}
                    </div>
                    <span className="text-xs text-muted-foreground shrink-0">{fmt(a.occurred_at)}</span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <p className="text-xs text-muted-foreground">
          A member account can see and discuss what is on the map. It cannot change the map — every
          listing goes through review, and verification confirms that work exists, not that it is correct.
        </p>
      </main>
    </div>
  );
}
