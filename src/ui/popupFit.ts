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

/** A pin standing on the ground at a spot (follows the 3D terrain), until `remove()` is called. */
export function groundPin(map: maplibregl.Map, at: maplibregl.LngLatLike): maplibregl.Marker {
  const el = document.createElement('div');
  el.className = 'ground-pin';
  el.innerHTML = '<i class="ground-pin-head"></i><i class="ground-pin-stem"></i><i class="ground-pin-foot"></i>';
  return new maplibregl.Marker({ element: el, anchor: 'bottom', pitchAlignment: 'viewport', rotationAlignment: 'viewport' }).setLngLat(at).addTo(map);
}
