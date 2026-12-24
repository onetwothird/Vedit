import { create, type StoreApi, type UseBoundStore } from "zustand";
import { isMock } from "../engine/client";
import { isWeb } from "../engine/flavor";
import { forgetAiKeys } from "../lib/aiKeys";
import { reloadPage } from "../lib/unload";
import { claimPage, onSessionChecked } from "./accessToken";
import { AuthError, EMAIL, checkCredentials, read, write, type Account, type AuthErrorCode, type AuthProvider } from "./core";
import { desktopHandoff } from "./desktopLink";
import { supabaseConfig, supabaseProvider } from "./supabase";

export * from "./core";

/* Accounts. The screens talk to one AuthProvider: the demo build (dev:mock, Playwright) uses a local stand-in,
   a build with a Supabase project (VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY) uses Supabase, and a build with
   neither answers "not_configured" while the app stays usable without signing in. */

const SESSION = "vedit.account";
const STORED = [SESSION, "vedit.session"]; // where the demo and the Supabase provider keep who is signed in
const USERS = "vedit.demo.users";
export const SKIPPED = "vedit.signin.skipped";

/** Demo stand-in: accounts live in localStorage on this machine, nothing leaves it. Passwords are not stored. */
export function demoProvider(): AuthProvider {
  const users = () => read<Record<string, Account>>(USERS, {});
  const start = (a: Account) => {
    write(SESSION, a);
    return a;
  };
  return {
    restore: () => read<Account | null>(SESSION, null),
    async social(provider) {
      const email = provider === "google" ? "demo.creator@gmail.com" : "demo.creator@facebook.com";
      return start({ id: `demo-${provider}`, name: "Demo Creator", email, provider, plan: "free" });
    },
    async signIn(email, password) {
      checkCredentials(email, password);
      const a = users()[email.trim().toLowerCase()];
      if (!a) throw new AuthError("no_account");
      return start(a);
    },
    async signUp(name, email, password) {
      checkCredentials(email, password);
      const key = email.trim().toLowerCase();
      const all = users();
      if (all[key]) throw new AuthError("email_taken");
      const a: Account = { id: `demo-${Date.now()}`, name: name.trim() || key.split("@")[0], email: key, provider: "email", plan: "free" };
      write(USERS, { ...all, [key]: a });
      return start(a);
    },
    async signOut() {
      write(SESSION, null);
    },
    async recover(email) {
      if (!EMAIL.test(email.trim())) throw new AuthError("invalid_email");
    },
  };
}

/** The desktop app's provider until an account service is connected. */
export function unconfiguredProvider(): AuthProvider {
  const no = async (): Promise<never> => {
    throw new AuthError("not_configured");
  };
  return { restore: () => null, social: no, signIn: no, signUp: no, signOut: async () => undefined };
}

interface AuthState {
  account: Account | null;
  busy: boolean;
  error: AuthErrorCode | null;
  run(task: (p: AuthProvider) => Promise<Account>): Promise<boolean>;
  signOut(): Promise<void>;
  clearError(): void;
  /** Whether a forgotten password can be reset in this build. */
  canRecover: boolean;
  /** Emails a link to choose a new password. False when it could not be asked for (see `error`). */
  recover(email: string): Promise<boolean>;
  /** Someone opened such a link and has not chosen a password yet. */
  recovering: { email: string } | null;
  setPassword(password: string): Promise<boolean>;
  cancelRecovery(): void;
}

export function createAuthStore(provider: AuthProvider) {
  /** Whether `account` may use this page. On the website a page belongs to one account: for another one it is loaded
      again, so nothing of the first (projects, edits, brand kit) can be shown to or saved into the second. */
  const mayStay = (account: Account | null): boolean => {
    if (!account || !isWeb() || claimPage(account.id)) return true;
    reloadPage();
    return false;
  };
  const first = provider.restore();
  mayStay(first);
  const store: UseBoundStore<StoreApi<AuthState>> = create<AuthState>((set) => ({
    account: first,
    busy: false,
    error: null,
    async run(task) {
      set({ busy: true, error: null });
      try {
        const account = await task(provider);
        if (!mayStay(account)) return true; // the page is loading again, as the new account
        set({ account, busy: false });
        return true;
      } catch (e) {
        set({ busy: false, error: e instanceof AuthError ? e.code : "unknown" });
        return false;
      }
    },
    async signOut() {
      await provider.signOut();
      set({ account: null });
    },
    clearError: () => set({ error: null }),
    canRecover: !!provider.recover,
    recovering: null,
    async recover(email) {
      set({ busy: true, error: null });
      try {
        await provider.recover!(email);
        set({ busy: false });
        return true;
      } catch (e) {
        set({ busy: false, error: e instanceof AuthError ? e.code : "unknown" });
        return false;
      }
    },
    async setPassword(password) {
      const ok = await store.getState().run((p) => p.setPassword!(password));
      set({ recovering: provider.recovering?.() ?? null });
      return ok;
    },
    cancelRecovery() {
      provider.cancelRecovery?.();
      set({ recovering: null, error: null });
    },
  }));
  store.subscribe((now, was) => {
    if (was.account && was.account.id !== now.account?.id) forgetAiKeys();
  });
  if (provider.resume) {
    store.setState({ busy: true });
    const resumed = provider.resume(); // reads the address at once, before the router does
    store.setState({ recovering: provider.recovering?.() ?? null });
    resumed.then(
      (account) => void (mayStay(account) && store.setState({ account, busy: false })),
      (e) => {
        store.setState({ busy: false, error: e instanceof AuthError ? e.code : "unknown" });
        // the provider sends people back to the plain address, which is Home: the reason is on the sign-in page
        if (!store.getState().account && typeof window !== "undefined") window.location.hash = "#/signin";
      },
    );
  }

  /** The saved session changed behind this page's back: another tab signed in or out, or a refresh was refused. */
  const reread = (): void => {
    const saved = provider.restore();
    const shown = store.getState().account;
    if (!mayStay(saved)) return store.setState({ account: null }); // nothing more to do or see here until it has loaded
    if (JSON.stringify(saved) !== JSON.stringify(shown)) store.setState({ account: saved });
  };
  onSessionChecked(reread);
  if (typeof window !== "undefined") {
    window.addEventListener("storage", (e) => {
      if (e.key === null || STORED.includes(e.key)) reread();
    });
    // Back from Google or Facebook can bring this very page back as it was left: still waiting to be taken there
    window.addEventListener("pageshow", (e) => {
      if (e.persisted) store.setState({ busy: false });
    });
  }
  return store;
}

function pickProvider(): AuthProvider {
  if (isMock()) return demoProvider();
  const config = supabaseConfig();
  const desktop = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window ? desktopHandoff() : undefined;
  return config ? supabaseProvider({ ...config, desktop }) : unconfiguredProvider();
}

export const useAuth = createAuthStore(pickProvider());

/** Whether the first-run sign-in screen should show: nobody signed in and "Skip for now" not chosen yet. */
export function shouldOfferSignIn(account: Account | null): boolean {
  return !account && read<boolean>(SKIPPED, false) !== true;
}

export function skipSignIn(): void {
  write(SKIPPED, true);
}

const SUFFIX = /^(jr|sr|ii|iii|iv|v)\.?$/i;

/** First and last initials, skipping name suffixes: "Angelito Decatoria III" → "AD". */
export function initials(name: string): string {
  const all = name.trim().split(/\s+/).filter(Boolean);
  const parts = all.length > 1 ? all.filter((p, i) => i === 0 || !SUFFIX.test(p)) : all;
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase() || "V";
}
