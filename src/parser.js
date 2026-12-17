import path from 'node:path';

export const VIDEO_EXTENSIONS = new Set([
  '.mkv', '.mp4', '.avi', '.mov', '.m4v', '.wmv', '.ts', '.m2ts', '.webm', '.flv', '.mpg', '.mpeg', '.ogv'
]);

export const SUBTITLE_EXTENSIONS = new Set([
  '.srt', '.ass', '.ssa', '.sub', '.idx', '.vtt', '.sup'
]);

export const COMPANION_EXTENSIONS = new Set([
  ...SUBTITLE_EXTENSIONS, '.nfo'
]);

const SUB_LANG_CODES = new Set([
  'fr', 'fre', 'fra', 'french', 'vostfr', 'vf', 'vff', 'vfq',
  'en', 'eng', 'english',
  'es', 'spa', 'spanish',
  'de', 'ger', 'deu', 'german',
  'it', 'ita', 'italian',
  'pt', 'por', 'pt-br', 'pob',
  'ja', 'jpn', 'japanese',
  'ko', 'kor', 'korean',
  'zh', 'chi', 'zho', 'chs', 'cht',
  'ru', 'rus', 'ar', 'ara', 'nl', 'dut', 'nld', 'pl', 'pol', 'sv', 'swe', 'tr', 'tur'
]);

const SUB_MODIFIERS = new Set(['forced', 'sdh', 'hi', 'cc', 'full', 'signs']);

const NOISE_STOPWORDS = new Set([
  '1080p', '1080i', '2160p', '4k', 'uhd', '720p', '576p', '480p',
  'bluray', 'blu-ray', 'bdrip', 'brrip', 'remux', 'web-dl', 'webdl', 'webrip', 'web', 'hdtv', 'dvdrip', 'hdrip', 'hdlight', '4klight',
  'x264', 'x265', 'h264', 'h265', 'hevc', 'avc', 'av1', 'xvid', 'divx', 'vp9', '10bit', '8bit', 'hdr', 'hdr10', 'hdr10plus', 'dv', 'dolby', 'vision',
  'aac', 'ac3', 'eac3', 'ddp', 'dd5', 'dts', 'dts-hd', 'truehd', 'atmos', 'flac', 'mp3', 'opus',
  'multi', 'truefrench', 'french', 'vff', 'vfq', 'vf2', 'vfi', 'vostfr', 'subfrench', 'english', 'dual',
  'proper', 'repack', 'rerip', 'extended', 'unrated', 'directors', 'cut', 'remastered', 'imax', 'hybrid', 'complete', 'custom'
]);

function toPosixPath(filePath) {
  return String(filePath || '').replace(/\\/g, '/');
}

export function isSupportedMediaFile(filePath, includeSubtitles = true) {
  const ext = path.posix.extname(toPosixPath(filePath)).toLowerCase();
  if (VIDEO_EXTENSIONS.has(ext)) return true;
  if (includeSubtitles && COMPANION_EXTENSIONS.has(ext)) return true;
  return false;
}

export function getMediaKind(filePath) {
  const ext = path.posix.extname(toPosixPath(filePath)).toLowerCase();
  if (VIDEO_EXTENSIONS.has(ext)) return 'video';
  if (SUBTITLE_EXTENSIONS.has(ext)) return 'subtitle';
  if (COMPANION_EXTENSIONS.has(ext)) return 'companion';
  return 'other';
}

/**
 * Extracts subtitle language/modifier suffixes like ".fr.forced" from stem
 */
function extractSubtitleSuffix(stem, isCompanion) {
  if (!isCompanion) return { cleanStem: stem, subLang: '' };

  const parts = stem.split('.');
  const extracted = [];

  while (parts.length > 1) {
    const last = parts[parts.length - 1].toLowerCase();
    if (SUB_LANG_CODES.has(last) || SUB_MODIFIERS.has(last)) {
      extracted.unshift(parts.pop());
    } else {
      break;
    }
  }

  if (extracted.length === 0) {
    return { cleanStem: stem, subLang: '' };
  }

  const normalized = extracted.map((tok) => {
    const low = tok.toLowerCase();
    if (['fre', 'fra', 'french'].includes(low)) return 'fr';
    if (['eng', 'english'].includes(low)) return 'en';
    if (['spa', 'spanish'].includes(low)) return 'es';
    if (['ger', 'deu', 'german'].includes(low)) return 'de';
    if (['ita', 'italian'].includes(low)) return 'it';
    if (['jpn', 'japanese'].includes(low)) return 'ja';
    return low;
  });

  return {
    cleanStem: parts.join('.'),
    subLang: '.' + normalized.join('.')
  };
}

/**
 * Extracts technical tags (resolution, video codec, audio codec, source, language)
 */
export function extractTechMetadata(rawName) {
  const upper = rawName;
  let vf = '';
  if (/\b(2160p|4k|uhd)\b/i.test(upper)) vf = '2160p';
  else if (/\b1080p\b/i.test(upper)) vf = '1080p';
  else if (/\b1080i\b/i.test(upper)) vf = '1080i';
  else if (/\b720p\b/i.test(upper)) vf = '720p';
  else if (/\b576p\b/i.test(upper)) vf = '576p';
  else if (/\b480p\b/i.test(upper)) vf = '480p';

  let vc = '';
  if (/\b(x265|h\.?265|hevc)\b/i.test(upper)) vc = 'HEVC';
  else if (/\b(x264|h\.?264|avc)\b/i.test(upper)) vc = 'x264';
  else if (/\bav1\b/i.test(upper)) vc = 'AV1';
  else if (/\bxvid\b/i.test(upper)) vc = 'XviD';
  else if (/\bvp9\b/i.test(upper)) vc = 'VP9';

  let ac = '';
  if (/\batmos\b/i.test(upper)) ac = 'Atmos';
  else if (/\btruehd\b/i.test(upper)) ac = 'TrueHD';
  else if (/\bdts[-_. ]?hd\b/i.test(upper)) ac = 'DTS-HD';
  else if (/\bdts\b/i.test(upper)) ac = 'DTS';
  else if (/\b(eac3|ddp|dd\+)\b/i.test(upper)) ac = 'EAC3';
  else if (/\b(ac3|dd5\.?1)\b/i.test(upper)) ac = 'AC3';
  else if (/\bflac\b/i.test(upper)) ac = 'FLAC';
  else if (/\baac\b/i.test(upper)) ac = 'AAC';
  else if (/\bopus\b/i.test(upper)) ac = 'Opus';

  let source = '';
  if (/\bremux\b/i.test(upper)) source = 'REMUX';
  else if (/\b(blu[-_. ]?ray|bdrip|brrip)\b/i.test(upper)) source = 'BluRay';
  else if (/\b(web[-_. ]?dl|webdl)\b/i.test(upper)) source = 'WEB-DL';
  else if (/\bwebrip\b/i.test(upper)) source = 'WEBRip';
  else if (/\bhdtv\b/i.test(upper)) source = 'HDTV';
  else if (/\bdvdrip\b/i.test(upper)) source = 'DVDRip';

  let audioLang = '';
  if (/\bmulti\b/i.test(upper)) audioLang = 'MULTI';
  else if (/\btruefrench\b/i.test(upper)) audioLang = 'TRUEFRENCH';
  else if (/\bvff\b/i.test(upper)) audioLang = 'VFF';
  else if (/\bvfq\b/i.test(upper)) audioLang = 'VFQ';
  else if (/\bvostfr\b/i.test(upper)) audioLang = 'VOSTFR';
  else if (/\bfrench\b/i.test(upper)) audioLang = 'FRENCH';

  return { vf, vc, ac, source, audioLang };
}

function cleanTitleText(raw) {
  let text = raw
    // Strip leading [ReleaseGroup] or (Site.com)
    .replace(/^\s*(?:\[[^\]]+\]|\([^)]+\))\s*/g, '')
    // Strip CRC32 hashes [A1B2C3D4]
    .replace(/\[[0-9A-Fa-f]{8}\]/g, ' ')
    // Replace dots and underscores with spaces
    .replace(/[._]+/g, ' ')
    // Remove leftover empty brackets
    .replace(/\[\s*\]|\(\s*\)/g, ' ')
    // Trim trailing separators
    .replace(/[\s\-–—:]+$/g, '')
    .replace(/^[\s\-–—:]+/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  // Strip trailing noise tokens if any slipped in
  const words = text.split(' ');
  const stopIdx = words.findIndex((w, idx) => idx > 0 && NOISE_STOPWORDS.has(w.toLowerCase().replace(/[()[\]]/g, '')));
  if (stopIdx > 0) {
    text = words.slice(0, stopIdx).join(' ').replace(/[\s\-–—:(]+$/g, '').trim();
  }

  return text;
}

function extractYearAndStrip(titleCandidate) {
  // Match years between 1920 and 2035; prefer the last occurrence if preceded by at least one token
  const regex = /(?:^|[\s([._-])((?:19[2-9]\d|20[0-3]\d))(?=[\s)\]._ -]|$)/g;
  const matches = [...titleCandidate.matchAll(regex)];
  if (matches.length === 0) {
    return { title: cleanTitleText(titleCandidate), year: null };
  }

  // Pick last match that still leaves a non-empty title before it (handles "Blade Runner 2049 2017" & "1917 2019")
  for (let i = matches.length - 1; i >= 0; i--) {
    const m = matches[i];
    const yearVal = Number(m[1]);
    const cutIndex = m.index;
    const before = cleanTitleText(titleCandidate.slice(0, cutIndex));
    if (before.length > 0) {
      return { title: before, year: yearVal };
    }
  }

  return { title: cleanTitleText(titleCandidate), year: null };
}

function inferFromParentFolders(filePath) {
  const posix = toPosixPath(filePath);
  const idx = posix.lastIndexOf('/');
  const dir = idx >= 0 ? posix.slice(0, idx) : '';
  const parts = dir.split('/').filter(Boolean);
  let inferredSeason = null;
  let inferredShow = '';
  let inferredYear = null;
  const inAnimeFolder = parts.some((p) => /^anim[eé]s?$/i.test(p));

  if (parts.length > 0) {
    const parent = parts[parts.length - 1];
    const seasonMatch = parent.match(/^(?:season|saison|s)\s*(\d{1,2})$/i);
    if (seasonMatch) {
      inferredSeason = Number(seasonMatch[1]);
      if (parts.length > 1) {
        const grandParent = parts[parts.length - 2];
        const parsed = extractYearAndStrip(grandParent);
        inferredShow = parsed.title;
        inferredYear = parsed.year;
      }
    } else if (!/^[a-zA-Z]:$/.test(parent) && !/^(downloads?|videos?|media|films?|movies?|series?|tv|anim[eé]s?)$/i.test(parent)) {
      const parsed = extractYearAndStrip(parent);
      inferredShow = parsed.title;
      inferredYear = parsed.year;
    }
  }

  return { inferredShow, inferredSeason, inferredYear, inAnimeFolder };
}

function hasAnimeReleaseMarkers(rawStem, folderCtx) {
  if (folderCtx?.inAnimeFolder) return true;
  const hasLeadingSubGroup = /^\s*\[[^\]]+\]/.test(rawStem);
  const hasCrc32 = /\[[0-9A-Fa-f]{8}\]/.test(rawStem);
  if (hasLeadingSubGroup && hasCrc32) return true;
  if (hasLeadingSubGroup && /\b(vostfr|10bit|bdrip|flac)\b/i.test(rawStem)) return true;
  return false;
}

/**
 * Parses a media file path into structured metadata (type: 'episode' | 'movie', title, year, season, episode, tech tags, etc.)
 */
export function parseMediaFilename(filePath) {
  const posixPath = toPosixPath(filePath);
  const ext = path.posix.extname(posixPath);
  const fileName = path.posix.basename(posixPath);
  const baseName = path.posix.basename(posixPath, ext);
  const mediaKind = getMediaKind(posixPath);
  const isCompanion = mediaKind === 'subtitle' || mediaKind === 'companion';

  const { cleanStem, subLang } = extractSubtitleSuffix(baseName, isCompanion);
  const tech = extractTechMetadata(cleanStem);

  // Strip leading release group bracket for cleaner matching while keeping a working string
  const working = cleanStem.replace(/^\s*\[[^\]]+\]\s*/, '');

  // Episode patterns ordered by specificity:
  // 1. S01E02 / S01E02E03 / S01E02-E03 / S01E02-03 / S01.E02
  const sxeRegex = /(?:^|[\s._\-([\]])S(\d{1,2})[\s._-]*E(\d{1,3})(?:[\s._-]*(?:E|-|–)(\d{1,3}))?(?=$|[\s._\-)\]])/i;
  // 2. 1x02 / 01x02-03
  const nxnRegex = /(?:^|[\s._\-([\]])(\d{1,2})x(\d{2,3})(?:-(\d{2,3}))?(?=$|[\s._\-)\]])/i;
  // 3. Season 1 Episode 2 / Saison 1 Episode 02
  const wordEpRegex = /(?:season|saison)\s*(\d{1,2})[\s._,-]*(?:episode|épisode|ep)\s*(\d{1,3})/i;
  // 4. Daily show: Show.Name.2024.05.14
  const dailyRegex = /(?:^|[\s._-])((?:19|20)\d{2})[._-](\d{2})[._-](\d{2})(?=$|[\s._-])/;
  // 5. Anime style: "Show Title - 05 [1080p]" or "Show Title - Episode 05"
  const animeRegex = /^(.+?)\s+-\s+(?:Episode\s+|Ep\.?\s*)?(\d{2,3})(?:v\d)?(?=\s*(?:\[|\(|$|\b(?:1080p|720p|2160p|480p|HEVC|x264|x265|VOSTFR|MULTI)\b))/i;

  let match = working.match(sxeRegex);
  if (match) {
    const rawBefore = working.slice(0, match.index);
    const { title: parsedTitle, year } = extractYearAndStrip(rawBefore);
    const folderCtx = inferFromParentFolders(filePath);
    const title = parsedTitle || folderCtx.inferredShow || cleanTitleText(working);
    const season = Number(match[1]);
    const episode = Number(match[2]);
    const episodeEnd = match[3] ? Number(match[3]) : null;
    const isAnime = hasAnimeReleaseMarkers(cleanStem, folderCtx);

    return {
      filePath,
      fileName,
      ext: ext.toLowerCase(),
      mediaKind,
      type: isAnime ? 'anime' : 'episode',
      queryTitle: title,
      year: year || folderCtx.inferredYear || null,
      season,
      episode,
      episodeEnd: episodeEnd && episodeEnd > episode ? episodeEnd : null,
      airdate: null,
      subLang,
      ...tech
    };
  }

  match = working.match(nxnRegex);
  if (match) {
    const rawBefore = working.slice(0, match.index);
    const { title: parsedTitle, year } = extractYearAndStrip(rawBefore);
    const folderCtx = inferFromParentFolders(filePath);
    const title = parsedTitle || folderCtx.inferredShow || cleanTitleText(working);
    const season = Number(match[1]);
    const episode = Number(match[2]);
    const episodeEnd = match[3] ? Number(match[3]) : null;

    return {
      filePath,
      fileName,
      ext: ext.toLowerCase(),
      mediaKind,
      type: 'episode',
      queryTitle: title,
      year: year || folderCtx.inferredYear || null,
      season,
      episode,
      episodeEnd: episodeEnd && episodeEnd > episode ? episodeEnd : null,
      airdate: null,
      subLang,
      ...tech
    };
  }

  match = working.match(wordEpRegex);
  if (match) {
    const rawBefore = working.slice(0, match.index);
    const { title: parsedTitle, year } = extractYearAndStrip(rawBefore);
    const folderCtx = inferFromParentFolders(filePath);
    const title = parsedTitle || folderCtx.inferredShow || cleanTitleText(working);

    return {
      filePath,
      fileName,
      ext: ext.toLowerCase(),
      mediaKind,
      type: 'episode',
      queryTitle: title,
      year: year || folderCtx.inferredYear || null,
      season: Number(match[1]),
      episode: Number(match[2]),
      episodeEnd: null,
      airdate: null,
      subLang,
      ...tech
    };
  }

  match = working.match(dailyRegex);
  if (match) {
    const rawBefore = working.slice(0, match.index);
    const title = cleanTitleText(rawBefore);
    if (title) {
      return {
        filePath,
        fileName: path.basename(filePath),
        ext: ext.toLowerCase(),
        mediaKind,
        type: 'episode',
        queryTitle: title,
        year: Number(match[1]),
        season: Number(match[1]),
        episode: null,
        episodeEnd: null,
        airdate: `${match[1]}-${match[2]}-${match[3]}`,
        subLang,
        ...tech
      };
    }
  }

  match = working.match(animeRegex);
  if (match) {
    const epNum = Number(match[2]);
    if (epNum < 1900) {
      const { title: parsedTitle, year } = extractYearAndStrip(match[1]);
      const folderCtx = inferFromParentFolders(filePath);
      return {
        filePath,
        fileName: path.basename(filePath),
        ext: ext.toLowerCase(),
        mediaKind,
        type: 'anime',
        queryTitle: parsedTitle || folderCtx.inferredShow,
        year: year || folderCtx.inferredYear || null,
        season: folderCtx.inferredSeason ?? 1,
        episode: epNum,
        episodeEnd: null,
        airdate: null,
        subLang,
        ...tech
      };
    }
  }

  // Movie fallback (or bare episode number inside a Season folder)
  const folderCtx = inferFromParentFolders(filePath);
  const bareEp = working.match(/^0*(\d{1,2})(?:\s*[-._]\s*(.+))?$/);
  if (bareEp && folderCtx.inferredSeason !== null && folderCtx.inferredShow) {
    return {
      filePath,
      fileName,
      ext: ext.toLowerCase(),
      mediaKind,
      type: 'episode',
      queryTitle: folderCtx.inferredShow,
      year: folderCtx.inferredYear,
      season: folderCtx.inferredSeason,
      episode: Number(bareEp[1]),
      episodeEnd: null,
      airdate: null,
      subLang,
      ...tech
    };
  }

  const { title, year } = extractYearAndStrip(working);
  return {
    filePath,
    fileName: path.basename(filePath),
    ext: ext.toLowerCase(),
    mediaKind,
    type: 'movie',
    queryTitle: title || folderCtx.inferredShow || cleanStem,
    year: year || folderCtx.inferredYear || null,
    season: null,
    episode: null,
    episodeEnd: null,
    airdate: null,
    subLang,
    ...tech
  };
}
