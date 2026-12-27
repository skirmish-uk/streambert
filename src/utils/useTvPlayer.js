import { useEffect, useRef } from "react";
import { isTv } from "./storage";

/**
 * On a TV the player always fills the screen: it opens that way, and Back ends
 * playback instead of leaving a small player running on the page.
 */
export function useTvPlayer(playing, onStop) {
  const stop = useRef(onStop);
  stop.current = onStop;

  useEffect(() => {
    if (!playing || !isTv()) return;
    const root = document.documentElement;
    const onExit = () => stop.current();
    root.setAttribute("data-tv-fullscreen", "1");
    window.addEventListener("streambert:tv-player-exit", onExit);
    return () => {
      window.removeEventListener("streambert:tv-player-exit", onExit);
      root.removeAttribute("data-tv-fullscreen");
    };
  }, [playing]);
}
