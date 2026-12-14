// Unified crisp inline SVG icon system (viewBox 0 0 24 24) shared across sidebar layer rows,
// base map quick switchers, and right-side hot tools so every layer is instantly distinguishable.

export const LAYER_ICON_SVG = {
  // ── Base map categories ──
  baseTopo:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<rect x="3" y="4" width="18" height="16" rx="2" fill="none" stroke="currentColor" stroke-width="1.7"/>` +
    `<path d="M5 14c2.5-3.5 5-3.5 7 0s4.5 2 7-2.5" fill="none" stroke="#16a34a" stroke-width="1.6" stroke-linecap="round"/>` +
    `<path d="M5 10c2.2-2.2 4.5-2.2 6.8.2s4.2 1.8 7.2-1.8" fill="none" stroke="#ca8a04" stroke-width="1.4" stroke-linecap="round"/>` +
    `</svg>`,
  baseWinter:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<rect x="3" y="4" width="18" height="16" rx="2" fill="#e0f2fe" fill-opacity="0.35" stroke="currentColor" stroke-width="1.7"/>` +
    `<path d="M12 7v10M7.7 9.5l8.6 5M16.3 9.5l-8.6 5" stroke="#0284c7" stroke-width="1.7" stroke-linecap="round"/>` +
    `</svg>`,
  baseAerial:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<rect x="3" y="4" width="18" height="16" rx="2" fill="none" stroke="currentColor" stroke-width="1.7"/>` +
    `<path d="M4.5 17.5l4.8-6 3.5 4 2.7-3 4 5z" fill="#15803d" fill-opacity="0.75"/>` +
    `<circle cx="16.5" cy="8.5" r="1.8" fill="#eab308"/>` +
    `</svg>`,
  baseSatDate:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<path d="M9.5 14.5l5-5M5 10l4-4 3 3-4 4-3-3zm10 4l4-4 3 3-4 4-3-3z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>` +
    `<circle cx="7" cy="18" r="2.2" fill="#0ea5e9"/>` +
    `</svg>`,
  baseVector:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<path d="M5 17L10 7l5 7 4-6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>` +
    `<circle cx="5" cy="17" r="2" fill="#2563eb"/>` +
    `<circle cx="10" cy="7" r="2" fill="#2563eb"/>` +
    `<circle cx="15" cy="14" r="2" fill="#2563eb"/>` +
    `<circle cx="19" cy="8" r="2" fill="#2563eb"/>` +
    `</svg>`,
  baseGrey:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<rect x="3" y="4" width="18" height="16" rx="2" fill="currentColor" fill-opacity="0.16" stroke="currentColor" stroke-width="1.7"/>` +
    `<path d="M9 4v16M15 4v16" stroke="currentColor" stroke-width="1.2" stroke-opacity="0.5"/>` +
    `</svg>`,
  baseRelief:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<path d="M2.5 19L9.5 7l4.5 7 3-4.5L21.5 19z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>` +
    `<path d="M9.5 7l2.6 4.1L10 12.2 8.2 10.6z" fill="#64748b"/>` +
    `</svg>`,

  // ── Snow & computed terrain ──
  estSnow:
    // A peak under snow: white cover over blue-shaded rock.
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<path d="M1.5 20.5L9 7.5l3.2 5 2.8-4 7.5 12z" fill="#64748b"/>` +
    `<path d="M9 7.5l-3.6 6.3 1.9-.9 1.6 1.4 1.7-1.6 1.8 1.4 1.1-1.1z" fill="#f8fafc" stroke="#38bdf8" stroke-width="0.9" stroke-linejoin="round"/>` +
    `<path d="M15 8.5l-2.1 3 1.3-.4 1.1 1 1-.9 1.2.6z" fill="#f8fafc" stroke="#38bdf8" stroke-width="0.9" stroke-linejoin="round"/>` +
    `<path d="M18.5 2.5v5M16.3 3.75l4.4 2.5M20.7 3.75l-4.4 2.5" stroke="#38bdf8" stroke-width="1.3" stroke-linecap="round"/>` +
    `</svg>`,
  snowDepth:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<rect x="4" y="13" width="3.5" height="7" rx="0.8" fill="#7dd3fc"/>` +
    `<rect x="10.2" y="9" width="3.5" height="11" rx="0.8" fill="#38bdf8"/>` +
    `<rect x="16.5" y="4.5" width="3.5" height="15.5" rx="0.8" fill="#2563eb"/>` +
    `</svg>`,
  snowFresh:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<path d="M6.5 13a4 4 0 0 1 .7-7.9A5.2 5.2 0 0 1 17.5 7a3.2 3.2 0 0 1 .5 6.3H6.5z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>` +
    `<circle cx="8" cy="17.5" r="1.4" fill="#38bdf8"/>` +
    `<circle cx="12" cy="19.5" r="1.4" fill="#38bdf8"/>` +
    `<circle cx="16" cy="17.5" r="1.4" fill="#38bdf8"/>` +
    `</svg>`,
  satelliteSnow:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<path d="M13 7l4 4-3.5 3.5-4-4z" fill="#38bdf8" fill-opacity="0.4" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>` +
    `<path d="M6 6l3 3M15 15l3 3M4 15a6 6 0 0 1 5 5M4 18.5a2.5 2.5 0 0 1 2 2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>` +
    `</svg>`,
  sweWave:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<path d="M12 3.5C8.5 8.5 6.5 11.4 6.5 14.5a5.5 5.5 0 0 0 11 0c0-3.1-2-6-5.5-11z" fill="#0ea5e9" fill-opacity="0.3" stroke="#0284c7" stroke-width="1.7" stroke-linejoin="round"/>` +
    `<path d="M9.5 15.2a2.5 2.5 0 0 0 2.5 2.3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>` +
    `</svg>`,
  glacier:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<path d="M2.5 19L9 6l4.5 6.5L16.5 9 21.5 19z" fill="#bae6fd" fill-opacity="0.55" stroke="#0284c7" stroke-width="1.6" stroke-linejoin="round"/>` +
    `<path d="M9 12l2.5 3.5L9.5 19" fill="none" stroke="#0369a1" stroke-width="1.4" stroke-linecap="round"/>` +
    `</svg>`,
  permafrost:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<polygon points="12,3 19.5,7.5 19.5,16.5 12,21 4.5,16.5 4.5,7.5" fill="#c7d2fe" fill-opacity="0.35" stroke="#6366f1" stroke-width="1.7" stroke-linejoin="round"/>` +
    `<path d="M12 7v10M8 9.5l8 5M16 9.5l-8 5" stroke="#6366f1" stroke-width="1.3" stroke-linecap="round"/>` +
    `</svg>`,

  // ── Slope, aspect & avalanche ──
  slope:
    // A protractor fan in the layer's own bands: steeper angles, hotter colours.
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<path d="M3 20.5L21 20.5A18 18 0 0 0 19.9 14.3Z" fill="currentColor" fill-opacity="0.14"/>` +
    `<path d="M3 20.5L19.9 14.3A18 18 0 0 0 18.3 11.1Z" fill="#ffe14d"/>` +
    `<path d="M3 20.5L18.3 11.1A18 18 0 0 0 16.2 8.2Z" fill="#ff9800"/>` +
    `<path d="M3 20.5L16.2 8.2A18 18 0 0 0 13.5 5.8Z" fill="#f44336"/>` +
    `<path d="M3 20.5L13.5 5.8A18 18 0 0 0 10.3 4.1Z" fill="#c2185b"/>` +
    `<path d="M3 20.5L10.3 4.1A18 18 0 0 0 6.9 2.9Z" fill="#8e24aa"/>` +
    `<path d="M3 20.5L6.9 2.9A18 18 0 0 0 3.3 2.5Z" fill="#311b92"/>` +
    `<path d="M2.5 20.5H21.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-opacity="0.7"/>` +
    `</svg>`,
  aspect:
    // The layer's eight-colour aspect wheel, north at the top.
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<path d="M8.36 3.22A9.5 9.5 0 0 1 15.64 3.22L13.22 9.04A3.2 3.2 0 0 0 10.78 9.04Z" fill="#2563eb"/>` +
    `<path d="M15.64 3.22A9.5 9.5 0 0 1 20.78 8.36L14.96 10.78A3.2 3.2 0 0 0 13.22 9.04Z" fill="#06b6d4"/>` +
    `<path d="M20.78 8.36A9.5 9.5 0 0 1 20.78 15.64L14.96 13.22A3.2 3.2 0 0 0 14.96 10.78Z" fill="#22c55e"/>` +
    `<path d="M20.78 15.64A9.5 9.5 0 0 1 15.64 20.78L13.22 14.96A3.2 3.2 0 0 0 14.96 13.22Z" fill="#eab308"/>` +
    `<path d="M15.64 20.78A9.5 9.5 0 0 1 8.36 20.78L10.78 14.96A3.2 3.2 0 0 0 13.22 14.96Z" fill="#f97316"/>` +
    `<path d="M8.36 20.78A9.5 9.5 0 0 1 3.22 15.64L9.04 13.22A3.2 3.2 0 0 0 10.78 14.96Z" fill="#ef4444"/>` +
    `<path d="M3.22 15.64A9.5 9.5 0 0 1 3.22 8.36L9.04 10.78A3.2 3.2 0 0 0 9.04 13.22Z" fill="#d946ef"/>` +
    `<path d="M3.22 8.36A9.5 9.5 0 0 1 8.36 3.22L10.78 9.04A3.2 3.2 0 0 0 9.04 10.78Z" fill="#6366f1"/>` +
    `<path d="M12 0.8l1.6 2.6h-3.2z" fill="currentColor"/>` +
    `</svg>`,
  // The bulletin: a warning triangle banded in the danger-scale colours, 1 at the foot to 4 at the top.
  // Weather: a sun behind a cloud.
  weatherQuick:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<circle cx="15.5" cy="8.5" r="4.6" fill="#fbbf24"/>` +
    `<path d="M15.5 1.6v1.6M21.9 8.5h-1.6M20.3 3.7l-1.1 1.1M10.7 3.7l1.1 1.1" stroke="#f59e0b" stroke-width="1.4" stroke-linecap="round"/>` +
    `<path d="M6.5 20.5h10.2a3.8 3.8 0 0 0 .4-7.6 5.2 5.2 0 0 0-10-.3 4 4 0 0 0-.6 7.9z" fill="#f8fafc" stroke="#64748b" stroke-width="1.3" stroke-linejoin="round"/>` +
    `</svg>`,
  avalancheBulletin:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<defs><clipPath id="avb-clip"><path d="M12 2.8L22.2 20.6H1.8z"/></clipPath></defs>` +
    `<g clip-path="url(#avb-clip)">` +
    `<rect x="0" y="16.2" width="24" height="5" fill="#ccff66"/>` +
    `<rect x="0" y="11.8" width="24" height="4.4" fill="#ffff00"/>` +
    `<rect x="0" y="7.4" width="24" height="4.4" fill="#ff9900"/>` +
    `<rect x="0" y="2" width="24" height="5.4" fill="#ff0000"/>` +
    `</g>` +
    `<path d="M12 2.8L22.2 20.6H1.8z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" stroke-opacity="0.75"/>` +
    `</svg>`,
  avalancheZone:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<path d="M12 3.5L21 19.5H3z" fill="#f59e0b" fill-opacity="0.28" stroke="#d97706" stroke-width="1.8" stroke-linejoin="round"/>` +
    `<path d="M12 9.5v4.5" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>` +
    `<circle cx="12" cy="16.8" r="1.1" fill="currentColor"/>` +
    `</svg>`,
  avalancheEvent:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<path d="M4 18L13 5l7 13z" fill="#ef4444" fill-opacity="0.25" stroke="#dc2626" stroke-width="1.7" stroke-linejoin="round"/>` +
    `<path d="M9.5 11.5c2 .5 3.5 2 4.8 4.2" fill="none" stroke="#dc2626" stroke-width="1.8" stroke-linecap="round"/>` +
    `<circle cx="15.5" cy="16.5" r="1.4" fill="#dc2626"/>` +
    `</svg>`,
  forest:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<path d="M12 3.5L6.5 11h3L5.5 17h13l-4-6h3z" fill="#16a34a" fill-opacity="0.35" stroke="#15803d" stroke-width="1.6" stroke-linejoin="round"/>` +
    `<path d="M12 17v4" stroke="#78350f" stroke-width="2" stroke-linecap="round"/>` +
    `</svg>`,
  station:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<path d="M12 4v16M7 8h10M8.5 20h7" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>` +
    `<circle cx="7" cy="8" r="1.8" fill="#0d9488"/>` +
    `<circle cx="17" cy="8" r="1.8" fill="#0d9488"/>` +
    `<circle cx="12" cy="4.5" r="1.6" fill="#0284c7"/>` +
    `</svg>`,
  fieldObs:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<rect x="5" y="4" width="14" height="16" rx="2" fill="none" stroke="currentColor" stroke-width="1.7"/>` +
    `<path d="M8.5 9h7M8.5 13h7M8.5 16.5h4.5" stroke="#2563eb" stroke-width="1.7" stroke-linecap="round"/>` +
    `</svg>`,

  // ── Outdoor, ski & routes ──
  skiRoute:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<path d="M5 19c2-4 5-2 7-7s4-3 7-7" fill="none" stroke="#2563eb" stroke-width="2" stroke-linecap="round"/>` +
    `<circle cx="5" cy="19" r="1.8" fill="#2563eb"/>` +
    `<circle cx="19" cy="5" r="1.8" fill="#2563eb"/>` +
    `</svg>`,
  snowshoe:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<ellipse cx="9" cy="10" rx="3.4" ry="5.2" fill="#06b6d4" fill-opacity="0.28" stroke="#0891b2" stroke-width="1.7"/>` +
    `<ellipse cx="15.5" cy="14" rx="3.4" ry="5.2" fill="#06b6d4" fill-opacity="0.28" stroke="#0891b2" stroke-width="1.7"/>` +
    `</svg>`,
  lift:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<path d="M3 8.5L21 4.5M12 6.5V11" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>` +
    `<rect x="7" y="11" width="10" height="8" rx="2" fill="#ef4444" fill-opacity="0.25" stroke="#dc2626" stroke-width="1.7"/>` +
    `<path d="M10.5 11v4M13.5 11v4" stroke="currentColor" stroke-width="1.3"/>` +
    `</svg>`,
  hut:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<path d="M3.5 11.5L12 4.5l8.5 7" fill="none" stroke="#b45309" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>` +
    `<path d="M6 10.5V19h12v-8.5" fill="#f59e0b" fill-opacity="0.2" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>` +
    `<rect x="10.2" y="14" width="3.6" height="5" fill="currentColor"/>` +
    `</svg>`,
  wildlife:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<path d="M12 3.5l7 3v5.2c0 4.2-2.8 7.5-7 8.8-4.2-1.3-7-4.6-7-8.8V6.5z" fill="#16a34a" fill-opacity="0.22" stroke="#15803d" stroke-width="1.7" stroke-linejoin="round"/>` +
    `<path d="M9.5 12l1.8 1.8 3.5-3.8" fill="none" stroke="#15803d" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>` +
    `</svg>`,
  hiking:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<path d="M10 4v16M5 7h11l2.5 2.5L16 12H5z" fill="#eab308" fill-opacity="0.35" stroke="#a16207" stroke-width="1.7" stroke-linejoin="round"/>` +
    `</svg>`,
  closure:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<circle cx="12" cy="12" r="8" fill="#ef4444" fill-opacity="0.22" stroke="#dc2626" stroke-width="1.8"/>` +
    `<path d="M7.5 12h9" stroke="#dc2626" stroke-width="2.2" stroke-linecap="round"/>` +
    `</svg>`,
  cycling:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<circle cx="6.5" cy="15.5" r="3.8" fill="none" stroke="#ea580c" stroke-width="1.7"/>` +
    `<circle cx="17.5" cy="15.5" r="3.8" fill="none" stroke="#ea580c" stroke-width="1.7"/>` +
    `<path d="M6.5 15.5l4-6.5h4l3 6.5M10.5 9l1.5 6.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>` +
    `</svg>`,

  // ── Weather, aviation, geology & reference ──
  radar:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<circle cx="12" cy="12" r="8.2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-opacity="0.6"/>` +
    `<circle cx="12" cy="12" r="4.5" fill="none" stroke="#0ea5e9" stroke-width="1.5"/>` +
    `<path d="M12 12l5.8-5.8" stroke="#16a34a" stroke-width="2" stroke-linecap="round"/>` +
    `<circle cx="12" cy="12" r="1.6" fill="#0ea5e9"/>` +
    `</svg>`,
  weather:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<circle cx="9" cy="9" r="3.2" fill="#f59e0b"/>` +
    `<path d="M8.5 18h8.5a3.5 3.5 0 0 0 .3-7 4.6 4.6 0 0 0-8.8 1.1A3 3 0 0 0 8.5 18z" fill="#93c5fd" fill-opacity="0.45" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>` +
    `</svg>`,
  webcam:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<rect x="3.5" y="7" width="17" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="1.7"/>` +
    `<circle cx="12" cy="13" r="3.2" fill="#2563eb" fill-opacity="0.3" stroke="currentColor" stroke-width="1.6"/>` +
    `<path d="M8.5 7l1.2-2h4.6l1.2 2" fill="none" stroke="currentColor" stroke-width="1.5"/>` +
    `</svg>`,
  airspace:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<circle cx="12" cy="12" r="8" fill="#0d9488" fill-opacity="0.18" stroke="#0d9488" stroke-width="1.7" stroke-dasharray="3 2"/>` +
    `<path d="M12 6.5l1.6 4.5 4.4 1.2-4.4 1.2L12 17.8l-1.6-4.4-4.4-1.2 4.4-1.2z" fill="currentColor"/>` +
    `</svg>`,
  paraglider:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<path d="M3.5 10.5C6.5 5.5 17.5 5.5 20.5 10.5c-4-1.5-13-1.5-17 0z" fill="#0d9488" fill-opacity="0.4" stroke="#0f766e" stroke-width="1.6" stroke-linejoin="round"/>` +
    `<path d="M6 10l6 8 6-8" fill="none" stroke="currentColor" stroke-width="1.3"/>` +
    `<circle cx="12" cy="18.8" r="1.4" fill="currentColor"/>` +
    `</svg>`,
  thermal:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<path d="M8 19c4 0 6-2 6-4.2S11 11.5 9.5 11.5s-2.5 1-2.5 2.2 1.2 2 3 2c3.5 0 6-2.5 6-6.2V5" fill="none" stroke="#ea580c" stroke-width="1.8" stroke-linecap="round"/>` +
    `<path d="M13.5 7.5L16 5l2.5 2.5" fill="none" stroke="#ea580c" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>` +
    `</svg>`,
  cable:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<path d="M3 12h18" stroke="#dc2626" stroke-width="1.9" stroke-dasharray="2.5 2"/>` +
    `<path d="M6 19l2-14M18 19l-2-14" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>` +
    `</svg>`,
  geology:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<path d="M3 8c4-2 8 2 12 0s4-1 6 0v4c-2-1-3 0-6 0s-8-2-12 0z" fill="#d97706" fill-opacity="0.55"/>` +
    `<path d="M3 12c4-2 8 2 12 0s4-1 6 0v4c-2-1-3 0-6 0s-8-2-12 0z" fill="#64748b" fill-opacity="0.65"/>` +
    `<path d="M3 16c4-2 8 2 12 0s4-1 6 0v3H3z" fill="#7c3aed" fill-opacity="0.5"/>` +
    `<rect x="3" y="5" width="18" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="1.5"/>` +
    `</svg>`,
  historic:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<circle cx="12" cy="12" r="8" fill="#b45309" fill-opacity="0.16" stroke="#92400e" stroke-width="1.7"/>` +
    `<path d="M12 7.5V12l3.2 2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>` +
    `</svg>`,
  transit:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<rect x="6" y="4" width="12" height="13" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.7"/>` +
    `<path d="M6 11h12M9 17l-1.5 3M15 17l1.5 3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>` +
    `<circle cx="9.2" cy="14" r="1.1" fill="#2563eb"/>` +
    `<circle cx="14.8" cy="14" r="1.1" fill="#2563eb"/>` +
    `</svg>`,
  boundary:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<rect x="4" y="5" width="16" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-dasharray="3.5 2.5"/>` +
    `</svg>`,
  peak:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<path d="M3 19L10.5 6l4 6.5 2.5-3.5L21 19z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>` +
    `<path d="M10.5 6L8.2 10l2.3-1 2.2 1z" fill="currentColor"/>` +
    `</svg>`,
  contours:
    // A summit's contour rings in map brown, the index line bolder.
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<path d="M3.2 13.5C2.6 8 7 3.6 12.6 3.5c5.4-.1 8.6 3.6 8.2 8.4-.4 5.3-4.7 8.8-9.6 8.6-4.3-.2-7.5-2.7-8-7z" fill="#a16207" fill-opacity="0.12" stroke="#8a623c" stroke-width="1.4"/>` +
    `<path d="M6.6 13c-.3-3.6 2.5-6.2 6-6.1 3.3.1 5.2 2.3 4.9 5.2-.3 3.2-2.9 5.1-5.8 5-2.7-.1-4.9-1.5-5.1-4.1z" fill="none" stroke="#5c3b1e" stroke-width="1.9"/>` +
    `<path d="M10 12.4c0-1.5 1.2-2.5 2.6-2.4 1.3.1 2 1 1.9 2.1-.1 1.3-1.2 2-2.3 2-1.2 0-2.2-.6-2.2-1.7z" fill="#8a623c"/>` +
    `</svg>`,
  lidar:
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<path d="M2.5 18.5L9 7.5l4.2 6 3.3-4.2 5 9.2z" fill="#64748b" fill-opacity="0.3" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>` +
    `<path d="M5.5 18.5l4.2-7.2M9.5 18.5l3.5-5.5M14 18.5l3-4.8" stroke="#0ea5e9" stroke-width="1.3" stroke-linecap="round"/>` +
    `</svg>`,
} as const;

export type LayerIconKey = keyof typeof LAYER_ICON_SVG;

const OVERLAY_ICON_MAP: Record<string, LayerIconKey> = {
  // Snow models & satellites
  'gibs-viirs-snow': 'satelliteSnow',
  'gibs-modis-8day': 'satelliteSnow',
  'gibs-snow': 'satelliteSnow',
  'copernicus-gfsc': 'satelliteSnow',
  'gibs-amsr2-swe': 'sweWave',
  'us-snodas-swe': 'sweWave',
  'copernicus-sws': 'sweWave',
  'us-snodas-depth': 'snowDepth',
  'no-senorge-depth': 'snowDepth',
  'dwd-snowfall': 'snowFresh',
  'no-senorge-fresh': 'snowFresh',

  // Avalanche & terrain
  'topo-slope': 'slope',
  'ch-slope30': 'slope',
  'ch-slope-classes': 'slope',
  'slf-slope': 'slope',
  'fr-slopes': 'slope',
  'at-tirol-slope': 'slope',
  'jp-slope': 'slope',
  'topo-aspect': 'aspect',
  'topo-contours': 'contours',
  'fr-lidar-mnt': 'lidar',
  'fr-lidar-mns': 'lidar',
  'at-tirol-lidar': 'lidar',
  'slf-cat': 'avalancheZone',
  'slf-ath': 'avalancheZone',
  'no-varsom-runout': 'avalancheZone',
  'ch-forest-height': 'forest',
  'ch-forest': 'forest',
  'fr-lidar-canopy': 'forest',
  'ch-protect-forest': 'forest',
  'ch-permafrost': 'permafrost',
  'ch-glaciers': 'glacier',

  // Ski & winter
  'ch-skitouren': 'skiRoute',
  'osm-pistes': 'skiRoute',
  'wmt-slopes': 'skiRoute',
  'ch-snowshoe': 'snowshoe',
  'ch-winter-hiking': 'snowshoe',
  'ch-winter-huts': 'hut',
  'ch-winter-lifts': 'lift',
  'ch-wildlife': 'wildlife',
  'ch-huntingban': 'wildlife',

  // Hiking, cycling & global trails
  'ch-hiking': 'hiking',
  'ch-wanderland': 'hiking',
  'wmt-hiking': 'hiking',
  'no-trails': 'hiking',
  'us-trails': 'hiking',
  'ch-hiking-closures': 'closure',
  'ch-veloland': 'cycling',
  'ch-mtbland': 'cycling',
  'wmt-cycling': 'cycling',
  'wmt-mtb': 'cycling',

  // Weather, aviation, geology & reference
  'ch-radar': 'radar',
  'ch-icao': 'airspace',
  'ch-glider': 'airspace',
  'ch-obstacles': 'cable',
  'kk7-skyways': 'paraglider',
  'kk7-thermals': 'thermal',
  'ch-geology': 'geology',
  'global-geology': 'geology',
  'ch-photos': 'historic',
  'ch-historic': 'historic',
  'ch-boundaries': 'boundary',
  openrailway: 'transit',
};

/** Deterministic icon key for any catalog overlay ID. */
export function overlayIconKey(layerId: string): LayerIconKey {
  return OVERLAY_ICON_MAP[layerId] ?? 'boundary';
}

const BASE_ICON_MAP: Record<string, LayerIconKey> = {
  'ch-map': 'baseTopo',
  'ch-map-winter': 'baseWinter',
  'ch-map-grey': 'baseGrey',
  'ch-ortho': 'baseAerial',
  'ch-vt-light': 'baseVector',
  'ch-vt-base': 'baseVector',
  'ch-vt-winter': 'baseWinter',
  opentopo: 'baseTopo',
  osm: 'baseVector',
  cyclosm: 'cycling',
  'osm-hot': 'baseVector',
  'ofm-liberty': 'baseVector',
  'ofm-positron': 'baseGrey',
  'mapy-outdoor': 'baseTopo',
  'mapy-winter': 'baseWinter',
  'esri-imagery': 'baseAerial',
  s2cloudless: 'baseAerial',
  'gibs-hls': 'baseSatDate',
  'gibs-truecolor': 'baseSatDate',
  'at-map': 'baseTopo',
  'at-ok50': 'baseTopo',
  'at-tirol-ortho': 'baseAerial',
  'at-ortho': 'baseAerial',
  'fr-plan': 'baseTopo',
  'fr-ortho': 'baseAerial',
  'de-topplus': 'baseTopo',
  'de-by-dtk25': 'baseTopo',
  'it-bz-topo': 'baseTopo',
  'it-bz-ortho': 'baseAerial',
  'no-topo': 'baseTopo',
  'se-topo': 'baseTopo',
  'us-topo': 'baseTopo',
  'jp-gsi': 'baseTopo',
};

/** Deterministic icon key for any catalog base map ID (or null for Relief only). */
export function baseIconKey(baseId: string | null): LayerIconKey {
  if (!baseId) return 'baseRelief';
  return BASE_ICON_MAP[baseId] ?? 'baseTopo';
}

const BASE_GLYPH_BY_ICON: Record<LayerIconKey, string> = {
  baseTopo: '🗺',
  baseWinter: '❄',
  baseAerial: '🛰',
  baseSatDate: '📅',
  baseVector: '◈',
  baseGrey: '◧',
  baseRelief: '⛰',
  cycling: '🚲',
  estSnow: '❄',
  snowDepth: '❄',
  snowFresh: '❄',
  satelliteSnow: '🛰',
  sweWave: '💧',
  glacier: '🧊',
  permafrost: '❄',
  slope: '◢',
  aspect: '🧭',
  weatherQuick: '☀',
  avalancheBulletin: '⚠',
  avalancheZone: '⚠',
  avalancheEvent: '⚠',
  forest: '🌲',
  station: '📡',
  fieldObs: '📋',
  skiRoute: '⛷',
  snowshoe: '❄',
  lift: '🚡',
  hut: '🏠',
  wildlife: '🦌',
  hiking: '🥾',
  closure: '⛔',
  radar: '🌧',
  weather: '☀',
  webcam: '📷',
  airspace: '✈',
  paraglider: '🪂',
  thermal: '🌀',
  cable: '⚡',
  geology: '🪨',
  historic: '🕰',
  transit: '🚆',
  boundary: '▢',
  peak: '🏔',
  contours: '〰',
  lidar: '⛰',
};

/** Concise Unicode symbol prefix for native `<select>` base map options. */
export function baseOptionGlyph(baseId: string | null): string {
  return BASE_GLYPH_BY_ICON[baseIconKey(baseId)];
}

/**
 * Create an inline `<i class="layer-icon">` containing the requested 16×16 SVG.
 * Uses `<i>` (not `<span>`) so existing `.row > span:first-of-type { flex: 1 }` rules stay intact.
 */
export function layerIconEl(key: LayerIconKey, title?: string): HTMLElement {
  const el = document.createElement('i');
  el.className = 'layer-icon';
  el.setAttribute('aria-hidden', 'true');
  if (title) el.title = title;
  el.innerHTML = LAYER_ICON_SVG[key];
  return el;
}
