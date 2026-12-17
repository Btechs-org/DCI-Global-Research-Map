-- ===================================================================
-- PHASE B.4 — Repair the tag -> topic backfill.
--
-- B.1 wrote a cartesian product: the lateral alias `tag` collided with
-- _tag_map.tag, so the join condition resolved to m.tag = m.tag and
-- every entity received every topic (18 entities x 18 topics = 324).
-- entity_categories and researcher_categories were derived from that,
-- so all three are rebuilt here from the original tags column, which
-- was never modified.
-- ===================================================================
SET search_path = public, extensions;

DELETE FROM public.researcher_categories;
DELETE FROM public.entity_categories;
DELETE FROM public.entity_topics;

-- Same disposition rules as B.1.
CREATE TEMP TABLE _tag_map ON COMMIT DROP AS
SELECT DISTINCT x.tag AS tag_text,
       public.slugify(x.tag) AS slug,
       CASE
         WHEN public.slugify(x.tag) IN (SELECT slug FROM public.places)               THEN 'place'
         WHEN lower(btrim(x.tag)) IN ('usa','uk','latin america','southeast asia',
                                      'middle east','south asia','east africa')       THEN 'place'
         WHEN lower(btrim(x.tag)) IN ('university','non-profit','nonprofit','mit')     THEN 'contributor_type'
         WHEN lower(btrim(x.tag)) IN ('research','education','adoption','development') THEN 'activity'
         WHEN lower(btrim(x.tag)) IN ('dci global')                                    THEN 'dropped'
         ELSE 'topic'
       END AS disposition
  FROM public.entities e
  CROSS JOIN LATERAL jsonb_array_elements_text(coalesce(e.tags,'[]'::jsonb)) AS x(tag);

-- Explicit aliases on both sides — the mistake that caused this was an
-- unqualified column resolving to the wrong table.
INSERT INTO public.entity_topics (entity_id, topic_id)
SELECT DISTINCT e.id, t.id
  FROM public.entities e
  CROSS JOIN LATERAL jsonb_array_elements_text(coalesce(e.tags,'[]'::jsonb)) AS x(tag)
  JOIN _tag_map m  ON m.tag_text = x.tag AND m.disposition = 'topic'
  JOIN public.topics t ON t.slug = m.slug
ON CONFLICT DO NOTHING;

-- Categories inferred from the (now correct) topic links.
INSERT INTO public.entity_categories (entity_id, category_id)
SELECT DISTINCT et.entity_id, v.category_id
  FROM public.entity_topics et
  JOIN public.topics t ON t.id = et.topic_id
  JOIN (VALUES
    ('cryptography','cryptography'), ('privacy','cryptography'),
    ('network-security','cryptography'), ('blockchain-analysis','cryptography'),
    ('routing-attacks','cryptography'),
    ('lightning-network','payments'), ('routing','payments'),
    ('pathfinding','payments'), ('remittances','payments'), ('stablecoins','payments'),
    ('bitcoin-p2p','computer-science'), ('network-measurement','computer-science'),
    ('decentralization','computer-science'), ('tech','computer-science'),
    ('bitcoin','computer-science'),
    ('digital-currency','economics'), ('inflation-hedge','economics'),
    ('economic-stability','economics')
  ) AS v(topic_slug, category_id) ON v.topic_slug = t.slug
ON CONFLICT DO NOTHING;

INSERT INTO public.entity_categories (entity_id, category_id)
SELECT ea.entity_id, CASE ea.activity_id
         WHEN 'education' THEN 'education-workforce'
         WHEN 'adoption'  THEN 'adoption-inclusion' END
  FROM public.entity_activities ea
 WHERE ea.activity_id IN ('education','adoption')
ON CONFLICT DO NOTHING;

-- Researchers inherit from their primary institution, via affiliations
-- (entity_id is being retired).
INSERT INTO public.researcher_categories (researcher_id, category_id)
SELECT DISTINCT a.researcher_id, ec.category_id
  FROM public.affiliations a
  JOIN public.entity_categories ec ON ec.entity_id = a.entity_id
 WHERE a.is_primary
ON CONFLICT DO NOTHING;

-- Researchers also inherit their institution's topics as a starting point.
INSERT INTO public.researcher_topics (researcher_id, topic_id)
SELECT DISTINCT a.researcher_id, et.topic_id
  FROM public.affiliations a
  JOIN public.entity_topics et ON et.entity_id = a.entity_id
 WHERE a.is_primary
ON CONFLICT DO NOTHING;

NOTIFY pgrst, 'reload schema';

-- ---------- Verification ----------
-- Topics per entity should now vary, not be a flat 18 for everyone.
SELECT 'topics per entity' AS check, e.name, count(et.topic_id) AS topics
  FROM public.entities e LEFT JOIN public.entity_topics et ON et.entity_id = e.id
 GROUP BY e.name ORDER BY topics DESC, e.name LIMIT 12;

SELECT 'link totals' AS check,
       (SELECT count(*) FROM public.entity_topics)         AS entity_topics,
       (SELECT count(*) FROM public.entity_categories)     AS entity_categories,
       (SELECT count(*) FROM public.researcher_topics)     AS researcher_topics,
       (SELECT count(*) FROM public.researcher_categories) AS researcher_categories;

-- These should now be plausible rather than near-total.
SELECT 'filter: lightning' AS check, count(*) FROM public.search_contributors(NULL,NULL,NULL,NULL,NULL,NULL,ARRAY['lightning-network']);
SELECT 'filter: cryptography' AS check, count(*) FROM public.search_contributors(NULL,NULL,NULL,NULL,ARRAY['cryptography']);
SELECT 'filter: economics' AS check, count(*) FROM public.search_contributors(NULL,NULL,NULL,NULL,ARRAY['economics']);

SELECT 'topic usage' AS check, t.label, count(et.entity_id) AS entities
  FROM public.topics t LEFT JOIN public.entity_topics et ON et.topic_id = t.id
 GROUP BY t.label ORDER BY entities DESC, t.label;
