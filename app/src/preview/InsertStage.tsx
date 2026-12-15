import { useEffect, useRef } from "react";
import { overlayUrl } from "../lib/overlayMedia";
import { useMediaUrl } from "../lib/useMediaUrl";
import type { Insert } from "./OverlayLayer";

/** An insert playing full screen over the paused main video, with its own sound. It calls `onDone` when its length is
    up, when the file ends or cannot be played, so the main video never waits on something that will not finish. */
export default function InsertStage({ insert, onDone }: { insert: Insert; onDone(): void }) {
  const { o } = insert;
  const { url, onError } = useMediaUrl(() => overlayUrl(o.path));
  const done = useRef(onDone);
  done.current = onDone;
  const video = useRef<HTMLVideoElement>(null);

  // a picture, or a file that cannot be shown: hold for its length (at most a moment when the file is missing)
  useEffect(() => {
    if (o.type === "video" && url) return;
    const id = setTimeout(() => done.current(), (url ? o.duration : Math.min(o.duration, 1.2)) * 1000);
    return () => clearTimeout(id);
  }, [o.type, o.duration, url]);

  const from = o.type === "video" ? o.src_in ?? 0 : 0;
  return (
    <div className="pv-insert" data-testid="insert-stage">
      {url && o.type === "image" && <img src={url} alt="" onError={() => { onError(); done.current(); }} />}
      {url && o.type === "video" && (
        <video
          ref={video}
          src={url}
          autoPlay
          playsInline
          onLoadedMetadata={(e) => { if (from > 0) e.currentTarget.currentTime = from; }}
          onTimeUpdate={(e) => { if (e.currentTarget.currentTime - from >= o.duration) done.current(); }}
          onEnded={() => done.current()}
          onError={() => { onError(); done.current(); }}
        />
      )}
      {!url && <span className="pv-insert-missing">{o.path.split(/[\/]/).pop()}</span>}
    </div>
  );
}
