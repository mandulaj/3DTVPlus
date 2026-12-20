// The page itself never zooms: a pinch is for the map (or for a picture that zooms itself, like the
// cross-section plate). A stray pinch on a button or a card used to enlarge the whole interface, and
// pinching back out then only zoomed the map. The viewport tag forbids it; iOS Safari ignores that
// tag, so its gesture events and two-finger moves are stopped here too, and style.css turns off
// double-tap zoom.
export function lockPageZoom(): void {
  if (typeof document === 'undefined') return;
  const stop = (event: Event) => event.preventDefault();
  // Safari's own pinch events (MapLibre reads touches, not these).
  for (const type of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(type, stop, { passive: false });
  // Two fingers moving anywhere: the map and the plate handle theirs from pointer or touch events,
  // which still arrive; only the browser's own zoom is cancelled.
  document.addEventListener('touchmove', (event) => {
    if (event.touches.length > 1 && event.cancelable) event.preventDefault();
  }, { passive: false });
}
