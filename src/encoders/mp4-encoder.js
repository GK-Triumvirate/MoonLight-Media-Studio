// Pure-JS faststart ISO-BMFF MJPEG MP4 encoder.
// Produces `ftyp` + `moov` BEFORE `mdat` with VisualSampleEntry `jpeg`,
// matching MoonLight's streaming VideoDemux and ESP32 ROM TJpgDec requirements.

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

function box(type, ...payloads) {
  const body = concatBytes(payloads);
  const out = new Uint8Array(8 + body.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, out.length, false);
  out.set(asciiBytes(type), 4);
  out.set(body, 8);
  return out;
}

function fullBox(type, version, flags, ...payloads) {
  const head = new Uint8Array(4);
  head[0] = version & 0xff;
  head[1] = (flags >>> 16) & 0xff;
  head[2] = (flags >>> 8) & 0xff;
  head[3] = flags & 0xff;
  return box(type, head, ...payloads);
}

function u32be(n) {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n >>> 0, false);
  return b;
}

function makeIdentityMatrix() {
  const m = new Uint8Array(36);
  const v = new DataView(m.buffer);
  v.setUint32(0, 0x00010000, false);
  v.setUint32(16, 0x00010000, false);
  v.setUint32(32, 0x40000000, false);
  return m;
}

function buildFtyp() {
  return box("ftyp", asciiBytes("isom"), u32be(0x00000200), asciiBytes("isom"), asciiBytes("mp41"), asciiBytes("MJPG"));
}

function buildMvhd(timescale, duration) {
  const data = new Uint8Array(96);
  const v = new DataView(data.buffer);
  v.setUint32(8, timescale, false);
  v.setUint32(12, duration, false);
  v.setUint32(16, 0x00010000, false); // rate = 1.0
  v.setUint16(20, 0x0100, false);     // volume = 1.0
  data.set(makeIdentityMatrix(), 32);
  v.setUint32(92, 2, false);          // next_track_ID = 2
  return fullBox("mvhd", 0, 0, data);
}

function buildTkhd(width, height, duration) {
  const data = new Uint8Array(80);
  const v = new DataView(data.buffer);
  v.setUint32(8, 1, false);              // track_ID = 1
  v.setUint32(16, duration, false);
  data.set(makeIdentityMatrix(), 36);
  v.setUint32(72, (width & 0xffff) << 16, false);
  v.setUint32(76, (height & 0xffff) << 16, false);
  return fullBox("tkhd", 0, 0x000003, data);
}

function buildMdhd(timescale, duration) {
  const data = new Uint8Array(20);
  const v = new DataView(data.buffer);
  v.setUint32(8, timescale, false);
  v.setUint32(12, duration, false);
  v.setUint16(16, 0x55c4, false); // language = und
  return fullBox("mdhd", 0, 0, data);
}

function buildHdlr() {
  const name = asciiBytes("VideoHandler\0");
  const head = new Uint8Array(20);
  head.set(asciiBytes("vide"), 4);
  return fullBox("hdlr", 0, 0, head, name);
}

function buildVmhd() {
  return fullBox("vmhd", 0, 1, new Uint8Array(8));
}

function buildDinf() {
  const url = fullBox("url ", 0, 1);
  const dref = fullBox("dref", 0, 0, u32be(1), url);
  return box("dinf", dref);
}

function buildStsd(width, height) {
  // ISO 14496-12 VisualSampleEntry (86 bytes) with codec fourcc `jpeg`
  const entry = new Uint8Array(86);
  const v = new DataView(entry.buffer);
  v.setUint32(0, 86, false);
  entry.set(asciiBytes("jpeg"), 4);
  v.setUint16(14, 1, false);                 // data_reference_index = 1
  v.setUint16(32, width & 0xffff, false);    // width
  v.setUint16(34, height & 0xffff, false);   // height
  v.setUint32(36, 0x00480000, false);        // horizresolution = 72 dpi
  v.setUint32(40, 0x00480000, false);        // vertresolution = 72 dpi
  v.setUint16(48, 1, false);                 // frame_count = 1
  const label = "Motion JPEG";
  entry[50] = label.length;
  entry.set(asciiBytes(label), 51);
  v.setUint16(82, 0x0018, false);            // depth = 24
  v.setInt16(84, -1, false);                 // pre_defined = -1
  return fullBox("stsd", 0, 0, u32be(1), entry);
}

function buildStts(frameCount, sampleDelta) {
  return fullBox("stts", 0, 0, u32be(1), u32be(frameCount), u32be(sampleDelta));
}

function buildStsc(frameCount) {
  // Single chunk containing all samples sequentially in mdat
  return fullBox("stsc", 0, 0, u32be(1), u32be(1), u32be(frameCount), u32be(1));
}

function buildStsz(jpegFrames) {
  const body = new Uint8Array(8 + jpegFrames.length * 4);
  const v = new DataView(body.buffer);
  v.setUint32(0, 0, false);
  v.setUint32(4, jpegFrames.length, false);
  for (let i = 0; i < jpegFrames.length; i++) {
    v.setUint32(8 + i * 4, jpegFrames[i].length, false);
  }
  return fullBox("stsz", 0, 0, body);
}

function buildStco(chunkOffset) {
  return fullBox("stco", 0, 0, u32be(1), u32be(chunkOffset));
}

/**
 * Mux baseline JPEG frames into a faststart MJPEG MP4 (`moov` before `mdat`).
 * @param {Uint8Array[]} jpegFrames
 * @param {{ width: number, height: number, fps: number }} opts
 * @returns {Uint8Array}
 */
export function encodeMjpegMp4(jpegFrames, { width, height, fps }) {
  if (!jpegFrames.length) throw new Error("Cannot encode MP4 with 0 frames");
  const safeFps = Math.max(1, Math.min(60, Math.round(fps || 15)));
  const sampleDelta = 100;
  const timescale = safeFps * sampleDelta;
  const duration = jpegFrames.length * sampleDelta;

  const ftyp = buildFtyp();
  const buildMoovWithOffset = (mdatDataOffset) => {
    const stbl = box(
      "stbl",
      buildStsd(width, height),
      buildStts(jpegFrames.length, sampleDelta),
      buildStsc(jpegFrames.length),
      buildStsz(jpegFrames),
      buildStco(mdatDataOffset),
    );
    const minf = box("minf", buildVmhd(), buildDinf(), stbl);
    const mdia = box("mdia", buildMdhd(timescale, duration), buildHdlr(), minf);
    const trak = box("trak", buildTkhd(width, height, duration), mdia);
    return box("moov", buildMvhd(timescale, duration), trak);
  };

  // Measure moov size with dummy offset, then finalize with exact mdat payload offset
  const probeMoov = buildMoovWithOffset(0);
  const mdatPayloadOffset = ftyp.length + probeMoov.length + 8;
  const moov = buildMoovWithOffset(mdatPayloadOffset);
  const mdat = box("mdat", ...jpegFrames);

  return concatBytes([ftyp, moov, mdat]);
}
