/**
 * The commands the Buzz research agents run. One command per pipeline step.
 *
 *   npm run research -- status                  where things stand; changes nothing
 *   npm run research -- harvest                 Discovery: resolve new researchers, fetch their works
 *   npm run research -- evidence                Evidence: abstracts and open-access locations
 *   npm run research -- audit                   Relevance: policy v1 over every staged work
 *   npm run research -- review-queue [--limit 10]   Relevance: unreviewed needs_review items, as JSON
 *   npm run research -- note <openalex_id> --lean likely_in|likely_out|unclear --quote "…" --why "…"
 *   npm run research -- place [--geocode]       Identity & Place: who is placed, who is held
 *   npm run research -- qa                      Gatekeeper: checks, import rehearsal, proposal text
 *   npm run research -- proposed <event-id>     Gatekeeper: record the proposal message just posted
 *   npm run research -- decision                Gatekeeper: read the approver's reaction from the relay
 *   npm run research -- import                  Gatekeeper: import, only after a verified approval
 *
 * Only `import` changes the public map. It needs, in order: a recorded
 * proposal; the posted message carrying this plan's fingerprint; the
 * approver's latest reaction on it being an approval; an unchanged plan.
 */
import { config } from "dotenv";
import { resolve as resolvePath, join } from "path";
config({ path: resolvePath(process.cwd(), ".env.local") });
config({ path: resolvePath(process.cwd(), ".env") });
import { spawn } from "child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, appendFileSync, unlinkSync } from "fs";
import { newClient } from "./lib/db";
import { POLICY_VERSION } from "./lib/relevance-policy";
import { BuzzClient, toHexPubkey, tagValue } from "./lib/buzz";
import { decide, deletedByAuthor, planFingerprint, quoteIsSupported } from "./lib/research-approval";

const TEAM = JSON.parse(readFileSync(resolvePath(process.cwd(), "agents/research-team.json"), "utf8"));
const DIR = resolvePath(process.cwd(), ".research-agents");
const STATE = join(DIR, "state.json");
const NOTES = join(DIR, "notes.jsonl");
const LOCK = join(DIR, "lock");
const APPROVERS: string[] = TEAM.approval.approvers.map(toHexPubkey);
const FP_LEN = 12;

type Proposal = {
  fingerprint: string;
  people: string[];
  works: string[];
  drafted_at: string;
  event_id?: string;
  posted_at?: string;
  status: "draft" | "open" | "imported" | "rejected" | "sent_to_review" | "superseded";
  closed_at?: string;
  reaction_id?: string;
};
type State = { proposal?: Proposal; history: Proposal[] };

const args = process.argv.slice(2);
const cmd = args[0];
const flag = (name: string) => args.includes(`--${name}`);
const opt = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };

function fail(msg: string, code = 1): never {
  console.error(`\n[blocked] ${msg}`);
  process.exit(code);
}

function loadState(): State {
  if (!existsSync(STATE)) return { history: [] };
  return JSON.parse(readFileSync(STATE, "utf8"));
}

/** Written to a temporary file and renamed, so a crash never leaves half a file. */
function saveState(s: State) {
  mkdirSync(DIR, { recursive: true });
  writeFileSync(`${STATE}.tmp`, JSON.stringify(s, null, 2));
  renameSync(`${STATE}.tmp`, STATE);
}

/** One long step at a time. A lock left by a dead process is ignored. */
function lock() {
  mkdirSync(DIR, { recursive: true });
  if (existsSync(LOCK)) {
    const pid = Number(readFileSync(LOCK, "utf8"));
    let alive = false;
    try { process.kill(pid, 0); alive = true; } catch { /* not running */ }
    if (alive) fail(`another research step is running (pid ${pid}). Wait for it to finish.`);
  }
  writeFileSync(LOCK, String(process.pid));
  const release = () => { try { unlinkSync(LOCK); } catch { /* already gone */ } };
  process.on("exit", release);
  process.on("SIGINT", () => { release(); process.exit(130); });
}

/** Run one of the existing pipeline scripts, showing its output as it goes. */
function runScript(script: string, scriptArgs: string[] = []): Promise<{ code: number; tail: string }> {
  console.log(`\n$ npx tsx script/${script} ${scriptArgs.join(" ")}`.trimEnd());
  return new Promise((resolve) => {
    const child = spawn("npx", ["tsx", `script/${script}`, ...scriptArgs], { cwd: process.cwd(), env: process.env });
    let buf = "";
    const take = (d: Buffer, out: NodeJS.WriteStream) => {
      out.write(d);
      buf = (buf + d.toString()).slice(-6000);
    };
    child.stdout.on("data", (d) => take(d, process.stdout));
    child.stderr.on("data", (d) => take(d, process.stderr));
    child.on("close", (code) => resolve({ code: code ?? 1, tail: buf }));
  });
}

async function withDb<T>(fn: (db: ReturnType<typeof newClient>) => Promise<T>): Promise<T> {
  const db = newClient();
  await db.connect();
  try { return await fn(db); } finally { await db.end(); }
}

async function budgetToday() {
  return withDb(async (db) => (await db.query<{ cost_usd: string; daily_limit_usd: string; safety_margin: string; requests_made: number; halted_at: string | null }>(
    `SELECT cost_usd, daily_limit_usd, safety_margin, requests_made, halted_at
       FROM research_staging.api_budget
      WHERE provider = 'openalex' AND budget_date = (now() AT TIME ZONE 'utc')::date`)).rows[0]);
}

function budgetLine(b: Awaited<ReturnType<typeof budgetToday>>) {
  if (!b) return "OpenAlex today: $0.0000 used of the $0.85 ceiling (no calls yet). External spend: $0.00.";
  const ceiling = Number(b.daily_limit_usd) * Number(b.safety_margin);
  return `OpenAlex today: $${Number(b.cost_usd).toFixed(4)} used of the $${ceiling.toFixed(2)} ceiling, ${b.requests_made} requests${b.halted_at ? ", HALTED until midnight UTC" : ""}. External spend: $0.00.`;
}

/** What import-to-map would create right now. */
async function currentPlan() {
  return withDb(async (db) => {
    const people = (await db.query<{ scholar_id: string; name: string }>(
      `SELECT scholar_id, name FROM research_staging.researcher_import_preview
        WHERE ready_to_import AND NOT already_on_map ORDER BY in_scope_works DESC NULLS LAST, name`)).rows;
    const works = (await db.query<{ openalex_id: string; title: string; publication_year: number | null; action: string }>(
      `SELECT openalex_id, title, publication_year, action FROM research_staging.work_import_plan
        WHERE action IN ('insert','link_to_existing') AND authors_ready > 0
        ORDER BY cited_by_count DESC NULLS LAST`)).rows;
    return { people, works, fingerprint: planFingerprint(people.map((p) => p.scholar_id), works.map((w) => w.openalex_id)) };
  });
}

/** Connects with the gate's own read-only key. */
async function relay(): Promise<BuzzClient> {
  const file = process.env.BUZZ_READER_KEY_FILE;
  if (!file || !existsSync(file)) throw new Error("BUZZ_READER_KEY_FILE is not set in .env.local, or the file is missing. The gate cannot read approvals without it.");
  const sk = readFileSync(file, "utf8").trim();
  if (!/^[0-9a-f]{64}$/.test(sk)) throw new Error(`${file} does not hold a 64-character hex key.`);
  return BuzzClient.connect(process.env.BUZZ_RELAY_URL || TEAM.home.relay, sk);
}

async function pipelineChannelId(c: BuzzClient): Promise<string> {
  const groups = await c.query({ kinds: [39000] });
  const want = String(TEAM.home.work_channel).trim().toLowerCase();
  const hits = groups.filter((g) => (tagValue(g, "name") ?? "").trim().toLowerCase() === want);
  if (hits.length !== 1) throw new Error(`expected one channel named "${TEAM.home.work_channel}", found ${hits.length}.`);
  return tagValue(hits[0], "d")!;
}

/** The approver's decision on the recorded proposal, from signature-checked relay events. */
async function readDecision(p: Proposal) {
  if (!p.event_id) fail("the proposal was never recorded. After posting it, run: npm run research -- proposed <event-id>");
  const c = await relay();
  try {
    const channel = await pipelineChannelId(c);
    const [msg] = await c.query({ kinds: [9, 40002], ids: [p.event_id] });
    if (!msg) fail(`proposal message ${p.event_id.slice(0, 12)}… is not on the relay.`);
    if (tagValue(msg, "h") !== channel) fail(`proposal message is not in "${TEAM.home.work_channel}".`);
    if (!msg.content.includes(`plan ${p.fingerprint.slice(0, FP_LEN)}`)) {
      fail(`the posted proposal does not carry this plan's fingerprint (plan ${p.fingerprint.slice(0, FP_LEN)}). It cannot be approved.`);
    }
    const reactions = await c.query({ kinds: [7], "#e": [p.event_id] });
    const mine = reactions.filter((r) => APPROVERS.includes(r.pubkey));
    const deletions = mine.length
      ? await c.query({ kinds: [5], authors: APPROVERS, "#e": mine.map((r) => r.id) })
      : [];
    return decide(mine, deletedByAuthor(mine, deletions), APPROVERS, TEAM.approval);
  } finally {
    c.close();
  }
}

async function status() {
  const s = loadState();
  const b = await budgetToday();
  const counts = await withDb(async (db) => (await db.query(
    `SELECT (SELECT count(*) FROM research_staging.openalex_works) AS staged,
            (SELECT count(*) FROM research_staging.openalex_works w
              WHERE NOT EXISTS (SELECT 1 FROM research_staging.relevance_audit a WHERE a.openalex_id = w.openalex_id)) AS unaudited,
            (SELECT count(*) FROM research_staging.work_evidence_coverage WHERE best_evidence_source = 'title_only') AS title_only,
            (SELECT count(*) FROM research_staging.relevance_audit
              WHERE proposed_status = 'needs_review' AND reviewed_status IS NULL) AS awaiting_review,
            (SELECT count(*) FROM public.works WHERE visibility = 'public') AS public_works,
            (SELECT count(*) FROM public.researchers) AS researchers`)).rows[0]);
  const plan = await currentPlan();
  console.log(`policy ${POLICY_VERSION}`);
  console.log(budgetLine(b));
  console.log(`staged works: ${counts.staged}, not yet audited: ${counts.unaudited}, title only: ${counts.title_only}`);
  console.log(`needs_review awaiting a person: ${counts.awaiting_review}`);
  console.log(`on the map: ${counts.public_works} public works, ${counts.researchers} researchers`);
  console.log(`import plan now: ${plan.people.length} new researchers, ${plan.works.length} works (plan ${plan.fingerprint.slice(0, FP_LEN)})`);
  const p = s.proposal;
  console.log(p ? `proposal: ${p.status}, plan ${p.fingerprint.slice(0, FP_LEN)}${p.event_id ? `, message ${p.event_id.slice(0, 12)}…` : ""}` : "proposal: none");
  try {
    const c = await relay();
    try { console.log(`approval gate: connected to ${TEAM.home.relay}, "${TEAM.home.work_channel}" is ${(await pipelineChannelId(c)).slice(0, 8)}…`); }
    finally { c.close(); }
  } catch (e: any) {
    console.log(`approval gate: NOT READY (${e?.message ?? e}). Proposals cannot be approved until this is fixed.`);
  }
}

async function harvest() {
  lock();
  console.log(budgetLine(await budgetToday()));
  for (const [script, a] of [["enrich-openalex-authors.ts", []], ["fetch-openalex-works.ts", []]] as const) {
    const r = await runScript(script, [...a]);
    if (r.code !== 0) fail(`${script} exited with ${r.code}. If it says the budget is exhausted, stop and resume after midnight UTC.`);
  }
  console.log(`\n${budgetLine(await budgetToday())}`);
}

async function evidence() {
  lock();
  console.log(budgetLine(await budgetToday()));
  const r = await runScript("fetch-work-evidence.ts", ["--all-staged"]);
  console.log(`\n${budgetLine(await budgetToday())}`);
  if (r.code !== 0) fail(`fetch-work-evidence exited with ${r.code}.`);
}

async function audit() {
  lock();
  const r = await runScript("audit-relevance.ts", ["--all-staged"]);
  if (r.code !== 0) fail(`audit-relevance exited with ${r.code}.`);
}

function notedIds(): Set<string> {
  if (!existsSync(NOTES)) return new Set();
  return new Set(readFileSync(NOTES, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).openalex_id));
}

async function reviewQueue() {
  const limit = Math.min(Number(opt("limit") ?? 10), 50);
  const done = notedIds();
  const rows = await withDb(async (db) => (await db.query(
    `SELECT a.openalex_id, r.title, r.publication_year, w.abstract, a.reason, a.evidence_passage,
            a.evidence_source, r.readable_at, r.live_on_map
       FROM research_staging.relevance_audit a
       JOIN research_staging.relevance_audit_report r USING (openalex_id)
       JOIN research_staging.openalex_works w USING (openalex_id)
      WHERE a.proposed_status = 'needs_review' AND a.reviewed_status IS NULL
      ORDER BY r.live_on_map DESC, w.cited_by_count DESC NULLS LAST`)).rows);
  const todo = rows.filter((r) => !done.has(r.openalex_id));
  console.log(JSON.stringify({
    remaining_without_note: todo.length,
    items: todo.slice(0, limit),
    how_to_record: 'npm run research -- note <openalex_id> --lean likely_in|likely_out|unclear --quote "<exact words from the title or abstract>" --why "<one sentence>"',
  }, null, 2));
}

async function note() {
  const id = args[1];
  const lean = opt("lean"), quote = opt("quote"), why = opt("why");
  if (!id || !lean || !quote || !why) fail('usage: note <openalex_id> --lean likely_in|likely_out|unclear --quote "…" --why "…"');
  if (!["likely_in", "likely_out", "unclear"].includes(lean)) fail("--lean must be likely_in, likely_out or unclear.");
  const row = await withDb(async (db) => (await db.query<{ title: string; abstract: string | null; status: string; reviewed: string | null }>(
    `SELECT w.title, w.abstract, a.proposed_status AS status, a.reviewed_status AS reviewed
       FROM research_staging.relevance_audit a JOIN research_staging.openalex_works w USING (openalex_id)
      WHERE a.openalex_id = $1`, [id])).rows[0]);
  if (!row) fail(`${id} is not in the relevance audit.`);
  if (row.status !== "needs_review" || row.reviewed) fail(`${id} is not waiting for review.`);
  if (!quoteIsSupported(quote, row.title, row.abstract)) {
    fail("the quote is not in the title or abstract word for word (or is under 12 characters). Quote the text exactly, or lean 'unclear'.");
  }
  mkdirSync(DIR, { recursive: true });
  appendFileSync(NOTES, JSON.stringify({ openalex_id: id, lean, quote, why, policy: POLICY_VERSION, noted_at: new Date().toISOString() }) + "\n");
  console.log(`noted ${id}: ${lean}. "${quote}". ${why}`);
}

async function place() {
  if (flag("geocode")) {
    lock();
    const r = await runScript("geocode-institutions.ts");
    if (r.code !== 0) fail(`geocode-institutions exited with ${r.code}.`);
  }
  const rows = await withDb(async (db) => (await db.query<{ placement_status: string; ready: boolean; on_map: boolean; n: string }>(
    `SELECT placement_status, ready_to_import AS ready, already_on_map AS on_map, count(*)::text AS n
       FROM research_staging.researcher_import_preview GROUP BY 1, 2, 3 ORDER BY 4 DESC`)).rows);
  console.log("eligible researchers by placement:");
  for (const r of rows) console.log(`  ${r.placement_status.padEnd(22)} ${r.ready ? "ready" : "held "}  ${r.on_map ? "on map " : "new    "} ${r.n}`);
  console.log("\nheld = not placed with verified coordinates; those go to identity or affiliation review, never guessed.");
}

async function qa() {
  lock();
  const s = loadState();
  if (s.proposal && (s.proposal.status === "open" || s.proposal.status === "draft") && !flag("supersede")) {
    fail(`proposal plan ${s.proposal.fingerprint.slice(0, FP_LEN)} is ${s.proposal.status}. Get a decision on it first (npm run research -- decision), or pass --supersede to replace a draft that was never approved.`);
  }

  const failures: string[] = [];
  const gate = await runScript("verify-relevance-gate.ts");
  if (gate.code !== 0) failures.push("a public work lacks a verified verdict (verify-relevance-gate)");

  const checks = await withDb(async (db) => (await db.query<{ overclaimed: string; stale: string }>(
    `SELECT (SELECT count(*) FROM research_staging.relevance_audit_report WHERE evidence_overclaimed) AS overclaimed,
            (SELECT count(*) FROM research_staging.map_candidates c
               JOIN research_staging.relevance_audit a USING (openalex_id)
              WHERE a.policy_version <> $1 AND a.reviewed_status IS NULL) AS stale`, [POLICY_VERSION])).rows[0]);
  console.log(`\nevidence_overclaimed: ${checks.overclaimed}`);
  console.log(`candidates judged by an older policy: ${checks.stale}`);
  if (Number(checks.overclaimed) > 0) failures.push(`${checks.overclaimed} verdicts cite stronger evidence than exists`);
  if (Number(checks.stale) > 0) failures.push(`${checks.stale} candidates were judged by an older policy; run the audit`);

  const plan = await currentPlan();
  if (!plan.people.length && !plan.works.length) {
    console.log("\nnothing to import: no verified candidate has an author ready on the map.");
    if (failures.length) fail(`checks failed: ${failures.join("; ")}`);
    return;
  }

  const rehearsal = await runScript("import-to-map.ts", ["--dry-run"]);
  if (rehearsal.code !== 0) failures.push("the import rehearsal failed");
  if (failures.length) fail(`nothing proposed. ${failures.join("; ")}.`);

  // A proposal still held here is a draft or open: closed ones move to history.
  if (s.proposal) s.history.push({ ...s.proposal, status: "superseded", closed_at: new Date().toISOString() });
  s.proposal = {
    fingerprint: plan.fingerprint,
    people: plan.people.map((p) => p.scholar_id),
    works: plan.works.map((w) => w.openalex_id),
    drafted_at: new Date().toISOString(),
    status: "draft",
  };
  saveState(s);

  const fp = plan.fingerprint.slice(0, FP_LEN);
  const top = plan.works.slice(0, 8).map((w) => `• ${w.title}${w.publication_year ? ` (${w.publication_year})` : ""}`).join("\n");
  const ppl = plan.people.slice(0, 8).map((p) => p.name).join(", ");
  console.log("\n===== PROPOSAL: post this text verbatim as a new top-level message in the work channel, mentioning the approver =====");
  console.log(
`Import proposal, plan ${fp}

${plan.works.length} works and ${plan.people.length} new researchers are ready for the map. Every check passed and the import was rehearsed in a rolled-back transaction.
${plan.people.length ? `\nNew researchers: ${ppl}${plan.people.length > 8 ? `, and ${plan.people.length - 8} more` : ""}\n` : ""}
Highest-cited works:
${top}${plan.works.length > 8 ? `\n…and ${plan.works.length - 8} more` : ""}

React ✅ or 👍 to import. ❌ rejects it. 🔍 sends it to the review queue: ${TEAM.home.admin_review_queue}`);
  console.log("===== END PROPOSAL =====");
  console.log("\nThen record it: npm run research -- proposed <event-id of that message>");
}

async function proposed() {
  const id = args[1];
  if (!id || !/^[0-9a-f]{64}$/.test(id)) fail("usage: proposed <64-hex event id of the proposal message>");
  const s = loadState();
  if (!s.proposal || s.proposal.status !== "draft") fail("there is no draft proposal to record. Run qa first.");
  s.proposal = { ...s.proposal, event_id: id, posted_at: new Date().toISOString(), status: "open" };
  saveState(s);
  console.log(`recorded: plan ${s.proposal.fingerprint.slice(0, FP_LEN)} is message ${id.slice(0, 12)}…, waiting for the approver.`);
}

async function decision() {
  const s = loadState();
  if (!s.proposal || s.proposal.status !== "open") fail("no open proposal.");
  const d = await readDecision(s.proposal);
  if (!d) { console.log("no decision yet: the approver has not reacted."); return; }
  console.log(`decision: ${d.decision} (reaction ${d.reactionId.slice(0, 12)}…)`);
  if (d.decision === "approve") { console.log("next: npm run research -- import"); return; }
  s.proposal = { ...s.proposal, status: d.decision === "reject" ? "rejected" : "sent_to_review", closed_at: new Date().toISOString(), reaction_id: d.reactionId };
  s.history.push(s.proposal);
  delete s.proposal;
  saveState(s);
  console.log(d.decision === "reject"
    ? "closed as rejected. Nothing was imported."
    : `closed and sent to review. Nothing was imported. Review queue: ${TEAM.home.admin_review_queue}`);
}

async function doImport() {
  lock();
  const s = loadState();
  if (!s.proposal || s.proposal.status !== "open") fail("no open proposal. Nothing imported.");
  const d = await readDecision(s.proposal);
  if (d?.decision !== "approve") fail(`the approver's latest reaction is ${d ? d.decision : "missing"}. Nothing imported.`);

  const plan = await currentPlan();
  if (plan.fingerprint !== s.proposal.fingerprint) {
    fail(`the plan changed since it was proposed (was ${s.proposal.fingerprint.slice(0, FP_LEN)}, now ${plan.fingerprint.slice(0, FP_LEN)}). Nothing imported. Run qa again and post a new proposal.`);
  }

  const r = await runScript("import-to-map.ts");
  if (r.code !== 0) fail(`import-to-map exited with ${r.code}. When it stops on an error it rolls its transaction back; read its output above before retrying.`);
  s.proposal = { ...s.proposal, status: "imported", closed_at: new Date().toISOString(), reaction_id: d.reactionId };
  s.history.push(s.proposal);
  delete s.proposal;
  saveState(s);

  const gate = await runScript("verify-relevance-gate.ts");
  console.log(gate.code === 0 ? "\nimported, and the relevance gate holds." : "\n[blocked] imported, but verify-relevance-gate now fails. Tell the approver.");
}

const commands: Record<string, () => Promise<void>> = {
  status, harvest, evidence, audit, "review-queue": reviewQueue, note, place, qa, proposed, decision, import: doImport,
};

const run = commands[cmd];
if (!run) {
  console.error(`commands: ${Object.keys(commands).join(", ")}`);
  process.exit(2);
}
run().catch((e) => fail(e?.message ?? String(e)));
