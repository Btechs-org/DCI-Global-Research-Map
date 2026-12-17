/**
 * The arrival sequence: one 0..1 timeline that lands the whole map. Land
 * stipples itself down out of a shell, borders draw in behind it, and the
 * markers burst out of the centre of the globe and swirl to their coordinates.
 *
 * The globe itself is not scaled: the arc meshes are added to the scene, not to
 * the globe, and would detach.
 */
import type { Basemap } from "./basemap";
import type { ProngLayer } from "./prongs";

export const INTRO_DURATION_MS = 6000;

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const inOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export interface IntroTargets {
  basemap: () => Basemap | null;
  prongs: () => ProngLayer | null;
}

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Jump straight to the landed state. Used for reduced motion and on cancel. */
export function settleNow(t: IntroTargets) {
  const bm = t.basemap();
  if (bm) { bm.setSettle(1); bm.setDotOpacity(1); bm.setBorderOpacity(1); }
  t.prongs()?.place(1);
}

/** Starts the sequence and returns a cancel function. Cancelling settles everything immediately. */
export function runIntro(
  t: IntroTargets,
  durationMs: number = INTRO_DURATION_MS,
): () => void {
  if (prefersReducedMotion()) {
    settleNow(t);
    return () => {};
  }

  let raf = 0;
  let cancelled = false;
  const t0 = performance.now();

  const frame = (now: number) => {
    if (cancelled) return;
    const p = clamp01((now - t0) / durationMs);

    const bm = t.basemap();
    if (bm) {
      // Dots fall first and are most of the way home before the outlines
      // appear, so the borders read as drawn onto land that already exists.
      const dots = clamp01((p - 0.06) / 0.34);
      bm.setSettle(inOutCubic(dots));
      bm.setDotOpacity(clamp01(dots * 1.6));
      bm.setBorderOpacity(clamp01((p - 0.26) / 0.26));
    }
    t.prongs()?.place(p);

    if (p >= 1) { settleNow(t); return; }
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);

  return () => {
    if (cancelled) return;
    cancelled = true;
    cancelAnimationFrame(raf);
    settleNow(t);
  };
}
