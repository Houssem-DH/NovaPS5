# NovaPS5

<p align="center">
  <a href="https://github.com/Houssem-DH/NovaPS5/releases/latest">
    <img height="42" alt="Download NovaPS5 for Windows" src="https://img.shields.io/badge/Download_for_Windows-x64_installer-2F81F7?style=for-the-badge&logo=windows&logoColor=white">
  </a>
</p>

<p align="center">
  <a href="https://github.com/Houssem-DH/NovaPS5/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/Houssem-DH/NovaPS5?style=flat-square&label=release&color=2F81F7"></a>
  <a href="https://github.com/Houssem-DH/NovaPS5/releases"><img alt="Total downloads" src="https://img.shields.io/github/downloads/Houssem-DH/NovaPS5/total?style=flat-square&label=downloads&color=4B5563"></a>
  <a href="#requirements"><img alt="Windows 10 and 11, x64" src="https://img.shields.io/badge/platform-Windows%2010%20%7C%2011%20x64-4B5563?style=flat-square&logo=windows&logoColor=white"></a>
  <a href="LICENSE"><img alt="GPL-2.0-or-later" src="https://img.shields.io/badge/license-GPL--2.0--or--later-4B5563?style=flat-square"></a>
</p>

A desktop library, converter and launcher for PS5 game dumps on Windows — **by Nova Crafted**.

Point it at a dump folder (or a `.zip` / `.rar` / `.7z` / `.tar` archive), and NovaPS5 drives the conversion, installs
the game, then **launches it once to tell you whether it works**. No command line, no manual tooling.

![NovaPS5 library](public/logo.png)

> ### Credit where it is due
>
> **The conversion engine is [AnyPS5](https://github.com/boykopovar/AnyPS5), by
> [@boykopovar](https://github.com/boykopovar) — it is the real work, and it is not ours.**
>
> AnyPS5 implements the hard part of PS5 executables on desktop: decrypting/unwrapping SELF and fSELF
> containers to ELF, relinking the imports of the converted ELF, and shipping the runtime libraries the
> converted executable needs. NovaPS5 is the layer around it: a desktop library, the dump validation and
> install pipeline, the archive handling, the preflight compatibility report, the install once-and-verify
> launch test, per-game organisation and packaging. Everything that actually makes a PS5
> binary run on Windows comes from AnyPS5 and is redistributed here under its GPL-2.0 license.
>
> NovaPS5 ships `scripts/unwrap_self.py` (taken from AnyPS5) and the AnyPS5 relinker + runtime libraries,
> and refreshes them from AnyPS5's releases. If any of it is useful to you, please star and support the
> upstream project.

---

## Download

<p align="center">
  <a href="https://github.com/Houssem-DH/NovaPS5/releases/latest">
    <img height="42" alt="Download the latest NovaPS5 release" src="https://img.shields.io/badge/Latest_release-Download_NovaPS5-2F81F7?style=for-the-badge&logo=github&logoColor=white">
  </a>
</p>

Get the installer from the **[latest release](https://github.com/Houssem-DH/NovaPS5/releases/latest)** —
run it and follow the steps.

- **No admin prompt.** The installer runs per-user and can be removed from *Settings ▸ Apps*.
- **Nothing else to install.** Python is bundled and the AnyPS5 conversion runtime is fetched on first launch.
- **Tells you about updates.** NovaPS5 checks GitHub when it starts and links to the new installer. It never
  installs anything by itself.

## Screenshots

The games and art below are made up for the pictures.

| Library | Game page |
| --- | --- |
| ![Library](docs/screenshots/library.png) | ![Game page](docs/screenshots/game.png) |
| **Trophies** | **Activity** |
| ![Trophies](docs/screenshots/trophies.png) | ![Activity](docs/screenshots/activity.png) |
| **Graphics** | **Last run** |
| ![Graphics settings](docs/screenshots/graphics.png) | ![Last run report](docs/screenshots/last-run.png) |

**Big Picture**

![Big Picture](docs/screenshots/big-picture.png)

## Features

- **Handles untidy dumps.** Duplicate modules, both `sce_module/` and `sce_modules/`, modules in other
  folders, leftover `*.bak*` files and `.rar` / `.7z` archives are sorted out automatically. If one module
  cannot be converted it is left out instead of stopping the install.
- **Library list.** Favourites, your own collections, hidden games, search, and a right-click menu on every game.
- **Trophies.** Read from the game's own files, with icons, progress and the date you earned each one.
- **Activity.** Time played per day, recent sessions, most played games and newest trophies.
- **Big Picture.** The library full screen, made for a controller. Press F11 or use the button in the title bar.
- **Save backups.** Saves are copied each time you close a game and they have changed. Restore any copy in two clicks.
- **Close a game** from NovaPS5. It is asked to close first, and ended only if it does not within a few seconds.
- **Downloads.** Everything being downloaded or installed, on one page.
- **Notes** for each game.
- **Reinstalling keeps your saves and trophies.** The new build is prepared next to the old one and swapped in at the
  end, so a failed install changes nothing.
- **FSR 1.0 upscaling**, window mode, FPS limit, VSync, FPS counter, language and graphics card, per game, with
  presets for the best picture, fast response or a cool and quiet PC.
- **Sound and controls.** Start volume, vibration strength, controller messages and the list of in-game keys.
- **Screenshots.** Pictures taken with F12 show up on the game's page and survive a reinstall.
- **Last run.** How far the game got, which system functions AnyPS5 is missing, and the log, ready to copy.
- **Ctrl+K** jumps to any game or page.
- **PC check.** Settings shows whether the processor has the instructions PS5 games need.
- **Loader stand-in libraries are left alone.** `fakelib`-style folders ship fake copies of the console's
  system libraries for other loaders. They are skipped instead of converted: the runtime provides the
  real implementations, and relinking the stubs makes the generated entry point abort on imports the
  runtime does not export (`GetLastError: 127`).
- **Check before install.** Encrypted or already converted dumps and a full disk are reported before anything
  is copied.
- **Works / Not working verdict.** After installing, the game is started once and watched for 10 seconds. If it
  stops, NovaPS5 says why in plain words. A game that works keeps running.
- **Library scan.** Missed installs on disk are adopted, vanished folders are flagged — no restart needed.
- **Custom games folder.** Change it in Settings and every installed game is relocated safely.
- **Runtime updates.** The conversion runtime is fetched from AnyPS5 releases and refreshed
  when NovaPS5 starts, or from Settings with **Check for update**.
- **Python is bundled.** End users never install Python — the interpreter ships inside the app.

## Requirements

- Windows 10/11 (x64)
- That's it. The app bundles Python, downloads the AnyPS5 runtime on first launch, and installs
  per-user (no admin prompt).

## Using it

1. Run the installer and launch **NovaPS5** (first launch prepares the conversion runtime).
2. **Install game** → pick a dump folder or archive → review the compatibility report → **Install**.
3. When it finishes you get the launch-test verdict, then hit **Play**.

Games are installed into the folder shown under **Settings ▸ Storage** (changeable at any time).

## Building

```bash
npm install
npm run tauri:dev    # React + Tauri development app
npm run dev:windows  # same, from WSL: cross-compiles and opens a native Windows window
npm run build        # renderer only
npm run tauri:build  # Tauri installer for the host platform
npm run dist         # Windows x64 NSIS installer (cross-build on Linux)
```

The Windows installer includes the Python runtime. On first launch, NovaPS5 downloads the AnyPS5 runtime
from its GitHub releases. `npm run dist` writes the NSIS installer to
`src-tauri/target/x86_64-pc-windows-gnu/release/bundle/nsis/` when cross-built from Linux.

Icon/branding assets: `public/icon.png` (app icon) and `public/logo.png` (wordmark). Regenerate the
Windows icon after changing them with `powershell -ExecutionPolicy Bypass -File scripts/make-icon.ps1`.

## Releasing an update

Publish a GitHub release tagged `v<version>` with the installer attached. Running copies compare that tag with
their own version and link to the release page.

Development builds use the library in the `NOVAPS5_LIBRARY` folder when that variable is set, which keeps tests
away from your real games.

## How an install works

```
validate → copy to staging → unwrap eboot (SELF → ELF) → unwrap modules → relink (AnyPS5)
        → build app0/ runtime layout → swap into place → launch test → Works / Not working
```

- Everything is prepared in `.staging-<id>-<ts>` and swapped in with an `.old` rollback, so a failure
  never leaves a broken install behind.
- The steps in the middle are **AnyPS5's work**: `scripts/unwrap_self.py` (from AnyPS5) turns a
  decrypted SELF container into a clean ELF using the bundled Python, then the AnyPS5 relinker resolves
  the imports and the AnyPS5 runtime libraries are laid out so the executable starts. NovaPS5 decides
  *what* to convert, prepares the dump so it can be converted, and reports whether the result runs.
- Conversion is local: nothing is uploaded. The only downloads NovaPS5 performs are app/runtime
  updates and archives you explicitly point it at in the Games catalog (see below).

## Where your data is kept

In `<libraryRoot>`, which is `Documents/NovaPS5 Library` (or `Documents/PS5 Library` if that already exists):

| File or folder | Contents |
| --- | --- |
| `library.json` | Installed games with their settings, favourites, collections and notes |
| `activity.json` | When each game was played and for how long |
| `save-backups/<game>/` | Copies of saved games. The 5 newest automatic ones are kept, yours until you delete them |
| `store.json` | Catalog settings and saved catalog games |

Removing a game deletes its saves but keeps its backups.

## Games catalog

The **Games** tab browses the public PlayStation Store catalog for metadata — cover art, publisher,
release date and genres — and lets you save games to a catalog library. It does **not** show prices
and does **not** download game content from Sony or any third-party game source.

Installing is driven by files you supply:

- **Self-hosted catalog** — point *Catalog settings* at a JSON catalog you control (see
  [`docs/store-catalog.md`](docs/store-catalog.md)). Its entries appear first in the catalog and can
  be downloaded and converted in one click.
- **Attach a URL** — paste a direct URL to an archive you host on a game's detail page.
- **Local install** — pick a dump folder or a `.zip`/`.rar`/`.7z`/`.tar` archive from disk.

Downloads stream to `<libraryRoot>/downloads`, are optionally verified against a SHA-256 checksum,
then go through the same convert/install pipeline as a manual install. Catalog state (region, catalog
URL and your saved entries) lives in `<libraryRoot>/store.json`.

### Graphics settings

Every installed game has a **Graphics** page. Settings are saved per game and passed to AnyPS5 when the game
starts:

| Setting | What it does | AnyPS5 variable |
| --- | --- | --- |
| Upscaling, sharpness | AMD FSR 1.0 | `ANYPS5_UPSCALE`, `ANYPS5_FSR_SHARPNESS` |
| Window | Windowed, borderless or fullscreen | `ANYPS5_WINDOW_MODE`, `ANYPS5_FULLSCREEN` |
| Picture shape | Keep black bars or fill the window | `ANYPS5_ASPECT` |
| Reported resolution | Display class the game is told | `APS5_OUTPUT_RESOLUTION` |
| VSync | How frames are shown | `ANYPS5_PRESENT_MODE` |
| FPS limit | Highest frame rate | `ANYPS5_FPS_LIMIT` |
| FPS counter | Overlay in a corner | `ANYPS5_OVERLAY`, `ANYPS5_OVERLAY_POS` |
| Graphics card | Which GPU to use | `ANYPS5_GPU` |
| Game language | Console language the game sees | `ANYPS5_LANGUAGE` |
| Volume | Where the game starts | `ANYPS5_VOLUME` |
| Vibration | Controller vibration strength | `ANYPS5_RUMBLE` |
| Controller messages | Connection and battery panel | `ANYPS5_PAD_STATUS` |
| Mute in background | Silent when another window is in front | `ANYPS5_MUTE_ON_FOCUS_LOSS` |
| Shader cache | Keep, turn off or clear | `ANYPS5_NO_SHADER_CACHE` |
| GPU / driver timing | More overlay detail, slower | `APS5_PROFILE_GPU`, `APS5_PROFILE_DRAW` |

**FSR** only has an effect when the game draws fewer pixels than its window has. A game that already renders in 4K
looks the same on a 1080p screen with FSR on or off.

**DLSS, FSR 2 to 4, XeSS and frame generation are not available.** They need motion and depth data from inside the
game, and AnyPS5 only upscales the finished picture. Mods such as
[OptiScaler](https://github.com/optiscaler/OptiScaler) and
[dlssg-to-fsr3](https://github.com/Nukem9/dlssg-to-fsr3) replace an upscaler or frame generation the game already has
on PC, and converted PS5 games have none.

#### Why some games stop at 60 FPS

A game can only go above 60 FPS when the display runs at 120 Hz or more **and** the game has a 120 Hz mode
(`attribute3` bit `0x40` in its `param.json`). Games can also limit themselves. The game's Overview page shows its
frame rate and names the reason when it can.

#### When a game closes right after it starts

NovaPS5 shows the reason and keeps the game's output in `%APPDATA%\com.novaps5.app\logs`. Not every PS5 game
runs: that depends on what AnyPS5 supports, and a newer AnyPS5 version may help. Update it in Settings, then use
**Compatibility ▸ Reinstall**.

Some games ask for a trophy their own data does not define, which AnyPS5 treats as a fatal error. **Compatibility ▸
Trophies ▸ Placeholders** hides the game's trophy file (it is renamed, not deleted) so AnyPS5 answers with
placeholders. NovaPS5 does this by itself when the test after an install fails for that reason.

## Credits

| Project | Author | What it does here | License |
| --- | --- | --- | --- |
| [**AnyPS5**](https://github.com/boykopovar/AnyPS5) | [@boykopovar](https://github.com/boykopovar) | **The conversion engine.** SELF/fSELF unwrapping, ELF relinking, runtime libraries, and the update feed NovaPS5 pulls the runtime from. | GPL-2.0 |
| [Tauri](https://tauri.app/) | Tauri contributors | Desktop shell | Apache-2.0 / MIT |
| [React](https://react.dev/), [Vite](https://vite.dev/), [Tailwind CSS](https://tailwindcss.com/), [Radix UI](https://www.radix-ui.com/), [lucide](https://lucide.dev/) | their authors | User interface | MIT / ISC |
| [Manrope](https://github.com/sharanda/manrope) | Mikhail Sharanda | Typeface | OFL-1.1 |
| [CPython](https://www.python.org/) | Python Software Foundation | Runs AnyPS5's unwrap script inside the app | PSF-2.0 |

NovaPS5's own contribution — the library UI, the import/validate/install pipeline, the compatibility
preflight, the launch-test verdict, the update check and the packaging — is by **Nova Crafted**.

## License

NovaPS5 is released under the **GNU General Public License v2.0 or later** — see [`LICENSE`](LICENSE).

It is not a free choice: NovaPS5 redistributes tooling from [AnyPS5](https://github.com/boykopovar/AnyPS5),
which is licensed GPL-2.0 (its unwrap script and the relinker + runtime libraries it ships and updates
from AnyPS5's releases). A program that includes GPL-2.0 code must itself be distributed under the GPL,
so the same terms cover this project, and the full corresponding source is in this repository.

If you fork NovaPS5 or ship a build, keep the license, keep the credits above, and point your users at
[AnyPS5](https://github.com/boykopovar/AnyPS5) for the engine.

## Project layout

| Path | Purpose |
| --- | --- |
| `src-tauri` | Tauri app shell, Rust commands, permissions, and bundle configuration |
| `src/renderer` | React UI (library, games catalog, detail, settings, install dialog, bootstrap) |
| `src/shared` | Types shared between the UI and the Tauri bridge |
| `scripts` | Runtime/python setup, icon generation, AnyPS5's `unwrap_self.py` |
| `public` | Brand assets (`icon.png`, `logo.png`, `favicon.ico`) |
| `build` | Installer/exe icon + the icon generator script |
| `docs` | Release notes and the self-hosted catalog format |
| `resources/store` | Example self-hosted catalog |

## Notes

- Use dumps of games you own. NovaPS5 is a local converter — the Games catalog only reads metadata
  from the PlayStation Store; installs come from archives or dumps you supply.
- Text is selectable everywhere it is useful (paths, errors) — `Ctrl+C`, right-click →
  Copy, or `Ctrl+A`.
- The conversion runtime (relinker + libraries) comes from the
  [AnyPS5 releases](https://github.com/boykopovar/AnyPS5/releases) and can be updated from Settings.
