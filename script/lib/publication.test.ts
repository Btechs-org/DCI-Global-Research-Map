/** npm run test:publication. The checks a snapshot of the public map must pass before it is published. */
import { countsOf, filesOf, forPublication, isPrivilegedKey, onlyShownSubjects, placeIdsBySlug, privateFields, problemsIn, type Snapshot } from "./publication";

let pass = 0;
const failures: string[] = [];
const check = (what: string, got: unknown, want: unknown) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++;
  else failures.push(`${what}\n      want ${w}  got ${g}`);
};

const good = (): Snapshot => ({
  contributors: [
    { id: "1", kind: "organization", slug: "mit", name: "MIT", category_ids: ["cryptography"], topic_slugs: ["bitcoin", "privacy"], activity_ids: ["research"], contributor_type_id: "university", place_id: "boston" },
    { id: "2", kind: "researcher", slug: "a-person", name: "A Person", category_ids: ["cryptography", "payments"], topic_slugs: ["bitcoin"], activity_ids: [], contributor_type_id: null, place_id: "kenya" },
    { id: "1", kind: "researcher", slug: "same-number", name: "Same Number", category_ids: null, topic_slugs: null, activity_ids: null, place_id: "usa" },
  ],
  places: { "north-america": ["boston", "north-america", "usa"], kenya: ["kenya"] },
  entities: [{ id: "1", slug: "mit", name: "MIT", latitude: 42.36, longitude: -71.09 }],
  researchers: [{ id: "2", slug: "a-person", name: "A Person", entity_id: "1" }, { id: "1", slug: "same-number", name: "Same Number", entity_id: null }],
  affiliations: [{ id: "a1", researcher_id: "2", entity_id: "1", role: "Professor", started_on: null, ended_on: null, is_primary: true }],
  works: [{ id: "w1", title: "A paper", url: null, review_status: "unknown", abstract: null, venue: null, published_on: "2020-01-01" }],
  work_authors: [{ work_id: "w1", researcher_id: "2", author_order: 1 }],
  vocabulary: {
    contributorTypes: [{ id: "university", label: "University", description: null }],
    categories: [{ id: "cryptography", label: "Cryptography", description: "Codes" }],
    activities: [{ id: "research", label: "Research", description: null, color: "#fff" }],
  },
  activity: [{ kind: "comment", ref_id: "c1", actor_name: "Member", title: null, subtype: "researcher", occurred_at: "2026-12-01T00:00:00Z", target_id: "2" }],
  interest: [{ subject_type: "entity", subject_id: "1", interest_count: 3 }, { subject_type: "work", subject_id: "w1", interest_count: 1 }],
  comments: [{ id: "c1", subject_type: "researcher", subject_id: "2", body: "Useful", relationship: "none", relationship_detail: null, created_at: "2026-12-01T00:00:00Z", author_name: "Member", author_is_pseudonymous: false }],
  responses: [{ id: "r1", work_id: "w1", response_title: "A reply", response_url: "https://a.example/r", response_venue: null, response_kind: "reply", published_on: null, status: "verified", on_map_work_id: null, created_at: "2026-12-02T00:00:00Z" }],
  facets: {
    places: [{ slug: "north-america", label: "North America", count: 2 }, { slug: "kenya", label: "Kenya", count: 1 }],
    types: [{ slug: "university", label: "University", count: 1 }],
    categories: [{ slug: "cryptography", label: "Cryptography", count: 2 }, { slug: "payments", label: "Payments", count: 1 }],
    topics: [{ slug: "bitcoin", label: "Bitcoin", count: 2 }, { slug: "privacy", label: "Privacy", count: 1 }],
    activities: [{ slug: "research", label: "Research", count: 1 }],
  },
});
const problems = (change: (s: Snapshot) => void) => { const s = good(); change(s); return problemsIn(s); };

check("a consistent snapshot has no problems", problemsIn(good()), []);
check("an institution and a researcher may share a number", problemsIn(good()).length, 0);
check("an empty list is refused", problems((s) => { s.contributors = []; }), ["the list of contributors is empty"]);
check("a filter count that disagrees with the list is refused", problems((s) => { s.facets.topics[0].count = 3; }), ['topics "Bitcoin": the filter says 3, the list has 2']);
check("a category count that disagrees is refused", problems((s) => { s.facets.categories[1].count = 0; }).length, 1);
check("the same entry twice is refused", problems((s) => { s.contributors.push({ ...s.contributors[0] }); }).some((p) => p.includes("listed twice")), true);
check("an entry without a name is refused", problems((s) => { s.contributors[0].name = ""; }).some((p) => p.includes("missing")), true);
check("an unknown kind is refused", problems((s) => { (s.contributors[0] as any).kind = "company"; }).some((p) => p.includes("unknown kind")), true);
check("a missing filter group is refused", problems((s) => { delete (s.facets as any).activities; }), ["the activities filter is missing"]);
check("a type count that disagrees is refused", problems((s) => { s.facets.types[0].count = 2; }), ['types "University": the filter says 2, the list has 1']);
check("a place count that disagrees is refused", problems((s) => { s.places["north-america"] = ["usa"]; }), ['places "North America": the filter says 2, the list has 1']);
check("a place with no list of what it covers is refused", problems((s) => { delete s.places.kenya; }), ['places "Kenya": no list of the places it covers']);

const tree = [
  { id: "na", parent_id: null, kind: "continent", slug: "north-america" },
  { id: "us", parent_id: "na", kind: "country", slug: "united-states" },
  { id: "ma", parent_id: "us", kind: "country", slug: "massachusetts" },
  { id: "ke", parent_id: null, kind: "country", slug: "kenya" },
  { id: "g7", parent_id: null, kind: "region", slug: "g7" },
];
const covered = placeIdsBySlug(tree, [{ region_id: "g7", place_id: "us" }], ["north-america", "united-states", "kenya", "g7", "nowhere"]);
check("a continent covers itself and everything beneath it", covered["north-america"], ["ma", "na", "us"]);
check("a country covers itself and its own parts", covered["united-states"], ["ma", "us"]);
check("a place with nothing beneath it covers itself", covered.kenya, ["ke"]);
check("a region covers its listed members only, not itself or their parts", covered.g7, ["us"]);
check("an unknown place covers nothing", covered.nowhere, []);
check("an email field is refused", problems((s) => { s.contributors[1].email = "x@y.example"; }), ["private field in the output: contributors[1].email"]);
check("a private field nested deeper is found", privateFields({ a: [{ b: { submitter_email: "x" } }] }), ["a[0].b.submitter_email"]);
check("ordinary fields are not flagged", privateFields({ name: "x", description: "contact us", topic_slugs: ["privacy"] }), []);

check("the admin-only review flag is left out", forPublication([{ id: "1", kind: "organization", slug: "a", name: "A", needs_review: true, city: "Boston" }]), [{ id: "1", kind: "organization", slug: "a", name: "A", city: "Boston" }]);

check("an institution in the directory but not on the map is refused", problems((s) => { s.entities = [{ id: "9", slug: "other", name: "Other" }]; }), ["institutions: the directory lists 1, the map has 1, and 1 of the directory's are not on the map"]);
check("an extra researcher on the map is refused", problems((s) => { s.researchers.push({ id: "7", slug: "extra", name: "Extra" }); }).length, 1);
check("an empty map list is refused", problems((s) => { s.entities = []; }), ["the list of institutions for the map is empty"]);
check("a column the pages do not use is refused", problems((s) => { s.researchers[0].needs_review = true; }), ["researchers for the map: unexpected field needs_review"]);
check("a map entry without a slug is refused", problems((s) => { s.entities[0].slug = ""; }), ["institutions for the map: an entry is missing its id, slug or name"]);

check("a category on an entry that the filter does not list is refused", problems((s) => { s.contributors[2].category_ids = ["retired"]; }), ["categories: 1 entry carries one the filter does not list"]);
check("an empty list of papers is refused", problems((s) => { s.works = []; }).includes("the list of papers is empty"), true);
check("an empty list of affiliations is refused", problems((s) => { s.affiliations = []; }), ["the list of affiliations is empty"]);
check("an affiliation with an institution the directory lacks is refused", problems((s) => { s.affiliations[0].entity_id = "9"; }), ["affiliations: 1 point at a researcher or institution the directory does not list"]);
check("an affiliation pointing at an institution's number used as a researcher is refused", problems((s) => { s.affiliations[0].researcher_id = "3"; }).length, 1);
check("a paper column the pages do not use is refused", problems((s) => { s.works[0].visibility = "public"; }), ["papers: unexpected field visibility"]);
check("the same paper twice is refused", problems((s) => { s.works.push({ ...s.works[0] }); }), ["papers: one is listed twice"]);
check("a paper without a title is refused", problems((s) => { s.works[0].title = ""; }), ["papers: one is missing its id or title"]);
check("an author of a paper that is not published is refused", problems((s) => { s.work_authors.push({ work_id: "held-back", researcher_id: "2", author_order: 1 }); }), ["authors of papers: 1 point at a paper or researcher that is not published"]);
check("an author who is not in the directory is refused", problems((s) => { s.work_authors[0].researcher_id = "9"; }).length, 1);

check("no interest, comments or responses at all is fine", problems((s) => { s.interest = []; s.comments = []; s.responses = []; }), []);
check("a comment column the pages do not use is refused", problems((s) => { s.comments[0].author_id = "u1"; }), ["comments: unexpected field author_id"]);
check("a response that is not verified is refused", problems((s) => { s.responses[0].status = "pending"; }), ["responses to papers: 1 not verified"]);
check("a comment on something the pages do not show is refused", problems((s) => { s.comments[0].subject_id = "9"; }), ["comments: 1 about something the pages do not show"]);
check("an institution's number is not taken for a researcher's", problems((s) => { s.interest[0].subject_type = "researcher"; s.interest[0].subject_id = "3"; }).length, 1);
check("a missing list of comments is refused", problems((s) => { delete (s as any).comments; }), ["the list of comments is missing"]);
const trimmed = onlyShownSubjects({ ...good(), interest: [...good().interest, { subject_type: "work", subject_id: "held-back", interest_count: 2 }], comments: [...good().comments, { ...good().comments[0], id: "c2", subject_type: "work", subject_id: "held-back" }], responses: [...good().responses, { ...good().responses[0], id: "r2", work_id: "held-back" }] });
check("what is attached to a held-back paper is left out before the checks", [trimmed.interest.length, trimmed.comments.length, trimmed.responses.length, problemsIn(trimmed)], [2, 1, 1, []]);

check("an empty list on the submit form is refused", problems((s) => { s.vocabulary.categories = []; }), ["the submit form's list of categories is empty"]);
check("a vocabulary entry without a label is refused", problems((s) => { s.vocabulary.activities[0].label = ""; }), ["the submit form's activities: an entry is missing its id or label"]);
check("no recent contributions is fine", problems((s) => { s.activity = []; }), []);
check("a member's id in the recent contributions is refused", problems((s) => { s.activity[0].actor_id = "u1"; }), ["recent contributions: unexpected field actor_id"]);

check("counts by kind", countsOf(good().contributors), { organizations: 1, researchers: 2, total: 3 });
const files = filesOf(good(), "2026-12-31T00:00:00.000Z");
const manifest = JSON.parse(files["manifest.json"]);
check("fourteen files", Object.keys(files).sort(), ["activity.json", "affiliations.json", "comments.json", "contributors.json", "entities.json", "facets.json", "interest.json", "manifest.json", "places.json", "researchers.json", "responses.json", "vocabulary.json", "work_authors.json", "works.json"]);
check("the manifest lists the other two with their size", [manifest.files["contributors.json"].bytes, manifest.files["facets.json"].bytes], [Buffer.byteLength(files["contributors.json"]), Buffer.byteLength(files["facets.json"])]);
check("the manifest carries the counts and the time", [manifest.counts.total, manifest.generated_at, manifest.format], [3, "2026-12-31T00:00:00.000Z", 1]);
check("the same snapshot gives the same checksum", filesOf(good(), "x")["manifest.json"], filesOf(good(), "x")["manifest.json"]);

const jwt = (role: string) => `h.${Buffer.from(JSON.stringify({ role })).toString("base64url")}.s`;
check("the visitor key is accepted", isPrivilegedKey(jwt("anon")), false);
check("a service-role key is refused", isPrivilegedKey(jwt("service_role")), true);
check("a new-style secret key is refused", isPrivilegedKey("sb_secret_abc"), true);
check("a new-style public key is accepted", isPrivilegedKey("sb_publishable_abc"), false);

console.log(`\n${pass} passed, ${failures.length} failed`);
for (const f of failures) console.log(`\nFAIL  ${f}`);
if (failures.length) process.exit(1);
