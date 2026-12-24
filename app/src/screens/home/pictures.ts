import type { GuideKey } from "../../lib/guides";
import banca from "./img/banca.jpg";
import clip from "./img/clip.webp";
import event from "./img/event.webp";
import game from "./img/game.webp";
import jeepney from "./img/jeepney.jpg";
import lagoon from "./img/lagoon.jpg";
import map from "./img/map.jpg";
import postoffice from "./img/postoffice.jpg";
import reel from "./img/reel.webp";
import tutorial from "./img/tutorial.webp";
import vlog from "./img/vlog.webp";
import webinar from "./img/webinar.webp";

/** One picture per kind of video, for the Home cards and the guide pages (credits: img/CREDITS.md). */
export const PICTURE: Record<GuideKey, string> = { clip, game, tutorial, webinar, event, vlog, reel, photos: lagoon, batch: jeepney };

/** The kinds that start from several files show several. */
export const PICTURES: Partial<Record<GuideKey, string[]>> = {
  photos: [postoffice, jeepney, lagoon],
  batch: [map, jeepney, lagoon, banca],
};
