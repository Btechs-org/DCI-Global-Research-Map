/**
 * One definition of "this is clickable". `cursor-pointer` lives on the Button
 * base; these classes add the rest: a lift on press, a colour shift, and a
 * faint glow in the brand red.
 *
 * Pick by the button's variant:
 *
 *   CLICKABLE_OUTLINE   outline / ghost: tints toward primary
 *   CLICKABLE_SOLID     default (primary-filled): deepens, because tinting toward primary would hide the label
 *   CLICKABLE_DANGER    destructive: stays red, so a delete never looks like a confirm on hover
 *
 * The glow is a literal rgba matching EntityCard, not hsl(var(--primary)):
 * under Tailwind v4 the format of that variable is not safe to assume.
 */

const BASE = 'group cursor-pointer transition-all duration-150 active:scale-95';
const GLOW = 'hover:shadow-[0_0_12px_-6px_rgba(117,0,20,0.6)]';

export const CLICKABLE_OUTLINE =
  `${BASE} ${GLOW} hover:border-primary/60 hover:bg-primary/10 hover:text-primary`;

export const CLICKABLE_SOLID =
  `${BASE} ${GLOW} hover:bg-primary/85`;

export const CLICKABLE_DANGER =
  `${BASE} hover:shadow-[0_0_12px_-6px_rgba(180,30,30,0.6)] hover:bg-destructive/85`;

/** For raw <button>/<a> elements, which the Button base fix cannot reach. */
export const CLICKABLE_PLAIN =
  'cursor-pointer transition-colors hover:text-primary';
