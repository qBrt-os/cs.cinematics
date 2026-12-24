# Working on cs.cinematics

cs.cinematics is a local Windows x64 app for analyzing CS2 demos, planning clips, and capturing footage. It uses Node.js 24 or newer. The browser UI is served directly from `public/index.html` and has no frontend build step.

## Project map

- `app.js` serves the loopback API and handles replay imports, saved projects, and render jobs.
- `public/clip-events.js` matches events for both the round picker and clip planner. `public/input-overlay.js` shares overlay styling and placement between the browser preview and renderer.
- `src/demo.js` parses replay events and plans clips. `src/maps.js` reads map overviews from the installed game.
- `src/render.js` selects capture tools, checks Native player HUD compatibility, and builds capture and encoding jobs. The capture and Cinematic scripts under `src/` run inside HLAE.
- `test/` contains the Node test suite. `docs/` contains setup and capture guides.
- `Setup Cinematics.cmd` runs `setup.ps1` for first-time setup. `Start Cinematics.cmd` launches the app and opens the browser.

## Changes and verification

- Run `npm.cmd test` after code or setup changes. The tests use the installed Node dependencies and run without Steam, HLAE, or FFmpeg. Use `npm.cmd start` to check the browser workflow.
- Keep demo import and clip planning usable with just the Node dependencies. Treat Steam and the capture tools as optional until a feature needs them. Use the current project, preset, and settings formats directly.
- When changing setup, check a fresh Windows checkout and a second run. Keep tool archives pinned by URL and SHA-256. Verify downloads before replacing an installation and preserve any files that setup replaces.
- When updating Native player HUD, update the archive and DLL hashes in `setup.ps1`, the DLL hash and verified Steam build in `src/render.js`, and the compatibility instructions in `docs/setup.md`. Keep the build and hash checks in place.
- Verify changes that affect in-game rendering with a local demo and a compatible CS2 install when available. Report which checks used fixtures and whether live capture completed.
- When refreshing `docs/walkthrough.gif`, show every main page, scroll to reveal content below the fold, and hide scrollbars. Use sample data so the public GIF contains no personal paths or account details.
- Keep installed tools, dependencies, replays, presets, render output, and research artifacts out of Git. The local locations include `.tools/`, `node_modules/`, `projects/`, `renders/`, `analysis/`, and `screenshots/`.
