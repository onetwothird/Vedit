import { useState } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import Screen from "../components/Screen";
import { t } from "../i18n/t";
import { SAMPLES, isGuideKey, startFor, waveBars, type GuideKey } from "../lib/guides";
import { PICTURE, PICTURES } from "./home/pictures";
import "./guide.css";

const STEPS = [1, 2, 3] as const;

/** One picture per step, on the category's own footage: the video arriving, its best moments found, a clip finished. */
function StepArt({ k, n }: { k: GuideKey; n: 1 | 2 | 3 }) {
  return (
    <div className={`gd-art gd-art-${n}`} aria-hidden="true">
      <img src={PICTURE[k]} alt="" />
      {n === 2 && (
        <span className="gd-wave">
          {waveBars(4, [6, 7, 18, 19, 27], 30).map((b, i) => <i key={i} className={b.on ? "on" : ""} style={{ height: b.h }} />)}
        </span>
      )}
      {n === 3 && <span className="gd-frame"><img src={PICTURE[k]} alt="" /><b /></span>}
    </div>
  );
}

function Sample({ k, i }: { k: GuideKey; i: 1 | 2 | 3 }) {
  const s = SAMPLES[k][i - 1];
  return (
    <li className="gd-sample" data-sample>
      <div className={`gd-thumb a${s.aspect.replace(":", "x")}`} aria-hidden="true">
        <img src={(PICTURES[k] ?? [])[i - 1] ?? PICTURE[k]} alt="" style={{ objectPosition: `${i * 30 - 10}% 40%` }} />
        <span className="gd-wave">
          {waveBars(i + 10, s.hot, 32).map((b, j) => <i key={j} className={b.on ? "on" : ""} style={{ height: b.h }} />)}
        </span>
      </div>
      <div className="gd-meta">
        <span className="gd-tag">{t("guide.example")}</span>
        <strong>{t(`guide.${k}.sample${i}.title`)}</strong>
        <span>{t(`guide.${k}.sample${i}.why`)}</span>
        {s.score > 0 && <span className="gd-score-n"><span>{s.aspect}</span><span>{t("guide.score", { n: s.score })}</span></span>}
      </div>
    </li>
  );
}

/** What a home card does: a plain sentence, a three-step tour, and sample works. Start is one click away at any point. */
export default function Guide() {
  const { key } = useParams();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  if (!isGuideKey(key)) return <Navigate to="/" replace />;
  const go = startFor(key);
  const last = step === 3;
  return (
    <Screen>
      <div className="gd">
        <Link className="gd-back" to="/">{t("guide.back")}</Link>
        <h1 className="title">{t(`home.tile.${key}.title`)}</h1>
        <p className="gd-lead">{t(`guide.${key}.lead`)}</p>
        <div className="gd-start">
          <Link className="primary" to={go}>{t(`home.tile.${key}.cta`)}</Link>
          {key !== "photos" && key !== "batch" && (
            <Link className="gd-tour-link" to={`${go}${go.includes("?") ? "&" : "?"}tour=1`}>{t("guide.tour.start")}</Link>
          )}
          <span>{t("guide.start.note")}</span>
        </div>

        <section className="gd-sec" aria-labelledby="gd-tour">
          <h2 id="gd-tour" className="gd-h">{t("guide.tour")}</h2>
          <div className="gd-tour">
            <div className="gd-tabs" role="tablist" aria-label={t("guide.tour.label")}>
              {STEPS.map((n) => (
                <button key={n} type="button" role="tab" id={`gd-tab-${n}`} aria-selected={step === n} aria-controls="gd-panel"
                  tabIndex={step === n ? 0 : -1} className={step === n ? "on" : ""} onClick={() => setStep(n)}>
                  <span className="gd-n">{n}</span>
                  <span>{t(`guide.${key}.step${n}.title`)}</span>
                </button>
              ))}
            </div>
            <div className="gd-panel" role="tabpanel" id="gd-panel" aria-labelledby={`gd-tab-${step}`}>
              <StepArt k={key} n={step} />
              <div className="gd-copy">
                <span className="gd-kicker">{t("guide.step", { n: step })}</span>
                <h3>{t(`guide.${key}.step${step}.title`)}</h3>
                <p>{t(`guide.${key}.step${step}.text`)}</p>
                <div className="gd-nav">
                  <button type="button" className="secondary" onClick={() => setStep((step - 1) as 1 | 2 | 3)} disabled={step === 1}>{t("guide.prev")}</button>
                  {last ? (
                    <Link className="primary" to={go}>{t(`home.tile.${key}.cta`)}</Link>
                  ) : (
                    <button type="button" className="primary" onClick={() => setStep((step + 1) as 1 | 2 | 3)}>{t("guide.next")}</button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="gd-sec" aria-labelledby="gd-samples">
          <h2 id="gd-samples" className="gd-h">{t("guide.samples")}</h2>
          <p className="gd-note">{t("guide.samples.note")}</p>
          <ul className="gd-samples">
            {([1, 2, 3] as const).map((i) => <Sample key={i} k={key} i={i} />)}
          </ul>
        </section>
      </div>
    </Screen>
  );
}
