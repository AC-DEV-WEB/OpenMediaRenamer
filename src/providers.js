import fs from 'node:fs/promises';
import { CACHE_PATH, ensureDataDir } from './config.js';

const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
let memoryCache = null;
let saveTimer = null;

async function getCacheStore() {
  if (memoryCache) return memoryCache;
  await ensureDataDir();
  try {
    const raw = await fs.readFile(CACHE_PATH, 'utf8');
    memoryCache = JSON.parse(raw);
  } catch {
    memoryCache = {};
  }
  return memoryCache;
}

function scheduleCacheFlush() {
  if (saveTimer) return;
  saveTimer = setTimeout(async () => {
    saveTimer = null;
    if (!memoryCache) return;
    try {
      await ensureDataDir();
      await fs.writeFile(CACHE_PATH, JSON.stringify(memoryCache, null, 2), 'utf8');
    } catch {
      // Ignore background cache write errors
    }
  }, 500);
  if (typeof saveTimer.unref === 'function') {
    saveTimer.unref();
  }
}

async function cachedFetchJson(cacheKey, url, options = {}) {
  const store = await getCacheStore();
  const hit = store[cacheKey];
  if (hit && Date.now() - hit.ts < CACHE_TTL_MS) {
    return hit.data;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(url, {
      ...options,
      headers: {
        'Accept': 'application/json',
        'User-Agent': 'OpenMediaRenamer/1.0',
        ...(options.headers || {})
      },
      signal: controller.signal
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} on ${url}`);
    }
    const data = await res.json();
    store[cacheKey] = { ts: Date.now(), data };
    scheduleCacheFlush();
    return data;
  } finally {
    clearTimeout(timeout);
  }
}

export function normalizeCompare(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function computeSimilarityScore(queryTitle, queryYear, candidateTitle, candidateYear, altTitle = '') {
  const q = normalizeCompare(queryTitle);
  const c1 = normalizeCompare(candidateTitle);
  const c2 = altTitle ? normalizeCompare(altTitle) : '';

  const bestTitleScore = Math.max(stringDiceScore(q, c1), c2 ? stringDiceScore(q, c2) : 0);
  let score = bestTitleScore;

  if (queryYear && candidateYear) {
    const diff = Math.abs(Number(queryYear) - Number(candidateYear));
    if (diff === 0) score = Math.min(1, score + 0.18);
    else if (diff === 1) score = Math.min(1, score + 0.08);
    else score = Math.max(0, score - 0.15);
  }

  return Number(score.toFixed(3));
}

function stringDiceScore(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 0.95;
  if (a.length < 2 || b.length < 2) return a === b ? 0.9 : 0;

  const bigramsA = new Map();
  for (let i = 0; i < a.length - 1; i++) {
    const bg = a.slice(i, i + 2);
    bigramsA.set(bg, (bigramsA.get(bg) || 0) + 1);
  }

  let intersection = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const bg = b.slice(i, i + 2);
    const count = bigramsA.get(bg) || 0;
    if (count > 0) {
      bigramsA.set(bg, count - 1);
      intersection++;
    }
  }

  return (2 * intersection) / (a.length - 1 + (b.length - 1));
}

export function toSmartTitleCase(str) {
  const minor = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'un', 'une', 'et', 'ou', 'a', 'au', 'aux', 'of', 'the', 'and', 'in', 'on', 'at', 'to', 'for']);
  const words = String(str || '').trim().split(/\s+/).filter(Boolean);
  return words.map((word, idx) => {
    if (/^[A-Z0-9]{2,}$/.test(word) && !/^[A-Z]{4,}$/.test(word)) return word;
    const low = word.toLowerCase();
    if (idx > 0 && minor.has(low)) return low;
    return low.charAt(0).toUpperCase() + low.slice(1);
  }).join(' ');
}

function buildTmdbRequest(endpoint, params, apiKeyOrToken) {
  const token = String(apiKeyOrToken || '').trim();
  const url = new URL(`https://api.themoviedb.org/3${endpoint}`);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') {
      url.searchParams.set(k, String(v));
    }
  }
  const headers = {};
  if (token.length > 60 || token.startsWith('eyJ')) {
    headers['Authorization'] = `Bearer ${token}`;
  } else {
    url.searchParams.set('api_key', token);
  }
  return { url: url.toString(), headers };
}

/**
 * TVMaze Public API (No API key needed)
 */
async function matchEpisodeViaTvMaze(parsed, forcedShowId = null) {
  let candidates = [];

  if (forcedShowId) {
    const show = await cachedFetchJson(`tvmaze:show:${forcedShowId}`, `https://api.tvmaze.com/shows/${forcedShowId}`);
    if (show) {
      const year = show.premiered ? Number(show.premiered.slice(0, 4)) : null;
      const isAnime = Boolean(show.genres?.includes('Anime') || (show.type === 'Animation' && show.language === 'Japanese'));
      candidates = [{
        provider: 'tvmaze',
        id: String(show.id),
        title: show.name,
        year,
        isAnime,
        poster: show.image?.medium || '',
        confidence: 0.99
      }];
    }
  } else {
    const q = encodeURIComponent(parsed.queryTitle);
    const results = await cachedFetchJson(`tvmaze:search:${q}`, `https://api.tvmaze.com/search/shows?q=${q}`);
    candidates = (results || []).map((entry) => {
      const show = entry.show;
      const year = show.premiered ? Number(show.premiered.slice(0, 4)) : null;
      const isAnime = Boolean(show.genres?.includes('Anime') || (show.type === 'Animation' && show.language === 'Japanese'));
      return {
        provider: 'tvmaze',
        id: String(show.id),
        title: show.name,
        year,
        isAnime,
        poster: show.image?.medium || '',
        confidence: computeSimilarityScore(parsed.queryTitle, parsed.year, show.name, year)
      };
    }).sort((a, b) => b.confidence - a.confidence).slice(0, 6);
  }

  if (candidates.length === 0) return null;
  const best = candidates[0];

  const episodes = await cachedFetchJson(
    `tvmaze:episodes:${best.id}`,
    `https://api.tvmaze.com/shows/${best.id}/episodes`
  );

  let epMatch = null;
  let epEndMatch = null;

  if (parsed.airdate) {
    epMatch = (episodes || []).find((e) => e.airdate === parsed.airdate);
  } else if (parsed.season !== null && parsed.episode !== null) {
    epMatch = (episodes || []).find(
      (e) => Number(e.season) === Number(parsed.season) && Number(e.number) === Number(parsed.episode)
    );
    if (parsed.episodeEnd) {
      epEndMatch = (episodes || []).find(
        (e) => Number(e.season) === Number(parsed.season) && Number(e.number) === Number(parsed.episodeEnd)
      );
    }
  }

  let episodeTitle = epMatch?.name || '';
  if (epMatch && epEndMatch && epEndMatch.name && epEndMatch.name !== epMatch.name) {
    episodeTitle = `${epMatch.name} & ${epEndMatch.name}`;
  }

  return {
    provider: 'TVMaze',
    providerId: best.id,
    title: best.title,
    year: best.year,
    isAnime: Boolean(best.isAnime),
    season: epMatch?.season ?? parsed.season,
    episode: epMatch?.number ?? parsed.episode,
    episodeEnd: parsed.episodeEnd,
    episodeTitle,
    airdate: epMatch?.airdate || parsed.airdate || '',
    poster: best.poster,
    confidence: epMatch ? best.confidence : Math.max(0.4, best.confidence - 0.15),
    candidates
  };
}

/**
 * Jikan / MyAnimeList Official Public API v4 (Anime - No API key needed!)
 */
async function matchAnimeViaJikan(parsed, forcedMalId = null) {
  let candidates = [];

  if (forcedMalId) {
    const res = await cachedFetchJson(`jikan:anime:${forcedMalId}`, `https://api.jikan.moe/v4/anime/${forcedMalId}`);
    const a = res?.data;
    if (a) {
      const year = a.year || (a.aired?.from ? Number(a.aired.from.slice(0, 4)) : null);
      const displayTitle = a.title_english || a.title;
      candidates = [{
        provider: 'jikan',
        id: String(a.mal_id),
        title: displayTitle,
        year,
        isAnime: true,
        poster: a.images?.jpg?.image_url || '',
        confidence: 0.99
      }];
    }
  } else {
    const q = encodeURIComponent(parsed.queryTitle);
    const res = await cachedFetchJson(`jikan:search:${q}`, `https://api.jikan.moe/v4/anime?q=${q}&limit=6`);
    candidates = (res?.data || []).map((a) => {
      const year = a.year || (a.aired?.from ? Number(a.aired.from.slice(0, 4)) : null);
      const displayTitle = a.title;
      const score = Math.max(
        computeSimilarityScore(parsed.queryTitle, parsed.year, a.title, year, a.title_english || ''),
        a.title_japanese ? computeSimilarityScore(parsed.queryTitle, parsed.year, a.title_japanese, year) : 0
      );
      return {
        provider: 'jikan',
        id: String(a.mal_id),
        title: displayTitle,
        year,
        isAnime: true,
        poster: a.images?.jpg?.image_url || '',
        confidence: score
      };
    }).sort((a, b) => b.confidence - a.confidence).slice(0, 6);
  }

  if (candidates.length === 0) return null;
  const best = candidates[0];

  let episodeTitle = '';
  let airdate = parsed.airdate || '';
  if (parsed.episode !== null && parsed.episode !== undefined) {
    try {
      const epRes = await cachedFetchJson(
        `jikan:ep:${best.id}:${parsed.episode}`,
        `https://api.jikan.moe/v4/anime/${best.id}/episodes/${parsed.episode}`
      );
      const epData = epRes?.data;
      episodeTitle = epData?.title || epData?.title_romanji || '';
      if (epData?.aired) {
        airdate = epData.aired.slice(0, 10);
      }
    } catch {
      // Episode detail optional if anime has single movie/OVA or unindexed episode
    }
  }

  return {
    provider: 'Jikan (MAL)',
    providerId: best.id,
    title: best.title,
    year: best.year,
    isAnime: true,
    season: parsed.season ?? 1,
    episode: parsed.episode,
    episodeEnd: parsed.episodeEnd,
    episodeTitle,
    airdate,
    poster: best.poster,
    confidence: episodeTitle ? best.confidence : Math.max(0.42, best.confidence - 0.1),
    candidates
  };
}

/**
 * TMDB Official API v3 (TV Episode)
 */
async function matchEpisodeViaTmdb(parsed, config, forcedShowId = null) {
  if (!config.tmdbApiKey) return null;
  const lang = config.language || 'fr-FR';
  let candidates = [];

  if (forcedShowId) {
    const req = buildTmdbRequest(`/tv/${forcedShowId}`, { language: lang }, config.tmdbApiKey);
    const show = await cachedFetchJson(`tmdb:tv:${forcedShowId}:${lang}`, req.url, { headers: req.headers });
    const year = show.first_air_date ? Number(show.first_air_date.slice(0, 4)) : null;
    const hasAnimGenre = (show.genres || []).some((g) => g.id === 16);
    const isAnime = Boolean(hasAnimGenre && (show.original_language === 'ja' || (show.origin_country || []).includes('JP')));
    candidates = [{
      provider: 'tmdb',
      id: String(show.id),
      title: show.name,
      year,
      isAnime,
      poster: show.poster_path ? `https://image.tmdb.org/t/p/w185${show.poster_path}` : '',
      confidence: 0.99
    }];
  } else {
    const req = buildTmdbRequest('/search/tv', {
      query: parsed.queryTitle,
      language: lang
    }, config.tmdbApiKey);
    const data = await cachedFetchJson(`tmdb:search_tv:${parsed.queryTitle}:${lang}`, req.url, { headers: req.headers });
    candidates = (data?.results || []).map((show) => {
      const year = show.first_air_date ? Number(show.first_air_date.slice(0, 4)) : null;
      const hasAnimGenre = (show.genre_ids || []).includes(16);
      const isAnime = Boolean(hasAnimGenre && (show.original_language === 'ja' || (show.origin_country || []).includes('JP')));
      return {
        provider: 'tmdb',
        id: String(show.id),
        title: show.name,
        year,
        isAnime,
        poster: show.poster_path ? `https://image.tmdb.org/t/p/w185${show.poster_path}` : '',
        confidence: computeSimilarityScore(parsed.queryTitle, parsed.year, show.name, year, show.original_name)
      };
    }).sort((a, b) => b.confidence - a.confidence).slice(0, 6);
  }

  if (candidates.length === 0) return null;
  const best = candidates[0];

  let episodeTitle = '';
  let airdate = parsed.airdate || '';
  const season = parsed.season ?? 1;
  const episode = parsed.episode ?? 1;

  if (parsed.episode !== null) {
    try {
      const epReq = buildTmdbRequest(`/tv/${best.id}/season/${season}/episode/${episode}`, { language: lang }, config.tmdbApiKey);
      const epData = await cachedFetchJson(`tmdb:ep:${best.id}:S${season}E${episode}:${lang}`, epReq.url, { headers: epReq.headers });
      episodeTitle = epData?.name || '';
      airdate = epData?.air_date || airdate;

      if (parsed.episodeEnd) {
        const epEndReq = buildTmdbRequest(`/tv/${best.id}/season/${season}/episode/${parsed.episodeEnd}`, { language: lang }, config.tmdbApiKey);
        const epEndData = await cachedFetchJson(`tmdb:ep:${best.id}:S${season}E${parsed.episodeEnd}:${lang}`, epEndReq.url, { headers: epEndReq.headers });
        if (epEndData?.name && epEndData.name !== episodeTitle) {
          episodeTitle = `${episodeTitle} & ${epEndData.name}`;
        }
      }
    } catch {
      // Keep show match even if specific episode number isn't found on TMDB
    }
  }

  return {
    provider: 'TMDB',
    providerId: best.id,
    title: best.title,
    year: best.year,
    isAnime: Boolean(best.isAnime),
    season: parsed.season,
    episode: parsed.episode,
    episodeEnd: parsed.episodeEnd,
    episodeTitle,
    airdate,
    poster: best.poster,
    confidence: episodeTitle ? best.confidence : Math.max(0.45, best.confidence - 0.1),
    candidates
  };
}

/**
 * TMDB Official API v3 (Movie)
 */
async function matchMovieViaTmdb(parsed, config, forcedMovieId = null) {
  if (!config.tmdbApiKey) return null;
  const lang = config.language || 'fr-FR';
  let candidates = [];

  if (forcedMovieId) {
    const req = buildTmdbRequest(`/movie/${forcedMovieId}`, { language: lang }, config.tmdbApiKey);
    const m = await cachedFetchJson(`tmdb:movie:${forcedMovieId}:${lang}`, req.url, { headers: req.headers });
    const year = m.release_date ? Number(m.release_date.slice(0, 4)) : null;
    candidates = [{
      provider: 'tmdb',
      id: String(m.id),
      title: m.title,
      year,
      poster: m.poster_path ? `https://image.tmdb.org/t/p/w185${m.poster_path}` : '',
      confidence: 0.99
    }];
  } else {
    const req = buildTmdbRequest('/search/movie', {
      query: parsed.queryTitle,
      language: lang
    }, config.tmdbApiKey);
    const data = await cachedFetchJson(`tmdb:search_movie:${parsed.queryTitle}:${lang}`, req.url, { headers: req.headers });
    candidates = (data?.results || []).map((m) => {
      const year = m.release_date ? Number(m.release_date.slice(0, 4)) : null;
      return {
        provider: 'tmdb',
        id: String(m.id),
        title: m.title,
        year,
        poster: m.poster_path ? `https://image.tmdb.org/t/p/w185${m.poster_path}` : '',
        confidence: computeSimilarityScore(parsed.queryTitle, parsed.year, m.title, year, m.original_title)
      };
    }).sort((a, b) => b.confidence - a.confidence).slice(0, 6);
  }

  if (candidates.length === 0) return null;
  const best = candidates[0];

  return {
    provider: 'TMDB',
    providerId: best.id,
    title: best.title,
    year: best.year,
    season: null,
    episode: null,
    episodeEnd: null,
    episodeTitle: '',
    airdate: '',
    poster: best.poster,
    confidence: best.confidence,
    candidates
  };
}

/**
 * iTunes / Apple Search Official Public API (Movies - No API key needed!)
 */
async function matchMovieViaItunes(parsed, config, forcedId = null) {
  const country = (config.country || (config.language?.startsWith('fr') ? 'FR' : 'US')).toUpperCase();
  let candidates = [];

  if (forcedId) {
    const data = await cachedFetchJson(
      `itunes:lookup:${forcedId}:${country}`,
      `https://itunes.apple.com/lookup?id=${encodeURIComponent(forcedId)}&country=${country}`
    );
    const item = (data?.results || [])[0];
    if (item) {
      const year = item.releaseDate ? Number(item.releaseDate.slice(0, 4)) : null;
      candidates = [{
        provider: 'itunes',
        id: String(item.trackId),
        title: item.trackName,
        year,
        poster: item.artworkUrl100 || '',
        confidence: 0.99
      }];
    }
  } else {
    const term = encodeURIComponent(parsed.queryTitle);
    const data = await cachedFetchJson(
      `itunes:movie:${term}:${country}`,
      `https://itunes.apple.com/search?media=movie&entity=movie&limit=8&country=${country}&term=${term}`
    );
    candidates = (data?.results || []).map((item) => {
      const year = item.releaseDate ? Number(item.releaseDate.slice(0, 4)) : null;
      return {
        provider: 'itunes',
        id: String(item.trackId),
        title: item.trackName,
        year,
        poster: item.artworkUrl100 || '',
        confidence: computeSimilarityScore(parsed.queryTitle, parsed.year, item.trackName, year)
      };
    }).sort((a, b) => b.confidence - a.confidence);

    // If localized country store had weak/no match, try US store as fallback
    if ((candidates.length === 0 || candidates[0].confidence < 0.45) && country !== 'US') {
      const dataUs = await cachedFetchJson(
        `itunes:movie:${term}:US`,
        `https://itunes.apple.com/search?media=movie&entity=movie&limit=8&country=US&term=${term}`
      );
      const usCandidates = (dataUs?.results || []).map((item) => {
        const year = item.releaseDate ? Number(item.releaseDate.slice(0, 4)) : null;
        return {
          provider: 'itunes',
          id: String(item.trackId),
          title: item.trackName,
          year,
          poster: item.artworkUrl100 || '',
          confidence: computeSimilarityScore(parsed.queryTitle, parsed.year, item.trackName, year)
        };
      });
      candidates = [...candidates, ...usCandidates]
        .sort((a, b) => b.confidence - a.confidence)
        .filter((v, idx, arr) => arr.findIndex((x) => x.id === v.id) === idx);
    }

    candidates = candidates.slice(0, 6);
  }

  if (candidates.length === 0) return null;
  const best = candidates[0];

  return {
    provider: 'iTunes',
    providerId: best.id,
    title: best.title,
    year: best.year,
    season: null,
    episode: null,
    episodeEnd: null,
    episodeTitle: '',
    airdate: '',
    poster: best.poster,
    confidence: best.confidence,
    candidates
  };
}

/**
 * OMDb Public API (Optional key)
 */
async function matchMovieViaOmdb(parsed, config) {
  if (!config.omdbApiKey) return null;
  const q = encodeURIComponent(parsed.queryTitle);
  const yParam = parsed.year ? `&y=${parsed.year}` : '';
  const url = `https://www.omdbapi.com/?apikey=${encodeURIComponent(config.omdbApiKey)}&type=movie&s=${q}${yParam}`;
  const data = await cachedFetchJson(`omdb:movie:${q}:${parsed.year || ''}`, url);
  if (!data?.Search?.length) return null;

  const candidates = data.Search.map((m) => {
    const year = m.Year ? Number(String(m.Year).slice(0, 4)) : null;
    return {
      provider: 'omdb',
      id: m.imdbID,
      title: m.Title,
      year,
      poster: m.Poster && m.Poster !== 'N/A' ? m.Poster : '',
      confidence: computeSimilarityScore(parsed.queryTitle, parsed.year, m.Title, year)
    };
  }).sort((a, b) => b.confidence - a.confidence).slice(0, 6);

  const best = candidates[0];
  return {
    provider: 'OMDb',
    providerId: best.id,
    title: best.title,
    year: best.year,
    season: null,
    episode: null,
    episodeEnd: null,
    episodeTitle: '',
    airdate: '',
    poster: best.poster,
    confidence: best.confidence,
    candidates
  };
}

/**
 * Offline / Local smart clean fallback
 */
export function buildLocalFallbackMatch(parsed) {
  const cleanTitle = toSmartTitleCase(parsed.queryTitle || 'Unknown');
  return {
    provider: 'Local',
    providerId: 'local',
    title: cleanTitle,
    year: parsed.year || null,
    season: parsed.season,
    episode: parsed.episode,
    episodeEnd: parsed.episodeEnd,
    episodeTitle: '',
    airdate: parsed.airdate || '',
    poster: '',
    confidence: 0.55,
    candidates: [
      {
        provider: 'local',
        id: 'local',
        title: cleanTitle,
        year: parsed.year || null,
        poster: '',
        confidence: 0.55
      }
    ]
  };
}

/**
 * Main resolver for a single parsed item
 */
export async function resolveMediaMetadata(parsed, config, options = {}) {
  const forcedProvider = options.provider || null;
  const forcedId = options.providerId || null;
  const customQuery = options.queryTitle ? { ...parsed, queryTitle: options.queryTitle } : parsed;
  const mediaType = options.forceType || customQuery.type;

  if (mediaType === 'episode' || mediaType === 'anime') {
    const pref = forcedProvider || config.preferredTvProvider || 'auto';
    if (pref === 'local') return buildLocalFallbackMatch(customQuery);

    const chain = [];
    if (pref === 'tmdb') chain.push(() => matchEpisodeViaTmdb(customQuery, config, forcedId));
    else if (pref === 'jikan') chain.push(() => matchAnimeViaJikan(customQuery, forcedId));
    else if (pref === 'tvmaze') chain.push(() => matchEpisodeViaTvMaze(customQuery, forcedId));
    else if (mediaType === 'anime') {
      if (config.tmdbApiKey) chain.push(() => matchEpisodeViaTmdb(customQuery, config, forcedId));
      chain.push(() => matchAnimeViaJikan(customQuery, forcedId));
      chain.push(() => matchEpisodeViaTvMaze(customQuery, forcedId));
    } else {
      if (config.tmdbApiKey) chain.push(() => matchEpisodeViaTmdb(customQuery, config, forcedId));
      chain.push(() => matchEpisodeViaTvMaze(customQuery, forcedId));
    }

    for (const fn of chain) {
      try {
        const res = await fn();
        if (res && res.confidence >= 0.32) return res;
      } catch {
        // Fallback to next provider
      }
    }
    return buildLocalFallbackMatch(customQuery);
  }

  // Movie resolution
  const pref = forcedProvider || config.preferredMovieProvider || 'auto';
  if (pref === 'local') return buildLocalFallbackMatch(customQuery);

  const chain = [];
  if (pref === 'tmdb') chain.push(() => matchMovieViaTmdb(customQuery, config, forcedId));
  else if (pref === 'itunes') chain.push(() => matchMovieViaItunes(customQuery, config, forcedId));
  else if (pref === 'omdb') chain.push(() => matchMovieViaOmdb(customQuery, config));
  else {
    if (config.tmdbApiKey) chain.push(() => matchMovieViaTmdb(customQuery, config, forcedId));
    if (config.omdbApiKey) chain.push(() => matchMovieViaOmdb(customQuery, config));
    chain.push(() => matchMovieViaItunes(customQuery, config, forcedId));
  }

  for (const fn of chain) {
    try {
      const res = await fn();
      if (res && res.confidence >= 0.32) return res;
    } catch {
      // Fallback to next provider
    }
  }

  return buildLocalFallbackMatch(customQuery);
}
