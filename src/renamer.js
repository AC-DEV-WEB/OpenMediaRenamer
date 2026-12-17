import fs from 'node:fs/promises';
import { constants as fsConstants, createReadStream } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { HISTORY_PATH, ensureDataDir } from './config.js';
import { isSupportedMediaFile, parseMediaFilename } from './parser.js';
import { formatMediaTarget } from './formatter.js';
import { resolveMediaMetadata } from './providers.js';

const NATURAL_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/**
 * Recursively scans input paths (files and/or directories) for supported media files
 */
export async function scanMediaFiles(inputPaths, { includeSubtitles = true, maxDepth = 5 } = {}) {
  const discovered = new Set();

  async function walk(target, depth) {
    if (depth > maxDepth) return;
    let stat;
    try {
      stat = await fs.stat(target);
    } catch {
      return;
    }

    if (stat.isFile()) {
      if (isSupportedMediaFile(target, includeSubtitles)) {
        discovered.add(path.resolve(target));
      }
      return;
    }

    if (stat.isDirectory()) {
      let entries;
      try {
        entries = await fs.readdir(target, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (entry.name.startsWith('.')) continue;
        const full = path.join(target, entry.name);
        if (entry.isDirectory()) {
          await walk(full, depth + 1);
        } else if (entry.isFile() && isSupportedMediaFile(full, includeSubtitles)) {
          discovered.add(path.resolve(full));
        }
      }
    }
  }

  for (const p of inputPaths || []) {
    if (p && String(p).trim()) {
      await walk(String(p).trim(), 0);
    }
  }

  return [...discovered].sort((a, b) => NATURAL_COLLATOR.compare(a, b));
}

async function pathExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Validates target paths for collisions (duplicate targets in batch or pre-existing files on disk)
 */
export async function validatePlanTargets(items) {
  const targetCounts = new Map();
  for (const item of items) {
    if (!item.targetPath) continue;
    const normKey = process.platform === 'win32'
      ? item.targetPath.toLowerCase()
      : item.targetPath;
    targetCounts.set(normKey, (targetCounts.get(normKey) || 0) + 1);
  }

  const validated = [];
  for (const item of items) {
    const src = path.resolve(item.sourcePath);
    const dst = path.resolve(item.targetPath);
    const sameExact = src === dst;
    const sameCaseInsensitive = src.toLowerCase() === dst.toLowerCase();
    const normKey = process.platform === 'win32' ? dst.toLowerCase() : dst;

    let status = 'ready';
    let statusReason = '';

    if (sameExact) {
      status = 'unchanged';
      statusReason = 'Le fichier porte déjà ce nom.';
    } else if ((targetCounts.get(normKey) || 0) > 1) {
      status = 'conflict';
      statusReason = 'Conflit : plusieurs fichiers du lot ciblent le même nom.';
    } else if (!sameCaseInsensitive && (await pathExists(dst))) {
      status = 'conflict';
      statusReason = 'Conflit : un fichier existe déjà à cet emplacement.';
    } else if (sameCaseInsensitive && !sameExact) {
      status = 'ready';
      statusReason = 'Modification de la casse uniquement.';
    }

    validated.push({
      ...item,
      sourcePath: src,
      targetPath: dst,
      status,
      statusReason
    });
  }

  return validated;
}

/**
 * Runs tasks with bounded concurrency
 */
async function mapConcurrent(list, limit, mapper) {
  const results = new Array(list.length);
  let idx = 0;

  async function worker() {
    while (idx < list.length) {
      const current = idx++;
      results[current] = await mapper(list[current], current);
    }
  }

  const workers = Array.from({ length: Math.min(limit, list.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

function pickTemplateForType(type, { episodeTemplate, animeTemplate, movieTemplate }) {
  if (type === 'anime') return animeTemplate || episodeTemplate;
  if (type === 'episode') return episodeTemplate;
  return movieTemplate;
}

/**
 * Builds a complete match & rename preview plan for a list of file paths
 */
export async function buildRenamePlan(filePaths, config, overrides = {}) {
  const epTemplate = overrides.episodeTemplate || config.episodeTemplate;
  const animeTemplate = overrides.animeTemplate || config.animeTemplate || epTemplate;
  const movieTemplate = overrides.movieTemplate || config.movieTemplate;
  const outputDirectory = overrides.outputDirectory !== undefined
    ? overrides.outputDirectory
    : config.outputDirectory;
  const forceType = overrides.forceType || null; // 'episode' | 'anime' | 'movie' | null
  const providerOverride = overrides.provider || null;

  const parsedItems = filePaths.map((fp) => {
    const parsed = parseMediaFilename(fp);
    if (forceType) {
      parsed.type = forceType;
    }
    return parsed;
  });

  // Pair companion files (e.g. Movie.2021.fr.srt) with adjacent video files if they share directory + stem prefix
  const videoByStem = new Map();
  for (const p of parsedItems) {
    if (p.mediaKind === 'video') {
      const key = `${path.dirname(p.filePath).toLowerCase()}::${path.basename(p.filePath, p.ext).toLowerCase()}`;
      videoByStem.set(key, p);
    }
  }

  // Deduplicate identical lookup signatures within batch to keep resolution fast
  const matchPromiseBySig = new Map();

  const rawItems = await mapConcurrent(parsedItems, 4, async (parsed) => {
    // Check if companion file directly matches a video stem in the same folder
    let effectiveParsed = parsed;
    if (parsed.mediaKind !== 'video') {
      const baseNoExt = path.basename(parsed.filePath, parsed.ext);
      const cleanBase = parsed.subLang && baseNoExt.toLowerCase().endsWith(parsed.subLang.toLowerCase())
        ? baseNoExt.slice(0, -parsed.subLang.length)
        : baseNoExt;
      const key = `${path.dirname(parsed.filePath).toLowerCase()}::${cleanBase.toLowerCase()}`;
      const pairedVideo = videoByStem.get(key);
      if (pairedVideo) {
        effectiveParsed = {
          ...pairedVideo,
          filePath: parsed.filePath,
          fileName: parsed.fileName,
          ext: parsed.ext,
          mediaKind: parsed.mediaKind,
          subLang: parsed.subLang
        };
      }
    }

    const sig = JSON.stringify([
      effectiveParsed.type,
      effectiveParsed.queryTitle.toLowerCase(),
      effectiveParsed.year,
      effectiveParsed.season,
      effectiveParsed.episode,
      effectiveParsed.episodeEnd,
      effectiveParsed.airdate,
      providerOverride
    ]);

    if (!matchPromiseBySig.has(sig)) {
      matchPromiseBySig.set(
        sig,
        resolveMediaMetadata(effectiveParsed, config, {
          provider: providerOverride,
          forceType: effectiveParsed.type
        })
      );
    }

    const match = await matchPromiseBySig.get(sig);
    // Auto-promote 'episode' -> 'anime' if metadata database confirms it is Japanese Anime (when not explicitly forced)
    if (!forceType && effectiveParsed.type === 'episode' && match?.isAnime) {
      effectiveParsed = { ...effectiveParsed, type: 'anime' };
    }

    const template = pickTemplateForType(effectiveParsed.type, {
      episodeTemplate: epTemplate,
      animeTemplate,
      movieTemplate
    });
    const formatted = formatMediaTarget({
      parsed: effectiveParsed,
      match,
      template,
      baseDir: outputDirectory
    });

    return {
      id: crypto.randomUUID(),
      sourcePath: effectiveParsed.filePath,
      sourceName: effectiveParsed.fileName,
      sourceDir: path.dirname(effectiveParsed.filePath),
      targetPath: formatted.targetPath,
      targetName: formatted.targetName,
      relativeDisplay: formatted.relativeDisplay,
      parsed: effectiveParsed,
      match
    };
  });

  return validatePlanTargets(rawItems);
}

/**
 * Re-formats existing plan items when the user edits templates, outputDir, or picks another candidate match
 */
export async function reformatPlanItems(items, config, overrides = {}) {
  const epTemplate = overrides.episodeTemplate || config.episodeTemplate;
  const animeTemplate = overrides.animeTemplate || config.animeTemplate || epTemplate;
  const movieTemplate = overrides.movieTemplate || config.movieTemplate;
  const outputDirectory = overrides.outputDirectory !== undefined
    ? overrides.outputDirectory
    : config.outputDirectory;

  const updated = items.map((item) => {
    if (item.manualTargetPath) {
      return {
        ...item,
        targetPath: path.resolve(item.manualTargetPath),
        targetName: path.basename(item.manualTargetPath),
        relativeDisplay: path.basename(item.manualTargetPath)
      };
    }

    const template = pickTemplateForType(item.parsed.type, {
      episodeTemplate: epTemplate,
      animeTemplate,
      movieTemplate
    });
    const formatted = formatMediaTarget({
      parsed: item.parsed,
      match: item.match,
      template,
      baseDir: outputDirectory
    });

    return {
      ...item,
      targetPath: formatted.targetPath,
      targetName: formatted.targetName,
      relativeDisplay: formatted.relativeDisplay
    };
  });

  return validatePlanTargets(updated);
}

async function safeMoveFile(src, dst) {
  await fs.mkdir(path.dirname(dst), { recursive: true });
  const sameCaseInsensitive = process.platform === 'win32' && src.toLowerCase() === dst.toLowerCase();

  if (sameCaseInsensitive && src !== dst) {
    const tmpPath = `${src}.omr_tmp_${Date.now()}`;
    await fs.rename(src, tmpPath);
    await fs.rename(tmpPath, dst);
    return;
  }

  try {
    await fs.rename(src, dst);
  } catch (err) {
    if (err && err.code === 'EXDEV') {
      // Cross-drive move on Windows (e.g. C:\ -> D:\)
      await fs.copyFile(src, dst, fsConstants.COPYFILE_EXCL);
      await fs.unlink(src);
    } else {
      throw err;
    }
  }
}

export async function loadHistory() {
  await ensureDataDir();
  try {
    const raw = await fs.readFile(HISTORY_PATH, 'utf8');
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

async function saveHistory(entries) {
  await ensureDataDir();
  const trimmed = entries.slice(0, 50);
  await fs.writeFile(HISTORY_PATH, JSON.stringify(trimmed, null, 2), 'utf8');
}

/**
 * Executes a validated batch plan in 'rename' | 'copy' | 'hardlink' mode and records undo history
 */
export async function executeRenamePlan(items, { mode = 'rename', dryRun = false } = {}) {
  const revalidated = await validatePlanTargets(items);
  const actionable = revalidated.filter((i) => i.status === 'ready');
  const skipped = revalidated.filter((i) => i.status !== 'ready');

  if (dryRun) {
    return {
      dryRun: true,
      mode,
      executedCount: 0,
      readyCount: actionable.length,
      skippedCount: skipped.length,
      operations: actionable.map((i) => ({ sourcePath: i.sourcePath, targetPath: i.targetPath })),
      errors: []
    };
  }

  const completedOps = [];
  const errors = [];

  for (const item of actionable) {
    try {
      await fs.mkdir(path.dirname(item.targetPath), { recursive: true });
      if (mode === 'copy') {
        await fs.copyFile(item.sourcePath, item.targetPath, fsConstants.COPYFILE_EXCL);
      } else if (mode === 'hardlink') {
        await fs.link(item.sourcePath, item.targetPath);
      } else {
        await safeMoveFile(item.sourcePath, item.targetPath);
      }
      completedOps.push({
        sourcePath: item.sourcePath,
        targetPath: item.targetPath
      });
    } catch (err) {
      errors.push({
        sourcePath: item.sourcePath,
        targetPath: item.targetPath,
        error: err.message || String(err)
      });
    }
  }

  let batchId = null;
  if (completedOps.length > 0) {
    batchId = crypto.randomUUID();
    const history = await loadHistory();
    history.unshift({
      id: batchId,
      timestamp: new Date().toISOString(),
      mode,
      undone: false,
      count: completedOps.length,
      operations: completedOps
    });
    await saveHistory(history);
  }

  return {
    dryRun: false,
    batchId,
    mode,
    executedCount: completedOps.length,
    skippedCount: skipped.length,
    operations: completedOps,
    errors
  };
}

/**
 * Reverts a previously executed batch by ID (or the most recent non-undone batch if batchId is omitted)
 */
export async function undoHistoryBatch(batchId = null) {
  const history = await loadHistory();
  const entry = batchId
    ? history.find((h) => h.id === batchId)
    : history.find((h) => !h.undone);

  if (!entry) {
    throw new Error('Aucune opération à annuler dans l’historique.');
  }
  if (entry.undone) {
    throw new Error('Cette opération a déjà été annulée.');
  }

  const restored = [];
  const errors = [];

  // Undo in reverse order
  for (const op of [...entry.operations].reverse()) {
    try {
      if (entry.mode === 'copy' || entry.mode === 'hardlink') {
        // Only remove created copy/hardlink if the original source still exists
        if ((await pathExists(op.sourcePath)) && (await pathExists(op.targetPath))) {
          await fs.unlink(op.targetPath);
          restored.push(op);
        } else {
          errors.push({ ...op, error: 'Fichier source ou cible introuvable pour suppression sécurisée.' });
        }
      } else {
        if (!(await pathExists(op.targetPath))) {
          errors.push({ ...op, error: 'Le fichier renommé est introuvable.' });
          continue;
        }
        if (op.sourcePath.toLowerCase() !== op.targetPath.toLowerCase() && (await pathExists(op.sourcePath))) {
          errors.push({ ...op, error: 'Un fichier existe déjà à l’emplacement d’origine.' });
          continue;
        }
        await safeMoveFile(op.targetPath, op.sourcePath);
        restored.push(op);
      }
    } catch (err) {
      errors.push({ ...op, error: err.message || String(err) });
    }
  }

  if (restored.length > 0 && errors.length === 0) {
    entry.undone = true;
    entry.undoneAt = new Date().toISOString();
    await saveHistory(history);
  } else if (restored.length > 0) {
    entry.partiallyUndone = true;
    await saveHistory(history);
  }

  return {
    batchId: entry.id,
    mode: entry.mode,
    restoredCount: restored.length,
    errors
  };
}

/**
 * Computes SHA-256 & CRC32 (SFV-compatible) checksums for media files
 */
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export async function computeFileChecksum(filePath, algorithm = 'sha256') {
  return new Promise((resolve, reject) => {
    const stream = createReadStream(filePath);
    if (algorithm.toLowerCase() === 'crc32' || algorithm.toLowerCase() === 'sfv') {
      let crc = 0xFFFFFFFF;
      stream.on('data', (chunk) => {
        for (let i = 0; i < chunk.length; i++) {
          crc = CRC32_TABLE[(crc ^ chunk[i]) & 0xFF] ^ (crc >>> 8);
        }
      });
      stream.on('error', reject);
      stream.on('end', () => {
        const finalCrc = ((crc ^ 0xFFFFFFFF) >>> 0).toString(16).toUpperCase().padStart(8, '0');
        resolve(finalCrc);
      });
    } else {
      const hash = crypto.createHash(algorithm);
      stream.on('data', (chunk) => hash.update(chunk));
      stream.on('error', reject);
      stream.on('end', () => resolve(hash.digest('hex')));
    }
  });
}
