-- Supabase Database Schema for DCI Global Network
-- Run this in your Supabase SQL Editor

-- Create entities table
CREATE TABLE IF NOT EXISTS entities (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  country TEXT NOT NULL,
  latitude REAL NOT NULL,
  longitude REAL NOT NULL,
  description TEXT NOT NULL,
  logo TEXT,
  tags JSONB DEFAULT '[]'::jsonb,
  source_links JSONB DEFAULT '[]'::jsonb,
  type TEXT NOT NULL,
  headquarters TEXT NOT NULL,
  founded INTEGER,
  employees TEXT,
  risk_level TEXT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Create indexes for common queries
CREATE INDEX IF NOT EXISTS idx_entities_category ON entities(category);
CREATE INDEX IF NOT EXISTS idx_entities_country ON entities(country);
CREATE INDEX IF NOT EXISTS idx_entities_risk_level ON entities(risk_level);
CREATE INDEX IF NOT EXISTS idx_entities_type ON entities(type);

-- Create function to update updated_at timestamp
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ language 'plpgsql';

-- Create trigger to automatically update updated_at
CREATE TRIGGER update_entities_updated_at
  BEFORE UPDATE ON entities
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

-- Row Level Security (RLS)
-- Enable RLS
ALTER TABLE entities ENABLE ROW LEVEL SECURITY;

-- Allow public read access (anyone can view entities)
CREATE POLICY "Public read" ON entities
  FOR SELECT
  USING (true);

-- IMPORTANT: By default, with RLS enabled and only a SELECT policy,
-- INSERT, UPDATE, and DELETE are automatically blocked for anonymous users.
-- This is the secure default behavior.

-- Optional: Allow authenticated users to insert/update/delete
-- Uncomment these when you have authentication set up:
-- 
-- CREATE POLICY "Allow authenticated insert" ON entities
--   FOR INSERT
--   TO authenticated
--   WITH CHECK (true);
--
-- CREATE POLICY "Allow authenticated update" ON entities
--   FOR UPDATE
--   TO authenticated
--   USING (true)
--   WITH CHECK (true);
--
-- CREATE POLICY "Allow authenticated delete" ON entities
--   FOR DELETE
--   TO authenticated
--   USING (true);

-- Create researchers table
CREATE TABLE IF NOT EXISTS researchers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  current_affiliation TEXT,
  role TEXT,
  research_focus TEXT,
  notable_papers JSONB DEFAULT '[]'::jsonb,
  source_links JSONB DEFAULT '[]'::jsonb,
  country TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Create indexes for researchers
CREATE INDEX IF NOT EXISTS idx_researchers_affiliation ON researchers(current_affiliation);
CREATE INDEX IF NOT EXISTS idx_researchers_country ON researchers(country);

-- Create trigger to automatically update updated_at for researchers
CREATE TRIGGER update_researchers_updated_at
  BEFORE UPDATE ON researchers
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

-- Row Level Security (RLS) for researchers
ALTER TABLE researchers ENABLE ROW LEVEL SECURITY;

-- Allow public read access (anyone can view researchers)
CREATE POLICY "Public read researchers" ON researchers
  FOR SELECT
  USING (true);
