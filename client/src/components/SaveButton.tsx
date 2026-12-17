/**
 * Save a researcher, institution or paper to your own reading list.
 *
 * Private by design: public.saved_items is owner-only under row-level security,
 * with no administrator exception.
 *
 * This is not the interest vote. A vote is a public signal and feeds
 * interest_counts; a save reaches nobody. They are separate tables and separate
 * controls.
 *
 * Signed-out visitors see the control and are invited to sign in.
 */
import { useState } from 'react';
import { Link } from 'wouter';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Bookmark, BookmarkCheck, Loader2 } from 'lucide-react';

export type SubjectKind = 'entity' | 'researcher' | 'work';

export function SaveButton({
  subjectType,
  subjectId,
  size = 'sm',
}: {
  subjectType: SubjectKind;
  subjectId: string;
  size?: 'sm' | 'default';
}) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);

  const { data: saved } = useQuery<boolean>({
    queryKey: ['saved_item', user?.id, subjectType, subjectId],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('saved_items')
        .select('subject_id')
        .eq('member_id', user!.id)
        .eq('subject_type', subjectType)
        .eq('subject_id', subjectId)
        .maybeSingle();
      if (error) throw error;
      return !!data;
    },
  });

  if (!user) {
    return (
      <Link href={`/login?next=${encodeURIComponent(window.location.pathname)}`}>
        <Button variant="outline" size={size}>
          <Bookmark className="h-3.5 w-3.5 mr-2" />
          Sign in to save
        </Button>
      </Link>
    );
  }

  async function toggle() {
    if (!user) return;
    setBusy(true);
    try {
      if (saved) {
        await supabase
          .from('saved_items')
          .delete()
          .eq('member_id', user.id)
          .eq('subject_type', subjectType)
          .eq('subject_id', subjectId);
      } else {
        // upsert, not insert: the primary key is (member_id, subject_type,
        // subject_id), so a double click or a stale "not saved" read would
        // otherwise raise a duplicate-key error.
        await supabase
          .from('saved_items')
          .upsert(
            { member_id: user.id, subject_type: subjectType, subject_id: subjectId },
            { onConflict: 'member_id,subject_type,subject_id' },
          );
      }
      await queryClient.invalidateQueries({ queryKey: ['saved_item', user.id, subjectType, subjectId] });
      await queryClient.invalidateQueries({ queryKey: ['saved_items', user.id] });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button
      variant={saved ? 'secondary' : 'outline'}
      size={size}
      onClick={toggle}
      disabled={busy}
      aria-pressed={!!saved}
    >
      {busy
        ? <Loader2 className="h-3.5 w-3.5 mr-2 animate-spin" />
        : saved
          ? <BookmarkCheck className="h-3.5 w-3.5 mr-2" />
          : <Bookmark className="h-3.5 w-3.5 mr-2" />}
      {saved ? 'Saved' : 'Save'}
    </Button>
  );
}
