import { useEffect, useRef, type CSSProperties } from "react";
import type { Overlay } from "../engine/types";
import { cssFont } from "../edit/captionFonts";
import { ANIM_TIME } from "../edit/looks";
import { isMedia } from "../edit/overlays";
import { overlayUrl } from "../lib/overlayMedia";
import { useMediaUrl } from "../lib/useMediaUrl";
import { outputLength, outputStart, toOutputTime, type Range } from "./playback";

/** Where an overlay starts in output time, or null when its moment was cut (the export skips it too). */
export function overlayStart(ranges: Range[], o: Overlay): number | null {
  return toOutputTime(ranges, o.at.t);
}

export type Insert = { o: Extract<Overlay, { type: "image" | "video" }>; at: number };

const isInsert = (o: Overlay): o is Insert["o"] => isMedia(o) && o.mode === "insert";

/** The inserts in output order, each with the output second where the main video pauses for it. One anchored in a
    cut stretch waits for the next kept moment (after the last, the end), as the export does. */
export function insertsOf(overlays: readonly Overlay[], ranges: Range[]): Insert[] {
  const list: Insert[] = [];
  for (const o of overlays) {
    if (!isInsert(o)) continue;
    let at = overlayStart(ranges, o);
    if (at === null) {
      const next = ranges.findIndex((r) => r[0] >= o.at.t);
      at = next >= 0 ? outputStart(ranges, next) : outputLength(ranges);
    }
    list.push({ o, at });
  }
  return list.sort((a, b) => a.at - b.at);
}

/** The insert the playhead has just reached and that has not played in this run, if any. Landing well past one
    (a seek) does not fire it late. */
export function dueInsert(list: Insert[], played: ReadonlySet<string>, out: number): Insert | null {
  return list.find((x) => !played.has(x.o.id ?? "") && out >= x.at - 0.02 && out < x.at + 0.4) ?? null;
}

/** The overlays showing at output time `out`, in the order the export stacks them: b-roll first, text on top. */
export function activeOverlays(overlays: readonly Overlay[], ranges: Range[], out: number): { o: Overlay; since: number }[] {
  const on = overlays
    .map((o) => ({ o, at: overlayStart(ranges, o) }))
    .filter((x): x is { o: Overlay; at: number } => x.at !== null && out >= x.at && out < x.at + x.o.duration && !isInsert(x.o))
    .map(({ o, at }) => ({ o, since: out - at }));
  return [...on.filter((x) => isMedia(x.o)), ...on.filter((x) => x.o.type === "text")]; // effects and sounds draw nothing here
}

/** Text and b-roll drawn over the preview frame, matching what the export draws. */
const FADE = 0.25; // seconds b-roll fades in and out (render.py's default "fade")

/** How visible b-roll is `since` seconds into its `duration`: the export's fade in and out. */
export function brollOpacity(since: number, duration: number, fade = FADE): number {
  if (fade <= 0) return 1;
  return Math.max(0, Math.min(1, since / fade, (duration - since) / fade));
}

type TextLayer = Extract<Overlay, { type: "text" }>;

function textStyle(o: TextLayer, frameHeight: number): CSSProperties {
  const heavy = !o.font || o.font === "Poppins";
  return {
    fontSize: Math.max(10, frameHeight * 0.05 * (o.size ?? 1)), color: o.color ?? "#fff",
    ...(o.font ? { fontFamily: cssFont(o.font), fontWeight: heavy || o.font.startsWith("Montserrat") ? 800 : 400 } : {}),
  };
}

/** How a text comes in and goes, `since` seconds into it: the export's drawtext expressions. */
export function textMotion(o: TextLayer, since: number, frameHeight: number): CSSProperties {
  if (o.anim === "blink") return { opacity: since % 0.8 < 0.5 ? 1 : 0 };
  if (o.anim !== "fade" && o.anim !== "rise" && o.anim !== "drop") return {};
  const opacity = Math.min(1, Math.max(0, Math.min(since, o.duration - since) / ANIM_TIME));
  const move = (o.anim === "rise" ? 1 : o.anim === "drop" ? -1 : 0) * 0.04 * frameHeight * (1 - Math.min(1, Math.max(0, since / ANIM_TIME))) ** 2;
  return { opacity, transform: move ? `translateY(${move.toFixed(1)}px)` : undefined };
}

export default function OverlayLayer({ overlays, ranges, out, frameWidth, frameHeight, playing }: {
  overlays: readonly Overlay[];
  ranges: Range[];
  out: number;
  frameWidth: number;
  frameHeight: number;
  playing: boolean;
}) {
  const shown = activeOverlays(overlays, ranges, out);
  if (!shown.length) return null;
  return (
    <div className="pv-ov" aria-hidden="true" style={{ "--m": `${Math.round(frameWidth * 0.04)}px` } as CSSProperties}>
      {shown.map(({ o, since }, i) =>
        o.type === "text" ? (
          <p key={o.id ?? i} className={`pv-ov-text ${o.position}`} style={textStyle(o, frameHeight)}>
            <span className={o.box === false ? "outline" : undefined} style={textMotion(o, since, frameHeight)}>{o.text}</span>
          </p>
        ) : isMedia(o) && (
          <Broll key={o.id ?? i} o={o} since={since} playing={playing} />
        ),
      )}
    </div>
  );
}

function Broll({ o, since, playing }: { o: Extract<Overlay, { type: "image" | "video" }>; since: number; playing: boolean }) {
  const { url, onError } = useMediaUrl(() => overlayUrl(o.path)); // a fresh link when the website's token changes
  const video = useRef<HTMLVideoElement>(null);
  const cls = `pv-ov-media ${o.mode === "pip" ? `pip ${o.position ?? "top-right"}` : "full"}`;
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    const want = (o.src_in ?? 0) + since;
    if (Math.abs(v.currentTime - want) > 0.3) v.currentTime = want;
    if (playing) v.play().catch(() => undefined);
    else v.pause();
  }, [since, playing, o.src_in]);
  const style = { opacity: brollOpacity(since, o.duration) };
  if (!url) return <div className={`${cls} missing`} style={style}><span>{o.path.split(/[\\/]/).pop()}</span></div>;
  return o.type === "image" ? (
    <img className={cls} src={url} alt="" style={style} onError={onError} />
  ) : (
    <video ref={video} className={cls} src={url} muted playsInline preload="auto" style={style} onError={onError} />
  );
}
