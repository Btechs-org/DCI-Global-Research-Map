-- Supabase Row Level Security (RLS) Policies for entities table
-- Run this in Supabase SQL Editor to enable RLS and create policies

-- Step 1: Enable Row Level Security on the entities table
ALTER TABLE entities ENABLE ROW LEVEL SECURITY;

-- Step 2: Create policies for different operations

-- Policy 1: Allow public read access (anyone can view entities)
-- This is useful for a public-facing application
CREATE POLICY "Allow public read access"
ON entities
FOR SELECT
USING (true);

-- Policy 2: Allow authenticated users to insert new entities
-- Only logged-in users can create entities
CREATE POLICY "Allow authenticated insert"
ON entities
FOR INSERT
TO authenticated
WITH CHECK (true);

-- Policy 3: Allow authenticated users to update entities
-- Only logged-in users can update entities
CREATE POLICY "Allow authenticated update"
ON entities
FOR UPDATE
TO authenticated
USING (true)
WITH CHECK (true);

-- Policy 4: Allow authenticated users to delete entities
-- Only logged-in users can delete entities
CREATE POLICY "Allow authenticated delete"
ON entities
FOR DELETE
TO authenticated
USING (true);

-- Alternative: More restrictive policies (if you want to limit access)

-- Option A: Only allow users to modify their own entities (if you add a user_id column)
-- CREATE POLICY "Users can update own entities"
-- ON entities
-- FOR UPDATE
-- TO authenticated
-- USING (auth.uid() = user_id)
-- WITH CHECK (auth.uid() = user_id);

-- Option B: Only allow specific roles to modify
-- CREATE POLICY "Only admins can modify"
-- ON entities
-- FOR ALL
-- TO authenticated
-- USING (
--   EXISTS (
--     SELECT 1 FROM user_roles
--     WHERE user_id = auth.uid()
--     AND role = 'admin'
--   )
-- );

-- Verify RLS is enabled
SELECT 
  schemaname,
  tablename,
  rowsecurity
FROM pg_tables
WHERE tablename = 'entities';

-- List all policies on entities table
SELECT 
  schemaname,
  tablename,
  policyname,
  permissive,
  roles,
  cmd,
  qual,
  with_check
FROM pg_policies
WHERE tablename = 'entities';

