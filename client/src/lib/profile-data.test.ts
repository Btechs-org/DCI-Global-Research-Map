/** npm run test:profile. The profile pages' affiliations, classification and papers, worked out from the published files. */
import {
  affiliationsOf, entityPublicationRows, entityWorks, peopleAt, researcherWorks, taxonomyOf,
  type AffiliationRow, type PublishedWork, type WorkAuthorRow,
} from "./profile-data";
import type { Contributor } from "./taxonomy";

let pass = 0;
const failures: string[] = [];
const check = (what: string, got: unknown, want: unknown) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++;
  else failures.push(`${what}\n      want ${w}  got ${g}`);
};

const entry = (c: Partial<Contributor>) => c as Contributor;
const contributors = [
  entry({ id: "mit", kind: "organization", slug: "mit", name: "MIT", city: "Cambridge", country: "US", description: "A university", category_ids: ["cryptography", "gone"], topic_slugs: ["bitcoin"], topic_labels: ["Bitcoin"], activity_ids: ["research"], primary_activity: "research" }),
  entry({ id: "eth", kind: "organization", slug: "eth", name: "ETH", city: "Zurich", country: "CH", description: null }),
  entry({ id: "r1", kind: "researcher", slug: "zoe", name: "Zoe", role: "Professor", research_focus: "Mining", notable_papers: [{ title: "Zebra proofs", url: "https://a.example/z" }, { title: "apple proofs" } as any] }),
  entry({ id: "r2", kind: "researcher", slug: "adam", name: "Adam", role: null, research_focus: null, notable_papers: [{ title: "Middle" } as any, { url: "https://a.example/untitled" } as any] }),
  entry({ id: "r3", kind: "researcher", slug: "eve", name: "Eve", role: null, research_focus: null, notable_papers: null }),
  // A researcher who shares an id with nothing, and an institution id reused as a researcher id.
  entry({ id: "mit", kind: "researcher", slug: "same-id", name: "Same Id", role: null, research_focus: null, notable_papers: null }),
];
const aff = (id: string, researcher_id: string, entity_id: string, is_primary = true, role: string | null = null): AffiliationRow =>
  ({ id, researcher_id, entity_id, role, started_on: null, ended_on: null, is_primary });
const affiliations = [aff("a1", "r1", "mit", false, "Visiting"), aff("a2", "r1", "eth"), aff("a3", "r2", "mit"), aff("a4", "r3", "nowhere")];

const work = (id: string, title: string): PublishedWork =>
  ({ id, title, url: null, review_status: "unknown", abstract: null, venue: null, published_on: null });
// In title order, as the file is published.
const works = [work("w3", "Alpha"), work("w1", "Beta"), work("w2", "Gamma"), work("w4", "Unrelated")];
const authors: WorkAuthorRow[] = [
  { work_id: "w1", researcher_id: "r1", author_order: 2 },
  { work_id: "w1", researcher_id: "r2", author_order: 1 },
  { work_id: "w2", researcher_id: "r1", author_order: 1 },
  { work_id: "w3", researcher_id: "r1", author_order: null },
  { work_id: "w4", researcher_id: "r3", author_order: 1 },
];

const mine = affiliationsOf("r1", affiliations, contributors);
check("a researcher's primary affiliation comes first", mine.map((a) => a.id), ["a2", "a1"]);
check("each affiliation carries its institution", mine[0].entities, { id: "eth", slug: "eth", name: "ETH", city: "Zurich", country: "CH", description: null });
check("the role and dates come with it", [mine[1].role, mine[1].started_on, mine[1].is_primary], ["Visiting", null, false]);
check("an institution that is not published gives no link", affiliationsOf("r3", affiliations, contributors)[0].entities, null);
check("someone with no affiliation gets none", affiliationsOf("nobody", affiliations, contributors), []);

const people = peopleAt("mit", affiliations, contributors);
check("the people at an institution, primary first", people.map((p) => p.researchers?.name), ["Adam", "Zoe"]);
check("each person carries what the card shows", people[1].researchers, { id: "r1", slug: "zoe", name: "Zoe", role: "Professor", research_focus: "Mining" });
check("an institution id is not mistaken for a researcher id", peopleAt("eth", affiliations, contributors).map((p) => p.researchers?.slug), ["zoe"]);

const facets = {
  categories: [{ slug: "payments", label: "Payments", count: 1 }, { slug: "cryptography", label: "Cryptography", count: 2 }],
  activities: [{ slug: "research", label: "Research", count: 1, color: "#fff" }, { slug: "education", label: "Education", count: 1, color: "#000" }],
};
check("categories get their labels, and one the filters do not list is dropped", taxonomyOf(contributors[0], facets).categories, [{ id: "cryptography", label: "Cryptography" }]);
check("topics pair each slug with its label", taxonomyOf(contributors[0], facets).topics, [{ slug: "bitcoin", label: "Bitcoin" }]);
check("the primary activity is marked", taxonomyOf(contributors[0], facets).activities, [{ id: "research", label: "Research", color: "#fff", isPrimary: true }]);
check("an entry with no classification gets empty lists", taxonomyOf(contributors[1], facets), { categories: [], topics: [], activities: [] });

check("an institution's listed papers, by author then title, ignoring case", entityPublicationRows("mit", affiliations, contributors).map((p) => `${p.author_name}: ${p.title}`), ["Adam: Middle", "Zoe: apple proofs", "Zoe: Zebra proofs"]);
check("a paper without a link has none, and one without a title is left out", entityPublicationRows("mit", affiliations, contributors).map((p) => p.url), [null, null, "https://a.example/z"]);
check("an institution with nobody has no papers", entityPublicationRows("nowhere-else", affiliations, contributors), []);

check("a researcher's papers by author position, then title, unknown position last", researcherWorks("r1", works, authors).map((w) => w.title), ["Gamma", "Beta", "Alpha"]);
check("papers in the same position stay in title order", researcherWorks("r1", works, authors.map((a) => ({ ...a, author_order: 1 }))).map((w) => w.title), ["Alpha", "Beta", "Gamma"]);
check("a paper row has the fields the page shows", researcherWorks("r3", works, authors), [{ work_id: "w4", title: "Unrelated", url: null, review_status: "unknown", abstract: null, venue: null, published_on: null }]);

const atMit = entityWorks("mit", works, authors, affiliations, contributors);
check("an institution's papers appear once each, in id order", atMit.map((w) => w.work_id), ["w1", "w2", "w3"]);
check("each is credited to its earliest-listed author there", atMit.map((w) => w.author_slug), ["adam", "zoe", "zoe"]);
check("two of its people in the same position: the name decides", entityWorks("mit", works, [...authors, { work_id: "w2", researcher_id: "r2", author_order: 1 }], affiliations, contributors).map((w) => w.author_slug), ["adam", "adam", "zoe"]);
check("only that institution's people count", entityWorks("eth", works, authors, affiliations, contributors).map((w) => [w.work_id, w.author_name]), [["w1", "Zoe"], ["w2", "Zoe"], ["w3", "Zoe"]]);
check("an institution with nobody has no works", entityWorks("nowhere-else", works, authors, affiliations, contributors), []);

console.log(`\n${pass} passed, ${failures.length} failed`);
for (const f of failures) console.log(`\nFAIL  ${f}`);
if (failures.length) process.exit(1);
