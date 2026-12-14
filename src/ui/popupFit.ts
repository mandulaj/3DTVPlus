// Keeps a MapLibre popup inside the screen: when it would stick out past an edge (it can, near the
// edges, or when its content grows after loading), it is shifted back in, as close to its spot as
// fits. The spot itself is shown by a pin on the ground (see `groundPin`), since a shifted bubble
// no longer points at it.
import * as maplibregl from 'maplibre-gl';

const MARGIN = 8;

export function keepPopupOnScreen(popup: maplibregl.Popup): void {
  let offset: [number, number] = [0, 0];
  let observer: ResizeObserver | null = null;
  let fitting = false;

  const fit = () => {
    const el = popup.getElement();
    if (!el || fitting) return;
    const r = el.getBoundingClientRect();
    if (!r.width) return;
    // How far it sticks out, given the offset it has now.
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let dx = 0;
    let dy = 0;
    if (r.left < MARGIN) dx = MARGIN - r.left;
    else if (r.right > vw - MARGIN) dx = Math.max(MARGIN - r.left, vw - MARGIN - r.right);
    if (r.top < MARGIN) dy = MARGIN - r.top;
    else if (r.bottom > vh - MARGIN) dy = Math.max(MARGIN - r.top, vh - MARGIN - r.bottom);
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
    offset = [offset[0] + dx, offset[1] + dy];
    fitting = true;
    popup.setOffset(offset);
    fitting = false;
  };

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
  const tilt = () => pole.style.setProperty('--pole', `${Math.round(6 + 46 * Math.sin((map.getPitch() * Math.PI) / 180))}px`);
  tilt();
  map.on('pitch', tilt);
  return {
    remove: () => {
      map.off('pitch', tilt);
      flat.remove();
      upright.remove();
    },
  };
}
