// @vitest-environment jsdom
// One page, one account: what the website does when the saved session ends or changes behind the page's back.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const reloadPage = vi.fn();
vi.mock("../lib/unload", () => ({ reloadPage, holdPage: () => () => undefined }));

const now = () => Math.floor(Date.now() / 1000);
const account = (id: string) => ({ id, name: id, email: `${id}@example.com`, provider: "email", plan: "free" });
const save = (id: string | null, expires_at = now() + 3600) => {
  if (id) localStorage.setItem("vedit.session", JSON.stringify({ access_token: `at-${id}`, refresh_token: `rt-${id}`, expires_at, account: account(id) }));
  else localStorage.removeItem("vedit.session");
};
const otherTab = (id: string | null) => {
  save(id);
  window.dispatchEvent(new StorageEvent("storage", { key: "vedit.session" }));
};
const refused = () => vi.fn(async () => new Response(JSON.stringify({ error_code: "refresh_token_not_found" }), { status: 400 }));

// each test loads the store afresh, but in the same window: the listeners of the store before it have to go
const listening: [string, EventListener][] = [];
const listen = window.addEventListener.bind(window);
window.addEventListener = ((type: string, fn: EventListener, opts?: AddEventListenerOptions) => {
  listening.push([type, fn]);
  listen(type, fn, opts);
}) as typeof window.addEventListener;

beforeEach(() => {
  localStorage.clear();
  listening.splice(0).forEach(([type, fn]) => window.removeEventListener(type, fn));
  reloadPage.mockReset();
  vi.resetModules();
  vi.stubEnv("VITE_ENGINE", "cloud");
  vi.stubEnv("VITE_FLAVOR", "web");
  vi.stubEnv("VITE_ENGINE_URL", "https://api.example.com");
  vi.stubEnv("VITE_SUPABASE_URL", "https://proj.supabase.co");
  vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_x");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
const load = async () => {
  const { useAuth } = await import("./auth");
  await vi.waitFor(() => expect(useAuth.getState().busy).toBe(false));
  return useAuth;
};

describe("a website page belongs to one account", () => {
  it("shows nobody as signed in once a refresh finds the session is over", async () => {
    save("a");
    const use = await load();
    save("a", now() - 5);
    vi.stubGlobal("fetch", refused());
    const { getAccessToken } = await import("./accessToken");
    expect(await getAccessToken()).toBeNull();
    expect(use.getState().account).toBeNull(); // so /signin does not send the person straight back
    expect(reloadPage).not.toHaveBeenCalled();
  });

  it("follows a sign-out in another tab, and the same account coming back, without a reload", async () => {
    save("a");
    const use = await load();
    otherTab(null);
    expect(use.getState().account).toBeNull();
    otherTab("a");
    expect(use.getState().account).toMatchObject({ id: "a" });
    otherTab("a"); // a refreshed token of the same account
    expect(reloadPage).not.toHaveBeenCalled();
  });

  it("starts over when another tab signs in as someone else", async () => {
    save("a");
    const use = await load();
    otherTab("b");
    expect(reloadPage).toHaveBeenCalledTimes(1);
    expect(use.getState().account).toBeNull();
  });

  it("starts over when someone else signs in here after a sign-out", async () => {
    save("a");
    const use = await load();
    otherTab(null);
    save("b");
    expect(await use.getState().run(async () => account("b") as never)).toBe(true);
    expect(reloadPage).toHaveBeenCalledTimes(1);
    expect(use.getState().account).toBeNull();
  });

  it("does not reload for the first sign-in, or again after it has started over", async () => {
    const use = await load();
    save("b");
    await use.getState().run(async () => account("b") as never);
    expect(use.getState().account).toMatchObject({ id: "b" });
    vi.resetModules(); // what the reload does
    expect((await load()).getState().account).toMatchObject({ id: "b" });
    expect(reloadPage).not.toHaveBeenCalled();
  });

  it("never sends this page's requests with another account's token, even before the storage event arrives", async () => {
    save("a");
    await load();
    const sent = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", sent);
    const { engine } = await import("../engine/client");
    await engine.brand();
    expect(sent).toHaveBeenCalledTimes(1);
    save("b"); // no storage event yet
    await expect(engine.saveBrand({} as never)).rejects.toMatchObject({ code: "signin" });
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it("forgets the AI key kept in this tab when its owner signs out, not when a token is refreshed", async () => {
    save("a");
    await load();
    const { analyzeBody, loadAiKey, saveAiKey } = await import("../lib/native");
    const { setAiProvider } = await import("../lib/prefs");
    const secret = ["sk", "test", "key"].join("-");
    setAiProvider("openai");
    await saveAiKey("openai", secret);
    otherTab("a");
    expect(await analyzeBody()).toEqual({ ai: { provider: "openai", api_key: secret } }); // sent with the analysis
    expect(JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage })).not.toContain(secret);
    otherTab(null);
    expect(await loadAiKey("openai")).toBeNull();
    expect(await analyzeBody()).toEqual({});
  });

  it("the desktop app switches account without reloading", async () => {
    vi.stubEnv("VITE_ENGINE", "");
    vi.stubEnv("VITE_FLAVOR", "");
    save("a");
    const use = await load();
    save("b");
    await use.getState().run(async () => account("b") as never);
    expect(use.getState().account).toMatchObject({ id: "b" });
    expect(reloadPage).not.toHaveBeenCalled();
  });
});

describe("Google and Facebook on the website", () => {
  it("a sign in that failed is shown on the sign-in page, not left behind on Home", async () => {
    history.replaceState(null, "", "/?error=server_error&error_code=unexpected_failure");
    const use = await load();
    expect(use.getState().error).toBe("social_failed");
    expect(location.hash).toBe("#/signin");
    history.replaceState(null, "", "/");
  });

  it("someone who is signed in already stays where they are", async () => {
    save("a");
    history.replaceState(null, "", "/?error=access_denied#/settings");
    const use = await load();
    expect(use.getState().account).toMatchObject({ id: "a" });
    expect(location.hash).toBe("#/settings");
    history.replaceState(null, "", "/");
  });

  it("the buttons work again after Back from the provider's page", async () => {
    const use = await load();
    void use.getState().run(() => new Promise(() => undefined)); // the window is on its way out
    expect(use.getState().busy).toBe(true);
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })); // the same page, back from the browser's cache
    expect(use.getState().busy).toBe(false);
  });
});
