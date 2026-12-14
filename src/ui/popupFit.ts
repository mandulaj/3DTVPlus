// Keeps a MapLibre popup inside the screen: when it would stick out past an edge (it can, near the
// edges, or when its content grows after loading), it is shifted back in, as close to its spot as
// fits. The spot itself is shown by a pin on the ground (see `groundPin`), since a shifted bubble
// no longer points at it.
import * as maplibregl from 'maplibre-gl';

const MARGIN = 8;


/** The pin on screen now (groundPin sets it): the bubble keeps clear of it. */
let pinBox: (() => { left: number; top: number; right: number; bottom: number } | null) | null = null;

type Box = { left: number; top: number; right: number; bottom: number };
const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

export function keepPopupOnScreen(popup: maplibregl.Popup, map: maplibregl.Map): void {
  let offset: [number, number] = [0, 0];
  let observer: ResizeObserver | null = null;

  const fit = () => {
    const el = popup.getElement();
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (!r.width) return;
    // Its top left corner sits on its spot plus the offset (the anchor is fixed to 'top-left', see
    // below), so the spot is where it would be with no offset.
    const w = r.width;
    const h = r.height;
    const canvas = map.getCanvas().getBoundingClientRect();
    const at = map.project(popup.getLngLat());
    const base = { x: canvas.left + at.x, y: canvas.top + at.y };
    const minX = MARGIN;
    const maxX = Math.max(MARGIN, window.innerWidth - MARGIN - w);
    const minY = MARGIN;
    const maxY = Math.max(MARGIN, window.innerHeight - MARGIN - h);
    const clampX = (x: number) => Math.min(maxX, Math.max(minX, x));
    const clampY = (y: number) => Math.min(maxY, Math.max(minY, y));
    const pin = pinBox?.() ?? null;
    // Places to try: where it is (kept on screen), then beside the pin on each side; the nearest one
    // that keeps the pin in sight wins, else the one covering least of it.
    const spots: { x: number; y: number }[] = [{ x: clampX(base.x), y: clampY(base.y) }];
    if (pin) {
      const gap = 10;
      spots.push(
        { x: clampX(base.x), y: clampY(pin.top - gap - h) },
        { x: clampX(base.x), y: clampY(pin.bottom + gap) },
        { x: clampX(pin.left - gap - w), y: clampY(base.y) },
        { x: clampX(pin.right + gap), y: clampY(base.y) },
      );
    }
    const scored = spots.map((spot) => ({
      spot,
      covered: pin ? overlap({ left: spot.x, top: spot.y, right: spot.x + w, bottom: spot.y + h }, pin) : 0,
      moved: Math.hypot(spot.x - base.x, spot.y - base.y),
    }));
    scored.sort((a, b) => a.covered - b.covered || a.moved - b.moved);
    const best = scored[0].spot;
    const next: [number, number] = [Math.round(best.x - base.x), Math.round(best.y - base.y)];
    if (Math.abs(next[0] - offset[0]) < 1 && Math.abs(next[1] - offset[1]) < 1) return;
    offset = next;
    popup.setOffset(offset);
  };

  // A fixed anchor: MapLibre would otherwise pick one each frame, from the very room this works out.
  (popup as unknown as { options: { anchor?: string } }).options.anchor = 'top-left';
  popup.on('open', () => {
    offset = [0, 0];
    popup.setOffset(offset);
    requestAnimationFrame(fit);
    const el = popup.getElement();
    observer?.disconnect();
    if (el && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => fit());
      observer.observe(el);
    }
  });
  popup.on('close', () => {
    observer?.disconnect();
    observer = null;
  });
  // The pin and the bubble's spot move with the map: settle again once it stops.
  map.on('moveend', () => {
    if (popup.isOpen()) fit();
  });
  window.addEventListener('resize', () => {
    if (popup.isOpen()) fit();
  });
}

/**
 * A pin at a spot on the 3D terrain, until `remove()`: a target ring lying flat on the ground (it tilts
 * and turns with the map, so it shows the exact point), and a pole standing up from it whose visible
 * length follows the map's tilt, as a real upright pole would (seen from straight above it is a dot).
 */
export function groundPin(map: maplibregl.Map, at: maplibregl.LngLatLike): { remove: () => void } {
  const ring = document.createElement('div');
  ring.className = 'ground-pin-ring';
  ring.innerHTML = '<i></i>';
  const pole = document.createElement('div');
  pole.className = 'ground-pin';
  pole.innerHTML = '<i class="ground-pin-head"></i><i class="ground-pin-stem"></i>';
  const flat = new maplibregl.Marker({ element: ring, anchor: 'center', pitchAlignment: 'map', rotationAlignment: 'map' }).setLngLat(at).addTo(map);
  const upright = new maplibregl.Marker({ element: pole, anchor: 'bottom', pitchAlignment: 'viewport', rotationAlignment: 'viewport' }).setLngLat(at).addTo(map);
  const poleLength = () => Math.round(4 + 24 * Math.sin((map.getPitch() * Math.PI) / 180));
  const tilt = () => pole.style.setProperty('--pole', `${poleLength()}px`);
  tilt();
  map.on('pitch', tilt);
  // Screen box around ring and pole, for the bubble to keep clear of.
  const box = () => {
    const canvas = map.getCanvas().getBoundingClientRect();
    const p = map.project(maplibregl.LngLat.convert(at));
    const x = canvas.left + p.x;
    const y = canvas.top + p.y;
    return { left: x - 20, right: x + 20, top: y - poleLength() - 22, bottom: y + 20 };
  };
  pinBox = box;
  return {
    remove: () => {
      if (pinBox === box) pinBox = null;
      map.off('pitch', tilt);
      flat.remove();
      upright.remove();
    },
  };
}
