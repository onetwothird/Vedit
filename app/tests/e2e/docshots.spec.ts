// Screenshots for README and the portfolio. Run with DOCSHOTS=<dir> npx playwright test docshots --project=chromium
import { expect, test, type Page } from "@playwright/test";
import path from "node:path";

const dir = process.env.DOCSHOTS;
test.skip(!dir, "set DOCSHOTS to a folder to save screenshots");
const shot = (page: Page, name: string) => page.screenshot({ path: path.join(dir!, `${name}.png`) });

test("docs screenshots", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/");
  await page.evaluate(() => localStorage.setItem("vedit.theme", "dark"));
  await page.reload();
  await expect(page.getByRole("list", { name: /./ }).first()).toBeVisible();
  await page.waitForTimeout(800);
  await shot(page, "home");

  await page.goto("/#/guide/game");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Game highlights");
  await page.waitForTimeout(600);
  await shot(page, "guide");

  await page.goto("/#/p/mock-1/pick");
  await page.waitForTimeout(1500);
  await shot(page, "pick");

  await page.goto("/#/p/mock-1/edit/h01");
  await expect(page.locator('.tx [data-w="0"]')).toBeVisible();
  await page.waitForTimeout(1200);
  await shot(page, "edit");

  await page.goto("/#/p/mock-1/export");
  await page.waitForTimeout(1200);
  await shot(page, "export");

  await page.goto("/#/settings");
  await page.waitForTimeout(800);
  await shot(page, "settings");

  await page.evaluate(() => localStorage.setItem("vedit.theme", "light"));
  await page.goto("/#/");
  await page.reload();
  await page.waitForTimeout(1000);
  await shot(page, "light");
});
