# MoonLight Media Studio

Standalone, zero-dependency browser tool for converting, resizing, color-grading, previewing, and uploading GIFs and MJPEG videos for **[MoonLight](https://github.com/GK-Triumvirate/MoonLight)** LED boards.

**Live web app:** https://gk-triumvirate.github.io/MoonLight-Media-Studio/

## Features

- **Resize to LED Panel Presets or Custom Dimensions:** MatrixPortal S3 (`128×128`), Waveshare RGB Matrix Hub (`128×128`), Generic ESP32-S3 (`64×64`), HUB75 (`64×32`, `128×64`, `32×32`, `16×16`), or any custom `W × H`.
- **Custom `.mll` (MoonLive Layout) Support:** Drop or edit any MoonLight `.mll` layout script (or pick built-in templates like `backlight.mll`, `sixteen-rings.mll`, `ring.mll`, `rose.mll`, `se16.mll`, `lightcrafter16.mll`, `grid.mll`). Automatically evaluates `defineControls()` and `placeLights()` in a sandboxed pure-JS interpreter, exposes live layout sliders, sizes output to the exact layout bounding box, and renders a **physical LED layout preview**.
- **Hardware-Ready Pure-Browser Encoders (100% client-side):**
  - **RIFF MJPEG `.avi`** (`vids`/`MJPG`, default) — plays directly on ESP32 boards (`VideoDemux` + ROM TJpgDec) and Host.
  - **Raw `.mjpeg`** — compact MJPEG stream with minimal container overhead, plays directly on ESP32 boards and Host.
  - **Animated GIF89a (`.gif`)** — median-cut quantizer, optional Floyd-Steinberg dithering, streaming LZW compatible with MoonLight's 18 KB `GifDecoder` on all boards.
  - **Faststart MJPEG `.mp4`** (Host / Computer only via ffmpeg) and **Lossless P6 `.ppm`** (test fixture).
- **Auto-Fit Under 256 KB LittleFS Cap:** Automatically tunes JPEG quality / GIF palette / frame cadence to fit under MoonLight's 256 KB internal flash upload limit, or switch to **SD Card (`/sd/`)** mode for larger clips.
- **Direct MoonLight Board Uploader:** Uploads via `POST /api/dir` and `POST /api/file`, or generates a copy-ready `curl` command.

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
