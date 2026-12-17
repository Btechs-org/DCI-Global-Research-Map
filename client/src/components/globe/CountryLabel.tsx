import { forwardRef, useRef } from "react";

interface Props {
  /** Null hides the label. */
  name: string | null;
  /** A second line, such as "6 organizations · 9 researchers". */
  detail?: string;
  /** Sit above the legend instead of following the pointer (touch screens). */
  docked?: boolean;
}

/**
 * The hovered country's name, shared by the globe and the flat map. The
 * parent moves it with placeLabel, not props, so a pointer move does not
 * re-render the map.
 */
export const CountryLabel = forwardRef<HTMLDivElement, Props>(function CountryLabel(
  { name, detail, docked = false },
  ref,
) {
  // Keep the last text while fading out, so the box does not collapse first.
  const last = useRef({ name: "", detail: "" });
  if (name) last.current = { name, detail: detail ?? "" };
  const text = last.current;

  return (
    <div
      ref={ref}
      aria-hidden={!name}
      className={
        "pointer-events-none absolute z-[900] rounded-sm border border-cyan-500/30 " +
        "bg-[#02000a]/90 px-2.5 py-1.5 shadow-lg backdrop-blur-md transition-opacity duration-150 " +
        (docked ? "bottom-20 left-1/2 -translate-x-1/2" : "left-0 top-0")
      }
      style={{ opacity: name ? 1 : 0 }}
    >
      <div className="whitespace-nowrap text-[10px] font-semibold uppercase leading-4 tracking-[0.18em] text-white">
        {text.name}
      </div>
      {text.detail ? (
        <div className="whitespace-nowrap font-mono text-[10px] leading-4 text-cyan-300/80">
          {text.detail}
        </div>
      ) : null}
    </div>
  );
});

/**
 * Puts the label beside a pointer at (x, y), measured from the label's
 * positioned parent, flipping sides at the right and bottom edges.
 */
export function placeLabel(el: HTMLElement | null, x: number, y: number) {
  const parent = el?.offsetParent as HTMLElement | null;
  if (!el || !parent) return;
  const gap = 14;
  const left = x + gap + el.offsetWidth > parent.clientWidth ? x - gap - el.offsetWidth : x + gap;
  const top = y + gap + el.offsetHeight > parent.clientHeight ? y - gap - el.offsetHeight : y + gap;
  el.style.transform = `translate(${Math.max(0, Math.round(left))}px, ${Math.max(0, Math.round(top))}px)`;
}
