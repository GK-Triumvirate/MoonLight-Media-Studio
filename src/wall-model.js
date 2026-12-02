// Single source of truth for MoonLight v7.1 wall geometry, transforms, and shape masks.
// Mirrors MoonLight's `LayoutTransform.h` and `LayoutPanels.h` rules bit-for-bit so preview,
// optional mask baking, and board sync never disagree.

export const WALL_ROTATES = [0, 90, 180, 270];
export const WALL_MIRRORS = ["none", "X", "Y", "XY"];
export const WALL_SHAPES = ["rectangle", "circle", "ellipse"];

export function normalizeRotate(rot) {
  if (typeof rot === "string") {
    const cleaned = rot.replace(/°/g, "").trim();
    const n = Number(cleaned);
    if (WALL_ROTATES.includes(n)) return n;
  }
  const idx = Number(rot);
  if (idx >= 0 && idx < 4 && !WALL_ROTATES.includes(idx)) return WALL_ROTATES[idx];
  return WALL_ROTATES.includes(idx) ? idx : 0;
}

export function normalizeMirror(mirror) {
  if (typeof mirror === "number" && mirror >= 0 && mirror < WALL_MIRRORS.length) {
    return WALL_MIRRORS[mirror];
  }
  const s = String(mirror || "none").trim().toUpperCase();
  if (s === "X" || s === "Y" || s === "XY") return s;
  return "none";
}

export function normalizeShape(shape) {
  if (typeof shape === "number" && shape >= 0 && shape < WALL_SHAPES.length) {
    return WALL_SHAPES[shape];
  }
  const s = String(shape || "rectangle").trim().toLowerCase();
  return WALL_SHAPES.includes(s) ? s : "rectangle";
}

function mirrorMask(mirror) {
  const m = normalizeMirror(mirror);
  return (m.includes("X") ? 1 : 0) | (m.includes("Y") ? 2 : 0);
}

/**
 * Exact pixel-center containment for MoonLight's whole-wall shapes (`LayoutTransform.h`).
 * Uses BigInt for unequal ellipse axes so arbitrarily large walls never overflow.
 */
export function wallShapeContains(shape, width, height, x, y) {
  const norm = normalizeShape(shape);
  if (norm !== "circle" && norm !== "ellipse") return true;
  if (x < 0 || x >= width || y < 0 || y >= height) return false;
  const dx = 2 * x + 1 - width;
  const dy = 2 * y + 1 - height;
  if (norm === "circle" || width === height) {
    const d = Math.min(width, height);
    return dx * dx + dy * dy <= d * d;
  }
  const w = BigInt(width);
  const h = BigInt(height);
  const bx = BigInt(dx);
  const by = BigInt(dy);
  const w2 = w * w;
  const h2 = h * h;
  return bx * bx * h2 + by * by * w2 <= w2 * h2;
}

/**
 * Rotate clockwise by `rotate` degrees inside `width x height`, then apply `mirror` (matching `applyBoxTransform`).
 */
export function transformCoord(x, y, width, height, rotate = 0, mirror = "none") {
  const rot = normalizeRotate(rotate);
  let rx = x;
  let ry = y;
  let rw = width;
  let rh = height;
  if (rot === 90) {
    rx = height - 1 - y;
    ry = x;
    rw = height;
    rh = width;
  } else if (rot === 180) {
    rx = width - 1 - x;
    ry = height - 1 - y;
  } else if (rot === 270) {
    rx = y;
    ry = width - 1 - x;
    rw = height;
    rh = width;
  }
  const mask = mirrorMask(mirror);
  if (mask & 1) rx = rw - 1 - rx;
  if (mask & 2) ry = rh - 1 - ry;
  return { x: rx, y: ry, width: rw, height: rh };
}

export function transformedDimensions(width, height, rotate = 0) {
  const rot = normalizeRotate(rotate);
  return rot === 90 || rot === 270 ? { width: height, height: width } : { width, height };
}

/**
 * Apply MoonLight's whole-wall `rotate`, `mirror`, and `shape` transform to an `.mll` evaluation result.
 * Anchors rotation, mirroring, and shape masking to the occupied bounding box `[minX..maxX, minY..maxY]`
 * and computes origin-based wall extent, matching `LayoutTransform.h` and `Layouts.h` bit-for-bit.
 * Lights outside `shape` become gaps at their real transformed coordinates.
 */
export function applyWallTransformToMll(mllResult, { rotate = 0, mirror = "none", shape = "rectangle" } = {}) {
  const rot = normalizeRotate(rotate);
  const mir = normalizeMirror(mirror);
  const shp = normalizeShape(shape);
  const identity = rot === 0 && mir === "none" && shp === "rectangle";
  if (identity) return mllResult;

  // Measure occupied 2D bounding box across both lights and gaps (matching LayoutTransform.h LayoutBox)
  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  for (const list of [mllResult.lights, mllResult.gaps || []]) {
    for (const p of list) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
  }
  if (!Number.isFinite(minX)) return mllResult;

  const boxW = maxX - minX + 1;
  const boxH = maxY - minY + 1;
  const { width: rotW, height: rotH } = transformedDimensions(boxW, boxH, rot);
  const outW = Math.max(1, minX + rotW);
  const outH = Math.max(1, minY + rotH);

  const transformInBox = (x, y) => {
    const t = transformCoord(x - minX, y - minY, boxW, boxH, rot, mir);
    return { lx: t.x, ly: t.y, x: minX + t.x, y: minY + t.y };
  };

  const lights = [];
  const gaps = [];
  for (const p of mllResult.lights) {
    const t = transformInBox(p.x, p.y);
    const entry = { ...p, x: t.x, y: t.y };
    if (wallShapeContains(shp, rotW, rotH, t.lx, t.ly)) lights.push(entry);
    else gaps.push(entry);
  }
  for (const g of mllResult.gaps || []) {
    const t = transformInBox(g.x, g.y);
    gaps.push({ ...g, x: t.x, y: t.y });
  }

  const panels = (mllResult.panels || []).map((panel) => {
    const c1 = transformInBox(panel.minX, panel.minY);
    const c2 = transformInBox(panel.maxX, panel.maxY);
    return {
      ...panel,
      minX: Math.min(c1.x, c2.x),
      maxX: Math.max(c1.x, c2.x),
      minY: Math.min(c1.y, c2.y),
      maxY: Math.max(c1.y, c2.y),
    };
  });

  return {
    ...mllResult,
    width: outW,
    height: outH,
    lightCount: lights.length,
    gapCount: gaps.length,
    totalSlots: lights.length + gaps.length,
    lights,
    gaps,
    panels,
  };
}

/**
 * Build a 1-byte-per-pixel mask (`1` = lit LED, `0` = masked dark) for baking into exported media.
 * Returns null when no masking is needed (full rectangle with no gaps).
 */
export function buildExportMask({ width, height, shape = "rectangle", mllResult = null }) {
  const shp = normalizeShape(shape);
  if (mllResult) {
    const mask = new Uint8Array(width * height);
    const exactX = mllResult.width === width;
    const exactY = mllResult.height === height;
    const denomX = Math.max(1, mllResult.width - 1);
    const denomY = Math.max(1, mllResult.height - 1);
    for (const p of mllResult.lights) {
      const mx = exactX ? p.x : Math.min(width - 1, Math.round((p.x / denomX) * (width - 1)));
      const my = exactY ? p.y : Math.min(height - 1, Math.round((p.y / denomY) * (height - 1)));
      if (mx >= 0 && mx < width && my >= 0 && my < height) mask[my * width + mx] = 1;
    }
    return mask;
  }
  if (shp === "rectangle") return null;
  const mask = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (wallShapeContains(shp, width, height, x, y)) mask[y * width + x] = 1;
    }
  }
  return mask;
}
