// Injected at document start into every frame (see MainActivity.java).
// Answers progress/eval requests from the app; see src/android/bridge.js.
(() => {
  if (window === window.top) return;
  const APP = "https://localhost";
  const TV = false; // set by MainActivity.java
  const reply = (id, data) =>
    window.top.postMessage({ __sb: "reply", id, ...data }, APP);

  // Popup ads get an inert window object: nothing opens, and players that
  // refuse to start when window.open() returns null keep working.
  window.open = () => {
    const w = {
      closed: false,
      opener: window,
      location: { href: "about:blank", assign() {}, replace() {} },
      document: { write() {}, open() {}, close() {} },
      focus() {},
      blur() {},
      postMessage() {},
      addEventListener() {},
      removeEventListener() {},
      close() {
        w.closed = true;
      },
    };
    return w;
  };

  // The Fire TV WebView shows video on a hardware layer behind the page. It
  // cannot clip or fade that layer: with a rounded or translucent parent the
  // picture disappears (white or black, sound still playing).
  const FLAT = "data-sb-flat";
  let styled = false;
  function flatten(el) {
    if (!styled) {
      styled = true;
      const sheet = new CSSStyleSheet(); // not subject to the page's CSP
      sheet.replaceSync(
        `[${FLAT}]{border-radius:0!important;clip-path:none!important;opacity:1!important;` +
          "filter:none!important;mix-blend-mode:normal!important;-webkit-mask:none!important}",
      );
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    }
    for (; el; el = el.parentElement) el.setAttribute(FLAT, "");
    if (window.parent !== window.top) window.parent.postMessage({ __sb: "flat" }, "*");
  }
  if (TV)
    for (const type of ["loadeddata", "playing"])
      document.addEventListener(
        type,
        (e) => e.target instanceof HTMLVideoElement && flatten(e.target),
        true,
      );

  function progress() {
    const p = window.meinecloudPlayer;
    if (p && typeof p.getCurrentTime === "function") {
      try {
        const currentTime = p.getCurrentTime();
        const duration = p.getDuration();
        const paused = p.getPaused();
        if (typeof currentTime === "number" && typeof duration === "number" && typeof paused === "boolean")
          return duration > 0 && isFinite(duration) && !paused
            ? { currentTime, duration, recentUserSeek: false, lastUserSeekTo: null }
            : null;
      } catch {}
    }
    const v = document.querySelector("video");
    if (!v || !v.duration || !isFinite(v.duration) || v.paused) return null;
    if (!v._seekTracked) {
      v._seekTracked = true;
      v.addEventListener("seeked", () => {
        v._lastUserSeek = Date.now();
        v._lastUserSeekTo = v.currentTime;
      });
    }
    return {
      currentTime: v.currentTime,
      duration: v.duration,
      recentUserSeek: v._lastUserSeek ? Date.now() - v._lastUserSeek < 6000 : false,
      lastUserSeekTo: v._lastUserSeekTo ?? null,
    };
  }

  window.addEventListener("message", async (e) => {
    const m = e.data;
    if (!m || typeof m !== "object" || !m.__sb) return;
    if (m.__sb === "progress" && (e.source === window.top || e.source === window.parent)) {
      const value = progress();
      if (value) reply(m.id, { value });
      for (let i = 0; i < window.frames.length; i++)
        window.frames[i].postMessage(m, "*");
    } else if (m.__sb === "remote" && (e.source === window.top || e.source === window.parent)) {
      const v = document.querySelector("video");
      if (v && v.readyState > 0) {
        if (m.cmd === "toggle") v.paused ? v.play().catch(() => {}) : v.pause();
        else v.currentTime = Math.max(0, Math.min(v.duration || 1e9, v.currentTime + (m.cmd === "back" ? -10 : 10)));
        reply(m.id, { value: true });
      }
      for (let i = 0; i < window.frames.length; i++)
        window.frames[i].postMessage(m, "*");
    } else if (m.__sb === "flat" && TV) {
      const frame = [...document.querySelectorAll("iframe")].find((f) => f.contentWindow === e.source);
      if (frame) flatten(frame);
    } else if (m.__sb === "eval" && e.source === window.top && e.origin === APP) {
      try {
        const value = await (0, eval)(m.code);
        reply(m.id, { value: value === undefined ? null : JSON.parse(JSON.stringify(value)) });
      } catch (err) {
        if (err instanceof EvalError) reply(m.id, { blocked: true });
        else reply(m.id, { error: String(err?.message || err) });
      }
    }
  });

  const ready = () => {
    if (window.parent === window.top) window.top.postMessage({ __sb: "ready" }, APP);
  };
  if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", ready);
  else ready();
})();
