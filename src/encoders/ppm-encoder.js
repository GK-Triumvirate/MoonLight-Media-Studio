// Pure-JS binary P6 Netpbm (.ppm) multi-frame encoder and raw .mjpeg stream builder.
// Both formats are natively supported by MoonLight's pure-core VideoDemux on ESP32 and Host.

/**
 * Encode RGBA frames into concatenated binary P6 Netpbm (.ppm).
 * @param {Array<{ rgba: Uint8ClampedArray }>} frames
 * @param {{ width: number, height: number }} opts
 * @returns {Uint8Array}
 */
export function encodePpm(frames, { width, height }) {
  if (!frames.length) throw new Error("Cannot encode PPM with 0 frames");
  const headerStr = `P6\n${width} ${height}\n255\n`;
  const headerBytes = new Uint8Array(headerStr.length);
  for (let i = 0; i < headerStr.length; i++) headerBytes[i] = headerStr.charCodeAt(i);

  const rgbSize = width * height * 3;
  const frameSize = headerBytes.length + rgbSize;
  const out = new Uint8Array(frameSize * frames.length);

  for (let f = 0; f < frames.length; f++) {
    const base = f * frameSize;
    out.set(headerBytes, base);
    const rgba = frames[f].rgba;
    let dst = base + headerBytes.length;
    for (let i = 0; i < rgba.length; i += 4) {
      out[dst++] = rgba[i];
      out[dst++] = rgba[i + 1];
      out[dst++] = rgba[i + 2];
    }
  }
  return out;
}

/**
 * Concatenate JPEG frames into a raw Motion-JPEG (.mjpeg) stream.
 * @param {Uint8Array[]} jpegFrames
 * @returns {Uint8Array}
 */
export function encodeRawMjpeg(jpegFrames) {
  let total = 0;
  for (const f of jpegFrames) total += f.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const f of jpegFrames) {
    out.set(f, off);
    off += f.length;
  }
  return out;
}
