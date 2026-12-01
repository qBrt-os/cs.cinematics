# Setup and troubleshooting

Cinematics runs on Windows x64 with Node.js 24 or newer. [Node.js downloads](https://nodejs.org/en/download)

## Install and start

1. Run [Setup Cinematics.cmd](../Setup%20Cinematics.cmd). Setup verifies the downloads, installs dependencies, and keeps backups when it replaces a tool. You can run it again if a download fails.
2. Run [Start Cinematics.cmd](../Start%20Cinematics.cmd) and keep the launcher open. If you use `npm.cmd start`, open the loopback address printed in the terminal.

For local demo import and clip planning, `npm.cmd install` is sufficient. CS2 supplies the installed replay library and map overviews. Capture requires CS2 and HLAE. MP4 capture, input overlays, and the Cinematic editor also use FFmpeg.

## Use an existing tool installation

Open **Settings** to check or override detected paths. Restart Cinematics to apply changes. Environment variables take precedence over paths saved in Settings.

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

This mode requires **CS2 Steam build `27045800`** and the exact DLL from WangChuDi prerelease 111. Setup installs the pinned hook and checks compatibility. Choose **Demo HUD** with a compatible HLAE build if Native player HUD is unavailable.

For manual installation, copy the HLAE installation to `.tools/hlae-pov-2.193.2`. Extract the Windows x64 prerelease 111 ZIP into its `x64/` folder, replacing `AfxHookSource2.dll`. Keep the bundled notices. [WangChuDi prerelease 111](https://github.com/WangChuDi/advancedfx/releases/tag/prerelease-111-078ab89d96a106fbd8ace449b1b77b4aa06009b1)

Run `node -p "require('./src/render').nativeHudStatus()"` from the project folder. When it reports `available: true`, select **Native player HUD** in **Clip settings → Interface** or **Cinematic → HUD**. In Cinematic, also select a POV player.

## Local files

- `projects/` holds imported demos, saved projects, presets, and workspace settings.
- `renders/` holds exported files and render job details.
- `.tools/` holds the capture tools.

The browser remembers render and overlay choices. Projects also carry their own render settings. Workspace settings include theme, background, scale, and language. Spanish covers the main navigation and common controls.
