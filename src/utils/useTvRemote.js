import { useEffect } from "react";
import {
  activateTvFocus,
  moveTvFocus,
  openTvMenu,
  pageChanged,
  startTvNav,
} from "./tvNav";
import { isTv } from "./storage";

const PLAYER_KEYS = {
  center: "toggle",
  playpause: "toggle",
  left: "back",
  rewind: "back",
  right: "forward",
  forward: "forward",
};

/**
 * TV remote → UI navigation (Android TV / Fire TV). Keys arrive from
 * RemoteControl.java through src/android/bridge.js.
 *
 *  Menus:  D-pad moves the focus, OK activates it, Menu opens an item's options
 *  Player: OK play/pause, Left/Right seek, Up/Down or Menu shows an on-screen
 *          pointer for the player's own buttons (audio, subtitles, quality)
 *
 * `historyDepth` tells a newly opened page from going back to an earlier one.
 */
export function useTvRemote(historyDepth) {
  useEffect(() => {
    const player = window.electron?.tvPlayer;
    if (!player) return;

    const onKey = ({ detail: key }) => {
      const arrow = /^(up|down|left|right)$/.test(key);
      if (player.isFullscreen()) {
        if (/^(up|down|menu)$/.test(key)) player.togglePointer();
        else if (PLAYER_KEYS[key]) player.command(PLAYER_KEYS[key]);
      } else if (arrow) moveTvFocus(key);
      else if (key === "center") activateTvFocus();
      else if (key === "menu") openTvMenu() || player.togglePointer();
      else if (PLAYER_KEYS[key]) player.command(PLAYER_KEYS[key]);
    };
    window.addEventListener("streambert:remote", onKey);
    let stop = null;
    let unmounted = false;
    // By then it is known whether this is a TV
    window.electron.getAppVersion().then(() => {
      if (isTv() && !unmounted) stop = startTvNav();
    });
    return () => {
      unmounted = true;
      window.removeEventListener("streambert:remote", onKey);
      stop?.();
    };
  }, []);

  useEffect(() => {
    if (isTv()) pageChanged(historyDepth);
  }, [historyDepth]);
}
