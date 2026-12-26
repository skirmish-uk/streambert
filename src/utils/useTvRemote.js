import { useEffect } from "react";
import {
  moveGamepadFocus,
  confirmGamepadFocus,
  ensureInitialFocus,
  getGamepadFocus,
} from "./gamepadSpatialNav";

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
 *  Menus:  D-pad moves the focus, OK activates it
 *  Player: OK play/pause, Left/Right seek, Up/Down or Menu shows an on-screen
 *          pointer for the player's own buttons (audio, subtitles, quality)
 */
export function useTvRemote() {
  useEffect(() => {
    const player = window.electron?.tvPlayer;
    if (!player) return;

    const onKey = ({ detail: key }) => {
      if (key === "menu" || (player.isFullscreen() && /^(up|down)$/.test(key))) {
        player.togglePointer();
      } else if (player.isFullscreen() || !/^(up|down|left|right|center)$/.test(key)) {
        if (PLAYER_KEYS[key]) player.command(PLAYER_KEYS[key]);
      } else if (key === "center") {
        ensureInitialFocus();
        const el = getGamepadFocus();
        if (el?.matches("input:not([type=checkbox]):not([type=file]), textarea")) {
          el.focus();
          player.showKeyboard();
        } else confirmGamepadFocus();
      } else {
        const before = getGamepadFocus();
        moveGamepadFocus(key);
        // Nothing further in view: scroll so the next items become reachable
        if (before && getGamepadFocus() === before && /up|down/.test(key))
          document
            .querySelector(".main")
            ?.scrollBy({ top: key === "up" ? -300 : 300, behavior: "smooth" });
      }
    };
    window.addEventListener("streambert:remote", onKey);
    return () => window.removeEventListener("streambert:remote", onKey);
  }, []);
}
