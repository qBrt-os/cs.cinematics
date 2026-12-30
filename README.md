# <img src="public/cinematics.svg" width="44" height="44" align="absmiddle" alt=""> cs.cinematics

![cs.cinematics walkthrough showing local and Valve demos, Players, Video generator, Cinematic, Render queue, and Settings](docs/walkthrough.gif)

<details>
<summary><strong>Features</strong></summary>

### Find a play

- [Download recent Valve matches](docs/setup.md#download-demos), browse your CS2 replay folder, or import a `.dem` file.
- Compare players round by round. Select a kill or utility play to follow the action on the radar through the rest of the round.

### Build a clip

- Filter by player, event, round and weapon. Set how much time to keep before and after each event, then combine nearby plays.
- Record the attacker’s view, switch to the victim’s view, or append a victim POV replay after each kill.
- For free-camera shots, position the camera in CS2, edit keyframes in the browser and preview the path before recording.

### Customize the shot

- **HUD and radar** — Choose the demo HUD, native player HUD, death notices only or no HUD. With the native HUD, resize, zoom, center, rotate or hide the radar.
- **Kill feed** — Choose which players appear, customize colors, hide assists and keep notices on screen for a set time or the whole round.
- **Camera and focus** — Override the field of view, import an HLAE camera path, adjust motion blur and depth of field, or blur objects close to the camera.
- **Visibility** — Toggle player and utility X-ray, trace grenade paths and set separate smoke and X-ray colors for each team. Hide flash effects or the end-of-match lineup.
- **Environment** — Swap the skybox, tint the sky and clouds, or add rain or snow. Adjust weather intensity and distance, then pair it with a wet or frosted weapon.
- **Input overlay** — Arrange keys, mouse buttons and a velocity graph on a grid. Choose shapes and fonts, then set separate colors for idle and pressed keys. Place the overlay in the video or export it separately.
- **Audio and editing** — Mute music, voice chat and radio calls independently. Export an EXR depth layer for compositing.

### Render and export

- Save graphics profiles and queue multiple clips. Export individual clips or join them into one video.
- Encode H.264 on the CPU or a supported AMD or NVIDIA GPU. AV1 requires a compatible AMD or NVIDIA GPU.
- Find finished videos and image sequences in `renders/`. See the [capture guide](docs/capture.md) for presets and hotkeys.

</details>

## Quick start

1. On Windows 10 or 11 x64, install [Node.js 24 or newer](https://nodejs.org/en/download).
2. [Download and extract the ZIP](https://github.com/qBrt-os/cs.cinematics/archive/refs/heads/main.zip) or clone the repository.
3. Double-click [Setup Cinematics.cmd](Setup%20Cinematics.cmd) and wait for setup to finish.
4. Double-click [Start Cinematics.cmd](Start%20Cinematics.cmd). Keep the launcher open while you work.

**To update**, close cs.cinematics and CS2, then run **Setup Cinematics.cmd** again. Setup checks GitHub for changes and updates capture tools as needed. Start skips the update check. [Updating older installs and troubleshooting](docs/setup.md#updates)

For demo analysis and clip planning only, run `npm.cmd install` and then `npm.cmd start`. Game capture requires CS2 and the capture tools.

## Guides

- [Download recent Valve replays](docs/setup.md#download-demos)
- [Setup, tool paths, and Native player HUD compatibility](docs/setup.md)
- [Clip planning, render settings, and Cinematic hotkeys](docs/capture.md)

## Development

The loopback server starts in `app.js`. The browser UI lives in `public/`, replay and capture code in `src/`, and tests in `test/`. There is no frontend build step.

Run `npm.cmd test` for the fixture suite. EXR capture still needs dedicated live verification. Demo parsing uses [demoparser2](https://github.com/LaihoE/demoparser). Capture uses [AdvancedFX](https://github.com/advancedfx/advancedfx/wiki/Source2:Commands).
