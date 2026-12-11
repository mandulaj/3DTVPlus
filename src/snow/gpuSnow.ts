// Real-time 2-Pass Concentric Dual-Ring WebGL2 Snow Renderer draped via MapLibre CanvasSource.
//
// Pass 1 (once per moveend / wind change, ~3 ms):
//   Stitches 3×3 Mapterhorn Terrarium DEM tiles (1536×1536) and bakes zoom-invariant terrain
//   features into a standard RGBA8 FBO (1024×1024, GL_LINEAR — 100% WebGL2 compatible):
//     R: resolution-compensated Horn 3×3 slope angle / (pi/2)
//     G: multi-scale TPI concavity (R1 = 35 m couloirs, R2 = 180 m bowls) mapped to [0, 1]
//     B: 5-sun daylight insolation + horizon self-shadow melt anomaly mapped to [0, 1]
//     A: Winstral Sx upwind wind shelter mapped to [0, 1]
//
// Pass 2 (60 fps / <1.5 ms on every slider drag):
//   Unpacks Catmull-Rom bicubic DEM elevation, reads smooth features & optional live snow prior
//   texture (SLF / SNOWGRID / Open-Meteo), evaluates SnowSlide cliff shedding + world-space fBm
//   organic noise + dual-tone alpine lighting (synced with SunController), and blits to two 2D
//   CanvasSources (Far horizon ring + dynamically viewport-cropped Near ring) below SLOT.snow.
//
// Coordinate invariant:
//   - u_dem and u_feat both store north at v = 0, south at v = 1 (UNPACK_FLIP_Y_WEBGL = 0).
//   - Pass 1 writes into featFbo with v_uv = a_pos * 0.5 + 0.5 (gl_Position.y = -1 -> v = 0).
//   - Pass 2 writes into default WebGL canvas with v_uv = (a_pos.x*0.5+0.5, 0.5-a_pos.y*0.5)
//     so top of canvas (copied top-down via 2D drawImage) is north (v = 0).
import type * as maplibregl from 'maplibre-gl';
import type { CanvasSource } from 'maplibre-gl';
import {
  DEM_GLOBAL_MAX_Z,
  DEM_TILE_SIZE,
  fetchDemBlock,
  latToMercY,
  lngToMercX,
  mercXToLng,
  mercYToLat,
  type DemBlock,
} from '../demCache';
import { SLOT } from '../map';
import { groundBounds } from '../viewport';
import {
  dayOfYearOf,
  resolveWindDeg,
  snowAmountToCurve,
  snowPhysicsWeights,
  solarArcVectors,
  type EstimatedSnowState,
} from './snowModel';

const FAR_SOURCE_ID = 'est-snow-far';
const FAR_LAYER_ID = 'est-snow-far';
const NEAR_SOURCE_ID = 'est-snow-near';
const NEAR_LAYER_ID = 'est-snow-near';

const TILE = DEM_TILE_SIZE; // 512
const ACROSS = 3;
const DEM_SIZE = ACROSS * TILE; // 1536
const FEAT_SIZE = 1024;
const OUT_SIZE = 1536;
const MIN_FAR_Z = 5;
const MAX_NEAR_Z = 15;
const RAD = Math.PI / 180;

type Quad = [[number, number], [number, number], [number, number], [number, number]];

export interface GpuPriorData {
  width: number;
  height: number;
  /** RGBA8 buffer: R,G = depth in 0.1 cm (16-bit), B = (eleM + 500) / 6000, A = valid mask (0 or 255). */
  rgba: Uint8Array;
  /** Mercator bounds [mx0, my0, mxSpan, mySpan]. */
  mercBounds: [number, number, number, number];
  /** True for coarse NWP grids needing elevation downscaling; false for high-res observed rasters (SLF 250 m / SNOWGRID 1 km). */
  useEleDownscale?: boolean;
  /** Snow depth lapse rate (cm per 100 m) for vertical downscaling and snowline/micro-topo shifts. */
  lapseCmPer100m?: number;
}

export interface SunLightSync {
  enabled: boolean;
  azimuthRad: number; // clockwise from north, 0 = N, pi = S
  altitudeRad: number;
}

const PASS1_VERT = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  // FBO row 0 corresponds to gl_Position.y = -1 -> v_uv.y = 0 (north), matching u_dem.
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const PASS2_VERT = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  // Default canvas top row corresponds to gl_Position.y = +1 -> v_uv.y = 0 (north).
  v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const PASS1_FRAG = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_dem;
uniform float u_mercY0;
uniform float u_span;
uniform vec4 u_sunVec[5];   // (dx east, dy south, dz up, weight)
uniform vec2 u_windDir;     // unit upwind vector (+x east, +y south); (0,0) when off
uniform float u_hasWind;

const float CIRCUMFERENCE = 40075016.686;
const float SIZE = ${DEM_SIZE}.0;
const float TEXEL = 1.0 / SIZE;
const float PI = 3.14159265;

float decode(vec3 rgb) {
  return (rgb.r * 256.0 + rgb.g + rgb.b / 256.0) * 255.0 - 32768.0;
}

float demAt(vec2 uv) {
  return decode(texture(u_dem, clamp(uv, vec2(TEXEL * 0.5), vec2(1.0 - TEXEL * 0.5))).rgb);
}

void main() {
  vec2 uv = v_uv;
  float mercY = u_mercY0 + uv.y * u_span;
  float metresPerUv = u_span * CIRCUMFERENCE / cosh(PI * (1.0 - 2.0 * mercY));
  float cell = metresPerUv * TEXEL;

  // 1. Horn 3x3 weighted Sobel gradient (robust against Terrarium quantization noise)
  float zNW = demAt(uv + vec2(-TEXEL, -TEXEL));
  float zN  = demAt(uv + vec2(0.0,    -TEXEL));
  float zNE = demAt(uv + vec2( TEXEL, -TEXEL));
  float zW  = demAt(uv + vec2(-TEXEL,  0.0));
  float zC  = demAt(uv);
  float zE  = demAt(uv + vec2( TEXEL,  0.0));
  float zSW = demAt(uv + vec2(-TEXEL,  TEXEL));
  float zS  = demAt(uv + vec2(0.0,     TEXEL));
  float zSE = demAt(uv + vec2( TEXEL,  TEXEL));

  // +x = east, +y = south
  float gx = ((zNE + 2.0 * zE + zSE) - (zNW + 2.0 * zW + zSW)) / (8.0 * cell);
  float gy = ((zSW + 2.0 * zS + zSE) - (zNW + 2.0 * zN + zNE)) / (8.0 * cell);
  float grad = length(vec2(gx, gy));
  float slopeRad = atan(grad);
  vec3 normal = normalize(vec3(-gx, -gy, 1.0));

  // Coarse DEMs underestimate steep cliff angles: gently compensate above 5 m/px
  float resFactor = 1.0 + 0.10 * clamp(log2(max(cell, 1.0) / 5.0), 0.0, 2.5);
  float effSlope = min(PI * 0.5, slopeRad * resFactor);

  // 2. Multi-scale physical-radius TPI concavity (R1 = 35 m gullies/couloirs, R2 = 180 m bowls/cirques)
  float r1 = max(2.0 * TEXEL, 35.0 / metresPerUv);
  float sum1 = 0.0;
  for (int i = 0; i < 8; i++) {
    float a = float(i) * (PI * 0.25);
    sum1 += demAt(uv + vec2(cos(a), sin(a)) * r1);
  }
  float tpi1 = zC - sum1 * 0.125;

  float r2 = max(4.0 * TEXEL, 180.0 / metresPerUv);
  float sum2 = 0.0;
  for (int i = 0; i < 12; i++) {
    float a = float(i) * (PI / 6.0) + 0.13;
    sum2 += demAt(uv + vec2(cos(a), sin(a)) * r2);
  }
  float tpi2 = zC - sum2 / 12.0;

  // Positive C = concave gully/bowl (retains snow), negative C = convex ridge/rib (scoured)
  float c1 = tanh(-tpi1 / max(4.2, 0.12 * (r1 * metresPerUv)));
  float c2 = tanh(-tpi2 / max(18.0, 0.10 * (r2 * metresPerUv)));
  float concavity = clamp(0.65 * c1 + 0.35 * c2, -1.0, 1.0);

  // 3. Integrated 5-sun daylight insolation with short-range horizon self-shadowing
  float directSum = 0.0;
  float flatSum = 0.0;
  float meanSz = 0.0;
  for (int k = 0; k < 5; k++) {
    vec4 sv = u_sunVec[k];
    vec3 s = sv.xyz;
    float w = sv.w;
    float ndotl = max(0.0, dot(normal, s));
    float shadow = 0.0;
    if (ndotl > 0.01) {
      vec2 horizDir = normalize(s.xy + vec2(1e-5));
      float tanAlt = s.z / max(0.08, length(s.xy));
      // 14 exponential steps up to ~2.8 km for terrain ridge shadowing
      float dM = max(cell * 2.5, 35.0);
      for (int st = 0; st < 14; st++) {
        vec2 p = uv + horizDir * (dM / metresPerUv);
        if (p.x <= 0.0 || p.x >= 1.0 || p.y <= 0.0 || p.y >= 1.0) break;
        float h = demAt(p);
        float rayH = zC + dM * tanAlt;
        if (h > rayH) {
          shadow = max(shadow, clamp((h - rayH) / (0.04 * dM + 10.0), 0.0, 1.0));
          if (shadow > 0.96) break;
        }
        dM *= 1.38;
      }
    }
    directSum += w * ndotl * (1.0 - shadow);
    flatSum += w * max(0.06, s.z);
    meanSz += w * s.z;
  }
  float skyView = cos(slopeRad * 0.5) * cos(slopeRad * 0.5) * (1.0 - 0.22 * max(0.0, concavity));
  float insolation = (0.80 * directSum + 0.20 * skyView * meanSz) / max(0.10, flatSum);
  float solarAnomaly = clamp(insolation - 1.0, -1.0, 1.0);

  // 4. Winstral Sx upwind shelter index along prevailing wind direction
  float windShelter = 0.0;
  if (u_hasWind > 0.5) {
    float maxAngle = -0.6;
    float dists[6] = float[6](25.0, 50.0, 90.0, 140.0, 210.0, 300.0);
    for (int i = 0; i < 6; i++) {
      float dm = max(cell * 1.5, dists[i]);
      vec2 p = uv + u_windDir * (dm / metresPerUv);
      if (p.x > 0.0 && p.x < 1.0 && p.y > 0.0 && p.y < 1.0) {
        float ang = atan((demAt(p) - zC) / dm);
        maxAngle = max(maxAngle, ang);
      }
    }
    windShelter = clamp(tanh(maxAngle / 0.25), -1.0, 1.0);
  }

  fragColor = vec4(
    clamp(effSlope / (PI * 0.5), 0.0, 1.0),
    0.5 + 0.5 * concavity,
    0.5 + 0.5 * solarAnomaly,
    0.5 + 0.5 * windShelter
  );
}
`;

const PASS2_FRAG = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_dem;
uniform sampler2D u_feat;
uniform sampler2D u_prior;

uniform vec2 u_subOffset;    // sub-window inside 3x3 block (0,0 for Far; cropped viewport for Near)
uniform vec2 u_subScale;
uniform vec2 u_blockMerc0;   // block NW corner in Mercator [0..1]
uniform float u_blockSpan;   // block width in Mercator [0..1]
uniform float u_featherEdge; // >0 on Near ring to blend seamlessly into Far ring
uniform vec2 u_worldOrigin;  // shared Mercator origin for seamless high-precision world-space noise
uniform float u_hasHole;     // >0 on Far ring to punch out Near interior and prevent double-alpha stacking
uniform vec4 u_holeRect;     // (mx0, my0, mxSpan, mySpan) of Near ring

uniform float u_snowlineM;
uniform float u_gradientCm;
uniform float u_baseBoostCm;
uniform float u_halfCoverCm;
uniform float u_maxAlpha;
uniform float u_cliffAngleDeg;
uniform float u_solarOffsetM;
uniform float u_curvOffsetM;
uniform float u_windOffsetM;
uniform float u_styleDepth;  // 0 = realistic, 1 = depth tint
uniform float u_opacity;

uniform float u_hasPrior;
uniform vec4 u_priorBounds;  // (mx0, my0, mxSpan, mySpan)
uniform float u_priorEleWeight; // 1.0 for coarse NWP downscaling, 0.0 for high-res SLF/SNOWGRID rasters
uniform float u_priorLapseCm;   // snow depth lapse rate (cm per 100 m)
uniform float u_liveAdjFactor;
uniform float u_liveShiftM;

uniform vec3 u_lightDir;     // (+x east, +y south, +z up)
uniform float u_shadeStrength; // higher when Sunlight is OFF, lower when SunController casts shadows

const float CIRCUMFERENCE = 40075016.686;
const float SIZE = ${DEM_SIZE}.0;
const float TEXEL = 1.0 / SIZE;
const float PI = 3.14159265;

float decode(vec3 rgb) {
  return (rgb.r * 256.0 + rgb.g + rgb.b / 256.0) * 255.0 - 32768.0;
}

float demTexel(vec2 ij) {
  vec2 uv = clamp((ij + 0.5) * TEXEL, vec2(TEXEL * 0.5), vec2(1.0 - TEXEL * 0.5));
  return decode(texture(u_dem, uv).rgb);
}

// C2-continuous cubic B-spline elevation + exact analytic gradient in 16 taps:
// completely eliminates DEM texel-grid Mach bands and ringing on bright white snow slopes.
vec3 demBSpline(vec2 uv) {
  vec2 p = uv * SIZE - 0.5;
  vec2 i0 = floor(p);
  vec2 f = p - i0;

  float fx = f.x;
  float fx2 = fx * fx;
  float fx3 = fx2 * fx;
  float wx0 = (1.0 - fx) * (1.0 - fx) * (1.0 - fx) / 6.0;
  float wx1 = (3.0 * fx3 - 6.0 * fx2 + 4.0) / 6.0;
  float wx2 = (-3.0 * fx3 + 3.0 * fx2 + 3.0 * fx + 1.0) / 6.0;
  float wx3 = fx3 / 6.0;
  float dwx0 = -0.5 * (1.0 - fx) * (1.0 - fx);
  float dwx1 = 0.5 * (3.0 * fx2 - 4.0 * fx);
  float dwx2 = 0.5 * (-3.0 * fx2 + 2.0 * fx + 1.0);
  float dwx3 = 0.5 * fx2;

  float fy = f.y;
  float fy2 = fy * fy;
  float fy3 = fy2 * fy;
  float wy0 = (1.0 - fy) * (1.0 - fy) * (1.0 - fy) / 6.0;
  float wy1 = (3.0 * fy3 - 6.0 * fy2 + 4.0) / 6.0;
  float wy2 = (-3.0 * fy3 + 3.0 * fy2 + 3.0 * fy + 1.0) / 6.0;
  float wy3 = fy3 / 6.0;
  float dwy0 = -0.5 * (1.0 - fy) * (1.0 - fy);
  float dwy1 = 0.5 * (3.0 * fy2 - 4.0 * fy);
  float dwy2 = 0.5 * (-3.0 * fy2 + 2.0 * fy + 1.0);
  float dwy3 = 0.5 * fy2;

  float r0, r1, r2, r3;
  float dr0, dr1, dr2, dr3;
  float h0, h1, h2, h3;

  h0 = demTexel(i0 + vec2(-1.0, -1.0)); h1 = demTexel(i0 + vec2(0.0, -1.0)); h2 = demTexel(i0 + vec2(1.0, -1.0)); h3 = demTexel(i0 + vec2(2.0, -1.0));
  r0 = wx0 * h0 + wx1 * h1 + wx2 * h2 + wx3 * h3;
  dr0 = dwx0 * h0 + dwx1 * h1 + dwx2 * h2 + dwx3 * h3;

  h0 = demTexel(i0 + vec2(-1.0, 0.0)); h1 = demTexel(i0 + vec2(0.0, 0.0)); h2 = demTexel(i0 + vec2(1.0, 0.0)); h3 = demTexel(i0 + vec2(2.0, 0.0));
  r1 = wx0 * h0 + wx1 * h1 + wx2 * h2 + wx3 * h3;
  dr1 = dwx0 * h0 + dwx1 * h1 + dwx2 * h2 + dwx3 * h3;

  h0 = demTexel(i0 + vec2(-1.0, 1.0)); h1 = demTexel(i0 + vec2(0.0, 1.0)); h2 = demTexel(i0 + vec2(1.0, 1.0)); h3 = demTexel(i0 + vec2(2.0, 1.0));
  r2 = wx0 * h0 + wx1 * h1 + wx2 * h2 + wx3 * h3;
  dr2 = dwx0 * h0 + dwx1 * h1 + dwx2 * h2 + dwx3 * h3;

  h0 = demTexel(i0 + vec2(-1.0, 2.0)); h1 = demTexel(i0 + vec2(0.0, 2.0)); h2 = demTexel(i0 + vec2(1.0, 2.0)); h3 = demTexel(i0 + vec2(2.0, 2.0));
  r3 = wx0 * h0 + wx1 * h1 + wx2 * h2 + wx3 * h3;
  dr3 = dwx0 * h0 + dwx1 * h1 + dwx2 * h2 + dwx3 * h3;

  float z = wy0 * r0 + wy1 * r1 + wy2 * r2 + wy3 * r3;
  float dzdxTex = wy0 * dr0 + wy1 * dr1 + wy2 * dr2 + wy3 * dr3;
  float dzdyTex = dwy0 * r0 + dwy1 * r1 + dwy2 * r2 + dwy3 * r3;
  return vec3(z, dzdxTex, dzdyTex);
}

// Isotropic 2D Simplex noise (triangular lattice — zero square grid artifacts)
vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec2 mod289(vec2 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec3 permute(vec3 x) { return mod289(((x * 34.0) + 1.0) * x); }

float snoise(vec2 v) {
  const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
  vec2 i  = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod289(i);
  vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
  m = m * m;
  m = m * m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}

const mat2 NOISE_ROT = mat2(0.8, -0.6, 0.6, 0.8);

float fbm(vec2 p) {
  float v = 0.0;
  float amp = 0.55;
  for (int i = 0; i < 3; i++) {
    v += amp * snoise(p);
    p = NOISE_ROT * p * 2.03 + vec2(17.1, 31.7);
    amp *= 0.48;
  }
  return v;
}

// Post-decode bilinear sampling of 16-bit R,G packed prior depth (GL_NEAREST texture)
// prevents hardware GL_LINEAR from interpolating across 25.6 cm R/G carry boundaries.
vec3 samplePriorBilinear(vec2 puv) {
  vec2 sz = vec2(textureSize(u_prior, 0));
  vec2 p = puv * sz - 0.5;
  vec2 i0 = floor(p);
  vec2 f = clamp(p - i0, 0.0, 1.0);
  float wSum = 0.0;
  float cmSum = 0.0;
  float eleSum = 0.0;
  for (int dy = 0; dy <= 1; dy++) {
    for (int dx = 0; dx <= 1; dx++) {
      float wx = dx == 0 ? (1.0 - f.x) : f.x;
      float wy = dy == 0 ? (1.0 - f.y) : f.y;
      float w = wx * wy;
      vec2 uv = clamp((i0 + vec2(float(dx), float(dy)) + 0.5) / sz, vec2(0.5) / sz, 1.0 - vec2(0.5) / sz);
      vec4 t = texture(u_prior, uv);
      if (t.a > 0.5) {
        float cm = (t.r * 256.0 + t.g) * 255.0 * 0.1;
        float ele = t.b * 6000.0 - 500.0;
        cmSum += cm * w;
        eleSum += ele * w;
        wSum += w;
      }
    }
  }
  if (wSum < 0.01) return vec3(0.0, 0.0, 0.0);
  return vec3(cmSum / wSum, eleSum / wSum, wSum);
}

vec3 depthRamp(float cm) {
  vec3 c0 = vec3(0.84, 0.94, 0.99); // <20 cm pale ice
  vec3 c1 = vec3(0.56, 0.81, 0.96); // 20-80 cm light glacier blue
  vec3 c2 = vec3(0.24, 0.58, 0.89); // 80-150 cm alpine blue
  vec3 c3 = vec3(0.11, 0.30, 0.68); // >150 cm deep cobalt
  if (cm < 25.0) return mix(c0, c1, clamp(cm / 25.0, 0.0, 1.0));
  if (cm < 85.0) return mix(c1, c2, clamp((cm - 25.0) / 60.0, 0.0, 1.0));
  return mix(c2, c3, clamp((cm - 85.0) / 115.0, 0.0, 1.0));
}

void main() {
  vec2 buv = u_subOffset + v_uv * u_subScale;
  vec2 merc = u_blockMerc0 + buv * u_blockSpan;
  float cosLat = 1.0 / cosh(PI * (1.0 - 2.0 * merc.y));
  float metresPerUv = u_blockSpan * CIRCUMFERENCE * cosLat;
  float cell = metresPerUv * TEXEL;

  // C2-smooth elevation, analytic normal & crisp full-resolution slope angle directly from 1536x1536 DEM
  vec3 dem = demBSpline(buv);
  float z = dem.x;
  float dzdx = dem.y / cell;
  float dzdy = dem.z / cell;
  vec3 normal = normalize(vec3(-dzdx, -dzdy, 1.0));
  float grad = length(vec2(dzdx, dzdy));
  float resFactor = 1.0 + 0.10 * clamp(log2(max(cell, 1.0) / 5.0), 0.0, 2.5);
  float slopeDeg = min(90.0, degrees(atan(grad)) * resFactor);

  // Hardware-interpolated Pass 1 macro terrain features (35 m / 180 m concavity, 5-sun insolation, Winstral wind)
  vec4 feat = texture(u_feat, buv);
  float concavity = feat.g * 2.0 - 1.0;
  float solarAnomaly = feat.b * 2.0 - 1.0;
  float windShelter = feat.a * 2.0 - 1.0;

  // Seamless world-space coordinates in ~metres anchored to shared u_worldOrigin (zero wrap seams)
  vec2 worldM = (merc - u_worldOrigin) * (CIRCUMFERENCE * cosLat);
  float nMacro = fbm(worldM / 95.0);
  float nMicro = fbm(worldM / 22.0);

  // Topographic snowline shift (m)
  float topoShiftM = u_solarOffsetM * solarAnomaly - u_curvOffsetM * concavity - u_windOffsetM * windShelter;

  // Potential snow depth (cm): Live prior downscaling OR manual snowline curve
  float potentialCm = u_baseBoostCm + u_gradientCm * ((z - (u_snowlineM + topoShiftM)) / 100.0);
  float halfCover = u_halfCoverCm;
  float maxA = u_maxAlpha;

  if (u_hasPrior > 0.5) {
    vec2 puv = (merc - u_priorBounds.xy) / u_priorBounds.zw;
    if (puv.x >= 0.0 && puv.x <= 1.0 && puv.y >= 0.0 && puv.y <= 1.0) {
      vec3 pr = samplePriorBilinear(puv);
      if (pr.z > 0.15) {
        float priorCm = pr.x;
        float priorEleM = pr.y;
        float eleDeltaM = (z - priorEleM) * u_priorEleWeight;
        // High-res observed rasters (SLF 250 m / SNOWGRID 1 km) already resolve valleys & elevation:
        // trust measured depth directly and apply gentle micro-topo contrast (zeroed out on bare 0 cm ground).
        float topoWeight = u_priorEleWeight > 0.5 ? 1.0 : smoothstep(0.5, 12.0, priorCm) * 0.45;
        float downscaled =
          priorCm * u_liveAdjFactor +
          u_priorLapseCm * ((eleDeltaM - u_liveShiftM - topoShiftM * topoWeight) / 100.0);
        float blend = smoothstep(0.15, 0.85, pr.z);
        potentialCm = mix(potentialCm, downscaled, blend);
        halfCover = mix(halfCover, 10.0, blend);
        maxA = mix(maxA, 0.94, blend);
      }
    }
  }

  // Bernhardt & Schulz / Gruber cliff shedding modulated by concavity + snow depth
  float depthBonus = clamp(potentialCm / 80.0, 0.0, 4.0);
  float critSlope = u_cliffAngleDeg + 7.0 * concavity + depthBonus;
  float retention = 1.0 - smoothstep(critSlope - 6.5, critSlope + 5.5, slopeDeg);

  // Sparse micro-ledge snow streaks on rough >55° alpine faces (Sommer et al. 2015)
  float ledgeMask = smoothstep(0.24, 0.68, nMicro + 0.45 * concavity) * smoothstep(35.0, 120.0, potentialCm);
  float effRetention = clamp(retention + 0.15 * ledgeMask * (1.0 - retention), 0.0, 1.0);

  float heldCm = max(0.0, potentialCm) * effRetention;

  // Organic snowline & cliff-edge feathering via isotropic Simplex fBm
  float patchJitter = (10.0 * nMacro + 4.5 * nMicro) * effRetention * smoothstep(-16.0, 26.0, potentialCm);
  float finalCm = max(0.0, heldCm + patchJitter);

  // Crisp high-contrast snow-vs-bare transition (solid bright white snow next to cleanly exposed rock)
  float coverage = 0.0;
  if (finalCm > 1.5 && maxA > 0.0) {
    float edge = smoothstep(1.5, max(6.5, halfCover * 1.15), finalCm);
    float rich = 1.0 - exp(-pow(finalCm / max(3.5, halfCover * 0.75), 1.65));
    coverage = maxA * mix(edge, rich, 0.35);
  }

  // Silky bright alpine snow shading (pure white sunlit faces, crisp sky-blue shadows — zero grid noise)
  float ndotl = smoothstep(0.04, 0.88, dot(normal, normalize(u_lightDir)));
  float gullyAO = 1.0 - 0.07 * max(0.0, concavity);

  vec3 sunlitSnow = vec3(1.0, 1.0, 1.0);
  vec3 shadowSnow = vec3(0.76, 0.85, 0.96);
  vec3 realisticCol = clamp(
    mix(
      vec3(0.96, 0.98, 1.0),
      mix(shadowSnow, sunlitSnow, ndotl),
      u_shadeStrength
    ) * gullyAO,
    0.0,
    1.0
  );

  vec3 depthCol = depthRamp(finalCm) * (0.82 + 0.22 * ndotl) * gullyAO;
  vec3 rgb = mix(realisticCol, depthCol, u_styleDepth);

  float alpha = coverage * u_opacity;

  // Seamless edge feather on Near ring so it melts invisibly into the Far ring
  if (u_featherEdge > 0.0) {
    float edgeDist = min(min(v_uv.x, 1.0 - v_uv.x), min(v_uv.y, 1.0 - v_uv.y));
    alpha *= smoothstep(0.0, u_featherEdge, edgeDist);
  }

  // Punch out the Near interior on the Far ring so Far & Near never double-stack alpha or bleed blurry Far pixels
  if (u_hasHole > 0.5) {
    vec2 huv = (merc - u_holeRect.xy) / u_holeRect.zw;
    if (huv.x > 0.0 && huv.x < 1.0 && huv.y > 0.0 && huv.y < 1.0) {
      float hDist = min(min(huv.x, 1.0 - huv.x), min(huv.y, 1.0 - huv.y));
      alpha *= 1.0 - smoothstep(0.03, 0.12, hDist);
    }
  }

  // Premultiplied alpha output for crisp MapLibre CanvasSource blending
  fragColor = vec4(rgb * alpha, alpha);
}
`;

interface RingState {
  key: string;
  block: DemBlock;
  demTex: WebGLTexture;
  featTex: WebGLTexture;
  featFbo: WebGLFramebuffer;
  windKey: string;
  dayKey: number;
  ready: boolean;
}

function blockForBounds(
  view: { west: number; south: number; east: number; north: number },
  minZ: number,
  maxZ: number,
): DemBlock {
  const mx0 = lngToMercX(view.west);
  const mx1 = lngToMercX(view.east);
  const my0 = latToMercY(Math.min(85, view.north));
  const my1 = latToMercY(Math.max(-85, view.south));
  for (let z = maxZ; z > minZ; z--) {
    const n = 2 ** z;
    const x0 = Math.floor(mx0 * n);
    const x1 = Math.floor(mx1 * n);
    const y0 = Math.floor(my0 * n);
    const y1 = Math.floor(my1 * n);
    if (x1 - x0 >= ACROSS || y1 - y0 >= ACROSS) continue;
    const lead = (first: number, last: number, middle: number) =>
      last - first === 2 ? first : last === first ? first - 1 : middle * n - first < 1 ? first - 1 : first;
    return {
      z,
      x: lead(x0, x1, (mx0 + mx1) / 2),
      y: Math.max(0, Math.min(n - ACROSS, lead(y0, y1, (my0 + my1) / 2))),
    };
  }
  const n = 2 ** minZ;
  return {
    z: minZ,
    x: Math.floor(((mx0 + mx1) / 2) * n) - 1,
    y: Math.max(0, Math.min(n - ACROSS, Math.floor(((my0 + my1) / 2) * n) - 1)),
  };
}

function blockCorners(block: DemBlock): Quad {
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

export class GpuSnow {
  private glState: 'idle' | 'ready' | 'lost' | 'failed' = 'idle';

  private glCanvas: HTMLCanvasElement;
  private farCanvas: HTMLCanvasElement;
  private nearCanvas: HTMLCanvasElement;
  private farCtx: CanvasRenderingContext2D;
  private nearCtx: CanvasRenderingContext2D;
  private demCanvas: HTMLCanvasElement;
  private demCtx: CanvasRenderingContext2D;

  private gl: WebGL2RenderingContext | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private pass1Prog: WebGLProgram | null = null;
  private pass2Prog: WebGLProgram | null = null;
  private u1: Record<string, WebGLUniformLocation | null> = {};
  private u2: Record<string, WebGLUniformLocation | null> = {};

  private farRing: RingState | null = null;
  private nearRing: RingState | null = null;
  private priorTex: WebGLTexture | null = null;
  private priorBounds: [number, number, number, number] | null = null;
  private priorEleWeight = 1;
  private priorLapseCm = 10;

  private mounted = false;
  private visible = false;
  private pauseHandler: (() => void) | null = null;
  private updateToken = 0;

  private lastState: EstimatedSnowState | null = null;
  private autoWindDeg: number | null = null;
  private sunSync: SunLightSync = { enabled: false, azimuthRad: 315 * RAD, altitudeRad: 38 * RAD };
  private dayOfYear = dayOfYearOf();

  constructor(private map: maplibregl.Map) {
    this.glCanvas = document.createElement('canvas');
    this.glCanvas.width = OUT_SIZE;
    this.glCanvas.height = OUT_SIZE;

    this.farCanvas = document.createElement('canvas');
    this.farCanvas.width = OUT_SIZE;
    this.farCanvas.height = OUT_SIZE;
    this.farCtx = this.farCanvas.getContext('2d')!;

    this.nearCanvas = document.createElement('canvas');
    this.nearCanvas.width = OUT_SIZE;
    this.nearCanvas.height = OUT_SIZE;
    this.nearCtx = this.nearCanvas.getContext('2d')!;

    this.demCanvas = document.createElement('canvas');
    this.demCanvas.width = DEM_SIZE;
    this.demCanvas.height = DEM_SIZE;
    this.demCtx = this.demCanvas.getContext('2d')!;

    // A lost context (common on phones in the background) takes every GL object with it: drop
    // them and build afresh on the next use once the browser gives the context back.
    this.glCanvas.addEventListener('webglcontextlost', (event) => {
      event.preventDefault(); // ask for it back
      this.glState = 'lost';
      this.updateToken++;
      this.gl = null;
      this.vao = null;
      this.pass1Prog = null;
      this.pass2Prog = null;
      this.u1 = {};
      this.u2 = {};
      this.farRing = null;
      this.nearRing = null;
      this.priorTex = null;
    });
    this.glCanvas.addEventListener('webglcontextrestored', () => {
      if (this.glState !== 'lost') return;
      this.glState = 'idle';
      if (this.visible && this.lastState) void this.update(this.lastState);
    });
  }

  /** Whether WebGL2 works here. The context is only made on first use: most visits never need it. */
  get supported(): boolean {
    if (this.glState === 'idle') {
      const gl = this.glCanvas.getContext('webgl2', {
        alpha: true,
        premultipliedAlpha: true,
        preserveDrawingBuffer: true,
        antialias: false,
      });
      this.glState = gl && !gl.isContextLost() && this.initGl(gl) ? 'ready' : gl?.isContextLost() ? 'lost' : 'failed';
    }
    return this.glState === 'ready';
  }

  private compileProgram(gl: WebGL2RenderingContext, vertSrc: string, fragSrc: string): WebGLProgram | null {
    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        console.warn('[gpuSnow] shader compile error:', gl.getShaderInfoLog(sh));
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };
    const vs = compile(gl.VERTEX_SHADER, vertSrc);
    const fs = compile(gl.FRAGMENT_SHADER, fragSrc);
    if (!vs || !fs) return null;
    const prog = gl.createProgram()!;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.warn('[gpuSnow] program link error:', gl.getProgramInfoLog(prog));
      return null;
    }
    return prog;
  }

  private makeRing(gl: WebGL2RenderingContext): RingState {
    const demTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, demTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    const featTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, featTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, FEAT_SIZE, FEAT_SIZE, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);

    const featFbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, featFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, featTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    return { key: '', block: { z: 10, x: 0, y: 0 }, demTex, featTex, featFbo, windKey: '', dayKey: -1, ready: false };
  }

  private initGl(gl: WebGL2RenderingContext): boolean {
    const p1 = this.compileProgram(gl, PASS1_VERT, PASS1_FRAG);
    const p2 = this.compileProgram(gl, PASS2_VERT, PASS2_FRAG);
    if (!p1 || !p2) return false;

    this.gl = gl;
    this.pass1Prog = p1;
    this.pass2Prog = p2;

    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    const buf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(p1, 'a_pos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    this.vao = vao;

    for (const name of ['u_dem', 'u_mercY0', 'u_span', 'u_sunVec', 'u_windDir', 'u_hasWind']) {
      this.u1[name] = gl.getUniformLocation(p1, name);
    }
    for (const name of [
      'u_dem',
      'u_feat',
      'u_prior',
      'u_subOffset',
      'u_subScale',
      'u_blockMerc0',
      'u_blockSpan',
      'u_featherEdge',
      'u_worldOrigin',
      'u_hasHole',
      'u_holeRect',
      'u_snowlineM',
      'u_gradientCm',
      'u_baseBoostCm',
      'u_halfCoverCm',
      'u_maxAlpha',
      'u_cliffAngleDeg',
      'u_solarOffsetM',
      'u_curvOffsetM',
      'u_windOffsetM',
      'u_styleDepth',
      'u_opacity',
      'u_hasPrior',
      'u_priorBounds',
      'u_priorEleWeight',
      'u_priorLapseCm',
      'u_liveAdjFactor',
      'u_liveShiftM',
      'u_lightDir',
      'u_shadeStrength',
    ]) {
      this.u2[name] = gl.getUniformLocation(p2, name);
    }

    this.farRing = this.makeRing(gl);
    this.nearRing = this.makeRing(gl);

    this.priorTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.priorTex);
    // GL_NEAREST is required because R,G pack a 16-bit depth value; bilinear interpolation is done post-decode in PASS2_FRAG.
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
    if (this.prior) this.uploadPrior(); // set before the context was made (or before it was lost)

    return true;
  }

  setSunSync(sync: SunLightSync, date?: Date): void {
    this.sunSync = sync;
    if (date) this.dayOfYear = dayOfYearOf(date);
    if (this.visible && this.lastState) this.render(this.lastState);
  }

  setPrior(prior: GpuPriorData | null, autoWindDeg: number | null): void {
    this.autoWindDeg = autoWindDeg;
    this.prior = prior;
    if (!this.gl || !this.priorTex) return;
    this.uploadPrior();
    if (this.visible && this.lastState) this.render(this.lastState);
  }

  private prior: GpuPriorData | null = null;

  private uploadPrior(): void {
    const gl = this.gl!;
    const prior = this.prior;
    gl.bindTexture(gl.TEXTURE_2D, this.priorTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
    if (prior) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, prior.width, prior.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, prior.rgba);
      this.priorBounds = prior.mercBounds;
      this.priorEleWeight = prior.useEleDownscale === false ? 0 : 1;
      this.priorLapseCm = prior.lapseCmPer100m ?? (prior.useEleDownscale === false ? 7 : 10);
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
      this.priorBounds = null;
      this.priorEleWeight = 1;
      this.priorLapseCm = 10;
    }
  }

  setVisible(on: boolean): void {
    if (this.visible === on || (on && !this.supported)) return;
    this.visible = on;
    for (const lid of [FAR_LAYER_ID, NEAR_LAYER_ID]) {
      if (this.map.getLayer(lid)) this.map.setLayoutProperty(lid, 'visibility', on ? 'visible' : 'none');
    }
    if (!on) {
      this.cancelPause();
      (this.map.getSource(FAR_SOURCE_ID) as CanvasSource | undefined)?.pause();
      (this.map.getSource(NEAR_SOURCE_ID) as CanvasSource | undefined)?.pause();
    } else if (this.lastState) {
      this.render(this.lastState);
    }
  }

  private cancelPause(): void {
    if (this.pauseHandler) {
      this.map.off('render', this.pauseHandler);
      this.pauseHandler = null;
    }
  }

  private ensureLayers(farCoords: Quad, nearCoords: Quad): void {
    if (this.mounted && this.map.getSource(FAR_SOURCE_ID) && this.map.getSource(NEAR_SOURCE_ID)) return;
    this.mounted = true;
    const before = this.map.getLayer(SLOT.snow) ? SLOT.snow : SLOT.overlay;
    if (!this.map.getSource(FAR_SOURCE_ID)) {
      this.map.addSource(FAR_SOURCE_ID, { type: 'canvas', canvas: this.farCanvas, coordinates: farCoords, animate: false });
      this.map.addLayer(
        {
          id: FAR_LAYER_ID,
          type: 'raster',
          source: FAR_SOURCE_ID,
          layout: { visibility: this.visible ? 'visible' : 'none' },
          paint: { 'raster-opacity': 1, 'raster-fade-duration': 0 },
        },
        before,
      );
    }
    if (!this.map.getSource(NEAR_SOURCE_ID)) {
      this.map.addSource(NEAR_SOURCE_ID, { type: 'canvas', canvas: this.nearCanvas, coordinates: nearCoords, animate: false });
      this.map.addLayer(
        {
          id: NEAR_LAYER_ID,
          type: 'raster',
          source: NEAR_SOURCE_ID,
          layout: { visibility: this.visible ? 'visible' : 'none' },
          paint: { 'raster-opacity': 1, 'raster-fade-duration': 0 },
        },
        before,
      );
    }
  }

  private uploadDem(ring: RingState, loaded: { block: DemBlock; tiles: { col: number; row: number; bmp: ImageBitmap | null }[] }): void {
    const gl = this.gl!;
    const ctx = this.demCtx;
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = 'rgb(128, 0, 0)'; // sea level fallback for out-of-bounds tiles
    ctx.fillRect(0, 0, DEM_SIZE, DEM_SIZE);
    for (const t of loaded.tiles) {
      if (t.bmp && t.bmp.width) ctx.drawImage(t.bmp, t.col * TILE, t.row * TILE, TILE, TILE);
    }
    gl.bindTexture(gl.TEXTURE_2D, ring.demTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.demCanvas);
    ring.block = loaded.block;
    ring.key = `${loaded.block.z}:${loaded.block.x}:${loaded.block.y}`;
    ring.windKey = ''; // force Pass 1 bake
    ring.ready = true;
  }

  private bakeFeatures(ring: RingState, state: EstimatedSnowState): void {
    const gl = this.gl!;
    if (!ring.ready || !this.pass1Prog) return;
    const windDeg = resolveWindDeg(state.windDir, this.autoWindDeg);
    const windKey = windDeg === null ? 'off' : String(Math.round(windDeg));
    if (ring.windKey === windKey && ring.dayKey === this.dayOfYear) return;

    const n = 2 ** ring.block.z;
    const mercY0 = ring.block.y / n;
    const span = ACROSS / n;
    const centerLat = mercYToLat(mercY0 + span * 0.5);
    const sunArc = solarArcVectors(centerLat, this.dayOfYear);
    const sunArr = new Float32Array(20);
    for (let i = 0; i < 5; i++) {
      sunArr[i * 4 + 0] = sunArc[i].dx;
      sunArr[i * 4 + 1] = sunArc[i].dy;
      sunArr[i * 4 + 2] = sunArc[i].dz;
      sunArr[i * 4 + 3] = sunArc[i].weight;
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, ring.featFbo);
    gl.viewport(0, 0, FEAT_SIZE, FEAT_SIZE);
    gl.useProgram(this.pass1Prog);
    gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, ring.demTex);

    gl.uniform1i(this.u1.u_dem, 0);
    gl.uniform1f(this.u1.u_mercY0, mercY0);
    gl.uniform1f(this.u1.u_span, span);
    gl.uniform4fv(this.u1.u_sunVec, sunArr);
    if (windDeg !== null) {
      // Meteorological wind direction = direction wind comes FROM (upwind vector: 0° = N -> (0, -1), 90° = E -> (+1, 0))
      const r = windDeg * RAD;
      gl.uniform2f(this.u1.u_windDir, Math.sin(r), -Math.cos(r));
      gl.uniform1f(this.u1.u_hasWind, 1);
    } else {
      gl.uniform2f(this.u1.u_windDir, 0, 0);
      gl.uniform1f(this.u1.u_hasWind, 0);
    }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    ring.windKey = windKey;
    ring.dayKey = this.dayOfYear;
  }

  /** Computes the optimal dynamic viewport crop inside the Near block for sharp foreground snow over high-res aerials. */
  private nearSubWindow(block: DemBlock): {
    offset: [number, number];
    scale: [number, number];
    mercRect: [number, number, number, number];
    coords: Quad;
  } {
    const n = 2 ** block.z;
    const bMx0 = block.x / n;
    const bMy0 = block.y / n;
    const bSpan = ACROSS / n;
    const zoom = this.map.getZoom();

    // Target Mercator half-span around camera focus: tight enough to stay razor-sharp at 1536×1536,
    // wide enough to cover the foreground before seamlessly handing off to the Far horizon ring.
    const center = this.map.getCenter();
    const cx = lngToMercX(center.lng);
    const cy = latToMercY(Math.max(-85, Math.min(85, center.lat)));
    const targetHalf = 1.65 / 2 ** zoom;

    if (targetHalf * 2 >= bSpan * 0.92) {
      return {
        offset: [0, 0],
        scale: [1, 1],
        mercRect: [bMx0, bMy0, bSpan, bSpan],
        coords: blockCorners(block),
      };
    }

    const clampedHalf = Math.max(bSpan * 0.12, Math.min(bSpan * 0.5, targetHalf));
    const span = Math.min(bSpan, clampedHalf * 2);
    const mx0 = Math.max(bMx0, Math.min(bMx0 + bSpan - span, cx - clampedHalf));
    const my0 = Math.max(bMy0, Math.min(bMy0 + bSpan - span, cy - clampedHalf));

    const ox = (mx0 - bMx0) / bSpan;
    const oy = (my0 - bMy0) / bSpan;
    const sc = span / bSpan;
    const west = mercXToLng(mx0);
    const east = mercXToLng(mx0 + span);
    const north = mercYToLat(my0);
    const south = mercYToLat(my0 + span);
    return {
      offset: [ox, oy],
      scale: [sc, sc],
      mercRect: [mx0, my0, span, span],
      coords: [
        [west, north],
        [east, north],
        [east, south],
        [west, south],
      ],
    };
  }

  /** Refresh DEM blocks for the current viewport and render immediately. */
  async update(state: EstimatedSnowState): Promise<void> {
    this.lastState = state;
    if (!this.supported || !this.gl || !this.farRing || !this.nearRing) return;
    const token = ++this.updateToken;

    const farView = groundBounds(this.map, 70);
    const center = this.map.getCenter();
    const zoom = this.map.getZoom();

    // Anchor the 3×3 Near ring directly around the camera focus at full screen zoom (up to z15),
    // so foreground snow stays crisp instead of being forced down to coarse z11 blocks by horizon bounds.
    const desiredNearZ = Math.max(10, Math.min(MAX_NEAR_Z, Math.round(zoom)));
    const nearN = 2 ** desiredNearZ;
    const nearCx = Math.floor(lngToMercX(center.lng) * nearN);
    const nearCy = Math.floor(latToMercY(Math.max(-85, Math.min(85, center.lat))) * nearN);
    const desiredNear: DemBlock = {
      z: desiredNearZ,
      x: nearCx - 1,
      y: Math.max(0, Math.min(nearN - ACROSS, nearCy - 1)),
    };
    const desiredFar = blockForBounds(farView, MIN_FAR_Z, Math.min(DEM_GLOBAL_MAX_Z, Math.max(MIN_FAR_Z, desiredNear.z - 2)));

    const farKey = `${desiredFar.z}:${desiredFar.x}:${desiredFar.y}`;
    const nearKey = `${desiredNear.z}:${desiredNear.x}:${desiredNear.y}`;

    const tasks: Promise<void>[] = [];
    if (!this.farRing.ready || this.farRing.key !== farKey) {
      tasks.push(
        fetchDemBlock(desiredFar, ACROSS).then((loaded) => {
          if (token !== this.updateToken || !this.farRing) return;
          this.uploadDem(this.farRing, loaded);
        }),
      );
    }
    if (!this.nearRing.ready || this.nearRing.key !== nearKey) {
      tasks.push(
        fetchDemBlock(desiredNear, ACROSS).then((loaded) => {
          if (token !== this.updateToken || !this.nearRing) return;
          this.uploadDem(this.nearRing, loaded);
        }),
      );
    }

    if (tasks.length) await Promise.all(tasks);
    if (token !== this.updateToken || !this.farRing.ready || !this.nearRing.ready) return;

    this.render(state);
  }

  private renderRing(
    ring: RingState,
    targetCtx: CanvasRenderingContext2D,
    state: EstimatedSnowState,
    subOffset: [number, number],
    subScale: [number, number],
    featherEdge: number,
    worldOrigin: [number, number],
    holeRect: [number, number, number, number] | null,
  ): void {
    const gl = this.gl!;
    if (!ring.ready || !this.pass2Prog) return;
    this.bakeFeatures(ring, state);

    const n = 2 ** ring.block.z;
    const bMx0 = ring.block.x / n;
    const bMy0 = ring.block.y / n;
    const bSpan = ACROSS / n;

    const curve = snowAmountToCurve(
      state.mode === 'live' ? Math.max(0, Math.min(100, 55 + state.liveAdjustPct * 0.5)) : state.amount,
    );
    const { solarOffsetM, curvOffsetM, windOffsetM } = snowPhysicsWeights(state);

    // Light direction synced with SunController when active, else matching NW hillshade (315°, alt 38°)
    const az = this.sunSync.enabled ? this.sunSync.azimuthRad : 315 * RAD;
    const alt = this.sunSync.enabled ? Math.max(12 * RAD, this.sunSync.altitudeRad) : 38 * RAD;
    const lx = Math.sin(az) * Math.cos(alt);
    const ly = -Math.cos(az) * Math.cos(alt);
    const lz = Math.sin(alt);
    // Self-shading keeps 3D relief sculpted when Sunlight is OFF, and yields cleanly to SLOT.shadow when ON
    const shadeStrength = this.sunSync.enabled ? 0.24 : 0.65;

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, OUT_SIZE, OUT_SIZE);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    gl.useProgram(this.pass2Prog);
    gl.bindVertexArray(this.vao);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, ring.demTex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, ring.featTex);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.priorTex);

    const u = this.u2;
    gl.uniform1i(u.u_dem, 0);
    gl.uniform1i(u.u_feat, 1);
    gl.uniform1i(u.u_prior, 2);
    gl.uniform2f(u.u_subOffset, subOffset[0], subOffset[1]);
    gl.uniform2f(u.u_subScale, subScale[0], subScale[1]);
    gl.uniform2f(u.u_blockMerc0, bMx0, bMy0);
    gl.uniform1f(u.u_blockSpan, bSpan);
    gl.uniform1f(u.u_featherEdge, featherEdge);
    gl.uniform2f(u.u_worldOrigin, worldOrigin[0], worldOrigin[1]);
    gl.uniform1f(u.u_hasHole, holeRect ? 1 : 0);
    if (holeRect) {
      gl.uniform4f(u.u_holeRect, holeRect[0], holeRect[1], holeRect[2], holeRect[3]);
    } else {
      gl.uniform4f(u.u_holeRect, 0, 0, 1, 1);
    }

    gl.uniform1f(u.u_snowlineM, state.mode === 'live' ? state.snowlineM + state.liveSnowlineShiftM : state.snowlineM);
    gl.uniform1f(u.u_gradientCm, curve.gradientCmPer100m);
    gl.uniform1f(u.u_baseBoostCm, curve.baseBoostCm);
    gl.uniform1f(u.u_halfCoverCm, curve.halfCoverCm);
    gl.uniform1f(u.u_maxAlpha, curve.maxAlpha);
    gl.uniform1f(u.u_cliffAngleDeg, state.cliffAngleDeg);
    gl.uniform1f(u.u_solarOffsetM, solarOffsetM);
    gl.uniform1f(u.u_curvOffsetM, curvOffsetM);
    gl.uniform1f(u.u_windOffsetM, windOffsetM);
    gl.uniform1f(u.u_styleDepth, state.style === 'depth' ? 1 : 0);
    gl.uniform1f(u.u_opacity, state.opacity);

    const usePrior = state.mode === 'live' && this.priorBounds !== null;
    gl.uniform1f(u.u_hasPrior, usePrior ? 1 : 0);
    if (this.priorBounds) {
      gl.uniform4f(u.u_priorBounds, this.priorBounds[0], this.priorBounds[1], this.priorBounds[2], this.priorBounds[3]);
    } else {
      gl.uniform4f(u.u_priorBounds, 0, 0, 1, 1);
    }
    gl.uniform1f(u.u_priorEleWeight, this.priorEleWeight);
    gl.uniform1f(u.u_priorLapseCm, this.priorLapseCm);
    gl.uniform1f(u.u_liveAdjFactor, Math.max(0, 1 + state.liveAdjustPct / 100));
    gl.uniform1f(u.u_liveShiftM, state.liveSnowlineShiftM);

    gl.uniform3f(u.u_lightDir, lx, ly, lz);
    gl.uniform1f(u.u_shadeStrength, shadeStrength);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    targetCtx.clearRect(0, 0, OUT_SIZE, OUT_SIZE);
    targetCtx.drawImage(this.glCanvas, 0, 0);
  }

  /** Fast 60 fps uniform-only re-render for slider drags (< 1.5 ms GPU). */
  render(state: EstimatedSnowState): void {
    this.lastState = state;
    if (!this.supported || !this.gl || !this.farRing?.ready || !this.nearRing?.ready) return;

    const farCoords = blockCorners(this.farRing.block);
    const nearWin = this.nearSubWindow(this.nearRing.block);
    // Quantized shared Mercator origin keeps world-space Simplex noise identical across Far & Near rings with zero wrap seams.
    const center = this.map.getCenter();
    const worldOrigin: [number, number] = [
      Math.floor(lngToMercX(center.lng) * 256) / 256,
      Math.floor(latToMercY(Math.max(-85, Math.min(85, center.lat))) * 256) / 256,
    ];

    this.renderRing(this.farRing, this.farCtx, state, [0, 0], [1, 1], 0, worldOrigin, nearWin.mercRect);
    this.renderRing(this.nearRing, this.nearCtx, state, nearWin.offset, nearWin.scale, 0.12, worldOrigin, null);

    this.ensureLayers(farCoords, nearWin.coords);
    const farSrc = this.map.getSource(FAR_SOURCE_ID) as CanvasSource | undefined;
    const nearSrc = this.map.getSource(NEAR_SOURCE_ID) as CanvasSource | undefined;
    farSrc?.setCoordinates(farCoords);
    nearSrc?.setCoordinates(nearWin.coords);

    if (this.visible && farSrc && nearSrc) {
      this.cancelPause();
      farSrc.play();
      nearSrc.play();
      const onRender = () => {
        this.pauseHandler = null;
        farSrc.pause();
        nearSrc.pause();
      };
      this.pauseHandler = onRender;
      this.map.once('render', onRender);
      this.map.triggerRepaint();
    }
  }
}
