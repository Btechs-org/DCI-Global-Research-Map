/**
 * Relevance review queue for publications quarantined pending review.
 *
 * Each row shows the sentence the verdict rested on, a link to the paper, and
 * what the old classifier claimed.
 *
 * A decision here is final: every downstream query reads
 * COALESCE(reviewed_status, proposed_status), so re-running the audit or the
 * quarantine migration will not overturn it.
 */
import { useState } from 'react';
import { Link } from 'wouter';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { Header } from '@/components/Header';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { useToast } from '@/hooks/use-toast';
import {
  Loader2, ArrowLeft, ExternalLink, Check, X, HelpCircle, Users, Quote,
} from 'lucide-react';

interface QueueRow {
  openalex_id: string;
  work_id: string | null;
  slug: string | null;
  title: string;
  doi: string | null;
  publication_year: number | null;
  cited_by_count: number | null;
  visibility: string | null;
  proposed_status: string;
  reviewed_status: string | null;
  category: string | null;
  qualifying_topic: string | null;
  evidence_source: string;
  evidence_passage: string | null;
  reason: string;
  confidence: number | null;
  readable_at: string | null;
  prior_scope_kind: string | null;
  prior_scope_evidence: string | null;
  credited_researchers: number;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
}

const TABS = [
  { id: 'needs_review',        label: 'Needs review' },
  { id: 'out_of_scope',        label: 'Out of scope' },
  { id: 'verified_bitcoin',    label: 'Bitcoin' },
  { id: 'verified_stablecoin', label: 'Stablecoin' },
] as const;

const EVIDENCE_LABEL: Record<string, string> = {
  title: 'from the title',
  abstract: 'from the abstract',
  full_text: 'from the full text',
  none: 'no text available',
};

export default function AdminRelevance() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [tab, setTab] = useState<string>('needs_review');
  const [notes, setNotes] = useState<Record<string, string>>({});

  const { data: counts = {} } = useQuery<Record<string, number>>({
    queryKey: ['relevance-counts'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('relevance_review_counts');
      if (error) throw error;
      return (data ?? {}) as Record<string, number>;
    },
  });

  const { data: rows = [], isLoading, error } = useQuery<QueueRow[]>({
    queryKey: ['relevance-queue', tab],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('relevance_review_queue', {
        p_status: tab, p_limit: 200,
      });
      if (error) throw error;
      return (data ?? []) as QueueRow[];
    },
  });

  const decide = useMutation({
    mutationFn: async ({ id, status, note }: { id: string; status: string; note?: string }) => {
      const { data, error } = await supabase.rpc('set_relevance_verdict', {
        p_openalex_id: id, p_status: status, p_note: note ?? null,
      });
      if (error) throw error;
      return data as { title: string; visibility: string };
    },
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['relevance-queue'] });
      qc.invalidateQueries({ queryKey: ['relevance-counts'] });
      /* Says which way it went, because "saved" would not. Restoring a
         paper and burying it are one click apart. */
      toast({
        title: res.visibility === 'public' ? 'Back on the map' : 'Kept off the map',
        description: res.title.slice(0, 90),
      });
    },
    onError: (e: any) =>
      toast({ title: 'Could not record that', description: e.message, variant: 'destructive' }),
  });

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col font-sans">
      <Header />
      <main className="flex-1 container mx-auto px-4 py-12">
        <Link href="/admin" className="text-sm text-muted-foreground hover:text-primary inline-flex items-center gap-1 mb-6">
          <ArrowLeft className="h-3.5 w-3.5" /> Admin
        </Link>

        <h1 className="font-display text-3xl mb-2">Relevance review</h1>
        <p className="text-sm text-muted-foreground max-w-3xl mb-8">
          Each publication below was assessed against the inclusion policy, and the
          sentence the verdict rested on is shown with it. A decision here is
          permanent: everything downstream reads the reviewed status in preference
          to the policy's, so re-running the audit will not overturn it.
        </p>

        <div className="flex flex-wrap gap-2 mb-8">
          {TABS.map(t => (
            <Button
              key={t.id}
              variant={tab === t.id ? 'default' : 'outline'}
              size="sm"
              onClick={() => setTab(t.id)}
            >
              {t.label}
              {counts[t.id] != null && (
                <span className="ml-2 font-mono text-xs opacity-70">{counts[t.id]}</span>
              )}
            </Button>
          ))}
        </div>

        {error && (
          <Alert variant="destructive" className="mb-6">
            <AlertDescription className="text-xs">{(error as any).message}</AlertDescription>
          </Alert>
        )}

        {isLoading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground py-8">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading the queue…
          </div>
        ) : rows.length === 0 ? (
          <Card className="bg-card/50 border-border/50">
            <CardContent className="py-10 text-center text-sm text-muted-foreground">
              Nothing in this queue.
            </CardContent>
          </Card>
        ) : (
          <ul className="space-y-5">
            {rows.map(r => (
              <li key={r.openalex_id}>
                <Card className="bg-card/50 border-border/50">
                  <CardContent className="pt-6 space-y-4">

                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0">
                        <h2 className="font-medium leading-snug">
                          {r.readable_at ? (
                            <a href={r.readable_at} target="_blank" rel="noopener noreferrer nofollow"
                               className="text-primary hover:underline inline-flex items-start gap-1">
                              {r.title}
                              <ExternalLink className="h-3 w-3 mt-1 shrink-0" />
                            </a>
                          ) : r.title}
                        </h2>
                        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                          {r.publication_year && <span>{r.publication_year}</span>}
                          {r.cited_by_count != null && <span>{r.cited_by_count} citations</span>}
                          <span className="inline-flex items-center gap-1">
                            <Users className="h-3 w-3" /> {r.credited_researchers} credited
                          </span>
                          <Badge variant="outline" className="text-[10px]">
                            {r.visibility === 'public' ? 'on the map' : 'quarantined'}
                          </Badge>
                          {!r.readable_at && (
                            <span className="text-amber-600 dark:text-amber-400">no copy to read</span>
                          )}
                        </div>
                      </div>
                      {r.confidence != null && (
                        <span className="font-mono text-xs text-muted-foreground shrink-0">
                          {r.confidence.toFixed(2)}
                        </span>
                      )}
                    </div>

                    <div className="rounded-lg border border-border/50 bg-background/40 p-3 space-y-2">
                      <p className="text-sm">{r.reason}</p>
                      {r.evidence_passage && (
                        <blockquote className="flex gap-2 text-xs text-muted-foreground italic">
                          <Quote className="h-3 w-3 shrink-0 mt-0.5" />
                          <span>
                            {r.evidence_passage}
                            <span className="not-italic"> — {EVIDENCE_LABEL[r.evidence_source] ?? r.evidence_source}</span>
                          </span>
                        </blockquote>
                      )}
                      {r.prior_scope_evidence && (
                        // The old classifier's justification, kept visible for
                        // the reviewer.
                        <p className="text-xs text-muted-foreground">
                          Previously filed as <span className="font-mono">{r.prior_scope_kind}</span> on
                          the evidence <span className="font-mono">&ldquo;{r.prior_scope_evidence}&rdquo;</span>
                        </p>
                      )}
                    </div>

                    {r.reviewed_at && (
                      <p className="text-xs text-muted-foreground">
                        Reviewed {new Date(r.reviewed_at).toLocaleDateString()}
                        {r.review_note && <> &mdash; {r.review_note}</>}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      <Input
                        value={notes[r.openalex_id] ?? ''}
                        placeholder="Why, in a few words (optional)"
                        className="h-8 text-xs max-w-md"
                        onChange={e => setNotes(n => ({ ...n, [r.openalex_id]: e.target.value }))}
                      />
                      <div className="flex gap-2 ml-auto">
                        <Button size="sm" disabled={decide.isPending}
                          onClick={() => decide.mutate({
                            id: r.openalex_id, status: 'verified_bitcoin', note: notes[r.openalex_id] })}>
                          <Check className="h-3.5 w-3.5 mr-1.5" /> Bitcoin
                        </Button>
                        <Button size="sm" variant="secondary" disabled={decide.isPending}
                          onClick={() => decide.mutate({
                            id: r.openalex_id, status: 'verified_stablecoin', note: notes[r.openalex_id] })}>
                          <Check className="h-3.5 w-3.5 mr-1.5" /> Stablecoin
                        </Button>
                        {tab !== 'needs_review' && (
                          <Button size="sm" variant="outline" disabled={decide.isPending}
                            onClick={() => decide.mutate({
                              id: r.openalex_id, status: 'needs_review', note: notes[r.openalex_id] })}>
                            <HelpCircle className="h-3.5 w-3.5 mr-1.5" /> Undecided
                          </Button>
                        )}
                        <Button size="sm" variant="outline" disabled={decide.isPending}
                          className="text-destructive hover:text-destructive"
                          onClick={() => decide.mutate({
                            id: r.openalex_id, status: 'out_of_scope', note: notes[r.openalex_id] })}>
                          <X className="h-3.5 w-3.5 mr-1.5" /> Out of scope
                        </Button>
                      </div>
                    </div>

                  </CardContent>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}
