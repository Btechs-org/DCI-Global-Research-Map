# Connections & Discourse — Proposal

**Status:** for review. Nothing here is built yet.

Three asks, in increasing order of difficulty:

1. Strings on the map connecting researchers who share topics, several animating at once
2. Strings connecting researchers to their institutions
3. A way to record that one work contradicts or tests another, with evidence, discoverable from the map and the site

The first two are wiring. The third is a real feature with an editorial problem inside it, and it changes what a "paper" is in the database.

---

## 1. What already exists

More than you'd think.

**The rendering is done.** Globe3D already contains a complete animated-arc pipeline — `createArcMesh`, `createArcGeometry`, and a dash shader (`createArcDashShaderMaterial`) that animates dashes travelling along a curve between two lat/lng points, with altitude, colour, and per-arc timing. It's the "shooting star" effect already in the codebase. Nothing new to build on the drawing side; we only have to feed it pairs of coordinates.

**The relationships are done.** This is what the taxonomy migration bought:

- Who shares a topic with whom: `researcher_topics` ⋈ `researcher_topics` on `topic_id`
- Who works where: `affiliations`, with coordinates on both ends (researchers already inherit their institution's position when they lack their own)
- Institutions sharing topics with each other or with researchers: `entity_topics` against either

Every edge type in asks 1 and 2 is a self-join we can already write. No schema change.

**What does not exist:** papers as rows. `notable_papers` is a JSONB list of `{title, url}` on each researcher. You cannot point a relation at a JSON array element — so ask 3 requires papers to become first-class records first.

---

## 2. Phase 1 — connection arcs (no schema change)

One SQL function, one map layer.

### `map_connections()`

Returns every drawable edge with its endpoints and meaning:

```sql
map_connections() RETURNS TABLE (
  kind        TEXT,      -- 'affiliation' | 'topic'
  a_id        TEXT,  a_kind TEXT,  a_lat FLOAT, a_lng FLOAT,
  b_id        TEXT,  b_kind TEXT,  b_lat FLOAT, b_lng FLOAT,
  topic_slugs TEXT[],   -- the shared topics, empty for affiliations
  weight      INT       -- how many topics shared; 1 for affiliations
)
```

- **Affiliation edges** — one per `affiliations` row where both ends have coordinates.
- **Topic edges** — distinct pairs (researcher–researcher, researcher–institution, institution–institution) sharing ≥ 1 approved topic, deduplicated so A→B and B→A are one edge, `weight` = number of shared topics.

At today's size (54 nodes) the worst case is a few hundred edges — nothing. The reason to compute it in SQL anyway is the same as the filters: when the dataset is 500 records, the browser shouldn't be doing pairwise joins.

### Drawing and behaviour

- **Colour by topic.** Each topic gets a stable colour (hash of slug into a fixed palette). An arc for "Lightning Network" is always the same colour everywhere; multi-topic pairs use their heaviest shared topic and show the rest on hover.
- **Affiliation arcs** are visually distinct — short, low-altitude, in the muted foreground colour — so "works at" never reads as "works on the same thing as."
- **Multiple strings at once:** the dash shader already animates per-arc with its own timing; stagger `dashInitialGap` per arc and several are always in flight. That's the "hopping" effect, and it's a parameter we already have.
- **Interaction:** clicking a pin brightens its arcs and fades the rest; picking a topic in the filter shows only that topic's arcs; a legend chip per visible topic. Arcs off by default on mobile (they're expensive on small GPUs and the map is already heavy).

This phase touches `sql/` (one function), `taxonomy.ts` (one fetch), and Globe3D/map wiring. No migration, no review tooling, shippable on its own.

---

## 3. Phase 2 — papers become rows

Before anything can point at a paper, a paper needs an id.

```sql
papers (
  id         UUID PRIMARY KEY,
  title      TEXT NOT NULL,
  url        TEXT,
  doi        TEXT,                -- nullable; the durable identifier when known
  year       INT,
  created_at TIMESTAMPTZ
)
paper_authors (
  paper_id      UUID → papers,
  researcher_id UUID → researchers,
  PRIMARY KEY (paper_id, researcher_id)
)
```

Migration mirrors D.4's pattern: each `notable_papers` entry becomes a `papers` row plus a `paper_authors` link; the JSONB column is kept and still written (like every legacy column so far) until readers move over; snapshot first, verify, drop in Phase E.

Two immediate wins beyond enabling relations: co-authored papers stop being duplicated per author (the Fitz/Saunders paper is currently two copies of the same work), and an institution's Publications card can deduplicate properly.

---

## 4. Phase 3 — the discourse layer

The ask: when a work contradicts or tests existing research, record it, show the evidence, and make it discoverable.

The prior art worth naming is **scite.ai**, which classifies citations as *supporting* / *mentioning* / *contrasting*. That taxonomy has survived contact with real scholarly discourse, so borrow it and extend slightly:

```sql
paper_relations (
  id            UUID PRIMARY KEY,
  paper_id      UUID → papers,      -- the newer work making the claim
  related_id    UUID → papers,      -- the work being tested/contradicted
  relation      TEXT CHECK (relation IN
                  ('supports','extends','tests','contradicts','fails_to_replicate')),
  summary       TEXT NOT NULL,      -- one paragraph: what the claim actually is
  evidence_url  TEXT,               -- where a reader verifies it
  quote         TEXT,               -- the passage that carries the claim, optional
  status        TEXT CHECK (status IN ('pending','approved','rejected')),
  submitted_by  TEXT,               -- contact, admin-visible only
  reviewed_by   UUID → auth.users, reviewed_at TIMESTAMPTZ,
  created_at    TIMESTAMPTZ,
  UNIQUE (paper_id, related_id, relation)
)
```

### The editorial problem, named

"X contradicts Y" is not a fact about the world; it is a claim about someone's work, made in public, next to their name. Treated casually it becomes a defamation surface and a flame-war mechanic. So the same rule as proposed topics, but stricter:

- A relation is **inert until an admin approves it**. Pending relations are invisible to anon (same RLS pattern as pending topics).
- A relation **requires a summary and should carry an evidence URL**. "Disagrees" with no substance is rejected at review.
- The display language stays descriptive, not adjudicative: the site says *"Contested by [paper], which reports…"* — it does not say who is right.
- `supports` and `extends` are first-class, not afterthoughts. A discourse layer that only records attacks misrepresents how research actually behaves, and it makes the feature feel like a scoreboard.

### Where it surfaces

- **Everywhere a paper renders** (researcher page, institution Publications card): a small badge — `Tested · 2` / `Contested · 1` / `Supported · 3` — expanding to the related works, each with its summary, evidence link, and author links. `PaperLink` is already the single component every paper goes through, so the badge lands in one place and appears everywhere.
- **On the map:** a "Discourse" toggle drawing relation arcs between the authors' pins — visually unmistakable from topic arcs (dashed, in the destructive/amber register rather than topic colours). Clicking one opens the pair of works with the evidence.
- **Submission:** phase 3a is admin-entered only (you record relations as you review the literature). A public "report a related work" form on paper pages is 3b, once the review tooling exists — it inherits the submissions throttle.

---

## 5. Order and why

| Phase | What ships | Depends on |
|---|---|---|
| 1 | Topic + affiliation arcs, animated, filterable | nothing — data and renderer exist |
| 2 | `papers` + `paper_authors`, migration from JSONB | nothing, but blocks 3 |
| 3a | `paper_relations`, admin entry, badges + map layer | 2 |
| 3b | Public reporting of relations, moderated | 3a + throttle |

Phase 1 is the visible win and is genuinely small. Phase 2 is invisible but is the load-bearing change. Phase 3 is where the site stops being a directory and starts being a map of the *conversation* — which, as far as I can tell, nothing in the Bitcoin research space currently does.

---

## 6. Decisions needed

1. **Arc density.** Connect all pairs per topic, or hub-and-spoke through the most-connected node per topic? All-pairs is honest but gets hairball-y past ~15 nodes on one topic ("Bitcoin" already has 18). My recommendation: all pairs for topics with ≤ 8 holders, hub-and-spoke above that, revisit at scale.
2. **Relation vocabulary.** Is `supports / extends / tests / contradicts / fails_to_replicate` the right set? Fewer is easier to moderate.
3. **Who can submit relations at 3b** — anyone (throttled + reviewed, like /submit), or authenticated users only?
4. **DOI.** Worth asking for at paper entry from day one; it's the identifier that makes future citation-graph imports (OpenAlex, Semantic Scholar) possible without string-matching titles.
