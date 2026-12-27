import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import MediaCard from "./MediaCard";
import { tmdbFetch } from "../utils/api";
import { isRestricted } from "../utils/ageRating";
import { isTv } from "../utils/storage";
import { getRatingForItem, useRatings } from "../utils/useRatings";

const NONE = [];
const ENOUGH = 10;

async function fetchRelated(id, apiKey) {
  const load = (list) =>
    tmdbFetch(`/movie/${id}/${list}`, apiKey).then(
      (data) => data.results || NONE,
      () => NONE,
    );
  const movies = await load("recommendations");
  // Lesser-known movies have few recommendations: add ones of the same kind
  if (movies.length < ENOUGH) movies.push(...(await load("similar")));
  const seen = new Set([id]);
  return movies
    .filter((m) => m.poster_path && !seen.has(m.id) && seen.add(m.id))
    .slice(0, 20)
    .map((m) => ({ ...m, media_type: "movie" }));
}

/** A row of movies like this one. `exclude`: shown elsewhere on the page. */
export default function RelatedMovies({
  id,
  apiKey,
  exclude = NONE,
  onSelect,
  progress,
  ...cardProps
}) {
  const { t } = useTranslation();
  const [related, setRelated] = useState({ id, movies: NONE });

  useEffect(() => {
    let active = true;
    fetchRelated(id, apiKey).then(
      (movies) => active && setRelated({ id, movies }),
    );
    return () => {
      active = false;
    };
  }, [id, apiKey]);

  const { ratingsMap, ageLimitSetting } = useRatings(related.movies);
  if (related.id !== id) return null;
  const movies = related.movies.filter(
    (m) => !exclude.some((other) => other.id === m.id),
  );
  if (!movies.length) return null;

  return (
    <div className="section">
      <div className="section-title">{t("movie.related")}</div>
      <div className={isTv() ? "cards-grid tv-row" : "cards-grid"}>
        {movies.map((movie) => {
          const rating = getRatingForItem(movie, ratingsMap);
          return (
            <MediaCard
              key={movie.id}
              item={movie}
              onClick={() => onSelect(movie)}
              progress={progress[`movie_${movie.id}`] || 0}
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
