// One light model for both shadow renderers (the worker's tiles and the live GPU preview), so
// that swapping between them does not show.
//
// A pixel's brightness is skylight, which reaches everything, plus sunlight where the sun is
// seen: brightness = ambient × skyRelief + (1 − ambient) × direct × lit. Sunlight weakens and
// reddens toward the horizon and ends when the sun is hidden; skylight holds through sunset and
// fades over twilight. Nothing gets brighter as the sun goes down: a slope loses its sunlight,
// then everything loses the skylight together. In between lies the afterglow: flat, rose-tinted
// light from the sky where the sun went down.
//
// The GPU shader computes the same per pixel: LIGHT_GLSL below must stay in step with sunLight().

export type RGB = readonly [number, number, number];

export const LIGHT = {
  /** Skylight by day, as a share of full daylight: how light a cast shadow stays. */
  ambientDay: 0.3,
  ambientNight: 0.03,
  /** Sun altitudes (degrees) between which the skylight fades. */
  ambientFade: [-8, 2.5],
  /** Sunlight left at the horizon, and the altitude from which it is at full strength. */
  directLow: 0.32,
  directFull: 14,
  /** Cosine of incidence below which a sunlit slope starts to darken, and how dark it may get from its angle alone. */
  grazing: 0.14,
  slopeShade: 0.45,
  /** How much the skylight depends on a slope facing the bright part of the sky (it keeps the relief readable in shadow and after sunset). */
  skyRelief: [0.12, 0.42],
  /** Height of the bright part of the sky above the horizon, degrees. */
  skyHeight: 25,
  warmDay: [255, 226, 170] as RGB,
  warmGold: [255, 150, 60] as RGB,
  warmCrimson: [236, 78, 40] as RGB,
  /** Strength of the warm tint on sunlit ground: by day, at golden hour. */
  warmth: [0.06, 0.5],
  glow: [255, 150, 125] as RGB,
  /** Strength of the afterglow tint at its peak, and the altitudes it rises and fades between. */
  glowAlpha: 0.1,
  glowRise: [-6.5, -1.2],
  glowFade: [-0.5, 3.5],
  shadeDay: [10, 16, 48] as RGB,
  shadeGolden: [26, 24, 62] as RGB,
  // Kept dark: over dark ground a lighter shade would brighten the picture after sunset.
  shadeTwilight: [46, 35, 72] as RGB,
  shadeNight: [7, 10, 30] as RGB,
} as const;

export const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};
const mix3 = (a: RGB, b: RGB, t: number): [number, number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

export interface SunLight {
  /** Skylight reaching everything, 0–1. */
  ambient: number;
  /** Sunlight reaching ground that sees the sun, 0–1 (of what skylight leaves). */
  direct: number;
  /** Strength of the slope dependence of the skylight. */
  relief: number;
  /** Tint of sunlit ground and its strength. */
  warm: [number, number, number];
  warmth: number;
  /** Strength of the afterglow tint. */
  glow: number;
  /** Colour of what is dark. */
  shade: [number, number, number];
}

/** The light for a sun altitude in degrees. */
export function sunLight(altDeg: number): SunLight {
  const L = LIGHT;
  const golden = 1 - smoothstep(2, 16, altDeg);
  const deepRed = 1 - smoothstep(0, 5, altDeg);
  return {
    ambient: L.ambientNight + (L.ambientDay - L.ambientNight) * smoothstep(L.ambientFade[0], L.ambientFade[1], altDeg),
    direct: (L.directLow + (1 - L.directLow) * smoothstep(0, L.directFull, altDeg)) * smoothstep(-2.6, -0.2, altDeg),
    relief: L.skyRelief[0] + (L.skyRelief[1] - L.skyRelief[0]) * smoothstep(-9, -3, altDeg),
    warm: mix3(mix3(L.warmDay, L.warmGold, golden), L.warmCrimson, deepRed),
    warmth: L.warmth[0] + (L.warmth[1] - L.warmth[0]) * golden,
    glow: L.glowAlpha * smoothstep(L.glowRise[0], L.glowRise[1], altDeg) * (1 - smoothstep(L.glowFade[0], L.glowFade[1], altDeg)),
    shade: mix3(L.shadeNight, mix3(L.shadeTwilight, mix3(L.shadeDay, L.shadeGolden, golden), smoothstep(-3, 1, altDeg)), smoothstep(-9, -3, altDeg)),
  };
}

/**
 * One pixel: premultiplied-free RGBA (0–255 colour, 0–1 alpha) of the overlay.
 * `cast`: hidden share of the sun disc (0–1); `incidence`: cosine between the slope's normal and
 * the sun; `sky`: cosine between the normal and the bright part of the sky.
 */
export function shadePixel(light: SunLight, cast: number, incidence: number, sky: number, out: Uint8ClampedArray, q: number): void {
  let facing = incidence / LIGHT.grazing;
  facing = facing < 0 ? 0 : facing > 1 ? 1 : facing;
  facing = facing * facing * (3 - 2 * facing);
  const lit = (1 - cast) * (1 - (1 - facing) * LIGHT.slopeShade);
  const towardSky = 0.5 + 0.5 * sky;
  const sun = (1 - light.ambient) * light.direct * lit;
  const bright = light.ambient * (1 - light.relief * (1 - towardSky)) + sun;
  const dark = bright > 1 ? 0 : 1 - bright;
  const warm = sun * light.warmth * (0.65 + 0.35 * facing);
  const glow = light.glow * (0.45 + 0.55 * towardSky) * (1 - 0.5 * dark);
  const alpha = Math.min(1, dark + warm + glow);
  if (alpha <= 1e-4) {
    out[q] = out[q + 1] = out[q + 2] = out[q + 3] = 0;
    return;
  }
  const sum = dark + warm + glow;
  out[q] = (light.shade[0] * dark + light.warm[0] * warm + LIGHT.glow[0] * glow) / sum;
  out[q + 1] = (light.shade[1] * dark + light.warm[1] * warm + LIGHT.glow[1] * glow) / sum;
  out[q + 2] = (light.shade[2] * dark + light.warm[2] * warm + LIGHT.glow[2] * glow) / sum;
  out[q + 3] = alpha * 255;
}

const f = (n: number): string => (Number.isInteger(n) ? `${n}.0` : String(n));
const v3 = (c: RGB): string => `vec3(${c.map((n) => f(n / 255)).join(', ')})`;

/**
 * The same model for the shader: `vec4 shadeLight(float altDeg, float cast, float incidence, float sky)`
 * returns premultiplied RGBA.
 */
export const LIGHT_GLSL = `
vec4 shadeLight(float altDeg, float hidden, float incidence, float sky) {
  float golden = 1.0 - smoothstep(2.0, 16.0, altDeg);
  float deepRed = 1.0 - smoothstep(0.0, 5.0, altDeg);
  float ambient = ${f(LIGHT.ambientNight)} + ${f(LIGHT.ambientDay - LIGHT.ambientNight)} * smoothstep(${f(LIGHT.ambientFade[0])}, ${f(LIGHT.ambientFade[1])}, altDeg);
  float direct = (${f(LIGHT.directLow)} + ${f(1 - LIGHT.directLow)} * smoothstep(0.0, ${f(LIGHT.directFull)}, altDeg)) * smoothstep(-2.6, -0.2, altDeg);
  float relief = ${f(LIGHT.skyRelief[0])} + ${f(LIGHT.skyRelief[1] - LIGHT.skyRelief[0])} * smoothstep(-9.0, -3.0, altDeg);
  vec3 warmCol = mix(mix(${v3(LIGHT.warmDay)}, ${v3(LIGHT.warmGold)}, golden), ${v3(LIGHT.warmCrimson)}, deepRed);
  float warmth = ${f(LIGHT.warmth[0])} + ${f(LIGHT.warmth[1] - LIGHT.warmth[0])} * golden;
  float glowA = ${f(LIGHT.glowAlpha)} * smoothstep(${f(LIGHT.glowRise[0])}, ${f(LIGHT.glowRise[1])}, altDeg) * (1.0 - smoothstep(${f(LIGHT.glowFade[0])}, ${f(LIGHT.glowFade[1])}, altDeg));
  vec3 shadeCol = mix(${v3(LIGHT.shadeNight)}, mix(${v3(LIGHT.shadeTwilight)}, mix(${v3(LIGHT.shadeDay)}, ${v3(LIGHT.shadeGolden)}, golden), smoothstep(-3.0, 1.0, altDeg)), smoothstep(-9.0, -3.0, altDeg));

  float facing = clamp(incidence / ${f(LIGHT.grazing)}, 0.0, 1.0);
  facing = facing * facing * (3.0 - 2.0 * facing);
  float lit = (1.0 - hidden) * (1.0 - (1.0 - facing) * ${f(LIGHT.slopeShade)});
  float towardSky = 0.5 + 0.5 * sky;
  float sun = (1.0 - ambient) * direct * lit;
  float dark = clamp(1.0 - (ambient * (1.0 - relief * (1.0 - towardSky)) + sun), 0.0, 1.0);
  float warm = sun * warmth * (0.65 + 0.35 * facing);
  float glow = glowA * (0.45 + 0.55 * towardSky) * (1.0 - 0.5 * dark);
  float sum = dark + warm + glow;
  float alpha = min(1.0, sum);
  vec3 col = (shadeCol * dark + warmCol * warm + ${v3(LIGHT.glow)} * glow) / max(sum, 1e-4);
  return vec4(col * alpha, alpha);
}
`;
