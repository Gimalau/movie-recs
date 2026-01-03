const TMDB_BASE = "https://api.themoviedb.org/3";

function requireKey() {
  const key = process.env.TMDB_API_KEY;
  if (!key) throw new Error("Missing TMDB_API_KEY in .env.local");
  return key;
}

async function tmdbFetch<T>(path: string): Promise<T> {
  const key = requireKey();
  const url =
    TMDB_BASE +
    path +
    (path.includes("?") ? "&" : "?") +
    `api_key=${encodeURIComponent(key)}&language=en-US`;

  const res = await fetch(url);

  if (!res.ok) {
    let details: any = null;
    try {
      details = await res.json();
    } catch {}
    const msg =
      details?.status_message ||
      `TMDB request failed (${res.status} ${res.statusText})`;
    const err = new Error(msg);
    (err as any).status = res.status;
    throw err;
  }

  return res.json();
}

export async function getGenres() {
  return tmdbFetch<{ genres: Array<{ id: number; name: string }> }>(`/genre/movie/list`);
}

export async function searchMovies(query: string) {
  return tmdbFetch<{
    results: Array<{
      id: number;
      title: string;
      release_date?: string;
      vote_average?: number;
      poster_path?: string | null;
      genre_ids?: number[];
      overview?: string;
    }>;
  }>(`/search/movie?query=${encodeURIComponent(query)}&include_adult=false&page=1`);
}


// folosim append_to_response ca să luăm certificarea (rating) din release_dates :contentReference[oaicite:1]{index=1}
export async function getMovieDetails(movieId: number) {
  return tmdbFetch<any>(`/movie/${movieId}?append_to_response=release_dates`);
}

export async function getSimilarMovies(movieId: number) {
  return tmdbFetch<{ results: any[] }>(`/movie/${movieId}/similar?page=1`);
}