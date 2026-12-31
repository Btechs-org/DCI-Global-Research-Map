/**
 * Member participation: interest signals, comments, and rebuttals.
 *
 * Nothing here sorts or ranks by interest_count: it is an interest signal, not
 * a score. Nothing exposes who voted: counts are public, the voter list is not.
 */
import { supabase } from '@/lib/supabase';

export type SubjectKind = 'entity' | 'researcher' | 'work';

/** Mirrors public.declared_relationship. */
export const RELATIONSHIPS = [
  { value: 'none',                  label: 'No connection' },
  { value: 'self',                  label: 'This is me / my institution' },
  { value: 'same_institution',      label: 'Same institution' },
  { value: 'co_author',             label: 'Co-author' },
  { value: 'funder_or_grantee',     label: 'Funder or grantee' },
  { value: 'advisor_or_advisee',    label: 'Advisor or advisee' },
  { value: 'employer_or_employee',  label: 'Employer or employee' },
  { value: 'board_or_governance',   label: 'Board or governance' },
  { value: 'personal',              label: 'Personal connection' },
  { value: 'other',                 label: 'Other (please say)' },
] as const;

export const REBUTTAL_KINDS = [
  { value: 'rebuttal',           label: 'Rebuttal' },
  { value: 'reply',              label: 'Reply' },
  { value: 'matters_arising',    label: 'Matters arising' },
  { value: 'correction',         label: 'Correction' },
  { value: 'erratum',            label: 'Erratum' },
  { value: 'retraction_notice',  label: 'Retraction notice' },
] as const;

// Eligibility

/**
 * May this account contribute right now? Gated in the database on confirmed
 * email, active status, and account age (or a verified institutional
 * affiliation). Asked here so the UI can say why a control is disabled.
 */
export async function canParticipate(): Promise<boolean> {
  const { data, error } = await supabase.rpc('can_participate');
  if (error) return false;
  return data === true;
}

// Interest

export async function fetchInterestCounts(
  kind: SubjectKind, ids: string[],
): Promise<Record<string, number>> {
  if (!ids.length) return {};
  const { data, error } = await supabase
    .from('interest_counts')
    .select('subject_id, interest_count')
    .eq('subject_type', kind)
    .in('subject_id', ids);
  if (error) throw error;

  const out: Record<string, number> = {};
  for (const row of data ?? []) out[(row as any).subject_id] = (row as any).interest_count ?? 0;
  return out;
}

/** The signed-in member's own votes. RLS returns nobody else's. */
export async function fetchMyVotes(kind: SubjectKind): Promise<Set<string>> {
  const { data, error } = await supabase
    .from('interest_votes')
    .select('subject_id')
    .eq('subject_type', kind);
  if (error) return new Set();
  return new Set((data ?? []).map((r: any) => r.subject_id));
}

export async function setInterest(
  kind: SubjectKind, id: string, memberId: string, wanted: boolean,
): Promise<void> {
  if (wanted) {
    const { error } = await supabase
      .from('interest_votes')
      .insert({ subject_type: kind, subject_id: id, member_id: memberId });
    // A duplicate means it was already registered, which is the desired state.
    if (error && error.code !== '23505') throw error;
  } else {
    const { error } = await supabase
      .from('interest_votes').delete()
      .eq('subject_type', kind).eq('subject_id', id).eq('member_id', memberId);
    if (error) throw error;
  }
}

// Comments

export interface CommentRow {
  id: string;
  body: string;
  relationship: string;
  relationship_detail: string | null;
  created_at: string;
  author_name: string;
  author_is_pseudonymous: boolean;
  is_mine: boolean;
}

export async function fetchComments(kind: SubjectKind, id: string): Promise<CommentRow[]> {
  const { data, error } = await supabase.rpc('list_comments', {
    p_subject_type: kind, p_subject_id: id,
  });
  if (error) throw error;
  return (data ?? []) as CommentRow[];
}

export async function postComment(args: {
  kind: SubjectKind;
  id: string;
  authorId: string;
  body: string;
  relationship: string;
  relationshipDetail?: string | null;
}): Promise<void> {
  const { error } = await supabase.from('comments').insert({
    subject_type: args.kind,
    subject_id: args.id,
    author_id: args.authorId,
    body: args.body.trim(),
    relationship: args.relationship,
    relationship_detail: args.relationshipDetail?.trim() || null,
  });
  if (error) throw error;
}

// Works and rebuttals

export interface WorkRow {
  work_id: string;
  title: string;
  url: string | null;
  review_status: 'peer_reviewed' | 'preprint' | 'independent' | 'unknown';
  /** Verified responses. Absent when the row comes from the published files. */
  rebuttal_count?: number;
  interest_count?: number | null;
  author_name?: string;
  author_slug?: string;
  /** From OpenAlex where available. Null is common and means not supplied. */
  abstract?: string | null;
  venue?: string | null;
  /**
   * Imported works carry January 1st of the publication year, because OpenAlex
   * supplies a year and the column is a date. Render the year only, read off
   * the string: parsing "2019-01-01" as local time lands on 31 December 2018
   * west of UTC.
   */
  published_on?: string | null;
}

export async function fetchResearcherWorks(researcherId: string): Promise<WorkRow[]> {
  const { data, error } = await supabase.rpc('researcher_works', { p_researcher_id: researcherId });
  if (error) throw error;
  return (data ?? []) as WorkRow[];
}

export async function fetchEntityWorks(entityId: string): Promise<WorkRow[]> {
  const { data, error } = await supabase.rpc('entity_works', { p_entity_id: entityId });
  if (error) throw error;
  return (data ?? []) as WorkRow[];
}

export interface RebuttalRow {
  id: string;
  response_title: string;
  response_url: string | null;
  response_venue: string | null;
  response_kind: string;
  published_on: string | null;
  status: 'pending' | 'verified' | 'declined';
  on_map_work_id: string | null;
  is_mine: boolean;
}

export async function fetchWorkRebuttals(workId: string): Promise<RebuttalRow[]> {
  const { data, error } = await supabase.rpc('work_rebuttals', { p_work_id: workId });
  if (error) throw error;
  return (data ?? []) as RebuttalRow[];
}

export async function searchWorks(q: string): Promise<{ work_id: string; title: string; url: string | null }[]> {
  if (!q.trim()) return [];
  const { data, error } = await supabase.rpc('search_works', { p_query: q, p_limit: 10 });
  if (error) return [];
  return (data ?? []) as any[];
}

/**
 * Propose a response to a work. It lands as `pending` and is invisible to the
 * public until staff verify it. Verification means the response exists and
 * resolves, never that it is correct.
 */
export async function submitRebuttal(args: {
  workId: string;
  submittedBy: string;
  responseTitle: string;
  responseUrl?: string | null;
  responseWorkId?: string | null;
  responseVenue?: string | null;
  responseKind: string;
  relationship: string;
}): Promise<void> {
  const { error } = await supabase.from('rebuttals').insert({
    work_id: args.workId,
    submitted_by: args.submittedBy,
    response_title: args.responseTitle.trim(),
    response_url: args.responseUrl?.trim() || null,
    response_work_id: args.responseWorkId || null,
    response_venue: args.responseVenue?.trim() || null,
    response_kind: args.responseKind,
    relationship: args.relationship,
    status: 'pending',
  });
  if (error) throw error;
}

// Moderation (admin only). Every call below is gated on is_admin() inside the
// database; the UI hiding a button is a convenience.

export interface ModerationRebuttal {
  id: string;
  work_id: string;
  work_title: string;
  response_title: string;
  response_url: string | null;
  response_venue: string | null;
  response_kind: string;
  published_on: string | null;
  relationship: string;
  on_map_title: string | null;
  submitter_name: string;
  status: 'pending' | 'verified' | 'declined';
  decline_reason: string | null;
  created_at: string;
}

export async function fetchModerationRebuttals(status: string | null): Promise<ModerationRebuttal[]> {
  const { data, error } = await supabase.rpc('moderation_rebuttals', { p_status: status });
  if (error) throw error;
  return (data ?? []) as ModerationRebuttal[];
}

export async function reviewRebuttal(id: string, decision: 'verified' | 'declined', reason?: string) {
  const { error } = await supabase.rpc('review_rebuttal', {
    p_id: id, p_decision: decision, p_reason: reason ?? null,
  });
  if (error) throw error;
}

export interface ModerationComment {
  id: string;
  body: string;
  state: 'visible' | 'pending' | 'hidden' | 'removed';
  subject_type: SubjectKind;
  subject_id: string;
  subject_name: string | null;
  relationship: string;
  relationship_detail: string | null;
  author_name: string;
  author_id: string;
  moderation_note: string | null;
  created_at: string;
}

export async function fetchModerationComments(state: string | null): Promise<ModerationComment[]> {
  const { data, error } = await supabase.rpc('moderation_comments', { p_state: state, p_limit: 200 });
  if (error) throw error;
  return (data ?? []) as ModerationComment[];
}

export async function moderateComment(id: string, state: 'visible' | 'hidden' | 'removed', note?: string) {
  const { error } = await supabase.rpc('moderate_comment', {
    p_id: id, p_state: state, p_note: note ?? null,
  });
  if (error) throw error;
}

export interface CoordinationSignal {
  subject_type: string;
  subject_id: string;
  contributions_7d: number;
  distinct_accounts: number;
  from_new_accounts: number;
  first_seen: string;
  last_seen: string;
}

/**
 * Subjects worth a human look: several accounts, some of them new, converging
 * on one record inside a week. Advisory only: nothing here blocks anybody.
 */
export async function fetchCoordinationSignals(): Promise<CoordinationSignal[]> {
  const { data, error } = await supabase.rpc('review_coordination_signals');
  if (error) return [];
  return (data ?? []) as CoordinationSignal[];
}

export async function fetchModerationCounts(): Promise<{
  pending_rebuttals: number; hidden_comments: number; coordination_flags: number;
}> {
  const { data, error } = await supabase.rpc('moderation_counts');
  if (error || !data?.length) return { pending_rebuttals: 0, hidden_comments: 0, coordination_flags: 0 };
  return data[0];
}
