import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { Language } from "../engine/types";
import { t } from "../i18n/t";
import { findLanguages, LANGUAGES, languageName, type LanguageName } from "../lib/languages";
import { getRecentLanguages, rememberLanguage } from "../lib/prefs";
import "./languagepicker.css";

const BY_CODE = new Map(LANGUAGES.map((l) => [l.code, l]));

/** The language spoken in a video: a button that opens a list of about a hundred, searched by typing its name in
    English or in the language itself. The ones used lately come first. */
export default function LanguagePicker({ label, hint, value, onChange, disabled, only, bare }: {
  label: string;
  hint?: string;
  value: Language;
  onChange(v: Language): void;
  disabled?: boolean;
  /** Offer just these (a narrator does not speak every language). */
  only?: Set<Language>;
  /** The label is already written beside it: keep it for screen readers only. */
  bare?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const id = useId();

  const rows = useMemo<(LanguageName & { recent?: boolean })[]>(() => {
    const offered = (l: LanguageName) => !only || only.has(l.code);
    if (query.trim()) return findLanguages(query).filter(offered);
    const recent = getRecentLanguages().map((c) => BY_CODE.get(c)).filter((l) => l !== undefined).filter(offered);
    return [...recent.map((l) => ({ ...l, recent: true })), ...LANGUAGES.filter((l) => offered(l) && !recent.includes(l))];
    // `open` so a language picked a moment ago is already among the recent ones
  }, [query, open, only]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);
  useEffect(() => {
    if (open) list.current?.children[at]?.scrollIntoView?.({ block: "nearest" });
  }, [open, at]);

  function show() {
    setQuery("");
    setAt(0);
    setOpen(true);
  }
  function close() {
    setOpen(false);
    button.current?.focus();
  }
  function pick(l: LanguageName | undefined) {
    if (!l) return;
    rememberLanguage(l.code);
    onChange(l.code);
    close();
  }
  function onKeyDown(e: KeyboardEvent) {
    const last = rows.length - 1;
    const to = { ArrowDown: Math.min(last, at + 1), ArrowUp: Math.max(0, at - 1), PageDown: Math.min(last, at + 8), PageUp: Math.max(0, at - 8) }[e.key];
    if (to !== undefined) setAt(Math.max(0, to));
    else if (e.key === "Enter") pick(rows[at]);
    else if (e.key === "Escape") close();
    else if (e.key === "Tab") { setOpen(false); return; }
    else return;
    e.preventDefault();
    e.stopPropagation();
  }

  return (
    <div className="field lang" ref={root}>
      <span className={bare ? "sr-only" : "lang-label"} id={`${id}-label`}>{label}</span>
      <button ref={button} type="button" className="lang-btn" disabled={disabled} aria-haspopup="listbox" aria-expanded={open}
        aria-labelledby={`${id}-label ${id}-value`} onClick={() => (open ? setOpen(false) : show())}>
        <span id={`${id}-value`}>{languageName(value)}</span>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m7 10 5 5 5-5" /></svg>
      </button>
      {hint && <p className="set-note">{hint}</p>}
      {open && (
        <div className="lang-pop">
          <input className="lang-search" type="text" role="combobox" autoFocus autoComplete="off" spellCheck={false}
            placeholder={t("language.search")} aria-label={t("language.search")} aria-expanded="true" aria-controls={`${id}-list`}
            aria-autocomplete="list" aria-activedescendant={rows[at] ? `${id}-${at}` : undefined}
            value={query} onChange={(e) => { setQuery(e.target.value); setAt(0); }} onKeyDown={onKeyDown} />
          <ul className="lang-list" id={`${id}-list`} role="listbox" aria-labelledby={`${id}-label`} ref={list}>
            {rows.map((l, i) => (
              <li key={l.code} id={`${id}-${i}`} role="option" aria-selected={l.code === value}
                className={`lang-row${i === at ? " at" : ""}${l.recent && rows[i + 1] && !rows[i + 1].recent ? " last-recent" : ""}`}
                onPointerMove={() => i !== at && setAt(i)} onClick={() => pick(l)}>
                <span>{l.name}</span>
                {l.own && <span className="lang-own" lang={l.code.length <= 3 ? l.code : undefined} dir="auto">{l.own}</span>}
              </li>
            ))}
          </ul>
          {!rows.length && <p className="lang-none" role="status">{t("language.none")}</p>}
        </div>
      )}
    </div>
  );
}
