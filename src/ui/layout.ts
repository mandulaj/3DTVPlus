// How much of the map is covered by the panel and the bottom widgets right now: the room to leave
// when fitting a track or a layer into view. (Fixed numbers for a desktop layout used to be wider
// than a phone's whole screen.)
import { isPhone } from './viewportMode';

export interface Padding {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

interface Page {
  width: number;
  height: number;
  /** The phone layout; by default from the width. */
  phone?: boolean;
  panelOpen: boolean;
  plannerHeight: number;
  /** The phone's layer sheet along the bottom (0 elsewhere). */
  sheetHeight?: number;
}

/** Sizes are passed in for tests; by default they are read from the page. */
export function viewPadding(
  bottomExtra = 0,
  page: Page = measure(),
): Padding {
  const narrow = page.phone ?? page.width <= 700;
  // On a phone the panel is a sheet along the bottom, under everything else there.
  const sheet = narrow ? (page.sheetHeight ?? 0) : 0;
  const padding: Padding = {
    top: narrow ? 60 : 80,
    right: narrow ? 56 : 80, // the map buttons
    left: page.panelOpen && !narrow ? 340 : narrow ? 24 : 60,
    bottom: sheet + Math.max(narrow ? 70 : 100, page.plannerHeight ? page.plannerHeight + 70 : bottomExtra),
  };
  // Never more than the screen can give: at least a third of each direction stays for the map.
  const squeeze = (a: 'left' | 'top', b: 'right' | 'bottom', size: number) => {
    const most = (size * 2) / 3;
    const sum = padding[a] + padding[b];
    if (sum > most) {
      padding[a] = Math.round((padding[a] * most) / sum);
      padding[b] = Math.round((padding[b] * most) / sum);
    }
  };
  squeeze('left', 'right', page.width);
  squeeze('top', 'bottom', page.height);
  return padding;
}

function measure(): Page {
  const panel = document.getElementById('panel');
  const planner = document.getElementById('planner');
  return {
    width: window.innerWidth,
    phone: isPhone(),
    height: window.innerHeight,
    panelOpen: Boolean(panel && !panel.classList.contains('collapsed')),
    plannerHeight: planner?.classList.contains('open') && !planner.classList.contains('covered') ? planner.offsetHeight : 0,
    sheetHeight: isPhone() && panel ? panel.offsetHeight : 0,
  };
}
