/**
 * Whether a researcher's retrieved body of work earns a place on the map, and
 * why.
 *
 * Shared by fetch-openalex-works.ts and reclassify-works.ts so both apply the
 * same thresholds.
 *
 * The rule is "a substantive body of work, recently", not share of career: the
 * most prolific people in the field have a small in-scope share and would fail
 * a "mostly in-scope" test.
 */
export const ELIGIBLE_MIN_WORKS = 3;
export const ELIGIBLE_RECENT_YEARS = 8;

export interface Eligibility {
  eligible: boolean;
  reason: string;
}

export function verdict(
  inScope: number,
  latestInScopeYear: number | null,
  now: Date = new Date(),
): Eligibility {
  const recent =
    latestInScopeYear !== null &&
    latestInScopeYear >= now.getFullYear() - ELIGIBLE_RECENT_YEARS;
  const eligible = inScope >= ELIGIBLE_MIN_WORKS && recent;
  const reason =
    inScope === 0 ? "no in-scope works found"
    : inScope < ELIGIBLE_MIN_WORKS ? `${inScope} in-scope work(s), needs ${ELIGIBLE_MIN_WORKS}`
    : !recent ? `${inScope} in-scope works but most recent is ${latestInScopeYear}`
    : `${inScope} in-scope works, most recent ${latestInScopeYear}`;
  return { eligible, reason };
}
