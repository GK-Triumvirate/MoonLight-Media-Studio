# MoonLight Media Studio

Standalone, zero-dependency browser tool for converting, resizing, color-grading, previewing, and uploading GIFs and MJPEG videos for **[MoonLight](https://github.com/GK-Triumvirate/MoonLight)** LED boards.

**Live web app:** https://gk-triumvirate.github.io/MoonLight-Media-Studio/

## Features

- **Resize to LED Panel Presets or Custom Dimensions:** MatrixPortal S3 (`128×128`), Waveshare RGB Matrix Hub (`128×128`), Generic ESP32-S3 (`64×64`), HUB75 (`64×32`, `128×64`, `32×32`, `16×16`), or any custom `W × H`.
- **MoonLight v7.1 `.mll` (MoonLive Layout) Support:** Drop or edit any MoonLight `.mll` layout script (including factory `stacked128_round.mll`, `stacked128.mll`, `backlight.mll`, `sixteen-rings.mll`, `ring.mll`, `rose.mll`, `se16.mll`, `lightcrafter16.mll`, `grid.mll`). Evaluates `defineControls()`, `placeLights()`, `addGap()`, and `nextPanel()` with MoonLight's `PanelRecorder` (panel bounds overlay + inferred `1/N` scan rate) and origin-based bounding box.
- **Whole-Wall Shape & Orientation (`LayoutTransform` Parity):** Preview and optionally bake MoonLight v7.1's `rectangle` / `circle` / `ellipse` masks and clockwise `rotate` (`0°/90°/180°/270°`) + `mirror` (`none/X/Y/XY`) directly in sync with the board.
- **Hardware-Ready Pure-Browser Encoders (100% client-side):**
  - **RIFF MJPEG `.avi`** (`vids`/`MJPG`, default) — plays directly on ESP32 boards (`VideoDemux` + ROM TJpgDec) with exact FPS.
  - **Raw `.mjpeg`** — compact MJPEG stream (fixed 25 fps on ESP32).
  - **Animated GIF89a (`.gif`)** — median-cut quantizer, optional Floyd-Steinberg dithering, streaming LZW compatible with MoonLight's 18 KB `GifDecoder` on all boards.
  - **Faststart MJPEG `.mp4`** (Host / Computer only via ffmpeg) and **Lossless P6 `.ppm`** (test fixture).
- **Configurable Flash Auto-Fit & 128 KB Frame Guard:** Automatically enforces MoonLight's 128 KiB single-frame JPEG decoder ceiling and tunes JPEG quality / GIF palette / frame cadence to your chosen Flash target budget (`256 KB`, `512 KB`, `1 MB`, or unlimited free space) or **SD Card (`/sd/`)** mode.
- **Direct MoonLight Board Sync & Uploader:** Read live wall geometry from `/api/state` (or paste `/api/state` JSON when hosted on HTTPS), upload media to `/videos`, `/gifs`, or `/sd/`, upload `.mll` layouts directly to `/moonlive/`, or copy a ready-to-run `curl` command.

## Direct LAN Upload (Avoiding Browser HTTPS Mixed-Content Blocks)

Because MoonLight boards serve plain `http://` on your local network, browsers block `https://` pages from directly uploading to `http://<board-ip>`. To use 1-click direct browser uploads to your board, run the repo locally over HTTP:

```bash
git clone https://github.com/GK-Triumvirate/MoonLight-Media-Studio.git
cd MoonLight-Media-Studio
python3 -m http.server 8080
```

Then open `http://localhost:8080`.

## Running Tests

```bash
node --test tests/verify-encoders.mjs
```
