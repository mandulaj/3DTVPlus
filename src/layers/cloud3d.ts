// 3D altitude-sliced WebGL cloud deck & vertical cloud profile helpers (Open-Meteo pressure levels).
// Renders depth-tested cloud layers directly inside MapLibre's 3D WebGL pass so mountain peaks
// naturally poke through low stratus / Nebelmeer and valley fog sits below the ridges.
import * as maplibregl from 'maplibre-gl';

export interface CloudLevelSpec {
  readonly hpa: number;
  readonly altM: number;
  readonly label: string;
  readonly thicknessM: number;
}

/** Standard pressure levels (~540 m to ~9.2 km AMSL) matching Windy's vertical cloud cross-section. */
export const CLOUD_LEVELS: readonly CloudLevelSpec[] = [
  { hpa: 950, altM: 540, label: '500 m', thicknessM: 220 },
  { hpa: 925, altM: 760, label: '750 m', thicknessM: 220 },
  { hpa: 900, altM: 990, label: '1 km', thicknessM: 280 },
  { hpa: 850, altM: 1460, label: '1.5 km', thicknessM: 420 },
  { hpa: 800, altM: 1950, label: '2 km', thicknessM: 520 },
  { hpa: 700, altM: 3010, label: '3 km', thicknessM: 820 },
  { hpa: 600, altM: 4200, label: '4.2 km', thicknessM: 960 },
  { hpa: 500, altM: 5570, label: '5.6 km', thicknessM: 1150 },
  { hpa: 400, altM: 7180, label: '7.2 km', thicknessM: 1350 },
  { hpa: 300, altM: 9160, label: '9.2 km', thicknessM: 1500 },
] as const;

/**
 * Compact 6-level pressure set (~760 m to ~9.2 km) that stays well inside Open-Meteo's free-tier
 * weighted call budget; `resolveCloudProfile()` smoothly interpolates the remaining levels.
 */
export const CLOUD_HOURLY_FIELDS: readonly string[] = [
  'cloud_cover_925hPa',
  'cloud_cover_850hPa',
  'cloud_cover_700hPa',
  'cloud_cover_600hPa',
  'cloud_cover_500hPa',
  'cloud_cover_300hPa',
];

/**
 * Resolves a complete vertical cloud cover profile (`0..100` for each entry in `CLOUD_LEVELS`)
 * at `hourIdx` from an Open-Meteo `hourly` object.
 * - Uses direct `cloud_cover_{hpa}hPa` values where present.
 * - Linearly interpolates intermediate levels if a model omits some levels (e.g. ECMWF IFS).
 * - Falls back to `cloud_cover_low` / `mid` / `high` / `cloud_cover` if pressure levels are unavailable.
 */
export function resolveCloudProfile(hourly: Record<string, (number | null)[] | undefined> | undefined, hourIdx: number): number[] {
  const n = CLOUD_LEVELS.length;
  const raw = new Array<number>(n).fill(NaN);
  let validCount = 0;

  if (hourly) {
    for (let i = 0; i < n; i++) {
      const v = hourly[`cloud_cover_${CLOUD_LEVELS[i].hpa}hPa`]?.[hourIdx];
      if (typeof v === 'number' && Number.isFinite(v)) {
        raw[i] = Math.max(0, Math.min(100, v));
        validCount++;
      }
    }
  }

  if (validCount > 0) {
    // Interpolate any missing intermediate levels from nearest valid neighbors.
    if (validCount < n) {
      for (let i = 0; i < n; i++) {
        if (Number.isFinite(raw[i])) continue;
        let lo = i - 1;
        while (lo >= 0 && !Number.isFinite(raw[lo])) lo--;
        let hi = i + 1;
        while (hi < n && !Number.isFinite(raw[hi])) hi++;
        if (lo >= 0 && hi < n) {
          const span = CLOUD_LEVELS[hi].altM - CLOUD_LEVELS[lo].altM;
          const t = span > 0 ? (CLOUD_LEVELS[i].altM - CLOUD_LEVELS[lo].altM) / span : 0.5;
          raw[i] = raw[lo] + (raw[hi] - raw[lo]) * t;
        } else if (lo >= 0) {
          raw[i] = raw[lo];
        } else if (hi < n) {
          raw[i] = raw[hi];
        } else {
          raw[i] = 0;
        }
      }
    }
    return raw;
  }

  // Fallback when pressure-level cloud fields are not returned by a model.
  const pick = (key: string) => {
    const v = hourly?.[key]?.[hourIdx];
    return typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : NaN;
  };
  const low = pick('cloud_cover_low');
  const mid = pick('cloud_cover_mid');
  const high = pick('cloud_cover_high');
  const total = pick('cloud_cover');
  const hasBands = Number.isFinite(low) || Number.isFinite(mid) || Number.isFinite(high);

  return CLOUD_LEVELS.map((l) => {
    if (hasBands) {
      if (l.altM <= 2500) return Number.isFinite(low) ? low : 0;
      if (l.altM <= 6000) return Number.isFinite(mid) ? mid : 0;
      return Number.isFinite(high) ? high : 0;
    }
    if (Number.isFinite(total)) {
      // Concentrate generic total cloud cover around typical alpine cloud altitudes (1.5–4.5 km).
      return l.altM >= 1400 && l.altM <= 4500 ? total : total * 0.25;
    }
    return 0;
  });
}

/**
 * Estimates lifting condensation level (cloud base) in metres AMSL from 2 m temperature & dew point.
 * Returns null if inputs are missing.
 */
export function estimateCloudBaseM(tempC: number | null | undefined, dewPointC: number | null | undefined, groundEleM: number): number | null {
  if (typeof tempC !== 'number' || typeof dewPointC !== 'number' || !Number.isFinite(tempC) || !Number.isFinite(dewPointC)) {
    return null;
  }
  const agl = Math.max(0, 125 * (tempC - dewPointC));
  return Math.round(groundEleM + agl);
}

/**
 * Sorts slice indices back-to-front relative to the camera's altitude so transparent cloud layers
 * composite accurately whether looking down onto a sea of clouds or up from a valley.
 */
export function sortSlicesBackToFront(altitudesM: readonly number[], cameraAltM: number): number[] {
  const below: number[] = [];
  const above: number[] = [];
  for (let i = 0; i < altitudesM.length; i++) {
    if (altitudesM[i] <= cameraAltM) below.push(i);
    else above.push(i);
  }
  // Below camera: furthest (lowest) first -> closest (highest) last.
  below.sort((a, b) => altitudesM[a] - altitudesM[b]);
  // Above camera: furthest (highest) first -> closest (lowest) last.
  above.sort((a, b) => altitudesM[b] - altitudesM[a]);
  // Draw far-above slices before closer below slices if both exist; both sets are monotonic toward camera.
  return [...above, ...below];
}

export interface Cloud3DVolume {
  bounds: [west: number, south: number, east: number, north: number];
  gridSize: number;
  /** One flat `gridSize * gridSize` array (row-major north→south, west→east, 0..100) per level in `CLOUD_LEVELS`. */
  levels: Float32Array[];
}

const LAYER_ID = 'meteo-clouds-3d';
const SUB_OFFSETS = [-0.35, 0, 0.35]; // 3 volumetric sub-slices per pressure level
const MESH_SEG = 16; // 16×16 subdivided grid so cloud decks curve cleanly in globe projection

function buildVertShader(prelude: string, define: string): string {
  return `#version 300 es
${define}
${prelude}
in vec2 a_uv;
out vec2 v_uv;
uniform vec2 u_mercMin;
uniform vec2 u_mercMax;
uniform float u_altM;
uniform float u_meterUnit;
void main() {
  v_uv = a_uv;
  vec2 merc = mix(u_mercMin, u_mercMax, a_uv);
  #ifdef GLOBE
    vec3 spherePos = projectToSphere(merc, merc);
    vec4 globePos = u_projection_matrix * vec4(spherePos * (1.0 + u_altM / 6371008.0), 1.0);
    vec4 mercPos = u_projection_fallback_matrix * vec4(merc, u_altM * u_meterUnit, 1.0);
    gl_Position = mix(mercPos, globePos, u_projection_transition);
  #else
    gl_Position = u_projection_matrix * vec4(merc, u_altM * u_meterUnit, 1.0);
  #endif
}
`;
}

const FRAG = `#version 300 es
precision mediump float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_tex;
uniform float u_gridSize;
uniform float u_levelFrac;   // 0 (low) .. 1 (high)
uniform float u_subShade;    // 0 (bottom) .. 1 (top of slice)
uniform float u_sliceWeight;
uniform float u_opacity;
uniform float u_seed;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.55;
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p = p * 2.07 + vec2(13.1, 7.7);
    a *= 0.5;
  }
  return v;
}

void main() {
  // Map [0,1] UV to texel centers of the gridSize x gridSize texture for exact bilinear edges.
  vec2 texUv = (v_uv * (u_gridSize - 1.0) + 0.5) / u_gridSize;
  float cover = texture(u_tex, texUv).r;
  if (cover < 0.04) discard;

  // Softly fade out near the outer edge of the fetched bounding box so no hard square border appears.
  float edge = min(min(v_uv.x, 1.0 - v_uv.x), min(v_uv.y, 1.0 - v_uv.y));
  float edgeFade = smoothstep(0.0, 0.14, edge);

  // Organic procedural cloud structure, finer at higher altitudes.
  float scale = mix(7.5, 13.0, u_levelFrac);
  float n = fbm(v_uv * scale + vec2(u_seed * 3.7, u_seed * 2.3));
  float wisps = smoothstep(0.10, 0.72, cover * 1.25 + (n - 0.45) * 0.48);
  float a = clamp(wisps * pow(cover, 0.75) * edgeFade * u_sliceWeight * u_opacity, 0.0, 0.92);
  if (a < 0.008) discard;

  // Physically-inspired vertical shading: crisp white sunlit tops, distinct cool slate undersides so clouds read clearly over snow.
  vec3 baseCol = mix(vec3(0.40, 0.48, 0.60), vec3(0.76, 0.83, 0.92), u_levelFrac);
  vec3 topCol  = mix(vec3(0.94, 0.96, 0.99), vec3(1.00, 1.00, 1.00), u_levelFrac);
  vec3 col = mix(baseCol, topCol, clamp(u_subShade * 0.75 + n * 0.25, 0.0, 1.0));
  col *= mix(1.0, 0.82, cover * (1.0 - u_subShade));

  fragColor = vec4(col * a, a);
}
`;

interface CloudProgram {
  program: WebGLProgram;
  aUv: number;
  uProjMatrix: WebGLUniformLocation | null;
  uProjFallback: WebGLUniformLocation | null;
  uProjTileMerc: WebGLUniformLocation | null;
  uProjClip: WebGLUniformLocation | null;
  uProjTrans: WebGLUniformLocation | null;
  uMercMin: WebGLUniformLocation | null;
  uMercMax: WebGLUniformLocation | null;
  uAltM: WebGLUniformLocation | null;
  uMeterUnit: WebGLUniformLocation | null;
  uTex: WebGLUniformLocation | null;
  uGridSize: WebGLUniformLocation | null;
  uLevelFrac: WebGLUniformLocation | null;
  uSubShade: WebGLUniformLocation | null;
  uSliceWeight: WebGLUniformLocation | null;
  uOpacity: WebGLUniformLocation | null;
  uSeed: WebGLUniformLocation | null;
}

export class Cloud3DLayer {
  private visible = false;
  private opacity = 0.7;
  private volume: Cloud3DVolume | null = null;
  private dirty = false;
  private added = false;

  private programs = new Map<string, CloudProgram>();
  private vao: WebGLVertexArrayObject | null = null;
  private vbo: WebGLBuffer | null = null;
  private ibo: WebGLBuffer | null = null;
  private indexCount = 0;
  private textures: WebGLTexture[] = [];

  constructor(private map: maplibregl.Map) {}

  setVolume(volume: Cloud3DVolume | null): void {
    this.volume = volume;
    this.dirty = true;
    if (volume && this.visible) this.ensureLayer();
    this.map.triggerRepaint();
  }

  setVisible(on: boolean): void {
    this.visible = on;
    if (on && this.volume) this.ensureLayer();
    this.map.triggerRepaint();
  }

  setOpacity(opacity: number): void {
    this.opacity = Math.max(0.05, Math.min(1, opacity));
    if (this.visible) this.map.triggerRepaint();
  }

  private getProgram(gl: WebGL2RenderingContext, shaderData: { variantName: string; vertexShaderPrelude: string; define: string }): CloudProgram | null {
    const hit = this.programs.get(shaderData.variantName);
    if (hit) return hit;
    const vs = gl.createShader(gl.VERTEX_SHADER)!;
    gl.shaderSource(vs, buildVertShader(shaderData.vertexShaderPrelude, shaderData.define));
    gl.compileShader(vs);
    if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) {
      console.warn('[cloud3d] vertex shader error:', gl.getShaderInfoLog(vs));
      gl.deleteShader(vs);
      return null;
    }
    const fs = gl.createShader(gl.FRAGMENT_SHADER)!;
    gl.shaderSource(fs, FRAG);
    gl.compileShader(fs);
    if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
      console.warn('[cloud3d] fragment shader error:', gl.getShaderInfoLog(fs));
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      return null;
    }
    const program = gl.createProgram()!;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.warn('[cloud3d] link error:', gl.getProgramInfoLog(program));
      gl.deleteProgram(program);
      return null;
    }
    const entry: CloudProgram = {
      program,
      aUv: gl.getAttribLocation(program, 'a_uv'),
      uProjMatrix: gl.getUniformLocation(program, 'u_projection_matrix'),
      uProjFallback: gl.getUniformLocation(program, 'u_projection_fallback_matrix'),
      uProjTileMerc: gl.getUniformLocation(program, 'u_projection_tile_mercator_coords'),
      uProjClip: gl.getUniformLocation(program, 'u_projection_clipping_plane'),
      uProjTrans: gl.getUniformLocation(program, 'u_projection_transition'),
      uMercMin: gl.getUniformLocation(program, 'u_mercMin'),
      uMercMax: gl.getUniformLocation(program, 'u_mercMax'),
      uAltM: gl.getUniformLocation(program, 'u_altM'),
      uMeterUnit: gl.getUniformLocation(program, 'u_meterUnit'),
      uTex: gl.getUniformLocation(program, 'u_tex'),
      uGridSize: gl.getUniformLocation(program, 'u_gridSize'),
      uLevelFrac: gl.getUniformLocation(program, 'u_levelFrac'),
      uSubShade: gl.getUniformLocation(program, 'u_subShade'),
      uSliceWeight: gl.getUniformLocation(program, 'u_sliceWeight'),
      uOpacity: gl.getUniformLocation(program, 'u_opacity'),
      uSeed: gl.getUniformLocation(program, 'u_seed'),
    };
    this.programs.set(shaderData.variantName, entry);
    return entry;
  }

  private ensureLayer(): void {
    if (this.added && this.map.getLayer(LAYER_ID)) return;
    this.added = true;
    const layer: maplibregl.CustomLayerInterface = {
      id: LAYER_ID,
      type: 'custom',
      renderingMode: '3d',
      onAdd: (_map, gl) => {
        // Subdivided UV grid [0,1]^2 for smooth curvature on globe projection.
        const verts: number[] = [];
        const indices: number[] = [];
        for (let r = 0; r <= MESH_SEG; r++) {
          for (let c = 0; c <= MESH_SEG; c++) {
            verts.push(c / MESH_SEG, r / MESH_SEG);
          }
        }
        const stride = MESH_SEG + 1;
        for (let r = 0; r < MESH_SEG; r++) {
          for (let c = 0; c < MESH_SEG; c++) {
            const i = r * stride + c;
            indices.push(i, i + 1, i + stride, i + 1, i + stride + 1, i + stride);
          }
        }
        this.vao = gl.createVertexArray();
        const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING);
        gl.bindVertexArray(this.vao);

        this.vbo = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);

        this.ibo = gl.createBuffer();
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW);
        this.indexCount = indices.length;

        gl.bindVertexArray(prevVao);

        this.textures = CLOUD_LEVELS.map(() => {
          const tex = gl.createTexture()!;
          gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          return tex;
        });
        this.dirty = true;
      },
      render: (gl, options) => {
        if (!this.visible || !this.volume || !this.vbo || !this.ibo) return;
        const prog = this.getProgram(gl, options.shaderData);
        if (!prog) return;
        if (this.dirty) this.uploadTextures(gl);

        const vol = this.volume;
        const [west, south, east, north] = vol.bounds;
        const nw = maplibregl.MercatorCoordinate.fromLngLat([west, north], 0);
        const se = maplibregl.MercatorCoordinate.fromLngLat([east, south], 0);
        const meterUnit = maplibregl.MercatorCoordinate.fromLngLat([(west + east) * 0.5, (south + north) * 0.5], 0).meterInMercatorCoordinateUnits();
        const exag = this.map.getTerrain()?.exaggeration ?? 1;
        const center = this.map.getCenter();
        const groundEle = this.map.queryTerrainElevation(center) ?? 0;
        const mpp = (156543.03392 * Math.cos((center.lat * Math.PI) / 180)) / Math.pow(2, this.map.getZoom());
        const hPx = this.map.getCanvas().clientHeight || 800;
        const fovRad = (this.map.getVerticalFieldOfView() * Math.PI) / 180;
        const camDistM = (hPx * mpp) / (2 * Math.tan(fovRad / 2));
        const camAltM = groundEle + camDistM * Math.cos((this.map.getPitch() * Math.PI) / 180);

        const slices: { levelIdx: number; subIdx: number; altM: number }[] = [];
        for (let i = 0; i < CLOUD_LEVELS.length; i++) {
          const lvl = CLOUD_LEVELS[i];
          const arr = vol.levels[i];
          if (!arr) continue;
          let maxVal = 0;
          for (let k = 0; k < arr.length; k++) if (arr[k] > maxVal) maxVal = arr[k];
          if (maxVal < 4) continue;
          for (let s = 0; s < SUB_OFFSETS.length; s++) {
            slices.push({ levelIdx: i, subIdx: s, altM: lvl.altM + SUB_OFFSETS[s] * lvl.thicknessM });
          }
        }
        if (!slices.length) return;

        const order = sortSlicesBackToFront(
          slices.map((s) => s.altM),
          camAltM,
        );

        const prevDepthTest = gl.isEnabled(gl.DEPTH_TEST);
        const prevDepthMask = gl.getParameter(gl.DEPTH_WRITEMASK);
        const prevDepthFunc = gl.getParameter(gl.DEPTH_FUNC);
        const prevBlend = gl.isEnabled(gl.BLEND);
        const prevCull = gl.isEnabled(gl.CULL_FACE);
        const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING);

        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LEQUAL);
        gl.depthMask(false);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.disable(gl.CULL_FACE);

        gl.useProgram(prog.program);
        gl.bindVertexArray(this.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
        gl.enableVertexAttribArray(prog.aUv);
        gl.vertexAttribPointer(prog.aUv, 2, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo);

        const pd = options.defaultProjectionData;
        if (prog.uProjMatrix) gl.uniformMatrix4fv(prog.uProjMatrix, false, pd.mainMatrix as Float32List);
        if (prog.uProjFallback) gl.uniformMatrix4fv(prog.uProjFallback, false, pd.fallbackMatrix as Float32List);
        if (prog.uProjTileMerc) gl.uniform4fv(prog.uProjTileMerc, pd.tileMercatorCoords);
        if (prog.uProjClip) gl.uniform4fv(prog.uProjClip, pd.clippingPlane);
        if (prog.uProjTrans) gl.uniform1f(prog.uProjTrans, pd.projectionTransition);

        gl.uniform2f(prog.uMercMin, nw.x, nw.y);
        gl.uniform2f(prog.uMercMax, se.x, se.y);
        if (prog.uMeterUnit) gl.uniform1f(prog.uMeterUnit, meterUnit);
        gl.uniform1f(prog.uGridSize, vol.gridSize);
        gl.uniform1f(prog.uOpacity, this.opacity);
        gl.uniform1i(prog.uTex, 0);
        gl.activeTexture(gl.TEXTURE0);

        const sliceWeight = 0.62;
        for (const idx of order) {
          const slice = slices[idx];
          const tex = this.textures[slice.levelIdx];
          if (!tex) continue;
          gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.uniform1f(prog.uAltM, slice.altM * exag);
          gl.uniform1f(prog.uLevelFrac, slice.levelIdx / Math.max(1, CLOUD_LEVELS.length - 1));
          gl.uniform1f(prog.uSubShade, slice.subIdx / Math.max(1, SUB_OFFSETS.length - 1));
          gl.uniform1f(prog.uSliceWeight, sliceWeight);
          gl.uniform1f(prog.uSeed, slice.levelIdx * 1.7 + slice.subIdx * 0.31);
          gl.drawElements(gl.TRIANGLES, this.indexCount, gl.UNSIGNED_SHORT, 0);
        }

        gl.bindVertexArray(prevVao);
        gl.depthMask(prevDepthMask);
        gl.depthFunc(prevDepthFunc);
        if (!prevDepthTest) gl.disable(gl.DEPTH_TEST);
        if (!prevBlend) gl.disable(gl.BLEND);
        if (prevCull) gl.enable(gl.CULL_FACE);
      },
      onRemove: (_map, gl) => {
        for (const p of this.programs.values()) gl.deleteProgram(p.program);
        this.programs.clear();
        if (this.vao) gl.deleteVertexArray(this.vao);
        if (this.vbo) gl.deleteBuffer(this.vbo);
        if (this.ibo) gl.deleteBuffer(this.ibo);
        for (const t of this.textures) gl.deleteTexture(t);
        this.textures = [];
        this.vao = null;
        this.vbo = null;
        this.ibo = null;
        this.added = false;
      },
    };
    this.map.addLayer(layer);
  }

  private uploadTextures(gl: WebGLRenderingContext | WebGL2RenderingContext): void {
    const vol = this.volume;
    if (!vol) return;
    const size = vol.gridSize;
    const rgba = new Uint8Array(size * size * 4);
    for (let i = 0; i < CLOUD_LEVELS.length; i++) {
      const tex = this.textures[i];
      const arr = vol.levels[i];
      if (!tex || !arr) continue;
      for (let k = 0; k < size * size; k++) {
        const v = Math.max(0, Math.min(255, Math.round((arr[k] / 100) * 255)));
        rgba[k * 4] = v;
        rgba[k * 4 + 1] = v;
        rgba[k * 4 + 2] = v;
        rgba[k * 4 + 3] = 255;
      }
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
    }
    this.dirty = false;
  }
}
