/** npm run test:directory-filter. The directory's filters in the browser, which must match the database's. */
import { filterContributors } from "./directory-filter";
import type { Contributor } from "./taxonomy";

let pass = 0;
const failures: string[] = [];
const check = (what: string, got: unknown, want: unknown) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++;
  else failures.push(`${what}\n      want ${w}  got ${g}`);
};

const row = (name: string, extra: Partial<Contributor> = {}) => ({
  id: name, kind: "organization", slug: name, name, description: null, contributor_type_id: null, place_id: null,
  category_ids: [], activity_ids: [], topic_slugs: [], topic_labels: [], ...extra,
}) as Contributor;

// In name order, as the published list is.
const rows = [
  row("Aalborg University", { contributor_type_id: "university", place_id: "dk", category_ids: ["cs"], topic_slugs: ["bitcoin"], topic_labels: ["Bitcoin"], activity_ids: ["research"] }),
  row("Bitcoin Lab", { place_id: "us", category_ids: ["cs", "crypto"], topic_slugs: ["privacy"], topic_labels: ["Privacy"], description: "Studies the 100% reserve question" }),
  row("Cristina Pérez", { kind: "researcher", place_id: "es", category_ids: ["crypto"], topic_slugs: ["bitcoin", "privacy"], topic_labels: ["Bitcoin", "Privacy"] }),
  row("MIT", { contributor_type_id: "university", place_id: "ma", description: "Home of a bitcoin research group", activity_ids: ["education"] }),
  row("MIT Digital Currency Initiative", { place_id: "ma", category_ids: ["cs"], topic_slugs: ["bitcoin"], topic_labels: ["Bitcoin"] }),
];
const places = { "north-america": ["ma", "us"], europe: ["dk", "es"], denmark: ["dk"] };
const names = (f: Parameters<typeof filterContributors>[2]) => filterContributors(rows, places, f).map((r) => r.name);

check("no filter: everything, in the given order", names({}), rows.map((r) => r.name));
check("kind", names({ kind: "researcher" }), ["Cristina Pérez"]);
check("type", names({ type: "university" }), ["Aalborg University", "MIT"]);
check("one category", names({ categories: ["crypto"] }), ["Bitcoin Lab", "Cristina Pérez"]);
check("two categories: an entry with either one", names({ categories: ["cs", "crypto"] }), ["Aalborg University", "Bitcoin Lab", "Cristina Pérez", "MIT Digital Currency Initiative"]);
check("two filters: an entry must pass both", names({ categories: ["crypto"], topics: ["bitcoin"] }), ["Cristina Pérez"]);
check("activity", names({ activities: ["education"] }), ["MIT"]);
check("an empty list of topics is no filter", names({ topics: [] }).length, 5);
check("a place covers what is beneath it", names({ place: "north-america" }), ["Bitcoin Lab", "MIT", "MIT Digital Currency Initiative"]);
check("a narrower place", names({ place: "denmark" }), ["Aalborg University"]);
check("a place nobody listed matches nothing", names({ place: "atlantis" }), []);

check("search matches names", names({ search: "aalborg" }), ["Aalborg University"]);
check("search ignores case and outer spaces", names({ search: "  AALBORG " }), ["Aalborg University"]);
check("search matches descriptions and topic labels too", names({ search: "bitcoin" }), ["Aalborg University", "Bitcoin Lab", "Cristina Pérez", "MIT", "MIT Digital Currency Initiative"]);
check("an entry whose whole name is the search comes first", names({ search: "mit" }), ["MIT", "MIT Digital Currency Initiative"]);
check("accents are not ignored, as in the database", [names({ search: "pérez" }), names({ search: "perez" })], [["Cristina Pérez"], []]);
check("% in a search is a wildcard, as in the database", names({ search: "aal%univ" }), ["Aalborg University"]);
check("_ in a search stands for one character", names({ search: "m_t" }), ["MIT", "MIT Digital Currency Initiative"]);
check("a backslash makes the next character literal", names({ search: "100\\%" }), ["Bitcoin Lab"]);
check("characters special elsewhere are plain text here", [names({ search: ".*" }), names({ search: "(" })], [[], []]);
check("a blank search is no filter", names({ search: "   " }).length, 5);

console.log(`\n${pass} passed, ${failures.length} failed`);
for (const f of failures) console.log(`\nFAIL  ${f}`);
if (failures.length) process.exit(1);
