-- Phase K.9 — read state for the notification centre.
--
-- Shared across administrators rather than per-person. The review queue is
-- a shared workload: if one admin reads "new submission from X" and goes
-- and reviews it, the alert should stop demanding attention from everyone
-- else too. Per-person read state would mean three admins each dismissing
-- the same notification about work only one of them did.
ALTER TABLE public.notification_outbox
  ADD COLUMN IF NOT EXISTS read_at timestamptz;

COMMENT ON COLUMN public.notification_outbox.read_at IS
  'When an administrator marked this seen in the notification centre. Shared across admins rather than per-person: the review queue is a shared workload, so one admin reading an alert clears it for the team.';

-- Partial index: the unread list is the only query that matters here, and
-- it shrinks as things are read, so indexing the whole table would be
-- paying for rows nobody asks about.
CREATE INDEX IF NOT EXISTS notification_outbox_unread_idx
  ON public.notification_outbox (created_at DESC) WHERE read_at IS NULL;
