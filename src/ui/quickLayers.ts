// Right-side map quick-tools ("hot tools") for Base Map (Auto Aerial/Topo/Winter/Relief),
// Slope Angle, Slope Aspect, and Estimated Snow.
// Click toggles the layer (or flips Aerial Auto <-> Topo Auto); hovering opens a floating flyout
// to the left of the button (with touch-friendly side handle on coarse pointers).
import type * as maplibregl from 'maplibre-gl';
import { isAerialBase, type AutoBaseMode } from '../layers/autoBase';
import { byId } from '../layers/catalog';
import type { LayerManager } from '../layers/manager';
import { aspectPolarWheelSvg, SLOPE_BANDS } from '../layers/topoOverlays';
import type { SnowController } from '../snow/snowController';
import type { EstimatedSnowState } from '../snow/snowModel';
import { h, slider } from './dom';
import { baseIconKey, LAYER_ICON_SVG } from './layerIcons';

export interface QuickLayersHooks {
  onBaseMode: (mode: AutoBaseMode | 'relief') => void;
  onOverlayToggled: (id: string) => void;
  onOverlayOpacity: (id: string) => void;
  onSnowPatch: (patch: Partial<EstimatedSnowState>) => void;
}

export class QuickLayersControl {
  private group: HTMLElement;
  private baseBtn!: HTMLButtonElement;
  private baseIconSlot!: HTMLElement;
  private baseAutoBadge!: HTMLElement;
  private baseResolvedLabel!: HTMLElement;
  private baseModeBtns = new Map<AutoBaseMode | 'relief', HTMLButtonElement>();

  private slopeBtn!: HTMLButtonElement;
  private aspectBtn!: HTMLButtonElement;
  private contoursBtn!: HTMLButtonElement;
  private snowBtn!: HTMLButtonElement;

  private slopeOpacitySlider!: HTMLInputElement;
  private slopeOpacityVal!: HTMLElement;
  private aspectOpacitySlider!: HTMLInputElement;
  private aspectOpacityVal!: HTMLElement;
  private contoursOpacitySlider!: HTMLInputElement;
  private contoursOpacityVal!: HTMLElement;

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

    this.buildBaseTool();
    this.buildSlopeTool();
    this.buildAspectTool();
    this.buildContoursTool();
    this.buildSnowTool();

    map.addControl({ onAdd: () => this.group, onRemove: () => this.group.remove() }, 'top-right');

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
    options: { alwaysOpenFlyout?: boolean } = {},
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
        title: `${ariaLabel} options`,
        'aria-label': `${ariaLabel} options`,
        onclick: (e: Event) => {
          e.stopPropagation();
          if (!options.alwaysOpenFlyout && !isActive()) return;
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
      if (!options.alwaysOpenFlyout && !isActive()) return;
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
      if (options.alwaysOpenFlyout || !wasActive) {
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

  private buildBaseTool(): void {
    this.baseResolvedLabel = h('div', { class: 'muted ql-base-resolved' }, '');
    const modes: { id: AutoBaseMode | 'relief'; label: string; icon: keyof typeof LAYER_ICON_SVG; title: string }[] = [
      { id: 'topo', label: 'Topo Auto', icon: 'baseTopo', title: 'Best regional topographic map automatically' },
      { id: 'winter', label: 'Winter Auto', icon: 'baseWinter', title: 'Best winter map (swisstopo winter / Mapy winter / topo)' },
      { id: 'aerial', label: 'Aerial Auto', icon: 'baseAerial', title: 'Best regional aerial imagery (10–30 cm / Esri)' },
      { id: 'relief', label: 'Relief', icon: 'baseRelief', title: 'Pure 3D elevation relief with no raster base map' },
    ];
    const grid = h(
      'div',
      { class: 'ql-base-grid' },
      ...modes.map((m) => {
        const icon = h('i', { class: 'layer-icon', 'aria-hidden': 'true' });
        icon.innerHTML = LAYER_ICON_SVG[m.icon];
        const b = h(
          'button',
          {
            type: 'button',
            class: 'ql-base-opt',
            title: m.title,
            onclick: (e: Event) => {
              e.stopPropagation();
              this.hooks.onBaseMode(m.id);
              this.sync();
            },
          },
          icon,
          h('span', {}, m.label),
        );
        this.baseModeBtns.set(m.id, b);
        return b;
      }),
    );

    const { btn, wrap } = this.makeTool(
      LAYER_ICON_SVG.baseTopo,
      'Base map (click: flip Aerial Auto ↔ Topo Auto · hover: all Auto modes)',
      'Base map',
      () => true,
      () => {
        const next: AutoBaseMode = isAerialBase(this.layers.baseId) ? 'topo' : 'aerial';
        this.hooks.onBaseMode(next);
        this.sync();
      },
      [
        h('div', { class: 'ql-head' }, h('strong', {}, 'Base map')),
        grid,
        this.baseResolvedLabel,
      ],
      { alwaysOpenFlyout: true },
    );
    wrap.classList.add('active');
    this.baseIconSlot = h('span', { class: 'ql-btn-icon' });
    this.baseAutoBadge = h('span', { class: 'quick-layer-auto-badge', hidden: true }, 'A');
    btn.replaceChildren(this.baseIconSlot, this.baseAutoBadge);
    this.baseBtn = btn;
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
      LAYER_ICON_SVG.slope,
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
      LAYER_ICON_SVG.aspect,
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

  private buildContoursTool(): void {
    this.contoursOpacityVal = h('span', { class: 'value' }, '85%');
    this.contoursOpacitySlider = slider(0.85, 0.2, 1, 0.05, (v) => {
      this.contoursOpacityVal.textContent = `${Math.round(v * 100)}%`;
      this.layers.setOverlayOpacity('topo-contours', v);
      this.hooks.onOverlayOpacity('topo-contours');
    }, 'Contour lines intensity');
    this.contoursOpacitySlider.classList.add('wide');

    const { btn } = this.makeTool(
      LAYER_ICON_SVG.contours,
      'Contour lines (DEM, global) — hover when active for intensity',
      'Contour lines',
      () => this.layers.overlays.has('topo-contours'),
      () => {
        const on = !this.layers.overlays.has('topo-contours');
        void this.layers.setOverlay('topo-contours', on).then(() => {
          this.hooks.onOverlayToggled('topo-contours');
          this.sync();
        });
      },
      [
        h('div', { class: 'ql-head' }, h('strong', {}, 'Contour lines'), this.contoursOpacityVal),
        h('div', { class: 'ql-label muted' }, 'Intensity'),
        this.contoursOpacitySlider,
        h('div', { class: 'muted', style: 'font-size:10.5px' }, '10/50 m (z14+) · 20/100 m (z13)'),
      ],
    );
    this.contoursBtn = btn;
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
      LAYER_ICON_SVG.estSnow,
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
    // Base map button
    const autoMode = this.layers.autoBaseMode;
    const baseId = this.layers.baseId;
    const iconKey = autoMode === 'aerial' ? 'baseAerial' : autoMode === 'winter' ? 'baseWinter' : autoMode === 'topo' ? 'baseTopo' : baseIconKey(baseId);
    this.baseIconSlot.innerHTML = LAYER_ICON_SVG[iconKey];
    this.baseAutoBadge.hidden = autoMode === null;
    this.baseBtn.classList.toggle('on', autoMode !== null);

    const activeOpt: AutoBaseMode | 'relief' | null = autoMode ?? (baseId === null ? 'relief' : null);
    for (const [id, btn] of this.baseModeBtns) btn.classList.toggle('on', id === activeOpt);
    const activeName = baseId ? (byId.get(baseId)?.name ?? baseId) : 'Relief only (DEM)';
    this.baseResolvedLabel.textContent = autoMode ? `Auto → ${activeName}` : `Manual: ${activeName}`;

    // Slope angle
    const slope = this.layers.overlays.get('topo-slope');
    this.slopeBtn.classList.toggle('on', Boolean(slope));
    this.slopeBtn.parentElement?.classList.toggle('active', Boolean(slope));
    if (slope) {
      this.slopeOpacitySlider.value = String(slope.opacity);
      this.slopeOpacityVal.textContent = `${Math.round(slope.opacity * 100)}%`;
    } else {
      this.slopeBtn.parentElement?.classList.remove('flyout-open');
    }

    // Slope aspect
    const aspect = this.layers.overlays.get('topo-aspect');
    this.aspectBtn.classList.toggle('on', Boolean(aspect));
    this.aspectBtn.parentElement?.classList.toggle('active', Boolean(aspect));
    if (aspect) {
      this.aspectOpacitySlider.value = String(aspect.opacity);
      this.aspectOpacityVal.textContent = `${Math.round(aspect.opacity * 100)}%`;
    } else {
      this.aspectBtn.parentElement?.classList.remove('flyout-open');
    }

    // Contour lines
    const contours = this.layers.overlays.get('topo-contours');
    this.contoursBtn.classList.toggle('on', Boolean(contours));
    this.contoursBtn.parentElement?.classList.toggle('active', Boolean(contours));
    if (contours) {
      this.contoursOpacitySlider.value = String(contours.opacity);
      this.contoursOpacityVal.textContent = `${Math.round(contours.opacity * 100)}%`;
    } else {
      this.contoursBtn.parentElement?.classList.remove('flyout-open');
    }

    // Estimated snow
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
