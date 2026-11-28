# Cinematics

A local CS2 replay workspace with demo analysis, POV sequence planning, a render queue, and separate input overlay exports. It runs without an account or a render entitlement.

## Run

Double-click **Start Cinematics.cmd** to open the app in your browser. Keep its window open while using Cinematics.

For a fresh setup, install Node.js 24 or newer and run `npm.cmd install` in this folder. To start from a terminal, run:

```powershell
npm.cmd start
```

Open the `http://127.0.0.1:...` address printed in the terminal. The server binds only to the local computer.

Choose a Steam replay from the demo library, enter a local `.dem` path, or browse for a file. Browsed files are copied into the workspace's replay library. In **Players**, select a player and a kill, death, or utility moment to inspect the radar. The radar and demo thumbnails use the installed CS2 map archives. Demos without a supported overview show relative player positions.

Open **Video generator → Create clips** to select players, event types, rounds, weapons, POV, and timing. Nearby kills and deaths with the same POV group by padded timing within a round. Utility Enemy POV targets come from recorded flashes and damage. Full-round clips start after freeze time and end when the player dies or the round ends. Turn on **Replace existing clips** to start over. Select a timeline bar to edit its clip, or use the table checkboxes to merge compatible clips or delete a selection. **Clip settings** can apply changes to the selection, a timeline group, or all clips. Saved presets and projects live under `projects/`.

In **Cinematic**, set a start tick and choose **Open editor**. In CS2, use **F9** for the free camera, **F5** to add keyframes, **F6** to preview the path, and **F7** and **F8** to start and finish recording. Paths can be saved from the CS2 console and loaded in a clip's **Visual** settings. End a recording and save any camera path before closing the session. [HLAE camera path commands](https://github.com/advancedfx/advancedfx/wiki/Source:mirv_campath)

**Import POV sequences** reads local cs.chrono player POV jobs. It brings in resolution, output and motion blur capture rates, supported encoders, warm-up ticks, game audio, X-ray, field of view, and death notice settings. The import reports recognized settings that it cannot apply. Use **Edit settings** beside a sequence for individual overrides.

## Rendering

**Queue overlay only** exports WASD and mouse buttons, with optional Shift, Ctrl, and Space. Pick a press color and choose when extra keys appear. The output has a green background for chroma keying. Select **Start queue** to run queued jobs in order or **Start** to run a single job. Outputs are written under `renders/`. Input states depend on the data recorded in the demo.

**Add to queue** adds an offline capture job. Each job loads the replay once and records its clips in one CS2 session. Choose MP4 video or an uncompressed image sequence in **Advanced render settings**. Recording settings can request a separate EXR depth layer. MP4 capture uses HLAE and FFmpeg, then muxes game audio if enabled. **Concatenate clips** also writes a joined MP4 and, when enabled, a joined input overlay. Close any existing CS2 session before starting a capture job.

In **Clip settings → Interface**, choose **Native player HUD** to use the WangChuDi HLAE fork's in-game HUD. Set **Native HUD radar** to **Hide** to remove just the radar. **Player-style demo HUD** uses CS2's standard replay HUD with a round radar and a simplified team counter. Capture hides the playback controls and TrueView status independently of the selected HUD. [Fork feature guide](https://github.com/WangChuDi/advancedfx/blob/078ab89d96a106fbd8ace449b1b77b4aa06009b1/README.md)

Enable **Permanent death notices** under **Interface** to carry the kill feed across consecutive enabled clips with the same player filter. The replay plays through gaps to preserve the feed, so clips spaced far apart take longer. Under **Kill feed players**, select the players whose kills and deaths you want in the feed. **Show all players** restores the full feed. In **Recording**, **Mute game music** silences music while keeping effects and voices. Cinematic has the same options and a POV player selector for the native HUD. [HLAE death notice controls](https://github.com/advancedfx/advancedfx/wiki/Source2:mirv_deathmsg)

The native mode uses the verified WangChuDi prerelease 111 hook for Steam build `26879581`, installed in `.tools/hlae-pov-2.193.2`. To restore that portable setup, copy the stock `.tools/hlae-2.193.2` installation to that folder and extract the release's Windows x64 ZIP into its `x64` subfolder. Keep the included notices. The app checks the game build and hook SHA-256 before running native capture. [WangChuDi prerelease 111](https://github.com/WangChuDi/advancedfx/releases/tag/prerelease-111-078ab89d96a106fbd8ace449b1b77b4aa06009b1)

The app uses the portable HLAE build in `.tools/` when present and configures its FFmpeg path. Set `CINEMATICS_HLAE`, `CINEMATICS_CS2`, or `CINEMATICS_FFMPEG` to select a different installed executable. Configure the FFmpeg path in HLAE when using an external HLAE install. Put FFprobe next to FFmpeg and `x64/AfxHookSource2.dll` relative to HLAE. Failed MP4 attempts show which stage failed and keep FFmpeg's report under the attempt folder when it starts.

## Verification and limits

The browser workflow was checked with an installed Mirage replay, and Cinematic launched and closed an idle CS2 session. A prior completed Cinematics job contains 656 video frames at 1920 × 1080 and 60 FPS, plus game audio. Joining two copies yielded 1,312 frames with AAC audio. The new EXR layer and interactive camera controls still need a completed live recording. TrueView, cosmetics, workshop map substitution, downloads, and some advanced visual settings remain open.

`npm.cmd test` runs the planner checks. Demo parsing uses the MIT-licensed [demoparser2](https://github.com/LaihoE/demoparser) package. The capture script uses [AdvancedFX's Source 2 scripting and recording interfaces](https://github.com/advancedfx/advancedfx/wiki/Source2:Commands).
