import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

import { evaluateMll } from "../src/mll-parser.js";
import { PANEL_PRESETS, MLL_PRESETS } from "../src/mll-presets.js";
import { encodeMjpegMp4 } from "../src/encoders/mp4-encoder.js";
import { encodeMjpegAvi } from "../src/encoders/avi-encoder.js";
import { encodeAnimatedGif } from "../src/encoders/gif-encoder.js";
import { encodePpm, encodeRawMjpeg } from "../src/encoders/ppm-encoder.js";
import { decodeGif } from "../src/gif-decoder.js";
import { buildTargetPath, buildCurlCommand } from "../src/uploader.js";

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
});
