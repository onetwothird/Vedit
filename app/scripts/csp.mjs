// Content-Security-Policy helpers for the two builds (cloud/README.md and the README's desktop section say when
// each runs):
//
//   node scripts/csp.mjs desktop        writes src-tauri/tauri.cloud.conf.json: the desktop CSP with https://*.modal.run
//                                       narrowed to the exact origin of VITE_CLOUD_URL; pass it to `tauri build --config`
//   node scripts/csp.mjs check-vercel   on Vercel (VERCEL=1, run before build:web): fails the build while vercel.json
//                                       still has a placeholder or does not allow VITE_ENGINE_URL (https and wss)
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const MODAL_WILDCARD = "https://*.modal.run";

/** The origin of an https URL with no path, query or credentials, or an Error saying what is wrong. */
export function httpsOrigin(value, name) {
  if (!String(value ?? "").trim()) throw new Error(`${name} is not set`);
  let url;
  try {
    url = new URL(String(value ?? "").trim());
  } catch {
    throw new Error(`${name} is not a URL`);
  }
  if (url.protocol !== "https:") throw new Error(`${name} must start with https://`);
  if (url.username || url.password || url.search || url.hash || (url.pathname !== "/" && url.pathname !== "")) {
    throw new Error(`${name} must be just the address, like https://<workspace>--vedit-engine-api.modal.run`);
  }
  return url.origin;
}

/** The desktop CSP with the Modal wildcard replaced by the one cloud API origin. */
export function narrowDesktopCsp(csp, cloudUrl) {
  const origin = httpsOrigin(cloudUrl, "VITE_CLOUD_URL");
  if (!csp.split(/[\s;]+/).includes(MODAL_WILDCARD)) throw new Error(`the desktop CSP no longer lists ${MODAL_WILDCARD}`);
  return csp
    .split(";")
    .map((part) => part.split(/(\s+)/).map((tok) => (tok === MODAL_WILDCARD ? origin : tok)).join(""))
    .join(";");
}

/** Problems with vercel.json's CSP for this engine URL (empty when it is ready to deploy). */
export function vercelCspProblems(vercel, engineUrl) {
  const header = (vercel.headers ?? []).flatMap((h) => h.headers ?? []).find((h) => h.key === "Content-Security-Policy");
  if (!header) return ["vercel.json has no Content-Security-Policy header"];
  const csp = header.value;
  const problems = [];
  const left = csp.match(/<[^>]+>/g);
  if (left) problems.push(`replace the placeholders in app/vercel.json: ${[...new Set(left)].join(", ")}`);
  let origin;
  try {
    origin = httpsOrigin(engineUrl, "VITE_ENGINE_URL");
  } catch (e) {
    return [...problems, e.message];
  }
  const directive = (name) => (csp.split(";").map((d) => d.trim().split(/\s+/)).find((d) => d[0] === name) ?? []).slice(1);
  const connect = directive("connect-src");
  const wss = origin.replace(/^https:/, "wss:");
  for (const need of [origin, wss]) if (!connect.includes(need)) problems.push(`connect-src must list ${need}`);
  if (!directive("media-src").includes(origin)) problems.push(`media-src must list ${origin}`);
  return problems;
}

function main(argv, env) {
  const here = (p) => resolve(dirname(fileURLToPath(import.meta.url)), "..", p);
  if (argv[0] === "desktop") {
    const conf = JSON.parse(readFileSync(here("src-tauri/tauri.conf.json"), "utf-8"));
    const csp = narrowDesktopCsp(conf.app.security.csp, env.VITE_CLOUD_URL);
    writeFileSync(here("src-tauri/tauri.cloud.conf.json"), JSON.stringify({ app: { security: { csp } } }, null, 2) + "\n");
    console.log("wrote src-tauri/tauri.cloud.conf.json (connect-src allows only the VITE_CLOUD_URL origin)");
    return 0;
  }
  if (argv[0] === "check-vercel") {
    if (env.VERCEL !== "1") return 0; // local builds use placeholder values
    const problems = vercelCspProblems(JSON.parse(readFileSync(here("vercel.json"), "utf-8")), env.VITE_ENGINE_URL);
    for (const p of problems) console.error(`vercel.json CSP: ${p}`);
    return problems.length ? 1 : 0;
  }
  console.error("usage: node scripts/csp.mjs desktop | check-vercel");
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exit(main(process.argv.slice(2), process.env));
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  }
}
