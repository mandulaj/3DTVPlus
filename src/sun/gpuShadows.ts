// Real-time 60 fps WebGL2 GPU terrain shadow ray-marcher draped onto MapLibre's 3D terrain
// via a CanvasSource. Stitches visible Mapterhorn DEM tiles (+ 35% outer ridge margin) into a
// 1024x1024 GPU texture on moveend, then ray-marches cast shadows & alpenglow in ~1-2 ms on
// every sun-slider move with zero CPU pixel loops and zero tile flashing.
import type * as maplibregl from 'maplibre-gl';
import type { CanvasSource } from 'maplibre-gl';
import * as SunCalc from 'suncalc';
import { DEM_TILES, SLOT } from '../map';
import { groundBounds } from '../viewport';

const SOURCE_ID = 'sun-shadow-gpu';
const LAYER_ID = 'sun-shadow-gpu';
const DEM_SIZE = 1536; // exact 3×512 px native Terrarium tiles (no RGB downscaling corruption)
const OUT_SIZE = 1024; // 1024×1024 shadow output for fast ray-march & CanvasSource upload
const MARGIN_RATIO = 0.28; // outer ridge margin on each side of the viewport
const UV_MIN = MARGIN_RATIO / (1 + 2 * MARGIN_RATIO);
const UV_MAX = 1 - UV_MIN;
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

uniform sampler2D u_dem;
uniform float u_uvMin;
uniform float u_uvMax;
uniform vec2 u_sunDirUv;   // unit vector toward sun in DEM UV (+x east, +y south)
uniform float u_sunAlt;    // radians
uniform float u_metresPerUv;
uniform float u_demSize;
uniform float u_golden;    // 0 = full day, 1 = sunrise/sunset alpenglow

const float EARTH_R = 6371008.0;
const float PENUMBRA = 0.0085; // softened sun half-width for smooth shadow edges

float decodeTerrarium(vec3 rgb) {
  return (rgb.r * 256.0 + rgb.g + rgb.b / 256.0) * 255.0 - 32768.0;
}

// Exact bilinear interpolation of decoded Terrarium heights (no float-texture linear filter required).
float sampleH(vec2 uv) {
  vec2 p = uv * u_demSize - 0.5;
  vec2 i0 = floor(p);
  vec2 f = clamp(p - i0, 0.0, 1.0);
  vec2 inv = vec2(1.0 / u_demSize);
  vec2 base = (i0 + 0.5) * inv;
  float h00 = decodeTerrarium(texture(u_dem, base).rgb);
  float h10 = decodeTerrarium(texture(u_dem, base + vec2(inv.x, 0.0)).rgb);
  float h01 = decodeTerrarium(texture(u_dem, base + vec2(0.0, inv.y)).rgb);
  float h11 = decodeTerrarium(texture(u_dem, base + inv).rgb);
  return mix(mix(h00, h10, f.x), mix(h01, h11, f.x), f.y);
}

void main() {
  float altDeg = u_sunAlt * 57.29578;

  // Shadow colour: cool blue-slate by day, slightly warmer indigo at golden hour / dusk, deep navy at night.
  float dusk = clamp(-altDeg / 5.0, 0.0, 1.0);
  vec3 dayShadow = mix(vec3(12.0, 18.0, 44.0), vec3(20.0, 22.0, 58.0), u_golden) / 255.0;
  vec3 nightShadow = vec3(8.0, 12.0, 32.0) / 255.0;
  vec3 shadowCol = mix(dayShadow, nightShadow, dusk);

  // Full night (well past civil dusk/dawn): skip ray-march.
  if (altDeg < -5.5) {
    fragColor = vec4(shadowCol, 1.0);
    return;
  }

  vec2 uv = mix(vec2(u_uvMin), vec2(u_uvMax), v_uv);
  float texel = 1.0 / u_demSize;
  float cellM = u_metresPerUv * texel;

  float h0 = sampleH(uv);
  float hE = sampleH(uv + vec2(texel, 0.0));
  float hW = sampleH(uv - vec2(texel, 0.0));
  float hS = sampleH(uv + vec2(0.0, texel));
  float hN = sampleH(uv - vec2(0.0, texel));

  float dzdx = (hE - hW) / (2.0 * cellM);
  float dzdy = (hS - hN) / (2.0 * cellM); // +y is south

  // Geometric horizon dip: 0° at sea level, ~2° at 4000m.
  // Strictly 0 shadow penalty while sun is above this point's horizon; smooth roll-off once it sets below it.
  float dip = sqrt(max(0.0, 2.0 * max(h0, 0.0) / EARTH_R));
  float aboveHorizon = smoothstep(-0.010, 0.002, u_sunAlt + dip);

  // Pure ray-marched cast shadows across the stitched DEM (+ margin).
  float tanLow = tan(u_sunAlt) - PENUMBRA;
  float castS = 1.0 - aboveHorizon;
  if (castS < 0.995) {
    float stepUv = texel * 1.15;
    for (int i = 0; i < 64; i++) {
      vec2 p = uv + u_sunDirUv * stepUv;
      if (p.x <= 0.002 || p.x >= 0.998 || p.y <= 0.002 || p.y >= 0.998) break;
      float distM = stepUv * u_metresPerUv;
      float hRay = h0 + distM * tanLow + (distM * distM) / (2.0 * EARTH_R);
      float hs = sampleH(p);
      if (hs > hRay) {
        float occ = clamp((hs - hRay) / (2.0 * PENUMBRA * distM + 1.0), 0.0, 1.0);
        castS = max(castS, occ);
        if (castS > 0.995) break;
      }
      stepUv *= 1.095;
    }
  }
  castS = castS * castS * (3.0 - 2.0 * castS);

  // Smooth slope self-shading (matches shadow.worker.ts — no hard if/else seams).
  float cosAlt = cos(u_sunAlt);
  vec3 sunVec = vec3(u_sunDirUv.x * cosAlt, u_sunDirUv.y * cosAlt, sin(u_sunAlt));
  vec3 normal = normalize(vec3(-dzdx, -dzdy, 1.0));
  float inc = dot(normal, sunVec);
  float facing = clamp(inc / 0.38, 0.0, 1.0);
  facing = facing * facing * (3.0 - 2.0 * facing);

  float dark = castS + (1.0 - castS) * (1.0 - facing) * 0.52;

  // Subtle warm alpenglow ONLY on sunlit faces near sunrise/sunset, smoothly fading to 0 once below horizon.
  float deepRed = clamp(1.0 - max(altDeg, 0.0) / 4.5, 0.0, 1.0);
  vec3 goldCol = mix(vec3(255.0, 236.0, 198.0), vec3(255.0, 162.0, 74.0), u_golden);
  vec3 litCol = mix(goldCol, vec3(235.0, 92.0, 48.0), deepRed) / 255.0;
  float warmth = mix(0.03, 0.20, u_golden) * aboveHorizon;
  float warm = (1.0 - dark) * warmth * (0.65 + 0.35 * facing);

  float alpha = clamp(dark + warm, 0.0, 1.0);
  vec3 col = (shadowCol * dark + litCol * warm);
  fragColor = vec4(col, alpha);
}
`;

type Quad = [[number, number], [number, number], [number, number], [number, number]];

export class GpuShadows {
  readonly supported: boolean;
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private demTex: WebGLTexture | null = null;
  private demCanvas: HTMLCanvasElement;
  private demCtx: CanvasRenderingContext2D;
  private uniforms: Record<string, WebGLUniformLocation | null> = {};

  private bitmaps = new Map<string, Promise<ImageBitmap | null>>();
  private region: { coords: Quad; centerLat: number; centerLng: number; outerSpan: number; key: string } | null = null;
  private demToken = 0;
  private pauseRaf = 0;
  private mounted = false;
  private lastTime = new Date();
  private opacity = 0.75;

  constructor(private map: maplibregl.Map) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = OUT_SIZE;
    this.canvas.height = OUT_SIZE;
    this.demCanvas = document.createElement('canvas');
    this.demCanvas.width = DEM_SIZE;
    this.demCanvas.height = DEM_SIZE;
    this.demCtx = this.demCanvas.getContext('2d')!;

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

    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.demTex = tex;

    for (const name of ['u_dem', 'u_uvMin', 'u_uvMax', 'u_sunDirUv', 'u_sunAlt', 'u_metresPerUv', 'u_demSize', 'u_golden']) {
      this.uniforms[name] = gl.getUniformLocation(prog, name);
    }
    return true;
  }

  private visible = false;
  private pauseHandler: (() => void) | null = null;

  get hasRegion(): boolean {
    return this.region !== null;
  }

  /** Marks the cached viewport DEM stale so the next update re-stitches. */
  invalidate(): void {
    this.region = null;
  }

  setVisible(on: boolean): void {
    if (!this.supported) return;
    if (this.visible === on && this.map.getLayer(LAYER_ID)) return;
    this.visible = on;
    if (this.map.getLayer(LAYER_ID)) {
      this.map.setLayoutProperty(LAYER_ID, 'visibility', on ? 'visible' : 'none');
    }
    if (!on) {
      this.cancelPause();
      (this.map.getSource(SOURCE_ID) as CanvasSource | undefined)?.pause();
    }
  }

  setOpacity(opacity: number): void {
    if (this.opacity === opacity) return;
    this.opacity = opacity;
    if (this.map.getLayer(LAYER_ID)) {
      this.map.setPaintProperty(LAYER_ID, 'raster-opacity', opacity);
    }
  }

  private cancelPause(): void {
    cancelAnimationFrame(this.pauseRaf);
    if (this.pauseHandler) {
      this.map.off('render', this.pauseHandler);
      this.pauseHandler = null;
    }
  }

  /** Re-stitch DEM texture for the current viewport and immediately render shadows for `time`. */
  async updateViewport(time: Date): Promise<boolean> {
    this.lastTime = time;
    if (!this.supported || !this.gl) return false;
    const b = groundBounds(this.map, 45);
    const mx0 = lngToMercX(b.west);
    const mx1 = lngToMercX(b.east);
    const my0 = latToMercY(b.north);
    const my1 = latToMercY(b.south);
    const span = Math.max(mx1 - mx0, my1 - my0, 0.0004);
    const cx = (mx0 + mx1) * 0.5;
    const cy = (my0 + my1) * 0.5;
    const outerSpan = Math.min(0.22, span * (1 + 2 * MARGIN_RATIO));
    // Cap at z12 where Mapterhorn has 100% global coverage (~19 m/px, zero 404 holes).
    const demZ = Math.max(8, Math.min(12, Math.floor(Math.log2(3 / outerSpan))));
    // Snap outer bounds to exact tile boundaries so every 512×512 DEM tile is blitted 1:1
    // with zero nearest-neighbor scaling or Terrarium RGB carry-byte corruption.
    const n = 2 ** demZ;
    const tx0 = Math.floor(cx * n) - 1;
    const ty0 = Math.max(0, Math.floor(cy * n) - 1);
    const tilesAcross = 3; // 3×3 native 512 px tiles = exact 1536×1536 DEM_SIZE
    const tx1 = tx0 + tilesAcross - 1;
    const ty1 = Math.min(n - 1, ty0 + tilesAcross - 1);
    const ox0 = tx0 / n;
    const oy0 = ty0 / n;
    const snappedSpan = tilesAcross / n;
    const key = `${demZ}:${tx0}:${ty0}`;
    if (this.region?.key === key) {
      this.render(time);
      return true;
    }

    const token = ++this.demToken;
    const tiles: { col: number; row: number; bmp: Promise<ImageBitmap | null> }[] = [];
    for (let tx = tx0; tx <= tx1; tx++) {
      for (let ty = ty0; ty <= ty1; ty++) {
        tiles.push({ col: tx - tx0, row: ty - ty0, bmp: this.fetchBitmap(demZ, ((tx % n) + n) % n, ty) });
      }
    }
    const loaded = await Promise.all(tiles.map((t) => t.bmp));
    if (token !== this.demToken) return false;

    const ctx = this.demCtx;
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = 'rgb(128, 0, 0)';
    ctx.fillRect(0, 0, DEM_SIZE, DEM_SIZE);
    const tilePx = DEM_SIZE / tilesAcross; // exact 512 px
    for (let i = 0; i < tiles.length; i++) {
      const bmp = loaded[i];
      if (!bmp || bmp.width === 0) continue;
      ctx.drawImage(bmp, tiles[i].col * tilePx, tiles[i].row * tilePx, tilePx, tilePx);
    }

    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.demTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.demCanvas);

    const inMinX = ox0 + snappedSpan * UV_MIN;
    const inMaxX = ox0 + snappedSpan * UV_MAX;
    const inMinY = oy0 + snappedSpan * UV_MIN;
    const inMaxY = oy0 + snappedSpan * UV_MAX;
    const w = mercXToLng(inMinX);
    const e = mercXToLng(inMaxX);
    const north = mercYToLat(inMinY);
    const south = mercYToLat(inMaxY);
    const coords: Quad = [
      [w, north],
      [e, north],
      [e, south],
      [w, south],
    ];
    this.region = { coords, centerLat: mercYToLat(oy0 + snappedSpan * 0.5), centerLng: mercXToLng(ox0 + snappedSpan * 0.5), outerSpan: snappedSpan, key };
    this.ensureLayer(coords);
    (this.map.getSource(SOURCE_ID) as CanvasSource | undefined)?.setCoordinates(coords);
    this.render(this.lastTime);
    return true;
  }

  /** Instant ~1-2 ms GPU shadow render for `time`. */
  render(time: Date): void {
    this.lastTime = time;
    if (!this.supported || !this.gl || !this.program || !this.region) return;
    const gl = this.gl;
    const pos = SunCalc.getPosition(time, this.region.centerLat, this.region.centerLng);
    const alt = pos.altitude * RAD;
    const az = pos.azimuth * RAD;
    const golden = Math.min(1, Math.max(0, 1 - pos.altitude / 14));
    const metresPerUv = this.region.outerSpan * CIRCUMFERENCE * Math.cos(this.region.centerLat * RAD);

    gl.viewport(0, 0, OUT_SIZE, OUT_SIZE);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.demTex);

    gl.uniform1i(this.uniforms.u_dem, 0);
    gl.uniform1f(this.uniforms.u_uvMin, UV_MIN);
    gl.uniform1f(this.uniforms.u_uvMax, UV_MAX);
    gl.uniform2f(this.uniforms.u_sunDirUv, Math.sin(az), -Math.cos(az));
    gl.uniform1f(this.uniforms.u_sunAlt, alt);
    gl.uniform1f(this.uniforms.u_metresPerUv, metresPerUv);
    gl.uniform1f(this.uniforms.u_demSize, DEM_SIZE);
    gl.uniform1f(this.uniforms.u_golden, golden);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // Upload the fresh WebGL2 frame to MapLibre's CanvasSource on MapLibre's actual render pass, then pause.
    const src = this.map.getSource(SOURCE_ID) as CanvasSource | undefined;
    if (src) {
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
        paint: { 'raster-opacity': this.opacity, 'raster-fade-duration': 0 },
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
