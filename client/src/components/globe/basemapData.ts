/**
 * The basemap both maps draw: an equal-area grid of land dots and the
 * country outlines, each tagged with its country. Read from
 * /data/basemap.json, written by script/tag-basemap-countries.ts.
 */
import { makeCountryLookup, type CountryLookup } from "./countries";

export interface BasemapPalette {
  /** Ocean, and the page behind the flat map. */
  water: string;
  dot: string;
  border: string;
  /** Dots and outline of the country under the pointer. */
  dotHot: string;
  borderHot: string;
}

// Contrast order is water < land < borders < markers. Change one, check all.
export const BATHYMETRIC: BasemapPalette = {
  water: "#0a1521",
  dot: "#3a7099",
  border: "#6fb0e0",
  dotHot: "#a9d6f5",
  borderHot: "#eaf6ff",
};

export interface BasemapGeometry {
  /** Flat [lat, lng, lat, lng, …] for every land dot. */
  dots: Float32Array;
  /** One flat [lat, lng, …] run per country outline. */
  borders: Float32Array[];
  /** Display names; a country's position is its index everywhere else. */
  countries: string[];
  /** Country index of each outline. */
  borderCountry: number[];
  /** Country index of each dot, or NO_COUNTRY. */
  dotCountry: Uint8Array;
  /** Country index at a point, or -1 over open water. */
  countryAt: CountryLookup;
}

export const NO_COUNTRY = 255;

interface BasemapFile {
  dots: string;
  borders: string[];
  countries: string[];
  borderCountry: number[];
  dotCountry: string;
}

function decodeBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/** Little-endian int16 lat/lng pairs at 0.01 degree precision, base64. */
export function decodePairs(b64: string): Float32Array {
  const bytes = decodeBytes(b64);
  const dv = new DataView(bytes.buffer);
  const out = new Float32Array(bytes.length / 2);
  for (let j = 0; j < out.length; j++) out[j] = dv.getInt16(j * 2, true) / 100;
  return out;
}

export function decodeBasemap(file: BasemapFile): BasemapGeometry {
  const borders = file.borders.map(decodePairs);
  return {
    dots: decodePairs(file.dots),
    borders,
    countries: file.countries,
    borderCountry: file.borderCountry,
    dotCountry: decodeBytes(file.dotCountry),
    countryAt: makeCountryLookup(borders, file.borderCountry),
  };
}

// One fetch and one decode per page, however many maps ask for it.
let pending: Promise<BasemapGeometry> | null = null;

export function loadBasemapGeometry(): Promise<BasemapGeometry> {
  if (!pending) {
    pending = fetch("/data/basemap.json")
      .then(res => {
        if (!res.ok) throw new Error(`basemap.json: ${res.status}`);
        return res.json() as Promise<BasemapFile>;
      })
      .then(decodeBasemap)
      .catch(err => {
        // Let the next caller retry instead of caching the failure.
        pending = null;
        throw err;
      });
  }
  return pending;
}
