import { useState, type FormEvent } from "react";
import { MIN_PASSWORD, useAuth, type AuthErrorCode } from "../auth/auth";
import { isTauri } from "../engine/flavor";
import { t } from "../i18n/t";

const Problem = ({ error }: { error: AuthErrorCode | null }) =>
  error ? <p className="error" role="alert">{t(`auth.error.${error}`, { n: MIN_PASSWORD })}</p> : null;

/** Asks for a link to choose a new password. The answer is the same whether or not the address has an account. */
export function ForgotPassword({ email: typed, onBack }: { email: string; onBack(email: string): void }) {
  const { busy, error, recover } = useAuth();
  const [email, setEmail] = useState(typed);
  const [sentTo, setSentTo] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSentTo(null);
    if (await recover(email)) setSentTo(email.trim());
  }

  return (
    <>
      <h1 className="signin-title">{t("forgot.title")}</h1>
      <p className="signin-text">{t("forgot.text")}{isTauri() && ` ${t("forgot.desktop")}`}</p>
      <form className="signin-form" onSubmit={submit} noValidate>
        <label className="field-text">
          <span>{t("signin.email")}</span>
          <input type="email" autoComplete="email" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        {sentTo && <p className="notice" role="status">{t("forgot.sent", { email: sentTo })}</p>}
        <Problem error={error} />
        <button type="submit" className="primary signin-submit" disabled={busy}>{t("forgot.submit")}</button>
      </form>
      <button type="button" className="signin-alt" onClick={() => onBack(email)}>{t("forgot.back")}</button>
    </>
  );
}

/** Where the emailed link leads. It names the account: a link somebody else sent would be for theirs. */
export function NewPassword({ email }: { email: string }) {
  const { busy, error, setPassword, cancelRecovery } = useAuth();
  const [password, setValue] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    await setPassword(password);
  }

  return (
    <>
      <h1 className="signin-title">{t("newpass.title")}</h1>
      {email && <p className="signin-text">{t("newpass.for", { email })}</p>}
      <form className="signin-form" onSubmit={submit} noValidate>
        <input type="text" autoComplete="username" value={email} readOnly hidden /> {/* for password managers */}
        <label className="field-text">
          <span>{t("newpass.label")}</span>
          <input type="password" autoComplete="new-password" required autoFocus minLength={MIN_PASSWORD} value={password} onChange={(e) => setValue(e.target.value)} />
          <small>{t("signup.password.hint", { n: MIN_PASSWORD })}</small>
        </label>
        <Problem error={error} />
        <button type="submit" className="primary signin-submit" disabled={busy}>{t("newpass.submit")}</button>
      </form>
      <button type="button" className="signin-alt" onClick={cancelRecovery}>{t("newpass.cancel")}</button>
    </>
  );
}
