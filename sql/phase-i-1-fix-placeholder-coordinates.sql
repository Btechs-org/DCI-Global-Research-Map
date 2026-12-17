-- ===================================================================
-- PHASE I.1 — Replace placeholder coordinates with real campus locations.
--
-- WHY
--
-- Ten institutions carry coordinates that are not their own:
--
--   39.8283, -98.5795   geographic centre of the United States   (8 records)
--   56.1304, -106.3468  geographic centre of Canada              (2 records)
--   55.3781,  -3.4360   geographic centre of the United Kingdom  (1 record)
--   29.6439, -82.3557   Gainesville, Florida                     (1 record)
--
-- The first three are the classic "country centroid" fallback a geocoder
-- returns when it is handed a country and nothing else. They were invisible
-- while markers were flat pins; the vertical prongs in the new globe design
-- stack them into a single spike in Kansas, which is what surfaced them.
--
-- The fourth is a different mistake: 29.6439, -82.3557 is the University of
-- FLORIDA in Gainesville, not the University of CENTRAL Florida in Orlando.
-- Two different universities about 160 km apart.
--
-- RESEARCHERS NEED NO CHANGE. All thirteen people affiliated with these
-- institutions have NULL coordinates and inherit their institution's
-- position at render time, so each one follows automatically.
--
-- Coordinates below are principal campus locations. They are deliberately
-- campus-level rather than building-level: at the zoom a globe is read at,
-- a specific department door is false precision.
-- ===================================================================
SET search_path = public, extensions;

-- ---------- 0. Before ---------------------------------------------------
SELECT 'before' AS check, name, country, latitude, longitude
  FROM public.entities
 WHERE (latitude, longitude) IN
       ((39.8283,-98.5795),(56.1304,-106.3468),(55.3781,-3.436),(29.6439,-82.3557))
 ORDER BY name;

-- ---------- 1. The corrections -----------------------------------------
-- Matched on name AND the known-bad coordinate, so a record someone has
-- already corrected by hand is left alone.
WITH fixes(name, lat, lng, old_lat, old_lng) AS (VALUES
  ('Colorado State University',                      40.5734,  -105.0865, 39.8283,  -98.5795),
  ('MIT Media Lab',                                  42.3608,   -71.0872, 39.8283,  -98.5795),
  ('Old Dominion University',                        36.8855,   -76.3058, 39.8283,  -98.5795),
  ('University of Colorado',                         40.0076,  -105.2659, 39.8283,  -98.5795),
  ('University of Mississippi',                      34.3650,   -89.5384, 39.8283,  -98.5795),
  ('University of Oregon',                           44.0448,  -123.0726, 39.8283,  -98.5795),
  ('University of Virginia',                         38.0336,   -78.5080, 39.8283,  -98.5795),
  ('Cardiff University',                             51.4816,    -3.1791, 55.3781,   -3.4360),
  ('McMaster University',                            43.2609,   -79.9192, 56.1304, -106.3468),
  ('University of Central Florida',                  28.6024,   -81.2001, 29.6439,  -82.3557)
)
UPDATE public.entities e
   SET latitude  = f.lat,
       longitude = f.lng,
       updated_at = NOW()
  FROM fixes f
 WHERE e.name = f.name
   AND e.latitude  = f.old_lat
   AND e.longitude = f.old_lng;

NOTIFY pgrst, 'reload schema';

-- ---------- Verification ------------------------------------------------
SELECT 'after' AS check, name, country, latitude, longitude
  FROM public.entities
 WHERE name IN ('Colorado State University','MIT Media Lab','Old Dominion University',
                'University of Colorado','University of Mississippi','University of Oregon',
                'University of Virginia','Cardiff University','McMaster University',
                'University of Central Florida')
 ORDER BY name;

-- Two records are deliberately NOT fixed here, because their correct
-- location is a question for a person rather than a lookup. See the note
-- at the end of this file.
SELECT 'still on a centroid (needs a human)' AS check, name, country, latitude, longitude
  FROM public.entities
 WHERE (latitude, longitude) IN ((39.8283,-98.5795),(56.1304,-106.3468),(55.3781,-3.436))
 ORDER BY name;

SELECT 'no two institutions share a point any more' AS check,
       count(*) AS clusters_remaining
  FROM (SELECT latitude, longitude FROM public.entities
         WHERE latitude IS NOT NULL
         GROUP BY latitude, longitude HAVING count(*) > 1) x;

-- ===================================================================
-- NOT FIXED, and why
--
--   Bitcoin Research Institute   country says United States, coordinate is
--                                the centre of Canada. No organisation of
--                                that name has a campus I can place with
--                                confidence, and the country field and the
--                                coordinate disagree. Affiliated researcher:
--                                Matt Carlsson.
--
--   Stillmark Research           on the US centroid, country United States.
--                                Stillmark is a Bitcoin-focused investment
--                                firm rather than a university, and my
--                                understanding is that it operates from
--                                London — which would make the country wrong
--                                too. Not a guess worth writing into the
--                                database. Affiliated researcher: Vikash Singh.
--
-- Separately, and not a coordinate problem: Christian Kümmerle is affiliated
-- here with the University of Central Florida. He was already on the
-- needs_review list from the phase D.5 paper repair. Worth confirming the
-- affiliation is right before trusting the pin, wherever it ends up.
-- ===================================================================
