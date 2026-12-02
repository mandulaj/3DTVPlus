// Pure zero-dependency binary parsers for KMZ (ZIP + KML/GroundOverlay) and GeoTIFF (.tif/.tiff/.geotiff).
import type { BBox, ParsedCustomLayer } from './customLayerFiles';

const MAX_DECOMPRESSED_BYTES = 32 * 1024 * 1024; // 32 MB safety cap against zip/deflate bombs
const MAX_RASTER_DIM = 2048;

// ───────────── Compression helpers ─────────────

async function inflateStream(data: Uint8Array, format: 'deflate-raw' | 'deflate', maxBytes = MAX_DECOMPRESSED_BYTES): Promise<Uint8Array> {
  const ds = new DecompressionStream(format);
  const writer = ds.writable.getWriter();
  const writePromise = writer.write(data as unknown as BufferSource).then(() => writer.close());
  const reader = ds.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          throw new Error('compressed layer exceeds 32 MB safety limit');
        }
        chunks.push(value);
      }
    }
    await writePromise;
  } catch (err) {
    await writePromise.catch(() => {});
    throw err;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

function decodePackBits(src: Uint8Array, expectedBytes: number): Uint8Array {
  const out = new Uint8Array(expectedBytes);
  let i = 0;
  let o = 0;
  while (i < src.length && o < expectedBytes) {
    const n = (src[i++] << 24) >> 24; // signed int8
    if (n >= 0) {
      const count = Math.min(n + 1, src.length - i, expectedBytes - o);
      out.set(src.subarray(i, i + count), o);
      i += count;
      o += count;
    } else if (n !== -128) {
      const count = Math.min(1 - n, expectedBytes - o);
      const val = src[i++] ?? 0;
      out.fill(val, o, o + count);
      o += count;
    }
  }
  return out;
}

// ───────────── ZIP / KMZ reader ─────────────

/** Extracts files from a ZIP archive (stored or deflate), enforcing a total size cap. */
export async function extractZipEntries(bytes: Uint8Array, maxTotalBytes = MAX_DECOMPRESSED_BYTES): Promise<Map<string, Uint8Array>> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // Locate End of Central Directory record (0x06054b50) within last 65557 bytes.
  let eocd = -1;
  const minPos = Math.max(0, bytes.byteLength - 65557);
  for (let pos = bytes.byteLength - 22; pos >= minPos; pos--) {
    if (view.getUint32(pos, true) === 0x06054b50) {
      eocd = pos;
      break;
    }
  }
  if (eocd < 0) throw new Error('not a valid KMZ/ZIP archive');

  const entryCount = view.getUint16(eocd + 10, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();
  const entries = new Map<string, Uint8Array>();
  let pos = cdOffset;
  let totalBytes = 0;

  for (let i = 0; i < entryCount; i++) {
    if (pos + 46 > bytes.byteLength || view.getUint32(pos, true) !== 0x02014b50) {
      throw new Error('corrupt ZIP central directory');
    }
    const method = view.getUint16(pos + 10, true);
    const compSize = view.getUint32(pos + 20, true);
    const uncompSize = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localOffset = view.getUint32(pos + 42, true);
    const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/')) continue; // directory entry
    if (totalBytes + uncompSize > maxTotalBytes) {
      throw new Error('KMZ archive exceeds 32 MB safety limit');
    }
    if (localOffset + 30 > bytes.byteLength || view.getUint32(localOffset, true) !== 0x04034b50) {
      throw new Error('corrupt ZIP local header');
    }
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    if (dataStart + compSize > bytes.byteLength) throw new Error('truncated ZIP entry');

    const slice = bytes.subarray(dataStart, dataStart + compSize);
    let content: Uint8Array;
    if (method === 0) {
      content = slice.slice();
    } else if (method === 8) {
      content = await inflateStream(slice, 'deflate-raw', maxTotalBytes - totalBytes);
    } else {
      continue; // skip unsupported compression methods
    }
    totalBytes += content.byteLength;
    entries.set(name.replace(/^\.?\//, ''), content);
  }
  return entries;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function guessImageMime(path: string): string {
  if (/\.png$/i.test(path)) return 'image/png';
  if (/\.webp$/i.test(path)) return 'image/webp';
  if (/\.gif$/i.test(path)) return 'image/gif';
  return 'image/jpeg';
}

// ───────────── Coordinate Reference Conversions ─────────────

const MERC_R = 6378137;

function mercToWgs84(x: number, y: number): [number, number] {
  const lng = (x / MERC_R) * (180 / Math.PI);
  const lat = (2 * Math.atan(Math.exp(y / MERC_R)) - Math.PI / 2) * (180 / Math.PI);
  return [lng, lat];
}

/** Swisstopo official approximate formula: CH1903+ / LV95 (EPSG:2056) → WGS84 [lng, lat]. */
export function lv95ToWgs84(east: number, north: number): [number, number] {
  const y = (east - 2600000) / 1_000_000;
  const x = (north - 1200000) / 1_000_000;
  const lng =
    (2.6779094 +
      4.728982 * y +
      0.791484 * y * x +
      0.1306 * y * x * x -
      0.0436 * y * y * y) *
    (100 / 36);
  const lat =
    (16.9023892 +
      3.238272 * x -
      0.270978 * y * y -
      0.002528 * x * x -
      0.0447 * y * y * x -
      0.014 * x * x * x) *
    (100 / 36);
  return [lng, lat];
}

function projectToWgs84(x: number, y: number, epsg: number | null): [number, number] {
  if (epsg === 4326) return [x, y];
  if (epsg === 3857 || epsg === 900913) return mercToWgs84(x, y);
  if (epsg === 2056) return lv95ToWgs84(x, y);
  if (epsg === 21781) return lv95ToWgs84(x + 2_000_000, y + 1_000_000);
  // Heuristic fallback when GeoKey CRS is absent
  if (Math.abs(x) <= 180 && Math.abs(y) <= 90) return [x, y];
  if (x >= 2_450_000 && x <= 2_900_000 && y >= 1_050_000 && y <= 1_350_000) return lv95ToWgs84(x, y);
  if (x >= 450_000 && x <= 900_000 && y >= 50_000 && y <= 350_000) return lv95ToWgs84(x + 2_000_000, y + 1_000_000);
  if (Math.abs(x) <= 20_040_000 && Math.abs(y) <= 20_040_000) return mercToWgs84(x, y);
  throw new Error(`unsupported GeoTIFF CRS${epsg ? ` (EPSG:${epsg})` : ''}`);
}

// ───────────── Minimal PNG Encoder (browser canvas + pure-JS fallback) ─────────────

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(buf: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (let i = 0; i < buf.length; i++) {
    a = (a + buf[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
  return out;
}

/** Encodes RGBA pixels to a PNG data URL. Uses canvas in browsers, pure-JS uncompressed PNG in headless/test envs. */
export function rgbaToPngDataUrl(rgba: Uint8ClampedArray, width: number, height: number): string {
  if (typeof document !== 'undefined') {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const img = ctx.createImageData(width, height);
        img.data.set(rgba);
        ctx.putImageData(img, 0, 0);
        const url = canvas.toDataURL('image/png');
        if (url.startsWith('data:image/png;base64,')) return url;
      }
    } catch {
      /* fall through to pure-JS PNG encoder */
    }
  }
  // Pure-JS valid PNG using stored zlib blocks (no compression needed for small/test rasters).
  const stride = width * 4 + 1;
  const raw = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // filter type None
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * stride + 1);
  }
  const maxBlock = 65535;
  const numBlocks = Math.max(1, Math.ceil(raw.length / maxBlock));
  const zlib = new Uint8Array(2 + raw.length + numBlocks * 5 + 4);
  zlib[0] = 0x78;
  zlib[1] = 0x01;
  let zPos = 2;
  for (let off = 0; off < raw.length || off === 0; off += maxBlock) {
    const len = Math.min(maxBlock, raw.length - off);
    const isFinal = off + len >= raw.length ? 1 : 0;
    zlib[zPos++] = isFinal;
    zlib[zPos++] = len & 0xff;
    zlib[zPos++] = (len >>> 8) & 0xff;
    zlib[zPos++] = ~len & 0xff;
    zlib[zPos++] = (~len >>> 8) & 0xff;
    zlib.set(raw.subarray(off, off + len), zPos);
    zPos += len;
    if (len === 0) break;
  }
  const adler = adler32(raw);
  new DataView(zlib.buffer).setUint32(zPos, adler, false);

  const ihdr = new Uint8Array(13);
  const iv = new DataView(ihdr.buffer);
  iv.setUint32(0, width, false);
  iv.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const c1 = pngChunk('IHDR', ihdr);
  const c2 = pngChunk('IDAT', zlib);
  const c3 = pngChunk('IEND', new Uint8Array(0));
  const png = new Uint8Array(sig.length + c1.length + c2.length + c3.length);
  png.set(sig, 0);
  png.set(c1, sig.length);
  png.set(c2, sig.length + c1.length);
  png.set(c3, sig.length + c1.length + c2.length);
  return `data:image/png;base64,${bytesToBase64(png)}`;
}

// ───────────── GeoTIFF Parser ─────────────

const TIFF_TYPE_SIZES: Record<number, number> = {
  1: 1, // BYTE
  2: 1, // ASCII
  3: 2, // SHORT
  4: 4, // LONG
  5: 8, // RATIONAL
  6: 1, // SBYTE
  8: 2, // SSHORT
  9: 4, // SLONG
  10: 8, // SRATIONAL
  11: 4, // FLOAT
  12: 8, // DOUBLE
};

function readIfdValues(view: DataView, le: boolean, type: number, count: number, valueOffset: number): number[] {
  const unit = TIFF_TYPE_SIZES[type];
  if (!unit) return [];
  const totalBytes = unit * count;
  const start = totalBytes <= 4 ? valueOffset : view.getUint32(valueOffset, le);
  if (start + totalBytes > view.byteLength) return [];
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const p = start + i * unit;
    switch (type) {
      case 1:
        out.push(view.getUint8(p));
        break;
      case 3:
        out.push(view.getUint16(p, le));
        break;
      case 4:
        out.push(view.getUint32(p, le));
        break;
      case 5: {
        const num = view.getUint32(p, le);
        const den = view.getUint32(p + 4, le);
        out.push(den ? num / den : 0);
        break;
      }
      case 6:
        out.push(view.getInt8(p));
        break;
      case 8:
        out.push(view.getInt16(p, le));
        break;
      case 9:
        out.push(view.getInt32(p, le));
        break;
      case 11:
        out.push(view.getFloat32(p, le));
        break;
      case 12:
        out.push(view.getFloat64(p, le));
        break;
      default:
        out.push(view.getUint8(p));
    }
  }
  return out;
}

function readSample(view: DataView, byteOffset: number, bits: number, format: number, le: boolean): number {
  if (bits === 8) return format === 2 ? view.getInt8(byteOffset) : view.getUint8(byteOffset);
  if (bits === 16) return format === 2 ? view.getInt16(byteOffset, le) : view.getUint16(byteOffset, le);
  if (bits === 32) {
    if (format === 3) return view.getFloat32(byteOffset, le);
    return format === 2 ? view.getInt32(byteOffset, le) : view.getUint32(byteOffset, le);
  }
  return view.getUint8(byteOffset);
}

function undoHorizontalDifferencing(buf: Uint8Array, width: number, height: number, spp: number, bps: number): void {
  if (bps !== 8) return;
  const rowBytes = width * spp;
  for (let y = 0; y < height; y++) {
    const base = y * rowBytes;
    for (let x = spp; x < rowBytes; x++) {
      buf[base + x] = (buf[base + x] + buf[base + x - spp]) & 0xff;
    }
  }
}

function extractGeoTiffBounds(tags: Map<number, number[]>, width: number, height: number): BBox {
  const geoKeys = tags.get(34735);
  let epsg: number | null = null;
  if (geoKeys && geoKeys.length >= 4) {
    const numKeys = geoKeys[3];
    for (let i = 0; i < numKeys; i++) {
      const base = 4 + i * 4;
      const keyId = geoKeys[base];
      const tiffTagLoc = geoKeys[base + 1];
      const val = geoKeys[base + 3];
      if (tiffTagLoc === 0 && (keyId === 3072 || keyId === 2048) && val > 0 && val !== 32767) {
        epsg = val;
        if (keyId === 3072) break; // projected CRS takes precedence over geographic CRS
      }
    }
  }

  let x0: number, y0: number, x1: number, y1: number;
  const scale = tags.get(33550);
  const tie = tags.get(33922);
  const matrix = tags.get(34264);

  if (scale && scale.length >= 2 && tie && tie.length >= 6) {
    const [sx, sy] = scale;
    const [ti, tj, , tx, ty] = tie;
    x0 = tx - ti * sx;
    y0 = ty + tj * sy;
    x1 = x0 + width * sx;
    y1 = y0 - height * sy;
  } else if (matrix && matrix.length >= 16) {
    x0 = matrix[3];
    y0 = matrix[7];
    x1 = x0 + width * matrix[0] + height * matrix[1];
    y1 = y0 + width * matrix[4] + height * matrix[5];
  } else {
    throw new Error('GeoTIFF is missing georeferencing tags (ModelPixelScale/ModelTiepoint or ModelTransformation)');
  }

  const corners = [
    projectToWgs84(x0, y0, epsg),
    projectToWgs84(x1, y0, epsg),
    projectToWgs84(x1, y1, epsg),
    projectToWgs84(x0, y1, epsg),
  ];
  const lngs = corners.map((c) => c[0]);
  const lats = corners.map((c) => c[1]);
  const w = Math.min(...lngs);
  const e = Math.max(...lngs);
  const s = Math.min(...lats);
  const n = Math.max(...lats);
  if (!Number.isFinite(w) || !Number.isFinite(s) || !Number.isFinite(e) || !Number.isFinite(n) || w >= e || s >= n) {
    throw new Error('GeoTIFF bounds are invalid');
  }
  return [w, s, e, n];
}

/** Parses a GeoTIFF (.tif/.tiff/.geotiff) into a georeferenced raster custom layer. */
export async function parseGeoTiff(filename: string, bytes: Uint8Array): Promise<ParsedCustomLayer> {
  if (bytes.byteLength < 8) throw new Error('file too small to be a GeoTIFF');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const b0 = bytes[0];
  const b1 = bytes[1];
  const le = b0 === 0x49 && b1 === 0x49 ? true : b0 === 0x4d && b1 === 0x4d ? false : null;
  if (le === null) throw new Error('not a valid TIFF header');
  const magic = view.getUint16(2, le);
  if (magic !== 42) throw new Error(magic === 43 ? 'BigTIFF is not supported' : 'not a valid TIFF file');

  const ifdOffset = view.getUint32(4, le);
  if (ifdOffset + 2 > bytes.byteLength) throw new Error('truncated TIFF IFD');
  const entryCount = view.getUint16(ifdOffset, le);
  const tags = new Map<number, number[]>();
  for (let i = 0; i < entryCount; i++) {
    const pos = ifdOffset + 2 + i * 12;
    if (pos + 12 > bytes.byteLength) break;
    const tag = view.getUint16(pos, le);
    const type = view.getUint16(pos + 2, le);
    const count = view.getUint32(pos + 4, le);
    tags.set(tag, readIfdValues(view, le, type, count, pos + 8));
  }

  const width = tags.get(256)?.[0] ?? 0;
  const height = tags.get(257)?.[0] ?? 0;
  if (!width || !height || width * height > 64_000_000) throw new Error('invalid GeoTIFF dimensions');

  const bounds = extractGeoTiffBounds(tags, width, height);
  const spp = tags.get(277)?.[0] ?? 1;
  const bpsArr = tags.get(258) ?? [8];
  const bps = bpsArr[0] ?? 8;
  const bytesPerSample = bps / 8;
  if (![1, 2, 4].includes(bytesPerSample)) throw new Error(`unsupported BitsPerSample (${bps})`);

  const compression = tags.get(259)?.[0] ?? 1;
  const photometric = tags.get(262)?.[0] ?? 1;
  const predictor = tags.get(317)?.[0] ?? 1;
  const sampleFormat = tags.get(339)?.[0] ?? 1;
  const colorMap = tags.get(320);

  const decodeChunk = async (raw: Uint8Array, expected: number): Promise<Uint8Array> => {
    if (compression === 1) return raw;
    if (compression === 8 || compression === 32946) return inflateStream(raw, 'deflate');
    if (compression === 32773) return decodePackBits(raw, expected);
    throw new Error(`unsupported GeoTIFF compression (${compression}); use Uncompressed, Deflate, or PackBits`);
  };

  // Decode into full-resolution raw sample buffer (or downsampled output).
  const scaleDown = Math.max(1, Math.ceil(Math.max(width, height) / MAX_RASTER_DIM));
  const outW = Math.max(1, Math.floor(width / scaleDown));
  const outH = Math.max(1, Math.floor(height / scaleDown));
  const pixelBytes = spp * bytesPerSample;
  const rawImage = new Uint8Array(width * height * pixelBytes);

  const stripOffsets = tags.get(273);
  const stripCounts = tags.get(279);
  const tileOffsets = tags.get(324);
  const tileCounts = tags.get(325);

  if (stripOffsets && stripCounts) {
    const rowsPerStrip = tags.get(278)?.[0] ?? height;
    for (let s = 0; s < stripOffsets.length; s++) {
      const rowStart = s * rowsPerStrip;
      const stripRows = Math.min(rowsPerStrip, height - rowStart);
      if (stripRows <= 0) break;
      const off = stripOffsets[s];
      const cnt = stripCounts[s];
      const expected = stripRows * width * pixelBytes;
      const decoded = await decodeChunk(bytes.subarray(off, off + cnt), expected);
      if (predictor === 2) undoHorizontalDifferencing(decoded, width, stripRows, spp, bps);
      const copyLen = Math.min(decoded.byteLength, expected);
      rawImage.set(decoded.subarray(0, copyLen), rowStart * width * pixelBytes);
    }
  } else if (tileOffsets && tileCounts) {
    const tileW = tags.get(322)?.[0] ?? 256;
    const tileH = tags.get(323)?.[0] ?? 256;
    const tilesAcross = Math.ceil(width / tileW);
    for (let t = 0; t < tileOffsets.length; t++) {
      const tx = (t % tilesAcross) * tileW;
      const ty = Math.floor(t / tilesAcross) * tileH;
      const off = tileOffsets[t];
      const cnt = tileCounts[t];
      const expected = tileW * tileH * pixelBytes;
      const decoded = await decodeChunk(bytes.subarray(off, off + cnt), expected);
      if (predictor === 2) undoHorizontalDifferencing(decoded, tileW, tileH, spp, bps);
      const copyW = Math.min(tileW, width - tx);
      const copyH = Math.min(tileH, height - ty);
      for (let ry = 0; ry < copyH; ry++) {
        const srcStart = ry * tileW * pixelBytes;
        const dstStart = ((ty + ry) * width + tx) * pixelBytes;
        rawImage.set(decoded.subarray(srcStart, srcStart + copyW * pixelBytes), dstStart);
      }
    }
  } else {
    throw new Error('GeoTIFF has neither strip nor tile data');
  }

  // Convert raw samples to RGBA (with auto min/max contrast stretch for single-band >8-bit / float DEMs).
  const rawView = new DataView(rawImage.buffer, rawImage.byteOffset, rawImage.byteLength);
  const rgba = new Uint8ClampedArray(outW * outH * 4);

  if (spp === 1 && (bps > 8 || sampleFormat === 3)) {
    let min = Infinity;
    let max = -Infinity;
    for (let y = 0; y < outH; y++) {
      for (let x = 0; x < outW; x++) {
        const off = ((y * scaleDown) * width + x * scaleDown) * pixelBytes;
        const v = readSample(rawView, off, bps, sampleFormat, le);
        if (Number.isFinite(v) && v > -1e9 && v < 1e9) {
          if (v < min) min = v;
          if (v > max) max = v;
        }
      }
    }
    const span = max > min ? max - min : 1;
    for (let y = 0; y < outH; y++) {
      for (let x = 0; x < outW; x++) {
        const off = ((y * scaleDown) * width + x * scaleDown) * pixelBytes;
        const v = readSample(rawView, off, bps, sampleFormat, le);
        const o = (y * outW + x) * 4;
        if (!Number.isFinite(v) || v <= -1e9 || v >= 1e9) {
          rgba[o + 3] = 0;
        } else {
          let g = Math.round(((v - min) / span) * 255);
          if (photometric === 0) g = 255 - g;
          rgba[o] = g;
          rgba[o + 1] = g;
          rgba[o + 2] = g;
          rgba[o + 3] = 255;
        }
      }
    }
  } else {
    const paletteLen = colorMap ? colorMap.length / 3 : 0;
    for (let y = 0; y < outH; y++) {
      for (let x = 0; x < outW; x++) {
        const off = ((y * scaleDown) * width + x * scaleDown) * pixelBytes;
        const o = (y * outW + x) * 4;
        if (photometric === 3 && colorMap && paletteLen > 0) {
          const idx = Math.min(paletteLen - 1, Math.max(0, readSample(rawView, off, bps, 1, le)));
          rgba[o] = colorMap[idx] >>> 8;
          rgba[o + 1] = colorMap[paletteLen + idx] >>> 8;
          rgba[o + 2] = colorMap[paletteLen * 2 + idx] >>> 8;
          rgba[o + 3] = 255;
        } else if (spp >= 3) {
          const shift = bps === 16 ? 8 : 0;
          rgba[o] = readSample(rawView, off, bps, 1, le) >>> shift;
          rgba[o + 1] = readSample(rawView, off + bytesPerSample, bps, 1, le) >>> shift;
          rgba[o + 2] = readSample(rawView, off + bytesPerSample * 2, bps, 1, le) >>> shift;
          rgba[o + 3] = spp >= 4 ? readSample(rawView, off + bytesPerSample * 3, bps, 1, le) >>> shift : 255;
        } else {
          let g = readSample(rawView, off, bps, 1, le);
          if (photometric === 0) g = 255 - g;
          rgba[o] = g;
          rgba[o + 1] = g;
          rgba[o + 2] = g;
          rgba[o + 3] = 255;
        }
      }
    }
  }

  const imageUrl = rgbaToPngDataUrl(rgba, outW, outH);
  const name = filename.replace(/\.(tif|tiff|geotiff)$/i, '').trim() || 'GeoTIFF layer';
  return { kind: 'raster', name, imageUrl, bounds };
}
