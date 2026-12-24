// Runs in the page. Defines the fullscreen overlay.
(() => {
  if (window.__videoGallery) return;

  const DEFAULTS = { fade: 0, playing: true, arrows: true, sound: true };
  const FADES = [[0, "Off"], [0.2, "Very fast"], [0.5, "Fast"], [1, "Medium"], [2, "Slow"], [3, "Very slow"]];

  let host, stage, current, pending, bar, status, playButton, arrows, exitButton, cleanup;
  let grid, tiles, watcher, media, index, stretch, settings, previousState, previousFocus, failed;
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

  // ---------- showing videos ----------

  const item = () => media[index];

  // The video is exactly as big as what you see (the whole screen along at
  // least one side), so a click beside it lands on the empty background.
  function fit(el) {
    const { ratio } = el;
    const full = stretch || !ratio;
    style(el, {
      width: full ? "100%" : `min(100cqw, calc(100cqh * ${ratio}))`,
      height: full ? "100%" : `min(100cqh, calc(100cqw / ${ratio}))`,
      objectFit: stretch ? "fill" : "contain",
    });
  }

  function createElement(entry) {
    const el = make("video", {
      position: "absolute", left: "50%", top: "50%", transform: "translate(-50%, -50%)",
      border: "0", opacity: "0", pointerEvents: "none",
    }, { controls: true, preload: "auto", playsInline: true });
    el.entry = entry;
    el.ratio = 0;
    fit(el);
    return el;
  }

  function discard(el) {
    if (!el) return;
    el.onloadeddata = el.onerror = el.onended = null;
    el.pause();
    el.removeAttribute("src");
    el.load();
    el.remove();
  }

  function show(i) {
    index = (i + media.length) % media.length;
    const mine = ++token; // a newer call makes this one give up
    clearTimeout(timer);
    problem = "";
    failed = false;
    discard(pending);
    current?.pause();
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
      if (ok && settings.playing) startVideo(el);
      schedule();
    };

    stage.append(el);
    el.onloadeddata = () => {
      el.onloadeddata = null;
      if (el.videoWidth) {
        el.ratio = el.videoWidth / el.videoHeight;
        fit(el);
      }
      ready(true);
    };
    el.onerror = () => ready(false);
    el.onended = () => { if (el === current && settings.playing) advance(); };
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
      problem = "Firefox blocked the sound, click the video's speaker";
      update();
    });
  }

  // Videos move on when they end. One that would not load is skipped shortly.
  function schedule() {
    clearTimeout(timer);
    if (settings.playing && current && failed) timer = setTimeout(advance, 3000);
  }

  function advance() {
    show(index + 1); // wraps to the first after the last
  }

  // ---------- gallery view ----------

  function thumbnail(entry) {
    const css = { width: "100%", height: "100%", objectFit: "contain", display: "block", pointerEvents: "none" };
    // Without a preview picture, the address is filled in once the tile scrolls into view.
    const firstFrame = () => {
      const video = make("video", css, { muted: true, preload: "metadata", playsInline: true });
      video.dataset.src = `${entry.url}#t=0.1`;
      return video;
    };
    if (!entry.thumb) return firstFrame();
    const picture = make("img", css, { loading: "lazy", src: entry.thumb });
    picture.onerror = () => {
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
    token++; // stops a slide that is still loading
    clearTimeout(timer);
    discard(pending);
    pending = null;
    problem = "";
    current?.pause();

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
                  make("span", {}, { textContent: `${media.length} videos` }));

    tiles = media.map((entry, i) => {
      const tile = make("button", {
        position: "relative", height: "220px", padding: "0", background: "#161a20", color: "#eee",
        border: "2px solid transparent", borderRadius: "8px", overflow: "hidden", cursor: "pointer",
      }, { type: "button" });
      tile.append(thumbnail(entry));
      tile.append(make("span", {
        position: "absolute", left: "6px", bottom: "6px", padding: "2px 6px", borderRadius: "5px",
        background: "rgba(0,0,0,0.7)", font: "11px system-ui, sans-serif",
      }, { textContent: /\.mp4($|\?)/i.test(entry.url) ? "▶ MP4" : "▶ WebM" }));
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
      if (settings.playing && !current.ended) startVideo(current);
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
    area.addEventListener("pointerdown", (e) => { startedHere = e.target === area; });
    area.addEventListener("click", (e) => {
      if (startedHere && e.target === area && e.button === 0) close();
    });
  }

  // ---------- controls ----------

  function update() {
    status.textContent = `${index + 1} / ${media.length}` +
      (stretch ? "  •  stretched" : "") + (problem ? `  •  ${problem}` : "");
    playButton.textContent = settings.playing ? "❚❚ Pause" : "▶ Play";
    for (const arrow of arrows) arrow.style.display = settings.arrows ? "block" : "none";
  }

  function togglePlay() {
    save({ playing: !settings.playing });
    if (!current) {
      update();
    } else if (settings.playing) {
      if (current.ended) advance();
      else if (failed) schedule();
      else startVideo(current);
    } else {
      clearTimeout(timer);
      current.pause();
    }
    update();
  }

  // Controls and pointer fade out after a moment without movement.
  function wake() {
    for (const el of [bar, exitButton, ...arrows]) style(el, { opacity: "1", pointerEvents: "auto" });
    host.style.cursor = "";
    clearTimeout(idleTimer);
    if (grid) return;
    idleTimer = setTimeout(function hide() {
      if (grid) return;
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

  function dropdown(text, choices, key) {
    const label = make("label", {}, { textContent: text + " " });
    const select = make("select", { ...BUTTON, padding: "3px 4px" });
    for (const [value, name] of choices) select.add(new Option(name, value));
    select.value = String(settings[key]);
    select.addEventListener("change", () => {
      save({ [key]: Number(select.value) });
      host.focus({ preventScroll: true });
    });
    label.append(select);
    return label;
  }

  function checkbox(text, key) {
    const label = make("label", { cursor: "pointer" });
    const box = make("input", { verticalAlign: "middle", margin: "0 4px 0 0", accentColor: "#4da3ff" },
                     { type: "checkbox", checked: settings[key] });
    box.addEventListener("change", () => {
      save({ [key]: box.checked });
      if (key === "sound" && current) current.muted = !box.checked;
      update();
      host.focus({ preventScroll: true });
    });
    label.append(box, text);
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
    status = make("span", { whiteSpace: "pre" });
    playButton = button("", "Play or pause (Space)", togglePlay, { minWidth: "84px" });
    bar.append(
      status,
      button("▦ Gallery", "Gallery view (G)", openGrid),
      playButton,
      dropdown("Fade", FADES, "fade"),
      checkbox("Sound", "sound"),
      checkbox("Arrows", "arrows"),
    );
    exitButton = button("✕", "Close (Esc)", close, {
      position: "absolute", top: "12px", right: "12px", width: "36px", height: "36px", padding: "0",
      font: "18px system-ui, sans-serif", background: "rgba(0,0,0,0.65)", transition: "opacity 0.3s",
    });
    root.append(...arrows, bar, exitButton);
  }

  // ---------- open and close ----------

  function onKey(e) {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (grid) return gridKey(e);
    const actions = {
      ArrowRight: advance,
      ArrowLeft: () => show(index - 1),
      Home: () => show(0),
      End: () => show(media.length - 1),
      " ": togglePlay,
      g: openGrid,
      s: () => {
        stretch = !stretch;
        if (current) fit(current);
        update();
      },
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
    media = list;
    index = 0;
    stretch = false;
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
    show(0);
    wake();
  }

  window.__videoGallery = { open };
})();
