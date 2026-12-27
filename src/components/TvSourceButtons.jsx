import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { SourceIcon } from "./Icons";

/**
 * Source and Sub/Dub choice next to the page's other buttons. On a TV the
 * player's own row of buttons is never visible (see utils/useTvPlayer.js).
 */
export default function TvSourceButtons({
  sources,
  source,
  onSource,
  dubMode, // null: the source has no such choice
  onDubMode,
}) {
  const { t } = useTranslation();
  const button = useRef(null);
  const menu = useRef(null);
  const [place, setPlace] = useState(null);

  useEffect(() => {
    if (!place) return;
    const close = (e) => {
      if (!button.current?.contains(e.target) && !menu.current?.contains(e.target))
        setPlace(null);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [place]);

  const toggle = () => {
    if (place) return setPlace(null);
    const r = button.current.getBoundingClientRect();
    const below = window.innerHeight - r.bottom;
    setPlace({
      left: r.left,
      overflowY: "auto",
      maxHeight: Math.max(below, r.top) - 24,
      ...(below >= r.top
        ? { top: r.bottom + 8 }
        : { top: "auto", bottom: window.innerHeight - r.top + 8 }),
    });
  };

  return (
    <>
      <button className="btn btn-secondary" ref={button} onClick={toggle}>
        <SourceIcon />
        {t("movie.source")}: {sources.find((s) => s.id === source)?.label}
      </button>
      {dubMode && (
        <button
          className="btn btn-secondary"
          onClick={() => onDubMode(dubMode === "sub" ? "dub" : "sub")}
        >
          {dubMode === "sub" ? t("movie.sub") : t("movie.dub")}
        </button>
      )}
      {place &&
        createPortal(
          <div
            ref={menu}
            className="source-dropdown source-dropdown--fixed"
            style={place}
          >
            {sources.map((s) => (
              <button
                key={s.id}
                className={`source-dropdown__item${s.id === source ? " source-dropdown__item--active" : ""}`}
                data-tv-start={s.id === source ? "" : undefined}
                onClick={() => {
                  setPlace(null);
                  if (s.id !== source) onSource(s.id);
                }}
              >
                <span>{s.label}</span>
                {s.tag && <span className="source-dropdown__tag">{s.tag}</span>}
                {s.note && (
                  <span className="source-dropdown__note">{s.note}</span>
                )}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
