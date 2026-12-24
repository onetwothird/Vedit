import { expect, test, type Page } from "@playwright/test";

const tour = (page: Page) => page.getByRole("dialog", { name: /^Tour/ });
const start = (page: Page) => page.getByRole("button", { name: "Tour", exact: true }).click();

test("every screen has a tour that points at it with the cursor, and Done ends it", async ({ page }) => {
  const screens: [string, RegExp | string][] = [
    ["/#/", "Start here"],
    ["/#/p/new/import?category=game", "Drop a gameplay recording"],
    ["/#/p/mock-1/pick", "Every moment Vedit found"],
    ["/#/p/mock-1/edit/h01", "Click a word to cut it"],
    ["/#/p/mock-1/export", "The clips you kept"],
    ["/#/settings", "Your usual language"],
    ["/#/batch", "Choose as many as you like"],
    ["/#/s/new", "Photos and clips in order"],
  ];
  for (const [url, first] of screens) {
    await page.goto(url);
    await page.waitForLoadState("networkidle");
    await start(page);
    await expect(tour(page), url).toContainText(first);
    await expect(page.locator(".tour-ring"), url).toBeVisible();
    await expect(page.locator(".tour-cursor"), url).toBeAttached();
    await page.keyboard.press("ArrowRight");
    await expect(tour(page), url).toContainText("2 of");
    await page.keyboard.press("Escape");
    await expect(tour(page), url).toHaveCount(0);
  }
});

test("the sign-in screen has a tour that waits to be asked for", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("vedit.tours", "on"));
  await page.context().clearCookies();
  await page.goto("/#/signin");
  await expect(page.getByLabel("Email")).toBeVisible();
  await page.waitForTimeout(2500);
  await expect(tour(page)).toHaveCount(0); // never over the form by itself
  await page.goto("/#/signin?tour=1");
  await expect(tour(page)).toContainText("Long videos in", { timeout: 6000 });
});

test("plays by itself the first time with tours on, once, and Skip ends it", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("vedit.tours", "on"));
  await page.goto("/#/p/mock-1/pick");
  await expect(tour(page)).toContainText("1 of 4", { timeout: 6000 });
  await page.getByRole("button", { name: "Skip" }).click();
  await page.reload();
  await page.waitForTimeout(2500);
  await expect(tour(page)).toHaveCount(0);
});

test("with tours off in Settings nothing plays by itself, and Replay makes them play again", async ({ page }) => {
  await page.goto("/#/settings");
  await page.getByRole("radio", { name: "On", exact: true }).first().check({ force: true });
  await page.getByRole("button", { name: "Replay every tour" }).click();
  await expect(page.getByText("Every tour will play again")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("vedit.tours"))).toBe("on");
  await page.goto("/#/p/mock-1/pick");
  await expect(tour(page)).toContainText("1 of 4", { timeout: 6000 });
  await page.keyboard.press("Escape");

  await page.goto("/#/settings");
  await page.getByRole("radio", { name: "Off", exact: true }).first().check({ force: true });
  expect(await page.evaluate(() => localStorage.getItem("vedit.tours"))).toBe("off");
  await page.getByRole("button", { name: "Replay every tour" }).click();
  await page.goto("/#/p/mock-1/pick");
  await page.waitForTimeout(2500);
  await expect(tour(page)).toHaveCount(0);
  await start(page); // the button still works with tours off
  await expect(tour(page)).toContainText("1 of 4");
});

test("the guide's in-app tour link starts the tour in the category's words", async ({ page }) => {
  await page.goto("/#/guide/event");
  await page.getByRole("link", { name: "Take the tour inside the app" }).click();
  await expect(page).toHaveURL(/category=event/);
  await expect(tour(page)).toContainText("stitched cut of the day", { timeout: 6000 });
});
