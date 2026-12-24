# <img src="public/cinematics.svg" width="44" height="44" align="absmiddle" alt=""> cs.cinematics

Browse kills and utility plays in CS2 demos and replay them on the radar. Render clips from a player’s POV or build your own shots with camera keyframes.

![cs.cinematics walkthrough showing local and Valve demos, Players, Video generator, Cinematic, Render queue, and Settings](docs/walkthrough.gif)

## Quick start

1. On Windows 10 or 11 x64, install [Node.js 24 or newer](https://nodejs.org/en/download).
2. [Download and extract the ZIP](https://github.com/qBrt-os/cs.cinematics/archive/refs/heads/main.zip) or clone the repository.
3. Double-click [Setup Cinematics.cmd](Setup%20Cinematics.cmd) and wait for setup to finish.
4. Double-click [Start Cinematics.cmd](Start%20Cinematics.cmd). Keep the launcher open while you work.

**To update**, close cs.cinematics and CS2, then run **Setup Cinematics.cmd** again. Setup checks GitHub for changes and updates capture tools as needed. Start skips the update check. [Updating older installs and troubleshooting](docs/setup.md#updates)

For demo analysis and clip planning only, run `npm.cmd install` and then `npm.cmd start`. Game capture requires CS2 and the capture tools.

## From replay to video

| Screen | What to do |
| --- | --- |
| **Demo manager** | Manage local demos, import a `.dem` file, or [download recent Valve replays](docs/setup.md#download-demos). |
| **Players** | Pick a player and select an event. The radar plays through the remaining listed events in that round. |
| **Video generator** | Create POV clips, edit the timeline, select capture settings, or export a separate input overlay. |
| **Render queue** | Start or pause jobs, inspect clip results, and check saved file sizes. Exports go to `renders/`. |
| **Cinematic** | Position the camera in CS2, then edit keyframes, preview a path, and record shots from the browser. |
| **Settings** | Check capture tool paths and adjust the workspace appearance. |

## Guides

- [Setup, tool paths, and Native player HUD compatibility](docs/setup.md)
- [Clip planning, render settings, and Cinematic hotkeys](docs/capture.md)

## Development

The loopback server starts in `app.js`. The browser UI lives in `public/`, replay and capture code in `src/`, and tests in `test/`. There is no frontend build step.

Run `npm.cmd test` for the fixture suite. EXR capture still needs dedicated live verification. Demo parsing uses [demoparser2](https://github.com/LaihoE/demoparser). Capture uses [AdvancedFX](https://github.com/advancedfx/advancedfx/wiki/Source2:Commands).
