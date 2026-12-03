import { ESC, onEscape } from '../clickRouter';
type Child = Node | string | null | undefined | false;
type Attrs = Record<string, unknown>;

/** Tiny hyperscript helper: h('div', { class: 'x', onclick: fn }, child, …). */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2), value as EventListener);
    else if (key in el && key !== 'list') (el as Record<string, unknown>)[key] = value;
    else el.setAttribute(key, String(value));
  }
  for (const child of children) if (child) el.append(child);
  return el;
}

export function slider(value: number, min: number, max: number, step: number, oninput: (value: number) => void, title = ''): HTMLInputElement {
  return h('input', {
    type: 'range',
    min: String(min),
    max: String(max),
    step: String(step),
    value: String(value),
    title,
    oninput: (e: Event) => oninput(Number((e.target as HTMLInputElement).value)),
  });
}

let toastTimer: number | undefined;
export function toast(message: string, kind: 'error' | 'info' = 'error'): void {
  const el = document.getElementById('toast')!;
  el.textContent = message;
  el.classList.toggle('info', kind === 'info');
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove('show'), 5000);
}

export interface InfoLink {
  label: string;
  href: string;
}

let activeTip: HTMLElement | null = null;
let activeAnchor: HTMLElement | null = null;
let pinned = false;
let hideTimer: number | undefined;

function closeInfoPop(): void {
  clearTimeout(hideTimer);
  activeTip?.remove();
  activeTip = null;
  activeAnchor?.classList.remove('open');
  activeAnchor = null;
  pinned = false;
}

function showInfoPop(anchor: HTMLElement, text: string, links: InfoLink[], pin: boolean): void {
  clearTimeout(hideTimer);
  if (activeAnchor === anchor && activeTip) {
    if (pin) pinned = true;
    return;
  }
  closeInfoPop();
  pinned = pin;
  activeAnchor = anchor;
  anchor.classList.add('open');

  const safeLinks = links.filter((l) => /^https?:\/\//i.test(l.href));
  const pop = h(
    'div',
    { class: 'info-pop', role: 'tooltip' },
    h('div', { class: 'info-pop-text' }, text),
    safeLinks.length
      ? h(
          'div',
          { class: 'info-pop-links' },
          ...safeLinks.map((l) => h('a', { href: l.href, target: '_blank', rel: 'noopener' }, `${l.label} ↗`)),
        )
      : null,
  );
  pop.addEventListener('pointerenter', () => clearTimeout(hideTimer));
  pop.addEventListener('pointerleave', () => {
    if (!pinned) hideTimer = window.setTimeout(closeInfoPop, 180);
  });
  document.body.append(pop);
  activeTip = pop;

  // Position beside/below the (i) icon, clamped inside the viewport so it is never clipped.
  const a = anchor.getBoundingClientRect();
  const pw = pop.offsetWidth;
  const ph = pop.offsetHeight;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let left = a.right + 8;
  if (left + pw > vw - 8) left = Math.max(8, a.left - pw - 8);
  if (left + pw > vw - 8) left = Math.max(8, vw - pw - 8);
  let top = a.top - 4;
  if (top + ph > vh - 8) top = Math.max(8, vh - ph - 8);
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
}

if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', (e) => {
    if (!activeTip) return;
    const t = e.target as Node;
    if (activeTip.contains(t) || activeAnchor?.contains(t)) return;
    closeInfoPop();
  });
  onEscape(ESC.bubble, () => {
    if (!activeTip) return false;
    closeInfoPop();
    return true;
  });
}

/** A small (i) that shows an explanation bubble (with optional clickable links) on hover, focus or tap. */
export function info(text: string, links: InfoLink[] = []): HTMLElement {
  const el = h('span', { class: 'info', tabindex: '0', role: 'button', 'aria-label': text }, 'ⓘ');
  el.addEventListener('pointerenter', () => {
    if (!pinned) showInfoPop(el, text, links, false);
  });
  el.addEventListener('pointerleave', () => {
    if (!pinned) hideTimer = window.setTimeout(closeInfoPop, 200);
  });
  el.addEventListener('focus', () => showInfoPop(el, text, links, false));
  el.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (activeAnchor === el && pinned) closeInfoPop();
    else showInfoPop(el, text, links, true);
  });
  return el;
}
