// Media decoding, canvas resizing/cropping/grading, procedural demo clips,
// and Auto-fit <= 256 KB LittleFS encoder orchestration.

import { decodeGif } from "./gif-decoder.js";
import { encodeMjpegMp4 } from "./encoders/mp4-encoder.js";
import { encodeMjpegAvi } from "./encoders/avi-encoder.js";
import { encodeAnimatedGif } from "./encoders/gif-encoder.js";
import { encodePpm, encodeRawMjpeg } from "./encoders/ppm-encoder.js";

export const LITTLEFS_MAX_BYTES = 256 * 1024;
export const LITTLEFS_SAFE_BYTES = 248 * 1024; // Leave small headroom under 256 KB upload cap

/**
 * Load a user-selected File (video, animated GIF, or static image) into a normalized source object.
 */
export async function loadMediaFile(file) {
  const name = file.name || "media";
  const lower = name.toLowerCase();
  const type = (file.type || "").toLowerCase();

  if (type === "image/gif" || lower.endsWith(".gif")) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const decoded = decodeGif(bytes);
    let totalMs = 0;
    const timestamps = [];
    for (const f of decoded.frames) {
      timestamps.push(totalMs / 1000);
      totalMs += f.delayMs;
    }
    const duration = Math.max(0.1, totalMs / 1000);
    // Pre-build ImageData objects for fast canvas blitting
    const frameImages = decoded.frames.map((f) => ({
      imageData: new ImageData(f.rgba, decoded.width, decoded.height),
      delayMs: f.delayMs,
    }));
    const scratch = document.createElement("canvas");
    scratch.width = decoded.width;
    scratch.height = decoded.height;
    const sctx = scratch.getContext("2d");

    return {
      kind: "gif",
      name,
      width: decoded.width,
      height: decoded.height,
      duration,
      frameCount: decoded.frames.length,
      nativeFps: Math.max(1, Math.min(60, Math.round(decoded.frames.length / duration))),
      getFrameAt(timeSec) {
        const t = ((timeSec % duration) + duration) % duration;
        let idx = 0;
        for (let i = 0; i < timestamps.length; i++) {
          if (timestamps[i] <= t) idx = i;
          else break;
        }
        sctx.putImageData(frameImages[idx].imageData, 0, 0);
        return scratch;
      },
      dispose() {},
    };
  }

  if (type.startsWith("video/") || /\.(mp4|m4v|webm|mov|ogv|mkv)$/i.test(lower)) {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.crossOrigin = "anonymous";
    video.src = url;

    await new Promise((resolve, reject) => {
      const onLoaded = () => {
        cleanup();
        resolve();
      };
      const onError = () => {
        cleanup();
        reject(new Error("Browser could not decode this video format. Try MP4 (H.264/MJPEG), WebM, or MOV."));
      };
      const cleanup = () => {
        video.removeEventListener("loadeddata", onLoaded);
        video.removeEventListener("error", onError);
      };
      video.addEventListener("loadeddata", onLoaded);
      video.addEventListener("error", onError);
    });

    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 2.0;

    return {
      kind: "video",
      name,
      width: video.videoWidth || 128,
      height: video.videoHeight || 128,
      duration,
      frameCount: Math.max(1, Math.round(duration * 24)),
      nativeFps: 24,
      videoElement: video,
      async seekTo(timeSec) {
        const clamped = Math.max(0, Math.min(Math.max(0, duration - 0.005), timeSec));
        if (Math.abs(video.currentTime - clamped) < 0.002 && video.readyState >= 2) {
          return video;
        }
        await new Promise((resolve) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            video.removeEventListener("seeked", finish);
            clearTimeout(timer);
            resolve();
          };
          const timer = setTimeout(finish, 400);
          video.addEventListener("seeked", finish, { once: true });
          video.currentTime = clamped;
        });
        return video;
      },
      getFrameAt() {
        return video;
      },
      dispose() {
        video.pause();
        video.removeAttribute("src");
        video.load();
        URL.revokeObjectURL(url);
      },
    };
  }

  // Static image (.png, .jpg, .webp, .bmp, .svg)
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.src = url;
  await new Promise((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("Could not load image file"));
  });

  return {
    kind: "image",
    name,
    width: img.naturalWidth || 128,
    height: img.naturalHeight || 128,
    duration: 1.0,
    frameCount: 1,
    nativeFps: 1,
    getFrameAt() {
      return img;
    },
    dispose() {
      URL.revokeObjectURL(url);
    },
  };
}

/**
 * Create a procedural animated demo source so users can test presets, .mll layouts,
 * and exports immediately without uploading a file first.
 */
export function createDemoSource(kind = "synthwave") {
  const width = 128;
  const height = 128;
  const duration = 2.4;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");

  const labels = {
    synthwave: "demo_synthwave_sunset.mp4",
    plasma: "demo_plasma_rings.mp4",
    tunnel: "demo_neon_tunnel.mp4",
  };

  function drawFrame(timeSec) {
    const phase = ((timeSec % duration) / duration) * Math.PI * 2;

    if (kind === "plasma") {
      const img = ctx.createImageData(width, height);
      const d = img.data;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const nx = (x / width - 0.5) * 4;
          const ny = (y / height - 0.5) * 4;
          const dist = Math.sqrt(nx * nx + ny * ny);
          const v =
            Math.sin(nx * 2.2 + phase) +
            Math.sin(ny * 2.2 - phase) +
            Math.sin(dist * 3.5 - phase * 2);
          const r = Math.round(127.5 + 127.5 * Math.sin(v * 1.4));
          const g = Math.round(127.5 + 127.5 * Math.sin(v * 1.4 + 2.09));
          const b = Math.round(127.5 + 127.5 * Math.sin(v * 1.4 + 4.18));
          const i = (y * width + x) * 4;
          d[i] = r;
          d[i + 1] = g;
          d[i + 2] = b;
          d[i + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
      return canvas;
    }

    if (kind === "tunnel") {
      ctx.fillStyle = "#05070b";
      ctx.fillRect(0, 0, width, height);
      const cx = width / 2;
      const cy = height / 2;
      for (let r = 8; r >= 1; r--) {
        const t = ((r / 8 + (timeSec % duration) / duration) % 1);
        const rad = t * width * 0.72;
        const hue = (t * 300 + phase * 30) % 360;
        ctx.strokeStyle = `hsl(${hue}, 95%, ${45 + t * 20}%)`;
        ctx.lineWidth = 2 + t * 5;
        ctx.beginPath();
        ctx.arc(cx, cy, rad, 0, Math.PI * 2);
        ctx.stroke();
      }
      // Rotating amber scan bar
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(phase);
      ctx.strokeStyle = "#fbbf24";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(width * 0.45, 0);
      ctx.stroke();
      ctx.restore();
      return canvas;
    }

    // Default: synthwave sunset with moving grid horizon
    const sky = ctx.createLinearGradient(0, 0, 0, height * 0.62);
    sky.addColorStop(0, "#0c0f24");
    sky.addColorStop(0.55, "#7c2d12");
    sky.addColorStop(1, "#f59e0b");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, width, height * 0.62);

    // Sun with scanline slices
    const sunY = height * 0.42 + Math.sin(phase) * 5;
    const sunGrad = ctx.createLinearGradient(0, sunY - 26, 0, sunY + 26);
    sunGrad.addColorStop(0, "#fef08a");
    sunGrad.addColorStop(0.6, "#f59e0b");
    sunGrad.addColorStop(1, "#dc2626");
    ctx.fillStyle = sunGrad;
    ctx.beginPath();
    ctx.arc(width / 2, sunY, 26, 0, Math.PI * 2);
    ctx.fill();

    // Horizon ground
    ctx.fillStyle = "#080b12";
    ctx.fillRect(0, height * 0.62, width, height * 0.38);

    // Moving perspective lines
    ctx.strokeStyle = "#f59e0b";
    ctx.lineWidth = 1.5;
    const horizon = height * 0.62;
    for (let i = -5; i <= 5; i++) {
      ctx.beginPath();
      ctx.moveTo(width / 2 + i * 6, horizon);
      ctx.lineTo(width / 2 + i * 28, height);
      ctx.stroke();
    }
    const scroll = (timeSec % duration) / duration;
    for (let i = 0; i < 6; i++) {
      const f = ((i / 6 + scroll) % 1);
      const y = horizon + Math.pow(f, 1.8) * (height - horizon);
      ctx.strokeStyle = `rgba(56, 189, 248, ${0.35 + f * 0.65})`;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }
    return canvas;
  }

  return {
    kind: "demo",
    demoKind: kind,
    name: labels[kind] || "demo_clip.mp4",
    width,
    height,
    duration,
    frameCount: 36,
    nativeFps: 15,
    getFrameAt: drawFrame,
    dispose() {},
  };
}

/**
 * Draw a single source frame onto `targetCtx` with fit mode, pan/zoom, LED color grading,
 * optional whole-wall orientation bake, optional shape/.mll black mask bake, and optional corner markers.
 */
export function renderProcessedFrame(sourceDrawable, srcW, srcH, targetCtx, opts) {
  const {
    width,
    height,
    fit = "contain",
    zoom = 1,
    panX = 0,
    panY = 0,
    brightness = 1,
    contrast = 1,
    saturation = 1,
    gamma = 1,
    pixelated = false,
    cornerMarkers = false,
    bakeTransform = false,
    wallRotate = 0,
    wallMirror = "none",
    exportMask = null,
  } = opts;

  targetCtx.save();
  targetCtx.fillStyle = "#000000";
  targetCtx.fillRect(0, 0, width, height);
  targetCtx.imageSmoothingEnabled = !pixelated;
  targetCtx.imageSmoothingQuality = "high";

  const swapAxes = bakeTransform && (wallRotate === 90 || wallRotate === 270);
  const boxW = swapAxes ? height : width;
  const boxH = swapAxes ? width : height;

  if (bakeTransform && (wallRotate || (wallMirror && wallMirror !== "none"))) {
    targetCtx.translate(width / 2, height / 2);
    const sx = wallMirror === "X" || wallMirror === "XY" ? -1 : 1;
    const sy = wallMirror === "Y" || wallMirror === "XY" ? -1 : 1;
    targetCtx.scale(sx, sy);
    if (wallRotate) targetCtx.rotate((wallRotate * Math.PI) / 180);
    targetCtx.translate(-boxW / 2, -boxH / 2);
  }

  let drawW = boxW;
  let drawH = boxH;

  if (fit === "contain") {
    const scale = Math.min(boxW / srcW, boxH / srcH) * zoom;
    drawW = srcW * scale;
    drawH = srcH * scale;
  } else if (fit === "cover") {
    const scale = Math.max(boxW / srcW, boxH / srcH) * zoom;
    drawW = srcW * scale;
    drawH = srcH * scale;
  } else {
    drawW = boxW * zoom;
    drawH = boxH * zoom;
  }

  const dx = (boxW - drawW) / 2 + (panX * boxW) / 100;
  const dy = (boxH - drawH) / 2 + (panY * boxH) / 100;

  // Apply CSS canvas filters for brightness/contrast/saturation
  if (brightness !== 1 || contrast !== 1 || saturation !== 1) {
    targetCtx.filter = `brightness(${brightness}) contrast(${contrast}) saturate(${saturation})`;
  }
  targetCtx.drawImage(sourceDrawable, dx, dy, drawW, drawH);
  targetCtx.filter = "none";
  targetCtx.restore();

  // Apply LED gamma curve to image pixels before drawing corner markers
  const needGamma = Math.abs(gamma - 1) > 0.01;
  if (needGamma) {
    const img = targetCtx.getImageData(0, 0, width, height);
    const data = img.data;
    const lut = new Uint8Array(256);
    for (let i = 0; i < 256; i++) {
      lut[i] = Math.round(Math.pow(i / 255, gamma) * 255);
    }
    const pixels = width * height;
    for (let p = 0; p < pixels; p++) {
      const i = p * 4;
      data[i] = lut[data[i]];
      data[i + 1] = lut[data[i + 1]];
      data[i + 2] = lut[data[i + 2]];
    }
    targetCtx.putImageData(img, 0, 0);
  }

  // Optional 4-corner hardware wiring verification markers (R=TL, G=TR, B=BL, W=BR)
  if (cornerMarkers) {
    const m = Math.max(1, Math.min(4, Math.floor(Math.min(width, height) / 16)));
    targetCtx.fillStyle = "#ff0000";
    targetCtx.fillRect(0, 0, m, m);
    targetCtx.fillStyle = "#00ff00";
    targetCtx.fillRect(width - m, 0, m, m);
    targetCtx.fillStyle = "#0000ff";
    targetCtx.fillRect(0, height - m, m, m);
    targetCtx.fillStyle = "#ffffff";
    targetCtx.fillRect(width - m, height - m, m, m);
  }

  // Apply black shape/.mll mask LAST so masked corners always stay pure black
  if (exportMask && exportMask.length === width * height) {
    const img = targetCtx.getImageData(0, 0, width, height);
    const data = img.data;
    const pixels = width * height;
    for (let p = 0; p < pixels; p++) {
      if (!exportMask[p]) {
        const i = p * 4;
        data[i] = 0;
        data[i + 1] = 0;
        data[i + 2] = 0;
        data[i + 3] = 255;
      }
    }
    targetCtx.putImageData(img, 0, 0);
  }
}

export const MAX_JPEG_FRAME_BYTES = 128 * 1024; // MoonLight VideoDemux.cpp single-frame JPEG ceiling

async function canvasToJpegBytes(canvas, quality) {
  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Canvas JPEG encoding failed"))),
      "image/jpeg",
      Math.max(0.05, Math.min(0.98, quality)),
    );
  });
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Sample processed frames from `source` across [trimStart, trimEnd] at `fps`.
 */
export async function extractProcessedFrames(source, opts, onProgress) {
  const { width, height, fps, trimStart, trimEnd, maxFrames = 300 } = opts;
  const start = Math.max(0, Math.min(source.duration, trimStart || 0));
  const end = Math.max(start + 0.05, Math.min(source.duration, trimEnd || source.duration));
  const span = end - start;

  const isStatic = source.kind === "image";
  const safeFps = Math.max(1, Math.min(60, Math.round(fps || 15)));
  const count = isStatic ? 1 : Math.max(1, Math.min(maxFrames, Math.round(span * safeFps)));
  const delayMs = Math.max(16, Math.round(1000 / safeFps));

  const work = document.createElement("canvas");
  work.width = width;
  work.height = height;
  const ctx = work.getContext("2d", { willReadFrequently: true });

  const frames = [];
  for (let i = 0; i < count; i++) {
    const t = isStatic ? 0 : start + (i / safeFps);
    const drawable = source.kind === "video" ? await source.seekTo(t) : source.getFrameAt(t);
    renderProcessedFrame(drawable, source.width, source.height, ctx, opts);
    const imgData = ctx.getImageData(0, 0, width, height);
    frames.push({
      rgba: new Uint8ClampedArray(imgData.data),
      delayMs,
    });
    if (onProgress) onProgress({ stage: "extract", current: i + 1, total: count });
  }

  return { frames, fps: safeFps, width, height };
}

/**
 * Encode processed frames into the selected format, optionally auto-fitting under `budgetBytes`
 * and ensuring every JPEG frame stays under MoonLight's 128 KiB decoder ceiling.
 */
export async function encodeMedia(source, opts, onProgress) {
  const {
    format = "avi",
    storage = "flash",
    autoFit = true,
    budgetBytes = LITTLEFS_MAX_BYTES,
    jpegQuality = 0.72,
    gifColors = 128,
    dither = true,
  } = opts;

  const hasBudget = storage === "flash" && budgetBytes > 0;
  const safeBudget = hasBudget ? Math.max(8192, Math.floor(budgetBytes * 0.96)) : Infinity;

  const extracted = await extractProcessedFrames(source, opts, onProgress);
  const { frames, width, height, fps } = extracted;

  const work = document.createElement("canvas");
  work.width = width;
  work.height = height;
  const ctx = work.getContext("2d");

  const encodeJpegSequence = async (frameList, quality) => {
    const jpegs = [];
    for (let i = 0; i < frameList.length; i++) {
      ctx.putImageData(new ImageData(frameList[i].rgba, width, height), 0, 0);
      jpegs.push(await canvasToJpegBytes(work, quality));
      if (onProgress) onProgress({ stage: "encode", current: i + 1, total: frameList.length });
    }
    return jpegs;
  };

  const maxOf = (jpegs) => jpegs.reduce((m, j) => (j.length > m ? j.length : m), 0);

  const muxJpegs = (jpegs, outFps) => {
    if (format === "mp4") return encodeMjpegMp4(jpegs, { width, height, fps: outFps });
    if (format === "avi") return encodeMjpegAvi(jpegs, { width, height, fps: outFps });
    return encodeRawMjpeg(jpegs);
  };

  let bytes;
  let usedQuality = jpegQuality;
  let usedColors = gifColors;
  let usedFrames = frames.length;
  let usedFps = fps;
  let maxFrameBytes = 0;
  let autoAdjusted = false;
  let adjustmentNote = "";

  if (format === "ppm") {
    bytes = encodePpm(frames, { width, height });
    if (hasBudget && autoFit && bytes.length > safeBudget) {
      const bytesPerFrame = Math.max(1, Math.ceil(bytes.length / frames.length));
      const maxFitFrames = Math.max(1, Math.floor(safeBudget / bytesPerFrame));
      if (maxFitFrames < frames.length) {
        const stride = frames.length / maxFitFrames;
        const trimmed = [];
        for (let i = 0; i < maxFitFrames; i++) trimmed.push(frames[Math.floor(i * stride)]);
        bytes = encodePpm(trimmed, { width, height });
        usedFrames = trimmed.length;
        autoAdjusted = true;
        adjustmentNote = `Trimmed to ${usedFrames} frames to fit budget`;
      }
    }
  } else if (format === "gif") {
    bytes = encodeAnimatedGif(frames, { width, height, maxColors: usedColors, dither });
    if (hasBudget && autoFit && bytes.length > safeBudget) {
      const attempts = [
        { colors: Math.min(usedColors, 64), dither: false },
        { colors: Math.min(usedColors, 32), dither: false },
        { colors: Math.min(usedColors, 16), dither: false },
      ];
      for (const a of attempts) {
        if (bytes.length <= safeBudget) break;
        const candidate = encodeAnimatedGif(frames, { width, height, maxColors: a.colors, dither: a.dither });
        if (candidate.length < bytes.length) {
          bytes = candidate;
          usedColors = a.colors;
          autoAdjusted = true;
          adjustmentNote = `Auto-fit: ${usedColors}-color palette`;
        }
      }
      if (bytes.length > safeBudget && frames.length > 2) {
        let targetCount = Math.max(2, Math.floor(frames.length * (safeBudget / bytes.length) * 0.92));
        for (let pass = 0; pass < 3 && bytes.length > safeBudget && targetCount >= 2; pass++) {
          const sub = [];
          for (let i = 0; i < targetCount; i++) {
            const srcIdx = Math.min(frames.length - 1, Math.floor((i * frames.length) / targetCount));
            const f = frames[srcIdx];
            sub.push({ rgba: f.rgba, delayMs: Math.round(f.delayMs * (frames.length / targetCount)) });
          }
          bytes = encodeAnimatedGif(sub, { width, height, maxColors: usedColors, dither: false });
          usedFrames = sub.length;
          usedFps = Math.max(1, Math.round((fps * targetCount) / frames.length));
          autoAdjusted = true;
          adjustmentNote = `Auto-fit: ${usedColors} colors, ${usedFrames} frames (~${usedFps} fps)`;
          targetCount = Math.max(1, Math.floor(targetCount * 0.78));
        }
      }
    }
  } else {
    // MJPEG MP4 / AVI / raw MJPEG
    let jpegs = await encodeJpegSequence(frames, usedQuality);
    maxFrameBytes = maxOf(jpegs);

    // Enforce MoonLight's 128 KiB single-frame JPEG decoder ceiling (VideoDemux.cpp)
    if (maxFrameBytes > MAX_JPEG_FRAME_BYTES) {
      for (const q of [0.65, 0.5, 0.38, 0.25, 0.15]) {
        if (q >= usedQuality) continue;
        jpegs = await encodeJpegSequence(frames, q);
        usedQuality = q;
        maxFrameBytes = maxOf(jpegs);
        autoAdjusted = true;
        adjustmentNote = `Capped JPEG quality to ${Math.round(q * 100)}% (≤128 KB/frame decoder limit)`;
        if (maxFrameBytes <= MAX_JPEG_FRAME_BYTES) break;
      }
    }
    bytes = muxJpegs(jpegs, usedFps);

    if (hasBudget && autoFit && bytes.length > safeBudget) {
      let lo = 0.18;
      let hi = Math.max(lo, usedQuality);
      let bestBytes = null;
      let bestQ = lo;
      let bestMaxFrame = maxFrameBytes;

      for (let iter = 0; iter < 5; iter++) {
        const mid = (lo + hi) / 2;
        const candJpegs = await encodeJpegSequence(frames, mid);
        const candMax = maxOf(candJpegs);
        const candBytes = muxJpegs(candJpegs, usedFps);
        if (candBytes.length <= safeBudget && candMax <= MAX_JPEG_FRAME_BYTES) {
          bestBytes = candBytes;
          bestQ = mid;
          bestMaxFrame = candMax;
          lo = mid;
        } else {
          hi = mid;
        }
      }

      if (bestBytes) {
        bytes = bestBytes;
        usedQuality = Math.round(bestQ * 100) / 100;
        maxFrameBytes = bestMaxFrame;
        autoAdjusted = true;
        adjustmentNote = `Auto-fit: JPEG quality ${Math.round(usedQuality * 100)}%`;
      } else {
        const lowJpegs = await encodeJpegSequence(frames, Math.min(usedQuality, 0.28));
        const lowBytes = muxJpegs(lowJpegs, usedFps);
        let targetCount = Math.max(1, Math.floor(frames.length * (safeBudget / lowBytes.length) * 0.92));
        let subJpegs = lowJpegs;
        for (let pass = 0; pass < 3; pass++) {
          if (format === "mjpeg") {
            // Raw .mjpeg has no FPS header and plays at fixed 25 fps on ESP32; trim leading frames
            // instead of striding so playback does not fast-forward.
            subJpegs = lowJpegs.slice(0, targetCount);
          } else {
            subJpegs = [];
            for (let i = 0; i < targetCount; i++) {
              const srcIdx = Math.min(lowJpegs.length - 1, Math.floor((i * lowJpegs.length) / targetCount));
              subJpegs.push(lowJpegs[srcIdx]);
            }
          }
          const candFps = format === "mjpeg" ? 25 : Math.max(1, Math.round((fps * subJpegs.length) / frames.length));
          bytes = muxJpegs(subJpegs, candFps);
          if (bytes.length <= safeBudget || targetCount <= 1) break;
          targetCount = Math.max(1, Math.floor(targetCount * 0.8));
        }
        usedFrames = subJpegs.length;
        usedFps = format === "mjpeg" ? 25 : Math.max(1, Math.round((fps * usedFrames) / frames.length));
        usedQuality = Math.min(usedQuality, 0.28);
        maxFrameBytes = maxOf(subJpegs);
        autoAdjusted = true;
        adjustmentNote = format === "mjpeg"
          ? `Auto-fit: JPEG ${Math.round(usedQuality * 100)}%, trimmed to ${usedFrames} frames (raw .mjpeg plays at fixed 25 fps; prefer .avi)`
          : `Auto-fit: JPEG ${Math.round(usedQuality * 100)}%, ${usedFrames} frames (~${usedFps} fps)`;
      }
    }
  }

  const mimeMap = {
    mp4: "video/mp4",
    avi: "video/x-msvideo",
    mjpeg: "video/x-motion-jpeg",
    gif: "image/gif",
    ppm: "image/x-portable-pixmap",
  };

  return {
    bytes,
    mime: mimeMap[format] || "application/octet-stream",
    extension: format,
    width,
    height,
    fps: format === "mjpeg" ? 25 : usedFps,
    requestedFps: fps,
    mjpegSpeedMismatch: format === "mjpeg" && fps !== 25,
    frameCount: usedFrames,
    jpegQuality: usedQuality,
    gifColors: usedColors,
    maxFrameBytes,
    exceedsJpegFrameLimit: maxFrameBytes > MAX_JPEG_FRAME_BYTES,
    budgetBytes: hasBudget ? budgetBytes : 0,
    autoAdjusted,
    adjustmentNote,
    fitsFlash: !hasBudget || bytes.length <= budgetBytes,
  };
}
