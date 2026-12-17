/**
 * Tags each basemap dot and outline with its country, so the maps can light
 * one up on hover. Adds countries, borderCountry and dotCountry to
 * basemap.json and moves nothing. Names come from Natural Earth 1:110m.
 *
 *   npm pack world-atlas@2.0.2 && tar xzf world-atlas-2.0.2.tgz
 *   npx tsx script/tag-basemap-countries.ts package/countries-110m.json
 */
import fs from "node:fs";
import path from "node:path";
import { decodePairs, NO_COUNTRY } from "../client/src/components/globe/basemapData";
import { inside, makeCountryLookup } from "../client/src/components/globe/countries";

const BASEMAP = path.resolve(import.meta.dirname, "../client/public/data/basemap.json");

/** Natural Earth abbreviates; the label shows the whole name. */
const DISPLAY_NAME: Record<string, string> = {
  "Bosnia and Herz.": "Bosnia and Herzegovina",
  "Central African Rep.": "Central African Republic",
  "Congo": "Republic of the Congo",
  "Dem. Rep. Congo": "Democratic Republic of the Congo",
  "Dominican Rep.": "Dominican Republic",
  "Eq. Guinea": "Equatorial Guinea",
  "Falkland Is.": "Falkland Islands",
  "Fr. S. Antarctic Lands": "French Southern and Antarctic Lands",
  "Macedonia": "North Macedonia",
  "N. Cyprus": "Northern Cyprus",
  "S. Sudan": "South Sudan",
  "Solomon Is.": "Solomon Islands",
  "United States of America": "United States",
  "W. Sahara": "Western Sahara",
  "eSwatini": "Eswatini",
};

interface Topology {
  transform: { scale: [number, number]; translate: [number, number] };
  arcs: [number, number][][];
  objects: { countries: { geometries: {
    type: "Polygon" | "MultiPolygon";
    arcs: number[][] | number[][][];
    properties: { name: string };
  }[] } };
}

/** Natural Earth as flat [lat, lng, …] rings: country, polygons, [outer, ...holes]. */
function readNaturalEarth(file: string): { name: string; polygons: Float32Array[][] }[] {
  const topo = JSON.parse(fs.readFileSync(file, "utf8")) as Topology;
  const [sx, sy] = topo.transform.scale;
  const [tx, ty] = topo.transform.translate;
  const arcs = topo.arcs.map(arc => {
    let x = 0, y = 0;
    return arc.map(([dx, dy]) => { x += dx; y += dy; return [x * sx + tx, y * sy + ty]; });
  });
  const ring = (ids: number[]): Float32Array => {
    const pts: number[][] = [];
    for (const id of ids) {
      const arc = id < 0 ? arcs[~id].slice().reverse() : arcs[id];
      for (let k = pts.length ? 1 : 0; k < arc.length; k++) pts.push(arc[k]);
    }
    // Rings that cross the antimeridian jump from +180 to -180; unwrap them.
    const out = new Float32Array(pts.length * 2);
    let shift = 0;
    for (let i = 0; i < pts.length; i++) {
      if (i > 0) {
        const jump = pts[i][0] - pts[i - 1][0];
        if (jump > 180) shift -= 360;
        else if (jump < -180) shift += 360;
      }
      out[i * 2] = pts[i][1];
      out[i * 2 + 1] = pts[i][0] + shift;
    }
    return out;
  };
  return topo.objects.countries.geometries.map(g => ({
    name: g.properties.name,
    polygons: (g.type === "Polygon" ? [g.arcs as number[][]] : (g.arcs as number[][][]))
      .map(polygon => polygon.map(ring)),
  }));
}

function distanceToRun(run: Float32Array, lat: number, lng: number): number {
  let best = Infinity;
  for (let i = 0; i < run.length - 2; i += 2) {
    const ay = run[i], ax = run[i + 1], by = run[i + 2], bx = run[i + 3];
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((lng - ax) * dx + (lat - ay) * dy) / len2));
    best = Math.min(best, Math.hypot(lng - (ax + t * dx), lat - (ay + t * dy)));
  }
  return best;
}

const source = process.argv[2];
if (!source) {
  console.error("Usage: tsx script/tag-basemap-countries.ts <path to countries-110m.json>");
  process.exit(1);
}

const file = JSON.parse(fs.readFileSync(BASEMAP, "utf8"));
const dots = decodePairs(file.dots);
const borders: Float32Array[] = file.borders.map(decodePairs);
const earth = readNaturalEarth(source);

const insideWrapped = (ring: Float32Array, lat: number, lng: number) =>
  inside(ring, lat, lng) || inside(ring, lat, lng + 360) || inside(ring, lat, lng - 360);

const earthCountryAt = (lat: number, lng: number): number => {
  for (let c = 0; c < earth.length; c++) {
    for (const [outer, ...holes] of earth[c].polygons) {
      // Lesotho is a hole in South Africa.
      if (insideWrapped(outer, lat, lng) && !holes.some(h => insideWrapped(h, lat, lng))) return c;
    }
  }
  return -1;
};

// An outline takes the country most of the points just inside its edge fall in.
const earthOfRun = borders.map((run, k) => {
  const votes = new Map<number, number>();
  for (let i = 0; i < run.length - 2; i += 2) {
    const y1 = run[i], x1 = run[i + 1], y2 = run[i + 2], x2 = run[i + 3];
    const len = Math.hypot(x2 - x1, y2 - y1) || 1;
    for (const side of [1, -1]) {
      const lng = (x1 + x2) / 2 + (side * -(y2 - y1) / len) * 0.08;
      const lat = (y1 + y2) / 2 + (side * (x2 - x1) / len) * 0.08;
      if (!inside(run, lat, lng)) continue;
      const c = earthCountryAt(lat, lng);
      if (c >= 0) votes.set(c, (votes.get(c) ?? 0) + 1);
      break;
    }
  }
  const ranked = Array.from(votes).sort((a, b) => b[1] - a[1]);
  if (!ranked.length) throw new Error(`Outline ${k} matches no Natural Earth country`);
  return ranked[0][0];
});

const used = Array.from(new Set(earthOfRun)).sort((a, b) => a - b);
if (used.length >= NO_COUNTRY) throw new Error("More countries than one byte per dot can index");
const compact = new Map(used.map((c, i) => [c, i]));
const countries = used.map(c => DISPLAY_NAME[earth[c].name] ?? earth[c].name);
const borderCountry = earthOfRun.map(c => compact.get(c)!);

// A dot belongs to the smallest outline that contains it.
const lookup = makeCountryLookup(borders, borderCountry);
const dotCountry = new Uint8Array(dots.length / 2).fill(NO_COUNTRY);
let nearest = 0, orphan = 0;
for (let i = 0; i < dotCountry.length; i++) {
  const lat = dots[i * 2], lng = dots[i * 2 + 1];
  let c = lookup(lat, lng);
  if (c < 0) {
    // A coastal dot the simplified outline cuts off goes to the nearest one.
    let bestRun = -1, bestD = 1.0;
    for (let k = 0; k < borders.length; k++) {
      const d = distanceToRun(borders[k], lat, lng);
      if (d < bestD) { bestD = d; bestRun = k; }
    }
    if (bestRun >= 0) { c = borderCountry[bestRun]; nearest++; } else orphan++;
  }
  if (c >= 0) dotCountry[i] = c;
}

file.countries = countries;
file.borderCountry = borderCountry;
file.dotCountry = Buffer.from(dotCountry).toString("base64");
fs.writeFileSync(BASEMAP, JSON.stringify(file));

console.log(`${countries.length} countries, ${borders.length} outlines, ${dotCountry.length} dots`);
console.log(`${nearest} coastal dots given to their nearest outline, ${orphan} left without a country`);
