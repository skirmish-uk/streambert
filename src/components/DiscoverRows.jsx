import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import MediaCard from "./MediaCard";
import { getDiscoverFeed, loadMore } from "../utils/discoverFeed";
import { isRestricted } from "../utils/ageRating";
import { getRatingForItem, useRatings } from "../utils/useRatings";

const NONE = [];

/** Calls back when the element comes near the visible part of the page, or leaves. */
function useNear(ref, margin, onChange) {
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => onChange(entries.at(-1).isIntersecting),
      { root: document.querySelector(".main"), rootMargin: `${margin}px 0px` },
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [ref, margin, onChange]);
}

/** Only holds its posters while near the screen, to keep memory use flat. */
function DiscoverRow({ row, gridClass, onSelect, ...cardProps }) {
  const { t } = useTranslation();
  const ref = useRef(null);
  const grid = useRef(null);
  const [near, setNear] = useState(false);
  const [height, setHeight] = useState(290);
  const onNear = useCallback((value) => {
    if (!value && grid.current?.childElementCount)
      setHeight(grid.current.offsetHeight);
    setNear(value);
  }, []);
  useNear(ref, 900, onNear);

  const { ratingsMap, ageLimitSetting } = useRatings(near ? row.items : NONE);
  const title = t(row.type === "tv" ? "home.rows.genreTV" : "home.rows.genreMovies", {
    genre: row.genre,
  });

  return (
    <div className="section" ref={ref}>
      <div className="section-title">
        {row.more ? t("home.rows.more", { title }) : title}
      </div>
      <div
        className={gridClass}
        ref={grid}
        style={near ? undefined : { height, boxSizing: "border-box" }}
      >
        {near &&
          row.items.map((item) => {
            const rating = getRatingForItem(item, ratingsMap);
            return (
              <MediaCard
                key={item.id}
                item={item}
                onClick={() => onSelect(item)}
                progress={0}
                ageRating={rating.cert}
                restricted={isRestricted(rating.minAge, ageLimitSetting)}
                {...cardProps}
              />
            );
          })}
      </div>
    </div>
  );
}

/** Rows that keep coming while scrolling down (see utils/discoverFeed.js). */
export default function DiscoverRows({ apiKey, ...rowProps }) {
  const [feed] = useState(() => getDiscoverFeed(apiKey));
  const [rows, setRows] = useState(feed.rows);
  const [failed, setFailed] = useState(0);
  const [atEnd, setAtEnd] = useState(false);
  const end = useRef(null);
  useNear(end, 1500, setAtEnd);

  useEffect(() => {
    if (!atEnd || feed.done) return;
    let active = true;
    const timer = setTimeout(
      () =>
        loadMore(feed).then(
          () => active && setRows(feed.rows),
          () => active && setFailed((n) => n + 1), // tries again, less and less often
        ),
      Math.min(failed * 3000, 30000),
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [atEnd, rows, failed, feed]);

  return (
    <>
      {rows.map((row) => (
        <DiscoverRow key={row.id} row={row} {...rowProps} />
      ))}
      <div ref={end} style={{ height: 40 }} />
    </>
  );
}
