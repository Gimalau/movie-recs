import type { GetServerSideProps, InferGetServerSidePropsType } from "next";
import Image from "next/image";
import { useEffect, useMemo, useState } from "react";
import { getServerSession } from "next-auth/next";
import { useSession, signIn, signOut } from "next-auth/react";
import { authOptions } from "./api/auth/[...nextauth]";
import { cacheWrap } from "@/lib/cache";
import { getGenres, getMovieDetails, getSimilarMovies, searchMovies } from "@/lib/tmdb";

type Genre = { id: number; name: string };

type ResultCard = {
  id: number;
  title: string;
  year: string;
  posterUrl: string | null;
  audienceScore: number;
  genreIds: number[];
};

type MovieView = {
  id: number;
  title: string;
  year: string;
  rating: string;
  duration: string;
  description: string;
  posterUrl: string | null;
  audienceScore: number;
};

type SimilarView = {
  id: number;
  title: string;
  posterUrl: string | null;
  year: string;
  audienceScore: number;
  genreIds: number[];
};

function toYear(releaseDate?: string) {
  if (!releaseDate) return "N/A";
  return releaseDate.slice(0, 4) || "N/A";
}

function toScore(voteAverage?: number) {
  return Math.round(((voteAverage || 0) as number) * 10);
}

function poster(path: string | null | undefined, size: "w342" | "w500") {
  return path ? `https://image.tmdb.org/t/p/${size}${path}` : null;
}

export const getServerSideProps: GetServerSideProps<{
  q: string;
  genres: Genre[];
  filters: {
    genre: string;
    yearMin: string;
    yearMax: string;
    scoreMin: string;
    scoreMax: string;
    sort: string;
    id: string;
  };
  results: ResultCard[];
  movie: MovieView | null;
  similar: SimilarView[];
  error: string | null;
  sessionUser: { name?: string | null; email?: string | null } | null;
}> = async (ctx) => {
  const q = String(ctx.query.q ?? "").trim();

  const genre = String(ctx.query.genre ?? "all");
  const yearMin = String(ctx.query.yearMin ?? "");
  const yearMax = String(ctx.query.yearMax ?? "");
  const scoreMin = String(ctx.query.scoreMin ?? "");
  const scoreMax = String(ctx.query.scoreMax ?? "");
  const sort = String(ctx.query.sort ?? "relevance");
  const id = String(ctx.query.id ?? "");

  const session = await getServerSession(ctx.req, ctx.res, authOptions);

  const filters = { genre, yearMin, yearMax, scoreMin, scoreMax, sort, id };

  // încărcăm genurile (cached 24h)
  let genres: Genre[] = [];
  try {
    const g = await cacheWrap("tmdb:genres:v1", async () => {
      const res = await getGenres();
      return res.genres ?? [];
    });
    genres = g;
  } catch {
    // dacă pică genres, nu blocăm app-ul
    genres = [];
  }

  if (!q) {
    return {
      props: {
        q: "",
        genres,
        filters,
        results: [],
        movie: null,
        similar: [],
        error: null,
        sessionUser: session?.user ?? null,
      },
    };
  }

  try {
    // search cached 24h per query
    const search = await cacheWrap(`tmdb:search:${q.toLowerCase()}:v1`, async () => {
      return await searchMovies(q);
    });

    const raw = search.results ?? [];
    if (!raw.length) {
      return {
        props: {
          q,
          genres,
          filters,
          results: [],
          movie: null,
          similar: [],
          error: `No results found for "${q}". Try another title.`,
          sessionUser: session?.user ?? null,
        },
      };
    }

    // map results
    let results: ResultCard[] = raw.map((m) => ({
      id: m.id,
      title: m.title,
      year: toYear(m.release_date),
      posterUrl: poster(m.poster_path ?? null, "w342"),
      audienceScore: toScore(m.vote_average),
      genreIds: m.genre_ids ?? [],
    }));

    // FILTERS
    const genreId = genre !== "all" ? Number(genre) : null;
    const yMin = yearMin ? Number(yearMin) : null;
    const yMax = yearMax ? Number(yearMax) : null;
    const sMin = scoreMin ? Number(scoreMin) : null;
    const sMax = scoreMax ? Number(scoreMax) : null;

    results = results.filter((r) => {
      if (genreId && !r.genreIds.includes(genreId)) return false;

      const y = r.year !== "N/A" ? Number(r.year) : null;
      if (yMin && (y === null || y < yMin)) return false;
      if (yMax && (y === null || y > yMax)) return false;

      if (sMin !== null && Number.isFinite(sMin) && r.audienceScore < sMin) return false;
      if (sMax !== null && Number.isFinite(sMax) && r.audienceScore > sMax) return false;

      return true;
    });

    // SORTING
    const byTitle = (a: ResultCard, b: ResultCard) => a.title.localeCompare(b.title);
    const byYear = (a: ResultCard, b: ResultCard) => Number(a.year) - Number(b.year);
    const byScore = (a: ResultCard, b: ResultCard) => a.audienceScore - b.audienceScore;

    if (sort === "rating_desc") results.sort((a, b) => byScore(b, a));
    else if (sort === "rating_asc") results.sort(byScore);
    else if (sort === "year_desc") results.sort((a, b) => byYear(b, a));
    else if (sort === "year_asc") results.sort(byYear);
    else if (sort === "title_asc") results.sort(byTitle);
    else if (sort === "title_desc") results.sort((a, b) => byTitle(b, a));
    // relevance = lăsăm ordinea TMDB

    // select movie
    const selectedId = id && results.some((r) => String(r.id) === id) ? Number(id) : results[0]?.id;

    let movie: MovieView | null = null;
    let similar: SimilarView[] = [];

    if (selectedId) {
      const details = await cacheWrap(`tmdb:details:${selectedId}:v2`, async () => {
        return await getMovieDetails(selectedId);
      });

      const similarRaw = await cacheWrap(`tmdb:similar:${selectedId}:v1`, async () => {
        return await getSimilarMovies(selectedId);
      });

      const us = details?.release_dates?.results?.find((r: any) => r.iso_3166_1 === "US");
      const certification =
        us?.release_dates?.find((x: any) => x.certification)?.certification || "N/A";

      movie = {
        id: details.id,
        title: details.title ?? "N/A",
        year: toYear(details.release_date),
        rating: certification,
        duration: typeof details.runtime === "number" ? `${details.runtime} minutes` : "N/A",
        description: details.overview?.trim() || "No synopsis available.",
        posterUrl: poster(details.poster_path ?? null, "w500"),
        audienceScore: toScore(details.vote_average),
      };

      similar = (similarRaw.results ?? []).slice(0, 16).map((m: any) => ({
        id: m.id,
        title: m.title,
        posterUrl: poster(m.poster_path ?? null, "w342"),
        year: toYear(m.release_date),
        audienceScore: toScore(m.vote_average),
        genreIds: m.genre_ids ?? [],
      }));

      // aplicăm aceleași filtre/sortări și pe “similar” (ca să bifezi clar cerința)
      if (genreId) similar = similar.filter((s) => s.genreIds.includes(genreId));
      if (yMin) similar = similar.filter((s) => s.year !== "N/A" && Number(s.year) >= yMin);
      if (yMax) similar = similar.filter((s) => s.year !== "N/A" && Number(s.year) <= yMax);
      if (sMin !== null && Number.isFinite(sMin)) similar = similar.filter((s) => s.audienceScore >= sMin);
      if (sMax !== null && Number.isFinite(sMax)) similar = similar.filter((s) => s.audienceScore <= sMax);

      if (sort === "rating_desc") similar.sort((a, b) => b.audienceScore - a.audienceScore);
      else if (sort === "year_desc") similar.sort((a, b) => Number(b.year) - Number(a.year));
    }

    return {
      props: {
        q,
        genres,
        filters: { ...filters, id: selectedId ? String(selectedId) : "" },
        results,
        movie,
        similar,
        error: null,
        sessionUser: session?.user ?? null,
      },
    };
  } catch (e: any) {
    const status = e?.status;
    const msg = String(e?.message || "Unknown error");

    let friendly = msg;
    if (status === 401 || msg.toLowerCase().includes("api key")) {
      friendly = "API key issue: check TMDB_API_KEY (and restart dev server).";
    } else if (msg.toLowerCase().includes("fetch") || msg.includes("ENOTFOUND")) {
      friendly = "Network failure: couldn’t reach the movie API. Try again.";
    }

    return {
      props: {
        q,
        genres: [],
        filters,
        results: [],
        movie: null,
        similar: [],
        error: friendly,
        sessionUser: session?.user ?? null,
      },
    };
  }
};

function buildLink(base: Record<string, string>, patch: Record<string, string>) {
  const params = new URLSearchParams({ ...base, ...patch });
  // elimină chei goale
  for (const [k, v] of Array.from(params.entries())) {
    if (v === "" || v === "all") params.delete(k);
  }
  const qs = params.toString();
  return qs ? `/?${qs}` : "/";
}

export default function Home(props: InferGetServerSidePropsType<typeof getServerSideProps>) {
  const { q, genres, filters, results, movie, similar, error } = props;

  const { data: session } = useSession();

  // local watchlist (always)
  const [localIds, setLocalIds] = useState<number[]>([]);
  // remote watchlist (when authed)
  const [remoteIds, setRemoteIds] = useState<number[] | null>(null);

  useEffect(() => {
    try {
      const raw = localStorage.getItem("watchlist_ids");
      setLocalIds(raw ? JSON.parse(raw) : []);
    } catch {
      setLocalIds([]);
    }
  }, []);

  // load remote watchlist if signed in, then merge local->remote once
  useEffect(() => {
    if (!session) {
      setRemoteIds(null);
      return;
    }
    (async () => {
      const res = await fetch("/api/watchlist");
      if (!res.ok) return;
      const data = await res.json();
      if (data?.ok) {
        const server = data.ids as number[];
        const merged = Array.from(new Set([...(server || []), ...(localIds || [])]));
        setRemoteIds(merged);
        // push merge to server
        await fetch("/api/watchlist", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "set", ids: merged }),
        });
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  const activeWatchlist = session ? remoteIds ?? [] : localIds;
  const inWatchlist = movie ? activeWatchlist.includes(movie.id) : false;

  const advice = useMemo(() => {
    if (!movie) return null;
    if (movie.audienceScore >= 80) return { text: "You should watch this movie right now!", tone: "good" };
    if (movie.audienceScore < 50) return { text: "Avoid this movie at all costs.", tone: "bad" };
    return { text: "Looks okay — decide based on your taste.", tone: "mid" };
  }, [movie]);

  async function toggleWatchlist() {
    if (!movie) return;
    const id = movie.id;

    if (!session) {
      const next = inWatchlist ? localIds.filter((x) => x !== id) : Array.from(new Set([...localIds, id]));
      setLocalIds(next);
      localStorage.setItem("watchlist_ids", JSON.stringify(next));
      return;
    }

    // remote
    const next = inWatchlist
      ? (activeWatchlist || []).filter((x) => x !== id)
      : Array.from(new Set([...(activeWatchlist || []), id]));

    setRemoteIds(next);

    await fetch("/api/watchlist", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: inWatchlist ? "remove" : "add", id }),
    });
  }

  function shareUrl() {
    if (typeof window === "undefined") return "";
    return window.location.href;
  }

  const baseParams = {
    q: q || "",
    genre: filters.genre || "all",
    yearMin: filters.yearMin || "",
    yearMax: filters.yearMax || "",
    scoreMin: filters.scoreMin || "",
    scoreMax: filters.scoreMax || "",
    sort: filters.sort || "relevance",
    id: filters.id || "",
  };

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100">
      <div className="mx-auto max-w-6xl px-4 py-10">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">Movie recommendations</h1>
            <p className="mt-2 text-slate-300">
              SSR + caching + filters + sorting + watchlist + auth + share
            </p>
          </div>

          <div className="flex items-center gap-3">
            {!session ? (
              <button
                onClick={() => signIn()}
                className="rounded-xl bg-slate-100 px-4 py-2 font-semibold text-slate-950"
              >
                Sign in
              </button>
            ) : (
              <>
                <span className="text-sm text-slate-300">
                  Signed in as <span className="text-slate-100">{session.user?.email}</span>
                </span>
                <button
                  onClick={() => signOut()}
                  className="rounded-xl bg-slate-900 px-4 py-2 font-semibold ring-1 ring-slate-800"
                >
                  Sign out
                </button>
              </>
            )}
          </div>
        </div>

        {/* Search */}
        <form className="mt-6 flex gap-3" action="/" method="GET">
          <input
            name="q"
            defaultValue={q}
            placeholder="Enter a movie name (e.g., Guardians of the Galaxy)"
            className="w-full rounded-xl bg-slate-900 px-4 py-3 outline-none ring-1 ring-slate-800 focus:ring-2 focus:ring-slate-500"
          />
          <button className="rounded-xl bg-slate-100 px-5 py-3 font-semibold text-slate-950 hover:opacity-90">
            Search
          </button>
        </form>

        {/* Filters + Sorting */}
        <form className="mt-4 rounded-2xl border border-slate-800 bg-slate-900/40 p-4" action="/" method="GET">
          <input type="hidden" name="q" value={q} />
          <div className="grid gap-3 md:grid-cols-6">
            <div className="md:col-span-2">
              <label className="text-xs text-slate-400">Genre</label>
              <select
                name="genre"
                defaultValue={filters.genre || "all"}
                className="mt-1 w-full rounded-xl bg-slate-900 px-3 py-2 ring-1 ring-slate-800"
              >
                <option value="all">All</option>
                {genres.map((g) => (
                  <option key={g.id} value={String(g.id)}>
                    {g.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-xs text-slate-400">Year min</label>
              <input
                name="yearMin"
                defaultValue={filters.yearMin}
                placeholder="e.g. 2000"
                className="mt-1 w-full rounded-xl bg-slate-900 px-3 py-2 ring-1 ring-slate-800"
              />
            </div>
            <div>
              <label className="text-xs text-slate-400">Year max</label>
              <input
                name="yearMax"
                defaultValue={filters.yearMax}
                placeholder="e.g. 2025"
                className="mt-1 w-full rounded-xl bg-slate-900 px-3 py-2 ring-1 ring-slate-800"
              />
            </div>

            <div>
              <label className="text-xs text-slate-400">Score min</label>
              <input
                name="scoreMin"
                defaultValue={filters.scoreMin}
                placeholder="0..100"
                className="mt-1 w-full rounded-xl bg-slate-900 px-3 py-2 ring-1 ring-slate-800"
              />
            </div>
            <div>
              <label className="text-xs text-slate-400">Score max</label>
              <input
                name="scoreMax"
                defaultValue={filters.scoreMax}
                placeholder="0..100"
                className="mt-1 w-full rounded-xl bg-slate-900 px-3 py-2 ring-1 ring-slate-800"
              />
            </div>

            <div className="md:col-span-2">
              <label className="text-xs text-slate-400">Sort</label>
              <select
                name="sort"
                defaultValue={filters.sort || "relevance"}
                className="mt-1 w-full rounded-xl bg-slate-900 px-3 py-2 ring-1 ring-slate-800"
              >
                <option value="relevance">Relevance (TMDB)</option>
                <option value="rating_desc">Highest-rated</option>
                <option value="rating_asc">Lowest-rated</option>
                <option value="year_desc">Newest releases</option>
                <option value="year_asc">Oldest releases</option>
                <option value="title_asc">Title A-Z</option>
                <option value="title_desc">Title Z-A</option>
              </select>
            </div>

            <div className="flex items-end gap-2 md:col-span-4">
              <button className="rounded-xl bg-slate-100 px-4 py-2 font-semibold text-slate-950">
                Apply
              </button>
              <a
                className="rounded-xl bg-slate-900 px-4 py-2 font-semibold ring-1 ring-slate-800"
                href={buildLink({ q }, { genre: "all", yearMin: "", yearMax: "", scoreMin: "", scoreMax: "", sort: "relevance", id: "" })}
              >
                Reset
              </a>
            </div>
          </div>
        </form>

        {error && (
          <div className="mt-6 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-red-200">
            {error}
          </div>
        )}

        {!error && q && results.length === 0 && (
          <div className="mt-6 rounded-xl border border-slate-800 bg-slate-900/40 p-4 text-slate-300">
            No results after filtering. Try relaxing filters.
          </div>
        )}

        {/* Results + Details */}
        <div className="mt-8 grid gap-6 lg:grid-cols-[1fr_420px]">
          <section className="rounded-2xl border border-slate-800 bg-slate-900/40 p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold">Results</h2>
              <p className="text-sm text-slate-400">{results.length} items</p>
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {results.map((r) => {
                const href = buildLink(baseParams, { id: String(r.id) });
                const selected = movie?.id === r.id;

                return (
                  <a
                    key={r.id}
                    href={href}
                    className={[
                      "group rounded-2xl border bg-slate-950/30 p-3 transition",
                      selected ? "border-slate-500" : "border-slate-800 hover:border-slate-600",
                    ].join(" ")}
                  >
                    <div className="flex gap-3">
                      <div className="relative h-[90px] w-[60px] shrink-0 overflow-hidden rounded-lg bg-slate-800">
                        {r.posterUrl ? (
                          <Image src={r.posterUrl} alt={`${r.title} poster`} fill className="object-cover" />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-[10px] text-slate-300">
                            No poster
                          </div>
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="line-clamp-2 font-semibold">{r.title}</p>
                        <p className="mt-1 text-xs text-slate-400">
                          {r.year} • {r.audienceScore}%
                        </p>
                      </div>
                    </div>
                  </a>
                );
              })}
            </div>
          </section>

          <section className="rounded-2xl border border-slate-800 bg-slate-900/40 p-4">
            <h2 className="text-lg font-bold">Movie details</h2>

            {!movie ? (
              <p className="mt-3 text-slate-300">Select a movie from the results.</p>
            ) : (
              <>
                <div className="mt-4 grid gap-4 md:grid-cols-[160px_1fr]">
                  <div className="relative h-[240px] w-[160px] overflow-hidden rounded-xl bg-slate-800">
                    {movie.posterUrl ? (
                      <Image src={movie.posterUrl} alt={`${movie.title} poster`} fill className="object-cover" />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-sm text-slate-300">
                        No poster
                      </div>
                    )}
                  </div>

                  <div>
                    <h3 className="text-xl font-bold">{movie.title}</h3>
                    <p className="mt-1 text-slate-300">
                      Year: <span className="text-slate-100">{movie.year}</span> • Rating:{" "}
                      <span className="text-slate-100">{movie.rating}</span> • Duration:{" "}
                      <span className="text-slate-100">{movie.duration}</span>
                    </p>

                    <div className="mt-3 flex items-center gap-3">
                      <div className="rounded-xl bg-slate-950/60 px-4 py-2 ring-1 ring-slate-800">
                        <p className="text-xs text-slate-300">Audience score</p>
                        <p className="text-xl font-bold">{movie.audienceScore}%</p>
                      </div>

                      <button
                        type="button"
                        onClick={toggleWatchlist}
                        className="rounded-xl bg-slate-100 px-4 py-2 font-semibold text-slate-950 hover:opacity-90"
                      >
                        {inWatchlist ? "Remove" : "Add"} watchlist
                      </button>
                    </div>

                    {advice && (
                      <div
                        className={[
                          "mt-4 rounded-xl border p-3 font-semibold",
                          advice.tone === "good" &&
                            "border-emerald-400/30 bg-emerald-400/10 text-emerald-100",
                          advice.tone === "bad" && "border-red-400/30 bg-red-400/10 text-red-100",
                          advice.tone === "mid" &&
                            "border-amber-300/30 bg-amber-300/10 text-amber-50",
                        ]
                          .filter(Boolean)
                          .join(" ")}
                      >
                        {advice.text}
                      </div>
                    )}
                  </div>
                </div>

                <p className="mt-4 leading-relaxed text-slate-200">{movie.description}</p>

                {/* Social share */}
                <div className="mt-4 flex flex-wrap gap-2">
                  <button
                    onClick={() => {
                      const url = encodeURIComponent(shareUrl());
                      const text = encodeURIComponent(`Movie recommendation: ${movie.title}`);
                      window.open(`https://twitter.com/intent/tweet?text=${text}&url=${url}`, "_blank");
                    }}
                    className="rounded-xl bg-slate-900 px-3 py-2 text-sm font-semibold ring-1 ring-slate-800"
                  >
                    Share on X
                  </button>

                  <button
                    onClick={() => {
                      const url = encodeURIComponent(shareUrl());
                      window.open(`https://www.facebook.com/sharer/sharer.php?u=${url}`, "_blank");
                    }}
                    className="rounded-xl bg-slate-900 px-3 py-2 text-sm font-semibold ring-1 ring-slate-800"
                  >
                    Share on Facebook
                  </button>

                  <button
                    onClick={() => {
                      const url = encodeURIComponent(shareUrl());
                      const text = encodeURIComponent(`Watch this: ${movie.title}`);
                      window.open(`https://wa.me/?text=${text}%20${url}`, "_blank");
                    }}
                    className="rounded-xl bg-slate-900 px-3 py-2 text-sm font-semibold ring-1 ring-slate-800"
                  >
                    Share on WhatsApp
                  </button>
                </div>
              </>
            )}
          </section>
        </div>

        {/* Similar carousel */}
        {movie && similar.length > 0 && (
          <section className="mt-10">
            <div className="flex items-end justify-between">
              <h3 className="text-xl font-bold">Similar movies</h3>
              <p className="text-sm text-slate-400">Scroll horizontally</p>
            </div>

            <div className="mt-4 flex gap-4 overflow-x-auto pb-3">
              {similar.map((m) => {
                const href = buildLink(baseParams, { id: String(m.id) });
                return (
                  <a key={m.id} href={href} className="group w-[140px] shrink-0">
                    <div className="relative h-[210px] w-[140px] overflow-hidden rounded-xl bg-slate-800 ring-1 ring-slate-800 group-hover:ring-slate-600">
                      {m.posterUrl ? (
                        <Image src={m.posterUrl} alt={`${m.title} poster`} fill className="object-cover" />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-xs text-slate-300">
                          No poster
                        </div>
                      )}
                    </div>
                    <p className="mt-2 line-clamp-2 text-sm font-semibold">{m.title}</p>
                    <p className="text-xs text-slate-400">
                      {m.year} • {m.audienceScore}%
                    </p>
                  </a>
                );
              })}
            </div>
          </section>
        )}

        {/* Quick hint for auth demo */}
        <div className="mt-10 rounded-2xl border border-slate-800 bg-slate-900/40 p-4 text-sm text-slate-300">
          <span className="font-semibold text-slate-100">Auth demo:</span> Sign in with{" "}
          <span className="text-slate-100">demo@demo.com</span> /{" "}
          <span className="text-slate-100">demo123</span>. Watchlist syncs across devices via Redis.
        </div>
      </div>
    </main>
  );
}