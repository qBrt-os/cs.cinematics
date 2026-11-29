# Cinematics

Analyze Counter-Strike 2 replays, turn match moments into clips, and capture footage on Windows. Cinematics runs locally and works without an account.

![Cinematics walkthrough showing Players, Video generator, Cinematic, Render queue, and Settings](docs/walkthrough.gif)

## Quick start

1. Install [Node.js 24 or newer](https://nodejs.org/en/download).
2. Double-click [Setup Cinematics.cmd](Setup%20Cinematics.cmd) and wait for setup to finish.
3. Double-click [Start Cinematics.cmd](Start%20Cinematics.cmd). Keep the launcher open while you work.

For demo analysis and clip planning only, run `npm.cmd install` and then `npm.cmd start`. Game capture requires CS2 and the capture tools.

## From replay to video

| Screen | What to do |
| --- | --- |
| **Players** | Import a replay, pick a player, and select an event. The radar plays through the remaining listed events in that round. |
| **Video generator** | Create POV clips, edit the timeline, select capture settings, or export a separate input overlay. |
| **Render queue** | Start or pause jobs, inspect clip results, and check saved file sizes. Exports go to `renders/`. |
| **Cinematic** | Open the in-game editor for free-camera shots, camera paths, and manual recording. |
| **Settings** | Check capture tool paths and adjust the workspace appearance. |

## Guides

- [Setup, tool paths, and Native player HUD compatibility](docs/setup.md)
- [Clip planning, render settings, and Cinematic hotkeys](docs/capture.md)

## Development

The loopback server starts in `app.js`. The browser UI lives in `public/`, replay and capture code in `src/`, and tests in `test/`. There is no frontend build step.

Run `npm.cmd test` for the fixture suite. EXR capture and the full in-game camera-path workflow still need dedicated live verification. Demo parsing uses [demoparser2](https://github.com/LaihoE/demoparser). Capture uses [AdvancedFX](https://github.com/advancedfx/advancedfx/wiki/Source2:Commands).
