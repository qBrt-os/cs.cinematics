# Cinematics

A local CS2 replay workspace with demo analysis, POV sequence planning, a render queue, and separate input overlay exports. It runs without an account or a render entitlement.

## Quick start on Windows x64

1. Install Node.js 24 or newer. [Node.js downloads](https://nodejs.org/en/download)
2. Double-click [Setup Cinematics.cmd](./Setup%20Cinematics.cmd) in the project folder. Wait for **Setup complete**.
3. Double-click [Start Cinematics.cmd](./Start%20Cinematics.cmd). Keep the launcher open while using Cinematics. If you start it with `npm.cmd start`, open the `127.0.0.1` address printed in the terminal.

Setup downloads and verifies FFmpeg, HLAE, and the Native player HUD hook, installs the Node.js dependencies, and reports whether Native player HUD is available. Rerun setup if a download fails. It reuses complete installations and backs up any tool folder it replaces.

For demo analysis and clip planning only, run `npm.cmd install` in the project folder in place of step 2. An installed copy of CS2 supplies the Steam replay library and map overviews, and is required for game capture. Presets and imported replays are saved under `projects/`, and exports go to `renders/`.

Render, overlay, Cinematic, and clip creation preferences are saved in a browser cookie. Saved projects still carry their own render settings.

### If Native player HUD is unavailable

Setup and the in-app HUD controls show the reason. This mode requires **CS2 Steam build `26879581`** and the exact DLL from WangChuDi prerelease 111. If the installed build differs, choose **Demo HUD** with a version of HLAE compatible with your game build. If Cinematics cannot find your CS2 build, set `CINEMATICS_CS2` as described below.

## Manual capture tool setup

Create `.tools` in the project folder and install the tools you need. Git ignores this folder, so each new checkout needs its own copy.

- **FFmpeg** is required for MP4 capture, overlays, and the Cinematic editor. Extract a Windows build so that `ffmpeg.exe` and `ffprobe.exe` are both in `.tools/ffmpeg/bin/`. You can also set `CINEMATICS_FFMPEG` to the full path of an existing `ffmpeg.exe`. [FFmpeg Windows builds](https://www.ffmpeg.org/download.html#build-windows)
- **HLAE** is required for CS2 capture and the Cinematic editor. Extract `hlae_2_193_2.zip` so that `.tools/hlae-2.193.2/HLAE.exe` and `.tools/hlae-2.193.2/x64/AfxHookSource2.dll` are in place. Cinematics configures FFmpeg for this portable install. To use a different HLAE for standard HUD modes, set `CINEMATICS_HLAE` to its executable and configure FFmpeg in that installation. [HLAE 2.193.2 release](https://github.com/advancedfx/advancedfx/releases/tag/v2.193.2)
- **CS2** is required for game capture. Cinematics looks under the default Steam install. If CS2 is in another Steam library, set `CINEMATICS_CS2` to the full path of `game/bin/win64/cs2.exe` within that library.

Open **Settings** to check detected paths, set tool overrides, or change the workspace theme, background, scale, and language. Restart Cinematics after saving path changes. The Spanish setting translates the main navigation and common controls. Some clip controls and diagnostic messages use English.

Environment variables take precedence over saved path overrides. Set them in PowerShell before starting the app from the same window. For example, if CS2 is in a Steam library on `D:`:

```powershell
$env:CINEMATICS_CS2 = 'D:\SteamLibrary\steamapps\common\Counter-Strike Global Offensive\game\bin\win64\cs2.exe'
npm.cmd start
```

### Native player HUD setup

1. Copy `.tools/hlae-2.193.2` to `.tools/hlae-pov-2.193.2`. The copy should contain `HLAE.exe` at its root.
2. Extract `AfxHookSource2-078ab89d96a1-windows-x64.zip` into `.tools/hlae-pov-2.193.2/x64/`, replacing `AfxHookSource2.dll`. Keep the bundled notices. [WangChuDi prerelease 111](https://github.com/WangChuDi/advancedfx/releases/tag/prerelease-111-078ab89d96a106fbd8ace449b1b77b4aa06009b1)
3. Run `node -p "require('./render').nativeHudStatus()"` from the project folder. If it prints `{ available: true }`, restart Cinematics and select **Native player HUD** in **Clip settings → Interface → HUD** or **Cinematic → HUD**. In Cinematic, also choose a POV player.

## Plan clips

Choose a Steam replay from the demo library, enter a local `.dem` path, or browse for a file. Browsed files are copied into the workspace's replay library. In **Players**, select a player and a kill, death, or utility moment to inspect the radar. The radar and demo thumbnails use the installed CS2 map archives. Demos without a supported overview show relative player positions.

Choose **Play moment** to replay the nearby recorded player positions, weapon fire, and damage. Pause or drag the replay position slider to inspect a specific tick.

Open **Video generator → Create clips** to select players, event types, rounds, weapons, POV, and timing. Nearby kills and deaths with the same POV group by padded timing within a round. Utility Enemy POV targets come from recorded flashes and damage. Full-round clips start after freeze time and end when the player dies or the round ends. Turn on **Replace existing clips** to start over. Select a timeline bar to edit its clip, or use the table checkboxes to merge compatible clips or delete a selection. **Clip settings** can apply changes to the selection, a timeline group, or all clips. Saved presets and projects live under `projects/`.

In **Cinematic**, set a start tick and choose **Open editor**. **F2** cycles saved appearance presets, **F3** selects the next POV player, **F4** toggles playback, and **F10/F11** seek to the previous or next replay moment. **F12** prints status in the CS2 console. Use **F9** for the free camera, **F5** to add keyframes, and **F6** to preview the path. **F7** starts recording and resumes demo playback, and **F8** finishes recording. Paths can be saved from the CS2 console and loaded in a clip's **Visual** settings. End a recording and save any camera path before closing the session. [HLAE camera path commands](https://github.com/advancedfx/advancedfx/wiki/Source:mirv_campath)

In the clip editor, use **Interface** to hide assists or keep death notices for the replay. Turning off **Permanent death notices** restores the previous duration setting. **Recording** has independent checkboxes for voice chat, radio, and music. **Mute radio** covers spoken callouts and round-win announcements. **Visual** offers motion blur and depth-of-field presets.

Enable **Near depth-of-field blur** alongside a blur preset to soften foreground geometry. **Environment** provides fog, sky and cloud colors, team smoke and X-ray colors, and the **Skybox gallery**. The gallery lists CS2's shipped materials and can preview the selected skybox in a new Cinematic session. A custom pack can include a PNG preview and must have its compiled `.vmat_c` and `.vtex_c` assets built for `materials/skybox/cinematics/PACK_NAME/`.

Fog and the sky, smoke, and X-ray controls run in CS2. [HLAE sky controls](https://github.com/advancedfx/advancedfx/wiki/Source2%3Amirv_sky) · [HLAE color controls](https://github.com/advancedfx/advancedfx/wiki/Source2%3Amirv_colors)

When a clip with radio enabled follows a muted clip, Cinematics opens a fresh CS2 session to restore the announcements.

**Import POV sequences** reads local cs.chrono player POV jobs. It brings in resolution, output and motion blur capture rates, supported encoders, warm-up ticks, game audio, player voice muting, X-ray, field of view, depth-of-field presets, and death notice settings. Depth-of-field presets use Cinematics' own blur distances. The import reports recognized settings that it cannot apply.

## Rendering

**Queue overlay only** exports a separate green-screen MP4 with **M1 W M2** above **A S D**. Optional Shift, Ctrl, and Space appear on the bottom row. Choose a preset and adjust the highlight color and keys in the overlay dialog. Input states depend on the data recorded in the demo.

Select **Start queue** to render in order or **Start** to render one job. **Pause after job** allows the current render to finish. Resume the batch with **Resume queue**. **Remove** hides the job and keeps its files. Expand **Clip results** to see each clip's status and locate its outputs. The queue shows approximate disk requirements and free space. Outputs are written under `renders/`.

**Add to queue** adds an offline capture job. Each job loads the replay once and records its clips in one CS2 session. Choose MP4 video or an uncompressed image sequence in **Advanced render settings**. Recording settings can request a separate EXR depth layer. MP4 capture uses HLAE and FFmpeg, then muxes game audio if enabled. **Concatenate clips** also writes a joined MP4 and, when enabled, a joined input overlay. Close any existing CS2 session before starting a capture job.

The default **Demo HUD** uses CS2's standard replay layout. In **Clip settings → Interface**, choose **Native player HUD** to use the WangChuDi HLAE fork's in-game HUD. Check **Hide Native HUD radar** to hide the radar. Capture hides the playback controls and TrueView status independently of the selected HUD. [Fork feature guide](https://github.com/WangChuDi/advancedfx/blob/078ab89d96a106fbd8ace449b1b77b4aa06009b1/README.md)

Enable **Permanent death notices** under **Interface** to carry the kill feed across consecutive enabled clips with the same player filter. Cinematics fast-forwards through long gaps at up to 8× to preserve the feed, then returns to normal speed before the next clip warms up. Under **Kill feed players**, select the players whose kills and deaths you want in the feed. **Show all players** restores the full feed. In **Recording**, **Mute game music** silences music while keeping effects and voices. Cinematic has the same options and a POV player selector for the native HUD. [HLAE death notice controls](https://github.com/advancedfx/advancedfx/wiki/Source2:mirv_deathmsg)

Completed renders keep their finished clips, requested overlays and layers, optional joined files, and job details. Enable **Keep intermediate files** under **Advanced render settings** to also save raw captures, separate audio used for MP4s, and render diagnostics. Failed or stopped jobs keep their working files for recovery.

Choose **AV1 · AMD** under **Advanced render settings → Video encoder** for AV1 MP4 exports. It requires an AMD GPU and FFmpeg build that support AV1 encoding. Cinematics checks both before launching CS2. H.264 is the default. AV1 uses constant quantization, with lower values preserving more detail and usually producing larger files. Quality numbers use each codec's own scale.

Failed MP4 attempts show which stage failed and keep FFmpeg's report under the attempt folder when it starts.

**Advanced render settings** controls TrueView, audio bitrate, and additional FFmpeg and CS2 options. Choose **Matching demo builds** for Valve's normal TrueView mode or **Try on every demo** to request it on older builds. The demo must contain the relevant playback data. FFmpeg overrides accept encoder settings such as `-g 120 -bf 2`. CS2 launch options accept flags such as `-nojoy -noborder`. [Valve's TrueView release notes](https://www.counter-strike.net/newsentry/578276333072678914)

## Development

Run `npm.cmd test` to check clip planning, render commands, and capture-script behavior. A live recording is still needed to verify the EXR depth layer and the full interactive camera-path workflow. Cosmetics, Workshop map substitution, and demo downloads remain open.

Demo parsing uses the MIT-licensed [demoparser2](https://github.com/LaihoE/demoparser) package. The capture script uses [AdvancedFX's Source 2 scripting and recording interfaces](https://github.com/advancedfx/advancedfx/wiki/Source2:Commands).
