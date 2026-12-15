import { Link } from "react-router-dom";
import { t } from "../../i18n/t";
import { guidePath, isGuideKey } from "../../lib/guides";
import { importFor, newImport } from "../../lib/projectKind";
import "./category.css";

type Card = { key: string; to: string; isNew?: boolean; seed: number; hot: number[] };

const CARDS: Card[] = [
  { key: "clip", to: importFor("talk"), seed: 1, hot: [6, 17, 27] },
  { key: "game", to: importFor("game"), isNew: true, seed: 2, hot: [4, 5, 15, 16, 28] },
  { key: "tutorial", to: importFor("tutorial"), isNew: true, seed: 3, hot: [9, 22] },
  { key: "webinar", to: importFor("webinar"), isNew: true, seed: 4, hot: [8, 19, 30] },
  { key: "event", to: importFor("event"), isNew: true, seed: 5, hot: [3, 12, 24] },
  { key: "vlog", to: newImport("vlog"), seed: 6, hot: [] },
  { key: "reel", to: newImport("reel"), seed: 7, hot: [] },
  { key: "photos", to: "/s/new", seed: 8, hot: [] },
  { key: "batch", to: "/batch", seed: 9, hot: [] },
];

/** A fixed pseudo-waveform: the same every render, so the card never flickers. */
function bars(seed: number, hot: number[]) {
  return Array.from({ length: 34 }, (_, i) => {
    const r = Math.abs(Math.sin(seed * 12.9898 + i * 78.233) * 43758.5453) % 1;
    const on = hot.some((h) => Math.abs(h - i) <= 1);
    return { h: on ? 34 + Math.round(r * 6) : 8 + Math.round(r * 14), on };
  });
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
        {CARDS.map(({ key, to, isNew, seed, hot }) => (
          <li key={key}>
            <Link className="cat-card" to={to} data-tile aria-labelledby={`cat-${key}-t`} aria-describedby={`cat-${key}-d`}>
              <span className="cat-art" aria-hidden="true">
                {bars(seed, hot).map((b, i) => <i key={i} className={b.on ? "on" : ""} style={{ height: b.h }} />)}
              </span>
              <span className="cat-title">
                <span id={`cat-${key}-t`}>{t(`home.tile.${key}.title`)}</span>
                {isNew && <span className="cat-new">{t("home.menu.new")}</span>}
              </span>
              <span id={`cat-${key}-d`} className="cat-desc">{t(`home.tile.${key}.desc`)}</span>
              <span className="cat-cta">{t(`home.tile.${key}.cta`)}</span>
            </Link>
            {isGuideKey(key) && (
              <Link className="cat-tour" to={guidePath(key)} aria-describedby={`cat-${key}-t`}>{t("home.menu.tour")}</Link>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}
