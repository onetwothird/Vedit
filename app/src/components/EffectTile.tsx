import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { t } from "../i18n/t";
import { addEffect, needsSvg, NO_EFFECT } from "../preview/effects";
import { FxFilter } from "../preview/filters";

const W = 96, H = 60;
const LOOP = 1.2; // seconds an effect runs before it starts over
const REST: Record<string, number> = { push: 0.9, strobe: 0.03, flash: 0.12, punch: 0.08, pulse: 0.05, glitch: 0.05 }; // the moment that shows it best

/** An effect as a tile: a frame of the video with the effect on it, moving while you point at it. */
export default function EffectTile({ effect, frame, onPick }: { effect: string; frame?(width: number): ReactNode; onPick(): void }) {
  const id = `fx-${useId().replace(/:/g, "")}`;
  const [u, setU] = useState(REST[effect] ?? 0.2);
  const run = useRef(0);
  useEffect(() => () => cancelAnimationFrame(run.current), []);
  const start = () => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    cancelAnimationFrame(run.current);
    const t0 = performance.now();
    const step = (now: number) => {
      setU(((now - t0) / 1000) % LOOP);
      run.current = requestAnimationFrame(step);
    };
    run.current = requestAnimationFrame(step);
  };
  const stop = () => {
    cancelAnimationFrame(run.current);
    setU(REST[effect] ?? 0.2);
  };
  const k = addEffect(NO_EFFECT, effect, 0.8, u, LOOP);
  const name = t(`fx.${effect}`);
  return (
    <button type="button" className="fx-tile" aria-label={t("edit.fx.add", { name })} onPointerEnter={start} onPointerLeave={stop} onFocus={start} onBlur={stop} onClick={onPick}>
      <span className="fx-pic" aria-hidden="true">
        <span className="fx-move" style={{
          transform: `translate(${k.dx * W}px, ${k.dy * H}px) scale(${k.zoom})`,
          filter: [needsSvg(k) ? `url(#${id})` : "", k.blur ? `blur(${k.blur * W}px)` : ""].join(" ").trim() || undefined,
        }}>{frame?.(W + 12)}</span>
        {needsSvg(k) && <FxFilter id={id} fx={k} width={W} />}
        {k.edges > 0 && <span className="pv-vignette" />}
        {k.grain > 0 && <span className="pv-grain" style={{ opacity: k.grain, backgroundPosition: `${(u * 7919) % 160}px 0` }} />}
        {k.lines > 0 && <span className="pv-lines" style={{ opacity: k.lines }} />}
        {k.bars > 0 && <span className="pv-bars" style={{ borderWidth: `${k.bars * H}px 0` }} />}
      </span>
      <span className="fx-name">{name}</span>
    </button>
  );
}
