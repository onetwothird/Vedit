import "./dropart.css";

/** Pieces of a long video: how wide each is, and whether Vedit keeps it. */
const STRIP: [number, boolean][] = [[30, false], [22, true], [44, false], [18, true], [34, false], [26, true], [30, false]];

function Strip() {
  return (
    <span className="da-strip">
      {STRIP.map(([w, kept], i) => <i key={i} className={kept ? "kept" : undefined} style={{ flexGrow: w }} />)}
    </span>
  );
}

/** The picture in an empty drop area: what goes in. The parts Vedit keeps are yellow, and they lift out of the video
    while a file is held over it. */
export default function DropArt({ kind }: { kind: "video" | "videos" | "photos" }) {
  return (
    <span className={`drop-art ${kind}`} aria-hidden="true">
      {kind === "photos" ? (
        [0, 1, 2].map((i) => (
          <svg key={i} viewBox="0 0 48 64" className={i === 1 ? "kept" : undefined}>
            <rect width="48" height="64" rx="5" />
            <circle cx="34" cy="17" r="5" />
            <path d="M6 54 19 33l9 13 6-8 8 16z" />
          </svg>
        ))
      ) : kind === "videos" ? <><Strip /><Strip /><Strip /></> : <Strip />}
    </span>
  );
}
