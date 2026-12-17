import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');
export const DATA_DIR = process.env.OMR_DATA_DIR
  ? path.resolve(process.env.OMR_DATA_DIR)
  : path.join(ROOT_DIR, 'data');
export const CONFIG_PATH = path.join(DATA_DIR, 'config.json');
export const CACHE_PATH = path.join(DATA_DIR, 'cache.json');
export const HISTORY_PATH = path.join(DATA_DIR, 'history.json');

const IS_CUSTOM_DATA_DIR = Boolean(process.env.OMR_DATA_DIR);
const USER_BACKUP_DIR = path.join(os.homedir(), '.open-media-renamer');
const USER_BACKUP_CONFIG_PATH = path.join(USER_BACKUP_DIR, 'config.json');

export const FORMAT_PRESETS = {
  default_user: {
    id: 'default_user',
    label: 'Standard ({sxe} Série / {e} Animé / Film)',
    episodeTemplate: '{n} - {sxe} - {t}',
    animeTemplate: '{n} - {e} - {t}',
    movieTemplate: '{n} ({y})'
  },
  plex: {
    id: 'plex',
    label: 'Plex / Jellyfin (Arborescence dossiers)',
    episodeTemplate: '{n} ({y})/Season {s00}/{n} - {sxe} - {t}',
    animeTemplate: '{n} ({y})/{n} - {e} - {t}',
    movieTemplate: '{n} ({y})/{n} ({y})'
  },
  s00e00: {
    id: 's00e00',
    label: 'Classique S01E01 / E01',
    episodeTemplate: '{n} - {s00e00} - {t}',
    animeTemplate: '{n} - {e00} - {t}',
    movieTemplate: '{n} ({y})'
  },
  tech: {
    id: 'tech',
    label: 'Complet + Qualité vidéo',
    episodeTemplate: '{n} - {sxe} - {t} [{vf} {vc}]',
    animeTemplate: '{n} - {e} - {t} [{vf} {vc}]',
    movieTemplate: '{n} ({y}) [{vf} {vc}]'
  }
};

export const DEFAULT_CONFIG = {
  language: 'fr-FR',
  country: 'FR',
  tmdbApiKey: '',
  omdbApiKey: '',
  preferredTvProvider: 'auto',     // 'auto' | 'tmdb' | 'tvmaze' | 'jikan' | 'local'
  preferredMovieProvider: 'auto',  // 'auto' | 'tmdb' | 'itunes' | 'omdb' | 'local'
  episodeTemplate: '{n} - {sxe} - {t}',
  animeTemplate: '{n} - {e} - {t}',
  movieTemplate: '{n} ({y})',
  outputDirectory: '',             // Empty = rename relative to each file's current folder
  actionMode: 'rename',            // 'rename' | 'copy' | 'hardlink'
  includeSubtitles: true,
  cleanEmptyFolders: false,
  port: 4580
};

export async function ensureDataDir() {
  await fs.mkdir(DATA_DIR, { recursive: true });
}

async function readJsonSafe(filePath) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function writeJsonAtomic(filePath, obj) {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  const tmpPath = `${filePath}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(obj, null, 2), 'utf8');
  await fs.rename(tmpPath, filePath);
}

export async function loadConfig() {
  await ensureDataDir();
  const localCfg = await readJsonSafe(CONFIG_PATH);
  const backupCfg = IS_CUSTOM_DATA_DIR ? null : await readJsonSafe(USER_BACKUP_CONFIG_PATH);

  const merged = {
    ...DEFAULT_CONFIG,
    ...(backupCfg || {}),
    ...(localCfg || {})
  };

  // Preserve saved API keys from user profile backup if local data/config.json was reset
  if (!merged.tmdbApiKey && backupCfg?.tmdbApiKey && localCfg?.tmdbKeyExplicitlyCleared !== true) {
    merged.tmdbApiKey = backupCfg.tmdbApiKey;
  }
  if (!merged.omdbApiKey && backupCfg?.omdbApiKey && localCfg?.omdbKeyExplicitlyCleared !== true) {
    merged.omdbApiKey = backupCfg.omdbApiKey;
  }

  return merged;
}

// Serialized save queue prevents concurrent requests from racing on config.json
let saveChain = Promise.resolve();

export function saveConfig(partial) {
  const nextOp = saveChain.then(async () => {
    const current = await loadConfig();
    const cleanPartial = { ...partial };

    // Track explicit clearing vs omitted fields so partial updates never wipe tmdbApiKey
    if (Object.prototype.hasOwnProperty.call(cleanPartial, 'tmdbApiKey')) {
      cleanPartial.tmdbApiKey = String(cleanPartial.tmdbApiKey ?? '').trim();
      cleanPartial.tmdbKeyExplicitlyCleared = cleanPartial.tmdbApiKey === '';
    }
    if (Object.prototype.hasOwnProperty.call(cleanPartial, 'omdbApiKey')) {
      cleanPartial.omdbApiKey = String(cleanPartial.omdbApiKey ?? '').trim();
      cleanPartial.omdbKeyExplicitlyCleared = cleanPartial.omdbApiKey === '';
    }

    const updated = { ...current, ...cleanPartial };
    await writeJsonAtomic(CONFIG_PATH, updated);

    if (!IS_CUSTOM_DATA_DIR) {
      try {
        await writeJsonAtomic(USER_BACKUP_CONFIG_PATH, updated);
      } catch {
        // Ignore if home directory is read-only / sandboxed
      }
    }

    return updated;
  });

  saveChain = nextOp.catch(() => {});
  return nextOp;
}
