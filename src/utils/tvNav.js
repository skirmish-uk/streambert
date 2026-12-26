// Focus handling for a TV remote. Unlike gamepadSpatialNav.js (free movement to
// whatever is nearest) this follows TV conventions:
//  - the page content has the focus; the sidebar is only reached with Left
//  - Up/Down go to the next row, Left/Right stay within the row
//  - items below the fold are reachable, and the page scrolls along
//  - Back returns to the item that was selected before
//  - menus and dialogs take the focus and give it back when they close
// The focused element is marked with a data attribute, since React overwrites
// class names whenever it re-renders.

const ITEMS = [
  "a[href]",
  "button:not(:disabled)",
  '[role="button"]:not([aria-disabled="true"])',
  ".card",
  ".saved-thumb",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
  "[data-tv-player]",
].join(",");
const POPUPS =
  ".context-menu, .sidebar-context-menu, .source-dropdown--fixed, [data-tv-popup]";
const TEXT_FIELD =
  "textarea, input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file])";
// Where to start on a page, best first
const START = [
  "[data-tv-start]",
  ".hero-actions .btn-primary",
  ".detail-actions .btn-primary",
  ".card",
  ".history-row",
];
const FOCUS = "data-tv-focus";
const ROW = ".tv-row";

let current = null;
let currentRect = null; // where it was, in case it disappears
let currentIndex = -1; // its place among the items
let currentParent = null; // set when `current` is a button inside another item
let columnX = null; // kept while moving up and down
let lastContent = null;
let scope = document;
let beforeDialog = null;
let depth = 0;
const remembered = []; // per level of page history: { id, section, index, scroll }
// Page just opened, no key pressed yet: { until, restore, placed }
let auto = null;
let pausedUntil = 0;
let cache = null;
const lastInRow = new WeakMap();
let lastMove = 0;

const main = () => document.querySelector(".main");
const inSidebar = (el) => !!el.closest(".sidebar");
const isTextField = (el) => !!el?.matches?.(TEXT_FIELD);
const playerOpen = () =>
  document.documentElement.hasAttribute("data-tv-fullscreen");

function isShown(el) {
  if (!(el instanceof HTMLElement) || el.closest("[data-gamepad-ignore]"))
    return false;
  const style = getComputedStyle(el);
  if (style.visibility === "hidden" || style.display === "none") return false;
  if (el.offsetParent === null && style.position !== "fixed") return false;
  return el.offsetWidth > 0 && el.offsetHeight > 0;
}

// ── What can be selected ─────────────────────────────────────────────────────

function findScope() {
  const popups = [...document.querySelectorAll(POPUPS)].filter(isShown);
  if (popups.length) return popups.at(-1);
  const dialogs = [...document.querySelectorAll('[class*="overlay"]')].filter(
    (el) =>
      el.offsetWidth >= innerWidth * 0.6 &&
      el.offsetHeight >= innerHeight * 0.6 &&
      getComputedStyle(el).position === "fixed" &&
      isShown(el),
  );
  return dialogs.at(-1) || document;
}

/** Selectable elements → the item each one is nested in, or null. */
function getItems() {
  if (cache?.scope === scope) return cache.items;
  const found = new Set(
    [...scope.querySelectorAll(ITEMS)].filter(
      (el) => !el.matches(".sidebar-logo") && isShown(el),
    ),
  );
  // Plain elements with a click handler show it only through their cursor
  const clickable = (el) => /^(pointer|grab)$/.test(getComputedStyle(el).cursor);
  for (const el of scope.querySelectorAll("div, span, li, article, label")) {
    if (found.has(el) || el.matches(".sidebar-logo, .sidebar-logo *")) continue;
    if (!clickable(el)) continue;
    if (el.parentElement && clickable(el.parentElement)) continue;
    if (isShown(el)) found.add(el);
  }
  const items = new Map();
  for (const el of found) {
    let p = el.parentElement;
    while (p && !found.has(p)) p = p.parentElement;
    items.set(el, p);
  }
  cache = { scope, items };
  return items;
}

const topLevel = (sidebar) =>
  [...getItems()]
    .filter(([el, parent]) => !parent && inSidebar(el) === sidebar)
    .map(([el]) => el);

// ── Selecting ────────────────────────────────────────────────────────────────

const SECTION = ".section, .library-section";
const sectionName = (el) =>
  el.closest(SECTION)?.firstElementChild?.textContent || "";

/** Recognises the same item after its page has been rebuilt. */
const signature = (el) =>
  [el.tagName, sectionName(el), (el.textContent || el.title).slice(0, 120)].join("|");

function remember(el) {
  const siblings = topLevel(false).filter(
    (c) => c.closest(SECTION) === el.closest(SECTION),
  );
  return { id: signature(el), section: sectionName(el), index: siblings.indexOf(el) };
}

function findRemembered({ id, section, index }, exact) {
  const items = topLevel(false);
  const same = items.find((el) => signature(el) === id);
  if (same || exact) return same;
  // Changed meanwhile, e.g. "Continue watching" moved on to the next episode
  const siblings = items.filter((el) => section && sectionName(el) === section);
  return siblings[Math.min(index, siblings.length - 1)];
}

function isSticky(el) {
  for (; el && el !== scope && !el.matches?.(".main"); el = el.parentElement)
    if (/sticky|fixed/.test(getComputedStyle(el).position)) return true;
  return false;
}

/** Returns how far the element moves sideways. */
function scrollTo(el, behavior) {
  let shift = 0;
  const rect = el.getBoundingClientRect();
  const row = el.closest(ROW);
  if (row) {
    // Keep part of the next poster in view on both sides
    const box = row.getBoundingClientRect();
    const peek = rect.width * 0.6;
    const over = rect.right + peek - box.right;
    const under = rect.left - peek - box.left;
    const wanted = over > 0 ? over : Math.min(under, 0);
    const left = Math.max(
      0,
      Math.min(row.scrollLeft + wanted, row.scrollWidth - row.clientWidth),
    );
    shift = row.scrollLeft - left;
    if (shift) row.scrollTo({ left, behavior });
  }
  if (scope === document && isSticky(el)) return shift;
  const page = main();
  const nested = el.closest(".sidebar, [class*='overlay'], [data-tv-popup]");
  if (!page?.contains(el) || (nested && nested !== el && page.contains(nested))) {
    el.scrollIntoView({ block: "nearest", behavior });
    return shift;
  }
  const height = page.clientHeight;
  const top = rect.top - page.getBoundingClientRect().top;
  const inPage = top + page.scrollTop;
  let target = page.scrollTop;
  if (inPage + rect.height + 8 <= height) target = 0; // fits on the first screen
  else if (top < 90 || rect.height > height - 120) target = inPage - 90;
  else if (top + rect.height > height - 30)
    target = inPage + rect.height - height + 30;
  if (Math.abs(target - page.scrollTop) > 1)
    page.scrollTo({ top: target, behavior });
  return shift;
}

function select(el, { behavior = "smooth", keepColumn = false } = {}) {
  if (!el) return;
  if (current !== el) {
    current?.removeAttribute(FOCUS);
    if (isTextField(document.activeElement)) document.activeElement.blur();
  }
  current = el;
  currentParent = getItems().get(el) || null;
  el.setAttribute(FOCUS, "");
  el.focus?.({ preventScroll: true });
  const before = el.getBoundingClientRect();
  const shift = scrollTo(el, behavior);
  currentRect = el.getBoundingClientRect();
  currentIndex = [...getItems().keys()].indexOf(el);
  if (!keepColumn) columnX = before.left + shift + before.width / 2;
  if (scope === document && !inSidebar(el)) {
    lastContent = el;
    remembered[depth] = remember(el);
    if (el.closest(ROW)) lastInRow.set(el.closest(ROW), el);
  }
}

function startItem() {
  const items = getItems();
  if (items.has(document.activeElement) && isTextField(document.activeElement))
    return document.activeElement;
  if (scope !== document) {
    const all = [...items.keys()];
    return (
      all.find((el) => el.matches("[data-tv-start]")) ||
      all.find((el) => el.matches(".btn-primary")) ||
      all[0]
    );
  }
  const content = topLevel(false);
  for (const selector of START) {
    const el = content.find((c) => c.matches(selector));
    if (el) return el;
  }
  return content.find((el) => main()?.contains(el)) || content[0];
}

function closestTo(rect) {
  let best = null;
  let bestDistance = Infinity;
  for (const el of topLevel(false)) {
    if (isSticky(el)) continue;
    const r = el.getBoundingClientRect();
    const d = Math.hypot(r.left - rect.left, r.top - rect.top);
    if (d < bestDistance) [best, bestDistance] = [el, d];
  }
  return best;
}

// ── Following page changes ───────────────────────────────────────────────────

/** Keeps something sensible selected; runs after the page has changed. */
function refresh() {
  if (playerOpen() || Date.now() < pausedUntil) return;
  const now = findScope();
  if (now !== scope) {
    if (scope === document) beforeDialog = current;
    scope = now;
    cache = null;
    if (scope !== document) {
      current?.removeAttribute(FOCUS);
      current = null;
      const el = startItem();
      // A list may open below the edge of the screen
      if (scope.matches(POPUPS)) scope.scrollIntoView({ block: "nearest" });
      select(el, { behavior: "auto" });
      // Opening search is always followed by typing
      if (el?.matches(".search-input")) window.electron?.tvPlayer?.showKeyboard();
      return;
    }
    if (!auto && beforeDialog?.isConnected) {
      select(beforeDialog, { behavior: "auto" });
      return;
    }
  }

  if (auto && Date.now() > auto.until) auto = null;
  if (auto && scope === document) {
    if (auto.restore) {
      const el = findRemembered(auto.restore, Date.now() < auto.exactUntil);
      if (!el) {
        // Rows far down are only filled once they come near
        const page = main();
        if (page) page.scrollTop = auto.restore.scroll || 0;
        return;
      }
      auto.restore = null;
      auto.placed = el;
      select(el, { behavior: "auto" });
      return;
    }
    if (auto.placed?.isConnected) {
      scrollTo(auto.placed, "auto"); // rows above it may have loaded since
      return;
    }
    const el = startItem();
    if (el && el !== current) select(el, { behavior: "auto" });
    return;
  }
  if (current?.isConnected) return;
  // The selected item is gone: some settings are rebuilt when they are changed,
  // so look for its replacement first. Otherwise it was removed from a list.
  const twin = [...getItems().keys()][currentIndex];
  const el =
    (current && twin?.tagName === current.tagName &&
      twin.className === current.className &&
      Math.abs(twin.getBoundingClientRect().left - currentRect.left) < 4 &&
      twin) ||
    (currentRect && closestTo(currentRect)) ||
    startItem();
  current = null;
  select(el, { behavior: "auto" });
}

/** Call when the page changes. `level` is the length of the back history. */
export function pageChanged(level) {
  const back = level < depth;
  depth = level;
  remembered.length = back ? level + 1 : level;
  current?.removeAttribute(FOCUS);
  current = lastContent = currentRect = beforeDialog = null;
  cache = null;
  const page = main();
  if (page) page.scrollTop = 0;
  const now = Date.now();
  auto = {
    until: now + 4000,
    exactUntil: now + 600,
    restore: back ? remembered[level] : null,
  };
  const opened = auto;
  refresh();
  // What was selected before does not exist any more: start at the top instead
  if (auto?.restore) {
    setTimeout(() => auto === opened && refresh(), 620);
    setTimeout(() => {
      if (auto !== opened || !auto.restore) return;
      auto.restore = null;
      refresh();
    }, 2000);
  }
}

export function startTvNav() {
  let timer = null;
  const observer = new MutationObserver((records) => {
    cache = null;
    if (records.some((r) => r.attributeName === "data-tv-fullscreen")) {
      if (playerOpen()) return;
      // Back from the player: continue from the episode that was playing
      const playing = document.querySelector(".episode-card.playing");
      if (playing) select(playing, { behavior: "auto" });
      else if (current?.isConnected) select(current, { behavior: "auto" });
    }
    if (timer || playerOpen()) return;
    timer = setTimeout(() => {
      timer = null;
      refresh();
    }, 80);
  });
  observer.observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributeFilter: ["class", "disabled", "data-tv-fullscreen"],
  });
  auto ??= { until: Date.now() + 8000, restore: null }; // the app is starting
  refresh();
  return () => {
    observer.disconnect();
    clearTimeout(timer);
    current?.removeAttribute(FOCUS);
    current = null;
  };
}

// ── Moving ───────────────────────────────────────────────────────────────────

/** Covered by an open drop-down list? */
function isCovered(el) {
  if (el.matches("[data-tv-player]")) return false;
  const r = el.getBoundingClientRect();
  let top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  if (!top || el.contains(top)) return false;
  for (; top && !top.contains(el); top = top.parentElement)
    if (getComputedStyle(top).position === "absolute") return true;
  return false;
}

function inRow(from, sign) {
  const f = from.getBoundingClientRect();
  let options = [];
  for (const el of topLevel(false)) {
    if (el === from) continue;
    const r = el.getBoundingClientRect();
    const gap = sign > 0 ? r.left - f.right : f.left - r.right;
    const overlap = Math.min(f.bottom, r.bottom) - Math.max(f.top, r.top);
    if (gap < -8 || overlap < 0.3 * Math.min(f.height, r.height)) continue;
    const drift = Math.abs(r.top + r.height / 2 - f.top - f.height / 2);
    options.push({ el, score: Math.max(gap, 0) + drift / 2 });
  }
  options.sort((a, b) => a.score - b.score);
  return options.find((o) => !isCovered(o.el))?.el;
}

function nextRow(from, sign) {
  // Mirrored when going up, so that "near" is always the edge facing `from`
  const edges = (r) => (sign > 0 ? [r.top, r.bottom] : [-r.bottom, -r.top]);
  const [, end] = edges(from.getBoundingClientRect());
  let options = [];
  for (const el of topLevel(false)) {
    if (el === from) continue;
    const r = el.getBoundingClientRect();
    if (r.right <= 0 || r.left >= innerWidth) continue; // scrolled out of its row
    const [near, far] = edges(r);
    if (near >= end - 8) options.push({ el, r, near, far });
  }
  let sticky = null;
  while (options.length) {
    const first = options.reduce((a, b) => (b.near < a.near ? b : a));
    const distance = ({ r }) =>
      Math.max(r.left - columnX, columnX - r.right, 0) * 1000 +
      Math.abs(r.left + r.width / 2 - columnX);
    const best = options
      .filter((o) => o.near <= (first.near + first.far) / 2)
      .reduce((a, b) => (distance(b) < distance(a) ? b : a));
    if (scope === document && isSticky(best.el)) {
      // A bar pinned to the screen is only next once the page has ended
      sticky ??= best.el;
    } else if (!isCovered(best.el)) {
      // Coming back to a row: the poster selected there before, if in view
      const last = lastInRow.get(best.el.closest(ROW));
      const r = last?.isConnected && last.getBoundingClientRect();
      return r && r.left >= 0 && r.right <= innerWidth ? last : best.el;
    }
    options = options.filter((o) => o !== best);
  }
  return sticky;
}

function scrollPage(sign) {
  let box = current;
  while (box && !(box.scrollHeight > box.clientHeight + 4 &&
    /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
  box?.scrollBy({ top: sign * 300, behavior: "smooth" });
}

export function moveTvFocus(direction) {
  auto = null;
  if (findScope() !== scope) refresh();
  if (!current?.isConnected || !getItems().has(current)) {
    select(startItem() || [...getItems().keys()][0]);
    return;
  }
  const sign = direction === "down" || direction === "right" ? 1 : -1;
  const vertical = direction === "up" || direction === "down";
  // While a direction is held, animated scrolling would lag behind
  const behavior = Date.now() - lastMove < 250 ? "auto" : "smooth";
  lastMove = Date.now();

  if (scope === document && inSidebar(current)) {
    if (vertical) {
      const list = topLevel(true).sort(
        (a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top,
      );
      select(list[list.indexOf(current) + sign], { behavior });
    } else if (sign > 0) {
      select(lastContent?.isConnected ? lastContent : startItem(), { behavior });
    }
    return;
  }

  const outer = currentParent || current;
  const inner = [...getItems()]
    .filter(([, parent]) => parent === outer)
    .map(([el]) => el);

  if (vertical) {
    const next = nextRow(outer, sign);
    const r = next?.getBoundingClientRect();
    // A long text in between: scroll through it first
    if (!r || r.top > innerHeight * 1.5 || r.bottom < -innerHeight * 0.5)
      scrollPage(sign);
    else select(next, { behavior, keepColumn: true });
    return;
  }

  if (currentParent) {
    const next = inner[inner.indexOf(current) + sign] || (sign < 0 && outer);
    if (next) select(next, { behavior });
    return;
  }
  const next = inRow(current, sign);
  if (next) select(next, { behavior });
  else if (sign > 0) select(inner[0], { behavior }); // e.g. remove from history
  else if (scope === document)
    select(
      topLevel(true).find((el) => el.matches(".active")) || topLevel(true)[0],
      { behavior },
    );
}

// ── Activating ───────────────────────────────────────────────────────────────

export function activateTvFocus() {
  auto = null;
  if (findScope() !== scope) refresh();
  if (!current?.isConnected) return select(startItem());
  if (remembered[depth] && main()) remembered[depth].scroll = main().scrollTop;
  if (isTextField(current)) {
    current.focus();
    window.electron.tvPlayer.showKeyboard();
  } else if (current.matches("select")) {
    // A native list cannot be opened by script: go to the next option instead
    current.selectedIndex = (current.selectedIndex + 1) % current.options.length;
    current.dispatchEvent(new Event("change", { bubbles: true }));
  } else {
    if (scope !== document && scope.dataset.tvPopup === "jump") {
      // Scrolls the page to a section: continue there
      pausedUntil = Date.now() + 700;
      setTimeout(() => {
        scope = document;
        cache = null;
        beforeDialog = null;
        select(closestTo({ left: innerWidth / 4, top: 110 }), { behavior: "auto" });
      }, 720);
    }
    // Some menus act on, or close on, the mouse button going down
    for (const type of ["mousedown", "mouseup"])
      current.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
    if (current?.isConnected) current.click();
  }
}

/** The ☰ button: opens the selected item's own menu. False if it has none. */
export function openTvMenu() {
  if (!current?.isConnected || scope !== document) return false;
  const r = current.getBoundingClientRect();
  return !current.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: Math.min(r.left + r.width / 2, innerWidth - 240),
      clientY: Math.min(r.top + r.height / 2, innerHeight - 140),
    }),
  );
}

/** Back button: true if it closed a menu, or left a button inside an item. */
export function tvBack() {
  if (document.querySelector(POPUPS)) {
    for (const type of ["mousedown", "click"])
      document.body.dispatchEvent(new MouseEvent(type, { bubbles: true }));
    return true;
  }
  if (!currentParent || !current?.isConnected) return false;
  select(currentParent);
  return true;
}
