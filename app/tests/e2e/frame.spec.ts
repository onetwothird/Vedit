import { expect, test } from "@playwright/test";

async function openFraming(page: import("@playwright/test").Page) {
  await page.goto("/#/p/mock-1/edit/h01");
  await expect(page.locator('.tx [data-w="0"]')).toBeVisible();
  await page.getByRole("tab", { name: "Framing", exact: true }).click();
  return page.getByRole("tabpanel", { name: "Framing" });
}

test("choose any shape and resolution, move the picture and zoom, and it is all saved", async ({ page }) => {
  const tool = await openFraming(page);
  await expect(tool.getByText("Reels, Shorts and TikTok.")).toBeVisible();
  await expect(tool.getByText("Saved at 1080 × 1920 pixels", { exact: false })).toBeVisible();

  await tool.getByRole("radio", { name: "Custom" }).check({ force: true });
  await tool.getByRole("textbox", { name: "Width" }).fill("21");
  await tool.getByRole("textbox", { name: "Height" }).fill("9");
  await tool.getByRole("textbox", { name: "Height" }).press("Enter");
  await expect(tool.getByText("Saved at 2520 × 1080 pixels", { exact: false })).toBeVisible();

  await tool.getByRole("radio", { name: "720p" }).check({ force: true });
  await expect(tool.getByText("Saved at 1680 × 720 pixels", { exact: false })).toBeVisible();

  await tool.getByRole("textbox", { name: "Width" }).fill("9");
  await tool.getByRole("textbox", { name: "Height" }).fill("40");
  await expect(tool.getByRole("alert")).toContainText("no more than 3 times apart");

  await tool.getByRole("radio", { name: "16:9" }).check({ force: true });
  await expect(tool.getByText("Saved at 1280 × 720 pixels", { exact: false })).toBeVisible();
  await tool.getByRole("radio", { name: "9:16" }).check({ force: true });

  const up = tool.getByLabel("Up and down");
  await up.focus();
  await page.keyboard.press("End");
  await page.keyboard.press("Home");
  await expect(tool.getByRole("button", { name: "Reset position and zoom" })).toBeVisible();

  await tool.getByRole("radio", { name: "Bars" }).check({ force: true });
  // with bars the whole picture shows: it can be made bigger and moved
  await expect(tool.getByRole("slider", { name: "Size" })).toHaveValue("0");
  const before = (await page.locator(".pv-fx video").boundingBox())!;
  await tool.getByRole("slider", { name: "Up and down" }).focus();
  await page.keyboard.press("Home");
  await expect.poll(async () => (await page.locator(".pv-fx video").boundingBox())!.y).toBeLessThan(before.y - 20);
  await tool.getByRole("radio", { name: "Fill" }).check({ force: true });

  await page.waitForTimeout(1500);
  await page.reload();
  await page.getByRole("tab", { name: "Framing", exact: true }).click();
  await expect(page.getByRole("tabpanel", { name: "Framing" }).getByRole("radio", { name: "720p" })).toBeChecked();
});

test("export at a chosen resolution and in a custom shape", async ({ page }) => {
  await page.goto("/#/p/mock-1/export");
  await page.getByRole("checkbox", { name: "Custom shape" }).check({ force: true });
  await page.getByRole("textbox", { name: "Width" }).fill("3");
  await page.getByRole("textbox", { name: "Height" }).fill("4");
  await page.getByRole("radio", { name: "720p" }).check({ force: true });
  await expect(page.getByText("Vertical 720 × 1280", { exact: false })).toBeVisible();
  await page.getByRole("textbox", { name: "Width" }).fill("1");
  await page.getByRole("textbox", { name: "Height" }).fill("9");
  await expect(page.getByRole("alert")).toContainText("no more than 3 times apart");
});
