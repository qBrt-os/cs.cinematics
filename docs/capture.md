# Capture guide

## Demos and clips

Select **Demo manager** in the sidebar to open the **Demo importer**. Open or remove entries under **Loaded demos**. Load a replay under **Local CS2 demos**, or select **Import from file** to copy a `.dem` into the library. **Use a file path** opens a demo in place. Click a card in the sidebar to switch demos. Previews use the map images available in your CS2 installation. Removing an entry closes its workspace and keeps its replay file and saved projects on disk.

In **Players**, click an event row to replay the action through the remaining events in that round. The white ring marks your player, arrows show facing direction and yellow pulses mark utility detonations. Change playback speed, pause or scrub to review a fight. After zooming manually, use **Fit action** to restore automatic framing. Demos without a supported map overview still show relative player positions.

In **Video generator → Create clips**, choose players, event type and POV. Only matching rounds appear. A badge like **R10 ×3** means three events match across the selected players before grouping. Filter by weapon or utility to narrow the list.

Nearby kills and deaths with the same POV can be grouped within a round. Full-round clips start after freeze time and end when the player dies or the round ends. Use the timeline or clip table to edit or merge compatible clips. Apply clip settings to selected clips, a group, or the whole project.

For **Kills** with **Selected player** POV, enable **Append victim POV replays** to follow each clip with the victims’ views in kill order. Each replay starts 1.2 seconds before the kill and ends 0.75 seconds after it, with HUD, X-ray and voice chat off. Victims without a usable Steam ID are skipped. Edit the replays individually or enable **Concatenate clips** for a single video in clip order. Choose **Enemy** POV instead for the victims’ views alone.

## Weather and surface effects

Choose **Weather** and **Surface effect** in a clip's **Environment** settings or in **Cinematic → Scene** before opening CS2. Rain and snow can appear indoors. For a Train-style look, pair **Rain** with **Wet** to add reflections to exposed surfaces. Rain uses Train's falling rain effect. Drips and splashes depend on the map.

**Weather intensity** defaults to 100%. Nearby weather uses CS2's original emission rate and snowflake size. Rain streaks are brighter than Train's to stay visible with motion blur. Above 100%, the app also brightens rain and enlarges snowflakes. At 0%, only the selected surface effect applies.

**Weather distance** sets the horizontal spawn radius in game units. Near (175) keeps weather close to the camera. Medium (500, the default) and Far (1,000) add particles across a wider area while keeping nearby weather. Wider coverage increases GPU load. These effects follow the camera, so the result can differ from Train's fixed rain volumes.

**Frost** builds up outdoors on weapons and players during the normal warm-up. Increase **Warm-up ticks** if you want more time for it to develop. The default 192 ticks gives three seconds.

These effects require the [.NET 10 SDK](https://dotnet.microsoft.com/download/dotnet/10.0) and a locally installed standard map. The first use downloads ValveResourceFormat through NuGet. Allow space for a replay copy and two copies of the map. Cinematics writes a uniquely named temporary VPK in CS2's maps folder and removes it after capture. Changing these effects between clips starts a fresh CS2 session. Setting both controls to **Map default** skips this preparation.

## Rendering and the queue

Close any existing CS2 session before starting a capture. Add your clips to the queue and choose **Start** for one job or **Start queue** for the batch. **Pause after job** lets the current job finish. Use **Clip results** to find individual outputs.

**Remove** keeps the files on disk by default. Check **Delete local files** to permanently delete the entire job folder, including exports, previous attempts and intermediate files.

The queue shows the measured size of saved exports and the available space on the render drive.

- **Output** can be MP4 or an image sequence. A separate EXR depth layer is optional.
- **Quality** defaults to High (18). Lower numbers preserve more detail. All encoders use the same preset numbers, but results vary. **Custom** accepts 0–51 for H.264, 0–255 for NVIDIA AV1 and 1–255 for AMD AV1. Separate H.264 overlays use High (18) when the video value exceeds 51 unless you set their own quality.
- **Force 16:9** sets the MP4 display aspect ratio in Video generator or Cinematic session settings. Players that honor this metadata stretch narrower footage and squeeze wider footage to 16:9. The encoded resolution stays the same. Image sequences and separate input overlays keep their original proportions.
- **Concatenate clips** writes an additional joined MP4 and joined input overlay when enabled.
- **Configure overlay** starts with square WASD keys, a mouse icon and a velocity graph. Keys have white borders and labels, transparent idle fills and red pressed fills. Drag keys or enter their column and row. **Reset appearance** restores the default styling while preserving visible elements, placement and export settings.
- **Mouse icon** combines M1 and M2 into a draggable mouse with independent button highlights. **Key icons** replaces the labels on enabled Shift, Ctrl and Space keys with symbols.
- **Velocity graph** plots the last 1.5 seconds of horizontal speed. The white dot marks current speed. The dashed guide follows 34% of the held weapon’s maximum speed and changes when you switch weapons or scope in. For firearms and the Zeus, the first shot after a quarter-second pause leaves a blue dot at or below the guide and a red dot above it. Switching to a knife or other equipment hides the guide and keeps the speed trace and earlier shots. This estimates movement accuracy only. The editor shows sample data.
- **Embed in video** draws the inputs directly onto the MP4 during capture. Use **Place overlay** to drag the keys, select a preset or adjust the scale. The preview uses playback proportions. With **Force 16:9**, the capture keeps its original resolution and the overlay looks correct in players that honor the display ratio. You can also export a separate overlay in the same job.
- **Queue overlay only** exports a separate green-screen MP4 cropped to the enabled keys and graph, including keys that only appear when pressed. To include it with a video render, enable **Export alongside the clip**. Increase **Key width** for a larger output or lower the overlay **Quality (CRF)** value to preserve more detail. The demo must contain input samples.
- **Keep intermediate files** retains raw captures, separate audio, and diagnostics. Failed or stopped jobs preserve working files.
- **Advanced render settings** includes TrueView, audio bitrate, FFmpeg encoder options such as `-g 120 -bf 2`, and CS2 launch flags such as `-nojoy -noborder`. TrueView depends on the demo data and game build. [Valve's TrueView notes](https://www.counter-strike.net/newsentry/578276333072678914)
- **Video encoder** under Advanced render settings offers H.264 on CPU, AMD or NVIDIA and AV1 on AMD or NVIDIA. NVIDIA uses NVENC with preset P5 and constant QP. Before launching CS2, cs.cinematics tests the selected NVIDIA or AMD AV1 encoder with a sample frame. If your GPU lacks support, choose **H.264 · CPU**.

Failed MP4 attempts report the failing stage and keep FFmpeg's log if the encoder started.

## Capture graphics configs

1. Open **Settings → Capture graphics**. Choose **New config** and enter a name such as `Editing` or `Low quality`, or select an existing config to edit.
2. Click **Configure in CS2**. In the separate CS2 window, open **Settings → Video → Advanced Video**, adjust the graphics, click **Apply**, and quit CS2.
3. Select the saved config under **Capture graphics** in **Video generator** or **Cinematic**. **Game defaults** lets CS2 initialize the settings for that session.

Configs are stored locally in `projects/graphics-configs.data`. cs.cinematics copies the selected config into an isolated CS2 session. The app’s width, height, and frame rate still control the capture. Queued jobs keep a copy of the config they were added with.

To delete a saved config, select it under **Settings → Capture graphics** and click **Delete config**. Queued jobs retain their saved copy.

## HUD, audio, and appearance

**Demo HUD** uses the standard CS2 replay layout. Choose **Native player HUD** under **Clip settings → Interface** to adjust radar zoom, size, centering and rotation, or hide the radar. Lower zoom shows more of the map. Try zoom `0.3` and size `1.3` for a large radar with a wide view. [HUD compatibility](setup.md#native-player-hud)

Enable **Hide end-of-match lineup** under **Clip settings → Interface** to keep the player's view after the match-winning kill. It works with any HUD and keeps the full clip duration. Round-win and MVP banners still follow your HUD settings.

To load a CS2 config at launch, enter `+exec a.cfg` under **Advanced render settings → CS2 launch options**. Use a filename in `game/csgo/cfg` without spaces or a folder path. The config runs for the whole session, including other HUD modes. Explicit Native HUD radar settings override it for that clip. Leave fields blank or checkboxes at the dash to inherit the launch settings when editing a single clip.

**Interface** controls assists, death notice duration, kill feed player filtering, and the three spectator effects. **Player X-ray** shows player outlines, **Utility X-ray** shows grenade outlines, and **Utility trails** shows grenade flight paths.

**Round long death notices** preserves the kill feed between consecutive clips with the same filter in one round. Playback can speed up to 8× between those clips. For a different round, cs.cinematics jumps to the next clip’s warm-up and clears the feed.

Open **Interface → Kill feed appearance** to preview team name colours, regular and highlighted backgrounds, and the highlight border. Each background and the border has its own opacity slider. You can also turn off background blur and name shadows. Choose **Apply** to keep the changes in the clip or preset. To remove an override, choose **Reset to game defaults** and **Apply**. In Cinematic, select **Death notices only** and set the appearance before opening CS2.

**Recording** can mute voice chat, radio, and music separately. Radio muting includes round-win announcements. When a following clip needs radio again, cs.cinematics opens a fresh CS2 session.

**Visual** has motion blur, FOV, and depth-of-field presets. Near depth-of-field blur works alongside a blur preset. **Environment** controls sky, cloud, smoke, and X-ray colors in CS2. The skybox gallery has stock materials and in-game previews. Custom packs need compiled `.vmat_c` and `.vtex_c` files built for `materials/skybox/cinematics/PACK_NAME/` and can include a PNG preview. [HLAE sky controls](https://github.com/advancedfx/advancedfx/wiki/Source2%3Amirv_sky) · [HLAE color controls](https://github.com/advancedfx/advancedfx/wiki/Source2%3Amirv_colors)

## Cinematic editor

Open **Cinematic**, then scrub to a start point or choose a player and moment. **Go to moment** positions the playhead two seconds before the event. **Open editor** loads the demo in CS2. Keep the browser and CS2 available so you can edit the timeline in one window and position the camera in the other.

Use **Scene** to change HUD visibility, depth of field, the skybox, and spectator effects while editing. The HUD and spectator effects start off. Choose **Death notices only** when you want a kill feed in the shot. **Saved clip visuals** loads the visual portion of a Video generator clip preset when you open the editor.

1. Choose **Free camera**, position it in CS2, and use **Add keyframe** with the demo paused. Choose **Player POV** to return to the selected player.
2. Scrub forward, reposition the camera, and add another key. Select a key to adjust its time, position, rotation, or FOV. **Go to key** restores that view.
3. Use **Preview shot** to play from the first key to the last. **Follow path** lets you inspect the shot at the current playhead. Linear paths need two keys, while Smooth paths need four. Use **Show guides** to see the camera path in CS2.
4. Use **Record shot** to capture that range, or **Record manually** and **Stop** for a longer take. Finished MP4s, with game audio when enabled, are under **Open output folder**.
5. **Save camera path** saves a reusable XML file. **Use in video generator** adds a clip with the saved path and its tick range.

Open **CS2 shortcuts** under **Projects** in the Cinematic sidebar to see the in-game controls.

| Keys | Action |
| --- | --- |
| F3 / F4 | Change POV or toggle playback |
| F5 / F6 | Add a camera keyframe or toggle following the path |
| F7 / F8 | Start or finish recording |
| F9 | Enter free camera |
| F10 / F11 | Jump to the previous or next replay moment |
| F12 | Print session status in the CS2 console |

You can also load a saved XML from a clip’s **Visual** settings. [HLAE camera paths](https://github.com/advancedfx/advancedfx/wiki/Source2%3Amirv_campath)
