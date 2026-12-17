#!/usr/bin/env node
import path from 'node:path';
import { loadConfig } from './config.js';
import {
  buildRenamePlan,
  computeFileChecksum,
  executeRenamePlan,
  loadHistory,
  scanMediaFiles,
  undoHistoryBatch
} from './renamer.js';

function printHelp() {
  console.log(`
OpenMediaRenamer CLI — Outil open-source de renommage de médias

Usage :
  node src/cli.js rename <chemin...> [options]
  node src/cli.js undo [batchId]
  node src/cli.js history
  node src/cli.js sfv <chemin...> [--algo crc32|sha256|md5]

Options pour "rename" :
  --db <auto|tvmaze|jikan|itunes|tmdb|local>   Source de métadonnées (défaut: auto)
  --type <episode|anime|movie>                 Forcer le type (Série, Animé ou Film)
  --format <modele>                            Modèle de nommage personnalisé
  --output <dossier>                           Dossier de sortie racine
  --mode <rename|copy|hardlink>                Action sur les fichiers (défaut: rename)
  --dry-run                                    Simulation sans modifier le disque
  --no-subs                                    Ignorer les sous-titres compagnons
`);
}

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      if (['dry-run', 'no-subs', 'help'].includes(key)) {
        flags[key] = true;
      } else {
        flags[key] = argv[++i] || '';
      }
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

async function main() {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  const command = positional[0];

  if (!command || flags.help || command === 'help') {
    printHelp();
    return;
  }

  const config = await loadConfig();

  if (command === 'history') {
    const history = await loadHistory();
    if (history.length === 0) {
      console.log('Aucun historique de renommage enregistré.');
      return;
    }
    for (const h of history.slice(0, 15)) {
      const state = h.undone ? '[ANNULÉ]' : '[ACTIF] ';
      console.log(`${state} ${h.id} | ${h.timestamp} | mode=${h.mode} | ${h.count} fichier(s)`);
    }
    return;
  }

  if (command === 'undo') {
    const batchId = positional[1] || null;
    const res = await undoHistoryBatch(batchId);
    console.log(`Lot ${res.batchId} restauré : ${res.restoredCount} fichier(s) rétabli(s).`);
    if (res.errors.length > 0) {
      console.error(`Erreurs (${res.errors.length}) :`, res.errors);
      process.exitCode = 1;
    }
    return;
  }

  if (command === 'sfv' || command === 'checksum') {
    const targets = positional.slice(1);
    const algo = flags.algo || 'crc32';
    const files = await scanMediaFiles(targets, { includeSubtitles: true });
    for (const f of files) {
      const sum = await computeFileChecksum(f, algo);
      console.log(`${path.basename(f)} ${sum}`);
    }
    return;
  }

  if (command === 'rename') {
    const targets = positional.slice(1);
    if (targets.length === 0) {
      console.error('Erreur : veuillez spécifier au moins un fichier ou dossier.');
      process.exitCode = 1;
      return;
    }

    const files = await scanMediaFiles(targets, {
      includeSubtitles: !flags['no-subs']
    });

    if (files.length === 0) {
      console.log('Aucun fichier multimédia pris en charge trouvé.');
      return;
    }

    console.log(`Analyse de ${files.length} fichier(s)...`);
    const plan = await buildRenamePlan(files, config, {
      episodeTemplate: flags.format || config.episodeTemplate,
      animeTemplate: flags.format || config.animeTemplate,
      movieTemplate: flags.format || config.movieTemplate,
      outputDirectory: flags.output,
      forceType: flags.type || null,
      provider: flags.db || null
    });

    for (const item of plan) {
      const tag = item.status === 'ready'
        ? 'PRÊT'
        : item.status === 'unchanged'
          ? 'IDEM'
          : 'CONFLIT';
      console.log(`  [${tag}] ${item.sourceName}  -->  ${item.relativeDisplay} (${item.match.provider})`);
    }

    const execRes = await executeRenamePlan(plan, {
      mode: flags.mode || config.actionMode || 'rename',
      dryRun: Boolean(flags['dry-run'])
    });

    if (execRes.dryRun) {
      console.log(`\nSimulation terminée : ${execRes.readyCount} prêt(s), ${execRes.skippedCount} ignoré(s).`);
    } else {
      console.log(`\nOpération terminée (${execRes.mode}) : ${execRes.executedCount} traité(s), ${execRes.skippedCount} ignoré(s).`);
      if (execRes.batchId) {
        console.log(`ID d'annulation : ${execRes.batchId} (annuler avec : node src/cli.js undo)`);
      }
      if (execRes.errors.length > 0) {
        console.error('Erreurs :', execRes.errors);
        process.exitCode = 1;
      }
    }
    return;
  }

  printHelp();
}

main().catch((err) => {
  console.error('Erreur fatale :', err.message || err);
  process.exitCode = 1;
});
