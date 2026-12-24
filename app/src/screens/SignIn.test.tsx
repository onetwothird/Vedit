// @vitest-environment jsdom
// Forgotten passwords on the sign-in screen: ask for a link, choose a new password from it.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;
const calls: { url: string; init: RequestInit }[] = [];
let answer: () => Response | Promise<Response>;

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("vedit.tours", "off");
  history.replaceState(null, "", "/");
  vi.resetModules();
  vi.stubEnv("VITE_ENGINE", "cloud");
  vi.stubEnv("VITE_SUPABASE_URL", "https://proj.supabase.co");
  vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_x");
  calls.length = 0;
  answer = () => new Response("{}");
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return answer();
  }));
  host = document.createElement("div");
  document.body.appendChild(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
});

async function open(address = "/") {
  history.replaceState(null, "", address);
  const { default: SignIn } = await import("./SignIn");
  root = createRoot(host);
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={["/signin"]}>
        <Routes><Route path="/signin" element={<SignIn />} /><Route path="*" element={<p>Home is here</p>} /></Routes>
      </MemoryRouter>,
    );
  });
}
const button = (name: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === name)!;
const field = (type: string) => host.querySelector<HTMLInputElement>(`form input[type=${type}]`)!;
const type = (el: HTMLInputElement, v: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, v);
  el.dispatchEvent(new Event("input", { bubbles: true }));
});
const press = (name: string) => act(async () => button(name).click());
const token = ["h", btoa(JSON.stringify({ email: "ana@example.com" })), "s"].join(".");
const LINK = `/#access_token=${token}&refresh_token=rt-r&expires_in=3600&type=recovery`;

describe("Forgot password", () => {
  it("sends the link and gives an answer that does not say whether the address has an account", async () => {
    await open();
    await type(field("email"), "ana@example.com");
    expect(host.querySelectorAll(".signin-skip")).toHaveLength(0); // the tour points at that one: "Skip for now", desktop only
    await press("Forgot password?");
    expect(field("email").value).toBe("ana@example.com"); // carried over
    const said: string[] = [];
    for (const r of [new Response("{}"), new Response(JSON.stringify({ error_code: "over_email_send_rate_limit" }), { status: 429 })]) {
      answer = () => r;
      await press("Send link");
      said.push(host.querySelector("[role=status]")!.textContent!);
      expect(host.querySelector("[role=alert]")).toBeNull();
    }
    expect(said[0]).toContain("If ana@example.com has an account");
    expect(said[1]).toBe(said[0]);
    expect(calls).toHaveLength(2);
    await press("Back to sign in");
    expect(host.querySelector("h1")!.textContent).toBe("Sign in to Vedit");
  });

  it("the desktop app says the new password is chosen on the website", async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    await open();
    await press("Forgot password?");
    expect(host.textContent).toContain("The link opens the Vedit website. Choose your new password there, then sign in here.");
  });

  it("the link opens a form for the new password that names the account, then signs in", async () => {
    await open(LINK);
    expect(host.querySelector("h1")!.textContent).toBe("Choose a new password");
    expect(host.textContent).toContain("ana@example.com");
    answer = () => new Response(JSON.stringify({ error_code: "same_password" }), { status: 422 });
    await type(field("password"), "old-pass-123");
    await press("Save password");
    expect(host.querySelector("[role=alert]")!.textContent).toBe("Choose a password you are not using already.");
    answer = () => new Response(JSON.stringify({ id: "u1", email: "ana@example.com" }));
    await type(field("password"), "new-pass-123");
    await press("Save password");
    expect(host.textContent).toBe("Home is here");
  });

  it("someone signed in who opens the link still gets the form, and can leave it", async () => {
    localStorage.setItem("vedit.session", JSON.stringify({ access_token: "at", refresh_token: "rt", expires_at: 9e9,
      account: { id: "u1", name: "Ana", email: "ana@example.com", provider: "email", plan: "free" } }));
    await open(LINK);
    expect(host.querySelector("h1")!.textContent).toBe("Choose a new password");
    await press("Cancel");
    expect(host.textContent).toBe("Home is here");
  });

  it("an old link explains itself and offers a new one", async () => {
    await open("/#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired");
    expect(host.querySelector("[role=alert]")!.textContent).toBe("That link is too old or was used already. Choose Forgot password to get a new one.");
    expect(button("Forgot password?")).toBeTruthy();
  });
});
