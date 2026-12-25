import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { isTauri } from "../engine/client";
import { isWeb } from "../engine/flavor";
import type { Aspect, Edl, EdlClip, EditSection } from "../engine/types";
import { frameSize, parseAspect, RESOLUTIONS } from "../lib/frame";
import { OUTPUT_ASPECTS, TRANSITION_DURATION, TRANSITIONS, type Transition } from "../edit/timeline";
import { colorLook, FILTERS } from "../edit/looks";
import { change, isTimed, SPEEDS as PIECE_SPEEDS } from "../edit/pieces";
import { LookFilter } from "../preview/filters";
import { Choice, onOff, Slider, Tiles, tileStop } from "./controls";
import CutTile from "./CutTile";
import { BrollTool, EffectsTool, TextTool, type LayerToolProps } from "./LayerTools";
import { CAPTION_FONTS, DEFAULT_CAPTION_FONT, LOOK_KEYS, cssFont } from "../edit/captionFonts";
import { t } from "../i18n/t";
import { AUDIO_ACCEPT, baseName, pickAudioNative } from "../lib/native";
import { fitBox, fitPlace, shapesDiffer } from "../preview/playback";

export type InspectorTab = "transcript" | "captions" | "text" | "broll" | "effects" | "sound" | "framing" | "color" | "speed" | "transition";
export const TABS: InspectorTab[] = ["transcript", "captions", "text", "broll", "effects", "color", "transition", "speed", "sound", "framing"];

/* One icon per tool, drawn on the same 24px grid and stroke as the timeline's tools. */
const TOOL_ICON: Record<InspectorTab, string> = {
  transcript: "M5 6h14M5 10h14M5 14h9M5 18h6",
  captions: "M3 6h18v12H3zM7 11h3M7 14h6M13 11h4M15 14h2",
  text: "M5 7V5h14v2M12 5v14M9 19h6",
  broll: "M4 5h16v14H4zM4 16l5-5 4 4 2-2 5 5M15 9.5h.01",
  effects: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z",
  sound: "M4 10v4M8 7v10M12 4v16M16 8v8M20 11v2",
  framing: "M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3M9 8h6v8H9z",
  color: "M12 3a9 9 0 1 0 0 18c1.2 0 2-.8 2-1.8 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-1 .8-1.8 1.8-1.8H17a4 4 0 0 0 4-4C21 6.6 17 3 12 3zM7.5 11.5h.01M10 7.5h.01M15 7.5h.01",
  speed: "M12 14l4-5M4.9 19a9 9 0 1 1 14.2 0",
  transition: "M3 5h8v14H3zM13 5h8v14h-8zM9 12h6M13 9.5l2 2.5-2 2.5",
};

export interface InspectorProps {
  edl: Edl;
  tab: InspectorTab;
  onTab(tab: InspectorTab): void;
  /** The Transcript tab's content. */
  transcript: ReactNode;
  onPatch(section: EditSection, patch: Record<string, unknown>): void;
  /** The Text and B-roll tools' layers, playhead and clip bounds. */
  layers: LayerToolProps;
  /** The shape the clip is saved in, also switched above the preview. */
  aspect: Aspect;
  /** How far a zoom stays sharp on this video (ClipView.sharp_zoom). */
  sharpZoom?: number;
  /** [width, height] of the main video. */
  sourceSize?: [number, number];
  /** The piece picked on the timeline of a clip that is cut by time, or the cut before it (Transition). */
  piece?: number | null;
  /** Words are spoken in a clip that is cut by time (voice chat, a commentator), so it can have captions. */
  spoken?: boolean;
}

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (v && typeof v === "object" ? (v as Rec) : {});

const LOUDNESS: [lufs: number, key: string][] = [[-14, "social"], [-16, "podcast"], [-23, "quiet"]];
const DEFAULT_VOLUME = 0.18;

/** A colour input that saves when the picker closes, not on every colour it passes through. */
function Color({ label, value, onCommit }: { label: string; value: string; onCommit(v: string): void }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const latest = useRef({ value, onCommit });
  latest.current = { value, onCommit };
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    const onChange = () => {
      const v = el.value.toUpperCase();
      if (v !== latest.current.value.toUpperCase()) latest.current.onCommit(v);
    };
    el.addEventListener("change", onChange);
    return () => el.removeEventListener("change", onChange);
  }, []);
  return (
    <div className="ed-row">
      <label className="ed-label" htmlFor={id}>{label}</label>
      <span className="ed-slider">
        <span className="ed-value">{value.toUpperCase()}</span>
        <input id={id} ref={input} className="ed-color" type="color" defaultValue={value} key={value} />
      </span>
    </div>
  );
}

/** Caption fonts as tiles, each name drawn in its own font, so the choice is made by eye. */
function FontPicker({ value, onChange }: { value: string; onChange(v: string): void }) {
  const id = useId();
  return (
    <div className="ed-row ed-row-stack">
      <span className="ed-label" id={id}>{t("edit.cap.font")}</span>
      <div className="cap-fonts" role="radiogroup" aria-labelledby={id}>
        {CAPTION_FONTS.map((f) => (
          <label key={f.family} className="cap-font">
            <input type="radio" name={`cap-font-${id}`} checked={value === f.family} aria-label={f.family} onChange={() => onChange(f.family)} />
            <span title={f.family} style={{ fontFamily: cssFont(f.family), fontWeight: f.single ? 400 : 700 }}>{f.short ?? f.family}</span>
          </label>
        ))}
      </div>
    </div>
  );
}

/** "Words at a time" choices: short pops for animated styles, subtitle lines for Clean (its default, 10, is one). */
const wordChoices = (clean: boolean) => (clean ? [4, 6, 8, 10, 12, 16, 20] : [1, 2, 3, 4, 5, 6, 8]);

/** How far above the bottom the captions sit, as a share of the frame: a named height (scripts/captions.py _plan) or any number. */
function captionHeight(position: unknown, clean: boolean, aspect: string): number {
  if (typeof position === "number") return position;
  const lower = aspect === "9:16" || aspect === "4:5" ? 0.24 : 0.14;
  return { bottom: 0.07, lower, middle: 0.45 }[String(position ?? (clean ? "bottom" : "lower"))] ?? 0.14;
}

function Captions({ edl, onPatch }: Pick<InspectorProps, "edl" | "onPatch">) {
  const c = rec(edl.captions);
  const style = (c.style as string | undefined) ?? "pop";
  const clean = style === "clean";
  const box = style === "box";
  const patch = (p: Rec) => onPatch("captions", p);
  const pct = (v: unknown) => (typeof v === "number" ? v : 100);
  const changed = LOOK_KEYS.some((k) => c[k] !== undefined);
  return (
    <>
      <p className="hint">{t("edit.cap.hint")}</p>
      <Choice
        label={t("edit.cap.style")} name="cap-style" value={style} stack
        options={["pop", "box", "clean", "karaoke", "emoji"].map((s) => ({ value: s, label: t(`edit.cap.style.${s}`) }))}
        onChange={(v) => {
          // a word count only one style offers (3 for Pop, 10 for Clean) goes back to the new style's default
          const fits = c.max_words === undefined || wordChoices(v === "clean").includes(Number(c.max_words));
          patch(fits ? { style: v } : { style: v, max_words: null });
        }}
      />

      <h3 className="ed-sub">{t("edit.cap.group.text")}</h3>
      <FontPicker value={String(c.font ?? DEFAULT_CAPTION_FONT)} onChange={(v) => patch({ font: v })} />
      <Slider
        label={t("edit.cap.size")} value={pct(c.scale)} min={40} max={300} step={5}
        format={(v) => `${Math.round(v)}%`} onCommit={(v) => patch({ scale: v === 100 ? null : v })}
      />
      <Choice
        label={t("edit.cap.upper")} name="cap-upper" value={typeof c.uppercase === "boolean" ? c.uppercase : !clean}
        options={onOff(t("edit.cap.upper"))} onChange={(v) => patch({ uppercase: v })}
      />
      <Choice
        label={t("edit.cap.words")} hint={t("edit.cap.words.hint")} name="cap-words" value={Number(c.max_words ?? (clean ? 10 : 3))}
        options={wordChoices(clean).map((n) => ({ value: n, label: String(n) }))}
        onChange={(v) => patch({ max_words: v })}
      />

      <h3 className="ed-sub">{t("edit.cap.group.color")}</h3>
      <Color label={t("edit.cap.color")} value={String(c.color ?? "#FFFFFF")} onCommit={(v) => patch({ color: v })} />
      <Color label={t("edit.cap.highlight")} value={String(c.highlight ?? "#FFD400")} onCommit={(v) => patch({ highlight: v })} />
      <Slider
        label={box ? t("edit.cap.padding") : t("edit.cap.outline")} value={pct(c.outline_scale)} min={0} max={200} step={10}
        format={(v) => (v === 0 ? t("edit.off") : `${Math.round(v)}%`)} onCommit={(v) => patch({ outline_scale: v === 100 ? null : v })}
      />
      {!box && (
        <Color label={t("edit.cap.outline.color")} value={String(c.outline_color ?? "#000000")} onCommit={(v) => patch({ outline_color: v })} />
      )}
      {!box && (
        <Choice
          label={t("edit.cap.shadow")} name="cap-shadow" value={Number(c.shadow ?? 1) > 0}
          options={onOff(t("edit.cap.shadow"))} onChange={(v) => patch({ shadow: v ? 2 : 0 })}
        />
      )}
      {!clean && style !== "karaoke" && (
        <Choice
          label={t("edit.cap.bounce")} name="cap-bounce" value={Number(c.active_scale ?? 108) > 100}
          options={onOff(t("edit.cap.bounce"))} onChange={(v) => patch({ active_scale: v ? null : 100 })}
        />
      )}

      <h3 className="ed-sub">{t("edit.cap.group.place")}</h3>
      <Choice
        label={t("edit.cap.position")} name="cap-pos" value={String(c.position ?? (clean ? "bottom" : "lower"))}
        options={["lower", "middle", "bottom"].map((p) => ({ value: p, label: t(`edit.cap.position.${p}`) }))}
        onChange={(v) => patch({ position: v })}
      />
      <Slider
        label={t("edit.cap.height")} value={captionHeight(c.position, clean, String(rec(edl.output).aspect ?? "9:16"))} min={0.02} max={0.9} step={0.01}
        format={(v) => `${Math.round(v * 100)}%`} onCommit={(v) => patch({ position: Math.round(v * 100) / 100 })}
      />
      <Slider
        label={t("edit.cap.shift")} value={typeof c.shift === "number" ? c.shift : 0} min={-2} max={2} step={0.05}
        format={(v) => (Math.abs(v) < 0.025 ? t("edit.cap.shift.none") : t(v < 0 ? "edit.cap.shift.early" : "edit.cap.shift.late", { n: Math.abs(v).toFixed(2) }))}
        onCommit={(v) => patch({ shift: Math.abs(v) < 0.025 ? null : Math.round(v * 100) / 100 })}
      />
      <p className="ed-hint">{t("edit.cap.shift.hint")}</p>
      <Choice
        label={t("edit.cap.fillers")} name="cap-fill" value={c.hide_fillers !== false}
        options={onOff(t("edit.cap.fillers"))} onChange={(v) => patch({ hide_fillers: v })}
      />
      {changed && (
        <button type="button" className="secondary ed-reset" onClick={() => patch(Object.fromEntries(LOOK_KEYS.map((k) => [k, null])))}>
          {t("edit.cap.reset")}
        </button>
      )}
    </>
  );
}

const SHAPE_PLATFORMS: Record<string, string> = {
  "9:16": "edit.shape.916", "4:5": "edit.shape.45", "1:1": "edit.shape.11", "16:9": "edit.shape.169",
};

/** A custom shape: two whole numbers, saved when a valid pair is entered. */
function CustomShape({ aspect, onPatch }: { aspect: string; onPatch: InspectorProps["onPatch"] }) {
  const cur = parseAspect(aspect) ?? [9, 16];
  const [w, setW] = useState(String(cur[0]));
  const [h, setH] = useState(String(cur[1]));
  useEffect(() => {
    const p = parseAspect(aspect);
    if (p) { setW(String(p[0])); setH(String(p[1])); }
  }, [aspect]);
  const next = `${w}:${h}`;
  const ok = parseAspect(next) !== null;
  const commit = () => { if (ok && next !== aspect) onPatch("output", { aspect: next }); };
  return (
    <div className="ed-row ed-row-stack">
      <span className="ed-label">{t("edit.shape.custom.label")}</span>
      <span className="ed-custom">
        <input className="ed-input" inputMode="numeric" aria-label={t("edit.shape.custom.w")} value={w} maxLength={3}
          onChange={(e) => setW(e.target.value.replace(/\D/g, ""))} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()} />
        <span aria-hidden="true">:</span>
        <input className="ed-input" inputMode="numeric" aria-label={t("edit.shape.custom.h")} value={h} maxLength={3}
          onChange={(e) => setH(e.target.value.replace(/\D/g, ""))} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()} />
      </span>
      <p className={ok ? "ed-hint" : "ed-hint error"} role={ok ? undefined : "alert"}>
        {ok ? t("edit.shape.custom.hint") : t("edit.shape.custom.bad")}
      </p>
    </div>
  );
}

/** The size and place of a picture that keeps its shape inside the frame. A slider that would move nothing is left out. */
function FitControls({ edl, onPatch, aspect, sourceSize }: Pick<InspectorProps, "edl" | "onPatch" | "aspect" | "sourceSize">) {
  const place = fitPlace(edl);
  const [aw, ah] = parseAspect(aspect) ?? [9, 16];
  const [sw, sh] = sourceSize?.[0] && sourceSize[1] ? sourceSize : [16, 9];
  if (!shapesDiffer(sw / sh, aw / ah)) return null; // the video has the frame's shape already
  const box = fitBox(sw / sh, aw / ah, place);
  const percent = (v: number) => `${Math.round(v * 100)}%`;
  const cents = (v: number) => Math.round(v * 100) / 100;
  return (
    <>
      <Slider
        label={t("edit.frame.size")} value={place.size} min={0} max={1} step={0.01}
        format={(v) => (v < 0.005 ? t("edit.frame.size.whole") : v > 0.995 ? t("edit.frame.size.full") : percent(v))}
        onCommit={(v) => onPatch("framing", { fit_size: cents(v) })}
      />
      <p className="hint">{t("edit.frame.size.hint")}</p>
      {Math.abs(box.w - 1) > 0.01 && (
        <Slider label={t("edit.frame.x")} value={place.x} min={0} max={1} step={0.01} format={percent}
          onCommit={(v) => onPatch("framing", { fit_x: cents(v) })} />
      )}
      {Math.abs(box.h - 1) > 0.01 && (
        <Slider label={t("edit.frame.y")} value={place.y} min={0} max={1} step={0.01} format={percent}
          onCommit={(v) => onPatch("framing", { fit_y: cents(v) })} />
      )}
      {(place.size !== 0 || place.x !== 0.5 || place.y !== 0.5) && (
        <button type="button" className="secondary" onClick={() => onPatch("framing", { fit_size: null, fit_x: null, fit_y: null })}>
          {t("edit.frame.size.reset")}
        </button>
      )}
    </>
  );
}

function Framing({ edl, onPatch, aspect, sharpZoom = Infinity, sourceSize }: Pick<InspectorProps, "edl" | "onPatch" | "aspect" | "sharpZoom" | "sourceSize">) {
  const clip = rec(edl.clips[0]);
  const cx = clip.crop_x;
  const face = cx === "auto";
  const posX = typeof cx === "number" ? cx : 0.5;
  const posY = typeof clip.crop_y === "number" ? clip.crop_y : 0.5;
  const z = clip.zoom;
  const zoom = typeof z === "number" ? z : typeof rec(z).to === "number" ? (rec(z).to as number) : 1;
  const fit = (edl.fit as string | undefined) ?? "crop";
  const resolution = (rec(edl.output).resolution as string | undefined) ?? "auto";
  const preset = (OUTPUT_ASPECTS as readonly string[]).includes(aspect);
  const [custom, setCustom] = useState(!preset);
  const short = (RESOLUTIONS as readonly string[]).includes(resolution) ? parseInt(resolution, 10) : 1080;
  const [pw, ph] = frameSize(aspect, short);
  const moved = Math.abs(posX - 0.5) > 1e-3 || Math.abs(posY - 0.5) > 1e-3 || zoom !== 1;
  return (
    <>
      <Choice
        label={t("edit.shape")} name="shape" value={custom ? "custom" : aspect} stack
        options={[...OUTPUT_ASPECTS.map((a) => ({ value: a as string, label: a })), { value: "custom", label: t("edit.shape.custom") }]}
        hint={custom ? undefined : t(SHAPE_PLATFORMS[aspect] ?? "edit.shape.916")}
        onChange={(v) => {
          if (v === "custom") setCustom(true);
          else { setCustom(false); onPatch("output", { aspect: v }); }
        }}
      />
      {custom && <CustomShape aspect={aspect} onPatch={onPatch} />}
      <Choice
        label={t("edit.resolution")} name="resolution" value={resolution} stack
        options={[{ value: "auto", label: t("edit.resolution.auto") },
          ...RESOLUTIONS.map((r) => ({ value: r as string, label: r === "2160p" ? "4K" : r }))]}
        hint={t("edit.resolution.size", { w: pw, h: ph })}
        onChange={(v) => onPatch("output", { resolution: v === "auto" ? null : v })}
      />
      <Choice
        label={t("edit.frame.fit")} name="fit" value={fit} stack
        options={["crop", "blur", "pad"].map((f) => ({ value: f, label: t(`edit.frame.fit.${f}`) }))}
        hint={t(`edit.frame.fit.${fit}.hint`)}
        onChange={(v) => onPatch("framing", { fit: v })}
      />
      {fit !== "crop" && <FitControls edl={edl} onPatch={onPatch} aspect={aspect} sourceSize={sourceSize} />}
      {fit === "crop" && (
        <>
          <Choice
            label={t("edit.frame.face")} name="face" value={face} options={onOff(t("edit.frame.face"))}
            onChange={(v) => onPatch("framing", { crop_x: v ? "auto" : 0.5 })}
          />
          {!face && (
            <Slider
              label={t("edit.frame.x")} value={posX} min={0} max={1} step={0.01}
              format={(v) => `${Math.round(v * 100)}%`} onCommit={(v) => onPatch("framing", { crop_x: Math.round(v * 100) / 100 })}
            />
          )}
          <Slider
            label={t("edit.frame.y")} value={posY} min={0} max={1} step={0.01}
            format={(v) => `${Math.round(v * 100)}%`} onCommit={(v) => onPatch("framing", { crop_y: Math.round(v * 100) / 100 })}
          />
          <Slider
            label={t("edit.frame.zoom")} value={Math.min(5, Math.max(1, zoom))} min={1} max={5} step={0.01}
            format={(v) => `${v.toFixed(2)}×`} onCommit={(v) => onPatch("framing", { zoom: Math.round(v * 100) / 100 })}
          />
          <p className="hint">
            {sharpZoom < 1.02
              ? t("edit.frame.zoom.soft")
              : zoom > sharpZoom + 0.005
                ? t("edit.frame.zoom.over", { n: sharpZoom.toFixed(2) })
                : t("edit.frame.zoom.sharp", { n: sharpZoom.toFixed(2) })}
          </p>
          {(moved || face) && (
            <button type="button" className="secondary" onClick={() => onPatch("framing", { crop_x: 0.5, crop_y: 0.5, zoom: 1 })}>
              {t("edit.frame.reset")}
            </button>
          )}
        </>
      )}
    </>
  );
}

function Sound({ edl, onPatch }: Pick<InspectorProps, "edl" | "onPatch">) {
  const a = rec(edl.audio);
  const raw = a.music;
  const music = typeof raw === "string" ? { path: raw } : raw ? rec(raw) : null;
  const lufs = Number(a.target_lufs ?? -14);
  const file = useRef<HTMLInputElement>(null);
  const patch = (p: Rec) => onPatch("audio", p);
  const setMusic = (path: string) => patch({ music: { volume: DEFAULT_VOLUME, ...(music ?? {}), path, duck: true } });

  const [uploading, setUploading] = useState(false); // the website uploads the music file before using it
  const [uploadError, setUploadError] = useState<string | null>(null);

  async function pick() {
    if (isWeb()) {
      if (uploading) return;
      setUploadError(null);
      setUploading(true);
      try {
        const path = await pickAudioNative();
        if (path) setMusic(path);
      } catch (e) {
        setUploadError(e instanceof Error ? e.message : t("upload.failed"));
      } finally {
        setUploading(false);
      }
      return;
    }
    if (!isTauri()) return file.current?.click();
    const path = await pickAudioNative().catch(() => null);
    if (path) setMusic(path);
  }

  return (
    <>
      <Choice
        label={t("edit.sound.voice")} name="voice" value={a.voice_polish !== false}
        options={onOff(t("edit.sound.voice"))} onChange={(v) => patch({ voice_polish: v })}
      />
      <Choice
        label={t("edit.sound.noise")} name="noise" value={a.denoise === true}
        options={onOff(t("edit.sound.noise"))} onChange={(v) => patch({ denoise: v })}
      />
      <Choice
        label={t("edit.sound.loudness")} sub={t("edit.sound.loudness.value", { n: String(lufs).replace("-", "−") })} name="lufs" value={lufs}
        options={LOUDNESS.map(([v, k]) => ({ value: v, label: t(`edit.sound.loudness.${k}`) }))}
        onChange={(v) => patch({ target_lufs: v, normalize: true })}
      />
      <div className="ed-row">
        <span className="ed-label">
          {t("edit.sound.music")}
          {music && <span className="ed-file" title={String(music.path)}>{baseName(String(music.path))}</span>}
        </span>
        <span className="row">
          <button type="button" className="secondary" onClick={pick} disabled={uploading}>
            {music ? t("edit.sound.music.change") : t("edit.sound.music.add")}
          </button>
          {music && (
            <button type="button" className="secondary" onClick={() => patch({ music: null })}>{t("edit.sound.music.remove")}</button>
          )}
        </span>
        <input
          ref={file}
          type="file"
          accept={AUDIO_ACCEPT}
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => {
            const f = e.currentTarget.files?.[0];
            e.currentTarget.value = "";
            if (f) setMusic(f.name); // a browser only knows the name; the mock engine takes that
          }}
        />
      </div>
      {uploadError && <p className="error" role="alert">{uploadError}</p>}
      {music && (
        <>
          <Slider
            label={t("edit.sound.music.volume")} value={Number(music.volume ?? DEFAULT_VOLUME)} min={0} max={2} step={0.01}
            format={(v) => `${Math.round(v * 100)}%`} onCommit={(v) => patch({ music: { ...music, volume: Math.round(v * 100) / 100, duck: true } })}
          />
          <p className="hint">{t("edit.sound.music.duck")}</p>
        </>
      )}
    </>
  );
}

const COLOR_DEFAULT = { brightness: 0, contrast: 1, saturation: 1 };
type ColorKey = keyof typeof COLOR_DEFAULT;

/** Brightness, contrast and saturation (ffmpeg's eq filter on export, a CSS filter in the preview), sharpen and vignette. */
/** A colour filter on a frame of the video itself, so the choice is made by eye. */
function FilterTile({ name, on, frame, onPick }: { name: string | null; on: boolean; frame?(width: number): ReactNode; onPick(): void }) {
  const id = `look-${useId().replace(/:/g, "")}`;
  const look = name ? colorLook(name) : null;
  const label = t(`edit.filter.${name ?? "none"}`);
  return (
    <button type="button" role="radio" aria-checked={on} tabIndex={tileStop(on)} className="fx-tile" onClick={onPick}>
      <span className="fx-pic" aria-hidden="true">
        {look && <LookFilter id={id} look={look} />}
        <span className="fx-move" style={look ? { filter: `url(#${id})` } : undefined}>{frame?.(108)}</span>
      </span>
      <span className="fx-name">{label}</span>
    </button>
  );
}

function ColorTool({ edl, onPatch, frame }: Pick<InspectorProps, "edl" | "onPatch"> & { frame?(width: number): ReactNode }) {
  const c = rec(edl.color);
  const num = (k: ColorKey) => (typeof c[k] === "number" ? (c[k] as number) : COLOR_DEFAULT[k]);
  const patch = (p: Rec) => onPatch("color", p);
  // a value back at its default is removed, so a reset clip has no colour settings at all
  const set = (k: ColorKey, v: number) => patch({ [k]: Math.abs(v - COLOR_DEFAULT[k]) < 1e-6 ? null : Math.round(v * 100) / 100 });
  const pct = (v: number, base: number) => `${v - base >= 0 ? "+" : "\u2212"}${Math.round(Math.abs(v - base) * 100)}`;
  const KEYS = ["brightness", "contrast", "saturation", "warmth", "sharpen", "vignette", "filter", "filter_strength"];
  const changed = KEYS.some((k) => c[k] !== undefined);
  const filter = typeof c.filter === "string" && c.filter in FILTERS ? c.filter : null;
  const strength = typeof c.filter_strength === "number" ? c.filter_strength : 1;
  const warmth = typeof c.warmth === "number" ? c.warmth : 0;
  return (
    <>
      <Tiles className="look-grid" label={t("edit.color.filters")}>
        {[null, ...Object.keys(FILTERS)].map((f) => (
          <FilterTile key={f ?? "none"} name={f} on={filter === f} frame={frame} onPick={() => patch({ filter: f, ...(f ? {} : { filter_strength: null }) })} />
        ))}
      </Tiles>
      {filter && (
        <Slider label={t("edit.color.strength")} value={strength} min={0.1} max={1} step={0.05} format={(v) => `${Math.round(v * 100)}%`}
          onCommit={(v) => patch({ filter_strength: v >= 0.999 ? null : Math.round(v * 100) / 100 })} />
      )}
      <h3 className="ed-sub">{t("edit.color.adjust")}</h3>
      <Slider label={t("edit.color.brightness")} value={num("brightness")} min={-0.5} max={0.5} step={0.01} format={(v) => pct(v, 0)} onCommit={(v) => set("brightness", v)} />
      <Slider label={t("edit.color.contrast")} value={num("contrast")} min={0.3} max={2} step={0.01} format={(v) => pct(v, 1)} onCommit={(v) => set("contrast", v)} />
      <Slider label={t("edit.color.saturation")} value={num("saturation")} min={0} max={3} step={0.01} format={(v) => pct(v, 1)} onCommit={(v) => set("saturation", v)} />
      <Slider label={t("edit.color.warmth")} value={warmth} min={-1} max={1} step={0.05} format={(v) => pct(v, 0)} onCommit={(v) => patch({ warmth: Math.abs(v) < 0.01 ? null : Math.round(v * 100) / 100 })} />
      <Choice label={t("edit.color.sharpen")} name="sharpen" value={c.sharpen === true} options={onOff(t("edit.color.sharpen"))} onChange={(v) => patch({ sharpen: v || null })} />
      <Choice label={t("edit.color.vignette")} name="vignette" value={c.vignette === true} options={onOff(t("edit.color.vignette"))} onChange={(v) => patch({ vignette: v || null })} />
      <div className="ed-row">
        <span className="hint">{t("edit.color.hint")}</span>
        <button type="button" className="secondary" disabled={!changed} onClick={() => patch(Object.fromEntries(KEYS.map((k) => [k, null])))}>
          {t("edit.color.reset")}
        </button>
      </div>
    </>
  );
}

const SPEEDS = [0.1, 0.25, 0.5, 0.75, 1, 1.1, 1.25, 1.5, 2, 3, 4, 8, 16];
const times = (v: number) => ({ value: v, label: `${v}\u00d7` });

/** How fast the clip plays. Speech keeps its pitch; captions and layers follow. A clip cut by time can have a speed of its
    own on every piece, and pieces can be mirrored or muted. */
function SpeedTool({ edl, onPatch, piece = null }: Pick<InspectorProps, "edl" | "onPatch" | "piece">) {
  if (isTimed(edl)) return <PieceTool edl={edl} onPatch={onPatch} piece={piece} />;
  const speed = Number(rec(edl.clips[0]).speed ?? 1);
  return (
    <>
      <Choice
        label={t("edit.speed")} name="speed" value={SPEEDS.includes(speed) ? speed : 1} stack options={SPEEDS.map(times)}
        onChange={(v) => onPatch("framing", { speed: v === 1 ? null : v })}
      />
      <p className="hint">{t("edit.speed.hint")}</p>
    </>
  );
}

function PieceTool({ edl, onPatch, piece = null }: Pick<InspectorProps, "edl" | "onPatch" | "piece">) {
  const one = piece !== null && piece < edl.clips.length ? piece : null;
  const c = rec(edl.clips[one ?? 0]);
  const set = (p: Rec) => onPatch("clips", { items: change(edl.clips as EdlClip[], one, p) });
  const speed = Number(c.speed ?? 1);
  const volume = c.mute === true ? 0 : Number(c.volume ?? 1);
  return (
    <>
      <p className="ed-scope">{edl.clips.length > 1 ? (one === null ? t("edit.piece.all") : t("edit.piece.one", { n: one + 1 })) : t("edit.piece.whole")}</p>
      <Choice label={t("edit.speed")} name="speed" value={speed} stack options={PIECE_SPEEDS.map(times)} onChange={(v) => set({ speed: v === 1 ? null : v })} />
      <p className="hint">{t("edit.speed.slow")}</p>
      <Slider label={t("edit.piece.volume")} value={volume} min={0} max={4} step={0.05} format={(v) => `${Math.round(v * 100)}%`}
        onCommit={(v) => set({ mute: null, volume: Math.abs(v - 1) < 0.01 ? null : Math.round(v * 100) / 100 })} />
      <Choice label={t("edit.piece.flip")} name="flip" value={c.flip === true} options={onOff(t("edit.piece.flip"))} onChange={(v) => set({ flip: v || null })} />
    </>
  );
}

const TRANSITION_LENGTHS = [0.2, 0.4, 0.6, 0.8, 1, 1.5, 2, 3];
const FADES = [0, 0.5, 1, 2, 3, 5, 10];

/** The effect where one kept piece of the clip meets the next, and fades at the clip's two ends. It is centred on each cut, so
    the clip keeps its length and its sound. A clip cut by time can have a different one on every cut. */
function TransitionTool({ edl, onPatch, piece = null }: Pick<InspectorProps, "edl" | "onPatch" | "piece">) {
  const all = rec(edl.transition);
  const cut = isTimed(edl) && piece !== null && piece > 0 && piece < edl.clips.length ? piece : null;
  const own = cut !== null ? rec(edl.clips[cut].transition) : {};
  const tr = own.type ? own : all;
  const type: Transition = TRANSITIONS.includes(String(tr.type)) ? String(tr.type) : "none";
  const length = typeof tr.duration === "number" ? tr.duration : TRANSITION_DURATION;
  const items = edl.clips as EdlClip[];
  const set = (kind: string, duration: number) => {
    if (cut !== null) onPatch("clips", { items: change(items, cut, { transition: { type: kind, duration } }) });
    else {
      onPatch("transition", { type: kind === "none" ? null : kind, ...(all.duration !== undefined || duration !== TRANSITION_DURATION ? { duration } : {}) });
      if (items.some((c) => c.transition !== undefined)) onPatch("clips", { items: change(items, null, { transition: null }) });
    }
  };
  const scope = cut !== null ? t("edit.tr.one", { n: cut }) : t(isTimed(edl) && items.length < 2 ? "edit.tr.nocuts" : "edit.tr.all");
  return (
    <>
      <p className="ed-scope">{scope}</p>
      <Tiles className="look-grid" label={t("edit.tr.type")}>
        {TRANSITIONS.map((v) => <CutTile key={v} type={v} on={type === v} onPick={() => set(v, length)} />)}
      </Tiles>
      {type !== "none" && (
        <Choice
          label={t("edit.tr.length")} name="transition-length" value={length} stack
          options={TRANSITION_LENGTHS.map((v) => ({ value: v, label: t("edit.tr.length.value", { n: v }) }))}
          onChange={(v) => set(type, v)}
        />
      )}
      <p className="hint">{t(type === "none" ? "edit.tr.hint.none" : "edit.tr.hint")}</p>
      <h3 className="ed-sub">{t("edit.tr.ends")}</h3>
      {(["fade_in", "fade_out"] as const).map((k) => (
        <Choice key={k} label={t(`edit.tr.${k}`)} name={k} value={Number(all[k] ?? 0)}
          options={FADES.map((v) => ({ value: v, label: v ? t("edit.tr.length.value", { n: v }) : t("edit.off") }))}
          onChange={(v) => onPatch("transition", { [k]: v || null })} />
      ))}
    </>
  );
}

/** The right pane: one rail with every tool (transcript, captions, text, b-roll, sound, framing, colour, speed, transition) and
    the chosen tool's settings. Every setting is one `patch` op on the clip. */
export default function Inspector({ edl, tab, onTab, transcript, onPatch, layers, aspect, sharpZoom, sourceSize, piece = null, spoken = true }: InspectorProps) {
  const tabList = isTimed(edl) && !spoken ? TABS.filter((k) => k !== "transcript" && k !== "captions") : TABS; // nothing is said in it
  const id = useId();
  const tabs = useRef(new Map<InspectorTab, HTMLButtonElement>());

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    const d = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const next = tabList[(tabList.indexOf(tab) + d + tabList.length) % tabList.length];
    onTab(next);
    tabs.current.get(next)?.focus();
  }

  return (
    <aside className="ed-insp" aria-label={t("edit.tabs")}>
      <div className="ed-rail" role="tablist" aria-label={t("edit.tabs")} aria-orientation="vertical" onKeyDown={onKey}>
        {tabList.map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            id={`${id}-${k}-tab`}
            className="ed-tool"
            aria-selected={tab === k}
            aria-controls={`${id}-${k}`}
            tabIndex={tab === k ? 0 : -1}
            ref={(el) => {
              if (el) tabs.current.set(k, el);
              else tabs.current.delete(k);
            }}
            onClick={() => onTab(k)}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d={TOOL_ICON[k]} />
            </svg>
            <span>{t(`edit.tab.${k}`)}</span>
          </button>
        ))}
      </div>
      <div className="ed-panes">
        {tabList.map((k) => (
          <div
            key={k}
            role="tabpanel"
            id={`${id}-${k}`}
            aria-labelledby={`${id}-${k}-tab`}
            className={`ed-panel${k === "transcript" ? " tx-panel" : ""}`}
            hidden={tab !== k}
          >
            {k !== "transcript" && <h2 className="ed-panel-title">{t(`edit.tab.${k}`)}</h2>}
            {k === "transcript" && transcript}
            {k === "captions" && <Captions edl={edl} onPatch={onPatch} />}
            {k === "text" && <TextTool {...layers} />}
            {k === "broll" && <BrollTool {...layers} />}
            {k === "effects" && <EffectsTool {...layers} />}
            {k === "sound" && <Sound edl={edl} onPatch={onPatch} />}
            {k === "framing" && <Framing edl={edl} onPatch={onPatch} aspect={aspect} sharpZoom={sharpZoom} sourceSize={sourceSize} />}
            {k === "color" && <ColorTool edl={edl} onPatch={onPatch} frame={layers.frame} />}
            {k === "speed" && <SpeedTool edl={edl} onPatch={onPatch} piece={piece} />}
            {k === "transition" && <TransitionTool edl={edl} onPatch={onPatch} piece={piece} />}
          </div>
        ))}
      </div>
    </aside>
  );
}
