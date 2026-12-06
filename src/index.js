"use strict";
const fs = require("node:fs");
const path = require("node:path");

const EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp"]);

const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };

// Minimal TIFF/EXIF reader. It understands the handful of tags listed in TAGS and
// ignores everything else, including maker notes.
function readTiff(buf, start) {
  if (buf.length < start + 8) return null;
  const order = buf.toString("latin1", start, start + 2);
  const le = order === "II";
  if (!le && order !== "MM") return null;
  const u16 = (o) => (le ? buf.readUInt16LE(o) : buf.readUInt16BE(o));
  const u32 = (o) => (le ? buf.readUInt32LE(o) : buf.readUInt32BE(o));
  const s32 = (o) => (le ? buf.readInt32LE(o) : buf.readInt32BE(o));
  if (u16(start + 2) !== 42) return null;

  function readIfd(offset) {
    const out = new Map();
    let p = start + offset;
    if (p < start || p + 2 > buf.length) return out;
    const n = u16(p);
    p += 2;
    for (let i = 0; i < n; i++, p += 12) {
      if (p + 12 > buf.length) break;
      const tag = u16(p);
      const type = u16(p + 2);
      const count = u32(p + 4);
      const size = (TYPE_SIZE[type] || 0) * count;
      if (!size) continue;
      const at = size <= 4 ? p + 8 : start + u32(p + 8);
      if (at < 0 || at + size > buf.length) continue;
      let value;
      if (type === 2) {
        value = buf.toString("latin1", at, at + size).replace(/\0.*$/s, "").trim();
      } else if (type === 3) {
        value = Array.from({ length: count }, (_, k) => u16(at + 2 * k));
      } else if (type === 4) {
        value = Array.from({ length: count }, (_, k) => u32(at + 4 * k));
      } else if (type === 5) {
        value = Array.from({ length: count }, (_, k) => {
          const d = u32(at + 8 * k + 4);
          return d === 0 ? NaN : u32(at + 8 * k) / d;
        });
      } else if (type === 10) {
        value = Array.from({ length: count }, (_, k) => {
          const d = s32(at + 8 * k + 4);
          return d === 0 ? NaN : s32(at + 8 * k) / d;
        });
      } else if (type === 1 || type === 7) {
        value = Array.from(buf.subarray(at, at + count));
      } else {
        continue;
      }
      out.set(tag, value);
    }
    return out;
  }

  const ifd0 = readIfd(u32(start + 4));
  const exifPtr = ifd0.get(0x8769);
  const gpsPtr = ifd0.get(0x8825);
  const exif = exifPtr ? readIfd(exifPtr[0]) : new Map();
  const gps = gpsPtr ? readIfd(gpsPtr[0]) : new Map();
  return { ifd0, exif, gps };
}

function dms(parts, ref) {
  if (!parts || parts.length < 3 || parts.some((x) => Number.isNaN(x))) return null;
  let v = parts[0] + parts[1] / 60 + parts[2] / 3600;
  if (ref === "S" || ref === "W") v = -v;
  return Math.round(v * 1e6) / 1e6;
}

function summarize(tiff) {
  const { ifd0, exif, gps } = tiff;
  const str = (m, t) => (typeof m.get(t) === "string" && m.get(t) !== "" ? m.get(t) : undefined);
  const lat = dms(gps.get(2), str(gps, 1));
  const lon = dms(gps.get(4), str(gps, 3));
  const alt = gps.get(6) && !Number.isNaN(gps.get(6)[0]) ? gps.get(6)[0] * (gps.get(5) && gps.get(5)[0] === 1 ? -1 : 1) : undefined;
  return {
    make: str(ifd0, 0x010f),
    model: str(ifd0, 0x0110),
    software: str(ifd0, 0x0131),
    orientation: ifd0.get(0x0112) ? ifd0.get(0x0112)[0] : undefined,
    dateTaken: str(exif, 0x9003) || str(ifd0, 0x0132),
    lens: str(exif, 0xa434),
    gps: lat !== null && lon !== null ? { latitude: lat, longitude: lon, altitude: alt } : null,
    hasGpsBlock: gps.size > 0,
  };
}

function fromJpeg(buf) {
  let p = 2;
  let tiff = null;
  let xmp = false;
  while (p + 4 <= buf.length) {
    if (buf[p] !== 0xff) break;
    const marker = buf[p + 1];
    if (marker === 0xff) {
      p += 1;
      continue;
    }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      p += 2;
      continue;
    }
    if (marker === 0xda || marker === 0xd9) break; // start of scan or end of image
    const len = buf.readUInt16BE(p + 2);
    const body = p + 4;
    const end = p + 2 + len;
    if (marker === 0xe1) {
      if (buf.toString("latin1", body, body + 6) === "Exif\0\0" && !tiff) tiff = readTiff(buf.subarray(0, end), body + 6);
      else if (buf.toString("latin1", body, body + 29) === "http://ns.adobe.com/xap/1.0/\0") xmp = true;
    }
    p = end;
  }
  return { tiff, xmp };
}

function fromPng(buf) {
  let p = 8;
  let tiff = null;
  let xmp = false;
  let text = false;
  while (p + 12 <= buf.length) {
    const len = buf.readUInt32BE(p);
    const type = buf.toString("latin1", p + 4, p + 8);
    const body = p + 8;
    if (type === "eXIf") tiff = readTiff(buf.subarray(0, body + len), body);
    else if (type === "iTXt" && buf.toString("latin1", body, body + 22).startsWith("XML:com.adobe.xmp")) xmp = true;
    else if (type === "tEXt" || type === "zTXt" || type === "iTXt") text = true;
    if (type === "IEND") break;
    p = body + len + 4;
  }
  return { tiff, xmp, text };
}

function fromWebp(buf) {
  let p = 12;
  let tiff = null;
  let xmp = false;
  while (p + 8 <= buf.length) {
    const type = buf.toString("latin1", p, p + 4);
    const len = buf.readUInt32LE(p + 4);
    const body = p + 8;
    if (type === "EXIF") {
      const off = buf.toString("latin1", body, body + 6) === "Exif\0\0" ? body + 6 : body;
      tiff = readTiff(buf.subarray(0, body + len), off);
    } else if (type === "XMP ") xmp = true;
    p = body + len + (len % 2);
  }
  return { tiff, xmp };
}

/**
 * Audit one image buffer.
 * @param {Buffer} buf
 * @returns {{format: string|null, hasExif: boolean, xmpPresent: boolean, fields: object|null}}
 */
function auditBuffer(buf) {
  try {
    return auditUnsafe(buf);
  } catch (err) {
    return { format: sniff(buf), hasExif: false, xmpPresent: false, fields: null, error: err.message };
  }
}

function sniff(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8) return "jpeg";
  if (buf.length > 8 && buf.toString("latin1", 1, 4) === "PNG") return "png";
  if (buf.length > 12 && buf.toString("latin1", 0, 4) === "RIFF" && buf.toString("latin1", 8, 12) === "WEBP") return "webp";
  return null;
}

function auditUnsafe(buf) {
  let format = null;
  let r = { tiff: null, xmp: false };
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8) {
    format = "jpeg";
    r = fromJpeg(buf);
  } else if (buf.length > 8 && buf.toString("latin1", 1, 4) === "PNG") {
    format = "png";
    r = fromPng(buf);
  } else if (buf.length > 12 && buf.toString("latin1", 0, 4) === "RIFF" && buf.toString("latin1", 8, 12) === "WEBP") {
    format = "webp";
    r = fromWebp(buf);
  }
  return { format, hasExif: !!r.tiff, xmpPresent: !!r.xmp, fields: r.tiff ? summarize(r.tiff) : null };
}

function auditFile(file) {
  return { file, ...auditBuffer(fs.readFileSync(file)) };
}

function listImages(target, recursive = true) {
  const st = fs.statSync(target);
  if (st.isFile()) return [target];
  const out = [];
  for (const name of fs.readdirSync(target).sort()) {
    const full = path.join(target, name);
    const s = fs.statSync(full);
    if (s.isDirectory()) {
      if (recursive) out.push(...listImages(full, true));
    } else if (EXTENSIONS.has(path.extname(name).toLowerCase())) {
      out.push(full);
    }
  }
  return out;
}

module.exports = { auditBuffer, auditFile, listImages, EXTENSIONS };
