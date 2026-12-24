import type { Category, ProjectType } from "../engine/types";
import type { GuideKey } from "./guides";

export const TOUR_SCREENS = ["signin", "home", "import", "pick", "edit", "export", "settings", "batch", "story"] as const;
export type TourScreen = (typeof TOUR_SCREENS)[number];

/** Window event that starts the tour of the screen the person is on (the top bar's Tour button sends it). */
export const START_TOUR = "vedit:start-tour";

export interface TourStep {
  /** CSS selectors of what the step points at: the first one that is on screen is used, none: the step is skipped. */
  targets: string[];
  titleKey: string;
  textKey: string;
}

/** Which guide a project belongs to: its category, or (for a vlog or a Quick Reel, which have none) its type. */
export function tourKey(p: { category?: Category | string; type?: ProjectType | string }): GuideKey {
  if (p.type === "vlog") return "vlog";
  if (p.type === "reel") return "reel";
  switch (p.category) {
    case "game": case "tutorial": case "webinar": case "event": return p.category;
    default: return "clip";
  }
}

// what each screen points at, in the order a person meets it
const TARGETS: Record<TourScreen, string[][]> = {
  signin: [[".signin-show"], [".social"], [".signin-form"], [".signin-skip"]],
  home: [[".cat-head"], [".cat-card"], [".cat-tour"], [".recent"]],
  import: [[".imp-monitor"], [".imp-fields"], [".imp-next"]],
  pick: [[".pick-side"], [".pick-preview"], [".pick-info"], [".pick-foot"]],
  edit: [[".tx", ".ed-insp"], [".ed-rail"], [".ed-tl"], [".ed-player"], [".top .primary"]],
  export: [["section[aria-labelledby=ex-clips]"], [".set-grid"], ["section[aria-labelledby=ex-folder]"], [".top .primary"]],
  settings: [["#general"], ["#ai"], ["#brand"], ["#updates", "#models"]],
  batch: [[".imp-monitor"], [".imp-slate", ".imp-grid > aside"], [".top .primary"]],
  story: [[".story-head"], [".st-viewer"], [".st-scenes", ".imp-fields", ".imp-grid > aside"]],
};

// categories that have their own words for the first step of a screen (the rest use the shared words)
const OWN: Partial<Record<TourScreen, readonly GuideKey[]>> = {
  import: ["game", "tutorial", "webinar", "event"],
  pick: ["game", "event"],
  edit: ["game", "tutorial", "event"],
};

// first steps that are about something else altogether in a category: they have their own title and place to point at
const FIRST: Partial<Record<TourScreen, Partial<Record<GuideKey, string[]>>>> = {
  edit: { game: [".ed-tl"], event: [".ed-tl"] }, // cut by time on the timeline: there is no transcript to edit
};

/** The steps of a screen's tour. Step 1 has the category's own words where it has them. */
export function tourSteps(screen: TourScreen, key: GuideKey = "clip"): TourStep[] {
  const first = FIRST[screen]?.[key];
  return TARGETS[screen].flatMap((targets, i) => {
    const n = i + 1;
    const own = n === 1 && (OWN[screen] ?? []).includes(key);
    if (n > 1 && first && targets.some((s) => first.includes(s))) return []; // step 1 showed it already
    return [{
      targets: n === 1 && first ? first : targets,
      titleKey: n === 1 && first ? `tour.${screen}.1.${key}.title` : `tour.${screen}.${n}.title`,
      textKey: own ? `tour.${screen}.${n}.${key}.text` : `tour.${screen}.${n}.text`,
    }];
  });
}

const storeKey = (screen: TourScreen, key: GuideKey): string => `vedit.tour.${screen}.${key}`;

/** Whether this screen's tour has not been seen yet (per category on the screens a category changes). */
export function dueTour(screen: TourScreen, key: GuideKey = "clip"): boolean {
  try {
    return localStorage.getItem(storeKey(screen, key)) !== "1";
  } catch {
    return false; // nothing to remember it with: never play it unasked
  }
}

export function markTourSeen(screen: TourScreen, key: GuideKey = "clip"): void {
  try {
    localStorage.setItem(storeKey(screen, key), "1");
  } catch {
    /* private mode */
  }
}
