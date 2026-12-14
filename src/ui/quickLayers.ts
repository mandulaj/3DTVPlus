// Right-side map quick-tools ("hot tools") for Base Map (Auto Aerial/Topo/Winter/Relief),
// Slope Angle, Slope Aspect, and Estimated Snow.
// Click toggles the layer (or flips Aerial Auto <-> Topo Auto); hovering opens a floating flyout
// to the left of the button; on a touch screen holding the button opens it.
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
  /** The SLF measured snow-depth map (Switzerland): whether it is on, and switching it. */
  slfSnowOn: () => boolean;
  onSlfSnow: (on: boolean) => void;
  /** The panel's own switches for summit weather, webcams and the rain radar. */
  weatherBoxes: () => { weather: HTMLInputElement; webcams: HTMLInputElement; radar: HTMLInputElement };
  /** Avalanche bulletins: Switzerland (SLF) and Austria / Italy (EAWS). */
  bulletinsOn: () => { ch: boolean; eaws: boolean };
  onBulletin: (which: 'ch' | 'eaws', on: boolean) => void;
}

export class QuickLayersControl {
  private group: HTMLElement;
  private baseBtn!: HTMLButtonElement;
  private baseIconSlot!: HTMLElement;
  private baseAutoBadge!: HTMLElement;
  private baseResolvedLabel!: HTMLElement;
  private baseModeBtns = new Map<AutoBaseMode | 'relief', HTMLButtonElement>();

  private slopeBtn!: HTMLButtonElement;
  private slfSnowBox!: HTMLInputElement;
  private bulletinBtn!: HTMLButtonElement;
  private weatherBtn!: HTMLButtonElement;
  private weatherChecks: { key: 'weather' | 'webcams' | 'radar'; box: HTMLInputElement }[] = [];
  private bulletinChBox!: HTMLInputElement;
  private bulletinEawsBox!: HTMLInputElement;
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
    map: maplibregl.Map,
    private layers: LayerManager,
    private snow: SnowController,
    private hooks: QuickLayersHooks,
  ) {
    this.group = h('div', { class: 'maplibregl-ctrl maplibregl-ctrl-group quick-layers-ctrl' });

    this.buildBaseTool();
    this.buildSlopeTool();
    this.buildAspectTool();
    this.buildWeatherTool();
    this.buildSnowTool();
    this.buildBulletinTool();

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
    const wrap = h('div', { class: 'quick-layer-item' }, btn, flyout);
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
    // Touch: holding the button opens its settings (also while the tool is off) without toggling it.
    let held = false;
    let holdTimer: number | undefined;
    btn.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch') return;
      held = false;
      clearTimeout(holdTimer);
      holdTimer = window.setTimeout(() => {
        held = true;
        navigator.vibrate?.(12);
        this.closeAll(wrap);
        wrap.classList.add('flyout-open');
      }, 450);
    });
    for (const type of ['pointerup', 'pointercancel', 'pointerleave'] as const) btn.addEventListener(type, () => clearTimeout(holdTimer));
    btn.addEventListener('contextmenu', (e) => e.preventDefault()); // the hold is ours, not the browser's menu
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (held) {
        held = false; // the hold opened the settings: no toggle
        return;
      }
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
      { id: 'topo', label: 'Topo', icon: 'baseTopo', title: 'Topo Auto: the best regional topographic map' },
      { id: 'winter', label: 'Winter', icon: 'baseWinter', title: 'Winter Auto: the best winter map (swisstopo winter / Mapy winter / topo)' },
      { id: 'aerial', label: 'Aerial', icon: 'baseAerial', title: 'Aerial Auto: the best regional aerial imagery (10–30 cm / Esri)' },
      { id: 'relief', label: 'Relief', icon: 'baseRelief', title: 'Just the 3D relief, no base map' },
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
            class: `ql-base-opt ql-base-${m.id}`,
            title: m.title,
            onclick: (e: Event) => {
              e.stopPropagation();
              this.hooks.onBaseMode(m.id);
              this.sync();
            },
          },
          icon,
          h('span', { class: 'ql-base-name' }, m.label),
          m.id === 'relief' ? null : h('small', {}, 'auto'),
        );
        this.baseModeBtns.set(m.id, b);
        return b;
      }),
    );

    const { btn, wrap } = this.makeTool(
      LAYER_ICON_SVG.baseTopo,
      'Base map (click: Aerial ↔ Topo Auto)',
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
      this.setOpacity('topo-slope', v);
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
      'Slope angle (hover: intensity)',
      'Slope angle',
      () => this.layers.overlays.has('topo-slope'),
      () => {
        const on = !this.layers.overlays.has('topo-slope');
        void this.layers.setOverlay('topo-slope', on, this.pendingState('topo-slope', on)).then(() => {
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
      this.setOpacity('topo-aspect', v);
      this.hooks.onOverlayOpacity('topo-aspect');
    }, 'Slope aspect intensity');
    this.aspectOpacitySlider.classList.add('wide');

    const wheelWrap = h('div', { class: 'ql-wheel' });
    wheelWrap.innerHTML = aspectPolarWheelSvg(62);

    const { btn } = this.makeTool(
      LAYER_ICON_SVG.aspect,
      'Slope aspect (hover: intensity)',
      'Slope aspect',
      () => this.layers.overlays.has('topo-aspect'),
      () => {
        const on = !this.layers.overlays.has('topo-aspect');
        void this.layers.setOverlay('topo-aspect', on, this.pendingState('topo-aspect', on)).then(() => {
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
    this.snowModeLive = h('button', { type: 'button', onclick: () => this.hooks.onSnowPatch({ mode: 'live' }) }, 'Live model');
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
      'Estimated snow (hover: controls)',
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

  private buildWeatherTool(): void {
    // Mirrors of the panel's switches: flipping one flips the panel's and lets its handler run.
    const flip = (key: 'weather' | 'webcams' | 'radar', on: boolean) => {
      const box = this.hooks.weatherBoxes()[key];
      if (box.checked === on) return;
      box.checked = on;
      box.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const labels = { weather: 'Summit & town weather', webcams: 'Webcams', radar: 'Rain radar' } as const;
    this.weatherChecks = (['weather', 'webcams', 'radar'] as const).map((key) => {
      const box = h('input', { type: 'checkbox', onchange: () => {
        flip(key, box.checked);
        this.sync();
      } });
      return { key, box };
    });
    const { btn, wrap } = this.makeTool(
      LAYER_ICON_SVG.weatherQuick,
      'Weather',
      'Weather',
      () => this.hooks.weatherBoxes().weather.checked,
      () => {
        flip('weather', !this.hooks.weatherBoxes().weather.checked);
        this.sync();
      },
      [
        h('div', { class: 'ql-head' }, h('strong', {}, 'Weather')),
        ...this.weatherChecks.map(({ key, box }, i) => h('label', { class: i ? 'ql-check ql-check-plain' : 'ql-check ql-check-first' }, box, h('span', {}, labels[key]))),
      ],
    );
    this.weatherBtn = btn;
    wrap.addEventListener('pointerenter', () => this.sync());
    wrap.addEventListener('pointerdown', () => this.sync());
  }

  private buildBulletinTool(): void {
    const changed = (which: 'ch' | 'eaws', box: HTMLInputElement) => {
      this.hooks.onBulletin(which, box.checked);
      this.sync();
    };
    this.bulletinChBox = h('input', { type: 'checkbox', onchange: () => changed('ch', this.bulletinChBox) });
    this.bulletinEawsBox = h('input', { type: 'checkbox', onchange: () => changed('eaws', this.bulletinEawsBox) });
    this.slfSnowBox = h('input', { type: 'checkbox', onchange: () => {
      this.hooks.onSlfSnow(this.slfSnowBox.checked);
      this.sync();
    } });
    const scale = h(
      'div',
      { class: 'ql-danger-scale' },
      ...['#ccff66', '#ffff00', '#ff9900', '#ff0000', '#1a1a1a'].map((colour, i) => {
        const chip = h('span', { title: ['Low', 'Moderate', 'Considerable', 'High', 'Very high'][i] }, String(i + 1));
        chip.style.background = colour;
        if (i === 4) chip.style.color = '#fff';
        return chip;
      }),
    );
    const { btn, wrap } = this.makeTool(
      LAYER_ICON_SVG.avalancheBulletin,
      'Avalanche bulletin and SLF snow',
      'Avalanche bulletin',
      () => this.bulletinChBox.checked || this.bulletinEawsBox.checked || this.slfSnowBox.checked,
      () => {
        // On: the bulletins. Off: everything this tool holds, the SLF snow map too (as a preset leaves it).
        const b = this.hooks.bulletinsOn();
        const anyOn = b.ch || b.eaws || this.hooks.slfSnowOn();
        this.hooks.onBulletin('ch', !anyOn);
        this.hooks.onBulletin('eaws', !anyOn);
        if (anyOn && this.hooks.slfSnowOn()) this.hooks.onSlfSnow(false);
        this.sync();
      },
      [
        h('div', { class: 'ql-head' }, h('strong', {}, 'Avalanche bulletin')),
        scale,
        h('label', { class: 'ql-check' }, this.bulletinChBox, h('span', {}, 'Switzerland (SLF)')),
        h('label', { class: 'ql-check ql-check-plain' }, this.bulletinEawsBox, h('span', {}, 'Austria / Italy (EAWS)')),
        h('label', { class: 'ql-check', title: 'Measured snow depth from SLF (Switzerland)' }, this.slfSnowBox, h('span', {}, 'SLF snow depth map (CH)')),
      ],
    );
    this.bulletinBtn = btn;
    wrap.addEventListener('pointerenter', () => this.sync());
    wrap.addEventListener('pointerdown', () => this.sync());
  }

  /** Opacity picked while the overlay was off, used when it is switched on. */
  private pendingOpacity = new Map<string, number>();

  private setOpacity(id: string, v: number): void {
    if (this.layers.overlays.has(id)) this.layers.setOverlayOpacity(id, v);
    else this.pendingOpacity.set(id, v);
  }

  private pendingState(id: string, on: boolean): { opacity: number } | undefined {
    const opacity = this.pendingOpacity.get(id);
    this.pendingOpacity.delete(id);
    return on && opacity !== undefined ? { opacity } : undefined;
  }

  /** A tool's on state; its flyout closes when the tool is switched off (one opened while off stays). */
  private setActive(btn: HTMLButtonElement, on: boolean): void {
    const item = btn.parentElement;
    if (item && !on && item.classList.contains('active')) item.classList.remove('flyout-open');
    btn.classList.toggle('on', on);
    item?.classList.toggle('active', on);
  }

  /** Sync button states and flyout sliders from LayerManager & SnowController. */
  sync(): void {
    if (this.slfSnowBox) this.slfSnowBox.checked = this.hooks.slfSnowOn();
    if (this.weatherBtn) {
      const boxes = this.hooks.weatherBoxes();
      for (const { key, box } of this.weatherChecks) box.checked = boxes[key].checked;
      this.setActive(this.weatherBtn, boxes.weather.checked);
    }
    if (this.bulletinBtn) {
      const b = this.hooks.bulletinsOn();
      this.bulletinChBox.checked = b.ch;
      this.bulletinEawsBox.checked = b.eaws;
      this.setActive(this.bulletinBtn, b.ch || b.eaws || this.slfSnowBox.checked);
    }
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
    this.setActive(this.slopeBtn, Boolean(slope));
    if (slope) {
      this.slopeOpacitySlider.value = String(slope.opacity);
      this.slopeOpacityVal.textContent = `${Math.round(slope.opacity * 100)}%`;
    }

    // Slope aspect
    const aspect = this.layers.overlays.get('topo-aspect');
    this.setActive(this.aspectBtn, Boolean(aspect));
    if (aspect) {
      this.aspectOpacitySlider.value = String(aspect.opacity);
      this.aspectOpacityVal.textContent = `${Math.round(aspect.opacity * 100)}%`;
    }

    // Estimated snow
    const st = this.snow.state;
    this.setActive(this.snowBtn, st.enabled);
    this.snowModeManual.classList.toggle('on', st.mode === 'manual');
    this.snowModeLive.classList.toggle('on', st.mode === 'live');
    if (st.mode === 'live') {
      this.snowAmountLabel.textContent = 'Snow adjustment';
      this.snowAmountSlider.min = '-50';
      this.snowAmountSlider.max = '100';
      this.snowAmountSlider.step = '5';
      this.snowAmountSlider.value = String(st.liveAdjustPct);
      this.snowAmountVal.textContent = st.liveAdjustPct === 0 ? '±0%' : `${st.liveAdjustPct > 0 ? '+' : ''}${st.liveAdjustPct}%`;

      this.snowLineLabel.textContent = 'Snowline shift';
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
