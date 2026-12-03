// Live shadows on the GPU: the terrain around the view is stitched into two elevation textures
// (3×3 tiles at the view's detail, and 3×3 tiles eight times as wide for distant ridges), and a
// shader marches every pixel's ray toward the sun through them. One frame takes a few
// milliseconds, so the picture follows the time slider as it moves. The result is draped on the
// terrain through a CanvasSource. The light itself is the shared model in light.ts.
import type * as maplibregl from 'maplibre-gl';
import type { CanvasSource } from 'maplibre-gl';
import * as SunCalc from 'suncalc';
import { DEM_TILES, SLOT } from '../map';
import { groundBounds } from '../viewport';
import { LIGHT, LIGHT_GLSL } from './light';

const SOURCE_ID = 'sun-shadow-gpu';
const LAYER_ID = 'sun-shadow-gpu';
const TILE = 512;
const ACROSS = 3; // tiles along each side of a block
const DEM_SIZE = ACROSS * TILE; // tiles are copied 1:1 (scaling would corrupt the packed heights)
const OUT_SIZE = 1024;
const MIN_Z = 4;
const MAX_Z = 12; // elevation tiles exist everywhere up to here
const COARSER = 3; // zoom levels between the two blocks
const RAD = Math.PI / 180;
const CIRCUMFERENCE = 40075016.686;
const BITMAP_CACHE_LIMIT = 96;

const lngToMercX = (lng: number) => (lng + 180) / 360;
const latToMercY = (lat: number) => (1 - Math.log(Math.tan(lat * RAD) + 1 / Math.cos(lat * RAD)) / Math.PI) / 2;
const mercXToLng = (mx: number) => mx * 360 - 180;
const mercYToLat = (my: number) => Math.atan(Math.sinh(Math.PI * (1 - 2 * my))) / RAD;

const VERT = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  // v_uv.y = 0 at north (top), 1 at south (bottom), matching canvas/Mercator tile order.
  v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const FRAG = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_dem;    // the block in view
uniform sampler2D u_far;    // the wider block around it
uniform vec2 u_farScale;    // u_dem uv → u_far uv
uniform vec2 u_farOffset;
uniform vec4 u_alt;         // sun altitude (radians) at the block's corners: NW, NE, SW, SE
uniform vec4 u_dirX;        // unit vector toward the sun there (+x east, +y south)
uniform vec4 u_dirY;
uniform float u_mercY0;     // Mercator y (0–1) of the block's north edge
uniform float u_span;       // the block's width as a share of the world
uniform float u_maxH;       // highest ground in both blocks, metres

const float EARTH_R = 6371008.0;
const float CIRCUMFERENCE = 40075016.686;
const float PENUMBRA = 0.0061; // tangent of the sun's half-width, slightly softened
const float SIZE = ${DEM_SIZE}.0;
const float TEXEL = 1.0 / SIZE;
${LIGHT_GLSL}
float decode(vec3 rgb) {
  return (rgb.r * 256.0 + rgb.g + rgb.b / 256.0) * 255.0 - 32768.0;
}

// Heights are packed into colour: they are unpacked first and blended after.
float heightAt(vec2 uv) {
  vec2 p = uv * SIZE - 0.5;
  vec2 i0 = floor(p);
  vec2 f = p - i0;
  vec2 base = (i0 + 0.5) * TEXEL;
  float h00 = decode(texture(u_dem, base).rgb);
  float h10 = decode(texture(u_dem, base + vec2(TEXEL, 0.0)).rgb);
  float h01 = decode(texture(u_dem, base + vec2(0.0, TEXEL)).rgb);
  float h11 = decode(texture(u_dem, base + vec2(TEXEL)).rgb);
  return mix(mix(h00, h10, f.x), mix(h01, h11, f.x), f.y);
}

float corners(vec4 v, vec2 uv) {
  return mix(mix(v.x, v.y, uv.x), mix(v.z, v.w, uv.x), uv.y);
}

void main() {
  vec2 uv = v_uv;
  float alt = corners(u_alt, uv);
  float altDeg = alt * 57.29578;
  if (altDeg < -9.5) {
    fragColor = shadeLight(altDeg, 1.0, 0.0, 0.0);
    return;
  }
  vec2 dir = normalize(vec2(corners(u_dirX, uv), corners(u_dirY, uv)));
  // Metres across the block at this latitude.
  float metresPerUv = u_span * CIRCUMFERENCE / cosh(3.14159265 * (1.0 - 2.0 * (u_mercY0 + uv.y * u_span)));
  float cell = metresPerUv * TEXEL;

  float h0 = heightAt(uv);
  float dzdx = (heightAt(uv + vec2(TEXEL, 0.0)) - heightAt(uv - vec2(TEXEL, 0.0))) / (2.0 * cell);
  float dzdy = (heightAt(uv + vec2(0.0, TEXEL)) - heightAt(uv - vec2(0.0, TEXEL))) / (2.0 * cell);

  // The sun sets later on high ground: hidden once below this point's own horizon.
  float dip = sqrt(2.0 * max(h0, 0.0) / EARTH_R);
  float hidden = 1.0 - smoothstep(-0.010, 0.002, alt + dip);

  if (hidden < 0.995) {
    float tanLow = tan(alt) - PENUMBRA;
    float d = TEXEL; // distance along the ray, in uv of the block
    for (int i = 0; i < 132; i++) {
      vec2 p = uv + dir * d;
      float metres = d * metresPerUv;
      float ray = h0 + metres * tanLow + metres * metres / (2.0 * EARTH_R);
      if (ray > u_maxH) break;
      bool near = p.x > 0.0 && p.x < 1.0 && p.y > 0.0 && p.y < 1.0;
      float ground;
      float stride = TEXEL;
      if (near) {
        ground = decode(texture(u_dem, p).rgb);
      } else {
        vec2 q = p * u_farScale + u_farOffset;
        if (q.x <= 0.0 || q.x >= 1.0 || q.y <= 0.0 || q.y >= 1.0) break;
        ground = decode(texture(u_far, q).rgb);
        stride = TEXEL / u_farScale.x;
      }
      if (ground > ray) {
        hidden = max(hidden, clamp((ground - ray) / (2.0 * PENUMBRA * metres + 0.01), 0.0, 1.0));
        if (hidden > 0.995) break;
      }
      // Cell by cell near the pixel, then in steps that grow with the distance.
      d += max(stride, d * 0.06);
    }
  }
  hidden = hidden * hidden * (3.0 - 2.0 * hidden);

  vec3 normal = normalize(vec3(-dzdx, -dzdy, 1.0));
  vec3 toSun = vec3(dir * cos(alt), sin(alt));
  vec3 toSky = vec3(dir * ${Math.cos(LIGHT.skyHeight * RAD).toFixed(5)}, ${Math.sin(LIGHT.skyHeight * RAD).toFixed(5)});
  fragColor = shadeLight(altDeg, hidden, dot(normal, toSun), dot(normal, toSky));
}
`;

type Quad = [[number, number], [number, number], [number, number], [number, number]];

/** A block of 3×3 elevation tiles. */
interface Block {
  z: number;
  x: number; // first tile column (may lie outside 0…2^z−1: wraps around the date line)
  y: number;
}

interface Region {
  key: string;
  near: Block;
  far: Block;
  maxHeight: number;
}

/** The block of tiles that holds a view: at the finest zoom at which three tiles span it. */
export function blockFor(view: { west: number; south: number; east: number; north: number }): Block {
  const mx0 = lngToMercX(view.west);
  const mx1 = lngToMercX(view.east);
  const my0 = latToMercY(Math.min(85, view.north));
  const my1 = latToMercY(Math.max(-85, view.south));
  for (let z = MAX_Z; z > MIN_Z; z--) {
    const n = 2 ** z;
    const x0 = Math.floor(mx0 * n);
    const x1 = Math.floor(mx1 * n);
    const y0 = Math.floor(my0 * n);
    const y1 = Math.floor(my1 * n);
    if (x1 - x0 >= ACROSS || y1 - y0 >= ACROSS) continue;
    // Spare tiles go to both sides: one each for a view inside one tile, else to the side the view leans to.
    const lead = (first: number, last: number, middle: number) => (last - first === 2 ? first : last === first ? first - 1 : middle * n - first < 1 ? first - 1 : first);
    return { z, x: lead(x0, x1, (mx0 + mx1) / 2), y: Math.max(0, Math.min(n - ACROSS, lead(y0, y1, (my0 + my1) / 2))) };
  }
  const n = 2 ** MIN_Z;
  return { z: MIN_Z, x: Math.floor(((mx0 + mx1) / 2) * n) - 1, y: Math.max(0, Math.min(n - ACROSS, Math.floor(((my0 + my1) / 2) * n) - 1)) };
}

/** The wider block around a block, for ridges beyond it. */
export function farBlock(near: Block): Block {
  const z = Math.max(2, near.z - COARSER);
  const scale = 2 ** (z - near.z);
  const n = 2 ** z;
  return { z, x: Math.floor((near.x + ACROSS / 2) * scale) - 1, y: Math.max(0, Math.min(n - ACROSS, Math.floor((near.y + ACROSS / 2) * scale) - 1)) };
}

export class GpuShadows {
  readonly supported: boolean;
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private nearTex: WebGLTexture | null = null;
  private farTex: WebGLTexture | null = null;
  private demCanvas: HTMLCanvasElement;
  private demCtx: CanvasRenderingContext2D;
  private uniforms: Record<string, WebGLUniformLocation | null> = {};

  private bitmaps = new Map<string, Promise<ImageBitmap | null>>();
  private region: Region | null = null;
  private loading: { key: string; done: Promise<boolean> } | null = null;
  private mounted = false;
  private visible = false;
  private pauseHandler: (() => void) | null = null;
  private lastTime = new Date();
  private opacity: unknown = 0.75;

  constructor(private map: maplibregl.Map) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = OUT_SIZE;
    this.canvas.height = OUT_SIZE;
    this.demCanvas = document.createElement('canvas');
    this.demCanvas.width = DEM_SIZE;
    this.demCanvas.height = DEM_SIZE;
    this.demCtx = this.demCanvas.getContext('2d', { willReadFrequently: true })!;

    const gl = this.canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: false });
    this.supported = Boolean(gl && this.initGl(gl));
  }

  private initGl(gl: WebGL2RenderingContext): boolean {
    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        console.warn('[gpuShadows] shader error:', gl.getShaderInfoLog(sh));
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };
    const vs = compile(gl.VERTEX_SHADER, VERT);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG);
    if (!vs || !fs) return false;
    const prog = gl.createProgram()!;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.warn('[gpuShadows] link error:', gl.getProgramInfoLog(prog));
      return false;
    }

    this.gl = gl;
    this.program = prog;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    const buf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'a_pos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    this.vao = vao;

    const texture = () => {
      const tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      // Heights are packed into colour: blending neighbouring texels would corrupt them.
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return tex;
    };
    this.nearTex = texture();
    this.farTex = texture();

    for (const name of ['u_dem', 'u_far', 'u_farScale', 'u_farOffset', 'u_alt', 'u_dirX', 'u_dirY', 'u_mercY0', 'u_span', 'u_maxH']) {
      this.uniforms[name] = gl.getUniformLocation(prog, name);
    }
    return true;
  }

  private viewBlock(): Block {
    return blockFor(groundBounds(this.map, 45));
  }

  /** Whether the terrain held is the one for the current view: a frame can be drawn at once. */
  get ready(): boolean {
    if (!this.region) return false;
    const block = this.viewBlock();
    return this.region.key === `${block.z}:${block.x}:${block.y}`;
  }

  get shown(): boolean {
    return this.visible;
  }

  setVisible(on: boolean): void {
    if (!this.supported || this.visible === on) return;
    this.visible = on;
    if (this.map.getLayer(LAYER_ID)) this.map.setLayoutProperty(LAYER_ID, 'visibility', on ? 'visible' : 'none');
    if (!on) {
      this.cancelPause();
      (this.map.getSource(SOURCE_ID) as CanvasSource | undefined)?.pause();
    } else this.render(this.lastTime);
  }

  /** A number or a zoom expression, as for the layer of shadow tiles. */
  setOpacity(opacity: unknown): void {
    this.opacity = opacity;
    if (this.map.getLayer(LAYER_ID)) this.map.setPaintProperty(LAYER_ID, 'raster-opacity', opacity as never);
  }

  private cancelPause(): void {
    if (this.pauseHandler) {
      this.map.off('render', this.pauseHandler);
      this.pauseHandler = null;
    }
  }

  /** Reads the nine tiles of a block into a texture; returns the highest ground in it. */
  private async stitch(block: Block, texture: WebGLTexture | null, live: () => boolean): Promise<number | null> {
    const n = 2 ** block.z;
    const tiles: { col: number; row: number; bmp: Promise<ImageBitmap | null> }[] = [];
    for (let col = 0; col < ACROSS; col++) {
      for (let row = 0; row < ACROSS; row++) {
        const y = block.y + row;
        tiles.push({ col, row, bmp: y < 0 || y >= n ? Promise.resolve(null) : this.fetchBitmap(block.z, (((block.x + col) % n) + n) % n, y) });
      }
    }
    const loaded = await Promise.all(tiles.map((t) => t.bmp));
    if (!live() || !this.gl) return null;
    const ctx = this.demCtx;
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = 'rgb(128, 0, 0)'; // sea level where a tile is missing
    ctx.fillRect(0, 0, DEM_SIZE, DEM_SIZE);
    loaded.forEach((bmp, i) => {
      if (bmp && bmp.width) ctx.drawImage(bmp, tiles[i].col * TILE, tiles[i].row * TILE, TILE, TILE);
    });
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.demCanvas);
    // Highest ground, from every fourth cell: rays above it need not be followed.
    const pixels = ctx.getImageData(0, 0, DEM_SIZE, DEM_SIZE).data;
    let top = 0;
    for (let row = 0; row < DEM_SIZE; row += 4) {
      for (let o = row * DEM_SIZE * 4, end = o + DEM_SIZE * 4; o < end; o += 16) {
        const h = pixels[o] * 256 + pixels[o + 1] - 32768;
        if (h > top) top = h;
      }
    }
    return top + 200;
  }

  /**
   * Brings the terrain for the current view (kept from before if it is the same) and draws the
   * shadows for `time`. Until new terrain has arrived the last picture stays. Resolves to whether
   * the picture now is the one for this view.
   */
  async update(time: Date): Promise<boolean> {
    this.lastTime = time;
    if (!this.supported || !this.gl) return false;
    const near = this.viewBlock();
    const key = `${near.z}:${near.x}:${near.y}`;
    if (this.region?.key === key) {
      this.render(time);
      return true;
    }
    if (this.loading?.key === key) return this.loading.done;
    const mine = { key, done: Promise.resolve(false) };
    const live = () => this.loading === mine;
    const far = farBlock(near);
    mine.done = (async () => {
      // Each block goes through the one scratch canvas in turn.
      const nearTop = await this.stitch(near, this.nearTex, live);
      if (nearTop === null) return false;
      const farTop = await this.stitch(far, this.farTex, live);
      if (farTop === null) return false;
      this.loading = null;
      this.region = { key, near, far, maxHeight: Math.max(nearTop, farTop) };
      const coords = this.corners(near);
      this.ensureLayer(coords);
      (this.map.getSource(SOURCE_ID) as CanvasSource | undefined)?.setCoordinates(coords);
      this.render(this.lastTime);
      return true;
    })();
    this.loading = mine;
    return mine.done;
  }

  private corners(block: Block): Quad {
    const n = 2 ** block.z;
    const west = mercXToLng(block.x / n);
    const east = mercXToLng((block.x + ACROSS) / n);
    const north = mercYToLat(block.y / n);
    const south = mercYToLat((block.y + ACROSS) / n);
    return [
      [west, north],
      [east, north],
      [east, south],
      [west, south],
    ];
  }

  /** Draws the shadows for `time` over the terrain held (a few milliseconds). */
  render(time: Date): void {
    this.lastTime = time;
    if (!this.supported || !this.gl || !this.program || !this.region) return;
    const gl = this.gl;
    const { near, far, maxHeight } = this.region;
    const [nw, ne, se, sw] = this.corners(near);
    // The sun stands differently at the block's corners (noticeably so for a wide view).
    const suns = [nw, ne, sw, se].map(([lng, lat]) => SunCalc.getPosition(time, lat, lng));
    const scale = 2 ** (far.z - near.z);

    gl.viewport(0, 0, OUT_SIZE, OUT_SIZE);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.nearTex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.farTex);

    const u = this.uniforms;
    gl.uniform1i(u.u_dem, 0);
    gl.uniform1i(u.u_far, 1);
    gl.uniform2f(u.u_farScale, scale, scale);
    gl.uniform2f(u.u_farOffset, (near.x * scale - far.x) / ACROSS, (near.y * scale - far.y) / ACROSS);
    gl.uniform4fv(u.u_alt, suns.map((s) => s.altitude * RAD));
    gl.uniform4fv(u.u_dirX, suns.map((s) => Math.sin(s.azimuth * RAD)));
    gl.uniform4fv(u.u_dirY, suns.map((s) => -Math.cos(s.azimuth * RAD)));
    gl.uniform1f(u.u_mercY0, near.y / 2 ** near.z);
    gl.uniform1f(u.u_span, ACROSS / 2 ** near.z);
    gl.uniform1f(u.u_maxH, maxHeight);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // The map takes the new frame on its next render pass; the source is paused again after it.
    const src = this.map.getSource(SOURCE_ID) as CanvasSource | undefined;
    if (src && this.visible) {
      this.cancelPause();
      src.play();
      const onRender = () => {
        this.pauseHandler = null;
        src.pause();
      };
      this.pauseHandler = onRender;
      this.map.once('render', onRender);
      this.map.triggerRepaint();
    }
  }

  private ensureLayer(coords: Quad): void {
    if (this.mounted && this.map.getSource(SOURCE_ID)) return;
    this.mounted = true;
    this.map.addSource(SOURCE_ID, { type: 'canvas', canvas: this.canvas, coordinates: coords, animate: false });
    this.map.addLayer(
      {
        id: LAYER_ID,
        type: 'raster',
        source: SOURCE_ID,
        layout: { visibility: this.visible ? 'visible' : 'none' },
        paint: { 'raster-opacity': this.opacity as never, 'raster-opacity-transition': { duration: 0 }, 'raster-fade-duration': 0 },
      },
      SLOT.shadow,
    );
  }

  private fetchBitmap(z: number, x: number, y: number): Promise<ImageBitmap | null> {
    const key = `${z}/${x}/${y}`;
    const hit = this.bitmaps.get(key);
    if (hit) {
      this.bitmaps.delete(key);
      this.bitmaps.set(key, hit);
      return hit;
    }
    const url = DEM_TILES.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
    const p = fetch(url, { signal: AbortSignal.timeout(12000) })
      .then((r) => (r.ok ? r.blob() : null))
      .then((blob) => (blob ? createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }) : null))
      .catch(() => null)
      .then((bmp) => {
        // Never poison the cache with a transient failure.
        if (!bmp && this.bitmaps.get(key) === p) this.bitmaps.delete(key);
        return bmp;
      });
    this.bitmaps.set(key, p);
    if (this.bitmaps.size > BITMAP_CACHE_LIMIT) {
      const oldestKey = this.bitmaps.keys().next().value!;
      this.bitmaps.delete(oldestKey);
    }
    return p;
  }
}
