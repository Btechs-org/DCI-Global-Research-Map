/**
 * Fill in a paper's details from its DOI, using OpenAlex.
 *
 * Called from the browser on purpose: OpenAlex meters unauthenticated use per
 * IP address, so a lookup spends the contributor's allowance and not the
 * project's daily budget. No API key is sent.
 *
 * No `mailto` is attached: the only address available belongs to the person
 * filling in the form, and it is not forwarded to a third party.
 *
 * A failure is never fatal: the DOI stays in the field and every other box can
 * be typed by hand.
 */

export interface DoiMetadata {
  title: string | null;
  venue: string | null;
  publishedOn: string | null;   // yyyy-mm-dd, as the date input wants
  url: string | null;
  authorNames: string[];
}

/** Accepts a bare DOI, a doi.org URL, or either with stray whitespace. */
export function normalizeDoi(raw: string): string | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return null;
  const bare = trimmed
    .replace(/^https?:\/\/(dx\.)?doi\.org\//i, '')
    .replace(/^doi:/i, '')
    .trim()
    .toLowerCase();
  // Every DOI starts 10.<registrant>/ — anything else is not one.
  return /^10\.\d{4,9}\/\S+$/.test(bare) ? bare : null;
}

export async function lookupDoi(raw: string, signal?: AbortSignal): Promise<DoiMetadata | null> {
  const doi = normalizeDoi(raw);
  if (!doi) return null;

  const res = await fetch(
    `https://api.openalex.org/works/doi:${encodeURIComponent(doi)}`,
    { signal, headers: { Accept: 'application/json' } },
  );
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`OpenAlex answered ${res.status}`);

  const w = await res.json();

  return {
    title: w.title ?? w.display_name ?? null,
    venue: w.primary_location?.source?.display_name ?? null,
    // publication_date is already yyyy-mm-dd. A bare publication_year is padded
    // to January so the date input holds something valid; the reviewer can
    // correct it.
    publishedOn: w.publication_date
      ?? (w.publication_year ? `${w.publication_year}-01-01` : null),
    url: w.primary_location?.landing_page_url
      ?? w.best_oa_location?.landing_page_url
      ?? (w.doi ?? null),
    authorNames: Array.isArray(w.authorships)
      ? w.authorships
          .map((a: any) => a?.author?.display_name)
          .filter((n: any): n is string => typeof n === 'string' && n.trim() !== '')
      : [],
  };
}
