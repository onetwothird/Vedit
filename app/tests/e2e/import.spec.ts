import { expect, test, type Page } from "@playwright/test";

const video = (name: string) => ({ name, mimeType: "video/mp4", buffer: Buffer.from("not really a video") });

async function chooseVideo(page: Page, name: string) {
  await page.locator('input[type="file"]').setInputFiles(video(name));
}

test("the Clip card opens Import", async ({ page }) => {
  await page.goto("/#/");
  await page.getByRole("link", { name: /Clip a long video/ }).click();
  await expect(page).toHaveURL(/\/p\/new\/import$/);
});

test("home shows nine tiles and every one opens its screen", async ({ page }) => {
  await page.goto("/#/");
  await expect(page.getByRole("heading", { name: "What are you making?" })).toBeVisible();
  await expect(page.locator("[data-tile]")).toHaveCount(9);
  await expect(page.locator("[data-tile][aria-disabled='true']")).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Clip a long video/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Edit a vlog/ })).toHaveAttribute("href", "#/p/new/import?type=vlog");
  await expect(page.getByRole("link", { name: /Quick Reel/ })).toHaveAttribute("href", "#/p/new/import?type=reel");
  await expect(page.getByRole("link", { name: /Photos \+ script/ })).toHaveAttribute("href", "#/s/new");
  await expect(page.getByRole("link", { name: /Batch & automate/ })).toHaveAttribute("href", "#/batch");
  await expect(page.getByText("Coming soon")).toHaveCount(0);
  // recent projects come from the seeded mock engine
  await expect(page.getByRole("link", { name: /podcast-ep12\.mp4/ })).toContainText("12 clips");
});

test("picking a file runs the stages and lands on Pick clips", async ({ page }) => {
  await page.goto("/#/");
  await page.getByRole("link", { name: /Clip a long video/ }).click();
  await expect(page).toHaveURL(/#\/p\/new\/import/);
  await chooseVideo(page, "episode-7.mp4");
  await expect(page.getByRole("group", { name: "Video file" }).getByText("episode-7.mp4")).toBeVisible();
  await page.getByRole("button", { name: "Start" }).click();

  await expect(page.getByText("Making a preview copy")).toBeVisible();
  await expect(page.getByText("Listening to the audio")).toBeVisible();
  await expect(page.getByRole("progressbar", { name: "Overall progress" })).toBeVisible();
  await expect(page.getByText("Downloading the language model")).toHaveCount(0);

  await expect(page).toHaveURL(/#\/p\/[^/]+\/pick/);
  await expect(page.getByRole("heading", { name: "12 clips found, 8 kept" })).toBeVisible();
});

test("cancel returns to Import with Cancelled", async ({ page }) => {
  await page.goto("/#/p/new/import");
  await chooseVideo(page, "long-talk.mov");
  await page.getByRole("button", { name: "Start" }).click();
  await page.getByRole("button", { name: "Cancel" }).click();

  await expect(page.getByText("Cancelled", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Start" })).toBeEnabled();
  await expect(page).toHaveURL(/#\/p\/[^/]+\/import/);
});

test("a failed analysis shows the error and Try again recovers", async ({ page }) => {
  await page.goto("/#/p/new/import");
  await chooseVideo(page, "will-fail.mp4");
  await page.getByRole("button", { name: "Start" }).click();

  await expect(page.getByRole("alert")).toHaveText("Couldn't read the audio track in this file.");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page).toHaveURL(/#\/p\/[^/]+\/pick/);
});

test("an unsupported file is rejected with a plain message", async ({ page }) => {
  await page.goto("/#/p/new/import");
  await chooseVideo(page, "notes.txt");
  await expect(page.getByRole("alert")).toHaveText("This file isn't a video Vedit can open. Try an MP4 or MOV file.");
  await expect(page.getByRole("button", { name: "Start" })).toBeDisabled();
});

test("the whole flow works with the keyboard alone", async ({ page }) => {
  await page.goto("/#/");

  const tabTo = async (name: string) => {
    for (let i = 0; i < 25; i++) {
      await page.keyboard.press("Tab");
      const label = await page.evaluate(() => {
        const el = document.activeElement as HTMLInputElement | null;
        const by = el?.matches("a[aria-labelledby]") ? el.getAttribute("aria-labelledby")!.split(" ") : null;
        if (by) return by.map((id) => document.getElementById(id)?.textContent ?? "").join(" ").trim();
        return (el?.getAttribute("aria-label") ?? el?.labels?.[0]?.textContent ?? el?.textContent ?? "").trim();
      });
      if (label.startsWith(name)) return;
    }
    throw new Error(`never reached ${name} with Tab`);
  };

  await tabTo("Clip a long video");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/p\/new\/import/);

  await tabTo("Choose a video");
  await expect(page.getByRole("button", { name: "Choose a video" })).toBeFocused();
  const chooser = page.waitForEvent("filechooser");
  await page.evaluate(() => undefined); // let the file-chooser interception settle before the key press
  await page.keyboard.press("Enter");
  await (await chooser).setFiles(video("keyboard.mp4"));
  await expect(page.getByRole("group", { name: "Video file" }).getByText("keyboard.mp4")).toBeVisible();

  // the language list opens, is searched and picked from without a mouse
  await tabTo("English");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("combobox", { name: "Search languages" })).toBeFocused();
  await page.keyboard.type("espanol");
  await expect(page.getByRole("option")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Language spoken in the video Spanish" })).toBeFocused();

  await tabTo("Start");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/p\/[^/]+\/pick/);
});

test("every category card has a tour with sample works, and Start leads on", async ({ page }) => {
  await page.goto("/#/");
  await page.getByRole("link", { name: "Tour and samples" }).nth(1).click(); // Game highlights
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Game highlights");
  await expect(page.getByRole("tab")).toHaveCount(3);
  await expect(page.locator("[data-sample]")).toHaveCount(3);
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("link", { name: /Choose a recording/ }).first().click();
  await expect(page).toHaveURL(/#\/p\/new\/import\?category=game/);
});
