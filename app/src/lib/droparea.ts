import type { DragEvent } from "react";

const hasFiles = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes("Files");

/** Lets files be dropped anywhere on an element and everything inside it. `setOver` says whether files are held over
    it; dragging text or a link is left alone. */
export function dropArea(setOver: (over: boolean) => void, onDrop: (e: DragEvent) => void) {
  return {
    onDragOver(e: DragEvent) {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setOver(true);
    },
    // moving onto something inside it is not leaving it
    onDragLeave(e: DragEvent) {
      if (!(e.currentTarget as Element).contains(e.relatedTarget as Node | null)) setOver(false);
    },
    onDrop(e: DragEvent) {
      if (hasFiles(e)) onDrop(e);
    },
  };
}

/** Outside a drop area the browser would open a dropped file in place of the app, and the work on screen would be
    gone: refuse it there. */
export function refuseStrayDrops() {
  window.addEventListener("dragover", (e) => {
    if (e.defaultPrevented || !e.dataTransfer?.types.includes("Files")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "none";
  });
}
