// Android runtime adapter (only bundled by `vite build --mode android`).
// Runs as a classic script before the app and stands in for Electron:
//  - window.electron: the subset of the preload API that makes sense on Android
//  - <webview>: created as an <iframe> with the Electron methods the pages use
//    (the other half is player-agent.js, injected natively into player frames)
(() => {
  const cap = window.Capacitor;
  if (!cap?.isNativePlatform?.()) return;

  const native = (method, args = {}) =>
    cap.nativePromise("Streambert", method, args);

  document.documentElement.setAttribute("data-android", "1");
  if (localStorage.getItem("streambert_autoCheckUpdates") === null)
    localStorage.setItem("streambert_autoCheckUpdates", "1");

  // On a TV: 1280px wide layout and remote control (src/utils/useTvRemote.js)
  let tv = false;
  const info = native("getVersion");
  info.then((r) => {
    if (!r.tv) return;
    tv = true;
    const setup = () => {
      document.documentElement.setAttribute("data-tv", "1");
      document.querySelector("meta[name=viewport]").content = "width=1280";
    };
    if (document.querySelector("meta[name=viewport]")) setup();
    else document.addEventListener("DOMContentLoaded", setup);
  });

  // -- Messages to and from player frames -------------------------------------
  const pending = new Map();
  let nextId = 1;
  const players = new Set();

  window.addEventListener("message", (e) => {
    const m = e.data;
    if (!m || typeof m !== "object" || !m.__sb) return;
    if (m.__sb === "ready") {
      for (const f of players)
        if (f.contentWindow === e.source) f.dispatchEvent(new Event("dom-ready"));
      return;
    }
    const p = m.__sb === "reply" && pending.get(m.id);
    if (p && p.accepts(e.source, m)) {
      pending.delete(m.id);
      clearTimeout(p.timer);
      p.resolve(m);
    }
  });

  function ask(frame, msg, accepts, timeout) {
    return new Promise((resolve, reject) => {
      if (!frame.contentWindow) return reject(new Error("no frame"));
      const id = `${nextId++}-${Math.random().toString(36).slice(2)}`;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error("player did not answer"));
      }, timeout);
      pending.set(id, { resolve, timer, accepts });
      frame.contentWindow.postMessage({ ...msg, id }, "*");
    });
  }

  // Asks every nested frame; the first one with a playing video wins.
  const queryProgress = (frame) =>
    ask(frame, { __sb: "progress" }, (_, m) => m.value?.duration > 0, 1500)
      .then((m) => m.value)
      .catch(() => null);

  async function executeJavaScript(frame, code) {
    if (!frame.contentWindow) return null; // already removed from the page
    const m = await ask(
      frame,
      { __sb: "eval", code },
      (src) => src === frame.contentWindow,
      4000,
    );
    if (!m.blocked) {
      if (m.error) throw new Error(m.error);
      return m.value;
    }
    // The page's CSP forbids eval. Progress still works without it.
    return code.includes("recentUserSeek") ? queryProgress(frame) : null;
  }

  // -- <webview> → <iframe> ---------------------------------------------------
  const createElement = Document.prototype.createElement;
  Document.prototype.createElement = function (name, ...rest) {
    if (String(name).toLowerCase() !== "webview")
      return createElement.call(this, name, ...rest);

    const f = createElement.call(this, "iframe");
    f.allow = "autoplay; fullscreen; encrypted-media; picture-in-picture";
    f.allowFullscreen = true;
    f.referrerPolicy = "no-referrer"; // same as a top-level Electron webview
    const setAttribute = f.setAttribute;
    f.setAttribute = function (key, value) {
      // Electron ignores `sandbox` on <webview>; on an iframe players refuse it.
      if (key !== "sandbox") setAttribute.call(this, key, value);
      if (tv && key === "partition" && value === "persist:player") {
        setAttribute.call(this, "data-tv-player", "1");
        // Already fills the screen; the players' own fullscreen misplaces the video
        this.allow = "autoplay; encrypted-media";
        this.allowFullscreen = false;
        setTimeout(tvPlayer.enter); // once React has inserted it
      }
    };
    f.addEventListener("load", () =>
      f.dispatchEvent(new Event("did-finish-load")),
    );
    f.executeJavaScript = (code) => executeJavaScript(f, code);
    f.getWebContentsId = () => 1;
    // Selecting the player with the remote makes it fill the screen
    f.addEventListener("click", () => tv && tvPlayer.enter());
    players.add(f);
    return f;
  };

  const livePlayer = () => {
    let live = null;
    for (const f of players) {
      if (f.isConnected) live = f;
      else players.delete(f);
    }
    return live;
  };

  const root = document.documentElement;
  const tvPlayer = {
    isFullscreen: () => root.hasAttribute("data-tv-fullscreen") && !!livePlayer(),
    enter: () => {
      if (!livePlayer()) return;
      root.setAttribute("data-tv-fullscreen", "1");
      native("remote", { action: "hint" });
    },
    // The page that opened the player closes it (src/utils/useTvPlayer.js)
    exit: () => {
      window.dispatchEvent(new Event("streambert:tv-player-exit"));
      root.removeAttribute("data-tv-fullscreen");
    },
    togglePointer: () => native("remote", { action: "pointer" }),
    // A tap on the field: only then does the browser connect the keyboard to it
    showKeyboard: () => {
      const r = document.activeElement.getBoundingClientRect();
      native("remote", {
        action: "keyboard",
        x: (r.left + r.width / 2) / innerWidth,
        y: (r.top + r.height / 2) / innerHeight,
      });
    },
    // No video yet: the page is probably waiting for a click on its play button
    command: (cmd) => {
      const f = livePlayer();
      if (!f) return;
      ask(f, { __sb: "remote", cmd }, (_, m) => m.value === true, 500).catch(
        () => cmd === "toggle" && native("remote", { action: "tap" }),
      );
    },
  };
  window.__streambertRemote = (key) =>
    window.dispatchEvent(new CustomEvent("streambert:remote", { detail: key }));

  // -- Event helpers ----------------------------------------------------------
  const emitter = () => {
    const set = new Set();
    return {
      on: (cb) => (set.add(cb), cb),
      off: (cb) => set.delete(cb),
      emit: (v) => set.forEach((cb) => cb(v)),
    };
  };
  const blocked = emitter();
  const update = emitter();

  // -- Blocked request stats --------------------------------------------------
  const STATS_KEY = "streambert_blockStats";
  const stats = (() => {
    try {
      return JSON.parse(localStorage.getItem(STATS_KEY)) || { total: 0, domains: {} };
    } catch {
      return { total: 0, domains: {} };
    }
  })();
  cap.addListener("Streambert", "blocked", (batch) => {
    stats.total += batch.total;
    for (const [d, n] of Object.entries(batch.domains))
      stats.domains[d] = (stats.domains[d] || 0) + n;
    localStorage.setItem(STATS_KEY, JSON.stringify(stats));
    blocked.emit(batch);
  });
  cap.addListener("Streambert", "updateProgress", (d) => update.emit(d));

  const openExternal = (url) =>
    /^https?:\/\//i.test(url)
      ? cap.nativePromise("Browser", "open", { url })
      : Promise.resolve();

  const none = () => {};
  const noEvent = () => none;

  window.electron = {
    isAndroid: true,
    tvPlayer,
    cleanUserAgent: navigator.userAgent,
    getAppVersion: () => info.then((r) => r.version),
    getPlatform: async () => "android",
    openExternal,
    setZoomFactor: (factor) => native("setTextZoom", { factor }),
    saveTextFile: (name, text) => native("saveTextFile", { name, text }),

    secureGet: (key) => native("secureGet", { key }).then((r) => r.value ?? null),
    secureSet: (key, value) => native("secureSet", { key, value }),
    resetApp: () => native("secureClear"),

    queryVideoProgress: async () => {
      const f = livePlayer();
      return f ? queryProgress(f) : null;
    },
    // HiAnime needs a local proxy server; report "not found" so the pages
    // switch to the next source on their own.
    resolveHiAnime: async () => ({ ok: false, error: "Not available on Android" }),

    getBlockStats: async () => stats,
    onBlockedUpdate: blocked.on,
    offBlockedUpdate: blocked.off,

    detectUpdateFormat: async () => "apk",
    downloadAndInstallUpdate: ({ url }) =>
      native("installUpdate", { url }).then(
        () => ({ ok: true }),
        (e) => ({ ok: false, error: e.message }),
      ),
    cancelUpdate: () => native("cancelUpdate"),
    onUpdateProgress: update.on,
    offUpdateProgress: update.off,

    wyzieValidateKey: async () => ({ ok: true }),
    wyzieOpenRedeem: async () => ({ cancelled: true }),

    // Desktop-only features the pages call without checking first
    getDownloads: async () => [],
    onDownloadProgress: noEvent,
    offDownloadProgress: none,
    onConfirmClose: noEvent,
    offConfirmClose: none,
    onM3u8Found: noEvent,
    offM3u8Found: none,
    onSubtitleFound: noEvent,
    offSubtitleFound: none,
  };

  // Called by MainActivity on the back button; true = handled in the app.
  window.__streambertBack = () =>
    !window.dispatchEvent(
      new CustomEvent("streambert:android-back", { cancelable: true }),
    );
})();
