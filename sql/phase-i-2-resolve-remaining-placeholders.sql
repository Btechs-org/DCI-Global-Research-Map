-- ===================================================================
-- PHASE I.2 — The last two placeholder coordinates.
--
-- ALREADY APPLIED to production on 2026-11-04, ahead of this file being
-- written. Kept so the change is in the migration history rather than
-- only in a chat log, and so a rebuilt database ends up in the same
-- state. It is safe to re-run: each row is matched on its known-bad
-- coordinate, so a record already corrected is left alone.
--
-- WHY THESE TWO WERE HELD BACK
--
-- Phase I.1 corrected ten institutions sitting on geocoder country
-- centroids. Two were left for a person, because their correct location
-- was a question rather than a lookup. Pauloes answered both:
--
--   Bitcoin Research Institute   at the University of Wyoming, Laramie.
--                                Its coordinate was the centre of CANADA
--                                while its country said United States —
--                                and, as it turns out, its own
--                                headquarters field already said
--                                "Laramie, United States". The answer was
--                                in the record the whole time; I had
--                                compared country against coordinate and
--                                never read the third column.
--
--   Stillmark Research           Los Angeles. I had guessed London in the
--                                I.1 notes on the basis that Stillmark is
--                                a Bitcoin investment firm; that guess was
--                                wrong, which is the argument for having
--                                left it out of I.1 rather than writing it
--                                in.
--
-- Coordinates are campus/city level, matching the precision of I.1.
-- ===================================================================
SET search_path = public, extensions;

-- ---------- Before ------------------------------------------------------
SELECT 'before' AS check, name, country, headquarters, latitude, longitude
  FROM public.entities
 WHERE name IN ('Bitcoin Research Institute','Stillmark Research')
 ORDER BY name;

-- ---------- The corrections --------------------------------------------
-- headquarters is set alongside the coordinate: Stillmark had none, and a
-- coordinate with no city beside it is how the first set of placeholders
-- went unnoticed for as long as they did.
WITH fixes(name, lat, lng, hq, old_lat, old_lng) AS (VALUES
  ('Bitcoin Research Institute', 41.3149, -105.5666, 'Laramie, United States',     56.1304, -106.3468),
  ('Stillmark Research',         34.0522, -118.2437, 'Los Angeles, United States', 39.8283,  -98.5795)
)
UPDATE public.entities e
   SET latitude     = f.lat,
       longitude    = f.lng,
       headquarters = f.hq,
       updated_at   = NOW()
  FROM fixes f
 WHERE e.name = f.name
   AND e.latitude  = f.old_lat
   AND e.longitude = f.old_lng;

-- ---------- Verification ------------------------------------------------
-- All four should return 0. Together they say: every institution has a
-- coordinate, it is its own, it is not a country centroid, and it is on
-- the planet.
SELECT 'still on a country centroid' AS check, count(*) AS n
  FROM public.entities
 WHERE (latitude, longitude) IN
       ((39.8283,-98.5795),(56.1304,-106.3468),(55.3781,-3.436),(29.6439,-82.3557))
UNION ALL
SELECT 'sharing a coordinate with another entity', count(*)
  FROM (SELECT latitude, longitude FROM public.entities
         WHERE latitude IS NOT NULL
         GROUP BY latitude, longitude HAVING count(*) > 1) x
UNION ALL
SELECT 'missing a coordinate', count(*)
  FROM public.entities WHERE latitude IS NULL OR longitude IS NULL
UNION ALL
SELECT 'outside a plausible lat/lng range', count(*)
  FROM public.entities
 WHERE latitude IS NOT NULL
   AND (latitude NOT BETWEEN -90 AND 90 OR longitude NOT BETWEEN -180 AND 180);

-- ===================================================================
-- STILL OPEN, and not a coordinate problem
--
--   Christian Kümmerle is affiliated here with the University of Central
--   Florida, whose pin I.1 moved from Gainesville to Orlando. He was
--   already on the needs_review list from the phase D.5 paper repair, so
--   the affiliation itself is worth confirming — the pin is only as right
--   as the link to it.
-- ===================================================================
