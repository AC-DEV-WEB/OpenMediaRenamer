import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { mkdtempSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

// Isolate test runs from user's real data/config.json and data/history.json
const TEST_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), 'omr-testdata-'));
process.env.OMR_DATA_DIR = TEST_DATA_DIR;

const { parseMediaFilename } = await import('../src/parser.js');
const { formatMediaTarget } = await import('../src/formatter.js');
const { DEFAULT_CONFIG } = await import('../src/config.js');
const {
  buildRenamePlan,
  computeFileChecksum,
  executeRenamePlan,
  scanMediaFiles,
  undoHistoryBatch
} = await import('../src/renamer.js');
const { createAppServer } = await import('../src/server.js');

after(async () => {
  await fs.rm(TEST_DATA_DIR, { recursive: true, force: true });
});

test('Parser extracts clean series, multi-episodes, anime, movies with numeric titles, and subtitles', () => {
  const ep = parseMediaFilename('D:\\Downloads\\Severance.S01E04.1080p.WEB-DL.DDP5.1.H.265-GRP.mkv');
  assert.equal(ep.type, 'episode');
  assert.equal(ep.queryTitle, 'Severance');
  assert.equal(ep.season, 1);
  assert.equal(ep.episode, 4);
  assert.equal(ep.vf, '1080p');
  assert.equal(ep.vc, 'HEVC');
  assert.equal(ep.source, 'WEB-DL');

  const multiEp = parseMediaFilename('D:\\Series\\Avatar.The.Last.Airbender.S03E20-E21.720p.BluRay.x264.mkv');
  assert.equal(multiEp.type, 'episode');
  assert.equal(multiEp.queryTitle, 'Avatar The Last Airbender');
  assert.equal(multiEp.season, 3);
  assert.equal(multiEp.episode, 20);
  assert.equal(multiEp.episodeEnd, 21);

  const numericMovie = parseMediaFilename('D:\\Films\\Blade.Runner.2049.2017.MULTi.2160p.UHD.BluRay.x265.mkv');
  assert.equal(numericMovie.type, 'movie');
  assert.equal(numericMovie.queryTitle, 'Blade Runner 2049');
  assert.equal(numericMovie.year, 2017);
  assert.equal(numericMovie.vf, '2160p');
  assert.equal(numericMovie.audioLang, 'MULTI');

  const yearTitleMovie = parseMediaFilename('D:\\Films\\1917.2019.1080p.BluRay.x264.mkv');
  assert.equal(yearTitleMovie.type, 'movie');
  assert.equal(yearTitleMovie.queryTitle, '1917');
  assert.equal(yearTitleMovie.year, 2019);

  const sub = parseMediaFilename('D:\\Films\\Dune.Part.Two.2024.1080p.WEB-DL.french.forced.srt');
  assert.equal(sub.type, 'movie');
  assert.equal(sub.mediaKind, 'subtitle');
  assert.equal(sub.queryTitle, 'Dune Part Two');
  assert.equal(sub.year, 2024);
  assert.equal(sub.subLang, '.fr.forced');

  const anime = parseMediaFilename('D:\\Anime\\[SubsPlease] Frieren - 12 [1080p] [A1B2C3D4].mkv');
  assert.equal(anime.type, 'anime');
  assert.equal(anime.queryTitle, 'Frieren');
  assert.equal(anime.season, 1);
  assert.equal(anime.episode, 12);

  const animeSxe = parseMediaFilename('D:\\Animes\\One.Piece.S01E05.VOSTFR.1080p.mkv');
  assert.equal(animeSxe.type, 'anime');
  assert.equal(animeSxe.episode, 5);
});

test('Default templates format Series ({n} - {sxe} - {t}), Anime ({n} - {e} - {t}), and Movie ({n} ({y}))', () => {
  assert.equal(DEFAULT_CONFIG.episodeTemplate, '{n} - {sxe} - {t}');
  assert.equal(DEFAULT_CONFIG.animeTemplate, '{n} - {e} - {t}');
  assert.equal(DEFAULT_CONFIG.movieTemplate, '{n} ({y})');

  const epParsed = parseMediaFilename('D:\\Series\\Severance.S01E04.1080p.mkv');
  const epOut = formatMediaTarget({
    parsed: epParsed,
    match: { title: 'Severance', season: 1, episode: 4, episodeTitle: 'The You You Are' },
    template: DEFAULT_CONFIG.episodeTemplate
  });
  assert.equal(epOut.targetName, 'Severance - 1x04 - The You You Are.mkv');

  const animeParsed = parseMediaFilename('D:\\Anime\\[SubsPlease] Frieren - 12 [1080p] [A1B2C3D4].mkv');
  const animeOut = formatMediaTarget({
    parsed: animeParsed,
    match: { title: 'Frieren', season: 1, episode: 12, episodeTitle: 'A Real Hero' },
    template: DEFAULT_CONFIG.animeTemplate
  });
  assert.equal(animeOut.targetName, 'Frieren - 12 - A Real Hero.mkv');

  const movieParsed = parseMediaFilename('D:\\Films\\Dune.Part.Two.2024.1080p.mkv');
  const movieOut = formatMediaTarget({
    parsed: movieParsed,
    match: { title: 'Dune: Part Two', year: 2024 },
    template: DEFAULT_CONFIG.movieTemplate
  });
  assert.equal(movieOut.targetName, 'Dune - Part Two (2024).mkv');
});

test('Formatter renders folder hierarchies, sanitizes Windows characters, and keeps subtitle suffixes', () => {
  const parsed = parseMediaFilename('D:\\Media\\The.Witcher.S01E01.1080p.HEVC.fr.srt');
  const match = {
    title: 'The Witcher: Origins',
    year: 2019,
    season: 1,
    episode: 1,
    episodeTitle: 'The End\'s Beginning: Part 1/2'
  };

  const out = formatMediaTarget({
    parsed,
    match,
    template: '{n} ({y})/Season {s00}/{n} - {s00e00} - {t} [{vf}]',
    baseDir: 'D:\\Library'
  });

  assert.equal(
    out.relativeDisplay,
    'The Witcher - Origins (2019)/Season 01/The Witcher - Origins - S01E01 - The End\'s Beginning - Part 1-2 [1080p].fr.srt'
  );
});

test('Batch scan, local match, conflict detection, execute rename, and 1-click undo rollback', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'omr-test-'));
  try {
    const vidPath = path.join(tmpDir, 'interstellar.2014.1080p.bluray.x264.mkv');
    const subPath = path.join(tmpDir, 'interstellar.2014.1080p.bluray.x264.fr.srt');
    await fs.writeFile(vidPath, 'dummy-video-data', 'utf8');
    await fs.writeFile(subPath, 'dummy-subtitle-data', 'utf8');

    const scanned = await scanMediaFiles([tmpDir]);
    assert.equal(scanned.length, 2);

    const crc = await computeFileChecksum(vidPath, 'crc32');
    assert.equal(crc.length, 8);

    const plan = await buildRenamePlan(scanned, DEFAULT_CONFIG, {
      provider: 'local',
      movieTemplate: '{n} ({y})/{n} ({y}) [{vf}]'
    });

    assert.equal(plan.length, 2);
    assert.equal(plan.every((p) => p.status === 'ready'), true);

    const execResult = await executeRenamePlan(plan, { mode: 'rename' });
    assert.equal(execResult.executedCount, 2);
    assert.ok(execResult.batchId);

    const expectedVid = path.join(tmpDir, 'Interstellar (2014)', 'Interstellar (2014) [1080p].mkv');
    const expectedSub = path.join(tmpDir, 'Interstellar (2014)', 'Interstellar (2014) [1080p].fr.srt');
    const statVid = await fs.stat(expectedVid);
    const statSub = await fs.stat(expectedSub);
    assert.ok(statVid.isFile());
    assert.ok(statSub.isFile());

    // Undo the batch and verify original filenames are restored
    const undoRes = await undoHistoryBatch(execResult.batchId);
    assert.equal(undoRes.restoredCount, 2);
    assert.equal(undoRes.errors.length, 0);

    const restoredVid = await fs.stat(vidPath);
    const restoredSub = await fs.stat(subPath);
    assert.ok(restoredVid.isFile());
    assert.ok(restoredSub.isFile());
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('HTTP Server serves UI, taskbar icons, and persists TMDB v3 API key across partial updates', async () => {
  const server = createAppServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const htmlRes = await fetch(`${baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.ok(html.includes('OpenMediaRenamer'));
    assert.ok(html.includes('/favicon.ico'));
    assert.ok(html.includes('/manifest.webmanifest'));

    // Verify taskbar icon assets (.ico, .png, .svg, .webmanifest)
    const icoRes = await fetch(`${baseUrl}/favicon.ico`);
    assert.equal(icoRes.status, 200);
    assert.equal(icoRes.headers.get('content-type'), 'image/x-icon');
    const icoBytes = Buffer.from(await icoRes.arrayBuffer());
    assert.equal(icoBytes.readUInt16LE(2), 1); // Valid ICO magic type = 1

    const pngRes = await fetch(`${baseUrl}/icon-192.png`);
    assert.equal(pngRes.status, 200);
    assert.equal(pngRes.headers.get('content-type'), 'image/png');

    const manifestRes = await fetch(`${baseUrl}/manifest.webmanifest`);
    assert.equal(manifestRes.status, 200);

    // Save a TMDB v3 API key and ensure partial template saves never overwrite it
    const sampleTmdbV3 = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
    const saveKeyRes = await fetch(`${baseUrl}/api/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tmdbApiKey: sampleTmdbV3 })
    });
    assert.equal(saveKeyRes.status, 200);

    // Simulate template auto-save (without tmdbApiKey in payload)
    const partialRes = await fetch(`${baseUrl}/api/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ episodeTemplate: '{n} - {sxe} - {t}' })
    });
    assert.equal(partialRes.status, 200);

    // Reload config and verify TMDB v3 API key is still intact
    const cfgRes = await fetch(`${baseUrl}/api/config`);
    assert.equal(cfgRes.status, 200);
    const cfgJson = await cfgRes.json();
    assert.equal(cfgJson.config.tmdbApiKey, sampleTmdbV3);
    assert.equal(cfgJson.config.language, 'fr-FR');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Lifecycle stream triggers automatic server shutdown callback when app window closes', async () => {
  let closedCallbackFired = false;
  const server = createAppServer({
    onAllWindowsClosed: () => {
      closedCallbackFired = true;
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    const controller = new AbortController();
    const res = await fetch(`http://127.0.0.1:${port}/api/lifecycle`, {
      signal: controller.signal
    });
    assert.equal(res.status, 200);

    // Simulate closing the desktop app window
    controller.abort();

    // Wait for the 2.2s grace period to trigger onAllWindowsClosed
    await new Promise((resolve) => setTimeout(resolve, 2450));
    assert.equal(closedCallbackFired, true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
