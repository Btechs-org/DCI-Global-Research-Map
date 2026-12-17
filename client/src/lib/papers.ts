/**
 * Notable papers, stored as {title, url} so a title can be the link. Older rows
 * held bare strings, sometimes a title and sometimes a URL; everything that
 * reads papers goes through `normalizePapers`, so those rows still render.
 */

export interface Paper {
  title: string;
  url: string | null;
}

function titleFromUrl(url: string): string {
  try {
    const u = new URL(url);
    const seg = u.pathname.split('/').filter(s => s && !/^\d+$/.test(s)).pop();
    if (!seg) return u.hostname.replace(/^www\./, '');
    const cleaned = seg.replace(/\.(pdf|html?|php|aspx?)$/i, '').replace(/[-_+]+/g, ' ').trim();
    if (!cleaned) return u.hostname.replace(/^www\./, '');
    return cleaned.replace(/\b\w/g, c => c.toUpperCase());
  } catch {
    return url;
  }
}

const isHttp = (v: unknown): v is string =>
  typeof v === 'string' && /^https?:\/\//i.test(v.trim());

export function normalizePapers(raw: unknown): Paper[] {
  if (!Array.isArray(raw)) return [];
  const out: Paper[] = [];
  for (const item of raw) {
    if (item && typeof item === 'object') {
      const title = String((item as any).title ?? '').trim();
      const url = (item as any).url;
      if (title) out.push({ title, url: isHttp(url) ? url.trim() : null });
      continue;
    }
    if (typeof item !== 'string') continue;
    const s = item.trim();
    if (!s) continue;
    // A bare URL becomes its own link, with a title derived from the path.
    out.push(isHttp(s) ? { title: titleFromUrl(s), url: s } : { title: s, url: null });
  }
  return out;
}

/** Shape sent back to the database. Blank rows are dropped, not stored. */
export function serializePapers(papers: Paper[]): { title: string; url: string | null }[] {
  return papers
    .map(p => ({ title: p.title.trim(), url: p.url?.trim() ? p.url.trim() : null }))
    .filter(p => p.title.length > 0);
}
