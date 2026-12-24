// Runs in the page. Defines the fullscreen overlay.
(() => {
  if (window.__videoGallery) return;

  const DEFAULTS = {
    fade: 0, playing: true, advance: true, show: "video", orientation: "any", size: "fit", seconds: 5, arrows: true, sound: true,
  };
  const SHOWS = [["video", "Videos"], ["image", "Images"], ["both", "Both"]];
  const ORIENTATIONS = [["any", "Any"], ["horizontal", "Horizontal"], ["vertical", "Vertical"]];
  const SIZES = [["fit", "Fit screen"], ["actual", "Actual size"], ["stretch", "Stretch to fill"]];
  const SECONDS = [1, 2, 3, 5, 8, 10, 15, 20, 30, 60];
  const FADES = [[0, "Off"], [0.2, "Very fast"], [0.5, "Fast"], [1, "Medium"], [2, "Slow"], [3, "Very slow"]];

  let host, stage, current, pending, bar, status, playButton, arrows, exitButton, cleanup;
  let menu, menuButton, sizeSelect, menuWasOpen, muteBlocked, notice, empty, filtering = 0;
  let grid, tiles, watcher, all, media, index, settings, previousState, previousFocus, failed;
  let timer, idleTimer, token = 0, problem = "";

  const style = (el, css) => Object.assign(el.style, css);
  const make = (tag, css, props) => {
    const el = document.createElement(tag);
    style(el, css || {});
    return Object.assign(el, props || {});
  };

  function save(change) {
    Object.assign(settings, change);
    browser.storage.local.set(change);
  }

  // ---------- showing videos and pictures ----------

  const item = () => media[index];
  const isVideo = (el) => el?.localName === "video";
  const pause = (el) => { if (isVideo(el)) el.pause(); };

  // ---------- filters ----------

  const wantedType = (entry) => settings.show === "both" || entry.type === settings.show;

  // A square file counts as both horizontal and vertical.
  function matches(entry) {
    if (!wantedType(entry)) return false;
    if (settings.orientation === "any") return true;
    if (!entry.width) return false;
    return settings.orientation === "horizontal" ? entry.width >= entry.height : entry.height >= entry.width;
  }

  // Reads the size of a file the page did not state it for.
  const measure = (entry) => new Promise((done) => {
    const video = entry.type === "video";
    const el = video ? make("video", {}, { preload: "metadata", muted: true }) : new Image();
    const finish = () => {
      clearTimeout(limit);
      el.onload = el.onerror = el.onloadedmetadata = null;
      entry.width = (video ? el.videoWidth : el.naturalWidth) || 0;
      entry.height = (video ? el.videoHeight : el.naturalHeight) || 0;
      if (video) {
        el.removeAttribute("src");
        el.load();
      }
      done();
    };
    const limit = setTimeout(finish, 8000);
    el.onerror = el.onload = el.onloadedmetadata = finish;
    el.src = entry.url;
  });

  // Applies Show and Orientation, staying on the same file if it still matches.
  async function refilter() {
    const mine = ++filtering;
    if (settings.orientation !== "any") {
      const queue = all.filter((entry) => wantedType(entry) && !entry.width);
      if (queue.length) {
        problem = "checking sizes…";
        update();
        await Promise.all(Array.from({ length: 6 }, async () => {
          while (queue.length && host && mine === filtering) await measure(queue.shift());
        }));
        if (mine !== filtering || !host) return;
        problem = "";
      }
    }
    const shown = item();
    media = all.filter(matches);
    index = Math.max(media.indexOf(shown), 0);
    if (media.length && item() === current?.entry) {
      token++; // drops a file that was still loading
      discard(pending);
      pending = null;
      update();
      schedule();
      wake();
    } else {
      show(index);
    }
  }

  // Nothing matches the filters: say so, and leave the menu there to change them.
  function showNothing() {
    token++;
    clearTimeout(timer);
    discard(current);
    discard(pending);
    current = pending = null;
    failed = muteBlocked = false;
    problem = "";
    index = 0;
    update();
    wake();
  }

  // ---------- size ----------

  // The element is exactly as big as what you see, so a click beside it lands
  // on the empty background.
  function fit(el) {
    const { ratio, natural } = el;
    const size = settings.size;
    const full = size === "stretch" || !ratio;
    // "Actual size" is the file's own size, shrunk only if the screen is smaller.
    const cap = (pixels) => (size === "actual" ? `${pixels}px, ` : "");
    style(el, {
      width: full ? "100%" : `min(${cap(natural)}100cqw, calc(100cqh * ${ratio}))`,
      height: full ? "100%" : `min(${cap(natural / ratio)}100cqh, calc(100cqw / ${ratio}))`,
      objectFit: size === "stretch" ? "fill" : "contain",
    });
  }

  function createElement(entry) {
    const video = entry.type === "video";
    const el = make(video ? "video" : "img", {
      position: "absolute", left: "50%", top: "50%", transform: "translate(-50%, -50%)",
      border: "0", opacity: "0", pointerEvents: "none",
    }, video ? { controls: true, preload: "auto", playsInline: true } : {});
    el.entry = entry;
    el.ratio = el.natural = 0;
    fit(el);
    return el;
  }

  function discard(el) {
    if (!el) return;
    el.onload = el.onloadeddata = el.onerror = el.onended = null;
    if (isVideo(el)) {
      el.pause();
      el.removeAttribute("src");
      el.load();
    }
    el.remove();
  }

  function show(i) {
    if (!media.length) return showNothing();
    index = (i + media.length) % media.length;
    const mine = ++token; // a newer call makes this one give up
    clearTimeout(timer);
    problem = "";
    failed = false;
    discard(pending);
    pause(current);
    muteBlocked = false;
    const entry = item();
    const el = (pending = createElement(entry));

    const ready = (ok) => {
      if (mine !== token || !host || pending !== el) return;
      const old = current;
      current = el;
      pending = null;
      failed = !ok;
      for (const part of [el, old]) if (part) part.style.transition = `opacity ${settings.fade}s linear`;
      el.getBoundingClientRect(); // apply the starting opacity before fading
      el.style.opacity = ok ? "1" : "0";
      el.style.pointerEvents = ok ? "auto" : "none";
      if (old) {
        old.style.opacity = "0";
        old.style.pointerEvents = "none";
        setTimeout(discard, settings.fade * 1000 + 50, old);
      }
      if (!ok) problem = "could not load this one";
      update();
      wake();
      if (ok && isVideo(el) && settings.playing) startVideo(el);
      schedule();
      // Preload the neighbouring pictures so the next change is instant.
      for (const step of [1, -1]) {
        const near = media[(index + step + media.length) % media.length];
        if (near.type === "image") new Image().src = near.url;
      }
    };

    const loaded = (width, height) => {
      if (width && height) {
        el.natural = width;
        el.ratio = width / height;
        fit(el);
      }
      ready(true);
    };

    stage.append(el);
    el.onerror = () => ready(false);
    if (isVideo(el)) {
      el.onloadeddata = () => {
        el.onloadeddata = null;
        loaded(el.videoWidth, el.videoHeight);
      };
      el.onended = () => {
        if (el !== current) return;
        if (settings.playing && settings.advance) advance();
        else update();
      };
    } else {
      el.onload = () => loaded(el.naturalWidth, el.naturalHeight);
    }
    el.src = entry.url;
    update();
  }

  function startVideo(el) {
    el.muted = !settings.sound;
    el.play().catch(() => {
      // Firefox may refuse to start sound on its own.
      if (el !== current) return;
      el.muted = true;
      el.play().catch(() => {});
      muteBlocked = true;
      problem = "Firefox muted this one, click or press a key for sound";
      update();
    });
  }

  // Firefox allows sound once you have clicked or pressed a key on the page.
  function unblockSound() {
    if (!muteBlocked || !settings.sound || !isVideo(current)) return;
    muteBlocked = false;
    problem = "";
    const el = current;
    el.muted = false;
    el.play().catch(() => {
      el.muted = true;
      el.play().catch(() => {});
    });
    update();
  }

  // With auto-scroll on, videos move on when they end and pictures after the
  // chosen time. One that would not load is skipped shortly.
  function schedule() {
    clearTimeout(timer);
    if (!settings.playing || !settings.advance || !current) return;
    if (failed) timer = setTimeout(advance, 3000);
    else if (!isVideo(current) && media.length > 1) timer = setTimeout(advance, (settings.seconds + settings.fade) * 1000);
    else if (current.ended) timer = setTimeout(advance, 500); // auto-scroll was just switched back on
  }

  function advance() {
    show(index + 1); // wraps to the first after the last
  }

  // ---------- gallery view ----------

  function label(entry) {
    const extension = new URL(entry.url).pathname.split(".").pop().toLowerCase();
    if (entry.type === "image") return extension === "png" ? "PNG" : "JPEG";
    return extension === "mp4" ? "▶ MP4" : "▶ WebM";
  }

  function thumbnail(entry) {
    const css = { width: "100%", height: "100%", objectFit: "contain", display: "block", pointerEvents: "none" };
    // Without a preview picture, the address is filled in once the tile scrolls into view.
    const image = entry.type === "image";
    const firstFrame = () => {
      const video = make("video", css, { muted: true, preload: "metadata", playsInline: true });
      video.dataset.src = `${entry.url}#t=0.1`;
      return video;
    };
    if (!entry.thumb && !image) return firstFrame();
    const picture = make("img", css, { loading: "lazy", src: entry.thumb || entry.url });
    picture.onerror = () => {
      if (image) return;
      const video = firstFrame();
      picture.replaceWith(video);
      watcher?.observe(video);
    };
    return picture;
  }

  function select(i) {
    tiles[index].style.borderColor = "transparent";
    index = (i + tiles.length) % tiles.length;
    tiles[index].style.borderColor = "#4da3ff";
    tiles[index].scrollIntoView({ block: "nearest" });
  }

  function openGrid() {
    if (!media.length) return;
    token++; // stops a slide that is still loading
    clearTimeout(timer);
    discard(pending);
    pending = null;
    problem = "";
    pause(current);

    grid = make("div", {
      position: "absolute", inset: "0", overflowY: "auto", background: "#0b0d10", color: "#eee",
      outline: "none", padding: "60px 24px 24px", scrollbarColor: "#3a4452 #0b0d10",
    }, { tabIndex: -1 });
    const wrap = make("div", {
      display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: "10px",
      maxWidth: "1500px", margin: "0 auto",
    });
    const header = make("div", {
      position: "absolute", top: "12px", left: "24px", display: "flex", gap: "14px", alignItems: "center",
      font: "13px system-ui, sans-serif", color: "#eee",
    });
    header.append(button("‹ Back to viewer", "Back (G)", closeGrid),
                  make("span", {}, { textContent: `${media.length} ${media.every((m) => m.type === "video") ? "videos" : "items"}` }));

    tiles = media.map((entry, i) => {
      const tile = make("button", {
        position: "relative", height: "220px", padding: "0", background: "#161a20", color: "#eee",
        border: "2px solid transparent", borderRadius: "8px", overflow: "hidden", cursor: "pointer",
      }, { type: "button" });
      tile.append(thumbnail(entry));
      tile.append(make("span", {
        position: "absolute", left: "6px", bottom: "6px", padding: "2px 6px", borderRadius: "5px",
        background: "rgba(0,0,0,0.7)", font: "11px system-ui, sans-serif",
      }, { textContent: label(entry) }));
      tile.addEventListener("click", () => {
        removeGrid();
        show(i);
        host.focus({ preventScroll: true });
      });
      return tile;
    });
    wrap.append(...tiles);
    grid.append(wrap);
    closeOnEmptyClick(grid);

    host.shadowRoot.append(grid, header, exitButton);
    grid.header = header;
    style(exitButton, { opacity: "1", pointerEvents: "auto" });
    host.style.cursor = "";

    watcher = new IntersectionObserver((entries) => {
      for (const { isIntersecting, target } of entries) {
        if (!isIntersecting) continue;
        watcher.unobserve(target);
        target.src = target.dataset.src;
      }
    }, { root: grid, rootMargin: "300px" });
    for (const video of grid.querySelectorAll("video")) watcher.observe(video);

    select(index);
    grid.focus({ preventScroll: true });
  }

  function removeGrid() {
    watcher.disconnect();
    for (const video of grid.querySelectorAll("video")) {
      video.removeAttribute("src");
      video.load();
    }
    grid.header.remove();
    grid.remove();
    grid = null;
    wake();
  }

  // Back to the viewer on whatever is highlighted.
  function closeGrid() {
    removeGrid();
    if (current?.entry === item()) {
      update();
      if (isVideo(current) && settings.playing && !current.ended) startVideo(current);
      else schedule();
    } else {
      show(index);
    }
    host.focus({ preventScroll: true });
  }

  function gridKey(e) {
    const perRow = tiles.filter((t) => t.offsetTop === tiles[0].offsetTop).length;
    const actions = {
      ArrowRight: () => select(index + 1),
      ArrowLeft: () => select(index - 1),
      ArrowDown: () => select(Math.min(index + perRow, tiles.length - 1)),
      ArrowUp: () => select(Math.max(index - perRow, 0)),
      Home: () => select(0),
      End: () => select(tiles.length - 1),
      Enter: () => tiles[index].click(),
      g: closeGrid,
      Escape: close,
    };
    // Other keys (Page Up, Page Down) keep their normal job of scrolling.
    e.stopImmediatePropagation();
    const action = actions[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    if (!action) return;
    e.preventDefault();
    action();
  }

  // A click on empty background closes everything. It has to start there too, so
  // that dragging a video's seek bar off the edge does not close the gallery.
  function closeOnEmptyClick(area) {
    let startedHere = false;
    area.addEventListener("pointerdown", (e) => { startedHere = e.target === area && !menuWasOpen; });
    area.addEventListener("click", (e) => {
      if (startedHere && e.target === area && e.button === 0) close();
    });
  }

  // ---------- controls ----------

  const stopped = () => isVideo(current) && current.ended && !settings.advance;

  function update() {
    status.textContent = `${media.length ? index + 1 : 0} / ${media.length}`;
    // Notices sit apart from the bar: changing its width would move the buttons
    // out from under the pointer in the middle of a click.
    notice.textContent = problem;
    notice.style.display = problem ? "block" : "none";
    const kind = { video: "videos", image: "images", both: "files" }[settings.show];
    const way = settings.orientation === "any" ? "" : `${settings.orientation} `;
    empty.textContent = media.length || problem ? "" : `No ${way}${kind} on this page. Change it under Options.`;
    playButton.textContent = settings.playing && !stopped() ? "❚❚ Pause" : "▶ Play";
    for (const arrow of arrows) arrow.style.display = settings.arrows ? "block" : "none";
  }

  function togglePlay() {
    if (settings.playing && stopped()) {
      startVideo(current); // replay
      return update();
    }
    save({ playing: !settings.playing });
    if (!settings.playing) {
      clearTimeout(timer);
      pause(current);
    } else if (isVideo(current) && !failed) {
      if (current.ended) advance();
      else startVideo(current);
    } else {
      schedule();
    }
    update();
  }

  // ---------- options menu ----------

  const menuOpen = () => menu.style.display !== "none";

  function toggleMenu(open = !menuOpen()) {
    menu.style.display = open ? "flex" : "none";
    menuButton.textContent = open ? "☰ Options ▴" : "☰ Options ▾";
    wake();
  }

  function setSize(size) {
    save({ size });
    sizeSelect.value = size;
    if (current) fit(current);
    if (pending) fit(pending);
  }

  // Controls and pointer fade out after a moment without movement.
  function wake() {
    for (const el of [bar, exitButton, ...arrows]) style(el, { opacity: "1", pointerEvents: "auto" });
    host.style.cursor = "";
    clearTimeout(idleTimer);
    if (grid || menuOpen() || !media.length) return;
    idleTimer = setTimeout(function hide() {
      if (grid || menuOpen()) return;
      // Stay visible while the mouse rests on a control or a menu is in use.
      if (host.shadowRoot.querySelector("select:focus, button:hover, label:hover, select:hover")) {
        idleTimer = setTimeout(hide, 1000);
        return;
      }
      for (const el of [bar, exitButton, ...arrows]) style(el, { opacity: "0", pointerEvents: "none" });
      host.style.cursor = "none";
    }, 2500);
  }

  const BUTTON = {
    background: "#1d232b", color: "#eee", border: "1px solid #3a4452", borderRadius: "8px",
    padding: "4px 10px", font: "13px system-ui, sans-serif", cursor: "pointer",
  };

  function button(text, title, onClick, css) {
    const el = make("button", { ...BUTTON, ...css }, { textContent: text, title, type: "button" });
    el.addEventListener("click", () => { onClick(); host?.focus({ preventScroll: true }); });
    return el;
  }

  const ROW = { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "20px", cursor: "pointer" };

  function dropdown(text, choices, key, onChange) {
    const label = make("label", ROW, { textContent: text });
    const select = make("select", { ...BUTTON, padding: "3px 4px" });
    for (const [value, name] of choices) select.add(new Option(name, value));
    select.value = String(settings[key]);
    select.addEventListener("change", () => {
      onChange(typeof DEFAULTS[key] === "number" ? Number(select.value) : select.value);
      host.focus({ preventScroll: true });
    });
    label.append(select);
    return label;
  }

  function checkbox(text, key, onChange) {
    const label = make("label", ROW, { textContent: text });
    const box = make("input", { margin: "0", width: "16px", height: "16px", accentColor: "#4da3ff" },
                     { type: "checkbox", checked: settings[key] });
    box.addEventListener("change", () => {
      save({ [key]: box.checked });
      onChange?.(box.checked);
      update();
      host.focus({ preventScroll: true });
    });
    label.append(box);
    return label;
  }

  function buildControls(root) {
    const arrow = (side, glyph, step) => button(glyph, step > 0 ? "Next (→)" : "Previous (←)",
      () => (step > 0 ? advance() : show(index - 1)), {
        position: "absolute", top: "50%", [side]: "10px", transform: "translateY(-50%)",
        width: "30px", height: "44px", padding: "0", font: "22px system-ui, sans-serif",
        background: "rgba(0,0,0,0.55)", transition: "opacity 0.3s",
      });
    arrows = [arrow("left", "‹", -1), arrow("right", "›", 1)];

    bar = make("div", {
      position: "absolute", left: "50%", top: "12px", transform: "translateX(-50%)",
      display: "flex", gap: "14px", alignItems: "center", whiteSpace: "nowrap",
      padding: "8px 14px", borderRadius: "12px", background: "rgba(10,12,15,0.85)", color: "#eee",
      font: "13px system-ui, sans-serif", transition: "opacity 0.3s",
    });
    status = make("span", { minWidth: "56px", textAlign: "center" });
    notice = make("div", {
      position: "absolute", left: "50%", bottom: "70px", transform: "translateX(-50%)", display: "none",
      padding: "6px 12px", borderRadius: "8px", background: "rgba(10,12,15,0.85)", color: "#eee",
      font: "13px system-ui, sans-serif", whiteSpace: "nowrap", pointerEvents: "none",
    });
    empty = make("div", {
      position: "absolute", inset: "0", display: "grid", placeItems: "center", color: "#eee",
      font: "16px system-ui, sans-serif", pointerEvents: "none",
    });
    playButton = button("", "Play or pause (Space)", togglePlay, { minWidth: "84px" });

    menu = make("div", {
      position: "absolute", top: "calc(100% + 6px)", right: "0", display: "none", flexDirection: "column",
      gap: "10px", padding: "12px 14px", borderRadius: "12px", background: "rgba(10,12,15,0.95)",
      border: "1px solid #3a4452",
    });
    const size = dropdown("Size (S)", SIZES, "size", setSize);
    sizeSelect = size.querySelector("select");
    menu.append(
      dropdown("Show", SHOWS, "show", (show) => { save({ show }); refilter(); }),
      dropdown("Orientation", ORIENTATIONS, "orientation", (orientation) => { save({ orientation }); refilter(); }),
      size,
      checkbox("Auto-scroll to next", "advance", schedule),
      dropdown("Time per image", SECONDS.map((s) => [s, `${s} s`]), "seconds", (seconds) => { save({ seconds }); schedule(); }),
      dropdown("Fade", FADES, "fade", (fade) => { save({ fade }); schedule(); }),
      checkbox("Video sound", "sound", (on) => {
        muteBlocked = false;
        problem = "";
        if (isVideo(current)) current.muted = !on;
      }),
      checkbox("Arrows", "arrows"),
    );
    menuButton = button("☰ Options ▾", "Options", () => toggleMenu());

    bar.append(
      status,
      button("▦ Gallery", "Gallery view (G)", () => { toggleMenu(false); openGrid(); }),
      playButton,
      menuButton,
      menu,
    );
    exitButton = button("✕", "Close (Esc)", close, {
      position: "absolute", top: "12px", right: "12px", width: "36px", height: "36px", padding: "0",
      font: "18px system-ui, sans-serif", background: "rgba(0,0,0,0.65)", transition: "opacity 0.3s",
    });
    root.append(empty, notice, ...arrows, bar, exitButton);

    root.addEventListener("pointerdown", (e) => {
      menuWasOpen = menuOpen();
      const path = e.composedPath();
      if (menuWasOpen && !path.includes(menu) && !path.includes(menuButton)) toggleMenu(false);
      // The video's own controls look after their own sound.
      if (!isVideo(e.target)) unblockSound();
    }, true);
  }

  // ---------- open and close ----------

  function onKey(e) {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (grid) return gridKey(e);
    if (e.key === "Escape" && menuOpen()) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return toggleMenu(false);
    }
    unblockSound();
    const actions = {
      ArrowRight: advance,
      ArrowLeft: () => show(index - 1),
      Home: () => show(0),
      End: () => show(media.length - 1),
      " ": togglePlay,
      g: openGrid,
      s: () => setSize(SIZES[(SIZES.findIndex(([value]) => value === settings.size) + 1) % SIZES.length][0]),
      Escape: close,
    };
    const action = actions[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    if (!action) return;
    // Keep the website underneath from reacting to the same key.
    e.preventDefault();
    e.stopImmediatePropagation();
    wake();
    action();
  }

  // `quietly` keeps the window as it is: the gallery is being replaced.
  function close(quietly) {
    if (!host) return;
    token++;
    clearTimeout(timer);
    clearTimeout(idleTimer);
    cleanup();
    if (grid) removeGrid();
    clearTimeout(idleTimer);
    discard(current);
    discard(pending);
    current = pending = null;
    host.remove();
    host = null;
    previousFocus?.focus?.({ preventScroll: true });
    if (quietly !== true) browser.runtime.sendMessage({ type: "closed", previousState });
  }

  async function open(list, windowStateBefore) {
    if (host) {
      windowStateBefore ??= previousState;
      close(true);
    }
    settings = await browser.storage.local.get(DEFAULTS);
    all = list;
    media = [];
    index = 0;
    problem = "";
    menuWasOpen = muteBlocked = false;
    current = pending = grid = null;
    previousState = windowStateBefore;
    previousFocus = document.activeElement;

    host = make("div", { all: "initial", position: "fixed", inset: "0", zIndex: "2147483647", background: "#000" },
                { id: "video-gallery-host", tabIndex: -1 });
    const root = host.attachShadow({ mode: "open" });
    stage = make("div", { position: "absolute", inset: "0", containerType: "size", overflow: "hidden" });
    closeOnEmptyClick(stage);
    root.append(stage);
    buildControls(root);

    // Clicks in the gallery must not reach the website.
    for (const type of ["click", "mousedown", "mouseup", "pointerdown", "pointerup", "dblclick"]) {
      host.addEventListener(type, (e) => e.stopPropagation());
    }
    host.addEventListener("mousemove", wake);
    window.addEventListener("keydown", onKey, true);
    // Leaving the page restores the window.
    const onPageHide = () => close();
    window.addEventListener("pagehide", onPageHide);

    // Keep the page's own videos and music quiet underneath.
    const hush = (e) => { if (e.target !== host) e.target.pause?.(); };
    for (const el of document.querySelectorAll("video, audio")) el.pause();
    document.addEventListener("play", hush, true);

    cleanup = () => {
      document.removeEventListener("play", hush, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pagehide", onPageHide);
    };

    document.documentElement.append(host);
    host.focus({ preventScroll: true });
    refilter();
  }

  window.__videoGallery = { open };
})();
