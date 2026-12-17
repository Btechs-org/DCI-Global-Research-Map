/**
 * What is on the map, read from research_staging.scope_kinds.disposition.
 *
 * The database is authoritative and this is the only reader, so taking a
 * category off the map or putting it back is one UPDATE. The arrays in
 * scope-rules.ts are the seed values, compared here so a divergence is
 * reported.
 */
import type pg from "pg";
import { IN_SCOPE_KINDS, OFF_MAP_KINDS, type ScopeKind } from "./scope-rules";

export interface Dispositions {
  /** Categories carried on the map. */
  inScope: ScopeKind[];
  /**
   * Categories classified but not carried. Excludes 'unrelated': deferred_works
   * is meant to count near-miss work.
   */
  offMap: ScopeKind[];
}

export async function loadDispositions(db: pg.Client): Promise<Dispositions> {
  const { rows } = await db.query<{ id: string; disposition: string }>(
    `SELECT id, disposition FROM research_staging.scope_kinds ORDER BY sort_order`);

  if (rows.length === 0) {
    throw new Error(
      "research_staging.scope_kinds is empty. Apply sql/phase-l-1-scope-decisions.sql " +
      "before classifying: openalex_works.scope_kind has a foreign key to it.");
  }

  const inScope = rows.filter(r => r.disposition === "in_scope")
                      .map(r => r.id as ScopeKind);
  const offMap  = rows.filter(r => r.disposition !== "in_scope" && r.id !== "unrelated")
                      .map(r => r.id as ScopeKind);

  if (inScope.length === 0) {
    // Every eligibility verdict derives from in_scope_works, so an empty
    // in-scope set would mark every researcher ineligible.
    throw new Error(
      "No category has disposition 'in_scope', so nothing can be eligible. " +
      "Check research_staging.scope_kinds before running this.");
  }

  const drifted = [
    ...inScope.filter(k => !IN_SCOPE_KINDS.includes(k)).map(k => `${k} is in scope in the database only`),
    ...IN_SCOPE_KINDS.filter(k => !inScope.includes(k)).map(k => `${k} is in scope in the source only`),
    ...offMap.filter(k => !OFF_MAP_KINDS.includes(k)).map(k => `${k} is off the map in the database only`),
  ];
  if (drifted.length) {
    console.log("note: the database and scope-rules.ts disagree about scope, and the database wins:");
    for (const d of drifted) console.log(`  · ${d}`);
    console.log("");
  }

  return { inScope, offMap };
}
