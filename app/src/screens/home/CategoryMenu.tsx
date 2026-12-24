import { Link } from "react-router-dom";
import { t } from "../../i18n/t";
import { guidePath, type GuideKey } from "../../lib/guides";
import { importFor, newImport } from "../../lib/projectKind";
import { PICTURE, PICTURES } from "./pictures";
import "./category.css";

/** `keep`: where the moments Vedit would keep sit on the card's timeline; `cut`: the pauses it would take out;
    `frame`: where the vertical crop sits on the picture (percent from the left). */
type Card = { key: GuideKey; to: string; isNew?: boolean; seed: number; keep?: number[]; cut?: number[]; frame?: number };

const CARDS: Card[] = [
  { key: "clip", to: importFor("talk"), seed: 1, keep: [6, 17, 27], frame: 30 },
  { key: "game", to: importFor("game"), isNew: true, seed: 2, keep: [4, 5, 15, 16, 28] },
  { key: "tutorial", to: importFor("tutorial"), isNew: true, seed: 3, cut: [9, 22] },
  { key: "webinar", to: importFor("webinar"), isNew: true, seed: 4, keep: [8, 19, 30] },
  { key: "event", to: importFor("event"), isNew: true, seed: 5, keep: [3, 12, 24] },
  { key: "vlog", to: newImport("vlog"), seed: 6, cut: [5, 14, 27] },
  { key: "reel", to: newImport("reel"), seed: 7, cut: [8, 20], keep: [14] },
  { key: "photos", to: "/s/new", seed: 8 },
  { key: "batch", to: "/batch", seed: 9 },
];

/** A fixed pseudo-waveform: the same every render, so the card never flickers. */
function bars(seed: number, keep: number[], cut: number[], n: number) {
  const near = (at: number[], i: number) => at.some((x) => Math.abs((x * n) / 34 - i) <= 1);
  return Array.from({ length: n }, (_, i) => {
    const r = Math.abs(Math.sin(seed * 12.9898 + i * 78.233) * 43758.5453) % 1;
    const kind = near(keep, i) ? "on" : near(cut, i) ? "cut" : "";
    return { h: kind === "on" ? 26 + Math.round(r * 6) : kind === "cut" ? 5 : 8 + Math.round(r * 14), kind };
  });
}

/** What the card makes, shown on real footage: the timeline with its kept (yellow) and cut (red) parts. */
function Art({ card }: { card: Card }) {
  const { key, seed, keep, cut, frame } = card;
  const many = PICTURES[key];
  return (
    <span className={`cat-art${many ? " many" : ""}`} aria-hidden="true">
      {(many ?? [PICTURE[key]]).map((src) => <img key={src} src={src} alt="" decoding="async" />)}
      {(keep || cut) && (
        <span className="cat-wave">
          {bars(seed, keep ?? [], cut ?? [], key === "clip" ? 68 : 34).map((b, i) => <i key={i} className={b.kind} style={{ height: b.h }} />)}
        </span>
      )}
      {frame !== undefined && <span className="cat-frame" style={{ left: `${frame}%` }} />}
    </span>
  );
}

/** The nine things Vedit makes, in a grid, plus the button for people who are not sure which one they want. */
export default function CategoryMenu() {
  return (
    <>
      <div className="cat-head">
        <p className="cat-hint">{t("home.menu.pick")}</p>
        <Link className="primary" to={importFor("talk")}>{t("home.tile.clip.cta")}</Link>
      </div>
      <ul className="cat-grid" aria-label={t("home.tiles.label")}>
        {CARDS.map((card) => {
          const { key, to, isNew } = card;
          return (
            <li key={key} className={`cat-item cat-${key}`}>
              <div className="cat-card">
                <Art card={card} />
                {isNew && <span className="cat-new">{t("home.menu.new")}</span>}
                <span className="cat-text">
                  <span id={`cat-${key}-t`} className="cat-title">{t(`home.tile.${key}.title`)}</span>
                  <span id={`cat-${key}-d`} className="cat-desc">{t(`home.tile.${key}.desc`)}</span>
                  {/* its ::after covers the whole card, so a click anywhere opens it */}
                  <Link id={`cat-${key}-c`} className="cat-cta" to={to} data-tile aria-labelledby={`cat-${key}-t cat-${key}-c`} aria-describedby={`cat-${key}-d`}>
                    {t(`home.tile.${key}.cta`)}
                  </Link>
                </span>
              </div>
              <Link className="cat-tour" to={guidePath(key)} aria-describedby={`cat-${key}-t`}>{t("home.menu.tour")}</Link>
            </li>
          );
        })}
      </ul>
    </>
  );
}
