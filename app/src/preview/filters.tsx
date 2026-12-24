import { matrixValues, type Look } from "../edit/looks";
import type { EffectLook } from "./effects";

const CH = ["R", "G", "B"] as const;
type Ch = (typeof CH)[number];

function Transfer({ of, ...rest }: { of(ch: number): Record<string, string | number>; in?: string; result?: string }) {
  return (
    <feComponentTransfer {...rest}>
      {CH.map((ch: Ch, i) => {
        const F = `feFunc${ch}` as const;
        return <F key={ch} {...of(i)} />;
      })}
    </feComponentTransfer>
  );
}

/** A colour filter as SVG: the matrix, then gain * in^power + lift per channel, as looks.py's ffmpeg filters do it. */
export function LookPrimitives({ look }: { look: Look }) {
  return (
    <>
      <feColorMatrix type="matrix" values={matrixValues(look)} />
      <Transfer of={(i) => ({ type: "gamma", amplitude: look.gain[i], exponent: look.power[i], offset: look.lift[i] })} />
    </>
  );
}

/** One colour filter on its own, for a tile. */
export function LookFilter({ id, look }: { id: string; look: Look }) {
  return (
    <svg className="pv-filter" aria-hidden="true">
      <filter id={id} colorInterpolationFilters="sRGB"><LookPrimitives look={look} /></filter>
    </svg>
  );
}

const only = (ch: number) => [0, 1, 2].map((r) => (r === ch ? [0, 1, 2].map((c) => (c === ch ? 1 : 0)) : [0, 0, 0]).concat(0, 0).join(" ")).join(" ") + " 0 0 0 1 0";

/** The effects that need the picture's own pixels: split colours, light, saturation, negative and glow. */
export function FxFilter({ id, fx, width }: { id: string; fx: EffectLook; width: number }) {
  const d = fx.split * width;
  return (
    <svg className="pv-filter" aria-hidden="true">
      <filter id={id} colorInterpolationFilters="sRGB" x="-5%" y="-5%" width="110%" height="110%">
        {d !== 0 && (
          <>
            <feColorMatrix in="SourceGraphic" type="matrix" values={only(0)} result="r" />
            <feOffset in="r" dx={-d} dy={0} result="r2" />
            <feColorMatrix in="SourceGraphic" type="matrix" values={only(1)} result="g" />
            <feOffset in="g" dx={0} dy={fx.green * width} result="g2" />
            <feColorMatrix in="SourceGraphic" type="matrix" values={only(2)} result="b" />
            <feOffset in="b" dx={d} dy={0} result="b2" />
            <feBlend in="r2" in2="g2" mode="screen" result="rg" />
            <feBlend in="rg" in2="b2" mode="screen" result="split" />
          </>
        )}
        {fx.saturation !== 1 && <feColorMatrix type="saturate" values={String(fx.saturation)} />}
        {(fx.light !== 0 || fx.negative) && (
          <Transfer of={() => ({ type: "linear", slope: fx.negative ? -1 : 1, intercept: (fx.negative ? 1 : 0) + fx.light })} />
        )}
        {fx.glow > 0 && (
          <>
            <feGaussianBlur in="SourceGraphic" stdDeviation={width * 0.02} result="soft" />
            <feBlend in="SourceGraphic" in2="soft" mode="screen" result="lit" />
            <feComposite in="SourceGraphic" in2="lit" operator="arithmetic" k1={0} k2={1 - fx.glow} k3={fx.glow} k4={0} />
          </>
        )}
      </filter>
    </svg>
  );
}
