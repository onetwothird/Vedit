import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { t, tw } from "../i18n/t";
import type { GuideKey } from "../lib/guides";
import { getTours } from "../lib/prefs";
import { START_TOUR, dueTour, markTourSeen, tourSteps, type TourScreen } from "../lib/tour";
import "./tourcoach.css";

type Box = { x: number; y: number; w: number; h: number };
type Step = { el: HTMLElement; titleKey: string; textKey: string };

const CARD_W = 300;
const NARROW = 640;
const MOVING = 1500; // ms after the last move before the tour goes on by itself

const visible = (el: Element | null): el is HTMLElement =>
  !!el && el instanceof HTMLElement && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";

/** The steps that have something to point at right now: the first target of each that is on screen. */
export function resolveSteps(screen: TourScreen, guide: GuideKey): Step[] {
  const out: Step[] = [];
  for (const s of tourSteps(screen, guide)) {
    let el: HTMLElement | undefined;
    for (const sel of s.targets) {
      el = [...document.querySelectorAll(sel)].find(visible);
      if (el) break;
    }
    if (el) out.push({ el, titleKey: s.titleKey, textKey: s.textKey });
  }
  return out;
}

/** Where the card goes: under the target, else over it, else beside the cursor; docked to the bottom on phones. */
export function placeCard(box: Box | null, vw: number, vh: number, h = 170): { x: number; y: number } {
  const w = Math.min(CARD_W, vw - 32);
  if (vw < NARROW) return { x: 16, y: vh - h - 16 };
  if (!box) return { x: Math.max(16, (vw - w) / 2), y: Math.max(16, vh - h - 24) };
  const x = Math.max(16, Math.min(box.x, vw - w - 16));
  if (box.y + box.h + 16 + h < vh - 12) return { x, y: box.y + box.h + 16 };
  if (box.y - 16 - h > 12) return { x, y: box.y - 16 - h };
  const tipY = box.y + box.h / 2;
  return { x, y: tipY + 30 + h < vh ? tipY + 30 : Math.max(16, tipY - h - 20) };
}

/** A guided tour of the screen the person is on. It plays by itself the first time a screen is opened (when tours are
    on in Settings), points at the real parts of the screen with a cursor, and the top bar's Tour button, or the
    guide page, plays it again. Hover or Pause holds it. */
export default function TourCoach({ screen, guide = "clip" }: { screen: TourScreen; guide?: GuideKey }) {
  const [params, setParams] = useSearchParams();
  const [steps, setSteps] = useState<Step[] | null>(null);
  const [i, setI] = useState(0);
  const [box, setBox] = useState<Box | null>(null);
  const [paused, setPaused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [busy, setBusy] = useState(false); // the pointer is moving: the person is reading, or on the way to a button
  const card = useRef<HTMLDivElement>(null);
  const [cardH, setCardH] = useState(170);
  const cameFrom = useRef<Element | null>(null); // what had the keyboard before the card took it

  const stop = useCallback(() => {
    setSteps(null);
    setBox(null);
    if (cameFrom.current instanceof HTMLElement && cameFrom.current.isConnected) cameFrom.current.focus({ preventScroll: true });
    cameFrom.current = null;
    if (params.has("tour")) {
      const next = new URLSearchParams(params);
      next.delete("tour");
      setParams(next, { replace: true });
    }
  }, [params, setParams]);

  const begin = useCallback(() => {
    const list = resolveSteps(screen, guide);
    if (!list.length) return;
    markTourSeen(screen, guide);
    if (!card.current?.contains(document.activeElement)) cameFrom.current = document.activeElement;
    setI(0);
    setPaused(false);
    setSteps(list);
  }, [screen, guide]);

  // the top bar's Tour button
  useEffect(() => {
    window.addEventListener(START_TOUR, begin);
    return () => window.removeEventListener(START_TOUR, begin);
  }, [begin]);

  // by itself: the first time this screen opens with tours on, or when the guide page sent the person here. Never over
  // the sign-in form: someone is typing there
  const asked = params.get("tour") === "1";
  useEffect(() => {
    if (!asked && (screen === "signin" || !(getTours() && dueTour(screen, guide)))) return;
    const id = window.setTimeout(begin, asked ? 500 : 1200); // let the screen settle first
    return () => window.clearTimeout(id);
  }, [asked, screen, guide, begin]);

  // follow the target every frame, so the ring stays on it while the page scrolls or moves
  useEffect(() => {
    if (!steps) return;
    const el = steps[i].el;
    if (!el.isConnected) return;
    const r0 = el.getBoundingClientRect();
    if (r0.top < 72 || r0.bottom > window.innerHeight - 190) el.scrollIntoView?.({ block: "center", behavior: "auto" });
    let raf = 0;
    let last = "";
    const track = () => {
      const r = el.getBoundingClientRect();
      const b = { x: r.left, y: r.top, w: r.width, h: Math.min(r.height, window.innerHeight * 0.55) };
      const key = `${Math.round(b.x)},${Math.round(b.y)},${Math.round(b.w)},${Math.round(b.h)}`;
      if (key !== last) {
        last = key;
        setBox(b);
      }
      raf = requestAnimationFrame(track);
    };
    raf = requestAnimationFrame(track);
    return () => cancelAnimationFrame(raf);
  }, [steps, i]);

  useEffect(() => {
    const c = card.current;
    if (!steps || !c) return;
    setCardH(c.offsetHeight);
  }, [steps, i]);

  useEffect(() => {
    if (!steps) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") stop();
      if (e.key === "ArrowRight") setI((n) => Math.min(steps.length - 1, n + 1));
      if (e.key === "ArrowLeft") setI((n) => Math.max(0, n - 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [steps, stop]);

  // using the page ends the tour; a moving pointer only holds it, so the card never changes under a click on "Next"
  useEffect(() => {
    if (!steps) return;
    let id = 0;
    const onMove = () => {
      setBusy(true);
      window.clearTimeout(id);
      id = window.setTimeout(() => setBusy(false), MOVING);
    };
    const onDown = (e: PointerEvent) => {
      if (!card.current?.contains(e.target as Node)) stop();
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerdown", onDown, true);
    return () => {
      window.clearTimeout(id);
      setBusy(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onDown, true);
    };
  }, [steps, stop]);

  const step = steps?.[i];
  const last = steps ? i === steps.length - 1 : false;
  const words = step ? tw(step.textKey).split(" ").length : 0;
  const dwell = Math.min(6000, 3200 + words * 90); // long enough to read once
  const holding = paused || hovered || busy;
  const arrived = box !== null;

  // moves on by itself once the cursor has arrived (never on the last step: it waits for Done)
  useEffect(() => {
    if (!steps || !arrived || holding || last) return;
    const id = window.setTimeout(() => setI((n) => n + 1), dwell);
    return () => window.clearTimeout(id);
  }, [steps, arrived, holding, i, dwell, last]);

  if (!steps || !step) return null;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const tipX = box ? Math.max(8, Math.min(vw - 30, box.x + box.w / 2)) : vw / 2;
  const tipY = box ? Math.max(8, Math.min(vh - 40, box.y + box.h / 2)) : vh / 2;
  const where = placeCard(box, vw, vh, cardH);
  return (
    <div className="tour" aria-live="polite">
      {box && <div className="tour-ring" aria-hidden="true" style={{ left: box.x - 6, top: box.y - 6, width: box.w + 12, height: box.h + 12 }} />}
      <div className="tour-cursor" aria-hidden="true" style={{ transform: `translate(${tipX}px, ${tipY}px)` }}><Cursor /></div>
      <div ref={card} className="tour-card" role="dialog" aria-label={`${t("tour.label")}: ${tw(step.titleKey)}`}
        style={{ left: where.x, top: where.y, width: Math.min(CARD_W, vw - 32) }}
        onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}>
        <span className="tour-bar" aria-hidden="true">
          <span key={`${i}-${arrived ? "go" : "wait"}-${holding ? "held" : "run"}`} /* the wait starts over after a hold */
            style={{ animation: arrived && !last ? `tour-progress ${dwell}ms linear forwards` : "none", animationPlayState: holding ? "paused" : "running", transform: arrived ? undefined : "scaleX(0)" }} />
        </span>
        <h2 className="tour-title">{tw(step.titleKey)}</h2>
        <p className="tour-text">{tw(step.textKey)}</p>
        <div className="tour-nav">
          <span className="tour-count">{t("tour.of", { n: i + 1, total: steps.length })}</span>
          <button type="button" className="tour-link" onClick={stop}>{last ? t("tour.close") : t("tour.skip")}</button>
          <button type="button" className="tour-icon" onClick={() => setPaused((p) => !p)} aria-label={paused ? t("tour.play") : t("tour.pause")}>
            {paused ? "▶" : "❚❚"}
          </button>
          {i > 0 && <button type="button" className="secondary" onClick={() => setI(i - 1)}>{t("tour.back")}</button>}
          <button type="button" className="primary" autoFocus onClick={() => (last ? stop() : setI(i + 1))}>{last ? t("tour.done") : t("tour.next")}</button>
        </div>
      </div>
    </div>
  );
}

/** A plain arrow cursor, black with a white edge so it shows on any picture. */
function Cursor() {
  return (
    <svg width="26" height="32" viewBox="0 0 13 16" aria-hidden="true">
      <path d="M1.2 1.1v11.6l2.9-2.7 2 4.6 2.3-1-2-4.5h4.1z" fill="#18181b" stroke="#fff" strokeWidth="1.1" strokeLinejoin="round" />
    </svg>
  );
}
