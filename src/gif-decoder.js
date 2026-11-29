// Pure-JS GIF87a / GIF89a decoder for browser and Node.js.
// Handles Global/Local color tables, LZW decoding, interlacing, transparency,
// per-frame delays, and all 4 GIF disposal methods (0, 1, 2, 3).

function readSubBlocks(bytes, pos) {
  const chunks = [];
  let total = 0;
  while (pos < bytes.length) {
    const size = bytes[pos++];
    if (size === 0) break;
    const end = Math.min(pos + size, bytes.length);
    chunks.push(bytes.subarray(pos, end));
    total += end - pos;
    pos = end;
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return { data: out, nextPos: pos };
}

function lzwDecode(minCodeSize, data, pixelCount) {
  const clearCode = 1 << minCodeSize;
  const eoiCode = clearCode + 1;
  let codeSize = minCodeSize + 1;
  let codeMask = (1 << codeSize) - 1;

  const prefix = new Int32Array(4096);
  const suffix = new Uint8Array(4096);
  const stack = new Uint8Array(4096);

  for (let i = 0; i < clearCode; i++) {
    prefix[i] = -1;
    suffix[i] = i;
  }

  const out = new Uint8Array(pixelCount);
  let outPos = 0;
  let available = eoiCode + 1;
  let oldCode = -1;
  let firstChar = 0;

  let bitBuf = 0;
  let bitCount = 0;
  let bytePos = 0;

  while (outPos < pixelCount) {
    while (bitCount < codeSize) {
      if (bytePos >= data.length) return out;
      bitBuf |= data[bytePos++] << bitCount;
      bitCount += 8;
    }
    const code = bitBuf & codeMask;
    bitBuf >>>= codeSize;
    bitCount -= codeSize;

    if (code === clearCode) {
      codeSize = minCodeSize + 1;
      codeMask = (1 << codeSize) - 1;
      available = eoiCode + 1;
      oldCode = -1;
      continue;
    }
    if (code === eoiCode) break;

    let cur = code;
    let sp = 0;
    if (cur >= available) {
      if (oldCode === -1) break;
      stack[sp++] = firstChar;
      cur = oldCode;
    }
    while (cur >= clearCode && sp < 4096) {
      stack[sp++] = suffix[cur];
      cur = prefix[cur];
    }
    firstChar = suffix[cur] & 0xff;
    stack[sp++] = firstChar;

    if (oldCode !== -1 && available < 4096) {
      prefix[available] = oldCode;
      suffix[available] = firstChar;
      available++;
      if (available > codeMask && codeSize < 12) {
        codeSize++;
        codeMask = (1 << codeSize) - 1;
      }
    }
    oldCode = code;

    while (sp > 0 && outPos < pixelCount) {
      out[outPos++] = stack[--sp];
    }
  }

  return out;
}

function deinterlace(indices, w, h) {
  const out = new Uint8Array(w * h);
  const starts = [0, 4, 2, 1];
  const steps = [8, 8, 4, 2];
  let srcRow = 0;
  for (let pass = 0; pass < 4; pass++) {
    for (let y = starts[pass]; y < h; y += steps[pass]) {
      out.set(indices.subarray(srcRow * w, (srcRow + 1) * w), y * w);
      srcRow++;
    }
  }
  return out;
}

/**
 * Decode an animated or static GIF into composited RGBA frames.
 * @param {Uint8Array} bytes
 * @returns {{ width: number, height: number, frames: Array<{ rgba: Uint8ClampedArray, delayMs: number }> }}
 */
export function decodeGif(bytes) {
  if (bytes.length < 13) throw new Error("GIF file is too small");
  const sig = String.fromCharCode(...bytes.subarray(0, 6));
  if (sig !== "GIF87a" && sig !== "GIF89a") {
    throw new Error("Invalid GIF header");
  }

  const width = bytes[6] | (bytes[7] << 8);
  const height = bytes[8] | (bytes[9] << 8);
  const packed = bytes[10];
  const hasGct = (packed & 0x80) !== 0;
  const gctSize = hasGct ? 1 << ((packed & 0x07) + 1) : 0;

  let pos = 13;
  let gct = null;
  if (hasGct) {
    gct = bytes.subarray(pos, pos + gctSize * 3);
    pos += gctSize * 3;
  }

  const canvas = new Uint8ClampedArray(width * height * 4);
  const frames = [];

  let gce = { disposal: 0, delayMs: 80, hasTrans: false, transIndex: 0 };

  while (pos < bytes.length) {
    const intro = bytes[pos++];
    if (intro === 0x3b) break; // Trailer

    if (intro === 0x21) {
      const label = bytes[pos++];
      if (label === 0xf9) {
        const blockSize = bytes[pos++];
        if (blockSize >= 4) {
          const gPacked = bytes[pos];
          const delayCs = bytes[pos + 1] | (bytes[pos + 2] << 8);
          gce = {
            disposal: (gPacked >> 2) & 0x07,
            hasTrans: (gPacked & 0x01) !== 0,
            transIndex: bytes[pos + 3],
            delayMs: delayCs > 0 ? delayCs * 10 : 80,
          };
        }
        pos += blockSize;
        if (bytes[pos] === 0) pos++;
      } else {
        const skipped = readSubBlocks(bytes, pos);
        pos = skipped.nextPos;
      }
      continue;
    }

    if (intro === 0x2c) {
      const left = bytes[pos] | (bytes[pos + 1] << 8);
      const top = bytes[pos + 2] | (bytes[pos + 3] << 8);
      const fw = bytes[pos + 4] | (bytes[pos + 5] << 8);
      const fh = bytes[pos + 6] | (bytes[pos + 7] << 8);
      const fPacked = bytes[pos + 8];
      pos += 9;

      const hasLct = (fPacked & 0x80) !== 0;
      const interlaced = (fPacked & 0x40) !== 0;
      const lctSize = hasLct ? 1 << ((fPacked & 0x07) + 1) : 0;

      let palette = gct;
      if (hasLct) {
        palette = bytes.subarray(pos, pos + lctSize * 3);
        pos += lctSize * 3;
      }

      const minCodeSize = bytes[pos++];
      const sub = readSubBlocks(bytes, pos);
      pos = sub.nextPos;

      let indices = lzwDecode(minCodeSize, sub.data, fw * fh);
      if (interlaced) indices = deinterlace(indices, fw, fh);

      const savedBefore = gce.disposal === 3 ? new Uint8ClampedArray(canvas) : null;

      if (palette) {
        for (let y = 0; y < fh; y++) {
          const dy = top + y;
          if (dy < 0 || dy >= height) continue;
          for (let x = 0; x < fw; x++) {
            const dx = left + x;
            if (dx < 0 || dx >= width) continue;
            const ci = indices[y * fw + x];
            if (gce.hasTrans && ci === gce.transIndex) continue;
            const pOff = ci * 3;
            const dOff = (dy * width + dx) * 4;
            canvas[dOff] = palette[pOff] ?? 0;
            canvas[dOff + 1] = palette[pOff + 1] ?? 0;
            canvas[dOff + 2] = palette[pOff + 2] ?? 0;
            canvas[dOff + 3] = 255;
          }
        }
      }

      // Copy composited RGBA onto black background (LEDs are additive light)
      const frameRgba = new Uint8ClampedArray(width * height * 4);
      for (let i = 0; i < frameRgba.length; i += 4) {
        const a = canvas[i + 3];
        if (a === 255) {
          frameRgba[i] = canvas[i];
          frameRgba[i + 1] = canvas[i + 1];
          frameRgba[i + 2] = canvas[i + 2];
        } else {
          frameRgba[i] = 0;
          frameRgba[i + 1] = 0;
          frameRgba[i + 2] = 0;
        }
        frameRgba[i + 3] = 255;
      }
      frames.push({ rgba: frameRgba, delayMs: Math.max(20, gce.delayMs) });

      // Apply disposal for next frame
      if (gce.disposal === 2) {
        for (let y = 0; y < fh; y++) {
          const dy = top + y;
          if (dy < 0 || dy >= height) continue;
          for (let x = 0; x < fw; x++) {
            const dx = left + x;
            if (dx < 0 || dx >= width) continue;
            const dOff = (dy * width + dx) * 4;
            canvas[dOff] = 0;
            canvas[dOff + 1] = 0;
            canvas[dOff + 2] = 0;
            canvas[dOff + 3] = 0;
          }
        }
      } else if (gce.disposal === 3 && savedBefore) {
        canvas.set(savedBefore);
      }

      gce = { disposal: 0, delayMs: 80, hasTrans: false, transIndex: 0 };
      continue;
    }

    // Unknown byte — stop cleanly
    break;
  }

  if (frames.length === 0) throw new Error("GIF contained no image frames");
  return { width, height, frames };
}
