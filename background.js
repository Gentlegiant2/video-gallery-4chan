// Toolbar click, Alt+Shift+V or G: collect the files on the page and open the
// gallery.

const busy = new Set();

const badge = (tabId, text) => browser.action.setBadgeText({ tabId, text });

function flash(tabId, text) {
  badge(tabId, text);
  setTimeout(() => badge(tabId, ""), 3000);
}

async function openGallery(tab) {
  const tabId = tab.id;
  if (busy.has(tabId)) return;
  busy.add(tabId);
  try {
    const [frame] = await browser.scripting.executeScript({ target: { tabId }, files: ["collect.js"] });
    const items = frame.result || [];
    if (!items.length) return flash(tabId, "0");

    await browser.scripting.executeScript({ target: { tabId }, files: ["gallery.js"] });

    // Put the browser window itself in fullscreen (not available on Android).
    let previousState = null;
    if (browser.windows) {
      const win = await browser.windows.get(tab.windowId);
      if (win.state !== "fullscreen") {
        previousState = win.state;
        await browser.windows.update(tab.windowId, { state: "fullscreen" });
      }
    }

    await browser.scripting.executeScript({
      target: { tabId },
      func: (list, state) => window.__videoGallery.open(list, state),
      args: [items, previousState],
    });
  } catch (error) {
    // Firefox blocks extensions on about: pages, addons.mozilla.org, the PDF viewer, etc.
    console.error("Video Gallery:", error);
    flash(tabId, "✕");
  } finally {
    busy.delete(tabId);
  }
}

// The G key works on these sites.
const SITES = browser.runtime.getManifest().host_permissions;

browser.action.onClicked.addListener((tab) => {
  // Firefox only asks if access is missing, and only straight from a click.
  browser.permissions.request({ origins: SITES }).catch(() => {});
  openGallery(tab);
});

browser.runtime.onMessage.addListener((message, sender) => {
  if (message.type === "open") openGallery(sender.tab);
  if (message.type === "closed" && message.previousState && browser.windows) {
    browser.windows.update(sender.tab.windowId, { state: message.previousState });
  }
});
