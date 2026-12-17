-- Phase K.10 — record the contributor's acknowledgement.
--
-- The brief asks for a required acknowledgement that a submission is
-- accurate and that the contribution terms are accepted. A checkbox that
-- is only checked in the browser is not an acknowledgement: it leaves no
-- evidence, and the form is not the only way to reach /api/submissions.
--
-- So the server refuses a submission whose payload does not carry the
-- acknowledgement, and stamps this column from its own clock at insert.
-- The value answers "when", not merely "whether", which is the part that
-- matters if a listing is ever disputed.
--
-- Nullable because the four submissions that predate user accounts have
-- no acknowledgement to record, and inventing one for them would be
-- writing down something that never happened.
ALTER TABLE public.submissions
  ADD COLUMN IF NOT EXISTS terms_accepted_at timestamptz;

COMMENT ON COLUMN public.submissions.terms_accepted_at IS
  'When the contributor confirmed the submission was accurate and accepted the contribution terms. Recorded server-side at insert: an acknowledgement nobody stored did not happen. NULL on the four rows that predate accounts.';
