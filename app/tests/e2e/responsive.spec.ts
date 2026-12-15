// Every screen at phone, tablet and laptop widths: nothing may push the page sideways or hang out of the window.
import { expect, test, type Page } from "@playwright/test";

const WIDTHS = [360, 768, 1024, 1280];
const ROUTES = [
  "/#/", "/#/settings", "/#/p/new/import", "/#/p/new/import?category=game", "/#/s/new", "/#/batch",
  "/#/p/mock-1/pick", "/#/p/mock-1/edit/h01", "/#/p/mock-1/export",
];

/** Elements wider than the window (ignoring ones that scroll inside themselves, like the timeline). */
async function overflow(page: Page) {
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const bad: string[] = [];
    const scroller = (el: Element | null) => {
      for (let n = el; n && n !== document.body; n = n.parentElement) {
        const o = getComputedStyle(n).overflowX;
        const shell = n.classList.contains("screen") || n.classList.contains("pane") || n.classList.contains("app");
        if (n !== el && !shell && (o === "auto" || o === "scroll" || o === "hidden")) return true;
      }
      return false;
    };
    for (const el of document.querySelectorAll("body *")) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if ((r.right > vw + 1 || r.left < -1) && !scroller(el)) {
        bad.push(`${el.tagName.toLowerCase()}.${String((el as HTMLElement).className).split(" ")[0]} ${Math.round(r.left)}..${Math.round(r.right)}`);
      }
    }
    const shell = document.querySelector(".screen") ?? document.scrollingElement!;
    return { vw, scrollWidth: Math.max(shell.scrollWidth - (shell.clientWidth - vw), document.scrollingElement!.scrollWidth), bad: bad.slice(0, 6) };
  });
}

for (const theme of ["dark", "light"]) {
  for (const route of ROUTES) {
    for (const w of WIDTHS) {
      test(`${route} fits at ${w}px (${theme})`, async ({ page }) => {
        await page.setViewportSize({ width: w, height: 800 });
        await page.addInitScript((t) => localStorage.setItem("vedit.theme", t), theme);
        await page.goto(route);
        await page.waitForTimeout(900); // the rise-in animation and the mock engine settle
        const o = await overflow(page);
        expect(o.scrollWidth, `page scrolls sideways: ${o.bad.join(" | ")}`).toBeLessThanOrEqual(o.vw + 1);
        expect(o.bad, "elements outside the window").toEqual([]);
      });
    }
  }
}
