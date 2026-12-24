import { SOUNDS } from "../edit/looks";

// The editor's sounds, made by scripts/sfx.py and saved in public/sfx (the export makes the same ones itself).
const ready = new Map<string, HTMLAudioElement>();

/** Play a sound once. The browser stops at full volume; the export can go louder. */
export function playSound(name: string, volume = 0.8): void {
  if (!(name in SOUNDS) || typeof Audio === "undefined") return;
  let a = ready.get(name);
  if (!a) ready.set(name, (a = new Audio(`${import.meta.env.BASE_URL}sfx/${name}.mp3`)));
  a.volume = Math.min(1, Math.max(0, volume));
  a.currentTime = 0;
  a.play()?.catch(() => undefined); // refused before the first click, or no sound device
}
