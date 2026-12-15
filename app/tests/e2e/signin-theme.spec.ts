import { expect, test } from "@playwright/test";

// The sign-in page follows the theme: the form side switches, and the product monitor keeps the dark inks in both.
for (const theme of ["dark", "light"]) {
  test(`sign in in the ${theme} theme has no leftover accent colour and a readable monitor`, async ({ page }) => {
    await page.goto("/#/signin");
    await page.evaluate((t) => localStorage.setItem("vedit.theme", t), theme);
    await page.reload();
    await expect(page.getByRole("button", { name: "Sign in", exact: true }).last()).toBeVisible();
    await page.waitForTimeout(1500); // the bars light up one after another
    const bar = page.locator(".signin-show .art-bar.on").first();
    await expect(bar).toBeVisible();
    const fill = await bar.evaluate((el) => getComputedStyle(el).fill);
    expect(fill).toBe("rgb(244, 244, 245)"); // ink on black, never the old green
    const form = await page.locator(".signin-main").evaluate((el) => getComputedStyle(el.parentElement!).backgroundColor);
    expect(form).toBe(theme === "light" ? "rgb(244, 244, 243)" : "rgb(24, 24, 27)");
  });
}
