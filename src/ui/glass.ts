// Frosted glass: panels and map buttons blur the map behind them. It costs some frame time while the
// map moves (the blur is redone every frame), so Settings can switch it off; on by default.
import { KEYS, readText, writeText } from '../util/store';

export function glassEnabled(): boolean {
  return readText(KEYS.glass) !== '0';
}

export function setGlass(on: boolean): void {
  writeText(KEYS.glass, on ? null : '0');
  document.body.classList.toggle('no-glass', !on);
}

/** Applies the stored choice; call once at start-up. */
export function initGlass(): void {
  document.body.classList.toggle('no-glass', !glassEnabled());
}
