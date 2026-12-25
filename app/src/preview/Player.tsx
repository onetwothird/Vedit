import { useCallback, useEffect, useId, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import type { Aspect, ClipView, Overlay } from "../engine/types";
import { t } from "../i18n/t";
import { frameSize } from "../lib/frame";
import { getSafeZone, setSafeZone } from "../lib/prefs";
import CaptionOverlay from "./CaptionOverlay";
import InsertStage from "./InsertStage";
import OverlayLayer, { dueInsert, insertsOf, type Insert, type LayerDrag } from "./OverlayLayer";
import {
  advance, captionClock, clipFraming, cropStyle, exportOnly, fitPlace, locate, mirrored, outputLength, outputStart, safeZoneBands, shapesDiffer, speedOf,
  toOutputTime, viewRanges, type Range,
} from "./playback";
import { colorLook, type Look } from "../edit/looks";
import { playSound } from "../lib/sfx";
import { effectsAt, fadeAt, needsSvg } from "./effects";
import { FxFilter, LookPrimitives } from "./filters";
import { CUTS, cutInto, ON_TOP } from "./transitions";

export interface PlayerHandle {
  play(): void;
  pause(): void;
  /** Jump to `t` seconds of the edited clip. */
  seekOutput(t: number): void;
  /** Move by `delta` seconds of the edited clip (negative goes back). */
  skip(delta: number): void;
  /** Play if paused, else pause (what Space does). */
  toggle(): void;
}

export interface PlayerProps {
  view: ClipView;
  /** What the video element loads (see previewSrc). */
  src: string;
  /** The video could not be loaded from `src`: the website asks for a fresh link (see useMediaUrl). */
  onMediaError?: () => void;
  aspect: Aspect;
  /** The largest box the frame may fill. */
  fit?: { width: number; height: number };
  onTime?: (outT: number) => void;
  /** Layers can be picked and moved on the video. */
  drag?: LayerDrag;
  /** Drawn behind the video until it loads, and instead of it when it cannot be shown. */
  poster?: (frame: { width: number; height: number }) => ReactNode;
  ref?: Ref<PlayerHandle>;
}

const SKIP_SECONDS = 5;

function clock(s: number): string {
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, "0")}:${(s - m * 60).toFixed(1).padStart(4, "0")}`;
}

/** Keys typed into a field, or aimed at a control that uses them itself, are not ours. */
function ignoreKey(target: EventTarget | null, key: string): boolean {
  const el = target as HTMLElement | null;
  if (!el || !el.tagName) return false;
  if (["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) || el.isContentEditable) return true;
  if (el.closest?.("[contenteditable]:not([contenteditable=false])")) return true;
  if (el.closest?.("[role=tab],[role=slider],[role=radio],[role=listbox],[role=menu]")) return true;
  return key === " " && (el.tagName === "BUTTON" || el.tagName === "A"); // Space already presses a focused button
}

const Icon = ({ d, fill }: { d: string; fill?: boolean }) => (
  <svg viewBox="0 0 24 24" fill={fill ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
    <path d={d} />
  </svg>
);

export default function Player({ view, src, onMediaError, aspect, fit = { width: 360, height: 420 }, onTime, drag, poster, ref }: PlayerProps) {
  const video = useRef<HTMLVideoElement>(null);
  const blurBox = useRef<HTMLCanvasElement>(null);
  const inBox = useRef<HTMLDivElement>(null);
  const stillBox = useRef<HTMLCanvasElement>(null);
  const veilBox = useRef<HTMLDivElement>(null);
  const playCut = useRef<(idx: number) => void>(() => undefined);
  const paintBlur = useRef<() => void>(() => undefined);
  const ranges = useMemo(() => viewRanges(view), [view]);
  // overlays are saved in real source time; the mock plays a sample shifted by sample_offset
  const ovRanges = useMemo(() => {
    const off = view.sample_offset ?? 0;
    return off ? ranges.map((r): Range => (r.length > 2 ? [r[0] + off, r[1] + off, r[2]!] : [r[0] + off, r[1] + off])) : ranges;
  }, [ranges, view.sample_offset]);
  const rangesRef = useRef(ranges);
  rangesRef.current = ranges;
  const onTimeRef = useRef(onTime);
  onTimeRef.current = onTime;
  const total = outputLength(ranges);

  const outRef = useRef(0);
  const atEnd = useRef(false); // arrived at the end of the last range and already stopped there
  const idxRef = useRef(0); // the range being played; output time alone is ambiguous at a range boundary
  const [out, setOut] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(!src);
  const [safe, setSafe] = useState(getSafeZone);
  // inserts pause the main video, play full screen with their own sound, then let it continue (the export does the same)
  const inserts = useMemo(() => insertsOf((view.edl.overlays as Overlay[] | undefined) ?? [], ovRanges), [view.edl.overlays, ovRanges]);
  const played = useRef(new Set<string>());
  const [insertNow, setInsertNow] = useState<Insert | null>(null);
  const insertRef = useRef<Insert | null>(null);
  insertRef.current = insertNow;

  const publish = useCallback((o: number) => {
    const moved = Math.abs(o - outRef.current) >= 0.01;
    outRef.current = o;
    if (moved) setOut(o);
    onTimeRef.current?.(o);
  }, []);

  const seekOutput = useCallback((t: number) => {
    const v = video.current, R = rangesRef.current;
    if (!v || !R.length) return;
    const to = Math.min(Math.max(t, 0), outputLength(R));
    const { idx, srcT } = locate(R, to);
    idxRef.current = idx;
    atEnd.current = false;
    played.current.clear(); // after a jump, the inserts ahead play again
    v.playbackRate = speedOf(R[idx]);
    v.currentTime = srcT;
    outRef.current = to;
    setOut(to);
    onTimeRef.current?.(to);
  }, []);

  const finishInsert = useCallback(() => {
    if (!insertRef.current) return;
    insertRef.current = null;
    setInsertNow(null);
    video.current?.play()?.catch(() => undefined);
  }, []);

  const play = useCallback(() => {
    const v = video.current;
    if (!v || !rangesRef.current.length) return;
    if (insertRef.current) return finishInsert(); // Play during an insert skips ahead to the main video
    if (outRef.current >= outputLength(rangesRef.current) - 0.02) seekOutput(0);
    v.play()?.catch(() => undefined); // refused when the file will not play; the error handler shows why
  }, [seekOutput, finishInsert]);
  const pause = useCallback(() => video.current?.pause(), []);
  const toggle = useCallback(() => (video.current?.paused ?? true ? play() : pause()), [play, pause]);
  const skip = useCallback((d: number) => seekOutput(outRef.current + d), [seekOutput]);
  useImperativeHandle(ref, () => ({ play, pause, seekOutput, skip, toggle }), [play, pause, seekOutput, skip, toggle]);

  // the playhead reached an insert: pause the main video and show it
  useEffect(() => {
    if (!playing || insertRef.current) return;
    const due = dueInsert(inserts, played.current, out);
    if (!due) return;
    played.current.add(due.o.id ?? "");
    video.current?.pause();
    insertRef.current = due;
    setInsertNow(due);
  }, [out, playing, inserts]);

  // a new file starts over
  useEffect(() => {
    setReady(false);
    setFailed(!src);
    setSize(null);
  }, [src]);

  // the edit changed under a paused or playing preview: stay at the same output time on the new ranges
  useEffect(() => {
    if (ready) seekOutput(outRef.current);
  }, [ranges, ready, seekOutput]);

  // follow every presented frame: leave a range at its end for the start of the next one, stop after the last
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    const step = (srcT: number): boolean => {
      const R = rangesRef.current;
      if (v.seeking || !R.length) return false;
      if (idxRef.current >= R.length) idxRef.current = R.length - 1;
      const a = advance(R, idxRef.current, srcT);
      if (a.kind === "stay") publish(a.out);
      else if (a.kind === "jump") {
        if (!v.paused || v.ended) playCut.current(a.idx); // a piece that runs to the end of the file has already stopped it
        idxRef.current = a.idx;
        atEnd.current = false;
        v.playbackRate = speedOf(R[a.idx]);
        // a split that nothing was cut out at plays straight on: seeking there would only stutter
        if (Math.abs(a.srcT - v.currentTime) > 0.1 || v.ended) v.currentTime = a.srcT;
        publish(outputStart(R, a.idx));
        return true;
      } else {
        if (!atEnd.current) { // once per arrival: re-seeking on every presented frame would be an idle seek loop
          atEnd.current = true;
          v.pause();
          idxRef.current = R.length - 1;
          v.currentTime = R[R.length - 1][1];
        }
        publish(a.out);
      }
      return false;
    };
    const onEnded = () => {
      if (step(Infinity)) v.play()?.catch(() => undefined);
    };
    v.addEventListener("ended", onEnded);
    let stop = () => undefined as void;
    if ("requestVideoFrameCallback" in v) {
      let h = 0;
      const loop = (_now: number, meta: { mediaTime: number }) => {
        step(meta.mediaTime);
        paintBlur.current();
        h = v.requestVideoFrameCallback(loop);
      };
      h = v.requestVideoFrameCallback(loop);
      stop = () => v.cancelVideoFrameCallback(h);
    } else {
      let h = 0;
      const el: HTMLVideoElement = v;
      const loop = () => {
        if (!el.paused) step(el.currentTime);
        paintBlur.current();
        h = requestAnimationFrame(loop);
      };
      h = requestAnimationFrame(loop);
      stop = () => cancelAnimationFrame(h);
    }
    return () => {
      v.removeEventListener("ended", onEnded);
      stop();
    };
  }, [publish, src]);

  // the blurred copy behind a picture that does not fill the frame: the current frame, small, cut to the frame's shape
  const A = Number(aspect.split(":")[0]) / Number(aspect.split(":")[1]);
  const fitMode = (view.edl.fit as "crop" | "blur" | "pad" | undefined) ?? "crop";
  const blurred = fitMode === "blur" && size !== null && size.h > 0 && shapesDiffer(size.w / size.h, A);
  paintBlur.current = () => {
    const v = video.current;
    const c = blurBox.current;
    if (!blurred || !v || !c || v.readyState < 2) return;
    const { videoWidth: vw, videoHeight: vh } = v;
    const w = Math.min(vw, vh * A);
    const h = Math.min(vh, vw / A);
    c.getContext("2d")?.drawImage(v, (vw - w) / 2, (vh - h) / 2, w, h, 0, 0, c.width, c.height);
  };
  useEffect(() => paintBlur.current(), [blurred, ready, A]);
  // a cut with a transition: a still of the outgoing picture, drawn just as it was, leaves over the incoming one
  playCut.current = (idx) => {
    const cut = cutInto(view.edl, idx);
    const v = video.current, c = stillBox.current, box = inBox.current, g = c?.getContext("2d");
    if (!cut || !v || !c || !box || !g || v.readyState < 2 || typeof c.animate !== "function") return;
    c.width = fw;
    c.height = fh;
    const put = (el: HTMLVideoElement | HTMLCanvasElement) => {
      const cs = getComputedStyle(el);
      const [x, y, w, h] = [cs.left, cs.top, cs.width, cs.height].map((n) => parseFloat(n) || 0);
      g.save();
      if (el instanceof HTMLCanvasElement) g.filter = cs.filter.replace(/url\([^)]*\)/g, "").trim() || "none"; // its blur; the colour goes on the whole still
      if (cs.transform.startsWith("matrix(-1")) {
        g.translate(2 * x + w, 0);
        g.scale(-1, 1);
      }
      g.drawImage(el, x, y, w, h);
      g.restore();
    };
    if (blurred && blurBox.current) put(blurBox.current);
    put(v);
    const m = CUTS[cut.type];
    const timing = { duration: cut.duration * 1000, easing: "linear", fill: "none" } as const;
    c.hidden = false;
    c.style.zIndex = ON_TOP.has(cut.type) ? "0" : "1";
    c.style.filter = look.filter ? `url(#${filterId})` : "";
    box.style.zIndex = ON_TOP.has(cut.type) ? "1" : "0";
    const a = c.animate(m.out, timing);
    a.onfinish = a.oncancel = () => { c.hidden = true; };
    if (m.in) box.animate(m.in, timing);
    if (m.veil && veilBox.current) {
      veilBox.current.style.background = m.veil.color;
      veilBox.current.animate(m.veil.frames, timing);
    }
  };

  // Space plays and pauses, the arrows skip
  useEffect(() => {
    if (failed) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || ignoreKey(e.target, e.key)) return;
      if (e.key === " ") toggle();
      else if (e.key === "ArrowLeft") skip(-SKIP_SECONDS);
      else if (e.key === "ArrowRight") skip(SKIP_SECONDS);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [failed, toggle, skip]);

  const fw = Math.max(1, Math.floor(Math.min(fit.width, fit.height * A)));
  const fh = Math.max(1, Math.round(fw / A));
  const idx = locate(ranges, out).idx;
  const framing = clipFraming(view.edl.clips[idx]);
  const cropX = framing.cropX;
  const blurPx = (25 * fw) / frameSize(aspect, 1080)[0]; // as strong as the export's
  // the export's zoom for this clip when the engine sent it (punch-ins capped to stay sharp), else the edit's own
  const zoom = view.zooms?.length === view.edl.clips.length ? view.zooms[idx] ?? framing.zoom : framing.zoom;
  const placed = size ? cropStyle(aspect, size.w, size.h, cropX, zoom, framing.cropY, fitMode, fitPlace(view.edl)) : {};
  const flip = view.edl.clips[idx]?.flip === true;
  // a piece's own volume; the browser stops at full, the export can go louder
  const loud = view.edl.clips[idx]?.mute === true ? 0 : Math.min(1, Math.max(0, Number(view.edl.clips[idx]?.volume ?? 1)));
  useEffect(() => {
    if (video.current) video.current.volume = loud;
  }, [loud, ready]);
  const bands = safeZoneBands(aspect);
  const only = exportOnly(view.edl);
  const overlays = (view.edl.overlays as Overlay[] | undefined) ?? [];
  const fx = effectsAt(overlays, ovRanges, out);
  const fxId = `pv-fx-${useId().replace(/:/g, "")}`;
  const dark = fadeAt(view.edl.transition, out, total);
  // sounds start as the playhead passes them
  const heard = useRef(0);
  useEffect(() => {
    const from = heard.current;
    heard.current = out;
    if (!playing || out <= from || out - from > 0.5) return;
    for (const o of overlays) {
      const at = o.type === "sound" ? toOutputTime(ovRanges, o.at.t) : null;
      if (o.type === "sound" && at !== null && at > from - 1e-6 && at <= out) playSound(o.sound, o.volume ?? 0.8);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [out, playing]);
  const look = previewColor(view.edl.color);
  const filterId = `pv-color-${useId().replace(/:/g, "")}`;
  const shown = ready && !failed;

  return (
    <div className="pv" role="group" aria-label={t("player.label")}>
      <div className="pv-frame" style={{ width: fw, height: fh }}>
        {!shown && poster && <div className="pv-poster">{poster({ width: fw, height: fh })}</div>}
        <div className="pv-fx" ref={inBox} style={{
          transform: fx.zoom !== 1 || fx.dx || fx.dy ? `translate(${(fx.dx * fw).toFixed(2)}px, ${(fx.dy * fh).toFixed(2)}px) scale(${fx.zoom.toFixed(4)})` : undefined,
          filter: [needsSvg(fx) ? `url(#${fxId})` : "", fx.blur ? `blur(${(fx.blur * fw).toFixed(2)}px)` : ""].join(" ").trim() || undefined,
        }}>
        {blurred && !failed && (
          <canvas
            ref={blurBox} className="pv-blur" aria-hidden="true" width={90} height={Math.round(90 / A)}
            style={{ inset: -2 * blurPx, transform: flip ? "scaleX(-1)" : undefined, width: fw + 4 * blurPx, height: fh + 4 * blurPx,
              filter: `blur(${blurPx.toFixed(1)}px) brightness(0.86)${look.filter ? ` url(#${filterId})` : ""}` }}
          />
        )}
        {!failed && (
          <video
            ref={video}
            src={src}
            preload="auto"
            playsInline
            style={{
              ...(size ? (flip ? mirrored(placed, fitMode === "crop" || !shapesDiffer(size.w / size.h, A)) : placed) : { position: "absolute", inset: 0 }),
              opacity: shown ? 1 : 0,
              filter: look.filter ? `url(#${filterId})` : undefined,
            }}
            onLoadedMetadata={(e) => {
              setSize({ w: e.currentTarget.videoWidth, h: e.currentTarget.videoHeight });
              seekOutput(outRef.current);
            }}
            onLoadedData={() => setReady(true)}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onError={() => {
              setFailed(true);
              onMediaError?.();
            }}
          />
        )}
        </div>
        <canvas ref={stillBox} className="pv-still" aria-hidden="true" hidden />
        <div ref={veilBox} className="pv-veil" aria-hidden="true" />
        {needsSvg(fx) && <FxFilter id={fxId} fx={fx} width={fw} />}
        {look.filter && (
          <svg className="pv-filter" aria-hidden="true">
            <filter id={filterId} colorInterpolationFilters="sRGB">
              {look.look && <LookPrimitives look={look.look} />}
              <feComponentTransfer>
                {(["R", "G", "B"] as const).map((ch) => {
                  const F = `feFunc${ch}` as const;
                  return <F key={ch} type="linear" slope={look.contrast} intercept={0.5 - 0.5 * look.contrast + look.brightness} />;
                })}
              </feComponentTransfer>
              <feColorMatrix type="saturate" values={String(look.saturation)} />
            </filter>
          </svg>
        )}
        {shown && look.vignette && <div className="pv-vignette" aria-hidden="true" />}
        {shown && fx.edges > 0 && <div className="pv-vignette" aria-hidden="true" style={{ opacity: Math.min(1, 0.6 + fx.edges * 0.6) }} />}
        {shown && fx.grain > 0 && <div className="pv-grain" aria-hidden="true" style={{ opacity: Math.min(0.8, fx.grain), backgroundPosition: `${(out * 7919) % 160}px ${(out * 6101) % 160}px` }} />}
        {shown && fx.lines > 0 && <div className="pv-lines" aria-hidden="true" style={{ opacity: fx.lines }} />}
        {shown && fx.bars > 0 && <div className="pv-bars" aria-hidden="true" style={{ borderWidth: `${(fx.bars * fh).toFixed(1)}px 0` }} />}
        {shown && insertNow && <InsertStage key={insertNow.o.id} insert={insertNow} onDone={finishInsert} />}
        {shown && !insertNow && (
          <OverlayLayer overlays={overlays} ranges={ovRanges} out={out} frameWidth={fw} frameHeight={fh} playing={playing} drag={drag} />
        )}
        {shown && !insertNow && <CaptionOverlay track={view.captions} outT={captionClock(view.captions, out)} frameHeight={fh} />}
        {shown && dark > 0 && <div className="pv-dark" aria-hidden="true" style={{ opacity: dark }} />}
        {shown && safe && (
          <div className="pv-safe" aria-hidden="true">
            <i style={{ height: `${bands.top * 100}%` }} />
            <i style={{ height: `${bands.bottom * 100}%`, marginTop: "auto" }} />
          </div>
        )}
      </div>

      {failed && <p className="pv-error" role="status">{t("player.error")}</p>}

      <div className="pv-transport">
        <span className="pv-tc mono">{clock(out)} / {clock(total)}</span>
        <div className="pv-ctrls">
          <button type="button" className="pv-btn" aria-label={t("player.back")} title={t("player.back")} disabled={failed} onClick={() => skip(-SKIP_SECONDS)}>
            <Icon d="M11 17 6 12l5-5M18 17l-5-5 5-5" />
          </button>
          <button type="button" className="pv-btn pv-play" aria-label={playing ? t("player.pause") : t("player.play")} title={`${playing ? t("player.pause") : t("player.play")} (Space)`} disabled={failed} onClick={toggle}>
            {playing ? <Icon d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill /> : <Icon d="M7 4.5v15l13-7.5z" fill />}
          </button>
          <button type="button" className="pv-btn" aria-label={t("player.forward")} title={t("player.forward")} disabled={failed} onClick={() => skip(SKIP_SECONDS)}>
            <Icon d="m13 17 5-5-5-5M6 17l5-5-5-5" />
          </button>
        </div>
        <button
          type="button"
          className="pv-safe-toggle"
          aria-pressed={safe}
          disabled={failed}
          onClick={() => {
            setSafe(!safe);
            setSafeZone(!safe);
          }}
        >
          {t("player.safezone")}
        </button>
      </div>

      {(only.music || only.color || only.bumpers) && (
        <p className="pv-note">
          {(only.music || only.color) && t("player.note.look")}
          {(only.music || only.color) && only.bumpers && " "}
          {only.bumpers && t("player.note.bumpers")}
        </p>
      )}
    </div>
  );
}

/** The export's colour settings (ffmpeg eq: contrast around mid grey, brightness as an offset, then saturation) as the
    numbers the preview's SVG filter takes. */
export function previewColor(color: unknown): { look: Look | null; filter: boolean; brightness: number; contrast: number; saturation: number; vignette: boolean } {
  const c = (color && typeof color === "object" ? color : {}) as Record<string, unknown>;
  const n = (k: string, d: number) => (typeof c[k] === "number" ? (c[k] as number) : d);
  const brightness = n("brightness", 0), contrast = n("contrast", 1), saturation = n("saturation", 1);
  const look = colorLook(typeof c.filter === "string" ? c.filter : undefined, n("filter_strength", 1), n("warmth", 0));
  return { look, filter: look !== null || brightness !== 0 || contrast !== 1 || saturation !== 1, brightness, contrast, saturation, vignette: c.vignette === true };
}
