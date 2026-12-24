// Runs on 4chan pages: G opens the gallery, except while you are typing.
// Closing it again is handled by the gallery itself.
(() => {
  const NOT_TEXT = ["checkbox", "radio", "button", "submit", "reset", "file", "range", "color", "image"];
  const typing = (el) =>
    Boolean(el) && (el.isContentEditable || el.localName === "textarea" || el.localName === "select" ||
      (el.localName === "input" && !NOT_TEXT.includes(el.type)));

  window.addEventListener("keydown", (e) => {
    if (!e.isTrusted || e.repeat || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || e.isComposing) return;
    if (e.key.toLowerCase() !== "g" || document.getElementById("video-gallery-host")) return;
    if (typing(e.composedPath()[0]) || document.designMode === "on") return;
    e.preventDefault();
    e.stopImmediatePropagation();
    browser.runtime.sendMessage({ type: "open" }).catch(() => {});
  }, true);
})();
