// Runs in the page. Returns every MP4 and WebM on it, in page order, as
// { url, thumb }. `url` is the video file itself; `thumb` is the page's own
// preview picture for it, when there is one.
(() => {
  const found = new Map();

  const add = (address, thumb) => {
    let u;
    try { u = new URL(address, document.baseURI); } catch { return; }
    if (!/^(https?|file|blob):$/.test(u.protocol)) return;
    if (u.protocol !== "blob:" && !/\.(mp4|webm)$/i.test(u.pathname)) return;
    u.hash = "";
    const entry = found.get(u.href) || { url: u.href, thumb: null };
    entry.thumb ||= thumb || null;
    found.set(u.href, entry);
  };

  // Addresses written out as text without being made into links.
  const addText = (text) => {
    const pattern = /https?:\/\/[^\s"'<>]+?\.(?:mp4|webm)(?![\w\/.-])(?:\?[^\s"'<>]*)?/gi;
    for (const address of text?.match(pattern) || []) add(address);
  };

  if (document.contentType.startsWith("video/")) {
    add(location.href);
  } else {
    // .postMessage is the text of a 4chan post.
    for (const el of document.querySelectorAll("a[href], video, .postMessage")) {
      if (el.closest("#video-gallery-host")) continue;
      if (el.localName === "a") {
        add(el.getAttribute("href"), el.querySelector("img")?.src);
      } else if (el.localName === "video") {
        // A blob: address here is a stream that cannot be played a second time.
        for (const address of [el.getAttribute("src"), ...[...el.querySelectorAll("source")].map((s) => s.getAttribute("src"))]) {
          if (address && !address.startsWith("blob:")) add(address, el.poster);
        }
      } else {
        addText(el.innerText);
      }
    }
    addText(document.body?.innerText);
  }

  return [...found.values()];
})();
