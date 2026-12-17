/**
 * A small OpenAlex client with the budget ceiling built in.
 *
 * The provider documents two cost models that do not agree, so this trusts
 * neither: it adds up the cost_usd each response reports, stops at a fraction
 * of the configured dollar limit, and treats any 429 as a hard stop. If
 * requests cost more than expected it aborts during calibration.
 */
export interface Budget {
  limitUsd: number;
  safetyMargin: number;   // stop at limitUsd * safetyMargin
  spentUsd: number;
  requests: number;
}

export interface OpenAlexResult<T> {
  results: T[];
  meta: { count: number; page?: number; per_page?: number; next_cursor?: string;
          x_query?: { cost_usd?: number } };
}

export class BudgetExhausted extends Error {
  constructor(msg: string) { super(msg); this.name = "BudgetExhausted"; }
}
export class CostAnomaly extends Error {
  constructor(msg: string) { super(msg); this.name = "CostAnomaly"; }
}

const BASE = "https://api.openalex.org";

/** The contact address OpenAlex asks for on every request, from OPENALEX_MAILTO. */
export function openAlexMailto(): string {
  const mailto = process.env.OPENALEX_MAILTO?.trim();
  if (!mailto) {
    throw new Error("Set OPENALEX_MAILTO in .env.local to a contact address for OpenAlex requests.");
  }
  return mailto;
}

export class OpenAlexClient {
  readonly budget: Budget;
  private readonly key?: string;
  private readonly mailto: string;
  private readonly minIntervalMs: number;
  private lastCall = 0;
  /** Per-request cost observed during calibration, for the anomaly check. */
  private readonly expectedCostUsd: number;
  private calibrationCalls = 0;

  /** Prints every request URL (api_key redacted) and the meta it got back. */
  readonly debug: boolean;

  constructor(opts: {
    apiKey?: string; mailto: string; budget: Budget;
    requestsPerSecond?: number; expectedCostUsd?: number; debug?: boolean;
  }) {
    this.debug = opts.debug ?? false;
    this.key = opts.apiKey;
    this.mailto = opts.mailto;
    this.budget = opts.budget;
    // Five requests a second is plenty: throughput is bounded by the daily
    // budget.
    this.minIntervalMs = 1000 / (opts.requestsPerSecond ?? 5);
    this.expectedCostUsd = opts.expectedCostUsd ?? 0.001;
  }

  get ceilingUsd(): number { return this.budget.limitUsd * this.budget.safetyMargin; }
  get remainingUsd(): number { return this.ceilingUsd - this.budget.spentUsd; }

  private async throttle() {
    const wait = this.lastCall + this.minIntervalMs - Date.now();
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    this.lastCall = Date.now();
  }

  /**
   * One GET. Throws BudgetExhausted before spending what it cannot afford, so
   * the caller can checkpoint and exit cleanly.
   */
  async get<T>(path: string, params: Record<string, string | number | undefined>): Promise<OpenAlexResult<T>> {
    if (this.budget.spentUsd >= this.ceilingUsd) {
      throw new BudgetExhausted(
        `spent $${this.budget.spentUsd.toFixed(4)} of $${this.ceilingUsd.toFixed(2)} ceiling`);
    }

    // Built by hand, not with URLSearchParams, which percent-encodes ":" and
    // ",". OpenAlex's filter parser splits on the literal characters and
    // answers an encoded filter with HTTP 200 and an empty result. Spaces still
    // need encoding, so encodeURIComponent runs first and the three structural
    // characters are put back.
    const all: Record<string, string | number | undefined> = {
      ...params, mailto: this.mailto, ...(this.key ? { api_key: this.key } : {}),
    };
    const qs = Object.entries(all)
      .filter(([, v]) => v !== undefined && v !== "")
      .map(([k, v]) => `${k}=${encodeURIComponent(String(v))
        .replace(/%3A/gi, ":").replace(/%2C/gi, ",").replace(/%7C/gi, "|")}`)
      .join("&");
    const url = new URL(`${BASE}${path}?${qs}`);

    let attempt = 0;
    for (;;) {
      await this.throttle();
      const res = await fetch(url, {
        headers: { "User-Agent": `DCI-Global-Research-Map (mailto:${this.mailto})`,
                   Accept: "application/json" },
      });

      if (res.status === 429) {
        // 429 answers both the per-second and the daily limit. Retry twice for
        // the former; beyond that assume the latter and stop for the day.
        if (attempt < 2) { attempt++; await new Promise(r => setTimeout(r, 2000 * attempt)); continue; }
        throw new BudgetExhausted("429 from OpenAlex after retries — treating the daily allowance as spent");
      }
      if (res.status >= 500 && attempt < 3) {
        attempt++; await new Promise(r => setTimeout(r, 1000 * attempt)); continue;
      }
      if (!res.ok) {
        throw new Error(`OpenAlex ${res.status} ${res.statusText} for ${url.pathname}${url.search.replace(/api_key=[^&]*/, "api_key=***")}`);
      }

      const body = await res.json() as OpenAlexResult<T>;
      if (this.debug) {
        console.log(`\n  GET ${url.pathname}${url.search.replace(/api_key=[^&]*/, "api_key=***")}`);
        console.log(`  -> ${res.status}  meta=${JSON.stringify(body.meta)}  results=${body.results?.length ?? "undefined"}`);
      }
      const cost = body.meta?.x_query?.cost_usd ?? this.expectedCostUsd;
      this.budget.spentUsd += cost;
      this.budget.requests += 1;

      // Calibration: if the first few calls cost materially more than assumed,
      // stop at pennies.
      if (this.calibrationCalls < 10) {
        this.calibrationCalls++;
        if (cost > this.expectedCostUsd * 3) {
          throw new CostAnomaly(
            `request cost $${cost} vs $${this.expectedCostUsd} expected. ` +
            `Stopping after ${this.budget.requests} requests ($${this.budget.spentUsd.toFixed(4)}) ` +
            `so the plan can be re-costed.`);
        }
      }
      return body;
    }
  }
}

/** Normalised for comparison: accents folded, punctuation dropped. */
export function normName(s: string): string {
  return s.normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .toLowerCase().replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
}

/** Token overlap, 0..1, used for affiliation strings. */
export function tokenOverlap(a: string, b: string): number {
  const stop = new Set(["the","of","and","for","university","universite","universidad",
                        "institute","school","department","faculty","college","center","centre"]);
  const tok = (s: string) => new Set(normName(s).split(" ").filter(t => t.length > 2 && !stop.has(t)));
  const A = tok(a), B = tok(b);
  if (!A.size || !B.size) return 0;
  let hit = 0; A.forEach(t => { if (B.has(t)) hit++; });
  return hit / Math.min(A.size, B.size);
}
