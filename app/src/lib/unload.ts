// "Leave site?" while something would be lost: a video still uploading, or clips not sent to the cloud yet.

let holds = 0;
let leaving = false;
const warn = (e: BeforeUnloadEvent): void => {
  if (leaving) return;
  e.preventDefault();
  e.returnValue = ""; // older browsers ask only when this is set
};

/** The browser asks before the page is closed or reloaded until the returned function is called (once). */
export function holdPage(): () => void {
  if (holds++ === 0) window.addEventListener("beforeunload", warn);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    if (--holds === 0) window.removeEventListener("beforeunload", warn);
  };
}

/** Load the page again without asking: everything in memory belongs to an account that is no longer signed in. */
export function reloadPage(): void {
  leaving = true;
  window.location.reload();
}
