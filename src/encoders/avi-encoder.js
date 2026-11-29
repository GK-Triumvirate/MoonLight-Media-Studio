// Pure-JS RIFF AVI MJPEG muxer.
// Produces standard `RIFF AVI ` with `hdrl` (`avih` + `strh(vids/MJPG)` + `strf(MJPG)`),
// `movi` (`00dc` JPEG frames), and `idx1` index, compatible with MoonLight's VideoDemux.

function asciiBytes(str) {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) out[i] = str.charCodeAt(i);
  return out;
}

function concatBytes(parts) {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

function chunk(fourcc, ...payloads) {
  const body = concatBytes(payloads);
  const pad = body.length & 1;
  const out = new Uint8Array(8 + body.length + pad);
  const v = new DataView(out.buffer);
  out.set(asciiBytes(fourcc), 0);
  v.setUint32(4, body.length, true);
  out.set(body, 8);
  return out;
}

function list(listType, ...children) {
  return chunk("LIST", asciiBytes(listType), ...children);
}

/**
 * Mux baseline JPEG frames into a RIFF MJPEG AVI container.
 * @param {Uint8Array[]} jpegFrames
 * @param {{ width: number, height: number, fps: number }} opts
 * @returns {Uint8Array}
 */
export function encodeMjpegAvi(jpegFrames, { width, height, fps }) {
  if (!jpegFrames.length) throw new Error("Cannot encode AVI with 0 frames");
  const safeFps = Math.max(1, Math.min(60, Math.round(fps || 15)));
  const usPerFrame = Math.round(1_000_000 / safeFps);
  const maxFrameSize = jpegFrames.reduce((m, f) => Math.max(m, f.length), 0);
  const maxBytesPerSec = maxFrameSize * safeFps;

  // avih (56 bytes)
  const avihData = new Uint8Array(56);
  const av = new DataView(avihData.buffer);
  av.setUint32(0, usPerFrame, true);         // dwMicroSecPerFrame
  av.setUint32(4, maxBytesPerSec, true);     // dwMaxBytesPerSec
  av.setUint32(8, 0, true);                  // dwPaddingGranularity
  av.setUint32(12, 0x10, true);              // dwFlags (AVIF_HASINDEX)
  av.setUint32(16, jpegFrames.length, true); // dwTotalFrames
  av.setUint32(20, 0, true);                 // dwInitialFrames
  av.setUint32(24, 1, true);                 // dwStreams
  av.setUint32(28, maxFrameSize, true);      // dwSuggestedBufferSize
  av.setUint32(32, width, true);             // dwWidth
  av.setUint32(36, height, true);            // dwHeight
  const avih = chunk("avih", avihData);

  // strh (56 bytes)
  const strhData = new Uint8Array(56);
  const sh = new DataView(strhData.buffer);
  strhData.set(asciiBytes("vids"), 0);       // fccType
  strhData.set(asciiBytes("MJPG"), 4);       // fccHandler
  sh.setUint32(20, 1, true);                 // dwScale
  sh.setUint32(24, safeFps, true);           // dwRate
  sh.setUint32(32, jpegFrames.length, true); // dwLength
  sh.setUint32(36, maxFrameSize, true);      // dwSuggestedBufferSize
  sh.setInt16(48, 0, true);                  // rcFrame.left
  sh.setInt16(50, 0, true);                  // rcFrame.top
  sh.setInt16(52, width, true);              // rcFrame.right
  sh.setInt16(54, height, true);             // rcFrame.bottom
  const strh = chunk("strh", strhData);

  // strf BITMAPINFOHEADER (40 bytes)
  const strfData = new Uint8Array(40);
  const sf = new DataView(strfData.buffer);
  sf.setUint32(0, 40, true);                 // biSize
  sf.setInt32(4, width, true);               // biWidth
  sf.setInt32(8, height, true);              // biHeight
  sf.setUint16(12, 1, true);                 // biPlanes
  sf.setUint16(14, 24, true);                // biBitCount
  strfData.set(asciiBytes("MJPG"), 16);      // biCompression
  sf.setUint32(20, width * height * 3, true);// biSizeImage
  const strf = chunk("strf", strfData);

  const strl = list("strl", strh, strf);
  const hdrl = list("hdrl", avih, strl);

  // movi frames + idx1 table
  const moviChunks = [];
  const idxData = new Uint8Array(jpegFrames.length * 16);
  const iv = new DataView(idxData.buffer);
  let relOffset = 4; // offset relative to "movi" list type

  for (let i = 0; i < jpegFrames.length; i++) {
    const frame = jpegFrames[i];
    const c = chunk("00dc", frame);
    moviChunks.push(c);

    const off = i * 16;
    idxData.set(asciiBytes("00dc"), off);
    iv.setUint32(off + 4, 0x10, true); // AVIIF_KEYFRAME
    iv.setUint32(off + 8, relOffset, true);
    iv.setUint32(off + 12, frame.length, true);
    relOffset += c.length;
  }

  const movi = list("movi", ...moviChunks);
  const idx1 = chunk("idx1", idxData);

  const riffBody = concatBytes([asciiBytes("AVI "), hdrl, movi, idx1]);
  const out = new Uint8Array(8 + riffBody.length);
  out.set(asciiBytes("RIFF"), 0);
  new DataView(out.buffer).setUint32(4, riffBody.length, true);
  out.set(riffBody, 8);
  return out;
}
