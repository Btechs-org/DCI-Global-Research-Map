/**
 * Published work, and the responses to it.
 *
 * This component never adjudicates. It says a response exists and links to it;
 * there is no verdict field in the schema. Verification by staff means the
 * response is real and resolves, never that it is correct.
 *
 * A response may be an external publication or another work already on the map.
 * Both render identically once stored.
 */
import { useState } from 'react';
import { CLICKABLE_OUTLINE, CLICKABLE_SOLID, CLICKABLE_PLAIN } from "@/lib/interactive";
import { Link } from 'wouter';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  FileText, ExternalLink, Loader2, MessageSquareWarning, Plus, Search, Clock,
  ChevronDown, ChevronUp,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { InterestButton } from '@/components/InterestButton';
import {
  submitRebuttal, searchWorks,
  REBUTTAL_KINDS, RELATIONSHIPS, type WorkRow,
} from '@/lib/participation';
import { publicWorkRebuttals } from '@/lib/published';

const REVIEW_LABELS: Record<string, { label: string; variant: 'default' | 'secondary' | 'outline' }> = {
  peer_reviewed: { label: 'Peer reviewed', variant: 'default' },
  preprint:      { label: 'Preprint',      variant: 'secondary' },
  independent:   { label: 'Independent',   variant: 'secondary' },
  unknown:       { label: 'Unverified',    variant: 'outline' },
};

function RebuttalPanel({ workId, workTitle }: { workId: string; workTitle: string }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'external' | 'on_map'>('external');
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [venue, setVenue] = useState('');
  const [kindValue, setKindValue] = useState('rebuttal');
  const [relationship, setRelationship] = useState('none');
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<{ work_id: string; title: string } | null>(null);

  const queryKey = ['rebuttals', workId];
  const { data: rebuttals = [], isLoading } = useQuery({
    queryKey,
    queryFn: () => publicWorkRebuttals(workId),
  });

  const { data: results = [] } = useQuery({
    queryKey: ['search-works', search],
    queryFn: () => searchWorks(search),
    enabled: mode === 'on_map' && search.trim().length > 1,
  });

  const submit = useMutation({
    mutationFn: async () => {
      if (!user) throw new Error('Not signed in');
      await submitRebuttal({
        workId,
        submittedBy: user.id,
        responseTitle: mode === 'on_map' ? (picked?.title ?? '') : title,
        responseUrl: mode === 'external' ? url : null,
        responseWorkId: mode === 'on_map' ? (picked?.work_id ?? null) : null,
        responseVenue: venue,
        responseKind: kindValue,
        relationship,
      });
    },
    onSuccess: () => {
      setTitle(''); setUrl(''); setVenue(''); setPicked(null); setSearch('');
      setOpen(false);
      queryClient.invalidateQueries({ queryKey });
      toast({
        title: 'Response submitted',
        description: 'An administrator will confirm it resolves before it appears publicly.',
      });
    },
    onError: (e: any) => toast({
      title: 'Could not submit that',
      description: e?.message ?? 'Please try again.',
      variant: 'destructive',
    }),
  });

  const ready = mode === 'external'
    ? title.trim().length >= 3 && /^https?:\/\//i.test(url.trim())
    : !!picked;

  return (
    <div className="mt-3 space-y-3">
      {isLoading ? null : rebuttals.length > 0 && (
        <ul className="space-y-2 border-l-2 border-border/50 pl-3">
          {rebuttals.map(r => (
            <li key={r.id} className="text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline" className="text-[10px] capitalize">
                  {r.response_kind.replace(/_/g, ' ')}
                </Badge>
                {r.status === 'pending' && (
                  <Badge variant="secondary" className="text-[10px] gap-1">
                    <Clock className="h-3 w-3" /> awaiting review
                  </Badge>
                )}
                {r.on_map_work_id && (
                  <Badge variant="outline" className="text-[10px]">on this map</Badge>
                )}
              </div>
              {/* Descriptive, never adjudicative: what the response is, and
                  where to read it. The reader decides who is right. */}
              <p className="mt-1 text-muted-foreground">
                Responded to by{' '}
                {r.response_url ? (
                  <a href={r.response_url} target="_blank" rel="noopener noreferrer nofollow"
                     className="text-primary hover:underline">{r.response_title}</a>
                ) : <span className="text-foreground">{r.response_title}</span>}
                {r.response_venue ? ` · ${r.response_venue}` : ''}
              </p>
            </li>
          ))}
        </ul>
      )}

      {!user ? null : !open ? (
        <Button
          variant="outline"
          size="sm"
          className={`h-7 px-2 text-xs ${CLICKABLE_OUTLINE}`}
          onClick={() => setOpen(true)}
        >
          <Plus className="mr-1 h-3 w-3 transition-transform duration-150 group-hover:rotate-90" />
          Link a response
        </Button>
      ) : (
        <div className="rounded-md border border-border/50 p-3 space-y-3 bg-background/50">
          <p className="text-xs text-muted-foreground">
            Linking a published response to <span className="text-foreground">{workTitle}</span>.
            We check that it exists and resolves — we do not judge who is right.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Kind of response</Label>
              <Select value={kindValue} onValueChange={setKindValue}>
                <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {REBUTTAL_KINDS.map(k => (
                    <SelectItem key={k.value} value={k.value}>{k.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Your connection to this</Label>
              <Select value={relationship} onValueChange={setRelationship}>
                <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {RELATIONSHIPS.map(r => (
                    <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="flex gap-2">
            <Button type="button" size="sm" variant={mode === 'external' ? 'default' : 'outline'}
              className={`h-7 px-2 text-xs ${mode === 'external' ? CLICKABLE_SOLID : CLICKABLE_OUTLINE}`}
              onClick={() => setMode('external')}>
              External publication
            </Button>
            <Button type="button" size="sm" variant={mode === 'on_map' ? 'default' : 'outline'}
              className={`h-7 px-2 text-xs ${mode === 'on_map' ? CLICKABLE_SOLID : CLICKABLE_OUTLINE}`}
              onClick={() => setMode('on_map')}>
              Already on this map
            </Button>
          </div>

          {mode === 'external' ? (
            <div className="space-y-2">
              <Input className="h-8 text-xs" placeholder="Title of the response"
                maxLength={500} value={title} onChange={e => setTitle(e.target.value)} />
              <Input className="h-8 text-xs" placeholder="https://… link to the published response"
                value={url} onChange={e => setUrl(e.target.value)} />
              <Input className="h-8 text-xs" placeholder="Venue or journal (optional)"
                value={venue} onChange={e => setVenue(e.target.value)} />
            </div>
          ) : (
            <div className="space-y-2">
              <div className="relative">
                <Search className="absolute left-2 top-2 h-4 w-4 text-muted-foreground" />
                <Input className="h-8 pl-8 text-xs" placeholder="Search work already on the map"
                  value={search} onChange={e => { setSearch(e.target.value); setPicked(null); }} />
              </div>
              {picked ? (
                <p className="text-xs">
                  Selected: <span className="text-primary">{picked.title}</span>{' '}
                  <button className={`underline text-muted-foreground ${CLICKABLE_PLAIN}`}
                    onClick={() => setPicked(null)}>change</button>
                </p>
              ) : results.length > 0 && (
                <ul className="max-h-40 overflow-y-auto rounded border border-border/50 divide-y divide-border/30">
                  {results.filter(r => r.work_id !== workId).map(r => (
                    <li key={r.work_id}>
                      <button type="button"
                        className={`w-full text-left px-2 py-1.5 text-xs hover:bg-primary/10 ${CLICKABLE_PLAIN}`}
                        onClick={() => setPicked({ work_id: r.work_id, title: r.title })}>
                        {r.title}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" className={`h-7 px-2 text-xs ${CLICKABLE_OUTLINE}`}
              onClick={() => setOpen(false)}>Cancel</Button>
            <Button size="sm" className={`h-7 px-2 text-xs ${CLICKABLE_SOLID}`}
              disabled={!ready || submit.isPending} onClick={() => submit.mutate()}>
              {submit.isPending
                ? <><Loader2 className="mr-1 h-3 w-3 animate-spin" /> Submitting…</>
                : 'Submit for review'}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

export function WorksSection({
  works, isLoading, showAuthors = false,
}: { works: WorkRow[]; isLoading?: boolean; showAuthors?: boolean }) {
  // Which abstracts are open. Declared above the early returns: a hook placed
  // after a conditional return sometimes does not run.
  const [openAbstracts, setOpenAbstracts] = useState<Set<string>>(new Set());
  function toggleAbstract(id: string) {
    setOpenAbstracts(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  if (isLoading) {
    return (
      <Card className="bg-card/50 border-border/50">
        <CardContent className="py-6 flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading publications…
        </CardContent>
      </Card>
    );
  }
  if (!works.length) return null;

  return (
    <Card className="bg-card/50 border-border/50">
      <CardHeader>
        <CardTitle className="font-display flex items-center gap-2">
          <FileText className="h-5 w-5 text-primary" /> Publications
          <span className="font-mono text-sm text-muted-foreground">({works.length})</span>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="space-y-5">
          {works.map(w => {
            const review = REVIEW_LABELS[w.review_status] ?? REVIEW_LABELS.unknown;
            return (
              <li key={w.work_id} className="border-t border-border/30 pt-5 first:border-0 first:pt-0">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm leading-relaxed">
                      {w.url ? (
                        <a href={w.url} target="_blank" rel="noopener noreferrer nofollow"
                           className="text-primary hover:underline inline-flex items-start gap-1">
                          {w.title}
                          <ExternalLink className="h-3 w-3 mt-1 shrink-0" />
                        </a>
                      ) : w.title}
                    </p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2">
                      <Badge variant={review.variant} className="text-[10px]">{review.label}</Badge>
                      {showAuthors && w.author_name && (
                        <span className="text-xs text-muted-foreground">
                          {w.author_slug
                            ? <Link href={`/researcher/${w.author_slug}`}
                                className="hover:text-primary">{w.author_name}</Link>
                            : w.author_name}
                        </span>
                      )}
                      {!!w.rebuttal_count && (
                        <Badge variant="outline" className="text-[10px] gap-1">
                          <MessageSquareWarning className="h-3 w-3" />
                          {w.rebuttal_count} response{w.rebuttal_count === 1 ? '' : 's'}
                        </Badge>
                      )}
                    </div>

                    {/* Where and when. Only the year: an imported work's
                        published_on is January 1st of the publication year.
                        Sliced off the string, because a Date west of UTC turns
                        2019-01-01 into 2018. */}
                    {(w.venue || w.published_on) && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        {[w.venue, w.published_on ? String(w.published_on).slice(0, 4) : null]
                          .filter(Boolean).join(' · ')}
                      </p>
                    )}

                    {w.abstract && (
                      <div className="mt-2">
                        <button
                          type="button"
                          onClick={() => toggleAbstract(w.work_id)}
                          aria-expanded={openAbstracts.has(w.work_id)}
                          className={`text-xs text-primary hover:underline inline-flex items-center gap-1 ${CLICKABLE_PLAIN}`}
                        >
                          {openAbstracts.has(w.work_id) ? (
                            <>Hide abstract <ChevronUp className="h-3 w-3" /></>
                          ) : (
                            <>Read abstract <ChevronDown className="h-3 w-3" /></>
                          )}
                        </button>
                        {openAbstracts.has(w.work_id) && (
                          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                            {w.abstract}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                  <InterestButton kind="work" id={w.work_id} size="sm" />
                </div>

                <RebuttalPanel workId={w.work_id} workTitle={w.title} />
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
