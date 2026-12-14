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

export interface CloudSliceSpec {
  /** West/start endpoint `[lng, lat]` of the vertical slice plane. */
  a: [number, number];
  /** East/end endpoint `[lng, lat]` of the vertical slice plane. */
  b: [number, number];
  /** Top altitude of the vertical slice curtain in metres AMSL. */
  maxAltM: number;
  /** Clip horizontal cloud layers on one side of the slice plane (`-1` or `+1`), or `0` to show all clouds. */
  clipSide: -1 | 0 | 1;
  /** Pre-rendered 2D cross-section RGBA texture (`width × height`, row 0 = bottom 0 m, row H-1 = top maxAltM). */
  crossSection: { width: number; height: number; rgba: Uint8Array } | null;
}

/**
 * Bilinearly samples a `Cloud3DVolume` at `(lng, lat, altM)` and returns cloud cover in `0..100`.
 * Returns `0` outside the volume bounds.
 */
export function sampleCloudVolume(vol: Cloud3DVolume, lng: number, lat: number, altM: number): number {
  const [west, south, east, north] = vol.bounds;
  if (lng < west || lng > east || lat < south || lat > north) return 0;
  const u = east > west ? (lng - west) / (east - west) : 0.5;
  const v = north > south ? (north - lat) / (north - south) : 0.5;
  const g = vol.gridSize;
  const fx = Math.max(0, Math.min(g - 1, u * (g - 1)));
  const fy = Math.max(0, Math.min(g - 1, v * (g - 1)));
  const c0 = Math.min(g - 2, Math.floor(fx));
  const r0 = Math.min(g - 2, Math.floor(fy));
  const tx = fx - c0;
  const ty = fy - r0;

  const sampleLevel = (lvlIdx: number): number => {
    const arr = vol.levels[lvlIdx];
    if (!arr) return 0;
    const v00 = arr[r0 * g + c0] ?? 0;
    const v10 = arr[r0 * g + c0 + 1] ?? 0;
    const v01 = arr[(r0 + 1) * g + c0] ?? 0;
    const v11 = arr[(r0 + 1) * g + c0 + 1] ?? 0;
    return (v00 * (1 - tx) + v10 * tx) * (1 - ty) + (v01 * (1 - tx) + v11 * tx) * ty;
  };

  if (altM <= CLOUD_LEVELS[0].altM) {
    // Fade smoothly below the lowest pressure level so ground fog doesn't abruptly clip.
    const fade = Math.max(0, Math.min(1, altM / Math.max(1, CLOUD_LEVELS[0].altM)));
    return sampleLevel(0) * (0.45 + 0.55 * fade);
  }
  const last = CLOUD_LEVELS.length - 1;
  if (altM >= CLOUD_LEVELS[last].altM) {
    const excess = altM - CLOUD_LEVELS[last].altM;
    return sampleLevel(last) * Math.max(0, 1 - excess / 1200);
  }
  for (let i = 1; i <= last; i++) {
    if (altM <= CLOUD_LEVELS[i].altM) {
      const a0 = CLOUD_LEVELS[i - 1].altM;
      const a1 = CLOUD_LEVELS[i].altM;
      const t = a1 > a0 ? (altM - a0) / (a1 - a0) : 0;
      return sampleLevel(i - 1) * (1 - t) + sampleLevel(i) * t;
    }
  }
  return 0;
}

const LAYER_ID = 'meteo-clouds-3d';
const SUB_OFFSETS = [-0.35, 0, 0.35]; // 3 volumetric sub-slices per pressure level
const MESH_SEG = 16; // 16×16 subdivided grid so cloud decks curve cleanly in globe projection
const SLICE_SEG_X = 32;
const SLICE_SEG_Y = 8;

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
uniform float u_clipEnabled;
uniform vec2 u_clipOrigin;
uniform vec2 u_clipNormal;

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
  float cutGlow = 0.0;
  if (u_clipEnabled > 0.5) {
    float side = dot(v_uv - u_clipOrigin, u_clipNormal);
    if (side < 0.0) discard;
    cutGlow = 1.0 - smoothstep(0.0, 0.008, side);
  }

  // Map [0,1] UV to texel centers of the gridSize x gridSize texture for exact bilinear edges.
  vec2 texUv = (v_uv * (u_gridSize - 1.0) + 0.5) / u_gridSize;
  float cover = texture(u_tex, texUv).r;
  if (cover < 0.04) discard;

  // Softly fade out near the outer edge of the fetched bounding box so no hard square border appears.
  float edge = min(min(v_uv.x, 1.0 - v_uv.x), min(v_uv.y, 1.0 - v_uv.y));
  float edgeFade = smoothstep(0.0, 0.14, edge);

  // Cloud cover is the share of the sky with cloud in it, so it is drawn as that share of the area
  // covered by cloud patches (where the noise lies below the cover), with clear gaps between them,
  // not as a veil over everything. The three sub-slices of a level share the same patches (one seed
  // per level), thinner towards the deck's top and bottom, so the patches read as puffy bodies.
  float scale = mix(6.0, 11.0, u_levelFrac);
  float n = fbm(v_uv * scale + vec2(u_seed * 3.7, u_seed * 2.3));
  // fbm bunches around 0.5 (spread about 0.12): this spreads it to about evenly 0..1, so a cover of
  // 30 % gives about 30 % of the area in cloud.
  float nn = smoothstep(0.27, 0.76, n);
  float body = 1.0 - abs(u_subShade * 2.0 - 1.0);  // 1 in the middle slice, 0 at top and bottom
  float c = cover * mix(0.78, 1.0, body);
  float clump = smoothstep(nn - 0.10, nn + 0.10, c); // ('patch' is a reserved word in GLSL)
  // Opacity is how dense the cloud bodies are: at full the patches are solid white (the peaks show
  // in the gaps and above the deck), lower makes them misty.
  // High cirrus stays thin even at full: it veils the view rather than hiding it.
  float dense = mix(0.12, 0.9, u_opacity) * mix(1.0, 0.45, smoothstep(0.6, 1.0, u_levelFrac));
  float a = clamp(clump * edgeFade * dense, 0.0, 0.97);
  if (a < 0.008) discard;

  // Physically-inspired vertical shading: crisp white sunlit tops, distinct cool slate undersides so clouds read clearly over snow.
  vec3 baseCol = mix(vec3(0.40, 0.48, 0.60), vec3(0.76, 0.83, 0.92), u_levelFrac);
  vec3 topCol  = mix(vec3(0.94, 0.96, 0.99), vec3(1.00, 1.00, 1.00), u_levelFrac);
  vec3 col = mix(baseCol, topCol, clamp(u_subShade * 0.75 + n * 0.25, 0.0, 1.0));
  col *= mix(1.0, 0.82, cover * (1.0 - u_subShade));
  col = mix(col, vec3(0.22, 0.82, 0.98), cutGlow * 0.55);

  fragColor = vec4(col * a, a);
}
`;

function buildSliceVertShader(prelude: string, define: string): string {
  return `#version 300 es
${define}
${prelude}
in vec2 a_uv;
out vec2 v_uv;
uniform vec2 u_sliceA;
uniform vec2 u_sliceB;
uniform float u_maxAltM;
uniform float u_meterUnit;
void main() {
  v_uv = a_uv;
  vec2 merc = mix(u_sliceA, u_sliceB, a_uv.x);
  float altM = a_uv.y * u_maxAltM;
  #ifdef GLOBE
    vec3 spherePos = projectToSphere(merc, merc);
    vec4 globePos = u_projection_matrix * vec4(spherePos * (1.0 + altM / 6371008.0), 1.0);
    vec4 mercPos = u_projection_fallback_matrix * vec4(merc, altM * u_meterUnit, 1.0);
    gl_Position = mix(mercPos, globePos, u_projection_transition);
  #else
    gl_Position = u_projection_matrix * vec4(merc, altM * u_meterUnit, 1.0);
  #endif
}
`;
}

const SLICE_FRAG = `#version 300 es
precision mediump float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_sliceTex;
uniform float u_hasTex;
void main() {
  // Subtle translucent glass pane with crisp cyan border and horizontal 2 km altitude ticks.
  float bx = min(v_uv.x, 1.0 - v_uv.x);
  float by = min(v_uv.y, 1.0 - v_uv.y);
  float border = 1.0 - smoothstep(0.0, 0.012, min(bx, by * 1.4));
  float gridLine = smoothstep(0.95, 1.0, abs(cos(v_uv.y * 5.0 * 3.14159265)));

  vec4 texCol = u_hasTex > 0.5 ? texture(u_sliceTex, v_uv) : vec4(0.0);
  vec3 paneCol = vec3(0.06, 0.16, 0.28);
  float paneA = 0.16 + gridLine * 0.08;

  // Composite cross-section cloud density over the translucent glass pane.
  vec3 col = mix(paneCol, texCol.rgb, clamp(texCol.a, 0.0, 1.0));
  float a = clamp(paneA + texCol.a * 0.72, 0.0, 0.90);

  // Bright cyan frame edge so the vertical slice plane is unmistakable in 3D.
  col = mix(col, vec3(0.18, 0.85, 0.98), border);
  a = max(a, border * 0.92);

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
  uClipEnabled: WebGLUniformLocation | null;
  uClipOrigin: WebGLUniformLocation | null;
  uClipNormal: WebGLUniformLocation | null;
}

interface SliceProgram {
  program: WebGLProgram;
  aUv: number;
  uProjMatrix: WebGLUniformLocation | null;
  uProjFallback: WebGLUniformLocation | null;
  uProjTileMerc: WebGLUniformLocation | null;
  uProjClip: WebGLUniformLocation | null;
  uProjTrans: WebGLUniformLocation | null;
  uSliceA: WebGLUniformLocation | null;
  uSliceB: WebGLUniformLocation | null;
  uMaxAltM: WebGLUniformLocation | null;
  uMeterUnit: WebGLUniformLocation | null;
  uSliceTex: WebGLUniformLocation | null;
  uHasTex: WebGLUniformLocation | null;
}

export class Cloud3DLayer {
  private visible = false;
  private opacity = 0.7;
  private volume: Cloud3DVolume | null = null;
  private slice: CloudSliceSpec | null = null;
  private dirty = false;
  private sliceDirty = false;
  private added = false;

  private programs = new Map<string, CloudProgram>();
  private slicePrograms = new Map<string, SliceProgram>();
  private vao: WebGLVertexArrayObject | null = null;
  private vbo: WebGLBuffer | null = null;
  private ibo: WebGLBuffer | null = null;
  private indexCount = 0;
  private sliceVao: WebGLVertexArrayObject | null = null;
  private sliceVbo: WebGLBuffer | null = null;
  private sliceIbo: WebGLBuffer | null = null;
  private sliceIndexCount = 0;
  private sliceTex: WebGLTexture | null = null;
  private sliceHasTex = false;
  private textures: WebGLTexture[] = [];

  constructor(private map: maplibregl.Map) {}

  setVolume(volume: Cloud3DVolume | null): void {
    this.volume = volume;
    this.dirty = true;
    if (volume && (this.visible || this.slice)) this.ensureLayer();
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

  setSlice(spec: CloudSliceSpec | null): void {
    this.slice = spec;
    this.sliceDirty = true;
    if (spec) this.ensureLayer();
    this.map.triggerRepaint();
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
      uClipEnabled: gl.getUniformLocation(program, 'u_clipEnabled'),
      uClipOrigin: gl.getUniformLocation(program, 'u_clipOrigin'),
      uClipNormal: gl.getUniformLocation(program, 'u_clipNormal'),
    };
    this.programs.set(shaderData.variantName, entry);
    return entry;
  }

  private getSliceProgram(gl: WebGL2RenderingContext, shaderData: { variantName: string; vertexShaderPrelude: string; define: string }): SliceProgram | null {
    const hit = this.slicePrograms.get(shaderData.variantName);
    if (hit) return hit;
    const vs = gl.createShader(gl.VERTEX_SHADER)!;
    gl.shaderSource(vs, buildSliceVertShader(shaderData.vertexShaderPrelude, shaderData.define));
    gl.compileShader(vs);
    if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) {
      console.warn('[cloud3d] slice vertex shader error:', gl.getShaderInfoLog(vs));
      gl.deleteShader(vs);
      return null;
    }
    const fs = gl.createShader(gl.FRAGMENT_SHADER)!;
    gl.shaderSource(fs, SLICE_FRAG);
    gl.compileShader(fs);
    if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
      console.warn('[cloud3d] slice fragment shader error:', gl.getShaderInfoLog(fs));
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
      console.warn('[cloud3d] slice link error:', gl.getProgramInfoLog(program));
      gl.deleteProgram(program);
      return null;
    }
    const entry: SliceProgram = {
      program,
      aUv: gl.getAttribLocation(program, 'a_uv'),
      uProjMatrix: gl.getUniformLocation(program, 'u_projection_matrix'),
      uProjFallback: gl.getUniformLocation(program, 'u_projection_fallback_matrix'),
      uProjTileMerc: gl.getUniformLocation(program, 'u_projection_tile_mercator_coords'),
      uProjClip: gl.getUniformLocation(program, 'u_projection_clipping_plane'),
      uProjTrans: gl.getUniformLocation(program, 'u_projection_transition'),
      uSliceA: gl.getUniformLocation(program, 'u_sliceA'),
      uSliceB: gl.getUniformLocation(program, 'u_sliceB'),
      uMaxAltM: gl.getUniformLocation(program, 'u_maxAltM'),
      uMeterUnit: gl.getUniformLocation(program, 'u_meterUnit'),
      uSliceTex: gl.getUniformLocation(program, 'u_sliceTex'),
      uHasTex: gl.getUniformLocation(program, 'u_hasTex'),
    };
    this.slicePrograms.set(shaderData.variantName, entry);
    return entry;
  }

  private ensureLayer(): void {
    if (this.added && this.map.getLayer(LAYER_ID)) return;
    this.added = true;
    const buildGrid = (segX: number, segY: number) => {
      const verts: number[] = [];
      const indices: number[] = [];
      for (let r = 0; r <= segY; r++) {
        for (let c = 0; c <= segX; c++) verts.push(c / segX, r / segY);
      }
      const stride = segX + 1;
      for (let r = 0; r < segY; r++) {
        for (let c = 0; c < segX; c++) {
          const i = r * stride + c;
          indices.push(i, i + 1, i + stride, i + 1, i + stride + 1, i + stride);
        }
      }
      return { verts: new Float32Array(verts), indices: new Uint16Array(indices) };
    };
    const layer: maplibregl.CustomLayerInterface = {
      id: LAYER_ID,
      type: 'custom',
      renderingMode: '3d',
      onAdd: (_map, gl) => {
        const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING);

        // Horizontal cloud deck mesh.
        const deck = buildGrid(MESH_SEG, MESH_SEG);
        this.vao = gl.createVertexArray();
        gl.bindVertexArray(this.vao);
        this.vbo = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
        gl.bufferData(gl.ARRAY_BUFFER, deck.verts, gl.STATIC_DRAW);
        this.ibo = gl.createBuffer();
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, deck.indices, gl.STATIC_DRAW);
        this.indexCount = deck.indices.length;

        // Vertical slice curtain mesh.
        const curtain = buildGrid(SLICE_SEG_X, SLICE_SEG_Y);
        this.sliceVao = gl.createVertexArray();
        gl.bindVertexArray(this.sliceVao);
        this.sliceVbo = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, this.sliceVbo);
        gl.bufferData(gl.ARRAY_BUFFER, curtain.verts, gl.STATIC_DRAW);
        this.sliceIbo = gl.createBuffer();
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.sliceIbo);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, curtain.indices, gl.STATIC_DRAW);
        this.sliceIndexCount = curtain.indices.length;

        gl.bindVertexArray(prevVao);

        const makeTex = () => {
          const tex = gl.createTexture()!;
          gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          return tex;
        };
        this.textures = CLOUD_LEVELS.map(makeTex);
        this.sliceTex = makeTex();
        this.dirty = true;
        this.sliceDirty = true;
      },
      render: (gl, options) => {
        const drawClouds = this.visible && !!this.volume && !!this.vbo && !!this.ibo;
        const drawSlice = !!this.slice && !!this.sliceVbo && !!this.sliceIbo;
        if (!drawClouds && !drawSlice) return;

        const exag = this.map.getTerrain()?.exaggeration ?? 1;
        const pd = options.defaultProjectionData;

        const prevDepthTest = gl.isEnabled(gl.DEPTH_TEST);
        const prevDepthMask = gl.getParameter(gl.DEPTH_WRITEMASK);
        const prevDepthFunc = gl.getParameter(gl.DEPTH_FUNC);
        const prevBlend = gl.isEnabled(gl.BLEND);
        const prevSrcRgb = gl.getParameter(gl.BLEND_SRC_RGB);
        const prevDstRgb = gl.getParameter(gl.BLEND_DST_RGB);
        const prevSrcA = gl.getParameter(gl.BLEND_SRC_ALPHA);
        const prevDstA = gl.getParameter(gl.BLEND_DST_ALPHA);
        const prevCull = gl.isEnabled(gl.CULL_FACE);
        const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING);
        const prevActiveTex = gl.getParameter(gl.ACTIVE_TEXTURE);

        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LEQUAL);
        gl.depthMask(false);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.disable(gl.CULL_FACE);

        if (drawClouds && this.volume) {
          const prog = this.getProgram(gl, options.shaderData);
          if (prog) {
            if (this.dirty) this.uploadTextures(gl);
            const vol = this.volume;
            const [west, south, east, north] = vol.bounds;
            const nw = maplibregl.MercatorCoordinate.fromLngLat([west, north], 0);
            const se = maplibregl.MercatorCoordinate.fromLngLat([east, south], 0);
            const meterUnit = maplibregl.MercatorCoordinate.fromLngLat([(west + east) * 0.5, (south + north) * 0.5], 0).meterInMercatorCoordinateUnits();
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

            if (slices.length) {
              const order = sortSlicesBackToFront(
                slices.map((s) => s.altM),
                camAltM,
              );
              gl.useProgram(prog.program);
              gl.bindVertexArray(this.vao);
              gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
              gl.enableVertexAttribArray(prog.aUv);
              gl.vertexAttribPointer(prog.aUv, 2, gl.FLOAT, false, 0, 0);
              gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo);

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

              // Optional vertical slice cutaway clipping in cloud UV space.
              let clipEnabled = 0;
              let ox = 0;
              let oy = 0;
              let nx = 0;
              let ny = 1;
              if (this.slice && this.slice.clipSide !== 0) {
                const ma = maplibregl.MercatorCoordinate.fromLngLat(this.slice.a, 0);
                const mb = maplibregl.MercatorCoordinate.fromLngLat(this.slice.b, 0);
                const spanX = se.x - nw.x;
                const spanY = se.y - nw.y;
                if (Math.abs(spanX) > 1e-9 && Math.abs(spanY) > 1e-9) {
                  const ax = (ma.x - nw.x) / spanX;
                  const ay = (ma.y - nw.y) / spanY;
                  const bx = (mb.x - nw.x) / spanX;
                  const by = (mb.y - nw.y) / spanY;
                  const tx = bx - ax;
                  const ty = by - ay;
                  const len = Math.hypot(tx, ty);
                  if (len > 1e-6) {
                    clipEnabled = 1;
                    ox = ax;
                    oy = ay;
                    nx = -ty / len;
                    ny = tx / len;
                    // Keep the side away from the camera by default (clipSide > 0).
                    const bearingRad = (this.map.getBearing() * Math.PI) / 180;
                    const lookX = Math.sin(bearingRad);
                    const lookY = -Math.cos(bearingRad);
                    const dotLook = nx * lookX + ny * lookY;
                    const flip = (dotLook < 0 ? -1 : 1) * this.slice.clipSide;
                    nx *= flip;
                    ny *= flip;
                  }
                }
              }
              if (prog.uClipEnabled) gl.uniform1f(prog.uClipEnabled, clipEnabled);
              if (prog.uClipOrigin) gl.uniform2f(prog.uClipOrigin, ox, oy);
              if (prog.uClipNormal) gl.uniform2f(prog.uClipNormal, nx, ny);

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
                gl.uniform1f(prog.uSeed, slice.levelIdx * 1.7); // one set of patches per level (all its sub-slices)
                gl.drawElements(gl.TRIANGLES, this.indexCount, gl.UNSIGNED_SHORT, 0);
              }
            }
          }
        }

        if (drawSlice && this.slice) {
          const sprog = this.getSliceProgram(gl, options.shaderData);
          if (sprog) {
            if (this.sliceDirty) this.uploadSliceTexture(gl);
            const ma = maplibregl.MercatorCoordinate.fromLngLat(this.slice.a, 0);
            const mb = maplibregl.MercatorCoordinate.fromLngLat(this.slice.b, 0);
            const midLng = (this.slice.a[0] + this.slice.b[0]) * 0.5;
            const midLat = (this.slice.a[1] + this.slice.b[1]) * 0.5;
            const meterUnit = maplibregl.MercatorCoordinate.fromLngLat([midLng, midLat], 0).meterInMercatorCoordinateUnits();

            gl.useProgram(sprog.program);
            gl.bindVertexArray(this.sliceVao);
            gl.bindBuffer(gl.ARRAY_BUFFER, this.sliceVbo);
            gl.enableVertexAttribArray(sprog.aUv);
            gl.vertexAttribPointer(sprog.aUv, 2, gl.FLOAT, false, 0, 0);
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.sliceIbo);

            if (sprog.uProjMatrix) gl.uniformMatrix4fv(sprog.uProjMatrix, false, pd.mainMatrix as Float32List);
            if (sprog.uProjFallback) gl.uniformMatrix4fv(sprog.uProjFallback, false, pd.fallbackMatrix as Float32List);
            if (sprog.uProjTileMerc) gl.uniform4fv(sprog.uProjTileMerc, pd.tileMercatorCoords);
            if (sprog.uProjClip) gl.uniform4fv(sprog.uProjClip, pd.clippingPlane);
            if (sprog.uProjTrans) gl.uniform1f(sprog.uProjTrans, pd.projectionTransition);
            if (sprog.uSliceA) gl.uniform2f(sprog.uSliceA, ma.x, ma.y);
            if (sprog.uSliceB) gl.uniform2f(sprog.uSliceB, mb.x, mb.y);
            if (sprog.uMaxAltM) gl.uniform1f(sprog.uMaxAltM, this.slice.maxAltM * exag);
            if (sprog.uMeterUnit) gl.uniform1f(sprog.uMeterUnit, meterUnit);
            if (sprog.uHasTex) gl.uniform1f(sprog.uHasTex, this.sliceHasTex ? 1 : 0);
            if (sprog.uSliceTex) gl.uniform1i(sprog.uSliceTex, 0);
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, this.sliceTex);
            gl.drawElements(gl.TRIANGLES, this.sliceIndexCount, gl.UNSIGNED_SHORT, 0);
          }
        }

        gl.activeTexture(prevActiveTex);
        gl.bindVertexArray(prevVao);
        gl.blendFuncSeparate(prevSrcRgb, prevDstRgb, prevSrcA, prevDstA);
        gl.depthMask(prevDepthMask);
        gl.depthFunc(prevDepthFunc);
        if (!prevDepthTest) gl.disable(gl.DEPTH_TEST);
        if (!prevBlend) gl.disable(gl.BLEND);
        if (prevCull) gl.enable(gl.CULL_FACE);
      },
      onRemove: (_map, gl) => {
        for (const p of this.programs.values()) gl.deleteProgram(p.program);
        this.programs.clear();
        for (const p of this.slicePrograms.values()) gl.deleteProgram(p.program);
        this.slicePrograms.clear();
        if (this.vao) gl.deleteVertexArray(this.vao);
        if (this.vbo) gl.deleteBuffer(this.vbo);
        if (this.ibo) gl.deleteBuffer(this.ibo);
        if (this.sliceVao) gl.deleteVertexArray(this.sliceVao);
        if (this.sliceVbo) gl.deleteBuffer(this.sliceVbo);
        if (this.sliceIbo) gl.deleteBuffer(this.sliceIbo);
        if (this.sliceTex) gl.deleteTexture(this.sliceTex);
        for (const t of this.textures) gl.deleteTexture(t);
        this.textures = [];
        this.vao = null;
        this.vbo = null;
        this.ibo = null;
        this.sliceVao = null;
        this.sliceVbo = null;
        this.sliceIbo = null;
        this.sliceTex = null;
        this.added = false;
      },
    };
    this.map.addLayer(layer);
  }

  private uploadSliceTexture(gl: WebGLRenderingContext | WebGL2RenderingContext): void {
    const cs = this.slice?.crossSection;
    if (!this.sliceTex || !cs) {
      this.sliceHasTex = false;
      this.sliceDirty = false;
      return;
    }
    const prevAlign = gl.getParameter(gl.UNPACK_ALIGNMENT);
    const prevFlip = gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL);
    gl.bindTexture(gl.TEXTURE_2D, this.sliceTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, cs.width, cs.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, cs.rgba);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, prevAlign);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, prevFlip);
    this.sliceHasTex = true;
    this.sliceDirty = false;
  }

  private uploadTextures(gl: WebGLRenderingContext | WebGL2RenderingContext): void {
    const vol = this.volume;
    if (!vol) return;
    const prevAlign = gl.getParameter(gl.UNPACK_ALIGNMENT);
    const prevFlip = gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL);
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
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, prevAlign);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, prevFlip);
    this.dirty = false;
  }
}
