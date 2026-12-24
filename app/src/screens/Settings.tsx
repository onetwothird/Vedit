import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../auth/auth";
import LanguagePicker from "../components/LanguagePicker";
import Avatar from "../components/Avatar";
import Screen from "../components/Screen";
import TourCoach from "../components/TourCoach";
import { getTours, resetTours, setTours } from "../lib/prefs";
import UsageMeter from "../components/UsageMeter";
import UploadList, { type UploadRow } from "../components/UploadList";
import { engine, isTauri } from "../engine/client";
import { isWeb } from "../engine/flavor";
import { setSyncEnabled, syncEnabled, useSync } from "../sync/sync";
import { useJob } from "../engine/events";
import type { AssetKind, Brand, CaptionTrack, Language, ModelStatus, Platform } from "../engine/types";
import { CAPTION_FONTS, DEFAULT_CAPTION_FONT } from "../edit/captionFonts";
import CaptionOverlay from "../preview/CaptionOverlay";
import { t, tw } from "../i18n/t";
import { acceptFor, baseName, loadAiKey, pickFileNative, pickFilesWeb, pickFolderNative, removeAiKey, saveAiKey } from "../lib/native";
import { rememberAssetInfo, useAssetNames } from "../lib/assetInfo";
import { UploadError, kindOfName, uploadAsset } from "../lib/upload";
import {
  getAiProvider, getLanguage, getPlatform, getSettings, saveSettings, setAiProvider, setLanguage, setPlatform,
  type AiProvider, type Settings as SettingsState,
} from "../lib/prefs";
import { appVersion, checkForUpdate, restartApp, type FoundUpdate } from "../lib/updates";
import { getTheme, onThemeChange, switchTheme, type Theme } from "../theme/theme";
import poster from "./home/podcast-poster.jpg";

const PLATFORMS: Platform[] = ["reels", "shorts", "tiktok"];
const PROVIDERS: AiProvider[] = ["anthropic", "openai"];
const THEMES: Theme[] = ["dark", "light"];

/** One setting: its name and what it does on the left, the control on the right (stacked on a phone).
    A group of radio buttons takes its name and explanation from the row. */
function Row({ label, note, radios, children }: { label: string; note?: ReactNode; radios?: boolean; children: ReactNode }) {
  const id = useId();
  const named = radios ? { role: "radiogroup", "aria-labelledby": id, "aria-describedby": note ? `${id}-n` : undefined } : {};
  return (
    <div className="set-row">
      <div className="set-row-text">
        <span className="set-row-label" id={id}>{label}</span>
        {note && <p className="set-note" id={`${id}-n`}>{note}</p>}
      </div>
      <div className="set-row-control" {...named}>{children}</div>
    </div>
  );
}

function Options<T extends string>(props: { name: string; options: { value: T; label: string }[]; value: T; onChange(v: T): void }) {
  return (
    <div className="seg">
      {props.options.map((o) => (
        <label key={o.value} className="seg-opt">
          <input type="radio" name={props.name} value={o.value} checked={props.value === o.value} onChange={() => props.onChange(o.value)} />
          <span>{o.label}</span>
        </label>
      ))}
    </div>
  );
}

function Seg<T extends string>(props: {
  legend: string;
  name: string;
  options: { value: T; label: string }[];
  value: T;
  onChange(v: T): void;
}) {
  return (
    <fieldset className="field">
      <legend>{props.legend}</legend>
      <Options {...props} />
    </fieldset>
  );
}

const ALL_SECTIONS = ["account", "usage", "general", "ai", "models", "brand", "updates"] as const;
type SectionId = (typeof ALL_SECTIONS)[number];
/** The website has no speech models to manage (the server owns them); only it shows usage. */
const WEB_SECTIONS: SectionId[] = ALL_SECTIONS.filter((id) => id !== "models");
const DESKTOP_SECTIONS: SectionId[] = ALL_SECTIONS.filter((id) => id !== "usage");

/* Section icons, in the app's stroke style (1.7, round caps). */
const ICONS: Record<SectionId, ReactNode> = {
  account: <><circle cx="12" cy="8" r="3.6" /><path d="M5 20c.6-3.6 3.4-5.6 7-5.6s6.4 2 7 5.6" /></>,
  general: <><path d="M4 7h9M17 7h3M4 17h3M11 17h9" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="17" r="2" /></>,
  ai: <><path d="M10 4.5 11.6 9 16 10.5 11.6 12 10 16.5 8.4 12 4 10.5 8.4 9z" /><path d="M17.5 14.5v5M15 17h5" /></>,
  usage: <><path d="M4 18V9M10 18V5M16 18v-6M22 18H2" /></>,
  models: <path d="M4 10.5v3M8 7v10M12 4v16M16 8v8M20 10.5v3" />,
  brand: <><path d="M12 3.5a8.5 8.5 0 1 0 0 17c1 0 1.6-.7 1.6-1.5 0-.9-.6-1.3-.6-2.1 0-.9.7-1.5 1.6-1.5h2.1a3.8 3.8 0 0 0 3.8-3.8c0-4.4-3.8-8.1-8.5-8.1z" /><circle cx="7.8" cy="11" r=".9" /><circle cx="10.5" cy="7.4" r=".9" /><circle cx="15" cy="7.8" r=".9" /></>,
  updates: <><path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" /><path d="M19.5 4.5v4h-4" /></>,
};

function Section({ id, title, note, children }: { id: SectionId; title: string; note?: string; children: ReactNode }) {
  const head = useId();
  return (
    <section className="set-sec" id={id} aria-labelledby={head} tabIndex={-1}>
      <header className="set-head">
        <h2 id={head}>{title}</h2>
        {note && <p className="set-note">{note}</p>}
      </header>
      {children}
    </section>
  );
}

// ---- account ------------------------------------------------------------------------------------------------------

function AccountSection() {
  const { account, signOut } = useAuth();
  const navigate = useNavigate();
  return (
    <Section id="account" title={t("settings.account")}>
      {account ? (
        <div className="set-account">
          <Avatar account={account} size="lg" />
          <span className="who">
            <span className="who-name">{account.name}</span>
            {account.email && <span className="who-email" title={account.email}>{account.email}</span>}
            <span className={`plan ${account.plan}`}>{t(`menu.plan.${account.plan}`)}</span>
          </span>
          <button
            type="button"
            className="secondary"
            onClick={async () => {
              await signOut();
              navigate("/signin");
            }}
          >
            {t("menu.account.signout")}
          </button>
        </div>
      ) : (
        <div className="set-account out">
          <span className="set-note">{t("settings.account.signedout")}</span>
          <Link className="primary" to="/signin">{t("settings.account.signin")}</Link>
        </div>
      )}
      {account && <SyncSetting />}
    </Section>
  );
}

/** "Sync projects with your account": the desktop app only (the website is the cloud), while signed in. */
function SyncSetting() {
  const sync = useSync();
  const [on, setOn] = useState(syncEnabled);
  if (!sync.available) return null;
  return (
    <div className="set-sync">
      <label className="sync-switch">
        <input
          type="checkbox"
          role="switch"
          checked={on}
          aria-describedby="set-sync-note"
          onChange={(e) => {
            setOn(e.target.checked);
            setSyncEnabled(e.target.checked);
          }}
        />
        <span>{t("settings.sync.label")}</span>
      </label>
      <p id="set-sync-note" className="set-note">{t("settings.sync.note")}</p>
    </div>
  );
}

function UsageSection() {
  return (
    <Section id="usage" title={t("settings.usage")}>
      <UsageMeter />
    </Section>
  );
}

// ---- general ------------------------------------------------------------------------------------------------------

function GeneralSection() {
  const [language, setLang] = useState<Language>(getLanguage);
  const [platform, setPlat] = useState<Platform>(getPlatform);
  const [theme, setThemeState] = useState<Theme>(getTheme);
  const [settings, setSettings] = useState<SettingsState>(getSettings);
  const desktop = isTauri();
  const [tours, setToursState] = useState(getTours);
  const [replayed, setReplayed] = useState(false);

  useEffect(() => onThemeChange(setThemeState), []);

  function update(next: SettingsState) {
    setSettings(next);
    saveSettings(next);
  }

  async function chooseFolder() {
    try {
      const path = await pickFolderNative();
      if (path) update({ outputMode: "folder", outputFolder: path });
    } catch {
      // the dialog failed to open: nothing changes
    }
  }

  return (
    <Section id="general" title={t("settings.general")}>
      <Row label={t("settings.language")} note={t("settings.language.note")}>
        <LanguagePicker
          bare
          label={t("settings.language")}
          value={language}
          onChange={(v) => {
            setLang(v);
            setLanguage(v);
          }}
        />
      </Row>
      <Row label={t("settings.platform")} note={t("settings.platform.note")} radios>
        <Options<Platform>
          name="platform"
          options={PLATFORMS.map((p) => ({ value: p, label: t(`import.platform.${p}`) }))}
          value={platform}
          onChange={(v) => {
            setPlat(v);
            setPlatform(v);
          }}
        />
      </Row>
      <Row label={t("settings.theme")} note={t("settings.theme.note")} radios>
        <div className="set-themes">
          {THEMES.map((th) => (
            <label key={th} className={`set-theme ${th}`}>
              <input type="radio" name="theme" value={th} checked={theme === th} onChange={() => switchTheme(th)} />
              {/* a small window of the app in that theme */}
              <span className="set-theme-win" aria-hidden="true"><i /><b /><b /><b /></span>
              <span className="set-theme-name">{t(`settings.theme.${th}`)}</span>
            </label>
          ))}
        </div>
      </Row>
      <Row label={t("settings.tours")} note={t("settings.tours.note")} radios>
        <Options<"on" | "off">
          name="tours"
          options={(["on", "off"] as const).map((v) => ({ value: v, label: t(`settings.tours.${v}`) }))}
          value={tours ? "on" : "off"}
          onChange={(v) => {
            setTours(v === "on");
            setToursState(v === "on");
          }}
        />
        <button type="button" className="secondary" onClick={() => { resetTours(); setReplayed(true); }}>{t("settings.tours.replay")}</button>
        {replayed && <p className="set-note" role="status">{t("settings.tours.replayed")}</p>}
      </Row>
      {!isWeb() && (
        <Row label={t("settings.output")} note={desktop ? undefined : t("settings.output.browser")} radios>
          <div className="seg">
            <label className="seg-opt">
              <input type="radio" name="output" checked={settings.outputMode === "next"} onChange={() => update({ ...settings, outputMode: "next" })} />
              <span>{t("settings.output.next")}</span>
            </label>
            <label className="seg-opt">
              <input
                type="radio"
                name="output"
                checked={settings.outputMode === "folder"}
                disabled={!desktop}
                onChange={() => (settings.outputFolder ? update({ ...settings, outputMode: "folder" }) : void chooseFolder())}
                onClick={() => settings.outputMode === "folder" && desktop && void chooseFolder()}
              />
              <span>{t("settings.output.folder")}</span>
            </label>
          </div>
          {settings.outputMode === "folder" && settings.outputFolder && (
            <p className="set-note mono-line" title={settings.outputFolder}>{t("settings.output.chosen", { path: settings.outputFolder })}</p>
          )}
        </Row>
      )}
    </Section>
  );
}

// ---- AI key -------------------------------------------------------------------------------------------------------

function AiSection() {
  const [provider, setProvider] = useState<AiProvider>(() => getAiProvider() ?? "anthropic");
  const [key, setKey] = useState(""); // what is being typed; a saved key is never put back into the field
  const [saved, setSaved] = useState(false);
  const [shown, setShown] = useState(false);
  const [status, setStatus] = useState<{ text: string; bad: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const inputId = useId();
  const inputEl = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let live = true;
    setKey("");
    setStatus(null);
    loadAiKey(provider).then(
      (k) => live && setSaved(!!k),
      () => live && setSaved(false),
    );
    return () => {
      live = false;
    };
  }, [provider]);

  const say = (text: string, bad = false) => setStatus({ text, bad });

  async function save() {
    const k = key.trim();
    if (!k) {
      inputEl.current?.focus();
      return say(t("settings.ai.empty"), true);
    }
    try {
      await saveAiKey(provider, k);
      setAiProvider(provider);
      setKey("");
      setSaved(true);
      say(tw("settings.ai.saved"));
    } catch {
      say(t("settings.ai.err.store"), true);
    }
  }

  async function remove() {
    if (!saved) return say(tw("settings.ai.nothing"), true);
    try {
      await removeAiKey(provider);
      setSaved(false);
      say(t("settings.ai.removed"));
    } catch {
      say(t("settings.ai.err.store"), true);
    }
  }

  async function test() {
    let k = key.trim();
    if (!k) {
      try {
        k = (await loadAiKey(provider)) ?? "";
      } catch {
        return say(t("settings.ai.err.store"), true);
      }
    }
    if (!k) return say(t("settings.ai.empty"), true);
    setBusy(true);
    say(t("settings.ai.testing"));
    try {
      const res = await engine.testAi({ provider, api_key: k });
      if (res.ok) say(t("settings.ai.ok"));
      else if (res.error === "rejected" || res.error === "network") say(t(`settings.ai.err.${res.error}`), true);
      else say(t("settings.ai.err.generic", { code: res.error }), true);
    } catch {
      say(tw("settings.ai.err.engine"), true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section id="ai" title={t("settings.ai")} note={tw("settings.ai.note")}>
      <Row label={t("settings.ai.provider")} radios>
        <Options<AiProvider>
          name="provider"
          options={PROVIDERS.map((p) => ({ value: p, label: t(`settings.ai.${p}`) }))}
          value={provider}
          onChange={(p) => {
            setProvider(p);
            setAiProvider(p);
          }}
        />
      </Row>
      <form className="set-row" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <div className="set-row-text">
          <label htmlFor={inputId} className="set-row-label">{t("settings.ai.key")}</label>
          <p className={status?.bad ? "error" : `set-note${saved ? " set-ok" : ""}`} role="status">
            {status?.text ?? (saved ? tw("settings.ai.saved") : tw("settings.ai.none"))}
          </p>
        </div>
        <div className="set-row-control">
          <div className="set-key">
            <input
              id={inputId}
              ref={inputEl}
              className="ed-input"
              type={shown ? "text" : "password"}
              value={key}
              onChange={(e) => setKey(e.target.value)}
              placeholder={saved ? t("settings.ai.placeholder") : ""}
              autoComplete="off"
              spellCheck={false}
            />
            <button type="button" className="set-show" aria-pressed={shown} onClick={() => setShown((s) => !s)}>
              {shown ? t("settings.ai.hide") : t("settings.ai.show")}
            </button>
          </div>
          <div className="row wrap">
            <button type="submit" className="primary">{tw("settings.ai.save")}</button>
            <button type="button" className="secondary" onClick={test} disabled={busy}>{t("settings.ai.test")}</button>
            <button type="button" className="secondary" onClick={remove}>{t("settings.ai.remove")}</button>
          </div>
        </div>
      </form>
    </Section>
  );
}

// ---- language models ----------------------------------------------------------------------------------------------

const sizeText = (mb: number): string => (mb >= 1000 ? `${(mb / 1000).toFixed(1)} GB` : `${Math.round(mb)} MB`);

function ModelRow({ name, info, onChanged, onError }: {
  name: string;
  info: ModelStatus[string];
  onChanged(next: ModelStatus): void;
  onError(msg: string): void;
}) {
  const [jobId, setJobId] = useState<string | undefined>();
  const [working, setWorking] = useState(false);
  const job = useJob(jobId);
  const named = t(`settings.model.${name}`);
  const label = named === `settings.model.${name}` ? name : named;
  const running = job?.state === "queued" || job?.state === "running";
  const pct = Math.round(job?.pct ?? 0);

  useEffect(() => {
    if (!job) return;
    if (job.state === "done") {
      setJobId(undefined);
      engine.models().then(onChanged, () => undefined);
    } else if (job.state === "failed" || job.state === "cancelled") {
      setJobId(undefined);
      onError(t("settings.model.failed"));
    }
    // onChanged and onError only set state in the parent
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job?.state]);

  async function download() {
    setWorking(true);
    try {
      const j = await engine.downloadModel(name);
      setJobId(j.id);
    } catch {
      onError(t("settings.model.failed"));
    } finally {
      setWorking(false);
    }
  }

  async function remove() {
    setWorking(true);
    try {
      onChanged(await engine.deleteModel(name));
    } catch (e) {
      onError((e as { code?: string }).code === "busy" ? t("settings.model.busy") : t("settings.model.failed"));
    } finally {
      setWorking(false);
    }
  }

  return (
    <li className={`model-row${info.installed ? " installed" : ""}`}>
      <svg className="model-glyph" viewBox="0 0 20 20" aria-hidden="true">
        {[5, 9, 14, 7, 11, 4].map((h, i) => <rect key={i} x={1.5 + i * 3} y={10 - h / 2} width="1.8" height={h} rx=".9" />)}
      </svg>
      <div className="model-info">
        <span className="model-name">{label}</span>
        <span className="model-size mono">{sizeText(info.size_mb)}</span>
      </div>
      {running ? (
        <div className="model-progress">
          <div className="meter" role="progressbar" aria-label={t("settings.model.progress", { name: label })} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
            <i style={{ width: `${pct}%` }} />
          </div>
          <span className="mono">{pct}%</span>
        </div>
      ) : (
        <>
          <span className={`model-state${info.installed ? " ok" : ""}`}>{info.installed ? t("settings.model.installed") : t("settings.model.missing")}</span>
          {info.installed ? (
            <button type="button" className="secondary" onClick={remove} disabled={working}>{t("settings.model.delete")}</button>
          ) : (
            <button type="button" className="secondary" onClick={download} disabled={working}>{t("settings.model.download")}</button>
          )}
        </>
      )}
    </li>
  );
}

function ModelsSection() {
  const [models, setModels] = useState<ModelStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    engine.models().then(
      (m) => live && setModels(m),
      () => live && setError(t("settings.models.error")),
    );
    return () => {
      live = false;
    };
  }, []);

  return (
    <Section id="models" title={t("settings.models")} note={t("settings.models.note")}>
      {models ? (
        <ul className="model-list">
          {Object.entries(models).map(([name, info]) => (
            <ModelRow
              key={name}
              name={name}
              info={info}
              onChanged={(m) => {
                setModels(m);
                setError(null);
              }}
              onError={setError}
            />
          ))}
        </ul>
      ) : (
        !error && <p className="set-note">{t("settings.models.loading")}</p>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </Section>
  );
}

// ---- brand kit ----------------------------------------------------------------------------------------------------

const EMPTY_BRAND: Brand = { font: "", caption_color: "", highlight: "", logo: "", intro: "", outro: "", music: "" };
type FileKey = "logo" | "intro" | "outro" | "music" | "lut" | "font";
const FILE_KINDS: Record<FileKey, { name: string; extensions: string[]; accept: string; asset: AssetKind }> = {
  logo: { name: "settings.dialog.image", extensions: ["png", "jpg", "jpeg", "webp", "svg"], accept: "image/*", asset: "image" },
  intro: { name: "settings.dialog.video", extensions: ["mp4", "mov", "m4v", "mkv", "webm"], accept: "video/*", asset: "video" },
  outro: { name: "settings.dialog.video", extensions: ["mp4", "mov", "m4v", "mkv", "webm"], accept: "video/*", asset: "video" },
  music: { name: "settings.dialog.audio", extensions: ["mp3", "m4a", "aac", "wav", "flac", "ogg"], accept: "audio/*", asset: "audio" },
  // the website only: a colour look and the card fonts
  lut: { name: "settings.brand.lut", extensions: ["cube"], accept: ".cube", asset: "lut" },
  font: { name: "settings.brand.font", extensions: ["ttf", "otf"], accept: ".ttf,.otf", asset: "font" },
};
/** Card font files by weight (scripts/brand.py): titles in ExtraBold, subtitles in SemiBold. */
const FONT_WEIGHTS = ["ExtraBold", "SemiBold", "Bold"] as const;

function FileField({ id, label, value, kind, onChange }: { id: string; label: string; value: string; kind: FileKey; onChange(v: string): void }) {
  const input = useRef<HTMLInputElement>(null);
  const spec = FILE_KINDS[kind];
  const web = isWeb();
  // the website: the chosen file is uploaded to the library first; the kit keeps its `asset:` reference
  const [row, setRow] = useState<UploadRow | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const sending = useRef<AbortController | null>(null);
  useEffect(() => () => sending.current?.abort(), []);

  async function upload() {
    const [file] = await pickFilesWeb(acceptFor(spec.extensions), false);
    if (!file) return;
    setSendError(null);
    if (kindOfName(file.name) !== spec.asset) {
      setSendError(t("upload.unsupported", { name: file.name }));
      return;
    }
    const ctl = new AbortController();
    sending.current = ctl;
    setRow({ id: file.name, name: file.name, pct: 0 });
    try {
      const { ref } = await uploadAsset(file, spec.asset, (pct) => setRow((r) => (r ? { ...r, pct } : r)), ctl.signal);
      rememberAssetInfo(ref, file.name, spec.asset);
      onChange(ref);
    } catch (e) {
      if (!ctl.signal.aborted) setSendError(e instanceof Error ? e.message : t("upload.failed"));
    } finally {
      setRow(null);
      sending.current = null;
    }
  }

  async function choose() {
    if (web) {
      if (!row) await upload().catch((e) => setSendError(e instanceof UploadError ? e.message : t("upload.failed")));
      return;
    }
    if (isTauri()) {
      try {
        const path = await pickFileNative(t(spec.name), spec.extensions);
        if (path) onChange(path);
      } catch {
        // the dialog failed to open: nothing changes
      }
    } else {
      input.current?.click();
    }
  }

  return (
    <div className="field">
      <span className="field-label" id={`${id}-l`}>{label}</span>
      <div className="set-file" role="group" aria-labelledby={`${id}-l`}>
        <span className={`set-file-name${value ? "" : " none"}`} title={web ? undefined : value}>{value ? baseName(value) : t("settings.brand.none")}</span>
        <button type="button" className="secondary" onClick={choose} disabled={!!row}>{t("settings.brand.choose")}</button>
        {value && <button type="button" className="secondary" disabled={!!row} onClick={() => onChange("")}>{t("settings.brand.clear")}</button>}
        {!web && <input
          ref={input}
          id={id}
          type="file"
          accept={spec.accept}
          aria-labelledby={`${id}-l`}
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) onChange(f.name); // a browser has only the name; the desktop app has the full path
          }}
        />}
      </div>
      {row && <UploadList rows={[row]} onCancel={() => sending.current?.abort()} />}
      {sendError && <p className="error" role="alert">{sendError}</p>}
    </div>
  );
}

const CAPTION_STYLES = ["pop", "box", "clean", "karaoke", "emoji"] as const;
type CaptionStyle = (typeof CAPTION_STYLES)[number];

/**
 * A one-group caption track drawn the way scripts/captions.py draws `style` on a 9:16 video (its default size, outline,
 * baseline, box and capitals), held while its second word is half spoken, for the real CaptionOverlay to paint.
 */
export function sampleTrack(style: CaptionStyle, font: string, color: string, highlight: string): { track: CaptionTrack; at: number } {
  const clean = style === "clean";
  const box = style === "box";
  const texts = [t("settings.brand.sample.before"), t("settings.brand.sample.word"), ...t("settings.brand.sample.after").split(" ")]
    .slice(0, clean ? 10 : 3);
  const words = texts.map((text, i) => ({
    text, start: i * 0.4, end: i * 0.4 + 0.38, hl_start: i * 0.4, hl_end: (i + 1) * 0.4, speaker: null,
    ...(style === "emoji" && i === 1 ? { emoji: "🔥" } : {}),
  }));
  const size = clean ? 0.058 * 9 / 16 : 0.085 * 9 / 16; // a share of the width, as a share of the 9:16 frame height
  const fontName = font || DEFAULT_CAPTION_FONT;
  return {
    at: 0.6,
    track: {
      style, font: fontName, bold: !CAPTION_FONTS.some((f) => f.family === fontName && f.single),
      size_frac: size, baseline_frac: clean ? 0.07 : 0.24, uppercase: !clean, color, highlight,
      outline_frac: size * (clean ? 0.06 : 0.07), active_scale: 108, outline_color: "#000000", shadow: box ? 0 : 1,
      back_color: box ? "#000000" : null, back_alpha: box ? 0.5608 : null, speaker_colors: {},
      events: [{ start: 0, end: words.length * 0.4, words }],
    },
  };
}

/**
 * What the brand kit does: a 9:16 frame with a sample caption in the chosen font and colours, drawn by the editor's own
 * caption renderer in each style (the style itself is picked per clip, so this choice only changes the preview).
 */
function CaptionPreview({ brand }: { brand: Brand }) {
  const [style, setStyle] = useState<CaptionStyle>("pop");
  const frame = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const measure = () => setHeight(el.clientHeight);
    measure();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);
  const font = brand.font.replace(/["\\;{}]/g, "").trim();
  const { track, at } = sampleTrack(style, font, brand.caption_color || "#FFFFFF", brand.highlight || "#FFD400");
  return (
    <figure className="cap-preview" data-style={style}>
      <div className="cap-frame" ref={frame} aria-hidden="true">
        <img src={poster} alt="" loading="lazy" decoding="async" />
        {height > 0 && <CaptionOverlay track={track} outT={at} frameHeight={height} />}
      </div>
      <div className="cap-styles">
        <Seg<CaptionStyle>
          legend={t("settings.brand.style")} name="cap-preview-style" value={style} onChange={setStyle}
          options={CAPTION_STYLES.map((s) => ({ value: s, label: t(`edit.cap.style.${s}`) }))}
        />
      </div>
      <figcaption>{t("settings.brand.preview")}</figcaption>
    </figure>
  );
}

function BrandSection() {
  const web = isWeb();
  const [brand, setBrand] = useState<Brand>(web ? { ...EMPTY_BRAND, lut: "", fonts: {} } : EMPTY_BRAND);
  useAssetNames([brand.logo, brand.intro, brand.outro, brand.music, brand.lut, ...Object.values(brand.fonts ?? {})]);
  const [loaded, setLoaded] = useState(false);
  const [status, setStatus] = useState<{ text: string; bad: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const base = useId();

  useEffect(() => {
    let live = true;
    engine.brand().then(
      (b) => {
        if (!live) return;
        setBrand(web ? { ...EMPTY_BRAND, lut: "", ...b, fonts: { ...(b.fonts ?? {}) } } : { ...EMPTY_BRAND, ...b });
        setLoaded(true);
      },
      () => live && setStatus({ text: t("settings.brand.loaderror"), bad: true }),
    );
    return () => {
      live = false;
    };
  }, []);

  const set = (patch: Partial<Brand>) => {
    setBrand((b) => ({ ...b, ...patch }));
    setDirty(true);
    setStatus(null);
  };

  async function save() {
    setBusy(true);
    try {
      setBrand(await engine.saveBrand(brand));
      setDirty(false);
      setStatus({ text: t("settings.brand.saved"), bad: false });
    } catch {
      setStatus({ text: t("settings.brand.error"), bad: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section id="brand" title={t("settings.brand")} note={web ? `${t("settings.brand.note")} ${t("settings.brand.web.note")}` : t("settings.brand.note")}>
      <div className="brand-kit">
      <div className="brand-groups">
        <div className="set-group">
          <h3 className="set-group-label">{t("settings.brand.group.captions")}</h3>
          <div className="set-grid">
            <div className="field">
              <label className="field-label" htmlFor={`${base}-font`}>{t("settings.brand.font")}</label>
              <input id={`${base}-font`} className="ed-input" value={brand.font} placeholder={t("settings.brand.font.placeholder")} onChange={(e) => set({ font: e.target.value })} autoComplete="off" />
            </div>
            <div className="field">
              <label className="field-label" htmlFor={`${base}-color`}>{t("settings.brand.color")}</label>
              <div className="set-color">
                <input id={`${base}-color`} className="ed-color" type="color" value={brand.caption_color || "#ffffff"} onChange={(e) => set({ caption_color: e.target.value })} />
                <span className="mono">{brand.caption_color || t("settings.brand.none")}</span>
              </div>
            </div>
            <div className="field">
              <label className="field-label" htmlFor={`${base}-hl`}>{t("settings.brand.highlight")}</label>
              <div className="set-color">
                <input id={`${base}-hl`} className="ed-color" type="color" value={brand.highlight || "#ffffff"} onChange={(e) => set({ highlight: e.target.value })} />
                <span className="mono">{brand.highlight || t("settings.brand.none")}</span>
              </div>
            </div>
          </div>
        </div>
        <div className="set-group">
          <h3 className="set-group-label">{t("settings.brand.group.identity")}</h3>
          <div className="set-grid">
            <FileField id={`${base}-logo`} label={t("settings.brand.logo")} kind="logo" value={brand.logo} onChange={(v) => set({ logo: v })} />
            <FileField id={`${base}-intro`} label={t("settings.brand.intro")} kind="intro" value={brand.intro} onChange={(v) => set({ intro: v })} />
            <FileField id={`${base}-outro`} label={t("settings.brand.outro")} kind="outro" value={brand.outro} onChange={(v) => set({ outro: v })} />
          </div>
        </div>
        <div className="set-group">
          <h3 className="set-group-label">{t("settings.brand.group.sound")}</h3>
          <div className="set-grid">
            <FileField id={`${base}-music`} label={t("settings.brand.music")} kind="music" value={brand.music} onChange={(v) => set({ music: v })} />
            {web && <FileField id={`${base}-lut`} label={t("settings.brand.lut")} kind="lut" value={brand.lut ?? ""} onChange={(v) => set({ lut: v })} />}
          </div>
        </div>
        {web && (
          <div className="set-group">
            <h3 className="set-group-label">{t("settings.brand.group.fonts")}</h3>
            <div className="set-grid">
              {FONT_WEIGHTS.map((w) => (
                <FileField key={w} id={`${base}-font-${w}`} label={t(`settings.brand.fonts.${w}`)} kind="font" value={brand.fonts?.[w] ?? ""}
                  onChange={(v) => setBrand((b) => {
                    const fonts = { ...(b.fonts ?? {}) };
                    if (v) fonts[w] = v;
                    else delete fonts[w];
                    setDirty(true);
                    setStatus(null);
                    return { ...b, fonts };
                  })} />
              ))}
            </div>
          </div>
        )}
      </div>
      <CaptionPreview brand={brand} />
      </div>
      {/* unsaved changes keep the Save button in view while you scroll the kit */}
      <div className={`set-save${dirty ? " dirty" : ""}`}>
        <button type="button" className="primary" onClick={save} disabled={busy || !loaded}>{t("settings.brand.save")}</button>
        {status ? <p className={status.bad ? "error" : "set-note"} role="status">{status.text}</p>
          : dirty && <p className="set-note">{t("settings.brand.unsaved")}</p>}
      </div>
    </Section>
  );
}

// ---- updates ------------------------------------------------------------------------------------------------------

type UpdateState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "latest" }
  | { kind: "found"; update: FoundUpdate }
  | { kind: "installing" }
  | { kind: "ready" }
  | { kind: "error" };

function UpdatesSection() {
  const [version, setVersion] = useState("");
  const [state, setState] = useState<UpdateState>({ kind: "idle" });
  const desktop = isTauri();

  useEffect(() => {
    let live = true;
    void appVersion().then((v) => live && setVersion(v));
    return () => {
      live = false;
    };
  }, []);

  async function check() {
    setState({ kind: "checking" });
    if (!desktop) { // the website and the browser demo are always current: answer, so the button is never dead
      await new Promise((r) => setTimeout(r, 500));
      setState({ kind: "latest" });
      return;
    }
    try {
      const update = await checkForUpdate();
      setState(update ? { kind: "found", update } : { kind: "latest" });
    } catch {
      setState({ kind: "error" });
    }
  }

  async function install(update: FoundUpdate) {
    setState({ kind: "installing" });
    try {
      await update.install();
      setState({ kind: "ready" });
    } catch {
      setState({ kind: "error" });
    }
  }

  const message = !desktop && state.kind !== "latest"
    ? t("settings.updates.browser")
    : state.kind === "latest"
      ? t(desktop ? "settings.updates.latest" : "settings.updates.web")
      : state.kind === "found"
        ? t("settings.updates.found", { v: state.update.version })
        : state.kind === "ready"
          ? t("settings.updates.ready")
          : state.kind === "error"
            ? t("settings.updates.error")
            : "";

  return (
    <Section id="updates" title={t("settings.updates")}>
      <div className="set-row">
        <div className="set-row-text">
          <span className="set-row-label">{version && t("settings.updates.version", { v: version })}</span>
          <p className={state.kind === "error" ? "error" : "set-note"} role="status">{message}</p>
        </div>
        <div className="set-row-control">
        {state.kind === "ready" ? (
          <button type="button" className="primary" onClick={() => void restartApp()}>{t("settings.updates.restart")}</button>
        ) : state.kind === "found" ? (
          <button type="button" className="primary" onClick={() => void install(state.update)}>{t("settings.updates.install")}</button>
        ) : (
          <button type="button" className="secondary" onClick={check} disabled={state.kind === "checking" || state.kind === "installing"}>
            {state.kind === "checking" ? t("settings.updates.checking") : state.kind === "installing" ? t("settings.updates.installing") : t("settings.updates.check")}
          </button>
        )}
        </div>
      </div>
      <div className="set-news">
        <h3 className="set-group-label">{t("settings.updates.new.title")}</h3>
        <ul>
          {[1, 2, 3, 4, 5, 6].map((n) => <li key={n}>{t(`settings.updates.new.${n}`)}</li>)}
        </ul>
      </div>
    </Section>
  );
}

function SectionIcon({ id }: { id: SectionId }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{ICONS[id]}</svg>
  );
}

/** The section list beside Settings: where you are, and a jump to the others. */
function SectionNav({ sections: SECTIONS }: { sections: SectionId[] }) {
  const [current, setCurrent] = useState<SectionId>("account");
  // after a click the list keeps the chosen section while the page scrolls to it (the last ones can't reach the top)
  const held = useRef(0);
  useEffect(() => {
    // The current section is the last one whose top has passed a line 30% down the window. At the end of the page the
    // last section wins, since the short ones at the bottom can never reach that line.
    let frame = 0;
    const update = () => {
      frame = 0;
      if (Date.now() < held.current) return;
      const first = document.getElementById(SECTIONS[0]);
      let box = first?.parentElement ?? null;
      while (box && !(box.scrollHeight > box.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
      const top = box ? box.getBoundingClientRect().top : 0;
      const line = top + (window.innerHeight - top) * 0.3;
      const tops = SECTIONS.map((id) => document.getElementById(id)?.getBoundingClientRect().top ?? Infinity);
      let i = 0;
      tops.forEach((t, k) => {
        if (t <= line) i = k;
      });
      // a short section whose heading is still in full view at the top stays current, though the next one has passed the line
      if (i > 0 && tops[i - 1] >= top - 4) i -= 1;
      let next: SectionId = SECTIONS[i];
      const last = document.getElementById(SECTIONS[SECTIONS.length - 1]);
      if (last && last.getBoundingClientRect().bottom <= window.innerHeight + 2) next = SECTIONS[SECTIONS.length - 1];
      setCurrent(next);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    // the page scrolls inside the app's content area, so listen to every scroll on the way up
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    update();
    return () => {
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
      cancelAnimationFrame(frame);
    };
  }, [SECTIONS]);

  function go(id: SectionId) {
    const el = document.getElementById(id);
    if (!el) return;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" });
    el.focus({ preventScroll: true });
    held.current = Date.now() + 1200;
    setCurrent(id);
  }

  return (
    <nav className="set-nav" aria-label={t("settings.nav")}>
      <ul>
        {SECTIONS.map((id) => (
          <li key={id}>
            <button type="button" className={id === current ? "on" : undefined} aria-current={id === current ? "location" : undefined} onClick={() => go(id)}>
              <SectionIcon id={id} />
              <span>{t(`settings.${id}`)}</span>
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export default function Settings() {
  const web = isWeb();
  return (
    <Screen>
      <TourCoach screen="settings" />
      <div className="imp set-page">
        <div className="set-top">
          <h1 className="title imp-title">{t("settings.title")}</h1>
          <p className="set-lead">{tw("settings.lead")}</p>
        </div>
        <div className="set-layout">
          <SectionNav sections={web ? WEB_SECTIONS : DESKTOP_SECTIONS} />
          <div className="settings">
            <AccountSection />
            {web && <UsageSection />}
            <GeneralSection />
            <AiSection />
            {!web && <ModelsSection />}
            <BrandSection />
            <UpdatesSection />
            <p className="set-legal">
              <Link to="/terms">{t("legal.terms.link")}</Link>
              <Link to="/privacy">{t("legal.privacy.link")}</Link>
            </p>
          </div>
        </div>
      </div>
    </Screen>
  );
}
