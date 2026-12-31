/** npm run test:publication. The checks a snapshot of the public map must pass before it is published. */
import { countsOf, filesOf, forPublication, isPrivilegedKey, privateFields, problemsIn, type Snapshot } from "./publication";

let pass = 0;
const failures: string[] = [];
const check = (what: string, got: unknown, want: unknown) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++;
  else failures.push(`${what}\n      want ${w}  got ${g}`);
};

const good = (): Snapshot => ({
  contributors: [
    { id: "1", kind: "organization", slug: "mit", name: "MIT", category_ids: ["cryptography"], topic_slugs: ["bitcoin", "privacy"], activity_ids: ["research"] },
    { id: "2", kind: "researcher", slug: "a-person", name: "A Person", category_ids: ["cryptography", "payments"], topic_slugs: ["bitcoin"], activity_ids: [] },
    { id: "1", kind: "researcher", slug: "same-number", name: "Same Number", category_ids: null, topic_slugs: null, activity_ids: null },
  ],
  facets: {
    places: [], types: [],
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
check("a missing filter group is refused", problems((s) => { delete (s.facets as any).places; }), ["the places filter is missing"]);
check("an email field is refused", problems((s) => { s.contributors[1].email = "x@y.example"; }), ["private field in the output: contributors[1].email"]);
check("a private field nested deeper is found", privateFields({ a: [{ b: { submitter_email: "x" } }] }), ["a[0].b.submitter_email"]);
check("ordinary fields are not flagged", privateFields({ name: "x", description: "contact us", topic_slugs: ["privacy"] }), []);

check("the admin-only review flag is left out", forPublication([{ id: "1", kind: "organization", slug: "a", name: "A", needs_review: true, city: "Boston" }]), [{ id: "1", kind: "organization", slug: "a", name: "A", city: "Boston" }]);

check("counts by kind", countsOf(good().contributors), { organizations: 1, researchers: 2, total: 3 });
const files = filesOf(good(), "2026-12-31T00:00:00.000Z");
const manifest = JSON.parse(files["manifest.json"]);
check("three files", Object.keys(files).sort(), ["contributors.json", "facets.json", "manifest.json"]);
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
