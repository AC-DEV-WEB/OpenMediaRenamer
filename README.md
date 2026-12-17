<div align="center">
  <img src="public/icon.svg" alt="OpenMediaRenamer Logo" width="88" height="88" />
  <h1>OpenMediaRenamer</h1>
  <p><strong>Smart, zero-dependency media renamer & organizer for Movies, TV Series, Anime, and Subtitles</strong></p>
  <p>
    <img src="https://img.shields.io/badge/Node.js-%E2%89%A5%2020-339933?logo=node.js&logoColor=white" alt="Node >= 20" />
    <img src="https://img.shields.io/badge/Dependencies-0%20(100%25%20Native)-3b82f6" alt="Zero Dependencies" />
    <img src="https://img.shields.io/badge/License-MIT-10b981" alt="MIT License" />
    <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-64748b" alt="Cross-platform" />
  </p>
  <p>
    <strong>🇬🇧 English</strong> · <a href="./README.fr.md">🇫🇷 Lire en Français</a>
  </p>
</div>

---

## Overview

**OpenMediaRenamer** is a **100% open-source (clean-room)** and **zero-dependency** application built to identify, normalize, and organize local media libraries (**Movies, TV Series, Anime, and Companion Subtitles**).

It ships with both a **silent dual-pane desktop GUI** (featuring a dedicated Windows taskbar icon and automatic server shutdown when the window is closed) and a full-featured **Command-Line Interface (CLI)**.

---

## Key Features

- **Synchronized Dual-Pane GUI**: Real-time side-by-side preview (*Original Files* ↔ *New Names*) before touching a single file on disk.
- **3 Dedicated Live-Editable Naming Templates**:
  - **TV Series**: `{n} - {sxe} - {t}` *(e.g. `Severance - 1x04 - The You You Are.mkv`)*
  - **Anime**: `{n} - {e} - {t}` *(e.g. `Frieren - 12 - A Real Hero.mkv`)*
  - **Movies**: `{n} ({y})` *(e.g. `Dune - Part Two (2024).mkv`)*
  - Built-in presets for **Plex / Jellyfin** (automatic folder hierarchy), classic `S01E01`, and technical quality tags (`[{vf} {vc}]`).
- **Official Public Metadata Providers**:
  - **Works out of the box with zero API keys** via **TVMaze** (TV Series), **Jikan / MyAnimeList** (Anime), and **iTunes Search** (Movies).
  - **Official TMDB (v3 API Key / v4 Read Access Token) & OMDb support** with automatic persistent local storage.
  - **Offline Local Mode** fallback when working without an Internet connection.
- **Companion Subtitle Sync**: Automatically matches and renames `.srt`, `.ass`, `.ssa`, `.vtt`, and `.sub` files while preserving language and forced flags (`.fr.srt`, `.en.forced.srt`).
- **Safe File Operations & 1-Click Undo**:
  - Supports **Rename / Move** (including cross-drive moves), **Copy**, and **Hardlink** (ideal for seeding + Plex/Jellyfin without duplicating disk usage).
  - Pre-flight collision detection and anti-overwrite protection.
  - Persistent operation journal to roll back an entire batch in a single click.
- **SFV / Checksum Verifier**: Compute and export `CRC32 (.sfv)`, `SHA-256`, and `MD5` checksums.

---

## Quick Start & Installation

### Prerequisites
- **[Node.js](https://nodejs.org/) v20 or higher** *(no `npm install` required — zero external npm dependencies)*.

```bash
git clone https://github.com/AC-DEV-WEB/OpenMediaRenamer.git
cd OpenMediaRenamer
```

### 1. Launch Desktop GUI (Windows)
Double-click **`start.bat`**:
- Automatically creates the **`OpenMediaRenamer.lnk`** shortcut with its custom app icon on first launch (ready to pin to your Windows taskbar).
- Opens the standalone desktop window with no background `.bat` console window left open.
- Automatically stops the local server as soon as you close the app window.

You can also launch from any terminal (Windows, macOS, Linux):

```bash
# Open in standalone desktop app window mode
npm run app

# Or start the local web server only on http://127.0.0.1:4580
npm start
```

### 2. Command-Line Interface (CLI)

```bash
# Dry-run simulation (no files modified on disk)
node src/cli.js rename "D:\Media\Unsorted" --dry-run

# Rename an Anime folder using Jikan / MyAnimeList
node src/cli.js rename "D:\Media\Anime" --type anime --db jikan

# Undo the most recent rename batch
node src/cli.js undo

# Compute CRC32 (.sfv) checksums
node src/cli.js sfv "D:\Media\Movies"
```

---

## Available Naming Tokens

| Token | Description | Example |
| :--- | :--- | :--- |
| `{n}` | Clean Movie, Series, or Anime title | `Severance` |
| `{y}` | Release / first-air year | `2022` |
| `{sxe}` | `Season x Episode` format | `1x04` |
| `{s00e00}` | Standard `S01E04` code (or `S01E04-E05`) | `S01E04` |
| `{s}` / `{s00}` | Season number (`1` / `01`) | `01` |
| `{e}` / `{e00}` | Episode number (`4` / `04`) | `4` |
| `{t}` | Episode title | `The You You Are` |
| `{airdate}` | Air date (`YYYY-MM-DD`) | `2022-03-04` |
| `{vf}` | Detected video resolution | `1080p`, `2160p` |
| `{vc}` | Detected video codec | `HEVC`, `x264`, `AV1` |
| `{ac}` | Detected audio codec | `EAC3`, `Atmos`, `DTS-HD` |
| `{source}` | Detected media source | `BluRay`, `WEB-DL` |
| `{audio}` | Audio language tag | `MULTI`, `VFF`, `VOSTFR` |
| `{lang}` | Subtitle language suffix | `.fr`, `.en.forced` |

---

## Configuration & API Key Privacy

- Personal settings (**TMDB v3/v4** key, **OMDb** key, custom naming templates) are saved automatically in `data/config.json` (and backed up in `~/.open-media-renamer/config.json`).
- The entire `data/` directory is excluded via `.gitignore` so personal API keys and local history are never committed to Git. A blank template is provided in [`config.example.json`](./config.example.json).

---

## Automated Tests

```bash
npm test
```

---

## Author & License

Developed by **[AC-DEV-WEB](https://github.com/AC-DEV-WEB)** — Released under the **[MIT License](./LICENSE)**.
