import { useEffect, useState } from "react";
import type { Job, Language } from "../engine/types";
import { t } from "../i18n/t";
import { languageName } from "../lib/languages";
import LanguagePicker from "./LanguagePicker";

/** The words came out in the wrong language: Vedit listens to the video again in the right one and keeps the cuts. */
export default function ListenAgain({ language, job, onListen, onCancel }: {
  /** The language the video was read in. */
  language: Language;
  job: Job | undefined;
  onListen(language: Language): Promise<void>;
  onCancel(): void;
}) {
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState<Language>(language);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const running = job?.state === "queued" || job?.state === "running";
  useEffect(() => setTo(language), [language]);
  useEffect(() => {
    if (job?.state === "done") setOpen(false);
  }, [job?.state]);

  if (running) {
    const pct = Math.round(job.pct);
    return (
      <div className="ed-listen on" role="status">
        <p>{t(job.stage === "model" ? "edit.listen.model" : "edit.listen.busy", { pct })}</p>
        <div className="meter" role="progressbar" aria-label={t("edit.listen.progress")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
          <i style={{ width: `${pct}%` }} />
        </div>
        <p className="ed-hint">{t("edit.listen.busy.hint")}</p>
        <button type="button" className="secondary" onClick={onCancel}>{t("edit.listen.cancel")}</button>
      </div>
    );
  }
  if (!open) {
    return (
      <div className="ed-listen">
        <span>{t("edit.listen.now", { language: languageName(language) })}</span>
        <button type="button" className="secondary" onClick={() => setOpen(true)}>{t("edit.listen.open")}</button>
      </div>
    );
  }
  async function start() {
    setError(null);
    setStarting(true);
    try {
      await onListen(to);
    } catch (e) {
      setError(e instanceof Error ? e.message : t("edit.listen.failed"));
    } finally {
      setStarting(false);
    }
  }
  const failed = job?.state === "failed" ? job.error || t("edit.listen.failed") : null;
  return (
    <div className="ed-listen on">
      <LanguagePicker label={t("edit.listen.label")} value={to} onChange={setTo} />
      <p className="ed-hint">{t("edit.listen.hint")}</p>
      {(error ?? failed) && <p className="error" role="alert">{error ?? failed}</p>}
      <span className="row">
        <button type="button" className="primary" disabled={starting} onClick={() => void start()}>{t("edit.listen.go")}</button>
        <button type="button" className="secondary" onClick={() => setOpen(false)}>{t("edit.listen.close")}</button>
      </span>
    </div>
  );
}
