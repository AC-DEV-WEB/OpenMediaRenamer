const state = {
  files: [],       // Raw scanned items before/during match
  planItems: [],   // Matched & formatted plan items
  matched: false,
  config: {},
  lastHashes: [],
  activeRematchIndex: null,
  browserCurrentPath: ''
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function setStatus(msg, rightText = null) {
  $('#status-message').textContent = msg;
  if (rightText !== null) {
    $('#status-right').textContent = rightText;
  }
}

async function api(url, method = 'GET', body = null) {
  const opts = { method, headers: {} };
  if (body !== null) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(url, opts);
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || `Erreur HTTP ${res.status}`);
  }
  return data;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/* Tab Switching */
$$('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    $$('.tab-btn').forEach((b) => b.classList.remove('active'));
    $$('.tab-view').forEach((v) => v.classList.remove('active'));
    btn.classList.add('active');
    $(`#tab-${btn.dataset.tab}`).classList.add('active');
    if (btn.dataset.tab === 'history') {
      refreshHistory();
    }
  });
});

/* Synchronized Split-Pane Scrolling */
const leftPane = $('#pane-left-list');
const rightPane = $('#pane-right-list');
let syncingScroll = false;

leftPane.addEventListener('scroll', () => {
  if (syncingScroll) return;
  syncingScroll = true;
  rightPane.scrollTop = leftPane.scrollTop;
  requestAnimationFrame(() => { syncingScroll = false; });
});

rightPane.addEventListener('scroll', () => {
  if (syncingScroll) return;
  syncingScroll = true;
  leftPane.scrollTop = rightPane.scrollTop;
  requestAnimationFrame(() => { syncingScroll = false; });
});

/* Render Dual Panes */
function renderWorkspace() {
  const sourceList = state.matched ? state.planItems : state.files;
  $('#badge-source-count').textContent = `${sourceList.length} fichier${sourceList.length > 1 ? 's' : ''}`;

  if (sourceList.length === 0) {
    leftPane.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">🎞️</div>
        <h3>Aucun média chargé</h3>
        <p>Cliquez sur <strong>+ Dossier</strong>, <strong>Explorateur</strong> ou collez un chemin ci-dessus pour charger vos vidéos et sous-titres.</p>
      </div>`;
    rightPane.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">✨</div>
        <h3>En attente d'identification</h3>
        <p>Chargez vos fichiers puis cliquez sur <strong>Identifier (Match)</strong> pour générer les nouveaux noms normalisés.</p>
      </div>`;
    $('#badge-ready').textContent = '0 prêt';
    $('#badge-conflict').classList.add('hidden');
    $('#ready-count').textContent = '0';
    $('#btn-execute').disabled = true;
    return;
  }

  // Left Pane HTML
  leftPane.innerHTML = sourceList.map((item, idx) => {
    const p = item.parsed || {};
    const icon = p.mediaKind === 'subtitle' ? '💬' : p.mediaKind === 'companion' ? '📄' : '🎬';
    const typeLabel = p.type === 'anime'
      ? `Animé${p.episode !== null ? ` Ép. ${p.episode}` : ''}`
      : p.type === 'episode'
        ? `Série${p.season !== null && p.episode !== null ? ` ${p.season}x${String(p.episode).padStart(2, '0')}` : ''}`
        : `Film${p.year ? ` (${p.year})` : ''}`;

    const tags = [typeLabel, p.vf, p.vc, p.subLang].filter(Boolean);

    return `
      <div class="item-row">
        <div class="item-main">
          <span class="item-icon">${icon}</span>
          <div class="item-texts">
            <div class="item-title" title="${escapeHtml(item.sourcePath)}">${escapeHtml(item.sourceName)}</div>
            <div class="item-sub">
              ${tags.map((t) => `<span class="mini-tag">${escapeHtml(t)}</span>`).join('')}
              <span title="${escapeHtml(item.sourceDir)}">${escapeHtml(item.sourceDir)}</span>
            </div>
          </div>
        </div>
        <div class="item-actions">
          <button class="icon-btn btn-remove-row" data-idx="${idx}" title="Retirer de la liste">✕</button>
        </div>
      </div>
    `;
  }).join('');

  $$('.btn-remove-row').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.idx);
      if (state.matched) {
        state.planItems.splice(idx, 1);
        state.files = state.planItems.map((x) => ({
          sourcePath: x.sourcePath,
          sourceName: x.sourceName,
          sourceDir: x.sourceDir,
          parsed: x.parsed
        }));
      } else {
        state.files.splice(idx, 1);
      }
      renderWorkspace();
    });
  });

  if (!state.matched) {
    rightPane.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">🔍</div>
        <h3>${sourceList.length} fichier(s) prêt(s) à être identifié(s)</h3>
        <p>Cliquez sur <strong>Identifier (Match)</strong> dans la barre d'outils pour interroger les bases de métadonnées et prévisualiser le renommage.</p>
      </div>`;
    $('#badge-ready').textContent = '0 prêt';
    $('#badge-conflict').classList.add('hidden');
    $('#ready-count').textContent = '0';
    $('#btn-execute').disabled = true;
    return;
  }

  // Right Pane HTML (Matched preview)
  let readyCount = 0;
  let conflictCount = 0;

  rightPane.innerHTML = state.planItems.map((item, idx) => {
    if (item.status === 'ready') readyCount++;
    if (item.status === 'conflict') conflictCount++;

    const parts = (item.relativeDisplay || item.targetName).split('/');
    const filePart = parts.pop();
    const folderPrefix = parts.length > 0 ? parts.join('/') + '/' : '';

    const confPct = Math.round((item.match?.confidence || 0) * 100);
    const statusBadge = item.status === 'ready'
      ? `<span class="badge badge-success">Prêt</span>`
      : item.status === 'unchanged'
        ? `<span class="badge">Déjà nommé</span>`
        : `<span class="badge badge-danger" title="${escapeHtml(item.statusReason)}">Conflit</span>`;

    return `
      <div class="item-row ${item.status}">
        <div class="item-main">
          <span class="item-icon">${item.status === 'conflict' ? '⚠️' : item.status === 'unchanged' ? '✓' : '➡️'}</span>
          <div class="item-texts">
            <div class="item-title" title="${escapeHtml(item.targetPath)}">
              ${folderPrefix ? `<span class="folder-prefix">${escapeHtml(folderPrefix)}</span>` : ''}${escapeHtml(filePart)}
            </div>
            <div class="item-sub">
              <span class="mini-tag provider">${escapeHtml(item.match?.provider || 'Manuel')} (${confPct}%)</span>
              ${item.statusReason ? `<span>${escapeHtml(item.statusReason)}</span>` : `<span>${escapeHtml(item.match?.title || '')}${item.match?.year ? ` (${item.match.year})` : ''}</span>`}
            </div>
          </div>
        </div>
        <div class="item-actions">
          ${statusBadge}
          <button class="icon-btn btn-edit-match" data-idx="${idx}" title="Changer de correspondance ou modifier le nom">✎ Éditer</button>
        </div>
      </div>
    `;
  }).join('');

  $$('.btn-edit-match').forEach((btn) => {
    btn.addEventListener('click', () => openRematchModal(Number(btn.dataset.idx)));
  });

  $('#badge-ready').textContent = `${readyCount} prêt${readyCount > 1 ? 's' : ''}`;
  const conflictEl = $('#badge-conflict');
  if (conflictCount > 0) {
    conflictEl.textContent = `${conflictCount} conflit${conflictCount > 1 ? 's' : ''}`;
    conflictEl.classList.remove('hidden');
  } else {
    conflictEl.classList.add('hidden');
  }

  $('#ready-count').textContent = String(readyCount);
  $('#btn-execute').disabled = readyCount === 0;
}

/* Add paths & scan */
async function addPathsToWorkspace(paths) {
  if (!paths || paths.length === 0) return;
  try {
    setStatus('Analyse des fichiers multimédias en cours...');
    const data = await api('/api/scan', 'POST', { paths });
    const existingSet = new Set(state.files.map((f) => f.sourcePath.toLowerCase()));
    let added = 0;
    for (const item of data.items) {
      if (!existingSet.has(item.sourcePath.toLowerCase())) {
        state.files.push(item);
        existingSet.add(item.sourcePath.toLowerCase());
        added++;
      }
    }
    state.matched = false;
    state.planItems = [];
    renderWorkspace();
    setStatus(`${added} fichier(s) ajouté(s) (${state.files.length} au total). Cliquez sur "Identifier (Match)" pour continuer.`);
  } catch (err) {
    setStatus(`Erreur lors du scan : ${err.message}`);
  }
}

/* Native Picker Buttons (with automatic fallback to built-in Explorer modal) */
$('#btn-pick-folder').addEventListener('click', async () => {
  try {
    setStatus('Ouverture du sélecteur de dossier Windows...');
    const res = await api('/api/fs/pick', 'POST', { kind: 'folder' });
    if (res.paths?.length) {
      await addPathsToWorkspace(res.paths);
    } else {
      setStatus('Sélection annulée.');
    }
  } catch {
    openBrowserModal();
  }
});

$('#btn-pick-files').addEventListener('click', async () => {
  try {
    setStatus('Ouverture du sélecteur de fichiers Windows...');
    const res = await api('/api/fs/pick', 'POST', { kind: 'files' });
    if (res.paths?.length) {
      await addPathsToWorkspace(res.paths);
    } else {
      setStatus('Sélection annulée.');
    }
  } catch {
    openBrowserModal();
  }
});

$('#btn-clear-list').addEventListener('click', () => {
  state.files = [];
  state.planItems = [];
  state.matched = false;
  renderWorkspace();
  setStatus('Liste vidée.');
});

$('#btn-add-path').addEventListener('click', async () => {
  const val = $('#input-quick-path').value.trim();
  if (!val) return;
  await addPathsToWorkspace([val]);
  $('#input-quick-path').value = '';
});

$('#input-quick-path').addEventListener('keydown', async (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    $('#btn-add-path').click();
  }
});

/* Match Metadata */
$('#btn-match').addEventListener('click', async () => {
  const filePaths = (state.matched ? state.planItems : state.files).map((f) => f.sourcePath);
  if (filePaths.length === 0) {
    setStatus('Ajoutez d’abord des fichiers ou un dossier avant de lancer l’identification.');
    return;
  }

  try {
    $('#btn-match').disabled = true;
    setStatus(`Identification des métadonnées pour ${filePaths.length} fichier(s)...`);
    const data = await api('/api/match', 'POST', {
      files: filePaths,
      episodeTemplate: $('#input-ep-template').value.trim(),
      animeTemplate: $('#input-anime-template').value.trim(),
      movieTemplate: $('#input-movie-template').value.trim(),
      outputDirectory: $('#input-output-dir').value.trim(),
      provider: $('#select-provider').value || null,
      forceType: $('#select-force-type').value || null
    });
    state.planItems = data.items;
    state.matched = true;
    renderWorkspace();
    setStatus(`Identification terminée : vérifiez l'aperçu à droite puis cliquez sur "Renommer".`);
  } catch (err) {
    setStatus(`Erreur lors de l'identification : ${err.message}`);
  } finally {
    $('#btn-match').disabled = false;
  }
});

/* Live Reformat & Auto-Save Templates on Preset / Template Change */
let reformatTimer = null;
let autoSaveTimer = null;

function scheduleTemplateSave() {
  clearTimeout(autoSaveTimer);
  autoSaveTimer = setTimeout(async () => {
    try {
      await api('/api/config', 'POST', {
        episodeTemplate: $('#input-ep-template').value.trim(),
        animeTemplate: $('#input-anime-template').value.trim(),
        movieTemplate: $('#input-movie-template').value.trim(),
        outputDirectory: $('#input-output-dir').value.trim()
      });
    } catch {
      // Ignore silent auto-save errors
    }
  }, 600);
}

function triggerLiveReformat() {
  scheduleTemplateSave();
  if (!state.matched || state.planItems.length === 0) return;
  clearTimeout(reformatTimer);
  reformatTimer = setTimeout(async () => {
    try {
      const data = await api('/api/reformat', 'POST', {
        items: state.planItems,
        episodeTemplate: $('#input-ep-template').value.trim(),
        animeTemplate: $('#input-anime-template').value.trim(),
        movieTemplate: $('#input-movie-template').value.trim(),
        outputDirectory: $('#input-output-dir').value.trim()
      });
      state.planItems = data.items;
      renderWorkspace();
    } catch (err) {
      setStatus(`Erreur de formatage : ${err.message}`);
    }
  }, 220);
}

$('#select-preset').addEventListener('change', (e) => {
  const val = e.target.value;
  if (val === 'default_user') {
    $('#input-ep-template').value = '{n} - {sxe} - {t}';
    $('#input-anime-template').value = '{n} - {e} - {t}';
    $('#input-movie-template').value = '{n} ({y})';
  } else if (val === 'plex') {
    $('#input-ep-template').value = '{n} ({y})/Season {s00}/{n} - {sxe} - {t}';
    $('#input-anime-template').value = '{n} ({y})/{n} - {e} - {t}';
    $('#input-movie-template').value = '{n} ({y})/{n} ({y})';
  } else if (val === 's00e00') {
    $('#input-ep-template').value = '{n} - {s00e00} - {t}';
    $('#input-anime-template').value = '{n} - {e00} - {t}';
    $('#input-movie-template').value = '{n} ({y})';
  } else if (val === 'tech') {
    $('#input-ep-template').value = '{n} - {sxe} - {t} [{vf} {vc}]';
    $('#input-anime-template').value = '{n} - {e} - {t} [{vf} {vc}]';
    $('#input-movie-template').value = '{n} ({y}) [{vf} {vc}]';
  }
  triggerLiveReformat();
});

['#input-ep-template', '#input-anime-template', '#input-movie-template', '#input-output-dir'].forEach((sel) => {
  $(sel).addEventListener('input', () => {
    $('#select-preset').value = 'custom';
    triggerLiveReformat();
  });
});

let lastFocusedTemplate = $('#input-ep-template');
$('#input-ep-template').addEventListener('focus', () => { lastFocusedTemplate = $('#input-ep-template'); });
$('#input-anime-template').addEventListener('focus', () => { lastFocusedTemplate = $('#input-anime-template'); });
$('#input-movie-template').addEventListener('focus', () => { lastFocusedTemplate = $('#input-movie-template'); });

$$('.token-pill').forEach((pill) => {
  pill.addEventListener('click', () => {
    const tok = pill.dataset.token;
    const input = lastFocusedTemplate;
    input.value = `${input.value.trim()} ${tok}`.trim();
    triggerLiveReformat();
  });
});

/* Execute Batch Rename */
$('#btn-execute').addEventListener('click', async () => {
  if (!state.matched || state.planItems.length === 0) return;
  const mode = $('#select-action-mode').value;
  try {
    $('#btn-execute').disabled = true;
    setStatus(`Exécution de l'opération (${mode}) en cours...`);
    const res = await api('/api/execute', 'POST', {
      items: state.planItems,
      mode
    });

    if (res.errors?.length > 0) {
      setStatus(`Terminé avec ${res.executedCount} succès et ${res.errors.length} erreur(s) : ${res.errors[0].error}`);
    } else {
      setStatus(`Succès : ${res.executedCount} fichier(s) traité(s) ! Vous pouvez annuler à tout moment dans l'onglet Historique.`);
    }

    // Update source paths to reflect renamed paths if mode === 'rename'
    if (mode === 'rename') {
      const movedMap = new Map(res.operations.map((o) => [o.sourcePath.toLowerCase(), o.targetPath]));
      state.planItems = state.planItems.map((item) => {
        const newSrc = movedMap.get(item.sourcePath.toLowerCase());
        if (!newSrc) return item;
        const parts = newSrc.split(/[/\\]/);
        const name = parts.pop();
        return {
          ...item,
          sourcePath: newSrc,
          sourceName: name,
          sourceDir: parts.join('\\'),
          status: 'unchanged',
          statusReason: 'Renommé avec succès.'
        };
      });
      state.files = state.planItems.map((x) => ({
        sourcePath: x.sourcePath,
        sourceName: x.sourceName,
        sourceDir: x.sourceDir,
        parsed: x.parsed
      }));
    }
    renderWorkspace();
  } catch (err) {
    setStatus(`Erreur d'exécution : ${err.message}`);
    $('#btn-execute').disabled = false;
  }
});

/* Built-in File Browser Modal */
async function openBrowserModal() {
  $('#modal-browser').classList.remove('hidden');
  const drivesData = await api('/api/fs/drives');
  $('#browser-drives').innerHTML = drivesData.drives.map((d) =>
    `<button class="btn btn-secondary btn-drive" data-path="${escapeHtml(d.path)}">${escapeHtml(d.label)}</button>`
  ).join('');
  $$('.btn-drive').forEach((b) => {
    b.addEventListener('click', () => loadBrowserDir(b.dataset.path));
  });
  await loadBrowserDir(state.browserCurrentPath || drivesData.cwd || drivesData.homeDir);
}

async function loadBrowserDir(dirPath) {
  try {
    const data = await api(`/api/fs/list?path=${encodeURIComponent(dirPath)}`);
    state.browserCurrentPath = data.currentPath;
    $('#browser-current-path').value = data.currentPath;
    $('#btn-browser-up').disabled = !data.parentPath;
    $('#btn-browser-up').onclick = () => data.parentPath && loadBrowserDir(data.parentPath);

    const rows = [
      ...data.folders.map((f) => `
        <div class="browser-entry" data-kind="dir" data-path="${escapeHtml(f.path)}">
          <span>📁 <strong>${escapeHtml(f.name)}</strong></span>
          <button class="icon-btn btn-QuickAddDir" data-path="${escapeHtml(f.path)}">+ Ajouter</button>
        </div>
      `),
      ...data.files.map((f) => `
        <div class="browser-entry" data-kind="file" data-path="${escapeHtml(f.path)}">
          <span class="mono">🎬 ${escapeHtml(f.name)}</span>
          <button class="icon-btn btn-QuickAddFile" data-path="${escapeHtml(f.path)}">+ Ajouter</button>
        </div>
      `)
    ];

    $('#browser-entries').innerHTML = rows.length
      ? rows.join('')
      : `<div style="padding:18px" class="muted">Aucun sous-dossier ou fichier média pris en charge dans ce répertoire.</div>`;

    $$('.browser-entry[data-kind="dir"]').forEach((el) => {
      el.addEventListener('click', (e) => {
        if (e.target.closest('.btn-QuickAddDir')) return;
        loadBrowserDir(el.dataset.path);
      });
    });

    $$('.btn-QuickAddDir, .btn-QuickAddFile').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        await addPathsToWorkspace([btn.dataset.path]);
      });
    });
  } catch (err) {
    setStatus(`Impossible de lire ce dossier : ${err.message}`);
  }
}

$('#btn-open-browser').addEventListener('click', openBrowserModal);
$('#btn-browser-go').addEventListener('click', () => loadBrowserDir($('#browser-current-path').value.trim()));
$('#btn-browser-add-current').addEventListener('click', async () => {
  if (state.browserCurrentPath) {
    await addPathsToWorkspace([state.browserCurrentPath]);
    $('#modal-browser').classList.add('hidden');
  }
});

/* Rematch & Manual Override Modal */
function openRematchModal(idx) {
  state.activeRematchIndex = idx;
  const item = state.planItems[idx];
  if (!item) return;

  $('#rematch-source-label').textContent = `Fichier source : ${item.sourcePath}`;
  $('#rematch-query').value = item.parsed?.queryTitle || item.match?.title || '';
  $('#rematch-type').value = item.parsed?.type || 'movie';
  $('#rematch-season').value = item.parsed?.season ?? '';
  $('#rematch-episode').value = item.parsed?.episode ?? '';
  $('#rematch-year').value = item.parsed?.year ?? '';
  $('#rematch-manual-name').value = item.targetName;

  renderRematchCandidates(item.match?.candidates || []);
  $('#modal-rematch').classList.remove('hidden');
}

function renderRematchCandidates(candidates) {
  if (!candidates.length) {
    $('#rematch-candidates').innerHTML = `<p class="muted small-text">Aucun candidat alternatif.</p>`;
    return;
  }

  $('#rematch-candidates').innerHTML = candidates.map((c) => `
    <div class="candidate-item">
      <div>
        <strong>${escapeHtml(c.title)}</strong> ${c.year ? `(${c.year})` : ''}
        <span class="mini-tag provider">${escapeHtml(c.provider)} — ${Math.round((c.confidence || 0) * 100)}%</span>
      </div>
      <button class="btn btn-secondary btn-pick-cand" data-provider="${escapeHtml(c.provider)}" data-id="${escapeHtml(c.id)}">Choisir</button>
    </div>
  `).join('');

  $$('.btn-pick-cand').forEach((btn) => {
    btn.addEventListener('click', () => runItemRematch(btn.dataset.provider, btn.dataset.id));
  });
}

async function runItemRematch(forcedProvider = null, forcedId = null) {
  const idx = state.activeRematchIndex;
  const item = state.planItems[idx];
  if (!item) return;

  try {
    setStatus('Recherche de correspondance...');
    const res = await api('/api/rematch-item', 'POST', {
      item,
      queryTitle: $('#rematch-query').value.trim(),
      forceType: $('#rematch-type').value,
      provider: forcedProvider || $('#rematch-provider').value || null,
      providerId: forcedId || null,
      season: $('#rematch-season').value,
      episode: $('#rematch-episode').value,
      year: $('#rematch-year').value,
      episodeTemplate: $('#input-ep-template').value.trim(),
      animeTemplate: $('#input-anime-template').value.trim(),
      movieTemplate: $('#input-movie-template').value.trim(),
      outputDirectory: $('#input-output-dir').value.trim()
    });

    state.planItems[idx] = res.item;
    const validated = await api('/api/validate', 'POST', { items: state.planItems });
    state.planItems = validated.items;
    renderRematchCandidates(res.item.match?.candidates || []);
    $('#rematch-manual-name').value = res.item.targetName;
    renderWorkspace();
    if (forcedId) {
      $('#modal-rematch').classList.add('hidden');
    }
    setStatus('Correspondance mise à jour.');
  } catch (err) {
    setStatus(`Erreur de recherche : ${err.message}`);
  }
}

$('#btn-run-rematch').addEventListener('click', () => runItemRematch());

$('#btn-save-manual-name').addEventListener('click', async () => {
  const idx = state.activeRematchIndex;
  const item = state.planItems[idx];
  const manualName = $('#rematch-manual-name').value.trim();
  if (!item || !manualName) return;

  const sep = item.sourceDir.includes('\\') ? '\\' : '/';
  const baseDir = $('#input-output-dir').value.trim() || item.sourceDir;
  item.manualTargetPath = `${baseDir.replace(/[/\\]+$/, '')}${sep}${manualName}`;

  const reformatted = await api('/api/reformat', 'POST', {
    items: state.planItems,
    episodeTemplate: $('#input-ep-template').value.trim(),
    movieTemplate: $('#input-movie-template').value.trim(),
    outputDirectory: $('#input-output-dir').value.trim()
  });
  state.planItems = reformatted.items;
  renderWorkspace();
  $('#modal-rematch').classList.add('hidden');
  setStatus('Nom cible personnalisé appliqué.');
});

/* Close Modals */
$$('[data-close]').forEach((btn) => {
  btn.addEventListener('click', () => {
    $(`#${btn.dataset.close}`).classList.add('hidden');
  });
});

/* SFV / Checksum Tab */
$('#btn-compute-hash').addEventListener('click', async () => {
  const list = (state.matched ? state.planItems : state.files).map((f) => f.sourcePath);
  if (list.length === 0) {
    $('#hash-results').innerHTML = `<p class="muted">Chargez d'abord des fichiers dans l'onglet Renommage.</p>`;
    return;
  }
  const algo = $('#select-hash-algo').value;
  try {
    $('#btn-compute-hash').disabled = true;
    setStatus(`Calcul des empreintes ${algo.toUpperCase()} sur ${list.length} fichier(s)...`);
    const data = await api('/api/checksum', 'POST', { files: list, algorithm: algo });
    state.lastHashes = data.results;
    $('#btn-export-hash').disabled = state.lastHashes.length === 0;
    $('#hash-results').innerHTML = `
      <table class="hash-table mono small-text">
        <thead><tr><th>Fichier</th><th>Algorithme</th><th>Empreinte</th></tr></thead>
        <tbody>
          ${state.lastHashes.map((r) => `
            <tr>
              <td>${escapeHtml(r.fileName)}</td>
              <td>${escapeHtml(r.algorithm)}</td>
              <td>${escapeHtml(r.checksum)}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;
    setStatus(`Calcul d'intégrité terminé (${state.lastHashes.length} fichiers).`);
  } catch (err) {
    setStatus(`Erreur de calcul : ${err.message}`);
  } finally {
    $('#btn-compute-hash').disabled = false;
  }
});

$('#btn-export-hash').addEventListener('click', () => {
  if (!state.lastHashes.length) return;
  const algo = state.lastHashes[0].algorithm.toLowerCase();
  const isSfv = algo === 'crc32';
  const lines = isSfv
    ? ['; Généré par OpenMediaRenamer', ...state.lastHashes.map((r) => `${r.fileName} ${r.checksum}`)]
    : state.lastHashes.map((r) => `${r.checksum} *${r.fileName}`);

  const blob = new Blob([lines.join('\n') + '\n'], { type: 'text/plain;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = isSfv ? 'checksums.sfv' : `checksums.${algo}`;
  a.click();
});

/* History & Undo Tab */
async function refreshHistory() {
  const data = await api('/api/history');
  const container = $('#history-list');
  if (!data.history.length) {
    container.innerHTML = `<p class="muted">Aucune opération enregistrée pour le moment.</p>`;
    return;
  }

  container.innerHTML = data.history.map((h) => `
    <div class="history-card">
      <div>
        <strong>${new Date(h.timestamp).toLocaleString('fr-FR')}</strong>
        <span class="mini-tag">${escapeHtml(h.mode.toUpperCase())}</span>
        <span class="mini-tag">${h.count} fichier(s)</span>
        ${h.undone ? `<span class="badge">Annulé</span>` : `<span class="badge badge-success">Actif</span>`}
        <div class="muted small-text mono" style="margin-top:4px">
          Exemple : ${escapeHtml(h.operations[0]?.sourcePath || '')} → ${escapeHtml(h.operations[0]?.targetPath || '')}
        </div>
      </div>
      <div>
        <button class="btn btn-secondary btn-undo-batch" data-id="${escapeHtml(h.id)}" ${h.undone ? 'disabled' : ''}>
          ↩ Annuler ce lot
        </button>
      </div>
    </div>
  `).join('');

  $$('.btn-undo-batch').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        btn.disabled = true;
        const res = await api('/api/undo', 'POST', { batchId: btn.dataset.id });
        setStatus(`Annulation réussie : ${res.restoredCount} fichier(s) rétabli(s) à leur emplacement initial.`);
        await refreshHistory();
      } catch (err) {
        setStatus(`Erreur lors de l'annulation : ${err.message}`);
        btn.disabled = false;
      }
    });
  });
}

$('#btn-refresh-history').addEventListener('click', refreshHistory);

/* Settings Tab & Automatic TMDB Key Persistence */
const LS_TMDB_KEY = 'omr_tmdb_api_key';
const LS_OMDB_KEY = 'omr_omdb_api_key';

function updateTmdbStatusBadge(key) {
  const badge = $('#tmdb-key-status');
  if (!badge) return;
  const clean = String(key || '').trim();
  if (clean) {
    const tail = clean.slice(-4);
    badge.textContent = `✓ Conservée (••••${tail})`;
    badge.className = 'badge badge-success';
  } else {
    badge.textContent = 'Non configurée';
    badge.className = 'badge';
  }
}

async function persistSettingsNow(showToast = false) {
  const tmdbKey = $('#cfg-tmdb-key').value.trim();
  const omdbKey = $('#cfg-omdb-key').value.trim();

  try {
    if (tmdbKey) localStorage.setItem(LS_TMDB_KEY, tmdbKey);
    else localStorage.removeItem(LS_TMDB_KEY);

    if (omdbKey) localStorage.setItem(LS_OMDB_KEY, omdbKey);
    else localStorage.removeItem(LS_OMDB_KEY);
  } catch {
    // Ignore storage restriction if any
  }

  const updated = await api('/api/config', 'POST', {
    language: $('#cfg-language').value,
    country: $('#cfg-country').value,
    tmdbApiKey: tmdbKey,
    omdbApiKey: omdbKey,
    includeSubtitles: $('#cfg-subtitles').checked,
    episodeTemplate: $('#input-ep-template').value.trim(),
    animeTemplate: $('#input-anime-template').value.trim(),
    movieTemplate: $('#input-movie-template').value.trim(),
    outputDirectory: $('#input-output-dir').value.trim(),
    actionMode: $('#select-action-mode').value
  });

  state.config = updated.config;
  updateTmdbStatusBadge(state.config.tmdbApiKey);
  setStatus(
    showToast ? 'Configuration et clé API TMDB enregistrées.' : 'Clé API et paramètres sauvegardés automatiquement.',
    state.config.tmdbApiKey ? 'TMDB + TVMaze + Jikan + iTunes actifs' : 'TVMaze + Jikan + iTunes actifs (Sans clé)'
  );
}

let settingsAutoTimer = null;
function scheduleSettingsAutoSave() {
  clearTimeout(settingsAutoTimer);
  settingsAutoTimer = setTimeout(() => {
    persistSettingsNow(false).catch((err) => {
      setStatus(`Erreur de sauvegarde : ${err.message}`);
    });
  }, 300);
}

['#cfg-tmdb-key', '#cfg-omdb-key'].forEach((sel) => {
  $(sel).addEventListener('input', scheduleSettingsAutoSave);
  $(sel).addEventListener('change', scheduleSettingsAutoSave);
  $(sel).addEventListener('blur', () => {
    clearTimeout(settingsAutoTimer);
    persistSettingsNow(false).catch(() => {});
  });
});

['#cfg-language', '#cfg-country', '#cfg-subtitles'].forEach((sel) => {
  $(sel).addEventListener('change', scheduleSettingsAutoSave);
});

$('#btn-toggle-tmdb-key').addEventListener('click', () => {
  const input = $('#cfg-tmdb-key');
  const isHidden = input.type === 'password';
  input.type = isHidden ? 'text' : 'password';
  $('#btn-toggle-tmdb-key').textContent = isHidden ? '🙈 Masquer' : '👁️ Afficher';
});

async function initConfig() {
  const data = await api('/api/config');
  state.config = data.config;

  // Restore TMDB/OMDb key from browser localStorage if server config lost it
  let restoredFromBrowser = false;
  try {
    const savedTmdb = localStorage.getItem(LS_TMDB_KEY);
    if (!state.config.tmdbApiKey && savedTmdb) {
      state.config.tmdbApiKey = savedTmdb;
      restoredFromBrowser = true;
    }
    const savedOmdb = localStorage.getItem(LS_OMDB_KEY);
    if (!state.config.omdbApiKey && savedOmdb) {
      state.config.omdbApiKey = savedOmdb;
      restoredFromBrowser = true;
    }
  } catch {
    // Ignore storage errors
  }

  $('#input-ep-template').value = state.config.episodeTemplate || '{n} - {sxe} - {t}';
  $('#input-anime-template').value = state.config.animeTemplate || '{n} - {e} - {t}';
  $('#input-movie-template').value = state.config.movieTemplate || '{n} ({y})';
  $('#input-output-dir').value = state.config.outputDirectory || '';
  $('#select-action-mode').value = state.config.actionMode || 'rename';

  $('#cfg-language').value = state.config.language || 'fr-FR';
  $('#cfg-country').value = state.config.country || 'FR';
  $('#cfg-tmdb-key').value = state.config.tmdbApiKey || '';
  $('#cfg-omdb-key').value = state.config.omdbApiKey || '';
  $('#cfg-subtitles').checked = state.config.includeSubtitles !== false;

  updateTmdbStatusBadge(state.config.tmdbApiKey);

  if (restoredFromBrowser) {
    await persistSettingsNow(false);
  }

  setStatus(
    'Prêt — OpenMediaRenamer v1.0',
    state.config.tmdbApiKey ? 'TMDB + TVMaze + Jikan + iTunes actifs' : 'TVMaze + Jikan + iTunes actifs (Sans clé)'
  );
}

$('#form-settings').addEventListener('submit', async (e) => {
  e.preventDefault();
  clearTimeout(settingsAutoTimer);
  try {
    await persistSettingsNow(true);
  } catch (err) {
    setStatus(`Erreur de sauvegarde : ${err.message}`);
  }
});

/* Keep lifecycle stream open so background server exits automatically when window closes */
let lifecycleSource = null;
function connectLifecycleStream() {
  try {
    lifecycleSource = new EventSource('/api/lifecycle');
  } catch {
    // Ignore if EventSource unavailable
  }
}

connectLifecycleStream();
initConfig();
