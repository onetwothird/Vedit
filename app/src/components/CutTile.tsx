import { useEffect, useRef } from "react";
import { t } from "../i18n/t";
import { CUTS, ON_TOP } from "../preview/transitions";
import { tileStop } from "./controls";

const LENGTH = 700; // ms
const REST = 0.42;

/** A transition as a tile that plays it, from one flat scene to another, while you point at it. */
export default function CutTile({ type, on, onPick }: { type: string; on: boolean; onPick(): void }) {
  const from = useRef<HTMLSpanElement>(null), to = useRef<HTMLSpanElement>(null), veil = useRef<HTMLSpanElement>(null);
  const running = useRef<Animation[]>([]);
  /** Run the transition; with `at`, hold it there instead (0..1). */
  const run = (at?: number) => {
    const m = CUTS[type];
    if (!m || !from.current?.animate) return;
    running.current.forEach((a) => a.cancel());
    const timing = { duration: LENGTH, easing: "linear", fill: "both" } as const;
    if (m.veil && veil.current) veil.current.style.background = m.veil.color;
    running.current = [from.current.animate(m.out, timing), m.in && to.current?.animate(m.in, timing), m.veil && veil.current?.animate(m.veil.frames, timing)]
      .filter((a): a is Animation => !!a);
    if (at === undefined) running.current[0].onfinish = () => run(REST);
    else for (const a of running.current) {
      a.pause();
      a.currentTime = at * LENGTH;
    }
  };
  // at rest the tile is held part-way through, so it can be told from its neighbours without pointing at it
  useEffect(() => run(REST), [type]); // eslint-disable-line react-hooks/exhaustive-deps
  const play = () => {
    if (!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) run();
  };
  return (
    <button type="button" role="radio" aria-checked={on} tabIndex={tileStop(on)} className="fx-tile cut-tile" onPointerEnter={play} onFocus={play} onClick={() => { play(); onPick(); }}>
      <span className={`fx-pic${type === "none" ? " hard" : ""}`} aria-hidden="true">
        <span ref={to} className="cut-b" style={{ zIndex: ON_TOP.has(type) ? 1 : 0 }} />
        <span ref={from} className="cut-a" />
        <span ref={veil} className="cut-veil" />
      </span>
      <span className="fx-name">{t(`edit.tr.type.${type}`)}</span>
    </button>
  );
}
