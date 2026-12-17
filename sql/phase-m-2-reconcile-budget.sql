-- Phase M.2 — put today's API spend back in the ledger.
--
-- research_staging.api_budget is the only mechanism enforcing the project's
-- zero-cost requirement: OpenAlexClient.get() refuses to spend past
-- daily_limit_usd * safety_margin, and it reads that figure from this
-- table at start-up.
--
-- Today it reads 0 requests and $0.00000, and that is wrong. Three runs
-- were made — the institution geocoder twice and the evidence fetcher
-- twice, one of each being a dry run that still issued real requests — for
-- roughly 42 requests and $0.042 by the client's own per-request estimate.
-- None of it was recorded, because every script wrote the ledger once at
-- the very end and every run crashed just before that write on a column
-- that does not exist.
--
-- So the guard was not merely inaccurate, it was absent: tomorrow's run
-- would have started from zero no matter how much today had spent. The
-- scripts now write after every batch, and on dry runs too.
--
-- The figure below is reconstructed from the scripts' own console output,
-- not measured, and is deliberately rounded up. Under-reporting spend in a
-- ledger whose purpose is to stop spending is the error worth avoiding.
UPDATE research_staging.api_budget
   SET requests_made = GREATEST(requests_made, 42),
       cost_usd      = GREATEST(cost_usd, 0.042)
 WHERE provider = 'openalex'
   AND budget_date = CURRENT_DATE;

SELECT budget_date, requests_made, cost_usd,
       round(daily_limit_usd * safety_margin, 4) AS ceiling_usd,
       round(daily_limit_usd * safety_margin - cost_usd, 4) AS remaining_usd
  FROM research_staging.api_budget
 WHERE provider = 'openalex' AND budget_date = CURRENT_DATE;
