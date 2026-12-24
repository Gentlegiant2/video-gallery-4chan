// Runs in the page. Defines the fullscreen overlay.
(() => {
  if (window.__videoGallery) return;

  const DEFAULTS = {
    fade: 0, playing: true, auto: false, videoStep: "end", loop: true, show: "video", orientation: "any", size: "fit", seconds: 5, arrows: true, sound: true, strip: true,
  };
  const SHOWS = [["video", "Videos"], ["image", "Images"], ["both", "Both"]];
  const ORIENTATIONS = [["any", "Any"], ["horizontal", "Horizontal"], ["vertical", "Vertical"]];
  const STEPS = [["end", "At the end"], ["time", "After the time"]]; // when auto-scroll leaves a video
  const SIZES = [["fit", "Fit"], ["actual", "Actual"], ["stretch", "Stretch"]];
  const STRIP = 150; // width of the thumbnail column on the right
  const SECONDS = [1, 2, 3, 5, 8, 10, 15, 20, 30, 60];
  const FADES = [[0, "Off"], [0.2, "0.2 s"], [0.5, "0.5 s"], [1, "1 s"], [2, "2 s"], [3, "3 s"]];

  let host, stage, current, pending, bar, status, playButton, arrows, exitButton, cleanup;
  let menu, menuButton, menuShown, menuWasOpen, muteBlocked, notice, empty, filtering = 0;
  let strip, stripTab, stripMedia, stripWatcher, stripMarked;
  const syncs = []; // each option in the panel redraws itself from the settings
  const warm = new Map(); // videos loaded ahead of time, hidden in the stage, by address
  let grid, tiles, watcher, all, media, index, settings, previousState, previousFocus, failed;
  let timer, idleTimer, token = 0, problem = "";
  let browsing = false; // someone is scrolling through the strip by hand
  let late = false; // sizes came in while the gallery view was open
  let played = 0; // how long the video on screen has actually been playing, in ms
  let awake = false, held = false, pointer = null; // controls on screen; mouse button down; where the mouse is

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

  // Shows what matches Show and Orientation, staying on the same file if it does.
  function applyFilters() {
    const shown = item();
    media = all.filter(matches);
    index = Math.max(media.indexOf(shown), 0);
    layout();
    if (media.length && item() === pending?.entry) {
      update(); // already on its way
    } else if (media.length && item() === current?.entry) {
      token++; // drops a file that was still loading
      discard(pending);
      pending = null;
      update();
      schedule();
      prefetch();
    } else {
      show(index);
    }
  }

  // Adds files whose size has only just been learned.
  function addLate() {
    if (all.filter(matches).length === media.length) return;
    if (grid) {
      late = true; // added on the way out of the gallery view
      return;
    }
    const top = strip.scrollTop;
    applyFilters();
    if (browsing) strip.scrollTop = top;
  }

  // Filters at once on the sizes the page gave. Files it gave none for are read
  // afterwards, without holding anything up.
  async function refilter() {
    const mine = ++filtering;
    const unknown = settings.orientation === "any" ? [] :
      all.filter((entry) => wantedType(entry) && !entry.width && !entry.unreadable);
    applyFilters();
    if (!unknown.length) return;
    const stale = () => mine !== filtering || !host;
    const checking = "checking sizes…";
    if (!media.length) {
      problem = checking;
      update();
    }
    await Promise.all(Array.from({ length: 4 }, async () => {
      while (unknown.length && !stale()) {
        // The video on screen goes first.
        if (current && !comfortable(current)) {
          await new Promise((done) => setTimeout(done, 200));
          continue;
        }
        const entry = unknown.shift();
        await measure(entry);
        entry.unreadable = !entry.width;
        if (!stale() && !media.length) addLate(); // show the first match right away
      }
    }));
    if (stale()) return;
    if (problem === checking) problem = "";
    addLate();
    update();
  }

  // Nothing matches the filters: say so, and leave the menu there to change them.
  function showNothing() {
    token++;
    clearTimeout(timer);
    discard(current);
    discard(pending);
    current = pending = null;
    drop(() => true);
    failed = muteBlocked = false;
    problem = "";
    index = 0;
    layout();
    update();
    setControls(true);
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
    }, video ? { controls: awake, preload: "auto", playsInline: true } : {});
    el.entry = entry;
    el.ratio = el.natural = 0;
    fit(el);
    return el;
  }

  function discard(el) {
    if (!el) return;
    el.onload = el.onloadeddata = el.onerror = el.onended = null;
    el.oncanplay = el.oncanplaythrough = el.onplaying = el.onseeked = null;
    el.onprogress = el.onsuspend = el.onwaiting = el.onstalled = null;
    if (isVideo(el)) {
      el.pause();
      el.removeAttribute("src");
      el.load();
    }
    el.remove();
  }

  // ---------- loading the videos on either side ahead of time ----------

  // True once a video is no longer using the connection: it is all here, the
  // browser has stopped fetching it, or it cannot be loaded at all.
  function loadedUp(el) {
    if (!isVideo(el) || el.error) return true;
    if (el.readyState < 2) return false;
    const { buffered, duration } = el;
    const whole = buffered.length > 0 && buffered.start(0) < 0.5 && buffered.end(0) > duration - 0.5;
    return whole || el.networkState === el.NETWORK_IDLE;
  }

  // The video on screen also counts as fine with a long stretch in hand.
  function comfortable(el) {
    if (loadedUp(el)) return true;
    const { buffered, currentTime } = el;
    for (let i = 0; i < buffered.length; i++) {
      if (buffered.start(i) <= currentTime && buffered.end(i) - currentTime > 20) return el.readyState === 4;
    }
    return false;
  }

  // The first video after the one on screen, and the first one before it.
  function neighbours() {
    const near = [];
    for (const step of [1, -1]) {
      for (let k = 1; k < media.length; k++) {
        const entry = media[(index + step * k + media.length * k) % media.length];
        if (entry.type !== "video") continue;
        if (!near.includes(entry)) near.push(entry);
        break;
      }
    }
    return near;
  }

  function drop(unwanted) {
    for (const [url, el] of warm) {
      if (!unwanted(el)) continue;
      discard(el);
      warm.delete(url);
    }
  }

  // Loads the neighbours, but only while the video on screen can spare the
  // connection, and one at a time: the next one first.
  function prefetch() {
    if (!host || !current) return;
    const near = neighbours();
    drop((el) => !near.includes(el.entry));
    if (pending || !comfortable(current)) return;
    // Neighbouring pictures, so changing to one is instant.
    for (const step of [1, -1]) {
      const beside = media[(index + step + media.length) % media.length];
      if (beside?.type === "image") new Image().src = beside.url;
    }
    for (const entry of near) {
      let el = warm.get(entry.url);
      if (!el) {
        el = createElement(entry);
        el.muted = true;
        el.onprogress = el.onsuspend = el.oncanplaythrough = el.onerror = prefetch;
        el.src = entry.url;
        warm.set(entry.url, el);
        stage.append(el);
      }
      if (!loadedUp(el)) return;
    }
  }

  // The video on screen ran short, so the others give up the connection.
  function starved() {
    if (this === current && !loadedUp(this)) drop((el) => !loadedUp(el));
  }

  // Swaps a video for a still of its current frame, which stops its download
  // without leaving the screen black while the next one loads.
  function freeze(el) {
    const still = make("canvas", {}, { width: el.videoWidth, height: el.videoHeight });
    still.style.cssText = el.style.cssText;
    Object.assign(still, { entry: el.entry, ratio: el.ratio, natural: el.natural });
    still.getContext("2d").drawImage(el, 0, 0);
    el.before(still);
    discard(el);
    return still;
  }

  // Takes a video that was loaded ahead of time, ready to be shown from the start.
  function takeWarm(entry) {
    const el = warm.get(entry.url);
    if (!el) return null;
    warm.delete(entry.url);
    if (el.error) {
      discard(el); // try it again from scratch
      return null;
    }
    el.onprogress = el.onsuspend = el.oncanplaythrough = el.onerror = null;
    style(el, { transition: "none", opacity: "0", pointerEvents: "none" });
    if (el.currentTime > 0) el.currentTime = 0;
    fit(el);
    return el;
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
    const ahead = takeWarm(entry);
    const el = (pending = ahead || createElement(entry));
    // The file asked for goes first: unfinished downloads of other videos stop.
    if (!ahead || !loadedUp(el)) {
      drop((other) => !loadedUp(other));
      if (isVideo(current) && !loadedUp(current)) current = freeze(current);
    }
    markStrip();

    const ready = (ok) => {
      if (mine !== token || !host || pending !== el) return;
      const old = current;
      current = el;
      pending = null;
      played = 0;
      failed = !ok;
      for (const part of [el, old]) if (part) part.style.transition = `opacity ${settings.fade}s linear`;
      el.getBoundingClientRect(); // apply the starting opacity before fading
      el.style.opacity = ok ? "1" : "0";
      el.style.pointerEvents = ok ? "auto" : "none";
      if (old) retire(old);
      if (!ok) problem = "could not load this one";
      update();
      if (isVideo(el)) el.loop = loops();
      if (ok && isVideo(el) && settings.playing) startVideo(el);
      schedule();
      if (isVideo(el)) {
        el.onprogress = el.onsuspend = el.oncanplaythrough = el.onplaying = prefetch;
        el.onwaiting = el.onstalled = starved;
      }
      prefetch();
    };

    const loaded = (width, height) => {
      if (width && height) {
        el.natural = width;
        el.ratio = width / height;
        fit(el);
      }
      ready(true);
    };

    if (!ahead) stage.append(el);
    el.onerror = () => ready(false);
    const arrived = () => {
      if (el.readyState < 2) return;
      el.onloadeddata = el.oncanplay = el.onseeked = null;
      loaded(el.videoWidth, el.videoHeight);
    };
    if (isVideo(el)) {
      el.onloadeddata = el.oncanplay = el.onseeked = arrived;
      el.onended = () => {
        if (el !== current) return;
        if (settings.playing && movesAtEnd()) advance();
        else update();
      };
    } else {
      el.onload = () => loaded(el.naturalWidth, el.naturalHeight);
    }
    if (!ahead) el.src = entry.url;
    update();
    if (ahead) arrived(); // already here, so it shows at once
  }

  // Fades out what was on screen. A neighbouring video that is all loaded is
  // kept, so going back to it is instant.
  function retire(old) {
    old.style.opacity = "0";
    old.style.pointerEvents = "none";
    const keep = isVideo(old) && !old.error && loadedUp(old) && neighbours().includes(old.entry);
    if (!keep) return void setTimeout(discard, settings.fade * 1000 + 50, old);
    old.onended = old.onprogress = old.onplaying = old.onwaiting = old.onstalled = null;
    old.onsuspend = old.oncanplaythrough = old.onerror = prefetch;
    warm.set(old.entry.url, old);
    // Rewound once it is out of sight.
    setTimeout(() => {
      if (warm.get(old.entry.url) === old) old.currentTime = 0;
    }, settings.fade * 1000 + 50);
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

  const movesAtEnd = () => settings.auto && settings.videoStep === "end";

  // A video repeats if it has to fill the chosen time, if there is nothing to move
  // on to, or if auto-scroll is off and looping is on.
  const loops = () => (settings.auto ? settings.videoStep === "time" || media.length < 2 : settings.loop);

  // Auto-scroll: a picture stays for the chosen time. A video stays until its end,
  // or until it has played for the chosen time. One that would not load is skipped.
  function schedule() {
    clearTimeout(timer);
    if (!settings.auto || !settings.playing || !current || pending) return;
    if (failed) timer = setTimeout(advance, 3000);
    else if (media.length < 2) return;
    else if (!isVideo(current)) timer = setTimeout(advance, (settings.seconds + settings.fade) * 1000);
    else if (settings.videoStep === "time") countDown(current, performance.now());
    else if (current.ended) timer = setTimeout(advance, 500); // switched on after it had ended
  }

  // Time spent paused or waiting for data does not count.
  function countDown(el, since) {
    timer = setTimeout(() => {
      const now = performance.now();
      if (!el.paused && !el.seeking && el.readyState > 2) played += now - since;
      if (played >= settings.seconds * 1000) advance();
      else countDown(el, now);
    }, 100);
  }

  // Applies a change to any of the auto-scroll or loop settings.
  function retime() {
    if (isVideo(current)) {
      current.loop = loops();
      if (current.ended && current.loop && settings.playing && !pending) startVideo(current);
    }
    update();
    schedule();
  }

  function setAuto(on) {
    // Switching auto-scroll on also lifts an earlier pause.
    if (on && !settings.playing) {
      save({ playing: true });
      if (isVideo(current) && !current.ended && !failed && !pending) startVideo(current);
    }
    retime();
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

  function thumbnail(entry, loader) {
    const css = { width: "100%", height: "100%", objectFit: "contain", display: "block", pointerEvents: "none" };
    // Without a preview picture, the address is filled in once the tile scrolls into view.
    const image = entry.type === "image";
    const firstFrame = () => {
      const video = make("video", css, { muted: true, preload: "metadata", playsInline: true });
      video.dataset.src = `${entry.url}#t=0.1`;
      return video;
    };
    if (!entry.thumb && !image) {
      const video = firstFrame();
      loader.observe(video);
      return video;
    }
    const picture = make("img", css, { loading: "lazy", src: entry.thumb || entry.url });
    picture.onerror = () => {
      if (image) return;
      const video = firstFrame();
      picture.replaceWith(video);
      loader.observe(video);
    };
    return picture;
  }

  // Gives a video without a preview picture its address once it scrolls near.
  const lazyLoader = (root) => new IntersectionObserver((entries, observer) => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue;
      observer.unobserve(target);
      target.src = target.dataset.src;
    }
  }, { root, rootMargin: "300px" });

  function tileFor(entry, height, onClick) {
    const tile = make("button", {
      position: "relative", flex: "none", height, padding: "0", background: "#161a20", color: "#eee",
      border: "2px solid transparent", borderRadius: "8px", overflow: "hidden", cursor: "pointer",
    }, { type: "button" });
    tile.append(make("span", {
      position: "absolute", left: "6px", bottom: "6px", padding: "2px 6px", borderRadius: "5px", zIndex: "1",
      background: "rgba(0,0,0,0.7)", font: "11px system-ui, sans-serif",
    }, { textContent: label(entry) }));
    tile.addEventListener("click", onClick);
    return tile;
  }

  // ---------- thumbnail strip on the right ----------

  function emptyStrip() {
    stripWatcher?.disconnect();
    for (const video of strip.querySelectorAll("video")) {
      video.removeAttribute("src");
      video.load();
    }
    strip.replaceChildren();
    stripMedia = stripMarked = null;
  }

  function buildStrip() {
    emptyStrip();
    stripMedia = media;
    stripWatcher = lazyLoader(strip);
    for (const [i, entry] of media.entries()) {
      const tile = tileFor(entry, "96px", () => {
        browsing = false;
        show(i);
        host.focus({ preventScroll: true });
      });
      strip.append(tile);
      tile.prepend(thumbnail(entry, stripWatcher));
    }
  }

  // Highlights the file on screen and puts it in the middle of the strip.
  function markStrip() {
    if (stripMedia !== media) return;
    const tile = strip.children[index];
    const fresh = !stripMarked; // a new list jumps there instead of scrolling
    if (stripMarked) stripMarked.style.borderColor = "transparent";
    stripMarked = tile;
    if (!tile) return;
    tile.style.borderColor = "#4da3ff";
    centreStrip(fresh);
  }

  function centreStrip(atOnce) {
    // Don't pull the list away from someone who is scrolling through it.
    if (!stripMarked || (browsing && strip.matches(":hover"))) return;
    const top = stripMarked.offsetTop + stripMarked.offsetHeight / 2 - strip.clientHeight / 2;
    strip.scrollTo({ top, behavior: atOnce ? "instant" : "smooth" });
  }

  // Makes room for the strip: the video, arrows and controls all move left of it.
  function layout() {
    const open = settings.strip && !grid && media.length > 0;
    const width = open ? STRIP : 0;
    strip.style.transform = open ? "none" : "translateX(100%)";
    strip.style.visibility = open ? "visible" : "hidden";
    stage.style.right = empty.style.right = `${width}px`;
    arrows[1].style.right = `${width + 10}px`;
    exitButton.style.right = `${width + 12}px`;
    bar.style.left = notice.style.left = menu.style.left = `calc(50% - ${width / 2}px)`;
    stripTab.style.display = grid || !media.length ? "none" : "block";
    stripTab.style.right = `${width}px`;
    stripTab.textContent = open ? "›" : "‹";
    stripTab.title = open ? "Hide thumbnails (T)" : "Show thumbnails (T)";
    if (!open) return;
    if (stripMedia !== media) buildStrip();
    markStrip();
  }

  function setStrip(on) {
    save({ strip: on });
    syncMenu();
    layout();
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
      outline: "none", padding: "60px 24px 24px", scrollbarColor: "#3a4452 #0b0d10", scrollBehavior: "smooth",
    }, { tabIndex: -1 });
    const wrap = make("div", {
      display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: "10px",
      maxWidth: "1500px", margin: "0 auto",
    });
    const header = make("div", {
      position: "absolute", top: "12px", left: "24px", display: "flex", gap: "14px", alignItems: "center",
      font: "13px system-ui, sans-serif", color: "#eee",
    });
    header.append(button("‹ Back to viewer", "Back (V)", closeGrid),
                  make("span", {}, { textContent: `${media.length} ${media.every((m) => m.type === "video") ? "videos" : "items"}` }));

    watcher = lazyLoader(grid);
    tiles = media.map((entry, i) => {
      const tile = tileFor(entry, "220px", () => {
        removeGrid();
        show(i);
        host.focus({ preventScroll: true });
      });
      tile.prepend(thumbnail(entry, watcher));
      return tile;
    });
    wrap.append(...tiles);
    grid.append(wrap);
    closeOnEmptyClick(grid);

    host.shadowRoot.append(grid, header, exitButton);
    grid.header = header;
    style(exitButton, { opacity: "1", pointerEvents: "auto" });
    host.style.cursor = "";

    layout();
    fadeIn(grid);
    fadeIn(header);

    select(index);
    grid.focus({ preventScroll: true });
  }

  function removeGrid() {
    const old = grid;
    const header = old.header;
    watcher.disconnect();
    for (const el of [old, header]) style(el, { opacity: "0", pointerEvents: "none" });
    setTimeout(() => {
      for (const video of old.querySelectorAll("video")) {
        video.removeAttribute("src");
        video.load();
      }
      header.remove();
      old.remove();
    }, 180);
    grid = null;
    layout();
    if (media.length) setControls(false);
    if (late) {
      late = false;
      setTimeout(() => host && !grid && addLate()); // after the picked file is shown
    }
  }

  // Back to the viewer on whatever is highlighted.
  function closeGrid() {
    removeGrid();
    if (current?.entry === item() && current.localName !== "canvas") {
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
      g: close,
      v: closeGrid,
      Escape: close,
    };
    // Other keys (Page Up, Page Down) keep their normal job of scrolling.
    e.stopImmediatePropagation();
    if (e.repeat && e.key.toLowerCase() === "g") return;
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

  const stopped = () => isVideo(current) && current.ended && !movesAtEnd();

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
      played = 0;
      startVideo(current); // replay
      schedule();
      return update();
    }
    save({ playing: !settings.playing });
    if (!settings.playing) {
      clearTimeout(timer);
      pause(current);
    } else if (isVideo(current) && !failed && !pending) {
      if (current.ended) advance();
      else {
        startVideo(current);
        schedule();
      }
    } else {
      schedule();
    }
    update();
  }

  // ---------- options panel ----------

  const menuOpen = () => menuShown;

  function toggleMenu(open = !menuShown) {
    menuShown = open;
    style(menu, {
      opacity: open ? "1" : "0", visibility: open ? "visible" : "hidden", pointerEvents: open ? "auto" : "none",
      transform: `translate(-50%, -50%) scale(${open ? 1 : 0.95})`,
    });
    menuButton.style.background = open ? "#2f6fb3" : BUTTON.background;
    if (open) return wake();
    clearTimeout(idleTimer);
    if (awake) idleTimer = setTimeout(rest, 2500);
  }

  function syncMenu() {
    for (const sync of syncs) sync();
  }

  function setSize(size) {
    save({ size });
    syncMenu();
    if (current) fit(current);
    if (pending) fit(pending);
  }

  function fadeIn(el) {
    style(el, { opacity: "0", transition: "opacity 0.18s ease" });
    el.getBoundingClientRect(); // apply the starting opacity first
    el.style.opacity = "1";
  }

  // The bar, arrows, video controls and pointer. Only moving the mouse brings
  // them up: changing what is on screen never does.
  function setControls(on) {
    awake = on;
    for (const el of [bar, exitButton, stripTab, ...arrows]) {
      style(el, { opacity: on ? "1" : "0", pointerEvents: on ? "auto" : "none" });
    }
    for (const video of stage.querySelectorAll("video")) video.controls = on;
    host.style.cursor = on ? "" : "none";
  }

  // They stay while the mouse rests on a button or on the video's own controls.
  function inUse() {
    if (held || host.shadowRoot.querySelector("button:hover")) return true;
    return isVideo(current) && current.matches(":hover") && pointer.top > current.getBoundingClientRect().bottom - 45;
  }

  function rest() {
    clearTimeout(idleTimer);
    // With nothing to show they stay, as the way to change the filters.
    if (grid || menuOpen() || !media.length) return;
    if (inUse()) idleTimer = setTimeout(rest, 1000);
    else setControls(false);
  }

  function wake() {
    clearTimeout(idleTimer);
    setControls(true);
    idleTimer = setTimeout(rest, 2500);
  }

  function onMove(e) {
    // Browsers also report a move when the page changes under a still mouse, so
    // only a new position counts.
    const moved = pointer && (e.screenX !== pointer.x || e.screenY !== pointer.y);
    pointer = { x: e.screenX, y: e.screenY, top: e.clientY };
    held = e.buttons > 0;
    if (moved) wake();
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

  function row(text, control) {
    const el = make("div", { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "24px", minHeight: "30px" });
    el.append(make("span", {}, { textContent: text }), control);
    return el;
  }

  // A row of buttons, one of them lit.
  function choice(text, choices, key, onChange) {
    const group = make("div", { display: "flex", gap: "2px", padding: "2px", borderRadius: "9px", background: "#1a2029" });
    const parts = choices.map(([value, name]) => {
      const part = button(name, `${text}: ${name}`, () => {
        onChange(value);
        syncMenu();
      }, { border: "0", borderRadius: "7px", padding: "5px 11px", background: "transparent" });
      group.append(part);
      return [value, part];
    });
    syncs.push(() => {
      for (const [value, part] of parts) {
        const on = settings[key] === value;
        part.style.background = on ? "#2f6fb3" : "transparent";
        part.setAttribute("aria-pressed", String(on));
      }
    });
    return row(text, group);
  }

  function slider(text, values, key, onChange) {
    const shown = make("span", { minWidth: "34px", textAlign: "right" });
    const range = make("input", { width: "180px", margin: "0", accentColor: "#4da3ff", cursor: "pointer" },
                       { type: "range", min: "0", max: String(values.length - 1), step: "1", title: text });
    range.addEventListener("input", () => {
      onChange(values[Number(range.value)]);
      syncMenu();
    });
    range.addEventListener("change", () => host.focus({ preventScroll: true }));
    syncs.push(() => {
      range.value = String(values.indexOf(settings[key]));
      shown.textContent = `${settings[key]} s`;
    });
    const group = make("div", { display: "flex", gap: "10px", alignItems: "center" });
    group.append(range, shown);
    return row(text, group);
  }

  function toggle(text, key, onChange) {
    const knob = make("span", {
      position: "absolute", top: "3px", left: "3px", width: "16px", height: "16px", borderRadius: "50%",
      background: "#fff", transition: "transform 0.16s ease",
    });
    const track = button("", text, () => {
      const on = !settings[key];
      save({ [key]: on });
      onChange?.(on);
      syncMenu();
      update();
    }, { position: "relative", width: "40px", height: "22px", padding: "0", border: "0", borderRadius: "11px" });
    track.setAttribute("role", "switch");
    track.append(knob);
    syncs.push(() => {
      track.style.background = settings[key] ? "#2f6fb3" : "#39424f";
      knob.style.transform = settings[key] ? "translateX(18px)" : "none";
      track.setAttribute("aria-checked", String(settings[key]));
    });
    const el = row(text, track);
    el.style.cursor = "pointer";
    el.addEventListener("click", (e) => { if (!track.contains(e.target)) track.click(); });
    return el;
  }

  // Dims a row while it has no effect.
  function usedWhen(el, used) {
    syncs.push(() => { el.style.opacity = used() ? "1" : "0.45"; });
    return el;
  }

  function buildPanel() {
    syncs.length = 0;
    menuShown = false;
    menu = make("div", {
      position: "absolute", left: "50%", top: "50%", zIndex: "2", display: "flex", flexDirection: "column", gap: "8px",
      width: "max-content", maxHeight: "calc(100% - 130px)", overflowY: "auto", padding: "14px 18px 16px",
      borderRadius: "14px", background: "rgba(14,17,22,0.96)", border: "1px solid #3a4452",
      boxShadow: "0 18px 50px rgba(0,0,0,0.6)", color: "#eee", font: "13px system-ui, sans-serif", cursor: "default",
      opacity: "0", visibility: "hidden", pointerEvents: "none", transform: "translate(-50%, -50%) scale(0.95)",
      transition: "opacity 0.16s ease, transform 0.16s ease, visibility 0.16s, left 0.22s ease",
    });
    const head = row("Options", button("✕", "Close options (Esc)", () => toggleMenu(false),
                                       { border: "0", background: "transparent", padding: "3px 8px" }));
    style(head, { font: "600 15px system-ui, sans-serif", paddingBottom: "6px", borderBottom: "1px solid #2b333f" });
    menu.append(
      head,
      choice("Show", SHOWS, "show", (show) => { save({ show }); refilter(); }),
      choice("Orientation", ORIENTATIONS, "orientation", (orientation) => { save({ orientation }); refilter(); }),
      choice("Size (S)", SIZES, "size", setSize),
      toggle("Auto-scroll", "auto", setAuto),
      usedWhen(choice("Videos move on", STEPS, "videoStep", (videoStep) => { save({ videoStep }); retime(); }), () => settings.auto),
      slider("Time per slide", SECONDS, "seconds", (seconds) => { save({ seconds }); schedule(); }),
      usedWhen(toggle("Loop videos", "loop", retime), () => !settings.auto),
      choice("Fade", FADES, "fade", (fade) => { save({ fade }); schedule(); }),
      toggle("Video sound", "sound", (on) => {
        muteBlocked = false;
        problem = "";
        if (isVideo(current)) current.muted = !on;
      }),
      toggle("Arrows", "arrows"),
      toggle("Thumbnail strip (T)", "strip", setStrip),
    );
    syncMenu();
    return menu;
  }

  function buildControls(root) {
    const arrow = (side, glyph, step) => button(glyph, step > 0 ? "Next (→)" : "Previous (←)",
      () => (step > 0 ? advance() : show(index - 1)), {
        position: "absolute", top: "50%", [side]: "10px", transform: "translateY(-50%)",
        width: "30px", height: "44px", padding: "0", font: "22px system-ui, sans-serif",
        background: "rgba(0,0,0,0.55)", transition: "opacity 0.3s ease, right 0.22s ease",
      });
    arrows = [arrow("left", "‹", -1), arrow("right", "›", 1)];

    bar = make("div", {
      position: "absolute", left: "50%", top: "12px", transform: "translateX(-50%)",
      display: "flex", gap: "14px", alignItems: "center", whiteSpace: "nowrap",
      padding: "8px 14px", borderRadius: "12px", background: "rgba(10,12,15,0.85)", color: "#eee",
      font: "13px system-ui, sans-serif", transition: "opacity 0.3s ease, left 0.22s ease",
    });
    status = make("span", { minWidth: "56px", textAlign: "center" });
    notice = make("div", {
      position: "absolute", left: "50%", bottom: "70px", transform: "translateX(-50%)", display: "none",
      padding: "6px 12px", borderRadius: "8px", background: "rgba(10,12,15,0.85)", color: "#eee",
      font: "13px system-ui, sans-serif", whiteSpace: "nowrap", pointerEvents: "none", transition: "left 0.22s ease",
    });
    empty = make("div", {
      position: "absolute", inset: "0", display: "grid", placeItems: "center", color: "#eee",
      font: "16px system-ui, sans-serif", pointerEvents: "none", transition: "right 0.22s ease",
    });
    playButton = button("", "Play or pause (Space)", togglePlay, { minWidth: "84px" });

    menuButton = button("☰ Options", "Options", () => toggleMenu());

    bar.append(
      status,
      button("▦ Gallery", "Gallery view (V)", () => { toggleMenu(false); openGrid(); }),
      playButton,
      menuButton,
    );
    exitButton = button("✕", "Close (G or Esc)", close, {
      position: "absolute", top: "12px", right: "12px", width: "36px", height: "36px", padding: "0",
      font: "18px system-ui, sans-serif", background: "rgba(0,0,0,0.65)", transition: "opacity 0.3s ease, right 0.22s ease",
    });
    strip = make("div", {
      position: "absolute", top: "0", right: "0", bottom: "0", width: `${STRIP}px`, boxSizing: "border-box",
      display: "flex", flexDirection: "column", gap: "6px", padding: "calc(50vh - 48px) 6px", overflowY: "auto",
      transform: "translateX(100%)", visibility: "hidden", transition: "transform 0.22s ease, visibility 0.22s",
      overscrollBehavior: "contain", background: "#0b0d10", borderLeft: "1px solid #3a4452", cursor: "default",
      scrollbarWidth: "thin", scrollbarColor: "#3a4452 #0b0d10",
    });
    strip.addEventListener("wheel", () => { browsing = true; }, { passive: true });
    strip.addEventListener("pointerdown", (e) => { if (e.target === strip) browsing = true; }); // its scrollbar
    strip.addEventListener("mouseleave", () => {
      if (!browsing) return;
      browsing = false;
      centreStrip();
    });
    stripTab = button("›", "", () => setStrip(!settings.strip), {
      position: "absolute", top: "64px", right: "0", width: "18px", height: "48px", padding: "0", display: "none",
      borderRight: "0", borderRadius: "8px 0 0 8px", font: "16px system-ui, sans-serif",
      transition: "opacity 0.3s ease, right 0.22s ease",
    });
    const sheet = make("style", {}, { textContent: `
      button { transition: filter 0.12s ease, background-color 0.15s ease; }
      button:hover { filter: brightness(1.3); }
      button:active { filter: brightness(0.85); }
      button[aria-pressed="false"]:hover { background: #2a323e !important; }
    ` });
    root.append(sheet, empty, notice, ...arrows, bar, exitButton, strip, stripTab, buildPanel());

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
      g: close,
      v: openGrid,
      t: () => setStrip(!settings.strip),
      s: () => setSize(SIZES[(SIZES.findIndex(([value]) => value === settings.size) + 1) % SIZES.length][0]),
      Escape: close,
    };
    const action = actions[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    if (!action) return;
    // Keep the website underneath from reacting to the same key.
    e.preventDefault();
    e.stopImmediatePropagation();
    // A held G must not open and close over and over.
    if (e.repeat && e.key.toLowerCase() === "g") return;
    browsing = false;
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
    emptyStrip();
    clearTimeout(idleTimer);
    discard(current);
    discard(pending);
    current = pending = null;
    drop(() => true);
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
    awake = held = late = browsing = false;
    pointer = null;
    previousState = windowStateBefore;
    previousFocus = document.activeElement;

    host = make("div", { all: "initial", position: "fixed", inset: "0", zIndex: "2147483647", background: "#000" },
                { id: "video-gallery-host", tabIndex: -1 });
    const root = host.attachShadow({ mode: "open" });
    stage = make("div", { position: "absolute", inset: "0", containerType: "size", overflow: "hidden", transition: "right 0.22s ease" });
    closeOnEmptyClick(stage);
    root.append(stage);
    buildControls(root);

    // Clicks in the gallery must not reach the website.
    for (const type of ["click", "mousedown", "mouseup", "pointerdown", "pointerup", "dblclick"]) {
      host.addEventListener(type, (e) => e.stopPropagation());
    }
    host.addEventListener("mousemove", onMove);
    host.addEventListener("pointerdown", () => { held = true; }, true);
    host.addEventListener("pointerup", () => { held = false; }, true);
    setControls(false); // before it is on the page, so nothing flashes up
    window.addEventListener("keydown", onKey, true);
    const onResize = () => centreStrip(true);
    window.addEventListener("resize", onResize);
    // Leaving the page restores the window.
    const onPageHide = () => close();
    window.addEventListener("pagehide", onPageHide);

    // Keep the page's own videos and music quiet underneath.
    const hush = (e) => { if (e.target !== host) e.target.pause?.(); };
    for (const el of document.querySelectorAll("video, audio")) el.pause();
    document.addEventListener("play", hush, true);

    // The page's own scrollbar can lie over the right edge of the gallery, on top
    // of the thumbnail strip and its tab, so the page stops scrolling meanwhile.
    const page = document.documentElement.style;
    const overflow = [page.getPropertyValue("overflow"), page.getPropertyPriority("overflow")];
    page.setProperty("overflow", "hidden", "important");

    cleanup = () => {
      page.setProperty("overflow", ...overflow);
      document.removeEventListener("play", hush, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("resize", onResize);
    };

    document.documentElement.append(host);
    fadeIn(host);
    host.focus({ preventScroll: true });
    refilter();
  }

  window.__videoGallery = { open };
})();
