/** npm run test:map. Country lookup and counting against the basemap the site ships. */
import fs from "node:fs";
import path from "node:path";
import { decodeBasemap, NO_COUNTRY } from "./basemapData";
import { toLatLng, toVec } from "./basemap";
import { countByCountry, countryKey, describeCount } from "./countries";
import * as THREE from "three";

const file = JSON.parse(
  fs.readFileSync(path.resolve(import.meta.dirname, "../../../public/data/basemap.json"), "utf8"),
);
const map = decodeBasemap(file);

let pass = 0;
const failures: string[] = [];
const check = (what: string, got: unknown, want: unknown) => {
  if (got === want) pass++;
  else failures.push(`${what}\n      want ${String(want)}  got ${String(got)}`);
};
const nameAt = (lat: number, lng: number) => {
  const c = map.countryAt(lat, lng);
  return c < 0 ? null : map.countries[c];
};

const PLACES: [string, number, number, string | null][] = [
  ["Berlin", 52.5, 13.4, "Germany"],
  ["Kansas", 39.0, -98.0, "United States"],
  ["interior Alaska, a separate outline", 64.0, -150.0, "United States"],
  ["Nairobi", -1.3, 36.8, "Kenya"],
  ["Maseru, inside South Africa's outline", -29.5, 28.2, "Lesotho"],
  ["Johannesburg", -26.2, 28.0, "South Africa"],
  ["Novosibirsk", 55.0, 82.9, "Russia"],
  ["Chukotka, east of the antimeridian", 66.0, -175.0, "Russia"],
  ["Sardinia, an island outline", 40.0, 9.0, "Italy"],
  ["Nagano", 36.2, 138.2, "Japan"],
  ["São Paulo state", -22.0, -49.0, "Brazil"],
  ["mid-Atlantic", 0.0, -30.0, null],
  ["south Pacific", -40.0, -130.0, null],
  ["Berlin on a wrapped copy of the flat map", 52.5, 13.4 + 360, "Germany"],
  ["Kansas on a wrapped copy of the flat map", 39.0, -98.0 - 360, "United States"],
];
for (const [what, lat, lng, want] of PLACES) check(what, nameAt(lat, lng), want);

check("one country index per outline", map.borderCountry.length, map.borders.length);
check("one country index per dot", map.dotCountry.length, map.dots.length / 2);
check(
  "every country has an outline",
  map.countries.every((_, i) => map.borderCountry.includes(i)),
  true,
);
check("no country is listed twice", new Set(map.countries).size, map.countries.length);

let untagged = 0, outOfRange = 0, agree = 0;
for (let i = 0; i < map.dotCountry.length; i++) {
  const c = map.dotCountry[i];
  if (c === NO_COUNTRY) { untagged++; continue; }
  if (c >= map.countries.length) outOfRange++;
  if (map.countryAt(map.dots[i * 2], map.dots[i * 2 + 1]) === c) agree++;
}
check("no dot is left without a country", untagged, 0);
check("no dot points past the end of the list", outOfRange, 0);
// Not all: a coastal dot is given to its nearest outline, and the lookup calls that sea.
check("a dot lights with the outline it sits in (99%+)", agree / map.dotCountry.length > 0.99, true);

const v = new THREE.Vector3();
for (const [lat, lng] of [[52.5, 13.4], [-33.9, 151.2], [0, 0], [64, -150], [-1.3, 179.5], [89, 45]]) {
  const back = toLatLng(toVec(lat, lng, 100, v));
  check(
    `sphere round trip ${lat},${lng}`,
    Math.abs(back.lat - lat) < 1e-4 && Math.abs(back.lng - lng) < 1e-4,
    true,
  );
}

// Every country a record on the map is filed under, December 2026.
const ON_THE_MAP = [
  "Argentina", "Australia", "Austria", "Belgium", "Brazil", "Canada", "China", "Cyprus",
  "Czechia", "Denmark", "Estonia", "Fiji", "France", "Germany", "Greece", "Hungary", "India",
  "Ireland", "Israel", "Italy", "Luxembourg", "Netherlands", "Nigeria", "Pakistan",
  "Philippines", "Poland", "Portugal", "Qatar", "Russia", "Saudi Arabia", "Slovakia",
  "South Africa", "South Korea", "Spain", "Sweden", "Switzerland", "Thailand", "Turkey",
  "Uganda", "United Arab Emirates", "United Kingdom", "United States",
];
const drawn = new Set(map.countries.map(countryKey));
for (const name of ON_THE_MAP) check(`${name} has an outline to hover`, drawn.has(countryKey(name)), true);
// Too small for a 1:110m map: markers, but no outline.
for (const name of ["Hong Kong", "Singapore"]) check(`${name} has no outline`, drawn.has(countryKey(name)), false);

check("USA is the United States", countryKey(" USA "), countryKey("United States"));
check("Czech Republic is Czechia", countryKey("Czech Republic"), countryKey("Czechia"));

const counts = countByCountry(
  [{ country: "Germany" }, { country: "germany " }, { country: "USA" }, { country: null }, {}],
  [{ country: "United States of America" }, { country: "Germany" }],
);
check("organizations are counted per country", counts.get("germany")?.organizations, 2);
check("spellings of one country are counted together", counts.get("united states")?.organizations, 1);
check("researchers are counted beside them", counts.get("united states")?.researchers, 1);
check("an entry with no country is counted nowhere", counts.size, 2);

check("both counts", describeCount({ organizations: 6, researchers: 9 }), "6 organizations · 9 researchers");
check("singular", describeCount({ organizations: 1, researchers: 1 }), "1 organization · 1 researcher");
check("a zero is left out", describeCount({ organizations: 0, researchers: 3 }), "3 researchers");
check("nothing there", describeCount(undefined), "");

console.log(`\n${pass} passed, ${failures.length} failed`);
for (const f of failures) console.log(`\nFAIL  ${f}`);
if (failures.length) process.exit(1);
