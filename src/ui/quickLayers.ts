// Right-side map quick-tools ("hot tools") for Slope Angle, Slope Aspect, and Estimated Snow.
// Click toggles the layer; hovering over an active button opens a floating intensity/control flyout
// to the left of the button (with touch-friendly side handle on coarse pointers).
import type * as maplibregl from 'maplibre-gl';
import type { LayerManager } from '../layers/manager';
import { aspectPolarWheelSvg, SLOPE_BANDS } from '../layers/topoOverlays';
import type { SnowController } from '../snow/snowController';
import type { EstimatedSnowState } from '../snow/snowModel';
import { h, slider } from './dom';

const SLOPE_ICON_SVG =
  `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">` +
  `<path d="M3 19L19 5v14H3z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>` +
  `<path d="M10.5 19a6.5 6.5 0 0 0-2-4.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>` +
  `<rect x="14.5" y="13.5" width="3.2" height="3.2" rx="0.5" fill="#ff9800"/>` +
  `<rect x="11" y="15" width="2.8" height="2" rx="0.4" fill="#ffe14d"/>` +
  `</svg>`;

const ASPECT_ICON_SVG =
  `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">` +
  `<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.6"/>` +
  `<path d="M12 3.5A8.5 8.5 0 0 1 20.5 12L12 12Z" fill="#06b6d4"/>` +
  `<path d="M20.5 12A8.5 8.5 0 0 1 12 20.5L12 12Z" fill="#f97316"/>` +
  `<path d="M12 20.5A8.5 8.5 0 0 1 3.5 12L12 12Z" fill="#d946ef"/>` +
  `<path d="M3.5 12A8.5 8.5 0 0 1 12 3.5L12 12Z" fill="#2563eb"/>` +
  `<circle cx="12" cy="12" r="2.6" fill="var(--bg, #fff)" stroke="currentColor" stroke-width="1.2"/>` +
  `</svg>`;

const SNOW_ICON_SVG =
  `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">` +
  `<path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>` +
  `<path d="M9.5 5.2L12 7.2l2.5-2M9.5 18.8L12 16.8l2.5 2M5.5 11.2L7.7 9.6l-.5-2.7M18.5 12.8l-2.2 1.6.5 2.7" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>` +
  `</svg>`;

export interface QuickLayersHooks {
  onOverlayToggled: (id: string) => void;
  onOverlayOpacity: (id: string) => void;
  onSnowPatch: (patch: Partial<EstimatedSnowState>) => void;
}

export class QuickLayersControl {
  private group: HTMLElement;
  private slopeBtn!: HTMLButtonElement;
  private aspectBtn!: HTMLButtonElement;
  private snowBtn!: HTMLButtonElement;

  private slopeOpacitySlider!: HTMLInputElement;
  private slopeOpacityVal!: HTMLElement;
  private aspectOpacitySlider!: HTMLInputElement;
  private aspectOpacityVal!: HTMLElement;

  private snowModeManual!: HTMLButtonElement;
  private snowModeLive!: HTMLButtonElement;
  private snowAmountLabel!: HTMLElement;
  private snowAmountVal!: HTMLElement;
  private snowAmountSlider!: HTMLInputElement;
  private snowLineLabel!: HTMLElement;
  private snowLineVal!: HTMLElement;
  private snowLineSlider!: HTMLInputElement;
  private snowOpacityVal!: HTMLElement;
  private snowOpacitySlider!: HTMLInputElement;

  private items: { el: HTMLElement; flyout: HTMLElement; isActive: () => boolean; closeTimer?: number }[] = [];

  constructor(
    private map: maplibregl.Map,
    private layers: LayerManager,
    private snow: SnowController,
    private hooks: QuickLayersHooks,
  ) {
    this.group = h('div', { class: 'maplibregl-ctrl maplibregl-ctrl-group quick-layers-ctrl' });

    this.buildSlopeTool();
    this.buildAspectTool();
    this.buildSnowTool();

    map.addControl({ onAdd: () => this.group, onRemove: () => this.group.remove() }, 'top-right');

    // Dismiss any touch-pinned flyout when clicking on the map
    map.on('mousedown', () => this.closeAll());
    map.on('touchstart', () => this.closeAll());

    this.sync();
  }

  private closeAll(except?: HTMLElement): void {
    for (const item of this.items) {
      if (item.el === except) continue;
      clearTimeout(item.closeTimer);
      item.el.classList.remove('flyout-open');
    }
  }

  private makeTool(
    iconSvg: string,
    title: string,
    ariaLabel: string,
    isActive: () => boolean,
    onToggle: () => void,
    flyoutContent: HTMLElement[],
  ): { btn: HTMLButtonElement; wrap: HTMLElement; flyout: HTMLElement } {
    const btn = h('button', {
      type: 'button',
      class: 'quick-layer-btn',
      title,
      'aria-label': ariaLabel,
    });
    btn.innerHTML = iconSvg;

    const flyout = h('div', { class: 'quick-layer-flyout', role: 'region', 'aria-label': `${ariaLabel} settings` }, ...flyoutContent);
    const touchHandle = h(
      'button',
      {
        type: 'button',
        class: 'quick-layer-touch-tab',
        title: `${ariaLabel} intensity`,
        'aria-label': `${ariaLabel} intensity`,
        onclick: (e: Event) => {
          e.stopPropagation();
          if (!isActive()) return;
          const opening = !wrap.classList.contains('flyout-open');
          this.closeAll(wrap);
          wrap.classList.toggle('flyout-open', opening);
        },
      },
      '‹',
    );
    const wrap = h('div', { class: 'quick-layer-item' }, btn, touchHandle, flyout);
    const entry: { el: HTMLElement; flyout: HTMLElement; isActive: () => boolean; closeTimer?: number } = { el: wrap, flyout, isActive };
    this.items.push(entry);

    const openFlyout = () => {
      if (!isActive()) return;
      clearTimeout(entry.closeTimer);
      this.closeAll(wrap);
      wrap.classList.add('flyout-open');
    };
    const scheduleClose = () => {
      clearTimeout(entry.closeTimer);
      entry.closeTimer = window.setTimeout(() => wrap.classList.remove('flyout-open'), 160);
    };

    wrap.addEventListener('pointerenter', (e) => {
      if (e.pointerType !== 'touch') openFlyout();
    });
    wrap.addEventListener('pointerleave', (e) => {
      if (e.pointerType !== 'touch') scheduleClose();
    });
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const wasActive = isActive();
      onToggle();
      if (!wasActive) {
        // Just enabled — reveal intensity controls immediately while hovering
        clearTimeout(entry.closeTimer);
        this.closeAll(wrap);
        wrap.classList.add('flyout-open');
      } else {
        wrap.classList.remove('flyout-open');
      }
    });

    this.group.append(wrap);
    return { btn, wrap, flyout };
  }

  private buildSlopeTool(): void {
    this.slopeOpacityVal = h('span', { class: 'value' }, '60%');
    this.slopeOpacitySlider = slider(0.6, 0.1, 1, 0.05, (v) => {
      this.slopeOpacityVal.textContent = `${Math.round(v * 100)}%`;
      this.layers.setOverlayOpacity('topo-slope', v);
      this.hooks.onOverlayOpacity('topo-slope');
    }, 'Slope angle intensity');
    this.slopeOpacitySlider.classList.add('wide');

    const swatches = h(
      'div',
      { class: 'ql-slope-swatches' },
      ...SLOPE_BANDS.map((b) =>
        h('span', { class: 'ql-swatch', title: b.label }, h('i', { style: `background:${b.hex}` }), b.label.replace('–', '-')),
      ),
    );

    const { btn } = this.makeTool(
      SLOPE_ICON_SVG,
      'Slope angle (30–55°+ in 5° steps) — hover when active for intensity',
      'Slope angle',
      () => this.layers.overlays.has('topo-slope'),
      () => {
        const on = !this.layers.overlays.has('topo-slope');
        void this.layers.setOverlay('topo-slope', on).then(() => {
          this.hooks.onOverlayToggled('topo-slope');
          this.sync();
        });
      },
      [
        h('div', { class: 'ql-head' }, h('strong', {}, 'Slope angle'), this.slopeOpacityVal),
        h('div', { class: 'ql-label muted' }, 'Intensity'),
        this.slopeOpacitySlider,
        swatches,
      ],
    );
    this.slopeBtn = btn;
  }

  private buildAspectTool(): void {
    this.aspectOpacityVal = h('span', { class: 'value' }, '55%');
    this.aspectOpacitySlider = slider(0.55, 0.1, 1, 0.05, (v) => {
      this.aspectOpacityVal.textContent = `${Math.round(v * 100)}%`;
      this.layers.setOverlayOpacity('topo-aspect', v);
      this.hooks.onOverlayOpacity('topo-aspect');
    }, 'Slope aspect intensity');
    this.aspectOpacitySlider.classList.add('wide');

    const wheelWrap = h('div', { class: 'ql-wheel' });
    wheelWrap.innerHTML = aspectPolarWheelSvg(62);

    const { btn } = this.makeTool(
      ASPECT_ICON_SVG,
      'Slope aspect (N/E/S/W) — hover when active for intensity',
      'Slope aspect',
      () => this.layers.overlays.has('topo-aspect'),
      () => {
        const on = !this.layers.overlays.has('topo-aspect');
        void this.layers.setOverlay('topo-aspect', on).then(() => {
          this.hooks.onOverlayToggled('topo-aspect');
          this.sync();
        });
      },
      [
        h('div', { class: 'ql-head' }, h('strong', {}, 'Slope aspect'), this.aspectOpacityVal),
        h('div', { class: 'ql-label muted' }, 'Intensity'),
        this.aspectOpacitySlider,
        wheelWrap,
      ],
    );
    this.aspectBtn = btn;
  }

  private buildSnowTool(): void {
    this.snowModeManual = h('button', { type: 'button', onclick: () => this.hooks.onSnowPatch({ mode: 'manual' }) }, 'Manual');
    this.snowModeLive = h('button', { type: 'button', onclick: () => this.hooks.onSnowPatch({ mode: 'live' }) }, 'Live');
    const modeBar = h('div', { class: 'segmented ql-mode' }, this.snowModeManual, this.snowModeLive);

    this.snowAmountLabel = h('span', {}, 'Snow amount');
    this.snowAmountVal = h('span', { class: 'value' }, '55%');
    this.snowAmountSlider = slider(55, 0, 100, 1, (v) => {
      if (this.snow.state.mode === 'live') {
        this.hooks.onSnowPatch({ liveAdjustPct: Math.round(v) });
      } else {
        this.hooks.onSnowPatch({ amount: Math.round(v) });
      }
    }, 'Snow amount');
    this.snowAmountSlider.classList.add('wide');

    this.snowLineLabel = h('span', {}, 'Snowline');
    this.snowLineVal = h('span', { class: 'value' }, '1500 m');
    this.snowLineSlider = slider(1500, 0, 3500, 50, (v) => {
      if (this.snow.state.mode === 'live') {
        this.hooks.onSnowPatch({ liveSnowlineShiftM: Math.round(v) });
      } else {
        this.hooks.onSnowPatch({ snowlineM: Math.round(v) });
      }
    }, 'Snowline');
    this.snowLineSlider.classList.add('wide');

    this.snowOpacityVal = h('span', { class: 'value' }, '90%');
    this.snowOpacitySlider = slider(0.9, 0.2, 1, 0.05, (v) => {
      this.hooks.onSnowPatch({ opacity: Number(v.toFixed(2)) });
    }, 'Snow intensity');
    this.snowOpacitySlider.classList.add('wide');

    const { btn } = this.makeTool(
      SNOW_ICON_SVG,
      'Estimated snow (3D terrain) — hover when active for snow & intensity controls',
      'Estimated snow',
      () => this.snow.state.enabled,
      () => {
        this.hooks.onSnowPatch({ enabled: !this.snow.state.enabled });
        this.sync();
      },
      [
        h('div', { class: 'ql-head' }, h('strong', {}, 'Estimated snow'), this.snowOpacityVal),
        modeBar,
        h('div', { class: 'ql-row' }, this.snowAmountLabel, this.snowAmountVal),
        this.snowAmountSlider,
        h('div', { class: 'ql-row' }, this.snowLineLabel, this.snowLineVal),
        this.snowLineSlider,
        h('div', { class: 'ql-row' }, h('span', {}, 'Intensity'), h('span', { class: 'muted' }, '')),
        this.snowOpacitySlider,
      ],
    );
    this.snowBtn = btn;
  }

  /** Sync button states and flyout sliders from LayerManager & SnowController. */
  sync(): void {
    const slope = this.layers.overlays.get('topo-slope');
    this.slopeBtn.classList.toggle('on', Boolean(slope));
    this.slopeBtn.parentElement?.classList.toggle('active', Boolean(slope));
    if (slope) {
      this.slopeOpacitySlider.value = String(slope.opacity);
      this.slopeOpacityVal.textContent = `${Math.round(slope.opacity * 100)}%`;
    } else {
      this.slopeBtn.parentElement?.classList.remove('flyout-open');
    }

    const aspect = this.layers.overlays.get('topo-aspect');
    this.aspectBtn.classList.toggle('on', Boolean(aspect));
    this.aspectBtn.parentElement?.classList.toggle('active', Boolean(aspect));
    if (aspect) {
      this.aspectOpacitySlider.value = String(aspect.opacity);
      this.aspectOpacityVal.textContent = `${Math.round(aspect.opacity * 100)}%`;
    } else {
      this.aspectBtn.parentElement?.classList.remove('flyout-open');
    }

    const st = this.snow.state;
    this.snowBtn.classList.toggle('on', st.enabled);
    this.snowBtn.parentElement?.classList.toggle('active', st.enabled);
    if (!st.enabled) {
      this.snowBtn.parentElement?.classList.remove('flyout-open');
    }
    this.snowModeManual.classList.toggle('on', st.mode === 'manual');
    this.snowModeLive.classList.toggle('on', st.mode === 'live');
    if (st.mode === 'live') {
      this.snowAmountLabel.textContent = 'Snow adjust';
      this.snowAmountSlider.min = '-50';
      this.snowAmountSlider.max = '100';
      this.snowAmountSlider.step = '5';
      this.snowAmountSlider.value = String(st.liveAdjustPct);
      this.snowAmountVal.textContent = st.liveAdjustPct === 0 ? '±0%' : `${st.liveAdjustPct > 0 ? '+' : ''}${st.liveAdjustPct}%`;

      this.snowLineLabel.textContent = 'Line shift';
      this.snowLineSlider.min = '-600';
      this.snowLineSlider.max = '600';
      this.snowLineSlider.step = '50';
      this.snowLineSlider.value = String(st.liveSnowlineShiftM);
      this.snowLineVal.textContent =
        st.liveSnowlineShiftM === 0 ? '±0 m' : `${st.liveSnowlineShiftM > 0 ? '+' : ''}${st.liveSnowlineShiftM} m`;
    } else {
      this.snowAmountLabel.textContent = 'Snow amount';
      this.snowAmountSlider.min = '0';
      this.snowAmountSlider.max = '100';
      this.snowAmountSlider.step = '1';
      this.snowAmountSlider.value = String(st.amount);
      this.snowAmountVal.textContent = `${st.amount}%`;

      this.snowLineLabel.textContent = 'Snowline';
      this.snowLineSlider.min = '0';
      this.snowLineSlider.max = '3500';
      this.snowLineSlider.step = '50';
      this.snowLineSlider.value = String(st.snowlineM);
      this.snowLineVal.textContent = `${st.snowlineM} m`;
    }
    this.snowOpacitySlider.value = String(st.opacity);
    this.snowOpacityVal.textContent = `${Math.round(st.opacity * 100)}%`;
  }
}
