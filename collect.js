// Runs in the page. Returns every MP4, WebM, JPEG and PNG it links to, in page
// order, as { url, type, thumb }. `url` is the file itself; `thumb` is the
// page's own preview picture for it, when there is one.
(() => {
  const found = new Map();

  const typeOf = (path) =>
    /\.(mp4|webm)$/i.test(path) ? "video" : /\.(jpe?g|png)$/i.test(path) ? "image" : null;

  const add = (address, thumb, known) => {
    let u;
    try { u = new URL(address, document.baseURI); } catch { return; }
    if (!/^(https?|file):$/.test(u.protocol)) return;
    const type = known || typeOf(u.pathname);
    if (!type) return;
    u.hash = "";
    const entry = found.get(u.href) || { url: u.href, type, thumb: null };
    entry.thumb ||= thumb || null;
    found.set(u.href, entry);
  };

  // Addresses written out as text without being made into links.
  const addText = (text) => {
    const pattern = /https?:\/\/[^\s"'<>]+?\.(?:mp4|webm|jpe?g|png)(?![\w\/.-])(?:\?[^\s"'<>]*)?/gi;
    for (const address of text?.match(pattern) || []) add(address);
  };

  const direct = document.contentType;
  if (direct.startsWith("video/")) {
    add(location.href, null, "video");
  } else if (direct === "image/jpeg" || direct === "image/png") {
    add(location.href, null, "image");
  } else {
    // Pictures are taken from links only, so thumbnails and page decoration are
    // left out. .postMessage is the text of a 4chan post.
    for (const el of document.querySelectorAll("a[href], video, .postMessage")) {
      if (el.closest("#video-gallery-host")) continue;
      if (el.localName === "a") {
        add(el.getAttribute("href"), el.querySelector("img")?.src);
      } else if (el.localName === "video") {
        // A blob: address is a stream that cannot be played a second time; add() drops it.
        for (const address of [el.getAttribute("src"), ...[...el.querySelectorAll("source")].map((s) => s.getAttribute("src"))]) {
          if (address) add(address, el.poster, "video");
        }
      } else {
        addText(el.innerText);
      }
    }
    addText(document.body?.innerText);
  }

  return [...found.values()];
})();
