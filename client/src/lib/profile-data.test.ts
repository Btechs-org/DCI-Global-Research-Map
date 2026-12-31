/** npm run test:profile. The profile pages' affiliations, classification and papers, worked out from the published files. */
import {
  affiliationsOf, commentsOf, entityPublicationRows, entityWorks, interestCountsOf, peopleAt, researcherWorks, responsesOf, taxonomyOf,
  type AffiliationRow, type InterestRow, type PublishedComment, type PublishedResponse, type PublishedWork, type WorkAuthorRow,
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

const response = (id: string, work_id: string): PublishedResponse =>
  ({ id, work_id, response_title: `Reply ${id}`, response_url: null, response_venue: null, response_kind: "reply", published_on: null, status: "verified", on_map_work_id: null, created_at: "2026-12-01T00:00:00Z" });
// Newest first, as the file is published.
const responses = [response("p2", "w1"), response("p1", "w1"), response("p3", "w4")];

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

check("a researcher's papers by author position, then title, unknown position last", researcherWorks("r1", works, authors, responses).map((w) => w.title), ["Gamma", "Beta", "Alpha"]);
check("papers in the same position stay in title order", researcherWorks("r1", works, authors.map((a) => ({ ...a, author_order: 1 })), responses).map((w) => w.title), ["Alpha", "Beta", "Gamma"]);
check("a paper row has the fields the page shows", researcherWorks("r3", works, authors, responses), [{ work_id: "w4", title: "Unrelated", url: null, review_status: "unknown", rebuttal_count: 1, abstract: null, venue: null, published_on: null }]);
check("each paper counts its own verified responses", researcherWorks("r1", works, authors, responses).map((w) => [w.title, w.rebuttal_count]), [["Gamma", 0], ["Beta", 2], ["Alpha", 0]]);

const atMit = entityWorks("mit", works, authors, affiliations, contributors, responses);
check("an institution's papers appear once each, in id order", atMit.map((w) => w.work_id), ["w1", "w2", "w3"]);
check("each is credited to its earliest-listed author there", atMit.map((w) => w.author_slug), ["adam", "zoe", "zoe"]);
check("two of its people in the same position: the name decides", entityWorks("mit", works, [...authors, { work_id: "w2", researcher_id: "r2", author_order: 1 }], affiliations, contributors, responses).map((w) => w.author_slug), ["adam", "adam", "zoe"]);
check("only that institution's people count", entityWorks("eth", works, authors, affiliations, contributors, responses).map((w) => [w.work_id, w.author_name]), [["w1", "Zoe"], ["w2", "Zoe"], ["w3", "Zoe"]]);
check("an institution with nobody has no works", entityWorks("nowhere-else", works, authors, affiliations, contributors, responses), []);

const interest: InterestRow[] = [
  { subject_type: "entity", subject_id: "mit", interest_count: 4 },
  { subject_type: "researcher", subject_id: "mit", interest_count: 9 },
  { subject_type: "work", subject_id: "w1", interest_count: 2 },
];
check("interest counts for the ones asked about, of that kind only", interestCountsOf("entity", ["mit", "eth"], interest), { mit: 4 });
check("nobody interested gives no entry, so the page shows zero", interestCountsOf("work", ["w2"], interest), {});

const comment = (id: string, subject_type: any, subject_id: string): PublishedComment =>
  ({ id, subject_type, subject_id, body: `Comment ${id}`, relationship: "none", relationship_detail: null, created_at: "2026-12-01T00:00:00Z", author_name: "Member", author_is_pseudonymous: false });
const comments = [comment("c3", "entity", "mit"), comment("c2", "researcher", "mit"), comment("c1", "entity", "mit")];
check("the comments on one profile, in the file's order", commentsOf("entity", "mit", comments).map((c) => c.id), ["c3", "c1"]);
check("a comment row is what the page expects, and never the visitor's own", commentsOf("researcher", "mit", comments), [{ id: "c2", body: "Comment c2", relationship: "none", relationship_detail: null, created_at: "2026-12-01T00:00:00Z", author_name: "Member", author_is_pseudonymous: false, is_mine: false }]);
check("the responses to one paper, in the file's order", responsesOf("w1", responses).map((r) => r.id), ["p2", "p1"]);
check("a response row is what the page expects", responsesOf("w4", responses), [{ id: "p3", response_title: "Reply p3", response_url: null, response_venue: null, response_kind: "reply", published_on: null, status: "verified", on_map_work_id: null, is_mine: false }]);
check("a paper with no responses has none", responsesOf("w2", responses), []);

console.log(`\n${pass} passed, ${failures.length} failed`);
for (const f of failures) console.log(`\nFAIL  ${f}`);
if (failures.length) process.exit(1);
