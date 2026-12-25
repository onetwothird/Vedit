import { AuthError, EMAIL, MIN_PASSWORD, checkCredentials, read, write, type Account, type AuthErrorCode, type AuthProvider, type SocialProvider } from "./core";

/* Supabase accounts, spoken to over Supabase Auth's HTTP API with fetch (no SDK). Email and password, plus
   Google and Facebook through Supabase's PKCE redirect. The session (tokens + account) lives in localStorage;
   the password never does. The plan comes from app_metadata.plan, which only the server can set. */

export interface SupabaseConfig {
  url: string;
  anonKey: string;
}

export interface SupabaseOptions extends SupabaseConfig {
  fetchImpl?: typeof fetch;
  /** Sends the window to the provider's sign-in page. */
  open?: (url: string) => void;
  /** Inside the desktop window. Google refuses sign in from embedded web views, so there social sign in goes
      through the system browser and comes back as a vedit://auth link (`desktop`). */
  embedded?: boolean;
  desktop?: DesktopHandoff;
}

/** The desktop app's side of social sign in: open the provider in the browser, wait for the vedit:// link back. */
export interface DesktopHandoff {
  openExternal(url: string): Promise<void>;
  /** The next vedit://auth link the app receives. */
  nextAuthLink(): Promise<string>;
}

/** Where the browser sends the desktop app's sign in back to; it must be in Supabase's redirect allow list. */
export const DESKTOP_REDIRECT = "vedit://auth";
/** Someone who closes the browser tab never comes back; stop waiting after this long. */
export const DESKTOP_WAIT_MS = 10 * 60_000;

interface Session {
  access_token: string;
  refresh_token: string;
  expires_at: number; // unix seconds
  account: Account;
}

interface SupabaseUser {
  id: string;
  email?: string;
  user_metadata?: {
    full_name?: string;
    name?: string;
    nickname?: string;
    slug?: string;
    avatar_url?: string;
    picture?: string;
  };
  app_metadata?: { plan?: string; provider?: string };
}

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  expires_at?: number;
  user?: SupabaseUser;
}

const SESSION = "vedit.session";
const PKCE = "vedit.pkce";

/** The project address and publishable key baked into the build, or null when this build has none. */
export function supabaseConfig(env: Record<string, unknown> = import.meta.env): SupabaseConfig | null {
  const url = typeof env.VITE_SUPABASE_URL === "string" ? env.VITE_SUPABASE_URL.trim().replace(/\/+$/, "") : "";
  const raw = env.VITE_SUPABASE_PUBLISHABLE_KEY ?? env.VITE_SUPABASE_ANON_KEY; // publishable (sb_publishable_…) or a legacy anon key
  const anonKey = typeof raw === "string" ? raw.trim() : "";
  return url && anonKey ? { url, anonKey } : null;
}

function errorCode(status: number, body: Record<string, unknown>): AuthErrorCode {
  const code = String(body.error_code ?? body.code ?? body.error ?? "");
  const text = String(body.msg ?? body.error_description ?? body.message ?? "").toLowerCase();
  if (code === "invalid_credentials" || text.includes("invalid login")) return "wrong_password";
  if (code === "user_already_exists" || code === "email_exists" || text.includes("already registered")) return "email_taken";
  if (code === "email_not_confirmed" || text.includes("not confirmed")) return "check_email";
  if (code === "weak_password" || code === "same_password") return code;
  if (code === "email_address_invalid" || code === "validation_failed") return "invalid_email";
  if (status === 429 || code.startsWith("over_")) return "rate_limited";
  if (code === "provider_disabled" || code === "email_provider_disabled" || code === "signup_disabled") return "not_configured";
  return "unknown";
}

/** The fullest name the provider shares. Facebook's `name` can be short ("Angelito III") while `nickname` or `slug`
    carries the whole one ("Angelito Decatoria III"); take the longest candidate that starts like the given name. */
export function displayName(meta: { full_name?: string; name?: string; nickname?: string; slug?: string }): string {
  const clean = (v?: string) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "");
  const given = clean(meta.full_name) || clean(meta.name);
  const first = given.split(" ")[0]?.toLowerCase();
  const pool = [given, clean(meta.name), clean(meta.nickname), clean(meta.slug)].filter(
    (n) => n && (!first || n.toLowerCase().split(" ")[0] === first),
  );
  return pool.reduce((best, n) => (n.split(" ").length > best.split(" ").length ? n : best), given);
}

/** How long the check before a social sign in may take. */
const SETTINGS_WAIT_MS = 10_000;

/** What Supabase answers when the refresh token itself is over. Anything else (its servers, a rate limit, the network,
    a wrong project key) says nothing about the session, which is then kept. */
const SESSION_OVER = new Set(["refresh_token_not_found", "refresh_token_already_used", "session_expired", "session_not_found",
  "user_not_found", "user_banned", "invalid_grant"]);

/** What /recover answers only when the address has an account: asked again within a minute, or the email could not be
    sent. (An unknown address gets a plain 200.) */
const TELLS_ACCOUNT = new Set(["over_email_send_rate_limit", "email_address_not_authorized", "unexpected_failure"]);

/** The email inside an access token: shown to the person, never trusted. */
function emailIn(token: string): string {
  try {
    const bytes = Uint8Array.from(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    const email = (JSON.parse(new TextDecoder().decode(bytes)) as { email?: unknown }).email;
    return typeof email === "string" ? email : "";
  } catch {
    return "";
  }
}

function base64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Query and fragment of a vedit://auth link together (an error can come back in either). */
export function linkParams(link: string): URLSearchParams {
  const i = link.indexOf("?");
  const j = link.indexOf("#");
  const query = i < 0 ? "" : link.slice(i + 1, j > i ? j : undefined);
  const params = new URLSearchParams(query);
  if (j >= 0) new URLSearchParams(link.slice(j + 1)).forEach((v, k) => params.has(k) || params.set(k, v));
  return params;
}

async function pkcePair(): Promise<{ verifier: string; challenge: string }> {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return { verifier, challenge: base64url(new Uint8Array(digest)) };
}

export function supabaseProvider(opts: SupabaseOptions): AuthProvider {
  const doFetch: typeof fetch = opts.fetchImpl ?? ((i, init) => globalThis.fetch(i, init));
  const open = opts.open ?? ((u: string) => window.location.assign(u));
  const embedded = opts.embedded ?? (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window);

  async function call(path: string, body: unknown, token?: string, method = "POST"): Promise<TokenResponse> {
    let res: Response;
    try {
      res = await doFetch(`${opts.url}/auth/v1${path}`, {
        method,
        // the publishable key goes in apikey only; Authorization carries a user's own token, never the project key
        headers: { apikey: opts.anonKey, "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(body),
      });
    } catch {
      throw new AuthError("network");
    }
    let json: Record<string, unknown> = {};
    try {
      const text = await res.text();
      if (text) json = JSON.parse(text);
    } catch {
      // empty or non-JSON body: fall through on the status alone
    }
    if (!res.ok) throw new AuthError(errorCode(res.status, json), String(json.error_code ?? json.code ?? json.error ?? ""));
    return json as unknown as TokenResponse;
  }

  /** Before anyone leaves for the provider's page: a sign in the project has switched off would answer there with raw
      code, and a paused project with nothing at all. An unclear answer lets them go on. */
  async function checkSocial(provider: SocialProvider): Promise<void> {
    let res: Response;
    try {
      res = await doFetch(`${opts.url}/auth/v1/settings`, { headers: { apikey: opts.anonKey }, signal: AbortSignal.timeout(SETTINGS_WAIT_MS) });
    } catch {
      throw new AuthError("network");
    }
    const settings = res.ok ? ((await res.json().catch(() => null)) as { external?: Record<string, unknown> } | null) : null;
    if (settings?.external?.[provider] === false) throw new AuthError("social_unavailable");
  }

  function toAccount(u: SupabaseUser, provider?: Account["provider"]): Account {
    const email = u.email ?? "";
    const meta = u.user_metadata ?? {};
    const via = provider ?? (u.app_metadata?.provider === "google" || u.app_metadata?.provider === "facebook" ? u.app_metadata.provider : "email");
    const photo = [meta.avatar_url, meta.picture].find((p) => typeof p === "string" && p.startsWith("https://"));
    return {
      id: u.id,
      name: displayName(meta) || email.split("@")[0] || "Vedit",
      email,
      provider: via,
      plan: u.app_metadata?.plan === "lifetime" ? "lifetime" : "free",
      ...(photo ? { avatar: photo } : {}),
    };
  }

  function start(t: TokenResponse, provider?: Account["provider"]): Account {
    if (!t.access_token || !t.refresh_token || !t.user) throw new AuthError("check_email");
    const account = toAccount(t.user, provider);
    const expires_at = t.expires_at ?? Math.floor(Date.now() / 1000) + (t.expires_in ?? 3600);
    write(SESSION, { access_token: t.access_token, refresh_token: t.refresh_token, expires_at, account } satisfies Session);
    return account;
  }

  const saved = () => read<Session | null>(SESSION, null);

  // The session a password link brought, kept here only: it becomes the saved one once the new password is set.
  let recovery: TokenResponse | null = null;

  /** The provider's answer (code or error), exchanged for a session with the PKCE verifier saved before leaving. */
  async function finish(params: URLSearchParams, provider?: SocialProvider): Promise<Account> {
    const failed = params.get("error");
    if (failed) {
      sessionStorage.removeItem(PKCE);
      const why = `${failed} ${params.get("error_code") ?? ""}`;
      throw new AuthError(/access_denied|user_cancel/.test(why) ? "social_cancelled" : "social_failed");
    }
    const code = params.get("code");
    const verifier = sessionStorage.getItem(PKCE);
    sessionStorage.removeItem(PKCE);
    if (!code || !verifier) throw new AuthError("unknown");
    return start(await call("/token?grant_type=pkce", { auth_code: code, code_verifier: verifier }), provider);
  }

  return {
    restore: () => saved()?.account ?? null,

    async resume() {
      const here = new URL(window.location.href);
      if (here.searchParams.get("code") || here.searchParams.get("error")) {
        // the provider's return trip: take the code out of the address before anything else
        window.history.replaceState(null, "", window.location.pathname + window.location.hash);
        return finish(here.searchParams);
      }
      if (here.hash.length > 1 && !here.hash.startsWith("#/")) {
        // an email link's return trip comes in the fragment, where the app's own routes are
        const back = new URLSearchParams(here.hash.slice(1));
        const [access_token, refresh_token] = [back.get("access_token"), back.get("refresh_token")];
        const isRecovery = back.get("type") === "recovery" && access_token && refresh_token;
        if (isRecovery || back.get("error")) window.history.replaceState(null, "", window.location.pathname + "#/signin");
        if (back.get("error_code") === "otp_expired") throw new AuthError("link_expired");
        if (back.get("error")) return finish(back);
        if (isRecovery) {
          recovery = {
            access_token, refresh_token,
            expires_in: Number(back.get("expires_in")) || undefined, expires_at: Number(back.get("expires_at")) || undefined,
          };
          return saved()?.account ?? null;
        }
      }
      const s = saved();
      if (!s) return null;
      if (s.expires_at * 1000 > Date.now() + 60_000) return s.account;
      // while waiting, another tab may have refreshed, signed out or signed in as someone else: its session stands
      const replaced = () => saved()?.refresh_token !== s.refresh_token;
      try {
        const t = await call("/token?grant_type=refresh_token", { refresh_token: s.refresh_token });
        return replaced() ? saved()?.account ?? null : start(t, s.account.provider);
      } catch (e) {
        if (replaced()) return saved()?.account ?? null;
        if (!(e instanceof AuthError && SESSION_OVER.has(e.raw))) return s.account; // keep working, retry later
        write(SESSION, null);
        return null;
      }
    },

    async social(provider: SocialProvider) {
      if (embedded && !opts.desktop) throw new AuthError("social_unavailable");
      await checkSocial(provider);
      const { verifier, challenge } = await pkcePair();
      try {
        sessionStorage.setItem(PKCE, verifier);
      } catch {
        throw new AuthError("unknown");
      }
      const q = new URLSearchParams({
        provider,
        redirect_to: embedded ? DESKTOP_REDIRECT : window.location.origin + window.location.pathname,
        code_challenge: challenge,
        code_challenge_method: "s256",
      });
      const page = `${opts.url}/auth/v1/authorize?${q}`;
      if (!embedded || !opts.desktop) {
        open(page);
        return new Promise<Account>(() => undefined); // the window is leaving for the provider's page
      }
      const desktop = opts.desktop;
      const back = desktop.nextAuthLink(); // listen before the browser can answer
      try {
        await desktop.openExternal(page);
      } catch {
        sessionStorage.removeItem(PKCE);
        throw new AuthError("social_failed");
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      const gaveUp = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new AuthError("social_cancelled")), DESKTOP_WAIT_MS);
      });
      try {
        return await finish(linkParams(await Promise.race([back, gaveUp])), provider);
      } finally {
        clearTimeout(timer);
        sessionStorage.removeItem(PKCE);
      }
    },

    async signIn(email, password) {
      checkCredentials(email, password);
      return start(await call("/token?grant_type=password", { email: email.trim().toLowerCase(), password }), "email");
    },

    async signUp(name, email, password) {
      checkCredentials(email, password);
      const t = await call("/signup", { email: email.trim().toLowerCase(), password, data: { full_name: name.trim() } });
      return start(t, "email"); // no session yet means Supabase sent a confirmation email
    },

    async signOut() {
      const s = saved();
      write(SESSION, null);
      if (s) await call("/logout?scope=local", {}, s.access_token).catch(() => undefined); // this device, not every one
    },

    async recover(email) {
      if (!EMAIL.test(email.trim())) throw new AuthError("invalid_email");
      // No PKCE here: its verifier stays in this tab, and the email is often opened in another browser or on a phone.
      // The desktop app cannot open the link, so it leaves the address out and Supabase uses the website's (Site URL).
      const to = embedded ? "" : `?${new URLSearchParams({ redirect_to: window.location.origin + window.location.pathname })}`;
      try {
        await call(`/recover${to}`, { email: email.trim().toLowerCase() });
      } catch (e) {
        if (!(e instanceof AuthError && TELLS_ACCOUNT.has(e.raw))) throw e;
      }
    },

    recovering: () => (recovery ? { email: emailIn(recovery.access_token ?? "") } : null),

    cancelRecovery() {
      recovery = null;
    },

    async setPassword(password) {
      if (!recovery) throw new AuthError("link_expired");
      if (password.length < MIN_PASSWORD) throw new AuthError("weak_password");
      try {
        const user = (await call("/user", { password }, recovery.access_token, "PUT")) as unknown as SupabaseUser;
        const account = start({ ...recovery, user });
        recovery = null;
        return account;
      } catch (e) {
        if (!(e instanceof AuthError) || !(SESSION_OVER.has(e.raw) || e.raw === "bad_jwt")) throw e;
        recovery = null; // the page stayed open past the link's hour
        throw new AuthError("link_expired");
      }
    },
  };
}
