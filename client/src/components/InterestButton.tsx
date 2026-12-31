/**
 * The interest control. It registers that someone finds a record worth
 * attention; it is not a quality score and nothing on the site ranks by it.
 *
 * Two display modes: given `count`/`voted` it renders from them, so a list of
 * thirty cards costs two queries; given neither it fetches its own, which is
 * what detail pages want.
 */
import { useEffect, useState } from 'react';
import { CLICKABLE_OUTLINE, CLICKABLE_SOLID } from "@/lib/interactive";
import { Link } from 'wouter';
import { ArrowBigUp, Loader2 } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import {
  Tooltip, TooltipContent, TooltipProvider, TooltipTrigger,
} from '@/components/ui/tooltip';
import { useToast } from '@/hooks/use-toast';
import {
  canParticipate, fetchMyVotes, setInterest, type SubjectKind,
} from '@/lib/participation';
import { publicInterestCounts } from '@/lib/published';

interface InterestButtonProps {
  kind: SubjectKind;
  id: string;
  /** Supplied by a list that batched the counts; omit to self-fetch. */
  count?: number;
  voted?: boolean;
  size?: 'sm' | 'md';
  /** Set inside a clickable card so the click does not also follow the link. */
  stopPropagation?: boolean;
  className?: string;
}

export function InterestButton({
  kind, id, count, voted, size = 'md', stopPropagation = false, className,
}: InterestButtonProps) {
  const { user } = useAuth();
  const { toast } = useToast();

  const controlled = count !== undefined;
  const [localCount, setLocalCount] = useState(count ?? 0);
  const [localVoted, setLocalVoted] = useState(voted ?? false);
  const [busy, setBusy] = useState(false);
  const [eligible, setEligible] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(!controlled);

  // Keep in step when a parent list refetches.
  useEffect(() => { if (count !== undefined) setLocalCount(count); }, [count]);
  useEffect(() => { if (voted !== undefined) setLocalVoted(voted); }, [voted]);

  useEffect(() => {
    if (controlled) return;
    let alive = true;
    (async () => {
      try {
        const counts = await publicInterestCounts(kind, [id]);
        if (alive) setLocalCount(counts[id] ?? 0);
        if (user) {
          const mine = await fetchMyVotes(kind);
          if (alive) setLocalVoted(mine.has(id));
        }
      } catch {
        /* a missing count is not worth an error state */
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, [controlled, kind, id, user?.id]);

  // Only asked once a signed-in member is actually looking at the control.
  useEffect(() => {
    if (!user) { setEligible(null); return; }
    let alive = true;
    canParticipate().then(ok => { if (alive) setEligible(ok); });
    return () => { alive = false; };
  }, [user?.id]);

  async function toggle(e: React.MouseEvent) {
    if (stopPropagation) { e.preventDefault(); e.stopPropagation(); }
    if (!user || busy) return;

    if (eligible === false) {
      toast({
        title: 'Not ready to contribute yet',
        description:
          'Confirm your email address, and note that new accounts can take part ' +
          '24 hours after signing up. Verifying an institutional email removes the wait.',
      });
      return;
    }

    const next = !localVoted;
    setBusy(true);
    setLocalVoted(next);                       // optimistic
    setLocalCount(c => Math.max(0, c + (next ? 1 : -1)));
    try {
      await setInterest(kind, id, user.id, next);
    } catch (err: any) {
      setLocalVoted(!next);                    // put it back
      setLocalCount(c => Math.max(0, c + (next ? -1 : 1)));
      toast({
        title: 'Could not register that',
        description: err?.message ?? 'Please try again.',
        variant: 'destructive',
      });
    } finally {
      setBusy(false);
    }
  }

  const small = size === 'sm';

  // Voted renders as a filled (primary) button, unvoted as an outline, so each
  // takes the matching hover treatment from the shared definition.
  const interactive = localVoted ? CLICKABLE_SOLID : CLICKABLE_OUTLINE;

  const body = (
    <span className="inline-flex items-center gap-1">
      {busy
        ? <Loader2 className={small ? 'h-3.5 w-3.5 animate-spin' : 'h-4 w-4 animate-spin'} />
        : <ArrowBigUp
            className={`${small ? 'h-3.5 w-3.5' : 'h-4 w-4'} ${localVoted ? 'fill-current' : ''} `
              + 'transition-transform duration-150 group-hover:-translate-y-0.5'} />}
      <span className="font-mono tabular-nums">{loading ? '–' : localCount}</span>
    </span>
  );

  // Signed out: the control still shows the count and routes to sign-in
  // rather than pretending not to exist.
  if (!user) {
    return (
      <TooltipProvider>
        <Tooltip delayDuration={200}>
          <TooltipTrigger asChild>
            <Link
              href="/login"
              onClick={e => { if (stopPropagation) e.stopPropagation(); }}
              className={className}
            >
              <Button variant="outline" size={small ? 'sm' : 'default'}
                className={`${small ? 'h-7 px-2 text-xs' : ''} ${interactive}`}>
                {body}
              </Button>
            </Link>
          </TooltipTrigger>
          <TooltipContent>Sign in to register interest</TooltipContent>
        </Tooltip>
      </TooltipProvider>
    );
  }

  return (
    <TooltipProvider>
      <Tooltip delayDuration={200}>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant={localVoted ? 'default' : 'outline'}
            size={small ? 'sm' : 'default'}
            className={`${small ? 'h-7 px-2 text-xs' : ''} ${interactive} ${className ?? ''}`}
            onClick={toggle}
            disabled={busy}
            aria-pressed={localVoted}
            aria-label={localVoted ? 'Remove your interest' : 'Register interest'}
          >
            {body}
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          {eligible === false
            ? 'Confirm your email to take part'
            : localVoted ? 'You are interested — click to undo' : 'Register interest'}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
