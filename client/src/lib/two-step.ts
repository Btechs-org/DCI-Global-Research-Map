/** The rules behind two-step sign-in, kept free of Supabase so they can be tested. */

/** What a signed-in session still owes: no second step set up, a code to enter, or done. */
export type TwoStepState = "none" | "needs-code" | "verified";

/**
 * Supabase reports the level a session has reached and the level it could reach.
 * `aal2` means a second step: reached once a code is entered, reachable once one is set up.
 */
export function twoStepState(level: { currentLevel: string | null; nextLevel: string | null } | null): TwoStepState {
  if (level?.currentLevel === "aal2") return "verified";
  if (level?.nextLevel === "aal2") return "needs-code";
  return "none";
}

/** What a signed-in page does next: open, ask for a code, or walk the account through setup. */
export function twoStepGate(state: TwoStepState, required: boolean): "open" | "code" | "setup" {
  if (state === "verified") return "open";
  if (state === "needs-code") return "code";
  return required ? "setup" : "open";
}

/** A typed or pasted code, reduced to its digits: authenticator apps show "123 456". */
export function cleanCode(input: string): string {
  return input.replace(/\D/g, "").slice(0, 6);
}

/**
 * Supabase hands back the QR picture as raw SVG behind a `data:` prefix. A `#`
 * in that SVG (a colour, say) would cut the address short in a browser, so the
 * SVG is percent-encoded before it goes into an image tag.
 */
export function qrSrc(qr: string): string {
  const prefix = "data:image/svg+xml;utf-8,";
  const svg = qr.startsWith(prefix) ? qr.slice(prefix.length) : qr;
  return prefix + encodeURIComponent(svg);
}
