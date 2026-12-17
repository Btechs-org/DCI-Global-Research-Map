/** npm run test:research. The approval rules stand between an agent's proposal and the public map. */
import assert from "node:assert/strict";
import { bareEmoji, decide, deletedByAuthor, planFingerprint, quoteIsSupported } from "./research-approval";

const OWNER = "dc407cdbabb1cd6eadfbb7e1712a34f38cd80bf9a8f582c1e02578733468b6e8";
const OTHER = "5071dc16000000000000000000000000000000000000000000000000000030277".slice(0, 64);
const V = { approve: ["✅", "✔️", "☑️", "👍", "+"], reject: ["❌", "✖️", "👎", "-"], send_to_review: ["🔍", "🔎"] };
const r = (id: string, pubkey: string, content: string, created_at: number) => ({ id, pubkey, content, created_at });

let n = 0;
const t = (name: string, fn: () => void) => { fn(); n++; console.log(`  ✓ ${name}`); };

t("owner ✅ approves", () =>
  assert.equal(decide([r("a", OWNER, "✅", 10)], new Set(), [OWNER], V)?.decision, "approve"));

t("owner 👍 with a skin tone approves", () =>
  assert.equal(decide([r("a", OWNER, "👍🏽", 10)], new Set(), [OWNER], V)?.decision, "approve"));

t("✔ without the variation selector approves", () =>
  assert.equal(decide([r("a", OWNER, "✔", 10)], new Set(), [OWNER], V)?.decision, "approve"));

t("someone else's ✅ does nothing", () =>
  assert.equal(decide([r("a", OTHER, "✅", 10)], new Set(), [OWNER], V), null));

t("an unrelated emoji does nothing", () =>
  assert.equal(decide([r("a", OWNER, "🎉", 10)], new Set(), [OWNER], V), null));

t("the latest reaction wins", () => {
  assert.equal(decide([r("a", OWNER, "✅", 10), r("b", OWNER, "❌", 20)], new Set(), [OWNER], V)?.decision, "reject");
  assert.equal(decide([r("a", OWNER, "❌", 10), r("b", OWNER, "✅", 20)], new Set(), [OWNER], V)?.decision, "approve");
});

t("a removed approval no longer counts", () =>
  assert.equal(decide([r("a", OWNER, "✅", 10)], new Set(["a"]), [OWNER], V), null));

t("removing the later reaction restores the earlier one", () =>
  assert.equal(decide([r("a", OWNER, "❌", 10), r("b", OWNER, "✅", 20)], new Set(["b"]), [OWNER], V)?.decision, "reject"));

t("a simultaneous ✅ and ❌ never imports", () => {
  assert.equal(decide([r("a", OWNER, "✅", 10), r("b", OWNER, "❌", 10)], new Set(), [OWNER], V)?.decision, "reject");
  assert.equal(decide([r("b", OWNER, "❌", 10), r("a", OWNER, "✅", 10)], new Set(), [OWNER], V)?.decision, "reject");
});

t("🔍 sends to review", () =>
  assert.equal(decide([r("a", OWNER, "🔍", 10)], new Set(), [OWNER], V)?.decision, "review"));

t("bareEmoji strips selectors and skin tones only", () => {
  assert.equal(bareEmoji("👍🏿"), "👍");
  assert.equal(bareEmoji("✔️"), "✔");
  assert.equal(bareEmoji(" + "), "+");
});

t("fingerprint ignores order", () =>
  assert.equal(planFingerprint(["b", "a"], ["W2", "W1"]), planFingerprint(["a", "b"], ["W1", "W2"])));

t("fingerprint changes when one work is added", () =>
  assert.notEqual(planFingerprint(["a"], ["W1"]), planFingerprint(["a"], ["W1", "W2"])));

t("fingerprint distinguishes a person from a work", () =>
  assert.notEqual(planFingerprint(["X"], []), planFingerprint([], ["X"])));

const TITLE = "An Analysis of Anonymity in the Bitcoin System";
const ABS = "Anonymity in Bitcoin, a peer-to-peer electronic currency system, is a complicated issue.";

t("a verbatim quote from the abstract is supported", () =>
  assert.ok(quoteIsSupported("a peer-to-peer electronic currency system", TITLE, ABS)));

t("quotes survive case, spacing and curly quotes", () =>
  assert.ok(quoteIsSupported("“ANONYMITY  in the bitcoin   system”", TITLE, ABS)));

t("an invented quote is refused", () =>
  assert.ok(!quoteIsSupported("studies Lightning channel privacy", TITLE, ABS)));

t("a one-word quote proves nothing", () =>
  assert.ok(!quoteIsSupported("Bitcoin", TITLE, ABS)));

t("no abstract: only the title can be quoted", () => {
  assert.ok(quoteIsSupported("anonymity in the bitcoin system", TITLE, null));
  assert.ok(!quoteIsSupported("peer-to-peer electronic currency", TITLE, null));
});

t("only a reaction's own author can delete it", () => {
  const reactions = [{ id: "a", pubkey: OWNER }, { id: "b", pubkey: OWNER }];
  const del = (pubkey: string, id: string) => ({ pubkey, tags: [["e", id]] });
  assert.deepEqual([...deletedByAuthor(reactions, [del(OWNER, "a")])], ["a"]);
  assert.deepEqual([...deletedByAuthor(reactions, [del(OTHER, "b")])], []);
  assert.deepEqual([...deletedByAuthor(reactions, [del(OWNER, "z")])], []);
});

console.log(`\n${n} passed`);
