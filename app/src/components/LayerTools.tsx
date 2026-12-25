import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { isTauri } from "../engine/client";
import { isWeb } from "../engine/flavor";
import type { BrollSuggestions, Overlay } from "../engine/types";
import { duplicateLayer, isMedia, laneOf, newBroll, newEffect, newSound, newText, PIP_WIDTH, placeOf, putAt, withIds, type Lane } from "../edit/overlays";
import { CAPTION_FONTS, cssFont } from "../edit/captionFonts";
import { ANIMS, EFFECT_STRENGTH, EFFECTS, SOUNDS } from "../edit/looks";
import { playSound } from "../lib/sfx";
import EffectTile from "./EffectTile";
import { layerName } from "./OverlayLane";
import { Slider, Swatches } from "./controls";
import { t } from "../i18n/t";
import { useAssetNames } from "../lib/assetInfo";
import { baseName, pickFileNative } from "../lib/native";
import { BROLL_IMAGE, BROLL_VIDEO, rememberPicked } from "../lib/overlayMedia";
import { formatClock } from "../lib/time";
import { BrollSuggest } from "./BrollSuggest";

/* The Text and B-roll tools: add a layer at the playhead, see every layer on the clip, and change the selected one.
   The timeline shows the same layers; selecting one there opens it here. */

export interface LayerToolProps {
  overlays: readonly Overlay[];
  onOverlays(items: Overlay[]): void;
  layer: string | null;
  onLayer(id: string | null): void;
  /** Source seconds: where a new layer goes, and the clip it stays inside. */
  playhead: number;
  /** A moment of the video in the clip's own time; without it, seconds after t0. */
  when?(t: number): number;
  /** The frame the effect tiles show. */
  frame?(width: number): ReactNode;
  t0: number;
  t1: number;
  onSeek(srcT: number): void;
  /** Suggests b-roll for this clip from a folder of photos and videos (the website: from `assets`, the files the user
      uploaded); without it the B-roll tool offers none. */
  suggestBroll?(folder: string, assets?: string[]): Promise<BrollSuggestions>;
}

const TEXT_POS = ["top", "center", "bottom"] as const;
const PIP_POS = ["top-left", "top-right", "bottom-left", "bottom-right"] as const;

const Icon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);
const PLUS = "M12 5v14M5 12h14";

function Seg<T extends string | number>({ label, value, options, onChange }: {
  label: string; value: T; options: readonly (readonly [T, string])[]; onChange(v: T): void;
}) {
  const id = useId();
  return (
    <div className="ed-row">
      <span className="ed-label" id={id}>{label}</span>
      <div className="seg" role="radiogroup" aria-labelledby={id}>
        {options.map(([v, l]) => (
          <label key={String(v)} className="seg-opt">
            <input type="radio" name={id} checked={value === v} onChange={() => onChange(v)} />
            <span>{l}</span>
          </label>
        ))}
      </div>
    </div>
  );
}

const share = (v: number) => `${Math.round(v * 100)}%`;

/** Where the layer sits in the frame. Dragging it on the video does the same. */
function Place({ o, onChange }: { o: Overlay; onChange(o: Overlay): void }) {
  const { x, y } = placeOf(o);
  return (
    <>
      <Slider label={t("edit.place.x")} value={x} min={0} max={1} step={0.01} format={share} onCommit={(v) => onChange(putAt(o, v, y))} />
      <Slider label={t("edit.place.y")} value={y} min={0} max={1} step={0.01} format={share} onCommit={(v) => onChange(putAt(o, x, v))} />
      <p className="hint">{t("edit.place.hint")}</p>
    </>
  );
}

function useLayers({ overlays, onOverlays, layer, onLayer, t0, t1 }: LayerToolProps, ...kinds: Lane[]) {
  const items = withIds(overlays);
  const mine = items.filter((o) => kinds.includes(laneOf(o))).sort((a, b) => a.at.t - b.at.t);
  const selected = mine.find((o) => o.id === layer) ?? null;
  return {
    mine,
    selected,
    add(o: Overlay) {
      onOverlays([...items, o]);
      onLayer(o.id!);
    },
    change(next: Overlay) {
      onOverlays(items.map((o) => (o.id === next.id ? next : o)));
    },
    duplicate(o: Overlay) {
      const copy = duplicateLayer(o, t0, t1);
      onOverlays([...items, copy]);
      onLayer(copy.id!);
    },
    remove(o: Overlay) {
      onOverlays(items.filter((x) => x.id !== o.id));
      onLayer(null);
    },
  };
}

/** A moment of the video in the clip's own time. */
const clipTime = ({ when, t0 }: LayerToolProps) => when ?? ((t: number) => t - t0);

/** The clip's layers of one kind, in time order; picking one selects it and moves the playhead there. */
function LayerList({ items, selected, when, name, onPick }: {
  items: Overlay[]; selected: Overlay | null; when(t: number): number; name(o: Overlay): string; onPick(o: Overlay): void;
}) {
  if (!items.length) return null;
  return (
    <ul className="ly-list" aria-label={t("edit.ly.list")}>
      {items.map((o) => (
        <li key={o.id}>
          <button type="button" className={`ly-item ${o.type}`} aria-pressed={o.id === selected?.id} onClick={() => onPick(o)}>
            <span className="ly-name">{name(o)}</span>
            <span className="ly-when mono">{t("edit.ly.when", { at: formatClock(Math.max(0, when(o.at.t))), len: o.duration.toFixed(1) })}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function LayerActions({ o, onDuplicate, onDelete }: { o: Overlay; onDuplicate(): void; onDelete(): void }) {
  return (
    <div className="ly-actions">
      <span className="hint">{t("edit.ly.len", { n: o.duration.toFixed(1) })}</span>
      <span className="row">
        <button type="button" className="secondary" onClick={onDuplicate}>{t("edit.ly.duplicate")}</button>
        <button type="button" className="secondary" onClick={onDelete}>{t("edit.ly.delete")}</button>
      </span>
    </div>
  );
}

const TEXT_FONTS = CAPTION_FONTS.filter((f) => f.family !== "Arial"); // the export draws text from the fonts in fonts/

export function TextTool(props: LayerToolProps) {
  const fontId = useId();
  const { mine, selected, add, change, duplicate, remove } = useLayers(props, "text");
  const { playhead, t0, t1, onLayer, onSeek } = props;
  return (
    <>
      <button type="button" className="ly-add" onClick={() => add(newText(t("edit.tl.text.default"), playhead, t0, t1))}>
        <Icon d={PLUS} />
        {t("edit.ly.text.add")}
      </button>
      {!mine.length && <p className="hint">{t("edit.ly.text.empty")}</p>}
      <LayerList items={mine} selected={selected} when={clipTime(props)} name={(o) => (o.type === "text" ? o.text : "")} onPick={(o) => { onLayer(o.id!); onSeek(o.at.t); }} />
      {selected?.type === "text" && (
        <div className="ly-edit" role="group" aria-label={t("edit.ly.selected")}>
          <TextField o={selected} onChange={change} />
          <Seg<string>
            label={t("edit.tl.text.pos")} value={selected.x === undefined && selected.y === undefined ? selected.position : ""}
            options={TEXT_POS.map((p) => [p, t(`edit.tl.text.pos.${p}`)] as const)}
            onChange={(v) => change({ ...selected, position: v as (typeof TEXT_POS)[number], x: undefined, y: undefined })}
          />
          <Place o={selected} onChange={change} />
          <Slider label={t("edit.tl.text.size")} value={selected.size ?? 1} min={0.2} max={5} step={0.05} format={share}
            onCommit={(v) => change({ ...selected, size: Math.round(v * 100) / 100 })} />
          <div className="ed-row ed-row-stack">
            <span className="ed-label" id={fontId}>{t("edit.cap.font")}</span>
            <div className="cap-fonts" role="radiogroup" aria-labelledby={fontId}>
              {TEXT_FONTS.map((f) => (
                <label key={f.family} className="cap-font">
                  <input type="radio" name={fontId} checked={(selected.font ?? "Poppins") === f.family} aria-label={f.family}
                    onChange={() => change({ ...selected, font: f.family })} />
                  <span title={f.family} style={{ fontFamily: cssFont(f.family), fontWeight: f.single ? 400 : 700 }}>{f.short ?? f.family}</span>
                </label>
              ))}
            </div>
          </div>
          <Swatches label={t("edit.text.color")} value={selected.color ?? "#FFFFFF"} onCommit={(v) => change({ ...selected, color: v })} />
          <Seg label={t("edit.text.back")} value={selected.box === false ? "outline" : "box"}
            options={[["box", t("edit.text.back.box")], ["outline", t("edit.text.back.outline")]] as const}
            onChange={(v) => change({ ...selected, box: v === "box" })} />
          <Seg label={t("edit.text.anim")} value={selected.anim ?? "none"} options={ANIMS.map((a) => [a, t(`edit.text.anim.${a}`)] as const)}
            onChange={(v) => change({ ...selected, anim: v })} />
          <LayerActions o={selected} onDuplicate={() => duplicate(selected)} onDelete={() => remove(selected)} />
        </div>
      )}
    </>
  );
}

/** Effects on the picture and sounds, each added at the playhead with one press. */
export function EffectsTool(props: LayerToolProps) {
  const { mine, selected, add, change, duplicate, remove } = useLayers(props, "fx", "sounds");
  const { playhead, t0, t1, onLayer, onSeek, frame } = props;
  return (
    <>
      <p className="hint">{t("edit.fx.hint")}</p>
      <LayerList items={mine} selected={selected} when={clipTime(props)} name={layerName} onPick={(o) => { onLayer(o.id!); onSeek(o.at.t); }} />
      {selected && !isMedia(selected) && selected.type !== "text" && (
        <div className="ly-edit ly-edit-top" role="group" aria-label={t("edit.ly.selected")}>
          {selected.type === "effect" ? (
            <Slider label={t("edit.fx.strength")} value={selected.strength ?? EFFECT_STRENGTH} min={0.1} max={1} step={0.05}
              format={(v) => `${Math.round(v * 100)}%`} onCommit={(v) => change({ ...selected, strength: Math.round(v * 100) / 100 })} />
          ) : (
            <Slider label={t("edit.fx.volume")} value={selected.volume ?? 0.8} min={0} max={4} step={0.05}
              format={(v) => `${Math.round(v * 100)}%`} onCommit={(v) => { change({ ...selected, volume: Math.round(v * 100) / 100 }); playSound(selected.sound, v); }} />
          )}
          <LayerActions o={selected} onDuplicate={() => duplicate(selected)} onDelete={() => remove(selected)} />
        </div>
      )}
      <h3 className="ed-sub">{t("edit.fx.effects")}</h3>
      <div className="fx-grid">
        {EFFECTS.map((e) => (
          <EffectTile key={e} effect={e} frame={frame} onPick={() => add(newEffect(e, playhead, t0, t1))} />
        ))}
      </div>
      <h3 className="ed-sub">{t("edit.fx.sounds")}</h3>
      <div className="snd-grid">
        {Object.keys(SOUNDS).map((s) => (
          <button key={s} type="button" className="snd" title={t("edit.fx.add", { name: t(`snd.${s}`) })} onClick={() => { playSound(s, 0.8); add(newSound(s, playhead, t0, t1)); }}>
            <Icon d="M4 10v4h3l4 4V6L7 10zM15 9a4 4 0 0 1 0 6M17.5 6.5a8 8 0 0 1 0 11" />
            <span>{t(`snd.${s}`)}</span>
          </button>
        ))}
      </div>
    </>
  );
}

const MAX_TEXT = 1000; // scripts/edl_ops.py

/** Saved when you leave the field or press Enter, so typing is one undo step. A new layer opens with its
    placeholder selected, ready to type over. */
function TextField({ o, onChange }: { o: Extract<Overlay, { type: "text" }>; onChange(o: Overlay): void }) {
  const id = useId();
  const [text, setText] = useState(o.text);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => setText(o.text), [o.text]);
  useEffect(() => {
    if (o.text === t("edit.tl.text.default")) field.current?.select();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [o.id]);
  const commit = () => {
    const v = text.trim().slice(0, MAX_TEXT);
    if (v && v !== o.text) onChange({ ...o, text: v });
    else setText(o.text);
  };
  return (
    <div className="ly-field">
      <label className="ed-label" htmlFor={id}>{t("edit.tl.text.field")}</label>
      <textarea
        id={id}
        ref={field}
        rows={2}
        value={text}
        maxLength={MAX_TEXT}
        onChange={(e) => setText(e.currentTarget.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); commit(); e.currentTarget.blur(); }
          if (e.key === "Escape") { setText(o.text); e.currentTarget.blur(); }
        }}
      />
    </div>
  );
}

export function BrollTool(props: LayerToolProps) {
  const { mine, selected, add, change, duplicate, remove } = useLayers(props, "broll");
  useAssetNames(mine.map((o) => (isMedia(o) ? o.path : null))); // names of uploaded files, after a reload too
  const { playhead, t0, t1, onLayer, onSeek, onOverlays, overlays, suggestBroll } = props;
  const file = useRef<HTMLInputElement>(null);
  const addPath = (path: string) => add(newBroll(path, playhead, t0, t1));
  const web = isWeb();
  const [sending, setSending] = useState<number | null>(null); // the website: how far the upload has got
  const [sendError, setSendError] = useState<string | null>(null);
  async function pick() {
    if (web) {
      if (sending !== null) return;
      setSendError(null);
      try {
        const ref = await pickFileNative(t("edit.ly.broll.add"), [...BROLL_IMAGE, ...BROLL_VIDEO], (p) => setSending(p.pct));
        if (ref) addPath(ref);
      } catch (e) {
        setSendError(e instanceof Error ? e.message : t("upload.failed"));
      } finally {
        setSending(null);
      }
      return;
    }
    if (!isTauri()) return file.current?.click();
    const path = await pickFileNative(t("edit.ly.broll.add"), [...BROLL_IMAGE, ...BROLL_VIDEO]).catch(() => null);
    if (path) addPath(path);
  }
  return (
    <>
      <button type="button" className="ly-add" onClick={pick} disabled={sending !== null}>
        <Icon d={PLUS} />
        {sending !== null ? t("edit.ly.broll.uploading", { pct: sending }) : t("edit.ly.broll.add")}
      </button>
      {sendError && <p className="error" role="alert">{sendError}</p>}
      {!web && (
        <input
          ref={file}
          type="file"
          accept="image/*,video/*"
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => {
            const f = e.currentTarget.files?.[0];
            e.currentTarget.value = "";
            if (f) addPath(rememberPicked(f));
          }}
        />
      )}
      {!mine.length && <p className="hint">{t("edit.ly.broll.empty")}</p>}
      <LayerList items={mine} selected={selected} when={clipTime(props)} name={(o) => (isMedia(o) ? baseName(o.path) : "")} onPick={(o) => { onLayer(o.id!); onSeek(o.at.t); }} />
      {selected && isMedia(selected) && (
        <div className="ly-edit" role="group" aria-label={t("edit.ly.selected")}>
          <Seg
            label={t("edit.tl.broll.mode")} value={selected.mode}
            options={[["full", t("edit.tl.broll.full")], ["pip", t("edit.tl.broll.pip")], ["insert", t("edit.tl.broll.insert")]] as const}
            onChange={(v) => change({ ...selected, mode: v, ...(v === "pip" ? { position: selected.position ?? "top-right" } : {}) })}
          />
          <p className="hint">{t("edit.tl.broll.hint")}</p>
          {selected.mode === "pip" && (
            <>
              <Seg<string>
                label={t("edit.tl.broll.corner")} value={selected.x === undefined && selected.y === undefined ? selected.position ?? "top-right" : ""}
                options={PIP_POS.map((p) => [p, t(`edit.tl.broll.corner.${p}`)] as const)}
                onChange={(v) => change({ ...selected, position: v as (typeof PIP_POS)[number], x: undefined, y: undefined })}
              />
              <Place o={selected} onChange={change} />
              <Slider label={t("edit.place.size")} value={selected.scale ?? PIP_WIDTH} min={0.05} max={1} step={0.01} format={share}
                onCommit={(v) => change({ ...selected, scale: Math.round(v * 100) / 100 })} />
            </>
          )}
          {selected.mode !== "insert" && (
            <Slider label={t("edit.place.opacity")} value={selected.opacity ?? 1} min={0.05} max={1} step={0.05} format={share}
              onCommit={(v) => change({ ...selected, opacity: v > 0.995 ? undefined : Math.round(v * 100) / 100 })} />
          )}
          <LayerActions o={selected} onDuplicate={() => duplicate(selected)} onDelete={() => remove(selected)} />
        </div>
      )}
      {suggestBroll && (
        <BrollSuggest suggest={suggestBroll} t0={t0} t1={t1} onAdd={(items) => onOverlays([...withIds(overlays), ...items])} />
      )}
    </>
  );
}
