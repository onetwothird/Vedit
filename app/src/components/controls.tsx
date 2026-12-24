import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { t } from "../i18n/t";

/* The editor's small form controls, shared by every tool. */

export interface Option<T> {
  value: T;
  label: string;
  /** The accessible name, when the visible label alone is ambiguous (On / Off). */
  aria?: string;
}

/** A labelled row with one segmented choice. */
export function Choice<T extends string | number | boolean>({ label, sub, hint, name, value, options, onChange, stack }: {
  label: string; sub?: string; name: string; value: T | undefined; options: Option<T>[]; onChange(v: T): void;
  /** A sentence under the row, wrapping to the panel's width. */
  hint?: string;
  /** Label above, options across the full width (for choices with many options). */
  stack?: boolean;
}) {
  const id = useId();
  return (
    <div className={stack ? "ed-row ed-row-stack" : "ed-row"}>
      <span className="ed-label">
        <span id={id}>{label}</span>
        {sub && <span className="ed-file">{sub}</span>}
      </span>
      <div className="seg" role="radiogroup" aria-labelledby={id} aria-describedby={hint ? `${id}-hint` : undefined}>
        {options.map((o) => (
          <label key={String(o.value)} className="seg-opt">
            <input type="radio" name={`${name}-${id}`} checked={value === o.value} aria-label={o.aria} onChange={() => onChange(o.value)} />
            <span>{o.label}</span>
          </label>
        ))}
      </div>
      {hint && <p className="ed-hint" id={`${id}-hint`}>{hint}</p>}
    </div>
  );
}

export const onOff = (label: string): Option<boolean>[] => [
  { value: true, label: t("edit.on"), aria: t("edit.choice", { label, value: t("edit.on") }) },
  { value: false, label: t("edit.off"), aria: t("edit.choice", { label, value: t("edit.off") }) },
];

/** A slider that saves once, when it is let go (dragging would otherwise save every step). */
export function Slider({ label, value, min, max, step, format, onCommit }: {
  label: string; value: number; min: number; max: number; step: number; format(v: number): string; onCommit(v: number): void;
}) {
  const id = useId();
  const [draft, setDraft] = useState(value);
  const dirty = useRef(false);
  useEffect(() => {
    if (!dirty.current) setDraft(value);
  }, [value]);
  const commit = () => {
    if (!dirty.current) return;
    dirty.current = false;
    if (Math.abs(draft - value) > 1e-9) onCommit(Math.round(draft / step) * step);
  };
  return (
    <div className="ed-row">
      <label className="ed-label" htmlFor={id}>{label}</label>
      <span className="ed-slider">
        <input
          id={id}
          type="range"
          min={min}
          max={max}
          step={step}
          value={draft}
          onChange={(e) => {
            dirty.current = true;
            setDraft(Number(e.currentTarget.value));
          }}
          onPointerUp={commit}
          onKeyUp={commit}
          onBlur={commit}
        />
        <output className="ed-value" htmlFor={id}>{format(draft)}</output>
      </span>
    </div>
  );
}

/** Tiles to choose one of: like radio buttons, one stop for Tab and the arrow keys move the choice. Its tiles are buttons
    with role="radio" and `tabIndex={tileStop(on)}`. */
export function Tiles({ label, labelledBy, className, children }: { label?: string; labelledBy?: string; className: string; children: ReactNode }) {
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const d = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')];
    const at = all.indexOf(e.target as HTMLElement);
    if (!d || at < 0) return;
    e.preventDefault();
    e.stopPropagation(); // the player skips on the arrow keys
    const next = all[(at + d + all.length) % all.length];
    next.focus();
    next.click();
  };
  return <div className={className} role="radiogroup" aria-label={label} aria-labelledby={labelledBy} onKeyDown={onKeyDown}>{children}</div>;
}
export const tileStop = (on: boolean): number => (on ? 0 : -1);

const COLORS = ["#FFFFFF", "#000000", "#FFD400", "#FF4655", "#FF7A00", "#22C55E", "#38BDF8", "#A78BFA", "#F472B6"];

/** Ready-made colours and any other one; the picker saves when it closes, not on every colour it passes through. */
export function Swatches({ label, value, onCommit }: { label: string; value: string; onCommit(v: string): void }) {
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
  const now = value.toUpperCase();
  return (
    <div className="ed-row ed-row-stack">
      <span className="ed-label" id={id}>{label}</span>
      <Tiles className="swatches" labelledBy={id}>
        {COLORS.map((c, i) => (
          <button key={c} type="button" className="swatch" role="radio" tabIndex={tileStop(c === now || (i === 0 && !COLORS.includes(now)))} aria-checked={c === now} aria-label={c} title={c} style={{ background: c }} onClick={() => onCommit(c)} />
        ))}
        <input ref={input} className="ed-color" type="color" aria-label={t("edit.text.color.other")} title={t("edit.text.color.other")} defaultValue={value} key={value} />
      </Tiles>
    </div>
  );
}
