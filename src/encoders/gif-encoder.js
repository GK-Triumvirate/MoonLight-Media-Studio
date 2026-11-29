// Pure-JS animated GIF89a encoder with median-cut palette quantization,
// optional Floyd-Steinberg dithering, and streaming-safe LZW compression.
// Output decodes cleanly in MoonLight's 18 KB streaming GifDecoder.

function buildMedianCutPalette(rgba, maxColors) {
  const target = Math.max(2, Math.min(256, maxColors | 0));
  // 5-bit per channel histogram (32,768 buckets) for fast, high-quality quantization
  const counts = new Uint32Array(32768);
  const rSum = new Uint32Array(32768);
  const gSum = new Uint32Array(32768);
  const bSum = new Uint32Array(32768);

  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    counts[key]++;
    rSum[key] += r;
    gSum[key] += g;
    bSum[key] += b;
  }

  const entries = [];
  for (let k = 0; k < 32768; k++) {
    const c = counts[k];
    if (c > 0) {
      entries.push({
        r: Math.round(rSum[k] / c),
        g: Math.round(gSum[k] / c),
        b: Math.round(bSum[k] / c),
        count: c,
      });
    }
  }

  if (entries.length === 0) {
    return new Uint8Array([0, 0, 0, 255, 255, 255]);
  }

  function makeBox(items) {
    let rMin = 255, rMax = 0, gMin = 255, gMax = 0, bMin = 255, bMax = 0;
    let total = 0;
    for (const e of items) {
      if (e.r < rMin) rMin = e.r;
      if (e.r > rMax) rMax = e.r;
      if (e.g < gMin) gMin = e.g;
      if (e.g > gMax) gMax = e.g;
      if (e.b < bMin) bMin = e.b;
      if (e.b > bMax) bMax = e.b;
      total += e.count;
    }
    const rRange = rMax - rMin;
    const gRange = gMax - gMin;
    const bRange = bMax - bMin;
    const maxRange = Math.max(rRange, gRange, bRange);
    const channel = maxRange === rRange ? "r" : maxRange === gRange ? "g" : "b";
    return { items, total, maxRange, channel };
  }

  const boxes = [makeBox(entries)];
  while (boxes.length < target) {
    // Pick splittable box with largest perceptual priority (range * sqrt(count))
    let bestIdx = -1;
    let bestScore = 0;
    for (let i = 0; i < boxes.length; i++) {
      const bx = boxes[i];
      if (bx.items.length < 2 || bx.maxRange === 0) continue;
      const score = bx.maxRange * Math.sqrt(bx.total);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    if (bestIdx === -1) break;

    const bx = boxes.splice(bestIdx, 1)[0];
    const ch = bx.channel;
    bx.items.sort((a, b) => a[ch] - b[ch]);

    const half = bx.total / 2;
    let acc = 0;
    let split = 1;
    for (let i = 0; i < bx.items.length - 1; i++) {
      acc += bx.items[i].count;
      if (acc >= half) {
        split = Math.max(1, i + 1);
        break;
      }
    }
    boxes.push(makeBox(bx.items.slice(0, split)), makeBox(bx.items.slice(split)));
  }

  // Round palette size up to a power of 2 (minimum 2, max 256)
  let pow2 = 2;
  while (pow2 < boxes.length && pow2 < 256) pow2 <<= 1;
  const palette = new Uint8Array(pow2 * 3);

  for (let i = 0; i < boxes.length; i++) {
    let r = 0, g = 0, b = 0, total = 0;
    for (const e of boxes[i].items) {
      r += e.r * e.count;
      g += e.g * e.count;
      b += e.b * e.count;
      total += e.count;
    }
    palette[i * 3] = Math.round(r / total);
    palette[i * 3 + 1] = Math.round(g / total);
    palette[i * 3 + 2] = Math.round(b / total);
  }
  return palette;
}

function mapPixelsToPalette(rgba, width, height, palette, dither) {
  const numColors = palette.length / 3;
  const out = new Uint8Array(width * height);
  // 5-bit lookup cache for fast nearest-color matching
  const cache = new Int16Array(32768).fill(-1);

  function nearest(r, g, b) {
    const cr = r < 0 ? 0 : r > 255 ? 255 : r;
    const cg = g < 0 ? 0 : g > 255 ? 255 : g;
    const cb = b < 0 ? 0 : b > 255 ? 255 : b;
    const key = ((cr >> 3) << 10) | ((cg >> 3) << 5) | (cb >> 3);
    const hit = cache[key];
    if (hit !== -1) return hit;

    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < numColors; i++) {
      const dr = cr - palette[i * 3];
      const dg = cg - palette[i * 3 + 1];
      const db = cb - palette[i * 3 + 2];
      // Weighted Euclidean distance (rec.601 luma weights)
      const dist = dr * dr * 2 + dg * dg * 4 + db * db;
      if (dist < bestDist) {
        bestDist = dist;
        best = i;
        if (dist === 0) break;
      }
    }
    cache[key] = best;
    return best;
  }

  if (!dither) {
    for (let i = 0, p = 0; i < out.length; i++, p += 4) {
      out[i] = nearest(rgba[p], rgba[p + 1], rgba[p + 2]);
    }
    return out;
  }

  // Floyd-Steinberg error diffusion
  const buf = new Float32Array(width * height * 3);
  for (let i = 0, p = 0, q = 0; i < width * height; i++, p += 4, q += 3) {
    buf[q] = rgba[p];
    buf[q + 1] = rgba[p + 1];
    buf[q + 2] = rgba[p + 2];
  }

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const q = idx * 3;
      const oldR = buf[q];
      const oldG = buf[q + 1];
      const oldB = buf[q + 2];
      const ci = nearest(Math.round(oldR), Math.round(oldG), Math.round(oldB));
      out[idx] = ci;

      const er = oldR - palette[ci * 3];
      const eg = oldG - palette[ci * 3 + 1];
      const eb = oldB - palette[ci * 3 + 2];

      const spread = (nx, ny, w) => {
        if (nx < 0 || nx >= width || ny >= height) return;
        const nq = (ny * width + nx) * 3;
        buf[nq] += er * w;
        buf[nq + 1] += eg * w;
        buf[nq + 2] += eb * w;
      };
      spread(x + 1, y, 7 / 16);
      spread(x - 1, y + 1, 3 / 16);
      spread(x, y + 1, 5 / 16);
      spread(x + 1, y + 1, 1 / 16);
    }
  }
  return out;
}

function lzwEncode(indices, minCodeSize) {
  const clearCode = 1 << minCodeSize;
  const eoiCode = clearCode + 1;

  const bytes = [];
  let bitBuf = 0;
  let bitCount = 0;

  let codeSize = minCodeSize + 1;
  let nextCode = eoiCode + 1;
  let dict = new Map();

  const emitCode = (code) => {
    bitBuf |= code << bitCount;
    bitCount += codeSize;
    while (bitCount >= 8) {
      bytes.push(bitBuf & 0xff);
      bitBuf >>>= 8;
      bitCount -= 8;
    }
  };

  const reset = () => {
    dict = new Map();
    codeSize = minCodeSize + 1;
    nextCode = eoiCode + 1;
  };

  emitCode(clearCode);
  let prefix = indices[0];

  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const key = (prefix << 8) | k;
    const hit = dict.get(key);
    if (hit !== undefined) {
      prefix = hit;
    } else {
      emitCode(prefix);
      if (nextCode < 4096) {
        dict.set(key, nextCode++);
        if (nextCode > (1 << codeSize) && codeSize < 12) {
          codeSize++;
        }
      } else {
        emitCode(clearCode);
        reset();
      }
      prefix = k;
    }
  }

  emitCode(prefix);
  emitCode(eoiCode);
  if (bitCount > 0) bytes.push(bitBuf & 0xff);

  // Pack into GIF sub-blocks (max 255 bytes each) + terminator 0x00
  const out = [];
  for (let i = 0; i < bytes.length; i += 255) {
    const slice = bytes.slice(i, i + 255);
    out.push(slice.length, ...slice);
  }
  out.push(0);
  return new Uint8Array(out);
}

/**
 * Encode RGBA frames into an animated looping GIF89a.
 * @param {Array<{ rgba: Uint8ClampedArray, delayMs: number }>} frames
 * @param {{ width: number, height: number, maxColors?: number, dither?: boolean }} opts
 * @returns {Uint8Array}
 */
export function encodeAnimatedGif(frames, { width, height, maxColors = 128, dither = true }) {
  if (!frames.length) throw new Error("Cannot encode GIF with 0 frames");
  const chunks = [];

  // Header + Logical Screen Descriptor (no GCT; each frame uses its own optimal LCT)
  const header = new Uint8Array(13);
  header.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61], 0); // GIF89a
  header[6] = width & 0xff;
  header[7] = (width >> 8) & 0xff;
  header[8] = height & 0xff;
  header[9] = (height >> 8) & 0xff;
  header[10] = 0x70; // color resolution = 8-bit, no GCT
  header[11] = 0;
  header[12] = 0;
  chunks.push(header);

  // NETSCAPE2.0 infinite loop application extension
  if (frames.length > 1) {
    chunks.push(
      new Uint8Array([
        0x21, 0xff, 0x0b,
        0x4e, 0x45, 0x54, 0x53, 0x43, 0x41, 0x50, 0x45, 0x32, 0x2e, 0x30,
        0x03, 0x01, 0x00, 0x00, 0x00,
      ]),
    );
  }

  for (const frame of frames) {
    const palette = buildMedianCutPalette(frame.rgba, maxColors);
    const colorCount = palette.length / 3;
    const colorBits = Math.max(1, Math.round(Math.log2(colorCount)));
    const minCodeSize = Math.max(2, colorBits);
    const indices = mapPixelsToPalette(frame.rgba, width, height, palette, dither);
    const lzw = lzwEncode(indices, minCodeSize);

    // Graphic Control Extension
    const delayCs = Math.max(2, Math.round((frame.delayMs || 66) / 10));
    chunks.push(
      new Uint8Array([
        0x21, 0xf9, 0x04,
        0x04, // disposal = 1 (keep), no transparency
        delayCs & 0xff, (delayCs >> 8) & 0xff,
        0x00, 0x00,
      ]),
    );

    // Image Descriptor with Local Color Table
    const desc = new Uint8Array(10);
    desc[0] = 0x2c;
    desc[5] = width & 0xff;
    desc[6] = (width >> 8) & 0xff;
    desc[7] = height & 0xff;
    desc[8] = (height >> 8) & 0xff;
    desc[9] = 0x80 | ((colorBits - 1) & 0x07); // LCT flag + LCT size
    chunks.push(desc, palette, new Uint8Array([minCodeSize]), lzw);
  }

  // GIF Trailer
  chunks.push(new Uint8Array([0x3b]));

  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}
