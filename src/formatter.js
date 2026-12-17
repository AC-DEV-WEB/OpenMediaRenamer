import path from 'node:path';

/**
 * Sanitizes a single path segment (file or folder name) for Windows/macOS/Linux compatibility
 */
export function sanitizeSegment(segment) {
  if (!segment) return '';
  return String(segment)
    // Convert "Title: Subtitle" into "Title - Subtitle"
    .replace(/\s*:\s*/g, ' - ')
    // Replace slashes inside token values with '-'
    .replace(/[/\\]+/g, '-')
    // Remove illegal Windows characters ? * " < > | and control chars
    .replace(/[?*"<>|\x00-\x1F]/g, '')
    // Collapse empty brackets/parens left over when optional tokens are blank
    .replace(/\(\s*\)/g, '')
    .replace(/\[\s*\]/g, '')
    .replace(/\{\s*\}/g, '')
    // Collapse repeated dashes/spaces
    .replace(/\s+-\s+-\s+/g, ' - ')
    .replace(/\s{2,}/g, ' ')
    // Remove trailing dots or spaces (illegal on Windows)
    .replace(/[\s.]+$/g, '')
    .replace(/^[\s-]+|[\s-]+$/g, '')
    .trim();
}

function pad2(num) {
  if (num === null || num === undefined || Number.isNaN(Number(num))) return '';
  return String(num).padStart(2, '0');
}

export function buildSeasonEpisodeCode(season, episode, episodeEnd = null) {
  if (season === null || season === undefined || episode === null || episode === undefined) {
    return '';
  }
  const base = `S${pad2(season)}E${pad2(episode)}`;
  if (episodeEnd && episodeEnd > episode) {
    return `${base}-E${pad2(episodeEnd)}`;
  }
  return base;
}

/**
 * Formats a media item + matched metadata using a clean template expression.
 *
 * Supported tokens:
 *  {n}       - Clean Movie or Series Name
 *  {y}       - Release / Premiere Year
 *  {s}       - Season number (1)
 *  {s00}     - Zero-padded season (01)
 *  {e}       - Episode number (2)
 *  {e00}     - Zero-padded episode (02, or 02-03)
 *  {s00e00}  - Standard code (S01E02 or S01E02-E03)
 *  {sxe}     - 1x02 format
 *  {t}       - Episode Title
 *  {airdate} - Episode air date (YYYY-MM-DD)
 *  {vf}      - Video resolution (1080p, 2160p)
 *  {vc}      - Video codec (HEVC, x264)
 *  {ac}      - Audio codec (EAC3, Atmos)
 *  {source}  - Media source (BluRay, WEB-DL)
 *  {audio}   - Audio language tag (MULTI, VFF, VOSTFR)
 *  {lang}    - Subtitle language suffix (.fr, .en)
 *  {ext}     - Extension without dot (mkv, srt)
 */
export function formatMediaTarget({ parsed, match, template, baseDir }) {
  const name = match?.title || parsed.queryTitle || 'Unknown';
  const year = match?.year ?? parsed.year ?? '';
  const season = match?.season ?? parsed.season;
  const episode = match?.episode ?? parsed.episode;
  const episodeEnd = match?.episodeEnd ?? parsed.episodeEnd;
  const episodeTitle = match?.episodeTitle ?? '';
  const airdate = match?.airdate ?? parsed.airdate ?? '';
  const extClean = (parsed.ext || '').replace(/^\./, '');
  const subLang = parsed.subLang || '';

  const eRaw = episode !== null && episode !== undefined
    ? (episodeEnd && episodeEnd > episode ? `${episode}-${episodeEnd}` : String(episode))
    : '';
  const e00 = episode !== null && episode !== undefined
    ? (episodeEnd && episodeEnd > episode ? `${pad2(episode)}-${pad2(episodeEnd)}` : pad2(episode))
    : '';
  const sxe = (season !== null && season !== undefined && episode !== null && episode !== undefined)
    ? (episodeEnd && episodeEnd > episode ? `${season}x${pad2(episode)}-${pad2(episodeEnd)}` : `${season}x${pad2(episode)}`)
    : '';
  const s00e00 = buildSeasonEpisodeCode(season, episode, episodeEnd) || airdate;

  const tokens = {
    n: sanitizeSegment(name),
    y: year ? String(year) : '',
    s: season !== null && season !== undefined ? String(season) : '',
    s00: pad2(season),
    e: eRaw,
    e00,
    s00e00,
    sxe,
    t: sanitizeSegment(episodeTitle),
    airdate: airdate ? String(airdate) : '',
    vf: parsed.vf || '',
    vc: parsed.vc || '',
    ac: parsed.ac || '',
    source: parsed.source || '',
    audio: parsed.audioLang || '',
    lang: subLang,
    ext: extClean
  };

  // Split template on '/' or '\' into directory/file segments BEFORE replacing tokens
  const rawSegments = template.split(/[/\\]+/).filter(Boolean);
  const templateHasExt = /\{ext\}\s*$/i.test(template);
  const templateHasLang = /\{lang\}/i.test(template);

  const renderedSegments = rawSegments.map((seg, idx) => {
    const isLast = idx === rawSegments.length - 1;
    let out = seg.replace(/\{([a-z0-9_]+)\}/gi, (full, key) => {
      const k = key.toLowerCase();
      return Object.prototype.hasOwnProperty.call(tokens, k) ? tokens[k] : full;
    });

    // Clean dangling separators when e.g. {t} is empty ("Show - S01E01 - " -> "Show - S01E01")
    out = sanitizeSegment(out);

    if (isLast) {
      if (!templateHasLang && subLang) {
        out += subLang;
      }
      if (!templateHasExt && extClean) {
        out += `.${extClean}`;
      }
    }
    return out;
  }).filter(Boolean);

  const root = baseDir && baseDir.trim()
    ? path.resolve(baseDir.trim())
    : path.dirname(parsed.filePath);

  const targetPath = path.join(root, ...renderedSegments);
  const relativeDisplay = renderedSegments.join('/');

  return {
    targetPath,
    targetName: path.basename(targetPath),
    relativeDisplay
  };
}
