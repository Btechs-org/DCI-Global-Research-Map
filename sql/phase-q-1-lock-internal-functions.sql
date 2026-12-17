-- Phase Q-1: only the database's own triggers may call two internal functions.
--
-- public.enqueue_notification() queues a notification email. It was callable by
-- anyone holding the public (anon) key, so a visitor could queue mail to any
-- address. public.unique_slug() is a helper for the slug triggers and was
-- callable the same way.
--
-- Both are only ever called from SECURITY DEFINER functions owned by postgres
-- (notify_submission_created, notify_submission_reviewed, handle_email_confirmed,
-- set_slug, create_researcher_for_authorship, publish_work_submission), which
-- keep working: they run as the owner, and the owner keeps EXECUTE.
--
-- To reverse:
--   GRANT EXECUTE ON FUNCTION public.enqueue_notification(text, text, text, text, jsonb, text, text) TO anon, authenticated;
--   GRANT EXECUTE ON FUNCTION public.unique_slug(text, text, text) TO anon, authenticated;

REVOKE EXECUTE ON FUNCTION public.enqueue_notification(text, text, text, text, jsonb, text, text)
  FROM PUBLIC, anon, authenticated;

REVOKE EXECUTE ON FUNCTION public.unique_slug(text, text, text)
  FROM PUBLIC, anon, authenticated;

-- Check: both rows should show false, false.
SELECT p.proname,
       has_function_privilege('anon', p.oid, 'EXECUTE')          AS anon_can_call,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS signed_in_can_call
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname IN ('enqueue_notification', 'unique_slug');
