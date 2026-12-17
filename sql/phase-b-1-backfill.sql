-- ===================================================================
-- PHASE B.1 — Backfill the new taxonomy from existing data.
--
-- Old columns are READ, never dropped. If anything here is wrong it can
-- be corrected by re-running with different mappings; the source data
-- is untouched until Phase E.
--
-- Contributor types are mapped per entity rather than by rule, because
-- the old `type` values do not survive translation: "Public" covered a
-- university, an academic centre, and three community hubs.
-- ===================================================================
SET search_path = public, extensions;

-- ---------- 0. Country centroids (needed for auto-created orgs) -------
UPDATE public.places p SET latitude = v.lat, longitude = v.lng
  FROM (VALUES
    ('US', 39.8283, -98.5795), ('GB', 55.3781,  -3.4360), ('CA', 56.1304,-106.3468),
    ('DE', 51.1657,  10.4515), ('NL', 52.1326,   5.2913), ('SE', 60.1282,  18.6435),
    ('CH', 46.8182,   8.2275), ('BR',-14.2350, -51.9253), ('AR',-38.4161, -63.6167),
    ('UG',  1.3733,  32.2903), ('NG',  9.0820,   8.6753), ('PH', 12.8797, 121.7740),
    ('TR', 38.9637,  35.2433)
  ) AS v(iso, lat, lng)
 WHERE p.iso_code = v.iso AND p.latitude IS NULL;

-- ---------- 1. Contributor type, per entity ---------------------------
UPDATE public.entities e SET contributor_type_id = v.ct
  FROM (VALUES
    -- Degree-granting institutions
    ('Carnegie Mellon University',                                          'university'),
    ('Delft University of Technology (TU Delft)',                           'university'),
    ('Princeton University',                                                'university'),
    ('University College London (UCL)',                                     'university'),
    ('University of Central Florida',                                       'university'),
    ('University of North Carolina at Charlotte (UNC Charlotte)',           'university'),
    ('Makerere University',                                                 'university'),
    ('University of Brasilia (UnB)',                                        'university'),
    -- Labs, groups and centres — including those inside universities
    ('Decentralized Systems and Network Services Research Group (KASTEL)',  'institute'),
    ('Networked Systems Group (ETH Zurich)',                                'institute'),
    ('Secura Lab',                                                          'institute'),
    ('MIT Media Lab',                                                       'institute'),
    ('MIT Digital Currency Initiative',                                     'institute'),
    ('Bitcoin Innovation Hub i am editing this ',                           'institute'),
    -- Community / non-governmental organisations
    ('Buenos Aires Research Hub',                                           'nonprofit'),
    ('Lagos Research Hub',                                                  'nonprofit'),
    ('Manila Research Hub',                                                 'nonprofit'),
    ('Istanbul Research Hub',                                               'nonprofit'),
    ('Vinteum',                                                             'nonprofit')
  ) AS v(nm, ct)
 WHERE e.name = v.nm;

-- Anything unmapped (e.g. the leftover test record) is flagged, not guessed.
UPDATE public.entities SET needs_review = TRUE WHERE contributor_type_id IS NULL;

-- ---------- 2. Activities (formerly risk_level) -----------------------
INSERT INTO public.entity_activities (entity_id, activity_id, is_primary)
SELECT e.id, lower(e.risk_level), TRUE
  FROM public.entities e
 WHERE e.risk_level IS NOT NULL
   AND lower(e.risk_level) IN (SELECT id FROM public.activities)
ON CONFLICT (entity_id, activity_id) DO NOTHING;

-- Researchers all produce knowledge; that is what makes them researchers.
INSERT INTO public.researcher_activities (researcher_id, activity_id, is_primary)
SELECT r.id, 'research', TRUE FROM public.researchers r
ON CONFLICT (researcher_id, activity_id) DO NOTHING;

-- ---------- 3. Places -------------------------------------------------
UPDATE public.entities e SET place_id = p.id
  FROM public.places p
 WHERE p.kind = 'country' AND lower(p.name) = lower(e.country) AND e.place_id IS NULL;

UPDATE public.researchers r SET place_id = p.id
  FROM public.places p
 WHERE p.kind = 'country' AND lower(p.name) = lower(r.country) AND r.place_id IS NULL;

-- ---------- 4. City from headquarters ---------------------------------
-- "Pittsburgh, Pennsylvania, USA" -> "Pittsburgh". Skipped where there is
-- no comma, since "Florida" is a state, not a city.
UPDATE public.entities
   SET city = btrim(split_part(headquarters, ',', 1))
 WHERE city IS NULL AND headquarters IS NOT NULL AND position(',' in headquarters) > 0;

UPDATE public.entities SET needs_review = TRUE
 WHERE city IS NULL AND headquarters IS NOT NULL;

-- ---------- 5. Tags -> topics -----------------------------------------
-- Dropped: anything that names a place (matched against `places`), plus an
-- explicit list of tags superseded by another dimension. Everything else
-- becomes an approved canonical topic.
CREATE TEMP TABLE _tag_map ON COMMIT DROP AS
SELECT DISTINCT tag,
       public.slugify(tag) AS slug,
       CASE
         WHEN public.slugify(tag) IN (SELECT slug FROM public.places)              THEN 'place'
         WHEN lower(btrim(tag)) IN ('usa','uk','latin america','southeast asia',
                                    'middle east','south asia','east africa')      THEN 'place'
         WHEN lower(btrim(tag)) IN ('university','non-profit','nonprofit','mit')    THEN 'contributor_type'
         WHEN lower(btrim(tag)) IN ('research','education','adoption','development')THEN 'activity'
         WHEN lower(btrim(tag)) IN ('dci global')                                   THEN 'dropped'
         ELSE 'topic'
       END AS disposition
  FROM public.entities, jsonb_array_elements_text(coalesce(tags,'[]'::jsonb)) AS tag;

INSERT INTO public.topics (label, source, status)
SELECT DISTINCT tag, 'canonical', 'approved' FROM _tag_map WHERE disposition = 'topic'
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.entity_topics (entity_id, topic_id)
SELECT DISTINCT e.id, t.id
  FROM public.entities e,
       jsonb_array_elements_text(coalesce(e.tags,'[]'::jsonb)) AS tag
  JOIN _tag_map m ON m.tag = tag AND m.disposition = 'topic'
  JOIN public.topics t ON t.slug = m.slug
ON CONFLICT (entity_id, topic_id) DO NOTHING;

-- ---------- 6. Research categories (inferred, flagged for review) ------
-- Nothing in the old schema records discipline, so this is inference from
-- topics and activities. Every affected row is marked needs_review: the
-- point is to give you a first pass to correct, not a finished taxonomy.
INSERT INTO public.entity_categories (entity_id, category_id)
SELECT DISTINCT et.entity_id, v.category_id
  FROM public.entity_topics et
  JOIN public.topics t ON t.id = et.topic_id
  JOIN (VALUES
    ('cryptography',         'cryptography'), ('privacy','cryptography'),
    ('network-security',     'cryptography'), ('blockchain-analysis','cryptography'),
    ('routing-attacks',      'cryptography'),
    ('lightning-network',    'payments'),     ('routing','payments'),
    ('pathfinding',          'payments'),     ('remittances','payments'),
    ('stablecoins',          'payments'),
    ('bitcoin-p2p',          'computer-science'), ('network-measurement','computer-science'),
    ('decentralization',     'computer-science'), ('tech','computer-science'),
    ('bitcoin',              'computer-science'),
    ('digital-currency',     'economics'),    ('inflation-hedge','economics'),
    ('economic-stability',   'economics')
  ) AS v(topic_slug, category_id) ON v.topic_slug = t.slug
ON CONFLICT DO NOTHING;

-- Activity implies a category too.
INSERT INTO public.entity_categories (entity_id, category_id)
SELECT ea.entity_id, CASE ea.activity_id
         WHEN 'education' THEN 'education-workforce'
         WHEN 'adoption'  THEN 'adoption-inclusion' END
  FROM public.entity_activities ea
 WHERE ea.activity_id IN ('education','adoption')
ON CONFLICT DO NOTHING;

UPDATE public.entities SET needs_review = TRUE
 WHERE id IN (SELECT entity_id FROM public.entity_categories);

-- Researchers inherit a first-pass category from their institution.
INSERT INTO public.researcher_categories (researcher_id, category_id)
SELECT DISTINCT r.id, ec.category_id
  FROM public.researchers r
  JOIN public.entity_categories ec ON ec.entity_id = r.entity_id
ON CONFLICT DO NOTHING;
UPDATE public.researchers SET needs_review = TRUE;

-- ---------- 7. Existing affiliations ----------------------------------
INSERT INTO public.affiliations (researcher_id, entity_id, role, is_primary)
SELECT r.id, e.id, r.role, TRUE
  FROM public.researchers r JOIN public.entities e ON e.id = r.entity_id
ON CONFLICT DO NOTHING;

-- ---------- 8. Auto-create the missing institutions -------------------
-- 10 organisations named by researchers that were never on the map. Created
-- with the country's centroid and needs_review = TRUE, so they appear but
-- are obviously provisional until someone sets a real address.
WITH missing AS (
  SELECT DISTINCT btrim(r.current_affiliation) AS nm,
         (array_agg(r.country ORDER BY r.country))[1] AS country
    FROM public.researchers r
   WHERE r.current_affiliation IS NOT NULL AND btrim(r.current_affiliation) <> ''
     AND NOT EXISTS (SELECT 1 FROM public.entities e WHERE e.id = r.entity_id)
     AND NOT EXISTS (SELECT 1 FROM public.entities e2 WHERE lower(e2.name) = lower(btrim(r.current_affiliation)))
   GROUP BY btrim(r.current_affiliation)
)
INSERT INTO public.entities (
  id, name, category, type, country, latitude, longitude, description,
  contributor_type_id, place_id, needs_review
)
SELECT 'entity-' || (EXTRACT(EPOCH FROM NOW())*1000)::BIGINT || '-' || substr(md5(m.nm),1,7),
       m.nm, 'Research Network', 'Academic', coalesce(m.country,''),
       coalesce(p.latitude, 0), coalesce(p.longitude, 0),
       'Added automatically from a researcher affiliation. Details pending review.',
       CASE WHEN m.nm ILIKE '%universit%' OR m.nm ILIKE '%college%'
            THEN 'university' ELSE 'institute' END,
       p.id, TRUE
  FROM missing m
  LEFT JOIN public.places p ON p.kind = 'country' AND lower(p.name) = lower(m.country);

-- Link the researchers to what was just created.
INSERT INTO public.affiliations (researcher_id, entity_id, role, is_primary)
SELECT r.id, e.id, r.role, TRUE
  FROM public.researchers r
  JOIN public.entities e ON lower(e.name) = lower(btrim(r.current_affiliation))
 WHERE NOT EXISTS (SELECT 1 FROM public.affiliations a WHERE a.researcher_id = r.id)
ON CONFLICT DO NOTHING;

-- Every new organisation does research by definition of how it got here.
INSERT INTO public.entity_activities (entity_id, activity_id, is_primary)
SELECT e.id, 'research', TRUE FROM public.entities e
 WHERE e.needs_review AND NOT EXISTS (
   SELECT 1 FROM public.entity_activities ea WHERE ea.entity_id = e.id)
ON CONFLICT DO NOTHING;

NOTIFY pgrst, 'reload schema';

-- ---------- Verification ---------------------------------------------
SELECT 'contributor types' AS check, ct.label, count(e.id) AS n
  FROM public.contributor_types ct LEFT JOIN public.entities e ON e.contributor_type_id = ct.id
 GROUP BY ct.label, ct.sort_order ORDER BY ct.sort_order;

SELECT 'unclassified' AS check, name FROM public.entities WHERE contributor_type_id IS NULL;

SELECT 'affiliation coverage' AS check,
       (SELECT count(DISTINCT researcher_id) FROM public.affiliations) AS linked,
       (SELECT count(*) FROM public.researchers) AS total;

SELECT 'topics created' AS check, count(*) FROM public.topics;
SELECT 'tag disposition' AS check, disposition, count(DISTINCT tag) FROM _tag_map GROUP BY disposition ORDER BY disposition;

SELECT 'entities by continent' AS check, cont.name AS continent, count(*) AS n
  FROM public.entities e
  JOIN public.places c ON c.id = e.place_id
  JOIN public.places cont ON cont.id = c.parent_id
 GROUP BY cont.name ORDER BY n DESC;

SELECT 'needs review' AS check, count(*) FILTER (WHERE needs_review) AS entities FROM public.entities;
