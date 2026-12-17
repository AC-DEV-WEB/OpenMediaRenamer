<div align="center">
  <img src="public/icon.svg" alt="OpenMediaRenamer Logo" width="88" height="88" />
  <h1>OpenMediaRenamer</h1>
  <p><strong>Gestionnaire et renommeur intelligent de films, séries TV, animés et sous-titres</strong></p>
  <p>
    <img src="https://img.shields.io/badge/Node.js-%E2%89%A5%2020-339933?logo=node.js&logoColor=white" alt="Node >= 20" />
    <img src="https://img.shields.io/badge/D%C3%A9pendances-0%20(100%25%20Natif)-3b82f6" alt="Zero Dependencies" />
    <img src="https://img.shields.io/badge/Licence-MIT-10b981" alt="MIT License" />
    <img src="https://img.shields.io/badge/Plateforme-Windows%20%7C%20macOS%20%7C%20Linux-64748b" alt="Cross-platform" />
  </p>
  <p>
    <a href="./README.md">🇬🇧 Read in English</a> · <strong>🇫🇷 Français</strong>
  </p>
</div>

---

## Présentation

**OpenMediaRenamer** est une application **100 % open-source (clean-room)** et **sans aucune dépendance npm tierce** conçue pour identifier, normaliser et organiser vos bibliothèques multimédias locales (**Films, Séries TV, Animés et Sous-titres compagnons**).

Elle offre à la fois une **application de bureau silencieuse à double panneau** (avec icône dédiée dans la barre des tâches Windows et arrêt automatique à la fermeture de la fenêtre) ainsi qu'une **interface en ligne de commande (CLI)** complète.

---

## Fonctionnalités

- **Interface graphique à double panneau synchronisé** : aperçu en temps réel *Fichiers Originaux* ↔ *Nouveaux Noms* avant toute action sur le disque.
- **3 modèles dédiés par défaut (personnalisables en direct)** :
  - **Séries TV** : `{n} - {sxe} - {t}` *(ex. `Severance - 1x04 - The You You Are.mkv`)*
  - **Animés** : `{n} - {e} - {t}` *(ex. `Frieren - 12 - A Real Hero.mkv`)*
  - **Films** : `{n} ({y})` *(ex. `Dune - Part Two (2024).mkv`)*
  - Préréglages inclus pour **Plex / Jellyfin** (arborescence automatique par dossiers), `S01E01` classique et balises techniques (`[{vf} {vc}]`).
- **Sources de métadonnées publiques officielles** :
  - **Fonctionne immédiatement sans clé API** via **TVMaze** (Séries), **Jikan / MyAnimeList** (Animés) et **iTunes Search** (Films).
  - **Support officiel TMDB (v3 / v4) & OMDb** avec sauvegarde automatique et persistante de votre clé API dès la saisie.
  - **Mode Local hors-ligne** intégré en cas d'absence de connexion Internet.
- **Synchronisation des sous-titres compagnons** : détecte et renomme automatiquement `.srt`, `.ass`, `.ssa`, `.vtt`, `.sub` en préservant leurs indicateurs de langue (`.fr.srt`, `.en.forced.srt`).
- **Opérations sécurisées & Annulation (Undo) en 1 clic** :
  - Modes **Renommer / Déplacer** (compatible inter-disques), **Copier** et **Hardlink** (idéal pour Plex/Jellyfin sans doubler l'espace disque).
  - Détection préalable des doublons et protection anti-écrasement.
  - Historique persistant permettant d'annuler un lot complet en un clic.
- **Vérificateur d'intégrité SFV / Hash** : calcul et export d'empreintes `CRC32 (.sfv)`, `SHA-256` et `MD5`.

---

## Installation & Lancement rapide

### Prérequis
- **[Node.js](https://nodejs.org/) v20 ou supérieur** *(aucun `npm install` n'est nécessaire : zéro dépendance externe)*.

```bash
git clone https://github.com/AC-DEV-WEB/OpenMediaRenamer.git
cd OpenMediaRenamer
```

### 1. Lancer l'application de bureau (Windows)
Double-cliquez sur **`start.bat`** :
- Génère automatiquement le raccourci **`OpenMediaRenamer.lnk`** avec son icône dédiée lors du premier lancement (épinglable à la barre des tâches).
- Ouvre la fenêtre graphique sans garder de console `.bat` ouverte.
- Coupe automatiquement le serveur local dès que vous fermez la fenêtre.

Vous pouvez également lancer depuis un terminal :

```bash
# Ouvrir en mode fenêtre d'application
npm run app

# Ou démarrer uniquement le serveur web local sur http://127.0.0.1:4580
npm start
```

### 2. Utilisation en ligne de commande (CLI)

```bash
# Simulation (dry-run) sans modifier les fichiers
node src/cli.js rename "D:\Medias\A_Trier" --dry-run

# Renommer un dossier d'animés via Jikan / MAL
node src/cli.js rename "D:\Medias\Animes" --type anime --db jikan

# Annuler le dernier lot renommé
node src/cli.js undo

# Calculer les sommes de contrôle CRC32 (.sfv)
node src/cli.js sfv "D:\Medias\Films"
```

---

## Jetons de formatage disponibles

| Jeton | Description | Exemple |
| :--- | :--- | :--- |
| `{n}` | Titre propre du film, de la série ou de l'animé | `Severance` |
| `{y}` | Année de sortie / première diffusion | `2022` |
| `{sxe}` | Numérotation Série `Saison x Épisode` | `1x04` |
| `{s00e00}` | Code standard `S01E04` (ou `S01E04-E05`) | `S01E04` |
| `{s}` / `{s00}` | Numéro de saison (`1` / `01`) | `01` |
| `{e}` / `{e00}` | Numéro d'épisode (`4` / `04`) | `4` |
| `{t}` | Titre de l'épisode | `The You You Are` |
| `{airdate}` | Date de diffusion (`YYYY-MM-DD`) | `2022-03-04` |
| `{vf}` | Résolution vidéo détectée | `1080p`, `2160p` |
| `{vc}` | Codec vidéo détecté | `HEVC`, `x264`, `AV1` |
| `{ac}` | Codec audio détecté | `EAC3`, `Atmos`, `DTS-HD` |
| `{source}` | Source du média | `BluRay`, `WEB-DL` |
| `{audio}` | Tag linguistique audio | `MULTI`, `VFF`, `VOSTFR` |
| `{lang}` | Suffixe linguistique des sous-titres | `.fr`, `.en.forced` |

---

## Configuration & Sécurité des clés API

- Les paramètres personnels (clé API **TMDB v3/v4**, clé **OMDb**, modèles personnalisés) sont enregistrés automatiquement dans `data/config.json` (et sauvegardés dans `~/.open-media-renamer/config.json`).
- Le dossier `data/` est intégralement exclu via `.gitignore` afin qu'aucune clé API personnelle ne soit publiée sur GitHub. Un modèle vierge est fourni dans [`config.example.json`](./config.example.json).

---

## Tests automatisés

```bash
npm test
```

---

## Auteur & Licence

Développé par **[AC-DEV-WEB](https://github.com/AC-DEV-WEB)** — Distribué sous licence **[MIT](./LICENSE)**.
