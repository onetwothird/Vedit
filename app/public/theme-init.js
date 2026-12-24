// Pre-paint theme: runs before the app bundle so a saved dark theme never flashes light.
// A separate file (not inline) because the app's CSP forbids inline scripts.
(function () {
  var dark = false;
  try {
    dark = localStorage.getItem("vedit.theme") === "dark";
  } catch (e) {}
  if (dark) {
    document.documentElement.classList.remove("light");
    document.querySelector('meta[name="color-scheme"]').setAttribute("content", "dark");
  }
})();
