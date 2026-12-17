-- ===================================================================
-- PHASE G.1 — The map's arcs become real relationships.
--
-- The globe already animates dashes travelling along arcs, but the arc
-- network under them is decorative: every entity is connected to every
-- other entity, so the strings mean nothing. This function returns the
-- edges that actually exist in the data, for the globe to use as its road
-- network instead:
--
--   topic        two contributors share at least one approved topic
--   affiliation  a researcher holds a post at an institution
--
-- Arc density rule (from docs/connections-proposal.md §6): topics with up
-- to 8 holders connect all pairs; larger topics connect hub-and-spoke
-- through their best-connected member, otherwise "Bitcoin" alone (18
-- holders) would contribute 153 edges of hairball.
-- ===================================================================
SET search_path = public, extensions;

CREATE OR REPLACE FUNCTION public.map_connections()
RETURNS TABLE (
  kind        TEXT,
  a_id        TEXT,
  a_kind      TEXT,
  b_id        TEXT,
  b_kind      TEXT,
  topic_slugs TEXT[],
  weight      INT
)
LANGUAGE sql STABLE SET search_path = public, extensions AS $$
WITH holders AS (
  -- Every (contributor, topic) link, with merges followed and only
  -- approved topics — pending vocabulary must not draw public arcs.
  SELECT DISTINCT et.entity_id::text AS node_id, 'organization' AS node_kind,
         tr.topic_id, tr.slug
    FROM public.entity_topics et
    JOIN public.topics_resolved tr ON tr.requested_id = et.topic_id
   WHERE tr.status = 'approved'
  UNION
  SELECT DISTINCT rt.researcher_id::text, 'researcher',
         tr.topic_id, tr.slug
    FROM public.researcher_topics rt
    JOIN public.topics_resolved tr ON tr.requested_id = rt.topic_id
   WHERE tr.status = 'approved'
),
sized AS (
  SELECT topic_id, count(*) AS n FROM holders GROUP BY topic_id
),
-- The hub of a large topic is its best-connected member: the node holding
-- the most topics overall, name-ordered for determinism.
degree AS (
  SELECT node_id, node_kind, count(*) AS deg FROM holders GROUP BY node_id, node_kind
),
hub AS (
  SELECT DISTINCT ON (h.topic_id)
         h.topic_id, h.node_id, h.node_kind
    FROM holders h
    JOIN degree d ON d.node_id = h.node_id AND d.node_kind = h.node_kind
   ORDER BY h.topic_id, d.deg DESC, h.node_id
),
raw_pairs AS (
  -- Small topics: every pair.
  SELECT h1.topic_id, h1.slug,
         h1.node_id AS a_id, h1.node_kind AS a_kind,
         h2.node_id AS b_id, h2.node_kind AS b_kind
    FROM holders h1
    JOIN holders h2 ON h2.topic_id = h1.topic_id AND h1.node_id < h2.node_id
    JOIN sized s   ON s.topic_id  = h1.topic_id AND s.n <= 8
  UNION
  -- Large topics: every member to the hub, pair ordered canonically so the
  -- same edge from two topics aggregates instead of duplicating.
  SELECT h.topic_id, h.slug,
         LEAST(h.node_id, hub.node_id),
         CASE WHEN h.node_id < hub.node_id THEN h.node_kind ELSE hub.node_kind END,
         GREATEST(h.node_id, hub.node_id),
         CASE WHEN h.node_id < hub.node_id THEN hub.node_kind ELSE h.node_kind END
    FROM holders h
    JOIN sized s ON s.topic_id = h.topic_id AND s.n > 8
    JOIN hub     ON hub.topic_id = h.topic_id AND hub.node_id <> h.node_id
)
SELECT 'topic', p.a_id, p.a_kind, p.b_id, p.b_kind,
       array_agg(DISTINCT p.slug ORDER BY p.slug),
       count(DISTINCT p.topic_id)::int
  FROM raw_pairs p
 GROUP BY p.a_id, p.a_kind, p.b_id, p.b_kind

UNION ALL

SELECT 'affiliation', a.researcher_id::text, 'researcher',
       a.entity_id, 'organization', '{}'::text[], 1
  FROM public.affiliations a;
$$;

GRANT EXECUTE ON FUNCTION public.map_connections() TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

-- ---------- Verification ---------------------------------------------
SELECT 'edges by kind' AS check, kind, count(*) FROM public.map_connections() GROUP BY kind;

SELECT 'heaviest topic edges' AS check, a_id, b_id, weight,
       array_to_string(topic_slugs, ', ') AS topics
  FROM public.map_connections()
 WHERE kind = 'topic'
 ORDER BY weight DESC
 LIMIT 10;

-- The density rule working: no topic should contribute more than
-- greatest(n-1, n*(n-1)/2 for n<=8) edges.
SELECT 'edges mentioning bitcoin' AS check, count(*)
  FROM public.map_connections()
 WHERE 'bitcoin' = ANY(topic_slugs);
