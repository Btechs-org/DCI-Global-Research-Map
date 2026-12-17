/**
 * The research agents' decisions that must be exactly right, kept free of
 * I/O so research-approval.test.ts can pin each one down.
 */
import { createHash } from "crypto";

export type Decision = "approve" | "reject" | "review";

export interface ApprovalVocabulary {
  approve: string[];
  reject: string[];
  send_to_review: string[];
}

export interface ReactionEvent {
  id: string;
  pubkey: string;
  content: string;
  created_at: number;
}

/** Strips variation selectors and skin tones, which vary between clients. */
export function bareEmoji(s: string): string {
  return s.trim().replace(/[\u{FE0E}\u{FE0F}\u{1F3FB}-\u{1F3FF}]/gu, "");
}

function decisionFor(content: string, v: ApprovalVocabulary): Decision | null {
  const e = bareEmoji(content);
  const has = (list: string[]) => list.some((x) => bareEmoji(x) === e);
  if (has(v.approve)) return "approve";
  if (has(v.reject)) return "reject";
  if (has(v.send_to_review)) return "review";
  return null;
}

/**
 * Reactions that their own author deleted (a kind 5 event naming them).
 * A deletion by anyone else does not count.
 */
export function deletedByAuthor(
  reactions: { id: string; pubkey: string }[],
  deletions: { pubkey: string; tags: string[][] }[],
): Set<string> {
  const author = new Map(reactions.map((r) => [r.id, r.pubkey]));
  const deleted = new Set<string>();
  for (const d of deletions) {
    for (const [name, id] of d.tags) if (name === "e" && author.get(id) === d.pubkey) deleted.add(id);
  }
  return deleted;
}

/**
 * The approver's latest reaction wins. Other people's reactions and deleted
 * ones are ignored. A tie on created_at goes to the more cautious decision.
 */
export function decide(
  reactions: ReactionEvent[],
  deletedIds: Set<string>,
  approvers: string[],
  vocab: ApprovalVocabulary,
): { decision: Decision; reactionId: string } | null {
  const caution: Record<Decision, number> = { reject: 0, review: 1, approve: 2 };
  let best: { decision: Decision; reactionId: string; at: number } | null = null;
  for (const r of reactions) {
    if (!approvers.includes(r.pubkey) || deletedIds.has(r.id)) continue;
    const d = decisionFor(r.content, vocab);
    if (!d) continue;
    if (!best || r.created_at > best.at || (r.created_at === best.at && caution[d] < caution[best.decision])) {
      best = { decision: d, reactionId: r.id, at: r.created_at };
    }
  }
  return best && { decision: best.decision, reactionId: best.reactionId };
}

/**
 * Identifies an import plan by who and what it would import, in any order.
 * If it differs between proposal and approval, the approver saw another plan.
 */
export function planFingerprint(people: string[], works: string[]): string {
  const body = JSON.stringify({ people: [...people].sort(), works: [...works].sort() });
  return createHash("sha256").update(body).digest("hex");
}

const squash = (s: string) => s.toLowerCase().replace(/\s+/g, " ").replace(/[“”]/g, '"').replace(/[‘’]/g, "'").trim();

/**
 * True when the quoted passage is in the title or abstract. Needs at least
 * 12 characters: "bitcoin" is in every candidate and proves nothing.
 */
export function quoteIsSupported(quote: string, title: string, abstract: string | null): boolean {
  const q = squash(quote.replace(/^["'“”‘’]+|["'“”‘’.…]+$/g, ""));
  if (q.length < 12) return false;
  return squash(`${title}\n${abstract ?? ""}`).includes(q);
}
