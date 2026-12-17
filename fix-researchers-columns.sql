-- Corrects researchers.entity_id, which was created as UUID but references
-- entities.id (TEXT). Safe: researchers is currently empty.
ALTER TABLE public.researchers
  ALTER COLUMN entity_id TYPE TEXT USING entity_id::text;

CREATE INDEX IF NOT EXISTS idx_researchers_entity_id
  ON public.researchers(entity_id);

-- Refresh PostgREST's cached schema so the API sees the new type immediately.
NOTIFY pgrst, 'reload schema';
