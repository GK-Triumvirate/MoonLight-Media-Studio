import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

import { evaluateMll } from "../src/mll-parser.js";
import { PANEL_PRESETS, MLL_PRESETS } from "../src/mll-presets.js";
import {
  applyWallTransformToMll,
  buildExportMask,
  transformCoord,
  transformedDimensions,
  wallShapeContains,
} from "../src/wall-model.js";
import { encodeMjpegMp4 } from "../src/encoders/mp4-encoder.js";
import { encodeMjpegAvi } from "../src/encoders/avi-encoder.js";
import { encodeAnimatedGif } from "../src/encoders/gif-encoder.js";
import { encodePpm, encodeRawMjpeg } from "../src/encoders/ppm-encoder.js";
import { decodeGif } from "../src/gif-decoder.js";
import { buildTargetPath, buildMllTargetPath, buildCurlCommand, parseBoardState } from "../src/uploader.js";

// Synthetic baseline JPEG-like payloads (SOI .. EOI) for muxer verification
function fakeJpeg(seed, payloadLen = 64) {
  const out = new Uint8Array(payloadLen + 4);
  out[0] = 0xff;
  out[1] = 0xd8;
  for (let i = 0; i < payloadLen; i++) out[2 + i] = ((seed * 31 + i) & 0x7f) + 1;
  out[out.length - 2] = 0xff;
  out[out.length - 1] = 0xd9;
  return out;
}

test("all panel presets default to ESP32 board-native formats", () => {
  const boardFormats = new Set(["avi", "mjpeg", "gif"]);
  assert.ok(PANEL_PRESETS.length >= 6);
  for (const preset of PANEL_PRESETS) {
    assert.ok(boardFormats.has(preset.format), `${preset.id} uses board-native format (${preset.format})`);
  }
});

test("evaluates all built-in .mll presets and honors control overrides", () => {
  for (const preset of MLL_PRESETS) {
    const res = evaluateMll(preset.source);
    assert.ok(res.width >= 1 && res.height >= 1, `${preset.id} dims valid`);
    assert.ok(res.lightCount >= 1, `${preset.id} emitted lights`);
    assert.ok(res.controls.length >= 1, `${preset.id} discovered controls`);
  }

  const grid = MLL_PRESETS.find((p) => p.id === "grid.mll");
  const resized = evaluateMll(grid.source, { cols: 64, rows: 32 });
  assert.equal(resized.width, 64);
  assert.equal(resized.height, 32);
  assert.equal(resized.lightCount, 2048);

  const backlight = MLL_PRESETS.find((p) => p.id === "backlight.mll");
  const tv = evaluateMll(backlight.source, { wallCols: 80, wallRows: 45, top: 40, right: 22, bottom: 40, left: 22 });
  assert.equal(tv.width, 80);
  assert.equal(tv.height, 45);
  assert.equal(tv.lightCount, (40 - 1) + (22 - 1) + (40 - 1) + (22 - 1));
});

test("evaluates real MoonLight moonlive/layouts/*.mll files when present", () => {
  const layoutsDir = "/home/antigravity/GK-Triumvirate/MoonLight/moonlive/layouts";
  if (!existsSync(layoutsDir)) return;
  const files = readdirSync(layoutsDir).filter((f) => f.endsWith(".mll"));
  assert.ok(files.length >= 8);
  for (const f of files) {
    const src = readFileSync(join(layoutsDir, f), "utf8");
    const res = evaluateMll(src);
    assert.ok(res.lightCount > 0, `${f} produced ${res.lightCount} lights`);
    assert.ok(res.width >= 1 && res.height >= 1, `${f} has positive bounds`);
  }
});

test("evaluates 128x128 stacked round HUB75 .mll layout with addGap() and preserves full bounds", () => {
  const stacked128Round = `
class Stacked128RoundLayout {
  byte swapPanels = 1; // 1 = the other panel is on top
  byte flipTop = 0;    // 1 = top panel is mounted upside down
  byte flipBottom = 0; // 1 = bottom panel is mounted upside down
  byte round = 1;      // 1 = the corners outside the circle are gaps
  byte radius = 64;    // the circle's radius in lights
  byte mirrorX = 1;    // 1 = the picture flips left to right
  byte mirrorY = 1;    // 1 = the picture flips top to bottom

  int dimensions() { return 2; }

  void defineControls() {
    addControl("swapPanels", swapPanels, 0, 1);
    addControl("flipTop", flipTop, 0, 1);
    addControl("flipBottom", flipBottom, 0, 1);
    addControl("round", round, 0, 1);
    addControl("radius", radius, 32, 64);
    addControl("mirrorX", mirrorX, 0, 1);
    addControl("mirrorY", mirrorY, 0, 1);
  }

  void placeLights() {
    int r2 = 4 * radius * radius;
    for (int r = 0; r < 128; r = r + 1) {
      int half = r / 64;
      int rr = r % 64;
      int pair = rr / 32;
      int prow = half * 32 + rr % 32;
      int top = 0;
      if (pair == swapPanels) { top = 1; }
      int flip = flipBottom;
      int baseY = 64;
      if (top == 1) { flip = flipTop; baseY = 0; }
      for (int x = 0; x < 128; x = x + 1) {
        int px = x;
        int py = baseY + prow;
        if (flip == 1) { px = 127 - x; py = baseY + 63 - prow; }
        if (mirrorX == 1) { px = 127 - px; }
        if (mirrorY == 1) { py = 127 - py; }
        int dx = 2 * px + 1 - 128;
        int dy = 2 * py + 1 - 128;
        if (round == 1 && dx * dx + dy * dy > r2) { addGap(px, py, 0); }
        else { addLight(px, py, 0); }
      }
    }
  }
}`;

  const res = evaluateMll(stacked128Round);
  assert.equal(res.className, "Stacked128RoundLayout");
  assert.equal(res.width, 128);
  assert.equal(res.height, 128);
  assert.equal(res.lightCount, 12892);
  assert.equal(res.gapCount, 3492);
  assert.equal(res.totalSlots, 16384);
  assert.equal(res.controls.find((c) => c.name === "radius")?.description, "the circle's radius in lights");

  // Smaller radius darkens an outer ring with gaps while preserving the 128x128 box
  const smaller = evaluateMll(stacked128Round, { radius: 32 });
  assert.equal(smaller.width, 128);
  assert.equal(smaller.height, 128);
  assert.equal(smaller.totalSlots, 16384);
  assert.ok(smaller.lightCount < res.lightCount && smaller.gapCount > res.gapCount);

  // round = 0 lights every slot in the 128x128 square
  const full = evaluateMll(stacked128Round, { round: 0 });
  assert.equal(full.width, 128);
  assert.equal(full.height, 128);
  assert.equal(full.lightCount, 16384);
  assert.equal(full.gapCount, 0);
});

test("catches infinite loops and runaway recursion in .mll scripts", () => {
  assert.throws(
    () => evaluateMll("class Loop { void placeLights() { while (1) {} } }"),
    /exceeded execution limit/,
  );
  assert.throws(
    () => evaluateMll("class Rec { void f() { f(); } void placeLights() { f(); } }"),
    /exceeded recursion limit/,
  );
});

test("faststart MJPEG MP4 muxer puts moov before mdat and exact stco offset", () => {
  const frames = [fakeJpeg(1, 50), fakeJpeg(2, 75), fakeJpeg(3, 60)];
  const mp4 = encodeMjpegMp4(frames, { width: 64, height: 32, fps: 15 });
  const view = new DataView(mp4.buffer, mp4.byteOffset, mp4.byteLength);

  // Walk top-level boxes
  const boxes = [];
  let pos = 0;
  while (pos + 8 <= mp4.length) {
    const size = view.getUint32(pos, false);
    const type = String.fromCharCode(...mp4.subarray(pos + 4, pos + 8));
    boxes.push({ type, pos, size });
    pos += size;
  }
  assert.deepEqual(boxes.map((b) => b.type), ["ftyp", "moov", "mdat"]);

  // Verify mdat payload starts with first JPEG SOI (0xFF 0xD8)
  const mdatPayloadPos = boxes[2].pos + 8;
  assert.equal(mp4[mdatPayloadPos], 0xff);
  assert.equal(mp4[mdatPayloadPos + 1], 0xd8);

  // Find `stco` inside moov and confirm offset === mdatPayloadPos
  const moovStr = Buffer.from(mp4.subarray(boxes[1].pos, boxes[1].pos + boxes[1].size)).toString("latin1");
  const stcoIdx = moovStr.indexOf("stco");
  assert.ok(stcoIdx > 0, "stco box present");
  const stcoAbs = boxes[1].pos + stcoIdx;
  const entryOffset = view.getUint32(stcoAbs + 12, false);
  assert.equal(entryOffset, mdatPayloadPos);
});

test("RIFF AVI MJPEG muxer produces valid hdrl, movi 00dc chunks, and idx1", () => {
  const frames = [fakeJpeg(1, 41), fakeJpeg(2, 42)]; // odd + even sizes test 2-byte padding
  const avi = encodeMjpegAvi(frames, { width: 128, height: 64, fps: 20 });
  assert.equal(Buffer.from(avi.subarray(0, 4)).toString("ascii"), "RIFF");
  assert.equal(Buffer.from(avi.subarray(8, 12)).toString("ascii"), "AVI ");
  const text = Buffer.from(avi).toString("latin1");
  assert.ok(text.includes("avih"));
  assert.ok(text.includes("vidsMJPG"));
  assert.ok(text.includes("movi"));
  assert.ok(text.includes("00dc"));
  assert.ok(text.includes("idx1"));
});

test("GIF89a encoder and decoder round-trip animated multi-frame clips cleanly", () => {
  const w = 16;
  const h = 16;
  const mkFrame = (r, g, b, delayMs) => {
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < rgba.length; i += 4) {
      rgba[i] = r;
      rgba[i + 1] = g;
      rgba[i + 2] = b;
      rgba[i + 3] = 255;
    }
    return { rgba, delayMs };
  };
  const input = [mkFrame(255, 0, 0, 60), mkFrame(0, 255, 0, 80), mkFrame(0, 0, 255, 100)];
  const gifBytes = encodeAnimatedGif(input, { width: w, height: h, maxColors: 64, dither: false });
  assert.equal(Buffer.from(gifBytes.subarray(0, 6)).toString("ascii"), "GIF89a");

  const decoded = decodeGif(gifBytes);
  assert.equal(decoded.width, w);
  assert.equal(decoded.height, h);
  assert.equal(decoded.frames.length, 3);
  assert.equal(decoded.frames[0].delayMs, 60);
  assert.equal(decoded.frames[0].rgba[0], 255);
  assert.equal(decoded.frames[1].rgba[1], 255);
  assert.equal(decoded.frames[2].rgba[2], 255);
});

test("PPM and raw MJPEG encoders + uploader path formatting", () => {
  const rgba = new Uint8ClampedArray([255, 128, 64, 255, 10, 20, 30, 255]);
  const ppm = encodePpm([{ rgba }, { rgba }], { width: 2, height: 1 });
  assert.ok(Buffer.from(ppm).toString("latin1").startsWith("P6\n2 1\n255\n"));

  const raw = encodeRawMjpeg([fakeJpeg(1, 10), fakeJpeg(2, 10)]);
  assert.equal(raw[0], 0xff);
  assert.equal(raw[1], 0xd8);

  const p1 = buildTargetPath("flash", "avi", "my clip!");
  assert.equal(p1.fullPath, "/videos/my_clip_.avi");
  const p2 = buildTargetPath("sd", "gif", "plasma.gif");
  assert.equal(p2.fullPath, "/sd/gifs/plasma.gif");
  assert.ok(buildCurlCommand("192.168.1.50", p2.fullPath, p2.filename).includes("http://192.168.1.50/api/file"));
  const m1 = buildMllTargetPath("stacked128_round");
  assert.equal(m1.fullPath, "/moonlive/stacked128_round.mll");
});

test("nextPanel() and PanelRecorder mirror MoonLight v7.1 on stacked128 & stacked128_round", () => {
  const stackedRound = MLL_PRESETS.find((p) => p.id === "stacked128_round.mll");
  assert.ok(stackedRound, "stacked128_round.mll preset present");
  const res = evaluateMll(stackedRound.source);
  assert.equal(res.width, 128);
  assert.equal(res.height, 128);
  assert.equal(res.totalSlots, 16384);
  assert.equal(res.lightCount + res.gapCount, 16384);
  assert.equal(res.panels.length, 2);
  assert.equal(res.panelSummary.hasMarkers, true);
  assert.equal(res.panelSummary.count, 2);
  assert.equal(res.panelSummary.cols, 128);
  assert.equal(res.panelSummary.rows, 64);
  assert.equal(res.panelSummary.allPlainRows, true);
  assert.equal(res.panels[0].plainRows, true);
  assert.equal(res.panels[1].plainRows, true);
  assert.equal(res.panelSummary.autoScanRate, 32);

  // Duplicate and trailing nextPanel() calls must be no-ops (matching LayoutPanels.h)
  const dup = evaluateMll(`
    class TwoPanels {
      void placeLights() {
        nextPanel();
        for (int y = 0; y < 4; y++) {
          for (int x = 0; x < 8; x++) {
            if (x == 0 && y == 0) { addGap(x, y, 0); }
            else { addLight(x, y, 0); }
          }
        }
        nextPanel();
        nextPanel();
        for (int y = 4; y < 8; y++) {
          for (int x = 0; x < 8; x++) { addLight(x, y, 0); }
        }
        nextPanel();
      }
    }
  `);
  assert.equal(dup.panels.length, 2);
  assert.equal(dup.panels[0].rowLen, 8);
  assert.equal(dup.panels[0].rows, 4);
  assert.equal(dup.panels[0].plainRows, true);
  assert.equal(dup.panels[1].minY, 4);
  assert.equal(dup.panels[1].maxY, 7);
});

test("parser enforces origin-based bounds, warns on negative coords, and rejects stray braces & unknown functions", () => {
  // Origin-based extent: offsets from (0,0) are preserved rather than silently re-anchored
  const offset = evaluateMll(`
    class Offset {
      void placeLights() {
        addLight(10, 5, 0);
        addLight(11, 5, 0);
      }
    }
  `);
  assert.equal(offset.width, 12);
  assert.equal(offset.height, 6);
  assert.equal(offset.lights[0].x, 10);
  assert.equal(offset.lights[0].y, 5);
  assert.equal(offset.warnings.length, 0);

  // Negative coordinates emit a clear warning
  const neg = evaluateMll(`
    class Neg {
      void placeLights() {
        addLight(-2, 0, 0);
        addLight(2, 0, 0);
      }
    }
  `);
  assert.equal(neg.hasNegativeCoords, true);
  assert.ok(neg.warnings.length >= 1);

  // Stray '}' must throw immediately instead of hanging in an infinite loop
  assert.throws(() => evaluateMll("}"), /unexpected '\}'/i);
  assert.throws(() => evaluateMll("class Bad { } }"), /unexpected '\}'/i);

  // Unknown function call must throw instead of silently returning 0
  assert.throws(
    () => evaluateMll("class BadFn { void placeLights() { int x = nope(1); addLight(x, 0, 0); } }"),
    /unknown function 'nope'/i,
  );
});

test("wall-model.js mirrors MoonLight LayoutTransform.h rotate-then-mirror & shape masks", () => {
  // Rotate 90 CW then mirror X on 10x6:
  // (0, 0) -> rot90 -> (5, 0) inside 6x10 -> mirrorX -> (0, 0)
  // (9, 0) -> rot90 -> (5, 9) inside 6x10 -> mirrorX -> (0, 9)
  assert.deepEqual(transformCoord(0, 0, 10, 6, 90, "X"), { x: 0, y: 0, width: 6, height: 10 });
  assert.deepEqual(transformCoord(9, 0, 10, 6, 90, "X"), { x: 0, y: 9, width: 6, height: 10 });
  assert.deepEqual(transformedDimensions(128, 64, 90), { width: 64, height: 128 });
  assert.deepEqual(transformedDimensions(128, 64, 180), { width: 128, height: 64 });

  // Circle vs ellipse on non-square 128x64:
  // Pixel (10, 32) is outside inscribed circle (diameter 64 centered at x=64), but inside 128x64 ellipse
  assert.equal(wallShapeContains("circle", 128, 64, 10, 32), false);
  assert.equal(wallShapeContains("ellipse", 128, 64, 10, 32), true);
  assert.equal(wallShapeContains("ellipse", 128, 64, 0, 0), false);

  // applyWallTransformToMll swaps dims on 90 deg and turns out-of-circle lights into gaps
  const grid = evaluateMll(MLL_PRESETS.find((p) => p.id === "grid.mll").source, { cols: 16, rows: 8 });
  const t = applyWallTransformToMll(grid, { rotate: 90, mirror: "Y", shape: "circle" });
  assert.equal(t.width, 8);
  assert.equal(t.height, 16);
  assert.equal(t.totalSlots, 128);
  assert.ok(t.gapCount > 0 && t.lightCount < 128);

  // Offset layout rotation matches MoonLight LayoutTransform.h (anchored to occupied box):
  // (10, 0) and (11, 0) rotated 90° -> (10, 0) and (10, 1) -> extent 11×2 (not 1×12)
  const offsetLayout = evaluateMll(`
    class OffsetPair {
      void placeLights() {
        addLight(10, 0, 0);
        addLight(11, 0, 0);
      }
    }
  `);
  const offsetRot = applyWallTransformToMll(offsetLayout, { rotate: 90, mirror: "none", shape: "rectangle" });
  assert.equal(offsetRot.width, 11);
  assert.equal(offsetRot.height, 2);
  assert.deepEqual(
    offsetRot.lights.map((p) => [p.x, p.y]),
    [[10, 0], [10, 1]],
  );

  // buildExportMask returns null for unmodified rectangle, Uint8Array for circle
  assert.equal(buildExportMask({ width: 16, height: 16, shape: "rectangle" }), null);
  const mask = buildExportMask({ width: 16, height: 16, shape: "circle" });
  assert.equal(mask.length, 256);
  assert.equal(mask[0], 0); // top-left corner outside circle
  assert.equal(mask[8 * 16 + 8], 1); // center inside circle
});

test("parseBoardState extracts MoonLight v7.1 wall dimensions, shape, orientation & File Manager flash gauge", () => {
  const sample = {
    modules: [
      {
        name: "Layouts",
        status: "8192 lights · 64×128×1",
        controls: [
          { name: "rotate", value: "90°" },
          { name: "mirror", value: "X" },
          { name: "shape", value: "ellipse" },
        ],
      },
      {
        name: "Hub75Driver",
        status: "128×64 × 2 · 1/32 scan",
      },
      {
        name: "File Manager",
        controls: [
          { name: "flash", value: 400000, total: 2000000 },
        ],
      },
    ],
  };
  const b = parseBoardState(sample);
  assert.equal(b.lights, 8192);
  assert.equal(b.width, 64);
  assert.equal(b.height, 128);
  assert.equal(b.depth, 1);
  assert.equal(b.rotate, 90);
  assert.equal(b.mirror, "X");
  assert.equal(b.shape, "ellipse");
  assert.equal(b.usedFsBytes, 400000);
  assert.equal(b.totalFsBytes, 2000000);
  assert.equal(b.freeFsBytes, 1600000);
  assert.equal(b.hub75Status, "128×64 × 2 · 1/32 scan");
});

test("raw .mjpeg auto-fit preserves fixed 25 fps reporting and exportMask overrides cornerMarkers", async () => {
  const { encodeMedia, renderProcessedFrame } = await import("../src/media-engine.js");
  const prevImageData = globalThis.ImageData;
  const prevDocument = globalThis.document;
  try {
    globalThis.ImageData = class {
      constructor(data, w, h) {
        this.data = data;
        this.width = w;
        this.height = h;
      }
    };
    const w = 16;
    const h = 16;
    const buf = new Uint8ClampedArray(w * h * 4);
    const makeCtx = () => ({
      fillStyle: "#000000",
      filter: "none",
      imageSmoothingEnabled: true,
      imageSmoothingQuality: "high",
      save() {},
      restore() {},
      translate() {},
      scale() {},
      rotate() {},
      drawImage() {},
      fillRect(x, y, rw, rh) {
        const isRed = this.fillStyle === "#ff0000";
        for (let py = y; py < y + rh && py < h; py++) {
          for (let px = x; px < x + rw && px < w; px++) {
            const i = (py * w + px) * 4;
            buf[i] = isRed ? 255 : 0;
            buf[i + 1] = 0;
            buf[i + 2] = 0;
            buf[i + 3] = 255;
          }
        }
      },
      getImageData() {
        return { data: new Uint8ClampedArray(buf) };
      },
      putImageData(img) {
        buf.set(img.data);
      },
    });
    globalThis.document = {
      createElement: () => ({
        width: w,
        height: h,
        getContext: () => makeCtx(),
        toBlob: (cb) => cb(new Blob([new Uint8Array(1000)], { type: "image/jpeg" })),
      }),
    };

    // 1. cornerMarkers + circular exportMask must leave corner (0,0) black
    const ctx = makeCtx();
    const mask = buildExportMask({ width: w, height: h, shape: "circle" });
    renderProcessedFrame({}, w, h, ctx, { width: w, height: h, cornerMarkers: true, exportMask: mask });
    assert.equal(buf[0], 0, "masked corner (0,0) stays black even with cornerMarkers enabled");

    // 2. Raw .mjpeg auto-fit reports true ESP32 playback rate (25 fps), never fake 4 fps
    const res = await encodeMedia(
      { kind: "demo", width: w, height: h, duration: 2, getFrameAt() { return {}; } },
      { width: w, height: h, fps: 25, format: "mjpeg", storage: "flash", budgetBytes: 8192 },
    );
    assert.equal(res.fps, 25);
    assert.equal(res.mjpegSpeedMismatch, false);
    assert.equal(res.autoAdjusted, true);
    assert.match(res.adjustmentNote, /25 fps/);
  } finally {
    globalThis.ImageData = prevImageData;
    globalThis.document = prevDocument;
  }
});

test("every DOM element ID referenced in src/app.js exists in index.html", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const appJs = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
  const ids = [...appJs.matchAll(/\$\("([^"]+)"\)/g)].map((m) => m[1]);
  assert.ok(ids.length > 40, "expected DOM ID bindings in src/app.js");
  for (const id of ids) {
    assert.ok(html.includes(`id="${id}"`), `index.html missing id="${id}"`);
  }
});

