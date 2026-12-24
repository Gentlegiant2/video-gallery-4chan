// Runs in the page. Returns every MP4, WebM, JPEG and PNG it links to, in page
// order, as { url, type, thumb, width, height }. `url` is the file itself;
// `thumb` is the page's own preview picture for it, when there is one. The size
// is 0 when the page does not say.
(() => {
  const found = new Map();

  const typeOf = (path) =>
    /\.(mp4|webm)$/i.test(path) ? "video" : /\.(jpe?g|png)$/i.test(path) ? "image" : null;

  // 4chan writes the resolution by each file name: "(179 KB, 530x449)". Add-ons
  // put more on that line, so it is found by the file size in front of it.
  const stated = (el) => {
    const line = el.closest(".file")?.querySelector(".fileText")?.textContent;
    const m = line?.match(/[KMG]i?B,\s*(\d+)\s*[x\u00d7]\s*(\d+)/i);
    return m ? [Number(m[1]), Number(m[2])] : null;
  };

  // A thumbnail has the same shape as its file, which is all that sorting by
  // orientation needs. Spoiler and "file deleted" pictures say nothing.
  const shape = (img) => {
    if (!img || /spoiler|deleted/i.test(img.getAttribute("src")) || img.closest(".imgspoiler")) return null;
    const width = img.naturalWidth || parseFloat(img.style.width) || Number(img.getAttribute("width"));
    const height = img.naturalHeight || parseFloat(img.style.height) || Number(img.getAttribute("height"));
    return width && height && Math.max(width, height) >= 50 ? [width, height] : null;
  };

  const add = (address, thumb, known, size) => {
    let u;
    try { u = new URL(address, document.baseURI); } catch { return; }
    if (!/^(https?|file):$/.test(u.protocol)) return;
    const type = known || typeOf(u.pathname);
    if (!type) return;
    u.hash = "";
    const entry = found.get(u.href) || { url: u.href, type, thumb: null, width: 0, height: 0 };
    entry.thumb ||= thumb || null;
    if (size && !entry.width) [entry.width, entry.height] = size;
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
    // .postMessage is the text of a 4chan post.
    for (const el of document.querySelectorAll("a[href], video, img, .postMessage")) {
      if (el.closest("#video-gallery-host")) continue;
      if (el.localName === "a") {
        const thumb = el.querySelector("img");
        add(el.getAttribute("href"), thumb?.src, null, stated(el) || shape(thumb));
      } else if (el.localName === "img") {
        // A picture shown on the page itself. Small ones are thumbnails, banners
        // and icons, and a thumbnail that links to a file is covered by the link.
        const link = el.closest("a[href]");
        if (el.naturalWidth < 200 || el.naturalHeight < 200 || (link && typeOf(link.pathname || ""))) continue;
        add(el.currentSrc || el.src, null, null, [el.naturalWidth, el.naturalHeight]);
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
