// Endless rows for the home page: one per genre, movies and series in turn,
// then the next titles of every genre, until TMDB has no more. A title is only
// shown once. Kept outside React so that coming back to the home page shows the
// same rows again.
import { tmdbFetch } from "./api";

const ROW_SIZE = 20;
const MIN_ROW_SIZE = 10;
const MAX_PAGE = 500; // TMDB's limit
const MAX_AGE = 1000 * 60 * 60 * 3;

let feed = null;

const slim = (item, type) => ({
  id: item.id,
  media_type: type,
  title: item.title,
  name: item.name,
  poster_path: item.poster_path,
  backdrop_path: item.backdrop_path,
  overview: item.overview,
  vote_average: item.vote_average,
  release_date: item.release_date,
  first_air_date: item.first_air_date,
  genre_ids: item.genre_ids,
  original_language: item.original_language,
  origin_country: item.origin_country,
});

export function getDiscoverFeed(apiKey) {
  if (feed?.apiKey !== apiKey || Date.now() - feed.created > MAX_AGE)
    feed = {
      apiKey,
      created: Date.now(),
      rows: [],
      genres: null,
      next: 0,
      seen: new Set(),
      loading: null,
      done: false,
    };
  return feed;
}

async function loadGenres(f) {
  const [movie, tv] = await Promise.all(
    ["movie", "tv"].map((type) => tmdbFetch(`/genre/${type}/list`, f.apiKey)),
  );
  const make = (list, type) =>
    (list.genres || []).map((g) => ({ ...g, type, page: 0, rows: 0, spare: [] }));
  const movies = make(movie, "movie");
  const series = make(tv, "tv");
  const genres = [];
  for (let i = 0; i < Math.max(movies.length, series.length); i++)
    genres.push(...[movies[i], series[i]].filter(Boolean));
  f.genres = genres;
}

async function nextRow(f) {
  if (!f.genres) await loadGenres(f);
  while (f.genres.length) {
    const genre = f.genres[f.next % f.genres.length];
    const today = new Date().toISOString().slice(0, 10);
    const released =
      genre.type === "movie" ? "primary_release_date.lte" : "first_air_date.lte";
    const items = genre.spare;
    while (items.length < MIN_ROW_SIZE && !genre.finished) {
      const data = await tmdbFetch(
        `/discover/${genre.type}?with_genres=${genre.id}&sort_by=popularity.desc` +
          `&${released}=${today}&page=${genre.page + 1}`,
        f.apiKey,
      );
      genre.page++;
      genre.finished = genre.page >= Math.min(data.total_pages || 1, MAX_PAGE);
      for (const item of data.results || []) {
        const key = `${genre.type}_${item.id}`;
        if (f.seen.has(key) || !item.poster_path) continue;
        f.seen.add(key);
        items.push(slim(item, genre.type));
      }
    }
    if (genre.finished && items.length <= ROW_SIZE)
      f.genres = f.genres.filter((g) => g !== genre);
    else f.next++;
    if (!items.length) continue;
    genre.spare = items.slice(ROW_SIZE);
    return {
      id: `${genre.type}_${genre.id}_${genre.rows}`,
      genre: genre.name,
      type: genre.type,
      more: genre.rows++ > 0,
      items: items.slice(0, ROW_SIZE),
    };
  }
  f.done = true;
  return null;
}

/** Adds the next row. Calls made meanwhile share the same request. */
export function loadMore(f) {
  f.loading ??= nextRow(f)
    .then((row) => {
      if (row) f.rows = [...f.rows, row];
    })
    .finally(() => {
      f.loading = null;
    });
  return f.loading;
}
