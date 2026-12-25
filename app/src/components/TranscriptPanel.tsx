import { wordGap } from "../lib/words";
import { memo, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import type { TranscriptWord } from "../engine/types";
import { t } from "../i18n/t";
import { laneSegments } from "../edit/lanes";
import { cleared, editAt, textOf, typedOver, widen, wordBeside, type CaptionEdit } from "../edit/captionEdits";
import { bareWord, fixOf, sameWord } from "../edit/spelling";

export interface TranscriptPanelProps {
  words: readonly TranscriptWord[];
  /** The clip's word range in the transcript. */
  w0: number;
  w1: number;
  kept: ReadonlySet<number>;
  /** The stretches of the source the clip plays, in seconds. */
  ranges: readonly [number, number][];
  /** Caption spelling fixes (edl.captions.replace). */
  replace: Record<string, string>;
  /** Text typed over some of the words (edl.captions.edits). */
  edits: readonly CaptionEdit[];
  /** The word under the playhead. */
  now: number | null;
  /** The panel is on screen: Delete, F2 and Esc act on its selection. */
  active: boolean;
  onCut(w0: number, w1: number): void;
  onRestore(w0: number, w1: number): void;
  /** Spell a word another way everywhere in the clip. */
  onFix(wrong: string, right: string): void;
  onText(edits: CaptionEdit[]): void;
  onPlayFrom(w: number): void;
  /** Space on a word: play or pause, as everywhere else on the screen. */
  onTogglePlay(): void;
  /** The clip is cut on its timeline: its words only correct the captions here. */
  textOnly?: boolean;
  /** Shown above the words (listening again in another language). */
  children?: ReactNode;
}

const NO_EDITS: readonly CaptionEdit[] = [];

type Sel = { anchor: number; focus: number };

function typing(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el?.tagName && (["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) || el.isContentEditable);
}

const clock = (s: number): string => {
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, "0")}:${String(Math.floor(s - m * 60)).padStart(2, "0")}`;
};

/** The clip's words: click to cut, restore or retype one, shift-click for a range, and the count of what is cut. */
function TranscriptPanel({
  words, w0, w1, kept, ranges, replace, edits = NO_EDITS, now, active, onCut, onRestore, onFix, onText, onPlayFrom, onTogglePlay, textOnly, children,
}: TranscriptPanelProps) {
  const [sel, setSel] = useState<Sel | null>(null);
  const [menu, setMenu] = useState<"menu" | "text" | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const [focusW, setFocusW] = useState(w0);
  const scroll = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const els = useRef(new Map<number, HTMLButtonElement>());
  const root = useRef<HTMLDivElement>(null);

  // another clip starts with nothing selected
  useEffect(() => {
    setSel(null);
    setMenu(null);
    setFocusW(w0);
  }, [w0, w1]);

  // a phrase that was retyped is picked whole
  const [tlo, thi] = sel ? widen(edits, Math.min(sel.anchor, sel.focus), Math.max(sel.anchor, sel.focus)) : [-1, -1];
  const lo = sel ? Math.max(w0, tlo) : -1;
  const hi = sel ? Math.min(w1, thi) : -1;
  const count = sel ? hi - lo + 1 : 0;
  const button = (w: number) => els.current.get(w) ?? els.current.get(Math.max(w0, editAt(edits, w)?.words[0] ?? w));
  const allCut = sel ? Array.from({ length: count }, (_, k) => lo + k).every((i) => !kept.has(i)) : false;

  // the popover sits under the last word picked, inside the scrolling transcript
  useLayoutEffect(() => {
    if (!menu || !sel) return setPos(null);
    const box = scroll.current, el = button(sel.focus);
    if (!box || !el) return;
    const r = el.getBoundingClientRect(), b = box.getBoundingClientRect();
    const popW = pop.current?.offsetWidth ?? 260;
    setPos({
      left: Math.max(8, Math.min(r.left - b.left - 20, box.clientWidth - popW - 8)),
      top: r.bottom - b.top + box.scrollTop + 6,
    });
  }, [menu, sel]); // eslint-disable-line react-hooks/exhaustive-deps

  // focus the text once the popover is placed (a hidden element cannot take focus)
  useEffect(() => {
    if (menu !== "text" || !pos) return;
    field.current?.focus();
    field.current?.select();
  }, [menu, pos]);

  function close(refocus = true) {
    setMenu(null);
    if (refocus && sel) button(sel.focus)?.focus();
  }

  function saveText(text: string, everywhere: boolean) {
    const heard = words[lo]?.text ?? "";
    if (everywhere && text.trim()) {
      if (editAt(edits, lo)) onText(cleared(edits, tlo, thi));
      onFix(bareWord(heard), bareWord(text.trim()));
    } else {
      const next = typedOver(words, edits, replace, tlo, thi, text);
      if (JSON.stringify(next) !== JSON.stringify(edits)) onText(next);
    }
    close();
  }

  function backToHeard() {
    if (cleared(edits, tlo, thi).length !== edits.length) onText(cleared(edits, tlo, thi));
    const fix = count === 1 ? fixOf(words[lo].text, replace) : undefined;
    if (fix) onFix(fix, fix);
    close();
  }

  function cutOrRestore() {
    if (!sel) return;
    if (allCut) onRestore(lo, hi);
    else onCut(lo, hi);
    close();
  }

  // Delete cuts the selection (only with focus in the transcript), F2 fixes the word, Esc closes the popover and then
  // drops the selection
  useEffect(() => {
    if (!active) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || typing(e.target)) return;
      const inside = !!root.current?.contains(e.target as Node);
      if ((e.key === "Delete" || e.key === "Backspace") && sel && inside && !textOnly) {
        if (!allCut) onCut(lo, hi);
        setMenu(null);
      } else if (e.key === "F2" && sel) {
        setMenu("text");
      } else if (e.key === "Escape" && (menu || sel)) {
        setMenu(null);
        if (menu) button(sel!.focus)?.focus();
        else setSel(null);
      } else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, sel, menu, allCut, lo, hi, onCut, textOnly]); // eslint-disable-line react-hooks/exhaustive-deps

  // a click anywhere else closes the popover
  useEffect(() => {
    if (!menu) return;
    const onDown = (e: PointerEvent) => {
      const n = e.target as Node;
      if (pop.current?.contains(n) || [...els.current.values()].some((el) => el.contains(n))) return;
      setMenu(null);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [menu]);

  function onWordClick(i: number, e: MouseEvent<HTMLButtonElement>) {
    setFocusW(i);
    setSel(e.shiftKey && sel ? { anchor: sel.anchor, focus: i } : { anchor: i, focus: i });
    setMenu("menu");
  }

  function onWordsKey(e: KeyboardEvent<HTMLDivElement>) {
    // Space plays and pauses here too; a word is a button, so the player leaves Space on it alone (Enter opens it)
    if (e.key === " " && (e.target as HTMLElement).classList.contains("w")) {
      e.preventDefault();
      if (!e.repeat) onTogglePlay();
      return;
    }
    const d = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    if (!d || !(e.target as HTMLElement).classList.contains("w")) return;
    e.preventDefault(); // the player's own arrow keys skip; here they move between words
    let next = wordBeside(edits, focusW, d, w0, w1);
    while (textOnly && !els.current.has(next)) { // the words between two pieces are not listed
      const on = wordBeside(edits, next, d, w0, w1);
      if (on === next) return;
      next = on;
    }
    setFocusW(next);
    els.current.get(next)?.focus();
    if (e.shiftKey) setSel({ anchor: sel?.anchor ?? focusW, focus: next });
    setMenu(null);
  }

  // footer: the words cut, and how much shorter that and the pauses Vedit took out make the clip
  const segs = laneSegments(words, w0, w1, kept);
  const gaps = segs.filter((s) => s.kind === "gap");
  const cutN = gaps.reduce((n, s) => n + s.w1 - s.w0 + 1, 0);
  const from = words[w0]?.start ?? 0;
  const to = words[w1]?.end ?? from;
  const saved = Math.max(0, to - from - ranges.reduce((n, [a, b]) => n + Math.max(0, Math.min(b, to) - Math.max(a, from)), 0));

  const speakers = new Map<string, number>();
  const items: React.ReactNode[] = [];
  let lastSpeaker: string | null | undefined;
  for (let i = w0; i <= w1 && i < words.length; i++) {
    const w = words[i];
    const edit = editAt(edits, i);
    const last = edit ? Math.min(w1, words.length - 1, edit.words[1]) : i;
    let cut = true;
    for (let k = i; k <= last; k++) if (kept.has(k)) cut = false;
    if (textOnly && cut) {
      i = last;
      continue;
    }
    const spk = w.speaker ?? null;
    if (!items.length || spk !== lastSpeaker) {
      if (spk && !speakers.has(spk)) speakers.set(spk, speakers.size + 1);
      items.push(
        <span key={`s${i}`} className="spk">
          {t("edit.tx.speaker", { n: spk ? speakers.get(spk)! : 1 })} · <span className="mono">{clock(w.start - words[w0].start)}</span>
        </span>,
      );
      lastSpeaker = spk;
    }
    const at = i;
    const hidden = edit?.text === "";
    const shown = edit?.text || textOf(words, NO_EDITS, replace, i, last);
    const cls = ["w", cut && "cut", now !== null && now >= i && now <= last && "now", i >= lo && i <= hi && "sel", edit && !hidden && "typed", hidden && "off"]
      .filter(Boolean).join(" ");
    items.push(
      <button
        key={i}
        type="button"
        className={cls}
        data-w={i}
        tabIndex={focusW >= i && focusW <= last ? 0 : -1}
        aria-pressed={i >= lo && i <= hi}
        ref={(el) => {
          if (el) els.current.set(at, el);
          else els.current.delete(at);
        }}
        onClick={(e) => onWordClick(at, e)}
      >
        {shown}
        {cut && <span className="sr-only"> ({t("edit.tx.cut")})</span>}
        {hidden && <span className="sr-only"> ({t("edit.tx.hidden")})</span>}
      </button>,
      last < w1 && words[last + 1] ? wordGap(shown, words[last + 1].text) : "",
    );
    i = last;
  }

  const focusWord = sel ? words[lo] : undefined;
  const same = count === 1 && focusWord ? words.slice(w0, w1 + 1).filter((w) => sameWord(w.text, focusWord.text)).length : 0;
  const changed = !!sel && (cleared(edits, tlo, thi).length !== edits.length || (count === 1 && !!focusWord && !!fixOf(focusWord.text, replace)));
  const showing = sel ? textOf(words, edits, replace, tlo, thi) : "";
  const label = allCut
    ? count === 1 ? t("edit.tx.restore1") : t("edit.tx.restoreN", { n: count })
    : count === 1 ? t("edit.tx.cut1") : t("edit.tx.cutN", { n: count });

  return (
    <div className="ed-tx" ref={root}>
      <div className="ed-tx-scroll" ref={scroll}>
        <p className="hint">{t(textOnly ? "edit.tx.hint.text" : "edit.tx.hint")}</p>
        {children}
        <div
          className="tx"
          role="group"
          dir="auto"
          aria-label={t("edit.tx.words")}
          onKeyDown={onWordsKey}
          onKeyUp={(e) => e.key === " " && (e.target as HTMLElement).classList.contains("w") && e.preventDefault()}
        >
          {items}
        </div>
        {menu && sel && focusWord && (
          <div
            className="ed-pop"
            ref={pop}
            role="group"
            aria-label={t("edit.tx.actions")}
            style={pos ? { left: pos.left, top: pos.top } : { visibility: "hidden" }}
          >
            {menu === "menu" ? (
              <>
                {!textOnly && (
                  <button type="button" className="secondary" onClick={cutOrRestore}>
                    {label} <kbd className="mono">Del</kbd>
                  </button>
                )}
                {!allCut && (
                  <button type="button" className="secondary" onClick={() => setMenu("text")}>
                    {t("edit.tx.text")} <kbd className="mono">F2</kbd>
                  </button>
                )}
                {!allCut && showing !== "" && (
                  <button type="button" className="secondary" onClick={() => saveText("", false)}>{t("edit.tx.hide")}</button>
                )}
                {changed && (
                  <button type="button" className="secondary" onClick={backToHeard}>{t("edit.tx.heard")}</button>
                )}
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    onPlayFrom(lo);
                    close(false);
                  }}
                >
                  {t("edit.tx.play")}
                </button>
              </>
            ) : (
              <TextForm key={`${tlo}-${thi}`} text={showing} same={same} field={field} onSave={saveText} onCancel={() => close()} />
            )}
          </div>
        )}
      </div>
      {!textOnly && (
        <div className="ed-foot">
          <span className="ed-cutinfo">
            {t(`edit.tx.foot.${cutN === 1 ? "one" : "other"}`, { n: cutN, s: saved.toFixed(1) })}
          </span>
          <button type="button" className="secondary" disabled={cutN === 0} onClick={() => onRestore(w0, w1)}>
            {t("edit.tx.restoreAll")}
          </button>
        </div>
      )}
    </div>
  );
}

/** What the captions say for the picked words. Clearing it takes them out of the captions. */
function TextForm({ text, same, field, onSave, onCancel }: {
  text: string;
  /** How often the word is said in the clip. */
  same: number;
  field: React.RefObject<HTMLTextAreaElement | null>;
  onSave(text: string, everywhere: boolean): void;
  onCancel(): void;
}) {
  const [value, setValue] = useState(text);
  const [all, setAll] = useState(false);
  return (
    <form className="ed-fix" onSubmit={(e) => { e.preventDefault(); onSave(value, all); }}>
      <textarea
        className="ed-input"
        dir="auto"
        aria-label={t("edit.tx.text.label")}
        rows={Math.min(5, Math.max(1, Math.ceil(value.length / 26)))}
        maxLength={1000}
        value={value}
        ref={field}
        spellCheck
        onChange={(e) => setValue(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return; // Enter picks a word of a Japanese or Chinese keyboard
          if (e.key === "Enter") {
            e.preventDefault();
            onSave(value, all);
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            onCancel();
          }
        }}
      />
      {same > 1 && (
        <label className="ed-fix-all">
          <input type="checkbox" checked={all} disabled={!value.trim()} onChange={(e) => setAll(e.currentTarget.checked)} />
          <span>{t("edit.tx.text.all", { n: same })}</span>
        </label>
      )}
      <span className="ed-fix-row">
        <span className="ed-fix-hint">{t("edit.tx.text.hint")}</span>
        <button type="submit" className="primary">{t("edit.tx.text.save")}</button>
      </span>
    </form>
  );
}

export default memo(TranscriptPanel);
