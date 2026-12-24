# Setup and troubleshooting

cs.cinematics runs on Windows x64 with Node.js 24 or newer. [Node.js downloads](https://nodejs.org/en/download)

## Install and start

1. Run [Setup Cinematics.cmd](../Setup%20Cinematics.cmd). Setup verifies the downloads, installs dependencies, and keeps backups when it replaces a tool. You can run it again if a download fails.
2. Run [Start Cinematics.cmd](../Start%20Cinematics.cmd) and keep the launcher open. If you use `npm.cmd start`, open the loopback address printed in the terminal.

For local demo import and clip planning, `npm.cmd install` is sufficient. CS2 supplies the installed replay library and map overviews. Capture requires CS2 and HLAE. MP4 capture, input overlays, and the Cinematic editor also use FFmpeg.

## Updates

Close cs.cinematics and CS2, then run **Setup Cinematics.cmd**. Setup checks the official GitHub `main` branch before running the installer. If GitHub is unavailable, setup continues with local files. Missing tools and dependencies may still need internet access.

- **Git** — Setup fast-forwards clean checkouts of `main` with the official repository as `origin`. It skips local edits, other branches and diverged history. For a version from before the updater, run `git pull --ff-only` once first.
- **ZIP** — Run Setup while online after extracting the latest ZIP. It verifies the files against GitHub and saves their identifiers in `.tools/zip-files.json`. Later runs download only changed files and back up replaced or removed files under `.tools/`. Setup skips the update if it detects edits or cannot verify the initial copy.

For an older or unverifiable ZIP, extract a fresh copy into a new folder. Copy your `projects` and `renders` folders across and keep the original until you have checked your work. If Windows blocks the downloaded PowerShell script, check that the ZIP came from the official repository, then right-click the ZIP, select **Properties → Unblock** and extract it again.

Setup verifies the portable FFmpeg and FFprobe binaries against the pinned build. It backs up an outdated copy before replacing it. Custom tool paths are left alone.

## Download demos

Run setup once to install [boiler-writter](https://github.com/akiver/boiler-writter/releases/tag/v1.7.0). Sign in to the Steam desktop client, close CS2, then choose **Demo manager → Valve demos → Refresh matches**. Steam may briefly show CS2 as running. cs.cinematics looks up player names and avatars on Steam Community.

Select a match, then **Download demo → Import demo**. The replay and its `.dem.info` file go into CS2’s `game/csgo/replays` folder. Existing downloads can be imported immediately. If a recording has expired, check **Demo manager** for a local copy.

## Use an existing tool installation

Open **Settings** to check or override detected paths. Restart cs.cinematics to apply changes. Environment variables take precedence over paths saved in Settings.

| Tool | Default or override |
| --- | --- |
| CS2 | The default Steam library. Point `CINEMATICS_CS2` to `game/bin/win64/cs2.exe` for another installation. |
| FFmpeg | `.tools/ffmpeg/bin/ffmpeg.exe`, with `ffprobe.exe` alongside it. Set `CINEMATICS_FFMPEG` to override it. [FFmpeg builds](https://www.ffmpeg.org/download.html#build-windows) |
| HLAE | `.tools/hlae-2.193.2/HLAE.exe`, with `x64/AfxHookSource2.dll` in the same installation. With a custom `CINEMATICS_HLAE` path, configure FFmpeg in that HLAE installation. [HLAE 2.193.2](https://github.com/advancedfx/advancedfx/releases/tag/v2.193.2) |

For example, in PowerShell:

```powershell
$env:CINEMATICS_CS2 = 'D:\SteamLibrary\steamapps\common\Counter-Strike Global Offensive\game\bin\win64\cs2.exe'
npm.cmd start
```

## Native player HUD

Verified on **CS2 Steam build `27459479`** with WangChuDi prerelease 117. After updating cs.cinematics, close CS2 and run **Setup Cinematics.cmd** to install the pinned hook. Setup backs up the previous installation.

On newer CS2 builds, cs.cinematics asks for confirmation when you queue a Native player HUD render. Try a short clip first. If the HUD looks wrong or CS2 crashes, use **Demo HUD** with a compatible HLAE build. If CS2 updates again before capture, refresh cs.cinematics and queue the job again. An unreadable build, an older build, or a missing or mismatched hook blocks Native player HUD.

For manual installation, copy the HLAE installation to `.tools/hlae-pov-2.193.2`. Extract the Windows x64 prerelease 117 ZIP into its `x64/` folder, replacing `AfxHookSource2.dll`. Keep the bundled notices. [WangChuDi prerelease 117](https://github.com/WangChuDi/advancedfx/releases/tag/prerelease-117-d55492019e789e957f5fac43214a763e44c20f43)

Run `node -p "require('./src/render').nativeHudStatus()"` from the project folder. When it reports `available: true`, select **Native player HUD** in **Video generator → Clip settings → Interface**.

## Local files

- `projects/` holds imported demos, saved projects, presets, and workspace settings.
- `renders/` holds exported files and render job details.
- `.tools/` holds the capture tools.

The browser remembers render and overlay choices. Projects also carry their own render settings. Workspace settings include theme, background, scale, and language. Spanish covers the main navigation and common controls.
