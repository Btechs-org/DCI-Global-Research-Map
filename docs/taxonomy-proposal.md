# Taxonomy & Relational Model — Proposal

**Date:** 12 August 2026
**Inputs:** live taxonomy audit · `Prompt Research Interest / Topic Labels` · `Update the DCI Global Research Map submission form`
**Status:** for review. Nothing here is built yet.

---

## 1. What the audit actually shows

| Field | Distinct values | Verdict |
|---|---|---|
| `entities.category` | **2** — Research Network (19), University (1) | Dead field. Carries almost no information. |
| `entities.type` | **4** — Academic (11), Public (6), Educational (2), Research (1) | Conflates *what kind of body* with *what they do*. |
| `entities.risk_level` | **5** — Research (10), Adoption (4), Development (3), Education (2), null (1) | Genuinely useful, badly named. |
| `entities.country` | 12, no drift | Clean. Safe to seed a lookup from. |
| `researchers.country` | 8, no drift | Clean. |
| tags | **37** | Doing four different jobs — see below. |
| tag collisions | **0** | No case drift yet. We're early enough to fix this cheaply. |
| unlinked researchers | **12**, naming **10** institutions | Not a matching problem. See §2. |

**Tags are doing four jobs at once:**

- **Topics** — Bitcoin (12), Lightning Network (4), Privacy (3), Cryptography (2), Routing (3), Stablecoins (4)
- **Geography** — USA (3), Africa (3), Brazil (2)
- **Contributor kind** — University (7)
- **Network membership** — DCI Global (5)
- **Plus noise** — "Research" (17) duplicates `risk_level`

That single column is why filtering feels unrelational. Three of those four jobs belong to other dimensions entirely.

**The two most common tags are the least useful.** "Research" (17/20) and "Bitcoin" (12/20) apply to nearly everything on a Bitcoin research map. A tag present on 85% of rows carries no filtering value.

---

## 2. The unlinked researchers aren't a matching failure

The 12 unlinked researchers name 10 institutions: Colorado State (2), University of Mississippi (2), Bitcoin Research Institute, Cardiff, McMaster, Old Dominion, Stillmark Research, University of Colorado, University of Oregon, University of Virginia.

**None of these exist as entities.** Fuzzy matching found nothing because there is nothing to match. So the fix isn't an algorithm — it's a content decision: are these institutions part of the map, or are they just where these people happen to work?

I'd argue they belong. A map of Bitcoin research that shows a researcher at Cardiff but not Cardiff itself has a hole in it. My recommendation is to auto-create them as organizations flagged `needs_review`, with name, country inferred from the researcher, and nothing else — then let you fill them in or delete them. That takes coverage from 13/25 to 25/25 immediately.

---

## 3. The model: WHO / WHAT / HOW / WHERE

Your second prompt document gets the core distinction right — **identity is not discipline** — and I'd extend it to four orthogonal dimensions. Each answers a different question, and each becomes a real table with real foreign keys.

| Dimension | Question | Cardinality | Governance |
|---|---|---|---|
| **Contributor Type** | Who is this? | one | fixed list |
| **Research Category** | What discipline? | many | fixed list (10) |
| **Topics** | What specifically? | many | hybrid — canonical + user-created |
| **Engagement Stage** | What do they do with it? | one | fixed list |
| **Place** | Where? | one | seeded hierarchy |

**Engagement Stage** is `risk_level` renamed and kept. Education / Research / Development / Adoption isn't a discipline — it's how a contributor engages with Bitcoin. A university doing *Economics* research and a non-profit driving *Economics-informed adoption* differ on this axis and nowhere else. It's the one existing field carrying real signal, so it stays.

`category` and `type` both get replaced. `category` is dead (19/1), and `type`'s values map cleanly onto the new Contributor Type list.

---

## 4. Where I diverge from the prompt documents

**Contributor Type shouldn't include "Individual Researcher".** Your form already asks Institution vs Researcher as its first question, and those write to different tables. Adding "Individual Researcher" to the same dropdown would let someone pick Institution and then declare themselves a person — two sources of truth for the same fact. Contributor Type applies to **organizations only**, with five values:

- University / Academic Institution
- Research Institute / Lab / Center
- Government / Central Bank / Public Institution
- Nonprofit / NGO
- Industry Research Organization

Being a person *is* the researcher table. That preserves your WHO → WHAT model exactly, without the redundancy.

**Researchers get Categories and Topics too.** Prompt 2 aims Research Category mostly at institutions; prompt 1 aims Topics at researchers. Both should apply to both. Otherwise "show me everyone working on Cryptography" returns institutions but not people, and the map stays half-relational.

**Two tables, not one.** I considered merging into a single `contributors` table, which would match your prompt's mental model most literally. I'm recommending against it: a university has `founded` and `employees`; a person has `role` and papers. Merging means a wide table of mostly-null columns, and it would touch every query, route, and component in the app.

Instead the taxonomy join tables are **shared**, and a `contributors` view unions both for search and filtering. You get one filter surface without the migration risk.

**Keep `researcher_created` topics, but gate them.** Prompt 1 is right that researchers should be able to add specific interests. I'd add one thing: user-created topics start as `pending` and don't appear in public filters until an admin approves or merges them. Otherwise the first spam submission puts arbitrary text into your public taxonomy — and `/submit` is open to anyone.

---

## 5. Country and continent — answering your question directly

**Don't ask users for continent.** Ask for country with autocomplete against a seeded list; derive everything else.

`places` is a self-referencing table: city → country → continent. Seed it with the ~195 countries and their continents once. Continent then comes free from the hierarchy, and "all African institutions" is one recursive query rather than a tag someone remembered to add.

This also fixes the mismatch where entities store `country` + `headquarters` while researchers store `country` + `city`. Both get one `place_id`, and coordinates can be inherited from the place when nobody supplies exact ones.

Your data makes this cheap: 12 countries, zero spelling drift. The seed will match everything on the first pass.

---

## 6. Schema

```sql
-- WHERE ---------------------------------------------------------------
places (
  id            uuid primary key,
  parent_id     uuid references places(id),      -- city → country → continent
  kind          text check (kind in ('continent','country','region','city')),
  name          text not null,
  slug          text not null unique,
  iso_code      text,                            -- ISO-3166 for countries
  latitude      double precision,
  longitude     double precision
)

-- WHO -----------------------------------------------------------------
contributor_types ( id, slug unique, label, sort_order, description )
engagement_stages ( id, slug unique, label, sort_order, description )

-- WHAT (broad) --------------------------------------------------------
research_categories ( id, slug unique, label, sort_order, description )

-- WHAT (granular) -----------------------------------------------------
topics (
  id            uuid primary key,
  slug          text not null unique,            -- normalised, case-insensitive
  label         text not null,
  parent_id     uuid references topics(id),      -- hierarchy
  merged_into_id uuid references topics(id),      -- merge without breaking links
  source        text check (source in ('canonical','user_created')),
  status        text check (status in ('approved','pending','rejected')),
  description   text,
  created_by    uuid references auth.users(id)
)
topic_aliases ( id, topic_id → topics, alias, unique(lower(alias)) )

-- JOINS (the actual relational fix) -----------------------------------
entity_categories     ( entity_id → entities,     category_id → research_categories, primary key both )
researcher_categories ( researcher_id → researchers, category_id → research_categories, primary key both )
entity_topics         ( entity_id → entities,     topic_id → topics, relevance )
researcher_topics     ( researcher_id → researchers, topic_id → topics, relevance )

affiliations (
  id            uuid primary key,
  researcher_id uuid not null references researchers(id) on delete cascade,
  entity_id     text not null references entities(id)    on delete cascade,
  role          text,
  started_on    date,
  ended_on      date,                            -- null = current
  is_primary    boolean default true,
  unique (researcher_id, entity_id, started_on)
)
```

**Changes to existing tables**

`entities`: add `contributor_type_id`, `engagement_stage_id`, `place_id`, `is_dci_network boolean`, `needs_review boolean`. Drop `category`, `type`, `risk_level`, `tags`, `country`, `headquarters` — after backfill.

`researchers`: add `place_id`, `description`, `needs_review`. Drop `current_affiliation`, `entity_id`, `country`, `city` — after backfill into `affiliations` and `places`.

**`is_dci_network`** replaces the "DCI Global" tag. Network membership is a property of the record, not a topic — and you'll want to filter on it.

Every one of those arrows is a real foreign key. `researchers.entity_id` currently has none, which is exactly how a UUID-shaped placeholder ended up pointing at nothing.

---

## 7. What the forms become

**Public `/submit`** — the Institution/Researcher toggle stays as the WHO question.

For institutions: name, **Contributor Type** (single), **Research Categories** (multi, 10 fixed), **Topics** (autocomplete, can propose new), **Engagement Stage** (single), country autocomplete + city, founded, size, description, sources.

For researchers: name, **affiliation** (autocomplete against existing organizations, with "not listed" → free text for admin resolution), role, **Research Categories**, **Topics**, country + city, description *(currently collected and silently discarded)*, papers, sources.

**Admin review** gains: resolve the affiliation to a real organization or create one; approve, merge, or reject proposed topics inline; confirm the place match.

Topic input follows prompt 1 — debounced autocomplete, case-insensitive matching, chips, `+ Add "…"` for new ones, nothing written until submit.

---

## 8. Migration phases

Each ships independently and leaves the site working.

**A — Lookups.** Create `places`, `contributor_types`, `engagement_stages`, `research_categories`, `topics`. Seed countries/continents and the fixed lists. Add nullable FK columns. Nothing reads them. *Zero user-visible change.*

**B — Backfill.** Map `type` → contributor type, `risk_level` → engagement stage, `country` → place. Split tags: topics become topics, geography is dropped (superseded), "University" is dropped (superseded), "DCI Global" becomes the flag. Report anything ambiguous instead of guessing.

**C — Affiliations.** Create the join table, migrate the 13 existing links, auto-create the 10 missing organizations as `needs_review`. Add the FK that never existed.

**D — Forms and filters.** Update `/submit` and admin to write the new structure; switch the entities page to relational filters including continent.

**E — Drop old columns**, once nothing reads them.

---

## 9. Decisions I need

1. **Auto-create the 10 missing institutions?** My recommendation: yes, flagged `needs_review`. Alternative: leave those researchers unaffiliated.
2. **Should user-proposed topics be admin-approved before appearing publicly?** My recommendation: yes — `/submit` is open to anyone.
3. **Keep Engagement Stage single-select?** An institution might do both Research and Adoption. Single is simpler; multi is another join table.
4. **Is "DCI Global" membership a simple flag, or does it need dates and a role?** Flag is my recommendation unless you're tracking cohorts.
5. **Cities: seed or free text?** My recommendation: free text on the record, with `place_id` pointing at the country. Seeding world cities is a lot of data for little gain at this size.
6. **Should the 10 Research Categories be exactly your list?** They look right to me. Worth confirming before they become the schema's fixed vocabulary.
