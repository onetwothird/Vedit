import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

// mock-1 / h01 is the passage "Nobody um tells you this when you start. The first year is uh, like, brutal. I lost ..."
// with the two hard fillers (words 1 "um" and 12 "uh,") already cut.
const clockSeconds = (s: string): number => {
  const m = /^(\d+):(\d+\.\d)/.exec(s.trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
};

const word = (page: Page, i: number) => page.locator(`.tx [data-w="${i}"]`);
const footer = (page: Page) => page.locator(".ed-cutinfo");

async function open(page: Page, hid = "h01") {
  await page.goto(`/#/p/mock-1/edit/${hid}`);
  await expect(word(page, 0)).toBeVisible();
  await expect(footer(page)).toHaveText(/2 words cut/);
  await expect(page.locator(".pv video")).toBeVisible();
  await expect.poll(() => page.locator(".pv video").evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThanOrEqual(2);
}

test("cut a word from the transcript, see the gap, and undo it", async ({ page }) => {
  await open(page);
  await expect(page.locator(".tl-gap")).toHaveCount(2);
  await word(page, 4).click(); // "this"
  await page.getByRole("button", { name: "Cut word" }).click();
  await expect(word(page, 4)).toHaveClass(/\bcut\b/);
  await expect(footer(page)).toHaveText(/3 words cut/);
  await expect(page.locator(".tl-gap")).toHaveCount(3);
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();

  await page.keyboard.press("Control+z");
  await expect(word(page, 4)).not.toHaveClass(/\bcut\b/);
  await expect(footer(page)).toHaveText(/2 words cut/);
  await expect(page.locator(".tl-gap")).toHaveCount(2);

  await page.keyboard.press("Control+Shift+z");
  await expect(word(page, 4)).toHaveClass(/\bcut\b/);
  await page.getByRole("button", { name: "Restore all" }).click();
  await expect(footer(page)).toHaveText(/0 words cut/);
  await expect(page.locator(".tl-gap")).toHaveCount(0);
});

test("a cut word offers Restore word", async ({ page }) => {
  await open(page);
  await word(page, 1).click(); // "um", cut by the first pass
  await page.getByRole("button", { name: "Restore word" }).click();
  await expect(word(page, 1)).not.toHaveClass(/\bcut\b/);
  await expect(footer(page)).toHaveText(/1 word cut/);
});

test("Delete cuts the selection only while focus is in the transcript", async ({ page }) => {
  await open(page);
  await word(page, 4).click();
  await page.keyboard.press("Escape");
  await page.getByRole("slider", { name: "Playhead" }).focus();
  await page.keyboard.press("Delete");
  await expect(word(page, 4)).not.toHaveClass(/\bcut\b/);
  await word(page, 4).focus();
  await page.keyboard.press("Delete");
  await expect(word(page, 4)).toHaveClass(/\bcut\b/);
});

test("shift-click selects a range and Delete cuts all of it", async ({ page }) => {
  await open(page);
  await word(page, 5).click();
  await word(page, 7).click({ modifiers: ["Shift"] });
  await expect(page.locator(".tx .w.sel")).toHaveCount(3);
  await page.keyboard.press("Delete");
  for (const i of [5, 6, 7]) await expect(word(page, i)).toHaveClass(/\bcut\b/);
  await expect(footer(page)).toHaveText(/5 words cut/);
});

test("Edit text changes the caption on the video", async ({ page }) => {
  await open(page);
  await expect(page.locator("[data-caption]")).toContainText("Nobody");
  await word(page, 0).click();
  await page.getByRole("button", { name: "Edit text" }).click();
  const input = page.getByRole("textbox", { name: "Caption text" });
  await expect(input).toBeFocused();
  await input.fill("Noone");
  await input.press("Enter");
  await expect(page.locator("[data-caption]")).toContainText("Noone");
  await expect(word(page, 0)).toHaveText("Noone");

  // Esc leaves the word as it is
  await word(page, 0).click();
  await page.getByRole("button", { name: "Edit text" }).click();
  await page.getByRole("textbox", { name: "Caption text" }).fill("Zzz");
  await page.keyboard.press("Escape");
  await expect(word(page, 0)).toHaveText("Noone");
});

test("retype several words as one phrase, hide it, and go back to what was heard", async ({ page }) => {
  await open(page);
  const caption = page.locator("[data-caption]");
  await word(page, 0).click();
  await word(page, 2).click({ modifiers: ["Shift"] });
  await page.getByRole("button", { name: "Edit text" }).click();
  await page.getByRole("textbox", { name: "Caption text" }).fill("Not one single person tells");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(word(page, 0)).toHaveText("Not one single person tells");
  await expect(page.locator(".tx .w")).not.toHaveCount(0);
  await expect(word(page, 1)).toHaveCount(0); // the phrase is one button
  await expect(caption).toContainText("Not one single");
  await expect(footer(page)).toHaveText(/2 words cut/); // correcting a caption moves no cut

  await word(page, 0).click();
  await page.getByRole("button", { name: "Hide from captions" }).click();
  await expect(word(page, 0)).toHaveClass(/\boff\b/);
  await word(page, 0).click();
  await page.getByRole("button", { name: "Use what was heard" }).click();
  await expect(word(page, 0)).toHaveText("Nobody");
  await expect(word(page, 1)).toHaveCount(1);
  for (let i = 0; i < 3; i++) await page.keyboard.press("Control+z");
  await expect(word(page, 0)).toHaveText("Nobody");
  await expect(page.getByRole("button", { name: "Undo" })).toBeDisabled();
});

test("captions can come earlier or later, and sit at any height", async ({ page }) => {
  await open(page);
  await page.getByRole("tab", { name: "Captions" }).click();
  const caption = page.locator("[data-caption]");
  await expect(caption).toBeVisible();
  const height = page.getByRole("slider", { name: "Height" });
  const before = (await caption.boundingBox())!.y;
  await height.focus();
  for (let i = 0; i < 20; i++) await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await caption.boundingBox())!.y).toBeLessThan(before - 40);
  await expect(page.getByRole("radio", { name: "Lower" })).not.toBeChecked();
  await page.getByRole("radio", { name: "Lower" }).check();
  await expect.poll(async () => Math.abs((await caption.boundingBox())!.y - before)).toBeLessThan(2);

  await page.getByRole("slider", { name: "Timing" }).focus();
  await page.keyboard.press("End"); // two seconds later: nothing is captioned at the start any more
  await expect(page.getByText("2.00 s later")).toBeVisible();
  await expect(caption).toHaveCount(0);
});

test("listen to the video again in another language", async ({ page }) => {
  await open(page);
  await expect(page.getByText("Heard as Taglish.")).toBeVisible();
  await page.getByRole("button", { name: "Wrong language?" }).click();
  await page.getByRole("button", { name: "Language spoken in the video" }).or(page.getByRole("combobox", { name: "Language spoken in the video" })).first().click();
  await page.getByRole("option", { name: /^Japanese/ }).first().click();
  await page.getByRole("button", { name: "Listen again" }).click();
  await expect(page.getByText(/Listening again/).first()).toBeVisible();
  await expect(page.getByText("Heard as Japanese.")).toBeVisible({ timeout: 20_000 });
  await expect(footer(page)).toHaveText(/2 words cut/);
  await expect(page.getByRole("button", { name: "Undo" })).toBeDisabled();
});

test("text is dragged anywhere on the video, or placed with the sliders", async ({ page }) => {
  await open(page);
  await page.getByRole("tab", { name: "Text" }).click();
  await page.getByRole("button", { name: "Add text at the playhead" }).click();
  const layer = page.locator(".pv-ov-text span"), frame = (await page.locator(".pv-frame").boundingBox())!;
  const at = async () => { const b = (await layer.boundingBox())!; return [b.x + b.width / 2, b.y + b.height / 2] as const; };
  const [x, y] = await at();
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 30, y + 120, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => Math.round((await at())[0] - x)).toBe(-30);
  expect(Math.abs((await at())[1] - y - 120)).toBeLessThan(2);
  await expect(page.locator(".pv video")).toHaveJSProperty("paused", true); // a press on a layer does not play the video

  await page.getByRole("slider", { name: "Up and down" }).focus();
  await page.keyboard.press("End");
  await expect.poll(async () => Math.abs((await at())[1] - (frame.y + frame.height))).toBeLessThan(2);
  await page.getByRole("radio", { name: "Middle" }).check();
  await expect.poll(async () => Math.abs((await at())[1] - (frame.y + frame.height / 2))).toBeLessThan(2);
});

test("caption style, words at a time and position update the overlay", async ({ page }) => {
  await open(page);
  await page.getByRole("tab", { name: "Captions" }).click();
  await expect(page.locator("[data-box]")).toHaveCount(0);
  await page.getByRole("radio", { name: "Box" }).check();
  await expect(page.locator("[data-box]")).toBeVisible();
  await page.getByRole("radio", { name: "1", exact: true }).check();
  await expect(page.locator("[data-caption] [data-word]")).toHaveCount(1);
  const bottom = () => page.locator("[data-caption]").evaluate((e) => parseFloat((e as HTMLElement).style.bottom));
  const lower = await bottom();
  await page.getByRole("radio", { name: "Middle" }).check();
  await expect.poll(bottom).toBeGreaterThan(lower);
  await page.keyboard.press("Control+z");
  await expect.poll(bottom).toBeCloseTo(lower, 1);
});

test("karaoke and emoji caption styles draw in the preview", async ({ page }) => {
  await open(page);
  await page.getByRole("tab", { name: "Captions" }).click();
  await page.getByRole("radio", { name: "Karaoke" }).check();
  await expect(page.getByRole("radio", { name: "Karaoke" })).toBeChecked();
  // every word of the group is on screen, each with how far it has filled
  await expect(page.locator("[data-caption] [data-word][data-fill]")).toHaveCount(3);
  await page.getByRole("radio", { name: "Emoji" }).check();
  await expect(page.locator("[data-caption] [data-fill]")).toHaveCount(0);
  await expect(page.locator("[data-caption] [data-emoji]")).toHaveText(" 🙅"); // "Nobody tells you"
});

test("caption font, size, colours, outline and reset update the overlay", async ({ page }) => {
  await open(page);
  await page.getByRole("tab", { name: "Captions" }).click();
  const cap = page.locator("[data-caption]");
  await expect(cap).toHaveCSS("font-family", /Montserrat ExtraBold/); // the default font
  await expect(page.getByRole("radio", { name: "Montserrat ExtraBold" })).toBeChecked();
  await page.getByRole("radio", { name: "Anton" }).check();
  await expect(cap).toHaveCSS("font-family", /Anton/);
  await expect(cap).toHaveCSS("font-weight", "400"); // one-weight font: never fake-bolded

  const px = () => cap.evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
  const before = await px();
  const size = page.getByRole("slider", { name: "Size" });
  await size.focus();
  for (let i = 0; i < 10; i++) await page.keyboard.press("ArrowRight"); // 100% -> 150%
  await expect.poll(px).toBeCloseTo(before * 1.5, 0);

  await page.getByLabel("Text color").fill("#ff0000");
  await expect(cap).toHaveCSS("color", "rgb(255, 0, 0)");
  await page.getByRole("radio", { name: "All caps: Off" }).check();
  await expect(cap).toHaveCSS("text-transform", "none");

  await page.getByRole("button", { name: "Reset look" }).click();
  await expect(cap).toHaveCSS("font-family", /Montserrat ExtraBold/);
  await expect.poll(px).toBeCloseTo(before, 0);
  await expect(page.getByRole("button", { name: "Reset look" })).toHaveCount(0);
});

test("Clean offers subtitle-length word counts and keeps one selected", async ({ page }) => {
  await open(page);
  await page.getByRole("tab", { name: "Captions" }).click();
  await page.getByRole("radio", { name: "1", exact: true }).check();
  await page.getByRole("radio", { name: "Clean" }).check();
  await expect(page.getByRole("radio", { name: "10", exact: true })).toBeChecked();
  await page.getByRole("radio", { name: "4", exact: true }).check();
  await expect.poll(() => page.locator("[data-caption] [data-word]").count()).toBeLessThanOrEqual(4);
});

test("framing and sound settings save to the clip", async ({ page }) => {
  await open(page);
  await page.getByRole("tab", { name: "Framing" }).click();
  await page.getByRole("radio", { name: "Blur" }).check();
  await expect(page.getByRole("radio", { name: "Blur" })).toBeChecked();
  await page.getByRole("tab", { name: "Sound" }).click();
  await page.getByRole("radio", { name: "Remove background noise: On" }).check();
  await expect(page.getByRole("radio", { name: "Remove background noise: On" })).toBeChecked();
  await page.locator('input[type="file"][accept*="audio"]').setInputFiles({ name: "lofi.mp3", mimeType: "audio/mpeg", buffer: Buffer.from("x") });
  await expect(page.locator(".tl-music")).toContainText("lofi.mp3");
  await expect(page.getByText("Music and color look files are added on export.")).toBeVisible();
  await page.getByRole("tab", { name: "Framing" }).click();
  await expect(page.getByRole("radio", { name: "Blur" })).toBeChecked();
});

test("dragging a clip edge in Trim mode snaps to a word boundary", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Trim", exact: true }).click();
  const handle = page.locator("[data-edge=start]");
  const box = (await handle.boundingBox())!;
  const lane = (await page.locator(".tl-content").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(lane.x + lane.width * 0.13, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  const first = page.locator(".tl-seg.kept").first();
  await expect.poll(() => first.getAttribute("data-w0")).not.toBe("0");
  const k = Number(await first.getAttribute("data-w0"));
  expect(k).toBeGreaterThan(1);
  for (let i = 0; i < k; i++) await expect(word(page, i)).toHaveClass(/\bcut\b/);
  await expect(word(page, k)).not.toHaveClass(/\bcut\b/);
  // the kept video now starts exactly where the handle sits
  const h = (await handle.boundingBox())!;
  const s = (await first.boundingBox())!;
  expect(Math.abs(h.x + h.width / 2 - s.x)).toBeLessThan(2);
});

test("keyboard shortcuts", async ({ page }) => {
  await open(page);
  const tc = page.locator(".pv-tc");

  await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();

  const t0 = clockSeconds((await tc.textContent())!);
  await page.keyboard.press("l");
  await expect.poll(async () => clockSeconds((await tc.textContent())!)).toBeCloseTo(t0 + 5, 0);
  await page.keyboard.press("j");
  await expect.poll(async () => clockSeconds((await tc.textContent())!)).toBeCloseTo(t0, 0);

  await word(page, 9).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Cut word" })).toHaveCount(0);
  // focus is back on the word button: Space still plays and pauses, and does not reopen the popover
  await expect(word(page, 9)).toBeFocused();
  await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Cut word" })).toHaveCount(0);
  await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Cut word" })).toHaveCount(0);
  // Enter opens it
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Cut word" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("F2");
  await expect(page.getByRole("textbox", { name: "Caption text" })).toBeFocused();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Delete");
  await expect(word(page, 9)).toHaveClass(/\bcut\b/);
  await page.keyboard.press("Control+z");
  await expect(word(page, 9)).not.toHaveClass(/\bcut\b/);
  await page.keyboard.press("Control+Shift+z");
  await expect(word(page, 9)).toHaveClass(/\bcut\b/);

  // S is the split tool's key; splitting needs an engine op that does not exist yet, so it stays disabled
  await expect(page.getByRole("button", { name: "Split" })).toBeDisabled();

  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("ArrowDown");
  await expect(page).toHaveURL(/\/edit\/h02$/);
  await page.keyboard.press("ArrowUp");
  await expect(page).toHaveURL(/\/edit\/h01$/);
});

test("add a text layer, edit it, drag it, see it on the video, then undo", async ({ page }) => {
  await open(page);
  await page.getByRole("tab", { name: "Text", exact: true }).click();
  const tool = page.getByRole("tabpanel", { name: "Text" });
  await tool.getByRole("button", { name: "Add text at the playhead" }).click();
  const block = page.locator(".tl-ov-text .tl-ovb");
  await expect(block).toHaveCount(1);
  await expect(page.locator(".pv-ov-text")).toHaveText("Your text");

  const field = tool.getByRole("textbox", { name: "Text" });
  await field.fill("Wait for it");
  await field.press("Enter");
  await tool.getByRole("radio", { name: "Middle" }).check();
  await expect(page.locator(".pv-ov-text.center")).toHaveText("Wait for it");

  const box = (await block.boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 120, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await block.boundingBox())!.x).toBeGreaterThan(box.x + 60);

  await tool.getByRole("button", { name: "Duplicate" }).click();
  await expect(block).toHaveCount(2);
  await expect(tool.locator(".ly-item")).toHaveCount(2);
  await tool.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(block).toHaveCount(1);

  // undo every step back to before the layer was added
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  for (let i = 0; i < 10 && (await block.count()) > 0; i++) {
    await expect(undo).toBeEnabled();
    await undo.click();
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  }
  await expect(block).toHaveCount(0);
});

test("Previous and Next clip, and Export clips goes to export", async ({ page }) => {
  await open(page);
  await expect(page.getByRole("button", { name: "Previous clip" })).toBeDisabled();
  await page.getByRole("button", { name: "Next clip" }).click();
  await expect(page).toHaveURL(/\/edit\/h02$/);
  await expect(page.locator(".pv-title")).toContainText("The ₱500 mistake on my first gig");
  await page.getByRole("button", { name: "Previous clip" }).click();
  await expect(page).toHaveURL(/\/edit\/h01$/);
  const exp = page.getByRole("button", { name: /Export clips/ });
  await expect(exp).toContainText("8");
  await page.getByRole("checkbox", { name: /Keep Long story about my laptop/ }).check({ force: true });
  await expect(exp).toContainText("9");
  await exp.click();
  await expect(page).toHaveURL(/\/p\/mock-1\/export$/);
});

test("the shape switch is saved to the clip, undoable, and survives a reload", async ({ page }) => {
  await open(page);
  const frame = page.locator(".pv-frame");
  const tall = (await frame.boundingBox())!;
  expect(tall.height).toBeGreaterThan(tall.width);
  const ratio = async () => { const b = (await frame.boundingBox())!; return Math.round((b.width / b.height) * 100) / 100; };

  await page.getByRole("radio", { name: "16:9" }).check();
  await expect.poll(ratio).toBeCloseTo(16 / 9, 1);
  await page.getByRole("radio", { name: "1:1" }).check();
  await expect.poll(ratio).toBeCloseTo(1, 1);
  await page.keyboard.press("Control+z");
  await expect(page.getByRole("radio", { name: "16:9" })).toBeChecked();
  await page.keyboard.press("Control+z");
  await expect(page.getByRole("radio", { name: "9:16" })).toBeChecked();
  await expect.poll(ratio).toBeCloseTo(9 / 16, 1);

  await page.getByRole("radio", { name: "1:1" }).check();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.reload();
  await expect(word(page, 0)).toBeVisible();
  await expect(page.getByRole("radio", { name: "1:1" })).toBeChecked();
  await expect.poll(ratio).toBeCloseTo(1, 1);
  // the undo history is per session; the saved shape is what comes back
  await expect(page.getByRole("radio", { name: "9:16" })).not.toBeChecked();
});

for (const theme of ["dark", "light"]) {
  test(`no serious accessibility problems (${theme})`, async ({ page }) => {
    await page.goto("/#/");
    await page.evaluate((t) => localStorage.setItem("vedit.theme", t), theme);
    await open(page);
    const tabs = ["Transcript", "Captions", "Framing", "Sound"];
    for (const tab of tabs) {
      await page.getByRole("tab", { name: tab }).click();
      if (tab === "Transcript") await word(page, 3).click(); // the word popover open too
      const res = await new AxeBuilder({ page }).analyze();
      const bad = res.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
      expect(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
    }
  });
}

test("the Edit screen has no horizontal overflow at 375px", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await open(page);
  const m = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, inner: window.innerWidth }));
  expect(m.doc).toBe(m.inner);
  // the order on a phone: player, inspector, clips, timeline
  const y = async (sel: string) => (await page.locator(sel).boundingBox())!.y;
  expect(await y(".ed-player")).toBeLessThan(await y(".ed-insp"));
  expect(await y(".ed-insp")).toBeLessThan(await y(".ed-clips"));
  expect(await y(".ed-clips")).toBeLessThan(await y(".ed-tl"));
});
