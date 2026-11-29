// MoonLight Media Studio — interactive studio UI controller.

import { evaluateMll } from "./mll-parser.js";
import { PANEL_PRESETS, MLL_PRESETS } from "./mll-presets.js";
import {
  LITTLEFS_MAX_BYTES,
  createDemoSource,
  encodeMedia,
  loadMediaFile,
  renderProcessedFrame,
} from "./media-engine.js";
import {
  buildCurlCommand,
  buildTargetPath,
  isMixedContentBlocked,
  normalizeBoardBase,
  pingMoonLightBoard,
  uploadToMoonLight,
} from "./uploader.js";

const state = {
  source: null,
  playing: true,
  currentTime: 0,
  lastTickMs: 0,
  viewMode: "led", // "led" | "mll" | "flat"
  sizeMode: "panel", // "panel" | "custom" | "mll"
  activePresetId: PANEL_PRESETS[0].id,
  width: 128,
  height: 128,
  mllSource: MLL_PRESETS[1].source, // backlight.mll default when switching to .mll
  mllPresetId: MLL_PRESETS[1].id,
  mllOverrides: {},
  mllResult: null,
  format: "avi",
  storage: "flash",
  autoFit: true,
  fit: "contain",
  zoom: 1,
  panX: 0,
  panY: 0,
  pixelated: false,
  cornerMarkers: false,
  fps: 15,
  maxFrames: 60,
  trimStart: 0,
  trimEnd: 2.4,
  jpegQuality: 0.72,
  gifColors: 128,
  gifDither: true,
  brightness: 1,
  contrast: 1,
  saturation: 1.1,
  gamma: 1,
  lastExport: null,
  converting: false,
};

// Offscreen canvas holding the exact WxH processed LED frame
const frameCanvas = document.createElement("canvas");
const frameCtx = frameCanvas.getContext("2d", { willReadFrequently: true });
const mllCanvas = document.createElement("canvas");
const mllCtx = mllCanvas.getContext("2d");

// DOM refs
const $ = (id) => document.getElementById(id);
const els = {
  topbarSpec: $("topbar-spec"),
  sourceStrip: $("source-strip"),
  stageBezel: $("stage-bezel"),
  mediaFileInput: $("media-file-input"),
  browseMediaBtn: $("browse-media-btn"),
  sourceName: $("source-name"),
  sourceDetails: $("source-details"),
  previewCanvas: $("preview-canvas"),
  stageBadge: $("stage-badge"),
  playToggleBtn: $("play-toggle-btn"),
  timeScrubber: $("time-scrubber"),
  timeCurrent: $("time-current"),
  timeTrim: $("time-trim"),
  timeTotal: $("time-total"),
  cornerMarkers: $("corner-markers"),
  budgetNums: $("budget-nums"),
  budgetFill: $("budget-fill"),
  compatBadge: $("compat-badge"),
  encodeStatus: $("encode-status"),
  convertBtn: $("convert-btn"),
  downloadBtn: $("download-btn"),
  jumpUploadBtn: $("jump-upload-btn"),
  presetList: $("preset-list"),
  panelModeBox: $("panel-mode-box"),
  customModeBox: $("custom-mode-box"),
  mllModeBox: $("mll-mode-box"),
  customWidth: $("custom-width"),
  customHeight: $("custom-height"),
  mllFileInput: $("mll-file-input"),
  browseMllBtn: $("browse-mll-btn"),
  mllPresetSelect: $("mll-preset-select"),
  mllSummary: $("mll-summary"),
  mllControls: $("mll-controls"),
  mllControlsWrap: $("mll-controls-wrap"),
  mllSource: $("mll-source"),
  outputFormat: $("output-format"),
  storageTarget: $("storage-target"),
  autoFit: $("auto-fit"),
  fitMode: $("fit-mode"),
  zoomRange: $("zoom-range"),
  zoomVal: $("zoom-val"),
  panX: $("pan-x"),
  panXVal: $("pan-x-val"),
  panY: $("pan-y"),
  panYVal: $("pan-y-val"),
  pixelatedScale: $("pixelated-scale"),
  fpsRange: $("fps-range"),
  fpsVal: $("fps-val"),
  maxFrames: $("max-frames"),
  maxFramesVal: $("max-frames-val"),
  trimStart: $("trim-start"),
  trimStartVal: $("trim-start-val"),
  trimEnd: $("trim-end"),
  trimEndVal: $("trim-end-val"),
  jpegOpts: $("jpeg-opts"),
  jpegQuality: $("jpeg-quality"),
  jpegQualityVal: $("jpeg-quality-val"),
  gifOpts: $("gif-opts"),
  gifColors: $("gif-colors"),
  gifDither: $("gif-dither"),
  gradeBrightness: $("grade-brightness"),
  gradeBrightnessVal: $("grade-brightness-val"),
  gradeContrast: $("grade-contrast"),
  gradeContrastVal: $("grade-contrast-val"),
  gradeSaturation: $("grade-saturation"),
  gradeSaturationVal: $("grade-saturation-val"),
  gradeGamma: $("grade-gamma"),
  gradeGammaVal: $("grade-gamma-val"),
  resetGradeBtn: $("reset-grade-btn"),
  mixedContentNotice: $("mixed-content-notice"),
  boardHost: $("board-host"),
  pingBoardBtn: $("ping-board-btn"),
  uploadFilename: $("upload-filename"),
  uploadTargetPath: $("upload-target-path"),
  uploadBtn: $("upload-btn"),
  uploadProgressWrap: $("upload-progress-wrap"),
  uploadProgressFill: $("upload-progress-fill"),
  uploadStatus: $("upload-status"),
  curlCommand: $("curl-command"),
  copyCurlBtn: $("copy-curl-btn"),
};

const previewCtx = els.previewCanvas.getContext("2d");

function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function suggestFilename() {
  const base = (state.source?.name || "clip")
    .replace(/\.[^.]+$/, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 28) || "clip";
  const suffix = state.sizeMode === "mll" && state.mllResult
    ? `${state.mllResult.className.replace(/Layout$/i, "").toLowerCase()}_${state.width}x${state.height}`
    : `${state.width}x${state.height}`;
  return `${base}_${suffix}.${state.format}`;
}

function invalidateExport() {
  state.lastExport = null;
  els.downloadBtn.disabled = true;
  els.budgetFill.style.width = "0%";
  els.budgetFill.className = "budget-fill";
  const capText = state.storage === "flash" ? "Cap: 256 KB LittleFS" : "SD Card (/sd/, Unlimited)";
  els.budgetNums.textContent = `Not converted yet · ${capText}`;
  els.encodeStatus.textContent = "Settings changed — click Convert & Optimize";
  updateSpecReadouts();
}

function updateSpecReadouts() {
  const fmtUpper = state.format.toUpperCase();
  const capShort = state.storage === "flash" ? "Flash ≤256 KB" : "SD Unlimited";
  els.topbarSpec.textContent = `${state.width}×${state.height} · ${state.fps} fps · ${fmtUpper} · ${capShort}`;

  let targetName = "Custom";
  if (state.sizeMode === "panel") {
    const p = PANEL_PRESETS.find((x) => x.id === state.activePresetId);
    targetName = p ? p.name : "Panel";
  } else if (state.sizeMode === "mll" && state.mllResult) {
    const gapNote = state.mllResult.gapCount > 0 ? `, ${state.mllResult.gapCount.toLocaleString()} gaps` : "";
    targetName = `${state.mllResult.className} (${state.mllResult.lightCount.toLocaleString()} LEDs${gapNote})`;
  }
  els.stageBadge.textContent = `${state.width}×${state.height} · ${targetName}`;

  const compatMap = {
    avi: "ESP32 ROM TJpgDec Ready (RIFF MJPEG AVI)",
    mjpeg: "ESP32 ROM TJpgDec Ready (Raw MJPEG Stream)",
    gif: "MoonLight 18 KB Streaming GifDecoder Ready (GIF89a)",
    mp4: "Host / Computer Only (ffmpeg) — use .avi, .mjpeg, or .gif on ESP32 boards",
    ppm: "Lossless P6 PPM Fixture — not scanned on ESP32 boards",
  };
  const boardNative = ["avi", "mjpeg", "gif"].includes(state.format);
  els.compatBadge.textContent = compatMap[state.format] || "MoonLight Ready";
  els.compatBadge.className = boardNative ? "compat-tag" : "compat-tag warn";

  els.jpegOpts.classList.toggle("hidden", !["mp4", "avi", "mjpeg"].includes(state.format));
  els.gifOpts.classList.toggle("hidden", state.format !== "gif");

  updateUploadMetadata();
}

function updateUploadMetadata() {
  const filename = els.uploadFilename.value.trim() || suggestFilename();
  const target = buildTargetPath(state.storage, state.format, filename);
  els.uploadTargetPath.textContent = target.fullPath;
  els.curlCommand.textContent = buildCurlCommand(els.boardHost.value, target.fullPath, target.filename);

  let blocked = false;
  try {
    blocked = isMixedContentBlocked(normalizeBoardBase(els.boardHost.value));
  } catch {
    blocked = window.location.protocol === "https:";
  }
  els.mixedContentNotice.classList.toggle("hidden", !blocked);
}

// --- Panel Presets ---
function renderPanelPresets() {
  els.presetList.innerHTML = "";
  for (const p of PANEL_PRESETS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `preset-item${state.activePresetId === p.id ? " active" : ""}`;
    btn.innerHTML = `
      <div>
        <div class="preset-name">${p.name}</div>
        <div class="preset-sub">${p.subtitle}</div>
      </div>
      <div class="preset-dim">${p.width}×${p.height} · ${p.fps}fps</div>
    `;
    btn.addEventListener("click", () => applyPanelPreset(p));
    els.presetList.appendChild(btn);
  }
}

function applyPanelPreset(p) {
  state.activePresetId = p.id;
  state.width = p.width;
  state.height = p.height;
  state.fps = p.fps;
  state.format = p.format;
  state.storage = p.storage;

  els.customWidth.value = String(p.width);
  els.customHeight.value = String(p.height);
  els.fpsRange.value = String(p.fps);
  els.fpsVal.textContent = `${p.fps} fps`;
  els.outputFormat.value = p.format;
  els.storageTarget.value = p.storage;
  els.uploadFilename.value = suggestFilename();

  renderPanelPresets();
  invalidateExport();
}

// --- .mll Layout Handling ---
function populateMllPresetSelect() {
  els.mllPresetSelect.innerHTML = "";
  for (const p of MLL_PRESETS) {
    const opt = document.createElement("option");
    opt.value = p.id;
    opt.textContent = p.name;
    if (p.id === state.mllPresetId) opt.selected = true;
    els.mllPresetSelect.appendChild(opt);
  }
}

function reparseMll(rebuildControls = true) {
  try {
    const res = evaluateMll(state.mllSource, state.mllOverrides);
    state.mllResult = res;
    els.mllSummary.className = "mll-summary";
    const gapText = res.gapCount > 0 ? ` · ${res.gapCount.toLocaleString()} gaps` : "";
    els.mllSummary.textContent = `${res.className} · ${res.width}×${res.height} grid · ${res.lightCount.toLocaleString()} LEDs${gapText}`;

    if (state.sizeMode === "mll") {
      state.width = Math.min(512, Math.max(1, res.width));
      state.height = Math.min(512, Math.max(1, res.height));
      els.customWidth.value = String(state.width);
      els.customHeight.value = String(state.height);
      els.uploadFilename.value = suggestFilename();
    }

    if (rebuildControls) renderMllControls(res.controls);
    invalidateExport();
  } catch (err) {
    state.mllResult = null;
    els.mllSummary.className = "mll-summary error";
    els.mllSummary.textContent = `Parse error: ${err.message}`;
    if (rebuildControls) {
      els.mllControls.innerHTML = "";
      els.mllControlsWrap.classList.add("hidden");
    }
  }
}

function renderMllControls(controls) {
  els.mllControls.innerHTML = "";
  els.mllControlsWrap.classList.toggle("hidden", controls.length === 0);

  for (const ctrl of controls) {
    const field = document.createElement("div");
    field.className = "field";

    if (ctrl.kind === "select" && ctrl.options?.length) {
      const label = document.createElement("label");
      label.textContent = ctrl.name;
      const sel = document.createElement("select");
      ctrl.options.forEach((optText, idx) => {
        const o = document.createElement("option");
        o.value = String(idx);
        o.textContent = optText;
        if (idx === ctrl.value) o.selected = true;
        sel.appendChild(o);
      });
      sel.addEventListener("change", () => {
        state.mllOverrides[ctrl.name] = Number(sel.value);
        reparseMll(false);
      });
      field.append(label, sel);
    } else {
      const label = document.createElement("label");
      const valSpan = document.createElement("span");
      valSpan.className = "val";
      valSpan.textContent = String(ctrl.value);
      label.append(document.createTextNode(ctrl.name), valSpan);

      const range = document.createElement("input");
      range.type = "range";
      range.min = String(ctrl.min);
      range.max = String(Math.min(ctrl.max, 512));
      range.step = "1";
      range.value = String(ctrl.value);
      range.addEventListener("input", () => {
        const num = Number(range.value);
        valSpan.textContent = String(num);
        state.mllOverrides[ctrl.name] = num;
        reparseMll(false);
      });
      field.append(label, range);
    }

    if (ctrl.description) {
      const hint = document.createElement("div");
      hint.className = "mll-ctrl-hint";
      hint.textContent = ctrl.description;
      field.appendChild(hint);
    }
    els.mllControls.appendChild(field);
  }
}

function setSizeMode(mode) {
  state.sizeMode = mode;
  document.querySelectorAll("[data-size-mode]").forEach((b) => {
    b.classList.toggle("active", b.dataset.sizeMode === mode);
  });
  els.panelModeBox.classList.toggle("hidden", mode !== "panel");
  els.customModeBox.classList.toggle("hidden", mode !== "custom");
  els.mllModeBox.classList.toggle("hidden", mode !== "mll");

  if (mode === "panel") {
    const p = PANEL_PRESETS.find((x) => x.id === state.activePresetId) || PANEL_PRESETS[0];
    state.width = p.width;
    state.height = p.height;
  } else if (mode === "custom") {
    state.width = Math.max(1, Math.min(512, Number(els.customWidth.value) || 64));
    state.height = Math.max(1, Math.min(512, Number(els.customHeight.value) || 64));
  } else if (mode === "mll") {
    reparseMll(true);
    setViewMode("mll");
  }
  els.uploadFilename.value = suggestFilename();
  invalidateExport();
}

function setViewMode(mode) {
  state.viewMode = mode;
  document.querySelectorAll("[data-view]").forEach((b) => {
    b.classList.toggle("active", b.dataset.view === mode);
  });
}

// --- Source Loading ---
function setSource(src) {
  if (state.source?.dispose) state.source.dispose();
  state.source = src;
  state.currentTime = 0;
  state.trimStart = 0;
  state.trimEnd = Math.min(src.duration, 10);

  els.sourceName.textContent = src.name;
  const kindLabel = src.kind === "demo" ? "procedural test clip" : src.kind.toUpperCase();
  els.sourceDetails.textContent = `${src.width}×${src.height} · ${src.duration.toFixed(2)}s · ${kindLabel}`;

  els.timeScrubber.max = String(src.duration);
  els.timeScrubber.value = "0";
  els.timeTotal.textContent = `${src.duration.toFixed(2)}s`;

  els.trimStart.max = String(Math.max(0.1, src.duration - 0.05));
  els.trimStart.value = "0";
  els.trimEnd.max = String(src.duration);
  els.trimEnd.value = String(state.trimEnd);
  updateTrimLabels();

  if (src.kind === "video" && src.videoElement) {
    src.videoElement.loop = true;
    if (state.playing) src.videoElement.play().catch(() => {});
  }

  els.uploadFilename.value = suggestFilename();
  invalidateExport();
}

function updateTrimLabels() {
  els.trimStartVal.textContent = `${state.trimStart.toFixed(2)}s`;
  els.trimEndVal.textContent = `${state.trimEnd.toFixed(2)}s`;
  els.timeTrim.textContent = `Trim: ${state.trimStart.toFixed(2)}s – ${state.trimEnd.toFixed(2)}s`;
}

async function handleIncomingFile(file) {
  if (!file) return;
  if (file.name.toLowerCase().endsWith(".mll")) {
    const text = await file.text();
    state.mllSource = text;
    state.mllOverrides = {};
    els.mllSource.value = text;
    setSizeMode("mll");
    switchTab("layout");
    return;
  }
  try {
    els.encodeStatus.textContent = `Loading ${file.name}...`;
    const loaded = await loadMediaFile(file);
    setSource(loaded);
    els.encodeStatus.textContent = `Loaded ${file.name} (${loaded.width}×${loaded.height})`;
  } catch (err) {
    els.encodeStatus.textContent = `Load error: ${err.message}`;
  }
}

// --- Live Canvas Renderer ---
function drawPreviewStage() {
  if (!state.source) return;
  const w = Math.max(1, state.width);
  const h = Math.max(1, state.height);

  if (frameCanvas.width !== w || frameCanvas.height !== h) {
    frameCanvas.width = w;
    frameCanvas.height = h;
  }

  const drawable = state.source.getFrameAt(state.currentTime);
  renderProcessedFrame(drawable, state.source.width, state.source.height, frameCtx, {
    width: w,
    height: h,
    fit: state.fit,
    zoom: state.zoom,
    panX: state.panX,
    panY: state.panY,
    brightness: state.brightness,
    contrast: state.contrast,
    saturation: state.saturation,
    gamma: state.gamma,
    pixelated: state.pixelated,
    cornerMarkers: state.cornerMarkers,
  });

  // Compute display canvas size keeping aspect ratio sharp up to 440px
  const maxSide = 440;
  const aspect = w / h;
  let dispW = maxSide;
  let dispH = Math.round(maxSide / aspect);
  if (dispH > maxSide) {
    dispH = maxSide;
    dispW = Math.round(maxSide * aspect);
  }
  dispW = Math.max(180, dispW);
  dispH = Math.max(140, dispH);

  if (els.previewCanvas.width !== dispW || els.previewCanvas.height !== dispH) {
    els.previewCanvas.width = dispW;
    els.previewCanvas.height = dispH;
  }

  previewCtx.fillStyle = "#040507";
  previewCtx.fillRect(0, 0, dispW, dispH);

  if (state.viewMode === "flat") {
    previewCtx.imageSmoothingEnabled = false;
    previewCtx.drawImage(frameCanvas, 0, 0, dispW, dispH);
    return;
  }

  const imgData = frameCtx.getImageData(0, 0, w, h).data;

  if (state.viewMode === "mll" && state.mllResult) {
    const { lights, gaps = [], width: lw, height: lh } = state.mllResult;
    const pad = 16;
    const cell = Math.min((dispW - pad * 2) / lw, (dispH - pad * 2) / lh);
    const ox = (dispW - lw * cell) / 2;
    const oy = (dispH - lh * cell) / 2;
    const drawW = lw * cell;
    const drawH = lh * cell;

    // Faint bounding outline
    previewCtx.strokeStyle = "rgba(255,255,255,0.08)";
    previewCtx.lineWidth = 1;
    previewCtx.strokeRect(ox - 2, oy - 2, drawW + 4, drawH + 4);

    if (cell < 4 || lights.length > 2048) {
      // High-density fast path (e.g. 128x128 round HUB75): blit an ImageData mask at 60fps
      if (mllCanvas.width !== lw || mllCanvas.height !== lh) {
        mllCanvas.width = lw;
        mllCanvas.height = lh;
      }
      const out = mllCtx.createImageData(lw, lh);
      const od = out.data;
      // Dark background
      for (let i = 0; i < od.length; i += 4) {
        od[i] = 4;
        od[i + 1] = 5;
        od[i + 2] = 7;
        od[i + 3] = 255;
      }
      // Subtle dark socket tint for addGap() slots so masked bezels remain legible
      for (let i = 0; i < gaps.length; i++) {
        const g = gaps[i];
        const oIdx = (g.y * lw + g.x) * 4;
        od[oIdx] = 11;
        od[oIdx + 1] = 14;
        od[oIdx + 2] = 20;
      }
      // Lit LEDs
      const exactX = lw === w;
      const exactY = lh === h;
      const denomX = Math.max(1, lw - 1);
      const denomY = Math.max(1, lh - 1);
      for (let i = 0; i < lights.length; i++) {
        const p = lights[i];
        const sx = exactX ? p.x : Math.min(w - 1, Math.round((p.x / denomX) * (w - 1)));
        const sy = exactY ? p.y : Math.min(h - 1, Math.round((p.y / denomY) * (h - 1)));
        const sIdx = (sy * w + sx) * 4;
        const oIdx = (p.y * lw + p.x) * 4;
        od[oIdx] = imgData[sIdx];
        od[oIdx + 1] = imgData[sIdx + 1];
        od[oIdx + 2] = imgData[sIdx + 2];
      }
      mllCtx.putImageData(out, 0, 0);
      previewCtx.imageSmoothingEnabled = false;
      previewCtx.drawImage(mllCanvas, ox, oy, drawW, drawH);

      // Subtle LED pitch grid overlay
      const step = Math.max(2, Math.round(cell));
      previewCtx.fillStyle = "rgba(0,0,0,0.22)";
      for (let y = oy; y < oy + drawH; y += step) {
        previewCtx.fillRect(ox, y, drawW, 1);
      }
      for (let x = ox; x < ox + drawW; x += step) {
        previewCtx.fillRect(x, oy, 1, drawH);
      }
      return;
    }

    const radius = Math.max(1.5, Math.min(8, cell * 0.42));
    if (gaps.length > 0) {
      previewCtx.fillStyle = "rgba(255,255,255,0.06)";
      for (let i = 0; i < gaps.length; i++) {
        const g = gaps[i];
        const cx = ox + (g.x + 0.5) * cell;
        const cy = oy + (g.y + 0.5) * cell;
        previewCtx.beginPath();
        previewCtx.arc(cx, cy, radius * 0.75, 0, Math.PI * 2);
        previewCtx.fill();
      }
    }

    const exactX = lw === w;
    const exactY = lh === h;
    const denomX = Math.max(1, lw - 1);
    const denomY = Math.max(1, lh - 1);
    for (let i = 0; i < lights.length; i++) {
      const p = lights[i];
      const sx = exactX ? p.x : Math.min(w - 1, Math.round((p.x / denomX) * (w - 1)));
      const sy = exactY ? p.y : Math.min(h - 1, Math.round((p.y / denomY) * (h - 1)));
      const idx = (sy * w + sx) * 4;
      const r = imgData[idx];
      const g = imgData[idx + 1];
      const b = imgData[idx + 2];

      const cx = ox + (p.x + 0.5) * cell;
      const cy = oy + (p.y + 0.5) * cell;
      previewCtx.fillStyle = `rgb(${r},${g},${b})`;
      previewCtx.beginPath();
      previewCtx.arc(cx, cy, radius, 0, Math.PI * 2);
      previewCtx.fill();
    }
    return;
  }

  // LED Matrix mode: realistic dark PCB pitch between LEDs
  const cellW = dispW / w;
  const cellH = dispH / h;
  if (cellW < 3 || cellH < 3) {
    // High density (128x128+): draw sharp pixel buffer + subtle diffuser mask
    previewCtx.imageSmoothingEnabled = false;
    previewCtx.drawImage(frameCanvas, 0, 0, dispW, dispH);
    previewCtx.fillStyle = "rgba(0,0,0,0.22)";
    for (let y = 0; y < dispH; y += Math.max(2, Math.round(cellH))) {
      previewCtx.fillRect(0, y, dispW, 1);
    }
    for (let x = 0; x < dispW; x += Math.max(2, Math.round(cellW))) {
      previewCtx.fillRect(x, 0, 1, dispH);
    }
  } else {
    const rDot = Math.max(1.2, Math.min(cellW, cellH) * 0.4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        const r = imgData[idx];
        const g = imgData[idx + 1];
        const b = imgData[idx + 2];
        const cx = (x + 0.5) * cellW;
        const cy = (y + 0.5) * cellH;
        previewCtx.fillStyle = `rgb(${r},${g},${b})`;
        previewCtx.beginPath();
        previewCtx.arc(cx, cy, rDot, 0, Math.PI * 2);
        previewCtx.fill();
      }
    }
  }
}

function animationLoop(nowMs) {
  if (!state.lastTickMs) state.lastTickMs = nowMs;
  const dt = (nowMs - state.lastTickMs) / 1000;
  state.lastTickMs = nowMs;

  if (state.source && state.playing && !state.converting) {
    if (state.source.kind === "video" && state.source.videoElement) {
      const v = state.source.videoElement;
      if (v.currentTime < state.trimStart || v.currentTime >= state.trimEnd) {
        v.currentTime = state.trimStart;
      }
      state.currentTime = v.currentTime;
    } else if (state.source.kind !== "image") {
      state.currentTime += dt;
      if (state.currentTime < state.trimStart || state.currentTime >= state.trimEnd) {
        state.currentTime = state.trimStart;
      }
    }
    els.timeScrubber.value = String(state.currentTime);
    els.timeCurrent.textContent = `${state.currentTime.toFixed(2)}s`;
  }

  if (!state.converting) {
    drawPreviewStage();
  }
  requestAnimationFrame(animationLoop);
}

// --- Convert & Download ---
async function runConvert() {
  if (!state.source || state.converting) return;
  state.converting = true;
  els.convertBtn.disabled = true;
  els.downloadBtn.disabled = true;
  els.convertBtn.textContent = "Converting...";

  const wasPlaying = state.playing;
  if (state.source.kind === "video" && state.source.videoElement) {
    state.source.videoElement.pause();
  }

  try {
    const result = await encodeMedia(
      state.source,
      {
        width: state.width,
        height: state.height,
        fps: state.fps,
        maxFrames: state.maxFrames,
        trimStart: state.trimStart,
        trimEnd: state.trimEnd,
        format: state.format,
        storage: state.storage,
        autoFit: state.autoFit,
        jpegQuality: state.jpegQuality,
        gifColors: state.gifColors,
        dither: state.gifDither,
        fit: state.fit,
        zoom: state.zoom,
        panX: state.panX,
        panY: state.panY,
        brightness: state.brightness,
        contrast: state.contrast,
        saturation: state.saturation,
        gamma: state.gamma,
        pixelated: state.pixelated,
        cornerMarkers: state.cornerMarkers,
      },
      ({ stage, current, total }) => {
        const label = stage === "extract" ? "Sampling frames" : "Encoding frames";
        els.encodeStatus.textContent = `${label} ${current}/${total}...`;
      },
    );

    state.lastExport = result;
    els.downloadBtn.disabled = false;

    const pct = Math.min(100, Math.round((result.bytes.length / LITTLEFS_MAX_BYTES) * 100));
    els.budgetFill.style.width = state.storage === "flash" ? `${pct}%` : "100%";

    if (state.storage === "flash") {
      els.budgetNums.textContent = `${formatBytes(result.bytes.length)} / 256.0 KB (${pct}%) · ${result.frameCount} frames @ ${result.fps} fps`;
      els.budgetFill.className = result.fitsFlash
        ? pct > 85 ? "budget-fill warn" : "budget-fill"
        : "budget-fill over";
      if (!result.fitsFlash) {
        els.compatBadge.textContent = "Over 256 KB LittleFS cap — switch to SD Card or shorten trim";
        els.compatBadge.className = "compat-tag err";
      } else if (result.autoAdjusted) {
        els.compatBadge.textContent = `${result.adjustmentNote} · Ready for LittleFS`;
        els.compatBadge.className = "compat-tag warn";
      } else {
        updateSpecReadouts();
      }
    } else {
      els.budgetNums.textContent = `${formatBytes(result.bytes.length)} · ${result.frameCount} frames @ ${result.fps} fps (SD Card)`;
      els.budgetFill.className = "budget-fill";
      updateSpecReadouts();
    }

    els.encodeStatus.textContent = `Converted ${result.width}×${result.height} .${result.extension} (${formatBytes(result.bytes.length)})`;
    updateUploadMetadata();
  } catch (err) {
    els.encodeStatus.textContent = `Conversion failed: ${err.message}`;
  } finally {
    state.converting = false;
    els.convertBtn.disabled = false;
    els.convertBtn.textContent = "Convert & Optimize";
    if (wasPlaying && state.source?.kind === "video" && state.source.videoElement) {
      state.source.videoElement.play().catch(() => {});
    }
  }
}

function downloadLastExport() {
  if (!state.lastExport) return;
  const target = buildTargetPath(state.storage, state.lastExport.extension, els.uploadFilename.value || suggestFilename());
  const blob = new Blob([state.lastExport.bytes], { type: state.lastExport.mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = target.filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// --- Tabs & Upload ---
function switchTab(tabId) {
  document.querySelectorAll(".tab-btn").forEach((b) => {
    const active = b.dataset.tab === tabId;
    b.classList.toggle("active", active);
    b.setAttribute("aria-selected", String(active));
  });
  document.querySelectorAll(".tab-pane").forEach((p) => {
    p.classList.toggle("active", p.id === `tab-${tabId}`);
  });
}

function showUploadStatus(kind, msg) {
  els.uploadStatus.className = `notice ${kind}`;
  els.uploadStatus.textContent = msg;
  els.uploadStatus.classList.remove("hidden");
}

// --- Wire Events ---
function wireEvents() {
  // Tabs
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  // View modes
  document.querySelectorAll("[data-view]").forEach((btn) => {
    btn.addEventListener("click", () => setViewMode(btn.dataset.view));
  });

  // Size modes
  document.querySelectorAll("[data-size-mode]").forEach((btn) => {
    btn.addEventListener("click", () => setSizeMode(btn.dataset.sizeMode));
  });

  // Quick size chips
  document.querySelectorAll("[data-size]").forEach((chip) => {
    chip.addEventListener("click", () => {
      const [w, h] = chip.dataset.size.split("x").map(Number);
      state.width = w;
      state.height = h;
      els.customWidth.value = String(w);
      els.customHeight.value = String(h);
      els.uploadFilename.value = suggestFilename();
      invalidateExport();
    });
  });

  // Custom W/H inputs
  const onCustomDim = () => {
    state.width = Math.max(1, Math.min(512, Number(els.customWidth.value) || 64));
    state.height = Math.max(1, Math.min(512, Number(els.customHeight.value) || 64));
    els.uploadFilename.value = suggestFilename();
    invalidateExport();
  };
  els.customWidth.addEventListener("change", onCustomDim);
  els.customHeight.addEventListener("change", onCustomDim);

  // Demo clips
  document.querySelectorAll("[data-demo]").forEach((btn) => {
    btn.addEventListener("click", () => setSource(createDemoSource(btn.dataset.demo)));
  });

  // File pickers & drag-and-drop
  els.browseMediaBtn.addEventListener("click", () => els.mediaFileInput.click());
  els.mediaFileInput.addEventListener("change", (e) => {
    handleIncomingFile(e.target.files?.[0]);
    e.target.value = "";
  });

  els.browseMllBtn.addEventListener("click", () => els.mllFileInput.click());
  els.mllFileInput.addEventListener("change", (e) => {
    handleIncomingFile(e.target.files?.[0]);
    e.target.value = "";
  });

  for (const dropEl of [els.sourceStrip, els.stageBezel]) {
    dropEl.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropEl.classList.add("drag-over");
    });
    dropEl.addEventListener("dragleave", () => dropEl.classList.remove("drag-over"));
    dropEl.addEventListener("drop", (e) => {
      e.preventDefault();
      dropEl.classList.remove("drag-over");
      handleIncomingFile(e.dataTransfer?.files?.[0]);
    });
  }

  // .mll preset & live editor
  els.mllPresetSelect.addEventListener("change", () => {
    const preset = MLL_PRESETS.find((p) => p.id === els.mllPresetSelect.value);
    if (!preset) return;
    state.mllPresetId = preset.id;
    state.mllSource = preset.source;
    state.mllOverrides = {};
    els.mllSource.value = preset.source;
    reparseMll(true);
  });

  let mllDebounce = null;
  els.mllSource.addEventListener("input", () => {
    state.mllSource = els.mllSource.value;
    clearTimeout(mllDebounce);
    mllDebounce = setTimeout(() => reparseMll(true), 220);
  });

  // Playback transport
  els.playToggleBtn.addEventListener("click", () => {
    state.playing = !state.playing;
    els.playToggleBtn.textContent = state.playing ? "Pause" : "Play";
    if (state.source?.kind === "video" && state.source.videoElement) {
      if (state.playing) state.source.videoElement.play().catch(() => {});
      else state.source.videoElement.pause();
    }
  });

  els.timeScrubber.addEventListener("input", () => {
    state.currentTime = Number(els.timeScrubber.value);
    els.timeCurrent.textContent = `${state.currentTime.toFixed(2)}s`;
    if (state.source?.kind === "video" && state.source.videoElement) {
      state.source.videoElement.currentTime = state.currentTime;
    }
  });

  // Encode & Grade controls
  els.cornerMarkers.addEventListener("change", () => {
    state.cornerMarkers = els.cornerMarkers.checked;
    invalidateExport();
  });
  els.outputFormat.addEventListener("change", () => {
    state.format = els.outputFormat.value;
    els.uploadFilename.value = suggestFilename();
    invalidateExport();
  });
  els.storageTarget.addEventListener("change", () => {
    state.storage = els.storageTarget.value;
    invalidateExport();
  });
  els.autoFit.addEventListener("change", () => {
    state.autoFit = els.autoFit.checked;
    invalidateExport();
  });
  els.fitMode.addEventListener("change", () => {
    state.fit = els.fitMode.value;
    invalidateExport();
  });
  els.zoomRange.addEventListener("input", () => {
    state.zoom = Number(els.zoomRange.value) / 100;
    els.zoomVal.textContent = `${els.zoomRange.value}%`;
    invalidateExport();
  });
  els.panX.addEventListener("input", () => {
    state.panX = Number(els.panX.value);
    els.panXVal.textContent = `${state.panX}%`;
    invalidateExport();
  });
  els.panY.addEventListener("input", () => {
    state.panY = Number(els.panY.value);
    els.panYVal.textContent = `${state.panY}%`;
    invalidateExport();
  });
  els.pixelatedScale.addEventListener("change", () => {
    state.pixelated = els.pixelatedScale.checked;
    invalidateExport();
  });
  els.fpsRange.addEventListener("input", () => {
    state.fps = Number(els.fpsRange.value);
    els.fpsVal.textContent = `${state.fps} fps`;
    invalidateExport();
  });
  els.maxFrames.addEventListener("input", () => {
    state.maxFrames = Number(els.maxFrames.value);
    els.maxFramesVal.textContent = String(state.maxFrames);
    invalidateExport();
  });
  els.trimStart.addEventListener("input", () => {
    state.trimStart = Number(els.trimStart.value);
    if (state.trimStart >= state.trimEnd - 0.05) {
      state.trimEnd = Math.min(state.source?.duration || 2.4, state.trimStart + 0.1);
      els.trimEnd.value = String(state.trimEnd);
    }
    updateTrimLabels();
    invalidateExport();
  });
  els.trimEnd.addEventListener("input", () => {
    state.trimEnd = Number(els.trimEnd.value);
    if (state.trimEnd <= state.trimStart + 0.05) {
      state.trimStart = Math.max(0, state.trimEnd - 0.1);
      els.trimStart.value = String(state.trimStart);
    }
    updateTrimLabels();
    invalidateExport();
  });
  els.jpegQuality.addEventListener("input", () => {
    state.jpegQuality = Number(els.jpegQuality.value) / 100;
    els.jpegQualityVal.textContent = `${els.jpegQuality.value}%`;
    invalidateExport();
  });
  els.gifColors.addEventListener("change", () => {
    state.gifColors = Number(els.gifColors.value);
    invalidateExport();
  });
  els.gifDither.addEventListener("change", () => {
    state.gifDither = els.gifDither.checked;
    invalidateExport();
  });

  // LED Grading
  els.gradeBrightness.addEventListener("input", () => {
    state.brightness = Number(els.gradeBrightness.value) / 100;
    els.gradeBrightnessVal.textContent = `${els.gradeBrightness.value}%`;
    invalidateExport();
  });
  els.gradeContrast.addEventListener("input", () => {
    state.contrast = Number(els.gradeContrast.value) / 100;
    els.gradeContrastVal.textContent = `${els.gradeContrast.value}%`;
    invalidateExport();
  });
  els.gradeSaturation.addEventListener("input", () => {
    state.saturation = Number(els.gradeSaturation.value) / 100;
    els.gradeSaturationVal.textContent = `${els.gradeSaturation.value}%`;
    invalidateExport();
  });
  els.gradeGamma.addEventListener("input", () => {
    state.gamma = Number(els.gradeGamma.value);
    els.gradeGammaVal.textContent = state.gamma.toFixed(2);
    invalidateExport();
  });
  els.resetGradeBtn.addEventListener("click", () => {
    state.brightness = 1;
    state.contrast = 1;
    state.saturation = 1.1;
    state.gamma = 1;
    els.gradeBrightness.value = "100";
    els.gradeBrightnessVal.textContent = "100%";
    els.gradeContrast.value = "100";
    els.gradeContrastVal.textContent = "100%";
    els.gradeSaturation.value = "110";
    els.gradeSaturationVal.textContent = "110%";
    els.gradeGamma.value = "1.0";
    els.gradeGammaVal.textContent = "1.00";
    invalidateExport();
  });

  // Export actions
  els.convertBtn.addEventListener("click", runConvert);
  els.downloadBtn.addEventListener("click", downloadLastExport);
  els.jumpUploadBtn.addEventListener("click", () => switchTab("upload"));

  // Upload actions
  els.boardHost.addEventListener("input", updateUploadMetadata);
  els.uploadFilename.addEventListener("input", updateUploadMetadata);

  els.pingBoardBtn.addEventListener("click", async () => {
    showUploadStatus("", "Testing connection...");
    try {
      const res = await pingMoonLightBoard(els.boardHost.value);
      showUploadStatus("ok", `Connected to MoonLight at ${res.base}`);
    } catch (err) {
      showUploadStatus("err", err.message);
    }
  });

  els.uploadBtn.addEventListener("click", async () => {
    if (!state.lastExport) {
      await runConvert();
      if (!state.lastExport) return;
    }
    if (state.storage === "flash" && !state.lastExport.fitsFlash) {
      showUploadStatus("err", "File exceeds the 256 KB LittleFS flash upload cap. Switch storage to SD Card (/sd/) or shorten the clip.");
      return;
    }
    els.uploadBtn.disabled = true;
    els.uploadProgressWrap.classList.remove("hidden");
    els.uploadProgressFill.style.width = "0%";
    showUploadStatus("", "Uploading to MoonLight board...");

    try {
      const res = await uploadToMoonLight({
        rawHost: els.boardHost.value,
        storage: state.storage,
        extension: state.lastExport.extension,
        filename: els.uploadFilename.value || suggestFilename(),
        bytes: state.lastExport.bytes,
        onProgress: (pct) => {
          els.uploadProgressFill.style.width = `${pct}%`;
        },
      });
      showUploadStatus("ok", `Uploaded to ${res.base}${res.fullPath} (${formatBytes(state.lastExport.bytes)}). Select it in PictureService!`);
    } catch (err) {
      showUploadStatus("err", err.message);
    } finally {
      els.uploadBtn.disabled = false;
    }
  });

  els.copyCurlBtn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(els.curlCommand.textContent);
      els.copyCurlBtn.textContent = "Copied!";
      setTimeout(() => (els.copyCurlBtn.textContent = "Copy curl Command"), 1500);
    } catch {
      showUploadStatus("warn", "Clipboard blocked — select and copy the command above manually.");
    }
  });
}

// --- Boot ---
renderPanelPresets();
populateMllPresetSelect();
els.mllSource.value = state.mllSource;
reparseMll(true);
wireEvents();
setSource(createDemoSource("synthwave"));
requestAnimationFrame(animationLoop);
