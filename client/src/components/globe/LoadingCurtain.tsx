/**
 * The curtain that covers the globe until its geometry is decoded and the first
 * frame is drawn, then hands over to the arrival sequence. Every number on it
 * is counted from the data that has just loaded.
 */
interface Stat {
  value: number;
  label: string;
}

interface Props {
  stats: Stat[];
  /** 0..1 */
  progress: number;
  message: string;
  /** True once the map is ready; the curtain fades and stops taking clicks. */
  leaving: boolean;
}

export function LoadingCurtain({ stats, progress, message, leaving }: Props) {
  return (
    <div
      aria-hidden={leaving}
      className={[
        "absolute inset-0 z-30 grid place-content-center justify-items-center",
        "transition-opacity duration-500",
        leaving ? "opacity-0 pointer-events-none" : "opacity-100",
      ].join(" ")}
      style={{ backgroundColor: "#060a0f" }}
    >
      <h2
        className="m-0 mb-[18px] text-center font-semibold tracking-[0.01em]"
        style={{ color: "#eaf2f8", fontSize: "clamp(17px, 2.6vw, 23px)" }}
      >
        DCI <span style={{ color: "#5d9fd4" }}>Global Research Map</span>
      </h2>

      <ul className="m-0 mb-5 flex list-none flex-wrap justify-center gap-y-0 gap-x-[26px] p-0">
        {stats.map(s => (
          <li key={s.label} className="text-center">
            <b
              className="block font-mono text-[21px] font-medium leading-[1.2] tabular-nums"
              style={{ color: "#eaf2f8" }}
            >
              {s.value.toLocaleString()}
            </b>
            <span
              className="block font-mono text-[9.5px] uppercase tracking-[0.14em]"
              style={{ color: "#6b8aa5" }}
            >
              {s.label}
            </span>
          </li>
        ))}
      </ul>

      <div
        className="h-[2px] w-[min(260px,70vw)] overflow-hidden"
        style={{ backgroundColor: "#16283a" }}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(progress * 100)}
      >
        <div
          className="h-full transition-[width] duration-300"
          style={{ width: `${Math.round(progress * 100)}%`, backgroundColor: "#5d9fd4" }}
        />
      </div>

      <p
        className="mt-3 mb-0 text-center font-mono text-[10px] uppercase tracking-[0.16em]"
        style={{ color: "#5d9fd4" }}
      >
        {message}
      </p>
      <p
        className="mt-[26px] mb-0 text-center font-mono text-[10px] tracking-[0.1em]"
        style={{ color: "#4a637a" }}
      >
        Built, maintained and designed by Btechs
      </p>
    </div>
  );
}
