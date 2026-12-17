import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { DATA_DIR, FORMAT_PRESETS, ROOT_DIR, loadConfig, saveConfig } from './config.js';
import { isSupportedMediaFile, parseMediaFilename } from './parser.js';
import { formatMediaTarget } from './formatter.js';
import { resolveMediaMetadata } from './providers.js';
import {
  buildRenamePlan,
  computeFileChecksum,
  executeRenamePlan,
  loadHistory,
  reformatPlanItems,
  scanMediaFiles,
  undoHistoryBatch,
  validatePlanTargets
} from './renamer.js';

const execFileAsync = promisify(execFile);
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 10 * 1024 * 1024) {
      throw new Error('Payload too large');
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

async function listAvailableDrives() {
  if (process.platform !== 'win32') {
    return [{ path: '/', label: 'Racine (/)' }, { path: os.homedir(), label: 'Dossier personnel' }];
  }
  const drives = [];
  for (let code = 67; code <= 90; code++) { // C..Z
    const letter = String.fromCharCode(code);
    const drivePath = `${letter}:\\`;
    try {
      await fs.access(drivePath);
      drives.push({ path: drivePath, label: `Disque (${letter}:)` });
    } catch {
      // Drive not mounted
    }
  }
  return [
    { path: os.homedir(), label: 'Dossier utilisateur' },
    ...drives
  ];
}

async function openNativeWindowsDialog(kind = 'folder') {
  if (process.platform !== 'win32') {
    throw new Error('Sélecteur natif disponible uniquement sous Windows.');
  }

  const psScript = kind === 'files'
    ? `
      Add-Type -AssemblyName System.Windows.Forms
      $dlg = New-Object System.Windows.Forms.OpenFileDialog
      $dlg.Multiselect = $true
      $dlg.Title = 'Sélectionner des fichiers multimédias'
      $dlg.Filter = 'Fichiers Média (*.mkv;*.mp4;*.avi;*.mov;*.wmv;*.ts;*.webm;*.srt;*.ass;*.vtt)|*.mkv;*.mp4;*.avi;*.mov;*.m4v;*.wmv;*.ts;*.webm;*.srt;*.ass;*.ssa;*.sub;*.vtt|Tous les fichiers (*.*)|*.*'
      $owner = New-Object System.Windows.Forms.Form
      $owner.TopMost = $true
      if ($dlg.ShowDialog($owner) -eq 'OK') {
        $dlg.FileNames | ConvertTo-Json -Compress
      } else {
        '[]'
      }
    `
    : `
      Add-Type -AssemblyName System.Windows.Forms
      $dlg = New-Object System.Windows.Forms.FolderBrowserDialog
      $dlg.Description = 'Sélectionner un dossier contenant des médias'
      $dlg.ShowNewFolderButton = $true
      $owner = New-Object System.Windows.Forms.Form
      $owner.TopMost = $true
      if ($dlg.ShowDialog($owner) -eq 'OK') {
        ConvertTo-Json -Compress @($dlg.SelectedPath)
      } else {
        '[]'
      }
    `;

  const { stdout } = await execFileAsync('powershell.exe', [
    '-NoProfile',
    '-STA',
    '-Command',
    `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ${psScript}`
  ], { timeout: 120000 });

  const trimmed = stdout.trim();
  if (!trimmed) return [];
  const parsed = JSON.parse(trimmed);
  return Array.isArray(parsed) ? parsed : [parsed];
}

function applyWindowsTaskbarIcon() {
  if (process.platform !== 'win32') return;
  const icoPath = path.join(PUBLIC_DIR, 'favicon.ico').replace(/'/g, "''");
  const ps = `
    Add-Type -AssemblyName System.Drawing
    Add-Type @"
    using System;
    using System.Runtime.InteropServices;
    public class WinIconHelper {
      [DllImport("user32.dll", CharSet = CharSet.Auto)]
      public static extern IntPtr SendMessage(IntPtr hWnd, int Msg, int wParam, IntPtr lParam);
    }
"@
    $ico = New-Object System.Drawing.Icon('${icoPath}')
    for ($attempt = 0; $attempt -lt 15; $attempt++) {
      $procs = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -like '*OpenMediaRenamer*' }
      $styledBrowser = $false
      foreach ($p in $procs) {
        [WinIconHelper]::SendMessage($p.MainWindowHandle, 0x0080, 0, $ico.Handle) | Out-Null
        [WinIconHelper]::SendMessage($p.MainWindowHandle, 0x0080, 1, $ico.Handle) | Out-Null
        if ($p.ProcessName -match 'msedge|chrome') {
          $styledBrowser = $true
        }
      }
      if ($styledBrowser) { break }
      Start-Sleep -Milliseconds 400
    }
  `;
  const helper = spawn('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-STA', '-Command', ps], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true
  });
  helper.unref();
}

function openDesktopAppWindow(url) {
  if (process.platform === 'win32') {
    const profileDir = path.join(DATA_DIR, 'window-profile');
    const browserCandidates = [
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
    ];
    (async () => {
      let chosenBin = null;
      for (const candidate of browserCandidates) {
        try {
          await fs.access(candidate);
          chosenBin = candidate;
          break;
        } catch {
          // Try next browser
        }
      }
      if (chosenBin) {
        await fs.mkdir(profileDir, { recursive: true });
        const child = spawn(chosenBin, [
          `--user-data-dir=${profileDir}`,
          `--app=${url}`,
          '--window-size=1360,860',
          '--no-first-run',
          '--no-default-browser-check'
        ], {
          detached: true,
          stdio: 'ignore'
        });
        child.unref();
        applyWindowsTaskbarIcon();
      } else {
        const child = spawn('cmd.exe', ['/c', 'start', '', url], {
          detached: true,
          stdio: 'ignore'
        });
        child.unref();
      }
    })();
  }
}

export function createAppServer({ onAllWindowsClosed = null } = {}) {
  let activeLifecycleClients = 0;
  let shutdownTimer = null;

  return http.createServer(async (req, res) => {
    try {
      const parsedUrl = new URL(req.url, 'http://127.0.0.1');
      const pathname = parsedUrl.pathname;

      // SSE Lifecycle stream: detects instantly when the app window is closed
      if (pathname === '/api/lifecycle' && req.method === 'GET') {
        if (shutdownTimer) {
          clearTimeout(shutdownTimer);
          shutdownTimer = null;
        }
        activeLifecycleClients++;

        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          'Connection': 'keep-alive'
        });
        res.write('data: connected\n\n');

        const keepAlive = setInterval(() => {
          try {
            res.write(': ping\n\n');
          } catch {
            // Socket closed
          }
        }, 15000);
        if (typeof keepAlive.unref === 'function') keepAlive.unref();

        req.on('close', () => {
          clearInterval(keepAlive);
          activeLifecycleClients = Math.max(0, activeLifecycleClients - 1);
          if (activeLifecycleClients === 0 && typeof onAllWindowsClosed === 'function') {
            // 2.2s grace period allows F5 page refresh without shutting down the server
            shutdownTimer = setTimeout(() => {
              if (activeLifecycleClients === 0) {
                onAllWindowsClosed();
              }
            }, 2200);
          }
        });
        return;
      }

      // API Routes
      if (pathname === '/api/config' && req.method === 'GET') {
        const config = await loadConfig();
        return sendJson(res, 200, { config, presets: FORMAT_PRESETS });
      }

      if (pathname === '/api/config' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const config = await saveConfig(body);
        return sendJson(res, 200, { config });
      }

      if (pathname === '/api/fs/drives' && req.method === 'GET') {
        const drives = await listAvailableDrives();
        return sendJson(res, 200, { drives, homeDir: os.homedir(), cwd: ROOT_DIR });
      }

      if (pathname === '/api/fs/list' && req.method === 'GET') {
        const target = parsedUrl.searchParams.get('path') || os.homedir();
        const resolved = path.resolve(target);
        const config = await loadConfig();
        const entries = await fs.readdir(resolved, { withFileTypes: true });

        const folders = [];
        const files = [];
        for (const e of entries) {
          if (e.name.startsWith('.')) continue;
          const full = path.join(resolved, e.name);
          if (e.isDirectory()) {
            folders.push({ name: e.name, path: full, kind: 'directory' });
          } else if (e.isFile() && isSupportedMediaFile(full, config.includeSubtitles)) {
            files.push({ name: e.name, path: full, kind: 'file' });
          }
        }

        const parentPath = path.dirname(resolved) !== resolved ? path.dirname(resolved) : null;
        return sendJson(res, 200, {
          currentPath: resolved,
          parentPath,
          folders: folders.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })),
          files: files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
        });
      }

      if (pathname === '/api/fs/pick' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const selected = await openNativeWindowsDialog(body.kind || 'folder');
        return sendJson(res, 200, { paths: selected });
      }

      if (pathname === '/api/scan' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const config = await loadConfig();
        const files = await scanMediaFiles(body.paths || [], {
          includeSubtitles: body.includeSubtitles ?? config.includeSubtitles
        });
        const items = files.map((fp) => {
          const parsed = parseMediaFilename(fp);
          return {
            sourcePath: fp,
            sourceName: path.basename(fp),
            sourceDir: path.dirname(fp),
            parsed
          };
        });
        return sendJson(res, 200, { files, items });
      }

      if (pathname === '/api/match' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const config = await loadConfig();
        const items = await buildRenamePlan(body.files || [], config, {
          episodeTemplate: body.episodeTemplate,
          animeTemplate: body.animeTemplate,
          movieTemplate: body.movieTemplate,
          outputDirectory: body.outputDirectory,
          forceType: body.forceType || null,
          provider: body.provider || null
        });
        return sendJson(res, 200, { items });
      }

      if (pathname === '/api/rematch-item' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const config = await loadConfig();
        const item = body.item;
        if (!item?.sourcePath) {
          return sendJson(res, 400, { error: 'Élément invalide.' });
        }

        const baseParsed = item.parsed || parseMediaFilename(item.sourcePath);
        const updatedParsed = {
          ...baseParsed,
          type: body.forceType || baseParsed.type,
          queryTitle: body.queryTitle !== undefined ? body.queryTitle : baseParsed.queryTitle,
          season: body.season !== undefined && body.season !== '' ? Number(body.season) : baseParsed.season,
          episode: body.episode !== undefined && body.episode !== '' ? Number(body.episode) : baseParsed.episode,
          year: body.year !== undefined && body.year !== '' ? Number(body.year) : baseParsed.year
        };

        const match = await resolveMediaMetadata(updatedParsed, config, {
          provider: body.provider || null,
          providerId: body.providerId || null,
          queryTitle: updatedParsed.queryTitle,
          forceType: updatedParsed.type
        });

        const template = updatedParsed.type === 'anime'
          ? (body.animeTemplate || config.animeTemplate || body.episodeTemplate || config.episodeTemplate)
          : updatedParsed.type === 'episode'
            ? (body.episodeTemplate || config.episodeTemplate)
            : (body.movieTemplate || config.movieTemplate);

        const formatted = formatMediaTarget({
          parsed: updatedParsed,
          match,
          template,
          baseDir: body.outputDirectory !== undefined ? body.outputDirectory : config.outputDirectory
        });

        const updatedItem = {
          ...item,
          manualTargetPath: null,
          parsed: updatedParsed,
          match,
          targetPath: formatted.targetPath,
          targetName: formatted.targetName,
          relativeDisplay: formatted.relativeDisplay
        };

        return sendJson(res, 200, { item: updatedItem });
      }

      if (pathname === '/api/reformat' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const config = await loadConfig();
        const items = await reformatPlanItems(body.items || [], config, {
          episodeTemplate: body.episodeTemplate,
          animeTemplate: body.animeTemplate,
          movieTemplate: body.movieTemplate,
          outputDirectory: body.outputDirectory
        });
        return sendJson(res, 200, { items });
      }

      if (pathname === '/api/validate' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const items = await validatePlanTargets(body.items || []);
        return sendJson(res, 200, { items });
      }

      if (pathname === '/api/execute' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const config = await loadConfig();
        const result = await executeRenamePlan(body.items || [], {
          mode: body.mode || config.actionMode || 'rename',
          dryRun: Boolean(body.dryRun)
        });
        return sendJson(res, 200, result);
      }

      if (pathname === '/api/history' && req.method === 'GET') {
        const history = await loadHistory();
        return sendJson(res, 200, { history });
      }

      if (pathname === '/api/undo' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const result = await undoHistoryBatch(body.batchId || null);
        return sendJson(res, 200, result);
      }

      if (pathname === '/api/checksum' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const algo = body.algorithm || 'crc32';
        const files = body.files || [];
        const results = [];
        for (const fp of files) {
          const sum = await computeFileChecksum(fp, algo);
          results.push({
            filePath: fp,
            fileName: path.basename(fp),
            algorithm: algo.toUpperCase(),
            checksum: sum
          });
        }
        return sendJson(res, 200, { results });
      }

      // Static frontend files
      const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      const safePath = path.resolve(PUBLIC_DIR, relPath);
      if (!safePath.startsWith(PUBLIC_DIR)) {
        res.writeHead(403);
        return res.end('Forbidden');
      }

      const content = await fs.readFile(safePath);
      const ext = path.extname(safePath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'no-store'
      });
      res.end(content);
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        sendJson(res, 404, { error: 'Ressource introuvable.' });
      } else {
        sendJson(res, 500, { error: err?.message || 'Erreur interne du serveur.' });
      }
    }
  });
}

// Direct startup when executed as main entry
const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(path.join(ROOT_DIR, 'src', 'server.js'));
if (isMain) {
  const config = await loadConfig();
  const port = Number(process.env.PORT || config.port || 4580);
  const isAppMode = process.argv.includes('--open-app');
  const url = `http://127.0.0.1:${port}`;

  let startupTimeout = null;
  const server = createAppServer({
    onAllWindowsClosed: isAppMode
      ? () => {
          console.log('Fenêtre fermée — arrêt automatique du serveur OpenMediaRenamer.');
          server.close(() => process.exit(0));
          setTimeout(() => process.exit(0), 500).unref();
        }
      : null
  });

  server.on('error', (err) => {
    if (err && err.code === 'EADDRINUSE' && isAppMode) {
      // Server already running on this port: just open the app window and exit this launcher instance
      openDesktopAppWindow(url);
      setTimeout(() => process.exit(0), 1500);
      return;
    }
    console.error('Erreur serveur :', err.message || err);
    process.exit(1);
  });

  server.listen(port, '127.0.0.1', () => {
    console.log(`\n====================================================`);
    console.log(`  OpenMediaRenamer démarré sur : ${url}`);
    if (!isAppMode) {
      console.log(`  Appuyez sur Ctrl+C pour arrêter l'application.`);
    }
    console.log(`====================================================\n`);

    if (isAppMode) {
      openDesktopAppWindow(url);
      // Safety fallback if the browser window never connects within 45s
      startupTimeout = setTimeout(() => {}, 45000);
      if (typeof startupTimeout.unref === 'function') startupTimeout.unref();
    }
  });
}
