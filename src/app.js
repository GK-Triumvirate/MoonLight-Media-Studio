// MoonLight Media Studio — interactive studio UI controller.

import { evaluateMll } from "./mll-parser.js";
import { PANEL_PRESETS, MLL_PRESETS } from "./mll-presets.js";
import {
  applyWallTransformToMll,
  buildExportMask,
  transformedDimensions,
  wallShapeContains,
} from "./wall-model.js";
import {
  MAX_JPEG_FRAME_BYTES,
  createDemoSource,
  encodeMedia,
  loadMediaFile,
  renderProcessedFrame,
} from "./media-engine.js";
import {
  buildCurlCommand,
  buildMllTargetPath,
  buildTargetPath,
  isMixedContentBlocked,
  normalizeBoardBase,
  parseBoardState,
  pingMoonLightBoard,
  uploadMllToMoonLight,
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
  wallShape: "rectangle", // "rectangle" | "circle" | "ellipse"
  wallRotate: 0,          // 0 | 90 | 180 | 270
  wallMirror: "none",     // "none" | "X" | "Y" | "XY"
  bakeMask: true,
  bakeTransform: false,
  panelOverlay: true,
  mllSource: MLL_PRESETS[0].source, // stacked128_round.mll
  mllPresetId: MLL_PRESETS[0].id,
  mllOverrides: {},
  mllResult: null,
  format: "avi",
  storage: "flash",
  flashBudget: 512 * 1024,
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
  exportEpoch: 0,
  converting: false,
  filenameEdited: false,
  detectedBoard: null,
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
  panelOverlay: $("panel-overlay"),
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
  wallShape: $("wall-shape"),
  wallRotate: $("wall-rotate"),
  wallMirror: $("wall-mirror"),
  bakeMask: $("bake-mask"),
  bakeTransform: $("bake-transform"),
  outputFormat: $("output-format"),
  storageTarget: $("storage-target"),
  flashBudgetWrap: $("flash-budget-wrap"),
  flashBudget: $("flash-budget"),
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
  boardSyncBox: $("board-sync-box"),
  boardSyncText: $("board-sync-text"),
  applyBoardWallBtn: $("apply-board-wall-btn"),
  boardStateJson: $("board-state-json"),
  parseBoardJsonBtn: $("parse-board-json-btn"),
  uploadFilename: $("upload-filename"),
  uploadTargetPath: $("upload-target-path"),
  uploadBtn: $("upload-btn"),
  uploadMllBtn: $("upload-mll-btn"),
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

const MAX_WALL_DIM = 1024;

function getEffectiveMll() {
  if (!state.mllResult) return null;
  return applyWallTransformToMll(state.mllResult, {
    rotate: state.wallRotate,
    mirror: state.wallMirror,
    shape: state.wallShape,
  });
}

function getEffectiveDimensions() {
  if (state.sizeMode === "mll" && state.mllResult) {
    const eff = getEffectiveMll();
    return {
      width: Math.min(MAX_WALL_DIM, Math.max(1, eff.width)),
      height: Math.min(MAX_WALL_DIM, Math.max(1, eff.height)),
    };
  }
  const eff = transformedDimensions(state.width, state.height, state.wallRotate);
  return {
    width: Math.min(MAX_WALL_DIM, Math.max(1, eff.width)),
    height: Math.min(MAX_WALL_DIM, Math.max(1, eff.height)),
  };
}

function getActiveExportMask(w, h) {
  if (!state.bakeMask) return null;
  const effMll = state.sizeMode === "mll" ? getEffectiveMll() : null;
  return buildExportMask({
    width: w,
    height: h,
    shape: state.wallShape,
    mllResult: effMll,
  });
}

function suggestFilename() {
  const { width, height } = getEffectiveDimensions();
  const base = (state.source?.name || "clip")
    .replace(/\.[^.]+$/, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 28) || "clip";
  const shapeTag = state.wallShape !== "rectangle" ? `_${state.wallShape}` : "";
  const suffix = state.sizeMode === "mll" && state.mllResult
    ? `${state.mllResult.className.replace(/Layout$/i, "").toLowerCase()}_${width}x${height}${shapeTag}`
    : `${width}x${height}${shapeTag}`;
  return `${base}_${suffix}.${state.format}`;
}

function syncSuggestedFilename() {
  if (!state.filenameEdited) {
    els.uploadFilename.value = suggestFilename();
  }
}

function invalidateExport() {
  state.exportEpoch++;
  state.lastExport = null;
  els.downloadBtn.disabled = true;
  els.budgetFill.style.width = "0%";
  els.budgetFill.className = "budget-fill";
  const capText = state.storage === "sd"
    ? "SD Card (/sd/, Unlimited)"
    : state.flashBudget > 0
      ? `Target: ${formatBytes(state.flashBudget)} Flash`
      : "Flash (No cap — board free space)";
  els.budgetNums.textContent = `Not converted yet · ${capText}`;
  els.encodeStatus.textContent = "Settings changed — click Convert & Optimize";
  updateSpecReadouts();
}

function updateSpecReadouts() {
  const { width, height } = getEffectiveDimensions();
  const fmtUpper = state.format.toUpperCase();
  const capShort = state.storage === "sd"
    ? "SD Unlimited"
    : state.flashBudget > 0
      ? `Flash ≤${formatBytes(state.flashBudget)}`
      : "Flash Free Space";
  const shapeNote = state.wallShape !== "rectangle" ? ` · ${state.wallShape}` : "";
  els.topbarSpec.textContent = `${width}×${height}${shapeNote} · ${state.fps} fps · ${fmtUpper} · ${capShort}`;

  let targetName = "Custom";
  if (state.sizeMode === "panel") {
    const p = PANEL_PRESETS.find((x) => x.id === state.activePresetId);
    targetName = p ? p.name : "Panel";
  } else if (state.sizeMode === "mll" && state.mllResult) {
    const eff = getEffectiveMll();
    const ps = eff.panelSummary;
    const panelNote = ps && ps.hasMarkers ? `${ps.count}× ${ps.cols}×${ps.rows}, ` : "";
    const gapNote = eff.gapCount > 0 ? `, ${eff.gapCount.toLocaleString()} gaps` : "";
    targetName = `${eff.className} (${panelNote}${eff.lightCount.toLocaleString()} LEDs${gapNote})`;
  }
  const transformBits = [];
  if (state.wallShape !== "rectangle") transformBits.push(state.wallShape);
  if (state.wallRotate) transformBits.push(`${state.wallRotate}°`);
  if (state.wallMirror !== "none") transformBits.push(`mirror ${state.wallMirror}`);
  const tSuffix = transformBits.length ? ` · ${transformBits.join(", ")}` : "";
  els.stageBadge.textContent = `${width}×${height} · ${targetName}${tSuffix}`;

  const compatMap = {
    avi: "ESP32 ROM TJpgDec Ready (RIFF MJPEG AVI · Exact FPS)",
    mjpeg: state.fps === 25
      ? "ESP32 ROM TJpgDec Ready (Raw MJPEG · 25 fps)"
      : `Raw MJPEG has no FPS header — ESP32 plays at 25 fps (${(25 / state.fps).toFixed(1)}× speed); prefer .avi`,
    gif: "MoonLight 18 KB Streaming GifDecoder Ready (GIF89a)",
    mp4: "Host / Computer Only (ffmpeg) — use .avi, .mjpeg, or .gif on ESP32 boards",
    ppm: "Lossless P6 PPM Fixture — not scanned on ESP32 boards",
  };
  const isClean = state.format === "avi" || state.format === "gif" || (state.format === "mjpeg" && state.fps === 25);
  els.compatBadge.textContent = compatMap[state.format] || "MoonLight Ready";
  els.compatBadge.className = isClean ? "compat-tag" : "compat-tag warn";

  els.jpegOpts.classList.toggle("hidden", !["mp4", "avi", "mjpeg"].includes(state.format));
  els.gifOpts.classList.toggle("hidden", state.format !== "gif");
  els.flashBudgetWrap.classList.toggle("hidden", state.storage !== "flash");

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
  syncSuggestedFilename();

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
    const eff = getEffectiveMll();
    els.mllSummary.className = res.warnings?.length ? "mll-summary warn" : "mll-summary";
    const ps = eff.panelSummary;
    const panelText = ps && ps.hasMarkers
      ? ` · ${ps.count}× ${ps.cols}×${ps.rows}${ps.autoScanRate ? ` (1/${ps.autoScanRate} scan)` : ""}`
      : "";
    const gapText = eff.gapCount > 0 ? ` · ${eff.gapCount.toLocaleString()} gaps` : "";
    const warnText = res.warnings?.length ? ` · ⚠ ${res.warnings[0]}` : "";
    els.mllSummary.textContent = `${eff.className} · ${eff.width}×${eff.height}${panelText} · ${eff.lightCount.toLocaleString()} LEDs${gapText}${warnText}`;

    if (state.sizeMode === "mll") {
      state.width = Math.min(MAX_WALL_DIM, Math.max(1, res.width));
      state.height = Math.min(MAX_WALL_DIM, Math.max(1, res.height));
      els.customWidth.value = String(state.width);
      els.customHeight.value = String(state.height);
      syncSuggestedFilename();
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
    invalidateExport();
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
      range.max = String(ctrl.max);
      range.step = "1";
      range.value = String(ctrl.value);
      range.addEventListener("input", () => {
        const num = Number(range.value);
        valSpan.textContent = String(num);
        state.mllOverrides[ctrl.name] = num;
        reparseMll(false);
      });
      if (ctrl.max > 512) {
        const row = document.createElement("div");
        row.style.display = "grid";
        row.style.gridTemplateColumns = "1fr 72px";
        row.style.gap = "8px";
        row.style.alignItems = "center";
        const numInput = document.createElement("input");
        numInput.type = "number";
        numInput.min = String(ctrl.min);
        numInput.max = String(ctrl.max);
        numInput.value = String(ctrl.value);
        numInput.addEventListener("change", () => {
          const num = Math.min(ctrl.max, Math.max(ctrl.min, Number(numInput.value) || ctrl.min));
          numInput.value = String(num);
          range.value = String(num);
          valSpan.textContent = String(num);
          state.mllOverrides[ctrl.name] = num;
          reparseMll(false);
        });
        range.addEventListener("input", () => {
          numInput.value = range.value;
        });
        row.append(range, numInput);
        field.append(label, row);
      } else {
        field.append(label, range);
      }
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
    if (state.viewMode === "mll") setViewMode("led");
  } else if (mode === "custom") {
    state.width = Math.max(1, Math.min(MAX_WALL_DIM, Number(els.customWidth.value) || 64));
    state.height = Math.max(1, Math.min(MAX_WALL_DIM, Number(els.customHeight.value) || 64));
    if (state.viewMode === "mll") setViewMode("led");
  } else if (mode === "mll") {
    reparseMll(true);
    setViewMode("mll");
  }
  syncSuggestedFilename();
  invalidateExport();
}

function setViewMode(mode) {
  state.viewMode = mode;
  document.querySelectorAll("[data-view]").forEach((b) => {
    b.classList.toggle("active", b.dataset.view === mode);
  });
}

function refreshMllSummary() {
  if (!state.mllResult) return;
  const res = state.mllResult;
  const eff = getEffectiveMll();
  els.mllSummary.className = res.warnings?.length ? "mll-summary warn" : "mll-summary";
  const ps = eff.panelSummary;
  const panelText = ps && ps.hasMarkers
    ? ` · ${ps.count}× ${ps.cols}×${ps.rows}${ps.autoScanRate ? ` (1/${ps.autoScanRate} scan)` : ""}`
    : "";
  const gapText = eff.gapCount > 0 ? ` · ${eff.gapCount.toLocaleString()} gaps` : "";
  const warnText = res.warnings?.length ? ` · ⚠ ${res.warnings[0]}` : "";
  els.mllSummary.textContent = `${eff.className} · ${eff.width}×${eff.height}${panelText} · ${eff.lightCount.toLocaleString()} LEDs${gapText}${warnText}`;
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

  syncSuggestedFilename();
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

function drawPanelOverlay(panels, ox, oy, cell) {
  if (!state.panelOverlay || !panels || panels.length < 2) return;
  previewCtx.save();
  previewCtx.setLineDash([5, 4]);
  previewCtx.lineWidth = 1.5;
  previewCtx.font = "600 11px JetBrains Mono, ui-monospace, monospace";
  previewCtx.textBaseline = "top";
  for (let i = 0; i < panels.length; i++) {
    const p = panels[i];
    const rx = ox + p.minX * cell;
    const ry = oy + p.minY * cell;
    const rw = (p.maxX - p.minX + 1) * cell;
    const rh = (p.maxY - p.minY + 1) * cell;
    previewCtx.strokeStyle = "rgba(245, 158, 11, 0.85)";
    previewCtx.strokeRect(rx + 0.5, ry + 0.5, Math.max(1, rw - 1), Math.max(1, rh - 1));
    const label = `P${i + 1}`;
    const tw = previewCtx.measureText(label).width;
    previewCtx.fillStyle = "rgba(12, 14, 17, 0.82)";
    previewCtx.fillRect(rx + 4, ry + 4, tw + 8, 16);
    previewCtx.fillStyle = "#fbbf24";
    previewCtx.fillText(label, rx + 8, ry + 6);
  }
  previewCtx.restore();
}

// --- Live Canvas Renderer ---
function drawPreviewStage() {
  if (!state.source) return;
  const { width: w, height: h } = getEffectiveDimensions();

  if (frameCanvas.width !== w || frameCanvas.height !== h) {
    frameCanvas.width = w;
    frameCanvas.height = h;
  }

  const exportMask = getActiveExportMask(w, h);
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
    bakeTransform: state.bakeTransform,
    wallRotate: state.wallRotate,
    wallMirror: state.wallMirror,
    exportMask,
  });

  // Compute display canvas size keeping true aspect ratio (including thin/wide walls) up to 440px
  const maxSide = 440;
  const aspect = w / h;
  let dispW = aspect >= 1 ? maxSide : Math.round(maxSide * aspect);
  let dispH = aspect >= 1 ? Math.round(maxSide / aspect) : maxSide;
  dispW = Math.max(80, Math.min(maxSide, dispW));
  dispH = Math.max(80, Math.min(maxSide, dispH));

  if (els.previewCanvas.width !== dispW || els.previewCanvas.height !== dispH) {
    els.previewCanvas.width = dispW;
    els.previewCanvas.height = dispH;
  }

  previewCtx.fillStyle = "#040507";
  previewCtx.fillRect(0, 0, dispW, dispH);

  if (state.viewMode === "flat") {
    const cell = Math.min(dispW / w, dispH / h);
    const drawW = w * cell;
    const drawH = h * cell;
    const ox = (dispW - drawW) / 2;
    const oy = (dispH - drawH) / 2;
    previewCtx.imageSmoothingEnabled = false;
    previewCtx.drawImage(frameCanvas, ox, oy, drawW, drawH);
    return;
  }

  const imgData = frameCtx.getImageData(0, 0, w, h).data;

  if (state.viewMode === "mll" && state.mllResult) {
    const eff = getEffectiveMll();
    const { lights, gaps = [], width: lw, height: lh, panels = [] } = eff;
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
      const bufW = Math.min(512, Math.max(1, lw));
      const bufH = Math.min(512, Math.max(1, lh));
      if (mllCanvas.width !== bufW || mllCanvas.height !== bufH) {
        mllCanvas.width = bufW;
        mllCanvas.height = bufH;
      }
      const out = mllCtx.createImageData(bufW, bufH);
      const od = out.data;
      // Dark background
      for (let i = 0; i < od.length; i += 4) {
        od[i] = 4;
        od[i + 1] = 5;
        od[i + 2] = 7;
        od[i + 3] = 255;
      }
      const mapBx = (x) => (bufW === lw ? x : Math.min(bufW - 1, Math.round((x / Math.max(1, lw - 1)) * (bufW - 1))));
      const mapBy = (y) => (bufH === lh ? y : Math.min(bufH - 1, Math.round((y / Math.max(1, lh - 1)) * (bufH - 1))));
      // Subtle dark socket tint for addGap() slots so masked bezels remain legible
      for (let i = 0; i < gaps.length; i++) {
        const g = gaps[i];
        const bx = mapBx(g.x);
        const by = mapBy(g.y);
        if (bx < 0 || bx >= bufW || by < 0 || by >= bufH) continue;
        const oIdx = (by * bufW + bx) * 4;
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
        const bx = mapBx(p.x);
        const by = mapBy(p.y);
        if (bx < 0 || bx >= bufW || by < 0 || by >= bufH) continue;
        const sx = exactX ? p.x : Math.min(w - 1, Math.round((p.x / denomX) * (w - 1)));
        const sy = exactY ? p.y : Math.min(h - 1, Math.round((p.y / denomY) * (h - 1)));
        const sIdx = (sy * w + sx) * 4;
        const oIdx = (by * bufW + bx) * 4;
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
      drawPanelOverlay(panels, ox, oy, cell);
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
    drawPanelOverlay(panels, ox, oy, cell);
    return;
  }

  // LED Matrix mode: uniform square pitch with realistic dark PCB + whole-wall shape mask
  const pad = state.wallShape !== "rectangle" ? 10 : 0;
  const cell = Math.min((dispW - pad * 2) / w, (dispH - pad * 2) / h);
  const drawW = w * cell;
  const drawH = h * cell;
  const ox = (dispW - drawW) / 2;
  const oy = (dispH - drawH) / 2;
  const hasShape = state.wallShape !== "rectangle";

  if (cell < 3) {
    if (hasShape) {
      if (mllCanvas.width !== w || mllCanvas.height !== h) {
        mllCanvas.width = w;
        mllCanvas.height = h;
      }
      const out = mllCtx.createImageData(w, h);
      const od = out.data;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          if (wallShapeContains(state.wallShape, w, h, x, y)) {
            od[i] = imgData[i];
            od[i + 1] = imgData[i + 1];
            od[i + 2] = imgData[i + 2];
          } else {
            od[i] = 11;
            od[i + 1] = 14;
            od[i + 2] = 20;
          }
          od[i + 3] = 255;
        }
      }
      mllCtx.putImageData(out, 0, 0);
      previewCtx.imageSmoothingEnabled = false;
      previewCtx.drawImage(mllCanvas, ox, oy, drawW, drawH);
    } else {
      previewCtx.imageSmoothingEnabled = false;
      previewCtx.drawImage(frameCanvas, ox, oy, drawW, drawH);
    }
    previewCtx.fillStyle = "rgba(0,0,0,0.22)";
    const step = Math.max(2, Math.round(cell));
    for (let y = oy; y < oy + drawH; y += step) {
      previewCtx.fillRect(ox, y, drawW, 1);
    }
    for (let x = ox; x < ox + drawW; x += step) {
      previewCtx.fillRect(x, oy, 1, drawH);
    }
  } else {
    const rDot = Math.max(1.2, cell * 0.4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const cx = ox + (x + 0.5) * cell;
        const cy = oy + (y + 0.5) * cell;
        if (hasShape && !wallShapeContains(state.wallShape, w, h, x, y)) {
          previewCtx.fillStyle = "rgba(255,255,255,0.06)";
          previewCtx.beginPath();
          previewCtx.arc(cx, cy, rDot * 0.72, 0, Math.PI * 2);
          previewCtx.fill();
          continue;
        }
        const idx = (y * w + x) * 4;
        previewCtx.fillStyle = `rgb(${imgData[idx]},${imgData[idx + 1]},${imgData[idx + 2]})`;
        previewCtx.beginPath();
        previewCtx.arc(cx, cy, rDot, 0, Math.PI * 2);
        previewCtx.fill();
      }
    }
  }
}

function animationLoop(nowMs) {
  requestAnimationFrame(animationLoop);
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
    try {
      drawPreviewStage();
    } catch (err) {
      console.error("Preview render error:", err);
    }
  }
}

// --- Convert & Download ---
async function runConvert() {
  if (!state.source || state.converting) return;
  const myEpoch = state.exportEpoch;
  const { width, height } = getEffectiveDimensions();
  const budgetBytes = state.storage === "flash" ? state.flashBudget : 0;
  const exportMask = getActiveExportMask(width, height);
  const encodeOpts = {
    width,
    height,
    fps: state.fps,
    maxFrames: state.maxFrames,
    trimStart: state.trimStart,
    trimEnd: state.trimEnd,
    format: state.format,
    storage: state.storage,
    budgetBytes,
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
    bakeTransform: state.bakeTransform,
    wallRotate: state.wallRotate,
    wallMirror: state.wallMirror,
    exportMask,
  };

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
      encodeOpts,
      ({ stage, current, total }) => {
        if (myEpoch !== state.exportEpoch) return;
        const label = stage === "extract" ? "Sampling frames" : "Encoding frames";
        els.encodeStatus.textContent = `${label} ${current}/${total}...`;
      },
    );

    // Discard stale conversion if the user changed any setting mid-encode
    if (myEpoch !== state.exportEpoch) {
      return;
    }

    state.lastExport = result;
    els.downloadBtn.disabled = false;

    const hasTargetBudget = encodeOpts.storage === "flash" && budgetBytes > 0;
    const pct = hasTargetBudget ? Math.min(100, Math.round((result.bytes.length / budgetBytes) * 100)) : 100;
    els.budgetFill.style.width = `${pct}%`;

    if (hasTargetBudget) {
      els.budgetNums.textContent = `${formatBytes(result.bytes.length)} / ${formatBytes(budgetBytes)} (${pct}%) · ${result.frameCount} frames @ ${result.fps} fps`;
      els.budgetFill.className = result.fitsFlash
        ? pct > 85 ? "budget-fill warn" : "budget-fill"
        : "budget-fill over";
    } else if (encodeOpts.storage === "flash") {
      els.budgetNums.textContent = `${formatBytes(result.bytes.length)} · ${result.frameCount} frames @ ${result.fps} fps (Flash free space)`;
      els.budgetFill.className = "budget-fill";
    } else {
      els.budgetNums.textContent = `${formatBytes(result.bytes.length)} · ${result.frameCount} frames @ ${result.fps} fps (SD Card)`;
      els.budgetFill.className = "budget-fill";
    }

    if (result.exceedsJpegFrameLimit) {
      els.compatBadge.textContent = `Frame (${formatBytes(result.maxFrameBytes)}) exceeds MoonLight 128 KB JPEG decoder ceiling`;
      els.compatBadge.className = "compat-tag err";
    } else if (hasTargetBudget && !result.fitsFlash) {
      els.compatBadge.textContent = `Over ${formatBytes(budgetBytes)} target (v7.1 still uploads if flash has free space)`;
      els.compatBadge.className = "compat-tag warn";
    } else if (result.mjpegSpeedMismatch) {
      const prefix = result.autoAdjusted ? `${result.adjustmentNote} · ` : "";
      els.compatBadge.textContent = `${prefix}Raw MJPEG plays at fixed 25 fps on ESP32 (${(25 / result.requestedFps).toFixed(1)}× speed); prefer .avi`;
      els.compatBadge.className = "compat-tag warn";
    } else if (result.autoAdjusted) {
      els.compatBadge.textContent = `${result.adjustmentNote} · Ready for MoonLight`;
      els.compatBadge.className = "compat-tag warn";
    } else {
      updateSpecReadouts();
    }

    const maxFrameNote = result.maxFrameBytes > 0 ? ` · max frame ${formatBytes(result.maxFrameBytes)}` : "";
    els.encodeStatus.textContent = `Converted ${result.width}×${result.height} .${result.extension} (${formatBytes(result.bytes.length)}${maxFrameNote})`;
    updateUploadMetadata();
  } catch (err) {
    if (myEpoch === state.exportEpoch) {
      els.encodeStatus.textContent = `Conversion failed: ${err.message}`;
    }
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

// --- Tabs, Board Sync & Upload ---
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

function showDetectedBoard(board) {
  if (!board) return;
  state.detectedBoard = board;
  const parts = [];
  if (board.width && board.height) {
    parts.push(`${board.width}×${board.height}`);
  }
  if (board.lights != null) parts.push(`${board.lights.toLocaleString()} LEDs`);
  if (board.shape && board.shape !== "rectangle") parts.push(`shape: ${board.shape}`);
  if (board.rotate) parts.push(`rot: ${board.rotate}°`);
  if (board.mirror && board.mirror !== "none") parts.push(`mirror: ${board.mirror}`);
  if (board.freeFsBytes) parts.push(`free flash: ${formatBytes(board.freeFsBytes)}`);
  if (board.hub75Status) parts.push(`HUB75: ${board.hub75Status}`);
  if (!parts.length) return;
  els.boardSyncText.textContent = `Board wall: ${parts.join(" · ")}`;
  els.boardSyncBox.classList.remove("hidden");
}

function applyDetectedBoard() {
  const b = state.detectedBoard;
  if (!b) return;
  const rot = b.rotate || 0;
  let clampedFrom = null;
  if (b.width && b.height) {
    // Layouts.status reports post-rotation dimensions (`own_`); recover base panel dimensions so
    // getEffectiveDimensions(width, height, wallRotate) matches the board's exact wall box.
    const base = transformedDimensions(b.width, b.height, rot);
    if (base.width > MAX_WALL_DIM || base.height > MAX_WALL_DIM) {
      clampedFrom = `${b.width}×${b.height}`;
    }
    state.width = Math.max(1, Math.min(MAX_WALL_DIM, base.width));
    state.height = Math.max(1, Math.min(MAX_WALL_DIM, base.height));
    els.customWidth.value = String(state.width);
    els.customHeight.value = String(state.height);
    if (state.sizeMode !== "custom") {
      setSizeMode("custom");
    }
  }
  state.wallShape = b.shape || "rectangle";
  state.wallRotate = rot;
  state.wallMirror = b.mirror || "none";
  els.wallShape.value = state.wallShape;
  els.wallRotate.value = String(state.wallRotate);
  els.wallMirror.value = state.wallMirror;

  if (b.freeFsBytes && b.freeFsBytes > 0) {
    const cap = Math.floor(b.freeFsBytes * 0.8);
    if (cap >= 1048576) state.flashBudget = 1048576;
    else if (cap >= 524288) state.flashBudget = 524288;
    else state.flashBudget = 262144;
    els.flashBudget.value = String(state.flashBudget);
  }

  refreshMllSummary();
  syncSuggestedFilename();
  invalidateExport();
  const eff = getEffectiveDimensions();
  if (clampedFrom) {
    showUploadStatus(
      "warn",
      `Board wall (${clampedFrom}) exceeds Studio's ${MAX_WALL_DIM}px max side and was clamped to ${eff.width}×${eff.height}.`,
    );
  } else {
    showUploadStatus(
      "ok",
      `Applied board wall settings (${eff.width}×${eff.height}, ${state.wallShape}, ${state.wallRotate}°, mirror ${state.wallMirror}).`,
    );
  }
}

function suggestMllFilename() {
  const activePreset = MLL_PRESETS.find((p) => p.id === state.mllPresetId);
  if (activePreset && activePreset.source === state.mllSource) {
    return `${activePreset.id.replace(/[^a-zA-Z0-9_-]/g, "_")}.mll`;
  }
  const cls = (state.mllResult?.className || "custom")
    .replace(/Layout$/i, "")
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .toLowerCase();
  return `${cls || "custom"}.mll`;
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
      syncSuggestedFilename();
      invalidateExport();
    });
  });

  // Custom W/H inputs
  const onCustomDim = () => {
    state.width = Math.max(1, Math.min(MAX_WALL_DIM, Number(els.customWidth.value) || 64));
    state.height = Math.max(1, Math.min(MAX_WALL_DIM, Number(els.customHeight.value) || 64));
    syncSuggestedFilename();
    invalidateExport();
  };
  els.customWidth.addEventListener("change", onCustomDim);
  els.customHeight.addEventListener("change", onCustomDim);

  // Whole-wall shape, orientation & baking (MoonLight v7.1)
  els.panelOverlay.addEventListener("change", () => {
    state.panelOverlay = els.panelOverlay.checked;
  });
  els.wallShape.addEventListener("change", () => {
    state.wallShape = els.wallShape.value;
    refreshMllSummary();
    syncSuggestedFilename();
    invalidateExport();
  });
  els.wallRotate.addEventListener("change", () => {
    state.wallRotate = Number(els.wallRotate.value) || 0;
    refreshMllSummary();
    syncSuggestedFilename();
    invalidateExport();
  });
  els.wallMirror.addEventListener("change", () => {
    state.wallMirror = els.wallMirror.value;
    refreshMllSummary();
    syncSuggestedFilename();
    invalidateExport();
  });
  els.bakeMask.addEventListener("change", () => {
    state.bakeMask = els.bakeMask.checked;
    invalidateExport();
  });
  els.bakeTransform.addEventListener("change", () => {
    state.bakeTransform = els.bakeTransform.checked;
    invalidateExport();
  });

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
    syncSuggestedFilename();
    invalidateExport();
  });
  els.storageTarget.addEventListener("change", () => {
    state.storage = els.storageTarget.value;
    invalidateExport();
  });
  els.flashBudget.addEventListener("change", () => {
    state.flashBudget = Number(els.flashBudget.value) || 0;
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

  // Upload & Board Sync actions
  els.boardHost.addEventListener("input", updateUploadMetadata);
  els.uploadFilename.addEventListener("input", () => {
    state.filenameEdited = els.uploadFilename.value.trim().length > 0;
    updateUploadMetadata();
  });

  els.pingBoardBtn.addEventListener("click", async () => {
    showUploadStatus("", "Testing connection & reading board wall state...");
    try {
      const res = await pingMoonLightBoard(els.boardHost.value);
      if (res.board) showDetectedBoard(res.board);
      showUploadStatus("ok", `Connected to MoonLight at ${res.base}`);
    } catch (err) {
      showUploadStatus("err", err.message);
    }
  });

  els.parseBoardJsonBtn.addEventListener("click", () => {
    try {
      const board = parseBoardState(els.boardStateJson.value);
      showDetectedBoard(board);
      showUploadStatus("ok", "Read MoonLight wall geometry from pasted JSON — click Apply Board Wall.");
    } catch (err) {
      showUploadStatus("err", `Invalid board JSON: ${err.message}`);
    }
  });

  els.applyBoardWallBtn.addEventListener("click", applyDetectedBoard);

  els.uploadBtn.addEventListener("click", async () => {
    if (state.converting) return;
    if (!state.lastExport) {
      await runConvert();
      if (!state.lastExport) return;
    }
    const exp = state.lastExport;
    if (exp.exceedsJpegFrameLimit) {
      showUploadStatus(
        "err",
        `A frame (${formatBytes(exp.maxFrameBytes)}) exceeds MoonLight's ${formatBytes(MAX_JPEG_FRAME_BYTES)} JPEG decoder ceiling. Lower quality or dimensions first.`,
      );
      return;
    }
    const uploadSize = exp.bytes.length;
    els.uploadBtn.disabled = true;
    els.uploadProgressWrap.classList.remove("hidden");
    els.uploadProgressFill.style.width = "0%";
    showUploadStatus("", "Uploading to MoonLight board...");

    try {
      const res = await uploadToMoonLight({
        rawHost: els.boardHost.value,
        storage: state.storage,
        extension: exp.extension,
        filename: els.uploadFilename.value || suggestFilename(),
        bytes: exp.bytes,
        onProgress: (pct) => {
          els.uploadProgressFill.style.width = `${pct}%`;
        },
      });
      showUploadStatus("ok", `Uploaded to ${res.base}${res.fullPath} (${formatBytes(uploadSize)}). Select it in PictureService!`);
    } catch (err) {
      showUploadStatus("err", err.message);
    } finally {
      els.uploadBtn.disabled = false;
    }
  });

  els.uploadMllBtn.addEventListener("click", async () => {
    if (state.converting) return;
    if (!state.mllSource.trim()) {
      showUploadStatus("err", "No .mll layout script loaded. Switch to Layout & Size → Custom .mll first.");
      return;
    }
    const target = buildMllTargetPath(suggestMllFilename());
    els.uploadMllBtn.disabled = true;
    els.uploadProgressWrap.classList.remove("hidden");
    els.uploadProgressFill.style.width = "0%";
    showUploadStatus("", `Uploading ${target.filename} to ${target.fullPath}...`);

    try {
      const res = await uploadMllToMoonLight({
        rawHost: els.boardHost.value,
        filename: target.filename,
        source: state.mllSource,
        onProgress: (pct) => {
          els.uploadProgressFill.style.width = `${pct}%`;
        },
      });
      showUploadStatus("ok", `Uploaded .mll layout to ${res.base}${res.fullPath}. Reload Layouts on your board to select it!`);
    } catch (err) {
      showUploadStatus("err", err.message);
    } finally {
      els.uploadMllBtn.disabled = false;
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
