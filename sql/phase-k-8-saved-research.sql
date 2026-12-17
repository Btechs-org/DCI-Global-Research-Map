-- Phase K.8 — saved research.
--
-- The dashboard's "Saved" tab, and the reason an account is worth having
-- for someone who never submits anything. Bookmarking a researcher or an
-- institution is private, costs nothing to allow, and is the difference
-- between an account that only exists to gate submissions and one that is
-- useful on its own.
--
-- Deliberately reuses the existing vocabulary rather than inventing one:
-- subject_kind (entity | researcher | work) is the same enum comments and
-- interest_votes use, and subject_id is text in all four of those tables
-- because entity ids are text while researcher ids are uuid. A new table
-- with its own shape would have been a second way to say the same thing.
--
-- Note this is NOT interest_votes. A vote is a public signal about demand
-- for research; a save is a private bookmark. They look similar and mean
-- different things, so they stay separate tables.
CREATE TABLE IF NOT EXISTS public.saved_items (
  member_id    uuid                NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  subject_type public.subject_kind NOT NULL,
  subject_id   text                NOT NULL,
  note         text                CHECK (char_length(note) <= 1000),
  created_at   timestamptz         NOT NULL DEFAULT now(),
  PRIMARY KEY (member_id, subject_type, subject_id)
);

COMMENT ON TABLE public.saved_items IS
  'Private bookmarks. Not interest_votes: a vote is a public signal about demand for research, a save is a personal reading list.';

CREATE INDEX IF NOT EXISTS saved_items_member_idx
  ON public.saved_items (member_id, created_at DESC);

ALTER TABLE public.saved_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.saved_items FROM anon;

-- Owner only, and no administrator exception. An admin has no business
-- reading what a member bookmarked: it is a private reading list, not
-- moderatable content, and nothing in the review workflow needs it.
CREATE POLICY "Member reads own saved items" ON public.saved_items
  FOR SELECT TO authenticated
  USING (member_id = auth.uid());

CREATE POLICY "Member saves as self" ON public.saved_items
  FOR INSERT TO authenticated
  WITH CHECK (member_id = auth.uid());

CREATE POLICY "Member edits own saved items" ON public.saved_items
  FOR UPDATE TO authenticated
  USING (member_id = auth.uid())
  WITH CHECK (member_id = auth.uid());

CREATE POLICY "Member removes own saved items" ON public.saved_items
  FOR DELETE TO authenticated
  USING (member_id = auth.uid());

-- Saving is not gated on can_participate() or can_submit(). Those guard
-- things that reach other people — a comment, a submission for review.
-- A bookmark reaches nobody, so a 24-hour wait or an unconfirmed address
-- would be friction with nothing on the other side of it.
