/** npm run test:directory. Links from the Research Focus Areas page and the filters the directory reads from them. */
import { directoryHref, filtersFromSearch, topicCountsByCategory } from "./directory-links";

let pass = 0;
const failures: string[] = [];
const check = (what: string, got: unknown, want: unknown) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++;
  else failures.push(`${what}\n      want ${w}  got ${g}`);
};

check("no filter", directoryHref(), "/entities");
check("category only", directoryHref({ category: "payments" }), "/entities?category=payments");
check("topic only", directoryHref({ topic: "privacy" }), "/entities?topic=privacy");
check(
  "category and topic",
  directoryHref({ category: "cryptography", topic: "privacy" }),
  "/entities?category=cryptography&topic=privacy",
);

check("plain directory address", filtersFromSearch(""), {});
check("category and topic are read", filtersFromSearch("?category=cryptography&topic=privacy"), {
  categories: ["cryptography"],
  topics: ["privacy"],
});
check("search text is decoded", filtersFromSearch("?search=lightning%20network"), { search: "lightning network" });
check("an empty value is no filter", filtersFromSearch("?topic=&category="), {});
check("other parameters are ignored", filtersFromSearch("?utm_source=x&topic=bitcoin"), { topics: ["bitcoin"] });

for (const filter of [{ category: "law-policy" }, { topic: "bitcoin-p2p" }, { category: "energy-mining", topic: "a&b c" }]) {
  const read = filtersFromSearch(directoryHref(filter).split("?")[1]);
  check(`a link opens its own filter: ${JSON.stringify(filter)}`, read, {
    ...(filter.category ? { categories: [filter.category] } : {}),
    ...(filter.topic ? { topics: [filter.topic] } : {}),
  });
}

const counts = topicCountsByCategory([
  { category_ids: ["cryptography", "payments"], topic_slugs: ["privacy", "bitcoin"] },
  { category_ids: ["cryptography"], topic_slugs: ["privacy"] },
  { category_ids: [], topic_slugs: ["privacy"] },
  { category_ids: ["economics"], topic_slugs: [] },
  { category_ids: ["payments"], topic_slugs: null as unknown as string[] },
]);
const row = (category: string) => Object.fromEntries(counts.get(category) ?? []);
check("counted once per category it is in", row("cryptography"), { privacy: 2, bitcoin: 1 });
check("two categories, both counted", row("payments"), { privacy: 1, bitcoin: 1 });
check("a category with no topics has an empty row", row("economics"), {});
check("no category, counted nowhere", [...counts.keys()].sort(), ["cryptography", "economics", "payments"]);

console.log(`\n${pass} passed, ${failures.length} failed`);
for (const f of failures) console.log(`\nFAIL  ${f}`);
if (failures.length) process.exit(1);
