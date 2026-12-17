/** Which country a point is in, and what the map holds there. */

/** Country index at a point, or -1 over open water. */
export type CountryLookup = (lat: number, lng: number) => number;

/** Even-odd test of a point against one flat [lat, lng, …] ring. */
export function inside(run: Float32Array, lat: number, lng: number): boolean {
  let hit = false;
  for (let i = 0, j = run.length - 2; i < run.length; j = i, i += 2) {
    const yi = run[i], xi = run[i + 1], yj = run[j], xj = run[j + 1];
    if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/**
 * Built from the outlines the maps draw. Where outlines nest the smallest
 * wins, so Lesotho answers as Lesotho inside South Africa's outline.
 */
export function makeCountryLookup(
  borders: Float32Array[],
  borderCountry: ArrayLike<number>,
): CountryLookup {
  const boxes = borders.map(run => {
    let minLat = 90, minLng = 180, maxLat = -90, maxLng = -180;
    for (let i = 0; i < run.length; i += 2) {
      if (run[i] < minLat) minLat = run[i];
      if (run[i] > maxLat) maxLat = run[i];
      if (run[i + 1] < minLng) minLng = run[i + 1];
      if (run[i + 1] > maxLng) maxLng = run[i + 1];
    }
    return [minLat, minLng, maxLat, maxLng];
  });
  const areas = borders.map(run => {
    let sum = 0;
    for (let i = 0; i < run.length - 2; i += 2) sum += run[i + 1] * run[i + 2] - run[i + 3] * run[i];
    return Math.abs(sum / 2);
  });

  return (lat, lng) => {
    // The flat map wraps: a pointer can report 190 for -170.
    lng = ((((lng + 180) % 360) + 360) % 360) - 180;
    let best = -1;
    for (let k = 0; k < borders.length; k++) {
      const b = boxes[k];
      if (lat < b[0] || lat > b[2] || lng < b[1] || lng > b[3]) continue;
      if ((best < 0 || areas[k] < areas[best]) && inside(borders[k], lat, lng)) best = k;
    }
    return best < 0 ? -1 : borderCountry[best];
  };
}

// The database stores a country as free text; these spellings mean a
// country the basemap names differently.
const SAME_COUNTRY: Record<string, string> = {
  "usa": "united states",
  "united states of america": "united states",
  "uk": "united kingdom",
  "czech republic": "czechia",
  "türkiye": "turkey",
  "russian federation": "russia",
  "republic of korea": "south korea",
  "uae": "united arab emirates",
  "the netherlands": "netherlands",
};

export function countryKey(name: string): string {
  const k = name.trim().toLowerCase();
  return SAME_COUNTRY[k] ?? k;
}

export interface CountryCount {
  organizations: number;
  researchers: number;
}

/** Counts per country, keyed by countryKey. */
export function countByCountry(
  organizations: readonly { country?: string | null }[],
  researchers: readonly { country?: string | null }[] = [],
): Map<string, CountryCount> {
  const counts = new Map<string, CountryCount>();
  const at = (country: string) => {
    const key = countryKey(country);
    let c = counts.get(key);
    if (!c) counts.set(key, (c = { organizations: 0, researchers: 0 }));
    return c;
  };
  for (const o of organizations) if (o?.country) at(o.country).organizations++;
  for (const r of researchers) if (r?.country) at(r.country).researchers++;
  return counts;
}

/** "6 organizations · 9 researchers", leaving out a zero. */
export function describeCount(count: CountryCount | undefined): string {
  if (!count) return "";
  const part = (n: number, one: string) => (n === 0 ? null : `${n} ${n === 1 ? one : `${one}s`}`);
  return [part(count.organizations, "organization"), part(count.researchers, "researcher")]
    .filter(Boolean)
    .join(" · ");
}
