import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import Logo from "../components/Logo";
import { t } from "../i18n/t";
import "./legal.css";

const SECTIONS = {
  terms: ["use", "content", "rules", "limits", "takedown", "warranty"],
  privacy: ["collect", "use", "services", "delete", "contact"],
} as const;

/** Where takedown and privacy requests go: set per deployment, never invented here. */
function contactEmail(): string {
  const v = import.meta.env.VITE_CONTACT_EMAIL;
  return typeof v === "string" ? v.trim() : "";
}

/** The legal pages are templates: they say so on the page until someone has reviewed them. */
export default function Legal({ page }: { page: "terms" | "privacy" }) {
  const email = contactEmail();
  const top = useRef<HTMLDivElement>(null);
  const items = [...SECTIONS[page].map((s) => ({ id: s as string, title: t(`${page}.${s}.h`) })), { id: "write", title: t("legal.contact.label") }];
  const [at, setAt] = useState(items[0].id);

  // the other page starts at its top
  useEffect(() => {
    if (top.current) top.current.scrollTop = 0;
    setAt(SECTIONS[page][0]);
  }, [page]);

  /** The section being read: the last one whose heading has passed the upper third; at the very end, the last one. */
  function follow() {
    const box = top.current;
    if (!box) return;
    const line = box.clientHeight * 0.3;
    const heads = [...box.querySelectorAll<HTMLElement>("[data-part]")];
    const end = box.scrollTop + box.clientHeight >= box.scrollHeight - 2;
    const past = heads.filter((h) => h.getBoundingClientRect().top <= line);
    setAt((end ? heads[heads.length - 1] : past[past.length - 1] ?? heads[0])?.dataset.part ?? items[0].id);
  }

  function go(id: string) {
    const el = top.current?.querySelector<HTMLElement>(`[data-part="${id}"]`);
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    el?.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" });
    el?.focus({ preventScroll: true });
  }

  return (
    <div className="legal" ref={top} onScroll={follow}>
      <header className="legal-top">
        <Link className="legal-brand" to="/" aria-label={t("legal.home")}>
          <Logo size={26} />
          <span>{t("app.name")}</span>
        </Link>
        <nav aria-label={t("legal.nav")}>
          <Link to="/terms" aria-current={page === "terms" ? "page" : undefined}>{t("legal.terms.link")}</Link>
          <Link to="/privacy" aria-current={page === "privacy" ? "page" : undefined}>{t("legal.privacy.link")}</Link>
        </nav>
      </header>
      <main className="legal-body">
        <div className="legal-head">
          <h1>{t(`${page}.title`)}</h1>
          <p className="legal-draft" role="note"><strong>{t("legal.draft")}</strong> {t("legal.draft.note")}</p>
        </div>
        <nav className="legal-index" aria-label={t("legal.index")}>
          <ul>
            {items.map((s) => (
              <li key={s.id}>
                <button type="button" aria-current={at === s.id ? "location" : undefined} onClick={() => go(s.id)}>{s.title}</button>
              </li>
            ))}
          </ul>
        </nav>
        <article className="legal-text">
          <section className="legal-short" aria-labelledby="legal-short">
            <h2 id="legal-short">{t("legal.short")}</h2>
            <ul>
              {[1, 2, 3].map((n) => <li key={n}>{t(`${page}.short.${n}`)}</li>)}
            </ul>
          </section>
          {SECTIONS[page].map((s) => (
            <section key={s} data-part={s} tabIndex={-1}>
              <h2>{t(`${page}.${s}.h`)}</h2>
              <p>{t(`${page}.${s}.p`)}</p>
            </section>
          ))}
          <section data-part="write" tabIndex={-1}>
            <h2>{t("legal.contact.label")}</h2>
            <p className="legal-contact">
              {email ? <a href={`mailto:${email}`}>{email}</a> : <span className="legal-missing">{t("legal.contact.unset")}</span>}
            </p>
          </section>
          <p className="legal-back"><Link className="secondary" to="/">{t("legal.back")}</Link></p>
        </article>
      </main>
    </div>
  );
}
