import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/* A gameplay clip: cut by time on a timeline of pieces, with filters, effects, sounds and a transition on each cut. */

async function open(page: Page) {
  await page.addInitScript(() => localStorage.setItem("vedit.tours", "off"));
  await page.goto("/#/p/new/import?category=game");
  await page.locator('input[type="file"]').setInputFiles({ name: "valorant.mp4", mimeType: "video/mp4", buffer: Buffer.from("not really a video") });
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page).toHaveURL(/#\/p\/[^/]+\/pick/, { timeout: 20_000 });
  await page.goto(page.url().replace(/\/pick.*/, "/edit/h01"));
  await expect(pieces(page)).toHaveCount(1);
}
const pieces = (page: Page) => page.locator(".tl-pc");
const lengths = (page: Page) => page.locator(".tl-pc-tags b:first-child").allTextContents();

async function splitAt(page: Page, share: number) {
  const box = (await page.locator(".tl-content").boundingBox())!;
  await page.mouse.click(box.x + (box.width - 24) * share, box.y + 8);
  await page.keyboard.press("s");
}

test("the whole game is in the vertical frame, and there is no transcript to edit", async ({ page }) => {
  await open(page);
  await expect(page.getByRole("tab", { name: "Transcript" })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Captions" })).toHaveCount(0);
  await expect(page.getByRole("radio", { name: "Blurred" })).toBeChecked();
  const video = (await page.locator(".pv-fx video").boundingBox())!, frame = (await page.locator(".pv-frame").boundingBox())!;
  expect(Math.abs(video.width - frame.width)).toBeLessThan(2);
  expect(video.height).toBeLessThan(frame.height / 2);
});

test("split, move, trim, copy, delete and undo pieces", async ({ page }) => {
  await open(page);
  await splitAt(page, 0.4);
  await expect(pieces(page)).toHaveCount(2);
  expect(await lengths(page)).toEqual(["4.0 s", "6.0 s"]);

  const [a, b] = [(await pieces(page).nth(0).boundingBox())!, (await pieces(page).nth(1).boundingBox())!];
  await page.mouse.move(b.x + b.width / 2, b.y + 20);
  await page.mouse.down();
  await page.mouse.move(a.x + 60, b.y + 20, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => lengths(page)).toEqual(["6.0 s", "4.0 s"]);

  // the moved piece stays picked: pull its end in by a second's worth of pixels
  const end = (await page.locator(".tl-pc.on .tl-pc-edge.end").boundingBox())!;
  const second = (await pieces(page).nth(0).boundingBox())!.width / 6;
  await page.mouse.move(end.x + 5, end.y + 20);
  await page.mouse.down();
  await page.mouse.move(end.x + 5 - second, end.y + 20, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => lengths(page)).toEqual(["5.0 s", "4.0 s"]);

  await page.keyboard.press("Control+d");
  await expect(pieces(page)).toHaveCount(3);
  await page.keyboard.press("Delete");
  await expect(pieces(page)).toHaveCount(2);
  for (let i = 0; i < 5; i++) await page.keyboard.press("Control+z");
  await expect(pieces(page)).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Delete piece" })).toBeDisabled(); // the last piece stays
});

test("each piece has its own speed, and each cut its own transition", async ({ page }) => {
  await open(page);
  await splitAt(page, 0.5);
  await splitAt(page, 0.8);
  await expect(pieces(page)).toHaveCount(3);
  await page.getByRole("tab", { name: "Speed" }).click();
  await expect(page.getByText("Changes piece 3 only.")).toBeVisible();
  await page.getByRole("radio", { name: "0.5×" }).check();
  await expect.poll(() => lengths(page)).toEqual(["5.0 s", "3.0 s", "4.0 s"]);

  await page.getByRole("button", { name: /^Cut 1:/ }).click();
  await expect(page.getByText("Used on cut 1 only.")).toBeVisible();
  await page.getByRole("radio", { name: "Circle open" }).click();
  await expect(page.getByRole("button", { name: "Cut 1: Circle open. Change the transition" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Cut 2: Cut. Change the transition" })).toBeVisible();
  // the arrow keys move the choice, like any radio button
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("button", { name: "Cut 1: Circle close. Change the transition" })).toBeVisible();
});

test("a filter, an effect, a sound and styled text show on the picture and the timeline", async ({ page }) => {
  await open(page);
  await page.getByRole("tab", { name: "Color" }).click();
  await page.getByRole("radio", { name: "Black & white" }).click();
  await expect(page.locator(".pv-fx video")).toHaveCSS("filter", /url/);
  await page.getByRole("slider", { name: "Filter strength" }).fill("0.5");
  await expect(page.locator(".ed-row", { hasText: "Filter strength" }).getByText("50%")).toBeVisible();

  await page.getByRole("tab", { name: "Effects" }).click();
  await expect(page.locator(".tl-ovb")).toHaveCount(0);
  await page.getByRole("button", { name: "Add Cinema bars" }).click();
  await expect(page.locator(".pv-bars").last()).toBeVisible();
  await page.getByRole("button", { name: "Boom" }).click();
  await expect(page.locator(".tl-ovb.effect")).toHaveCount(1);
  await expect(page.locator(".tl-ovb.sound")).toHaveCount(1);

  await page.getByRole("tab", { name: "Text" }).click();
  await page.getByRole("button", { name: "Add text at the playhead" }).click();
  await page.getByRole("radio", { name: "Bangers" }).check({ force: true });
  await page.getByRole("radio", { name: "#FFD400" }).click();
  await page.getByRole("radio", { name: "Outline" }).check();
  await expect(page.locator(".pv-ov-text")).toHaveCSS("color", "rgb(255, 212, 0)");
  await expect(page.locator(".pv-ov-text span")).toHaveClass(/outline/);
});

for (const scheme of ["light", "dark"] as const) {
  test(`the gameplay editor has no serious accessibility problems (${scheme})`, async ({ page }) => {
    await page.addInitScript((s) => localStorage.setItem("vedit.theme", s), scheme);
    await open(page);
    await splitAt(page, 0.5);
    for (const tab of ["Color", "Effects", "Transition", "Speed", "Text"]) {
      await page.getByRole("tab", { name: tab }).click();
      if (tab === "Text") await page.getByRole("button", { name: "Add text at the playhead" }).click();
      const res = await new AxeBuilder({ page }).analyze();
      const bad = res.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
      expect(bad.map((v) => `${tab} ${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(", ")}`)).toEqual([]);
    }
  });
}

test("a talking clip keeps its word timeline: every lane sits beside its name, also once effects and sounds are used", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("vedit.tours", "off"));
  await page.goto("/#/p/mock-1/edit/h01");
  await expect(page.locator(".tx [data-w='0']")).toBeVisible();
  const aligned = async () => {
    const mid = (els: Element[]) => els.map((e) => { const r = e.getBoundingClientRect(); return Math.round(r.top + r.height / 2); });
    const names = await page.locator(".tl-names > span:not(:first-child)").evaluateAll(mid);
    const lanes = await page.locator(".tl-content > .tl-lane").evaluateAll(mid);
    expect(lanes).toHaveLength(names.length);
    lanes.forEach((y, i) => expect(Math.abs(y - names[i])).toBeLessThanOrEqual(2));
    expect((await page.locator(".tl-video").boundingBox())!.height).toBeGreaterThan(40);
    return lanes.length;
  };
  expect(await aligned()).toBe(5);
  await page.getByRole("tab", { name: "Effects" }).click();
  await page.getByRole("button", { name: "Add Glitch" }).click();
  await page.getByRole("button", { name: "Boom" }).click();
  await expect(page.locator(".tl-ovb.sound")).toHaveCount(1);
  expect(await aligned()).toBe(7);
});
