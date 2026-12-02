// <dg-player> CustomElement shell, controls, keyboard navigation, and stateless step driver.
import { arr, clamp, escHtml, parseFlowItem, round1 } from '../core/model.mjs';
import { plainText, renderInlineMd } from '../core/text.mjs';
import { validateDiagramRuntime } from '../core/validate.mjs';
import { PLAYER_STYLES } from './styles.mjs';
import {
  SVG_NS,
  kindVar,
  renderDiagramSvg,
  resolveFallbackGeometry,
  writeRichSpanContent,
  writeSvgLines,
} from './svg-renderer.mjs';
import { renderStepNotes } from './notes.mjs';
import { renderStepBadges, renderStepRegions } from './overlays.mjs';
import { createTokenController } from './tokens.mjs';
import { computeCameraTarget, createCameraController } from './camera.mjs';

export function defineDgPlayer(win) {
  if (!win || !win.customElements || typeof win.customElements.get !== 'function') return null;
  if (win.customElements.get('dg-player')) return win.DgPlayer || null;
  const BaseElement = typeof HTMLElement !== 'undefined' ? HTMLElement : win.HTMLElement;
  if (typeof BaseElement !== 'function') return null;

  class DgPlayer extends BaseElement {
    static get observedAttributes() { return ['src', 'scene', 'step']; }

    constructor() {
      super();
      this._root = this.attachShadow({ mode: 'open' });
      this._si = 0;
      this._step = 0;
      this._timer = 0;
      this._tokens = createTokenController();
      this._camera = createCameraController();
      this._tokenBoxes = [];
      this._regionBoxes = [];
      this._noteBoxes = [];
      this._playing = false;
      this._ready = false;
      this._origOpen = false;
      this._zoom = 1;
      this._panX = 0;
      this._panY = 0;
      this._drag = null;
      this._onKey = this._onKey.bind(this);
    }

    connectedCallback() {
      if (!this.$) this._buildShell();
      this._global = this.getAttribute('keyboard') === 'global';
      if (this._global) {
        document.addEventListener('keydown', this._onKey);
      } else {
        if (!this.hasAttribute('tabindex')) this.tabIndex = 0;
        this.addEventListener('keydown', this._onKey);
      }
      if (this._data) {
        if (!this._ready) this._init();
      } else {
        this._load();
      }
    }

    disconnectedCallback() {
      this.pause();
      this._tokens.stop();
      if (this._camera) this._camera.cancel();
      document.removeEventListener('keydown', this._onKey);
      this.removeEventListener('keydown', this._onKey);
    }

    attributeChangedCallback(name, o, v) {
      if (!this._ready || o === v) return;
      if (name === 'src') {
        this._data = null;
        this._ready = false;
        this._load();
      } else if (name === 'scene') {
        this.goto(v, 0);
      } else if (name === 'step') {
        this.goto(null, parseInt(v, 10) || 0);
      }
    }

    set data(d) {
      this._data = d;
      this._ready = false;
      if (this.$ && this.isConnected) this._init();
    }
    get data() { return this._data; }
    get step() { return this._step; }
    get scene() {
      return this._data && this._data.scenes[this._si] ? this._data.scenes[this._si].id : null;
    }

    async _load() {
      const inline = this.querySelector('script[type="application/json"]');
      try {
        if (inline) {
          this._data = JSON.parse(inline.textContent);
        } else if (this.getAttribute('src')) {
          const r = await fetch(this.getAttribute('src'));
          if (!r.ok) throw new Error('HTTP ' + r.status);
          this._data = await r.json();
        } else {
          return;
        }
        this._init();
      } catch (e) {
        this._fail(['无法加载图数据: ' + e.message]);
      }
    }

    _buildShell() {
      this._root.innerHTML = `<style>${PLAYER_STYLES}</style>
<div class="wrap" part="frame">
  <div class="head" part="head"><div class="ttl"><span class="title"></span><span class="src"></span></div>
    <div class="tools"><div class="seg"></div><div class="zoom-ctl" aria-label="缩放控制"><button class="z-out" title="缩小 (-)">−</button><button class="z-reset" title="重置缩放 (0)">100%</button><button class="z-in" title="放大 (+)">+</button></div><button class="orig-btn" hidden title="对照原图 (O)">原图</button></div></div>
  <div class="summary" hidden></div>
  <div class="legend" hidden></div>
  <div class="stage" part="stage"><svg class="dg" xmlns="${SVG_NS}"></svg><div class="tip"><b></b><span></span></div>
    <div class="orig"><img alt="original figure"></div><div class="err" hidden></div></div>
  <div class="cap" part="caption"><div class="cap-head"><span class="idx"></span><span class="ctitle"></span><span class="tag" hidden></span></div>
    <div class="say"></div><div class="ref" hidden></div></div>
  <div class="ctl" part="controls"><button class="prev">上一步</button><button class="play primary">播放</button><button class="next">下一步</button>
    <div class="dots"></div><span class="hint">← → 步进 · 空格 播放</span></div>
</div>`;
      const q = s => this._root.querySelector(s);
      this.$ = {
        title: q('.title'),
        src: q('.src'),
        seg: q('.seg'),
        zOut: q('.z-out'),
        zReset: q('.z-reset'),
        zIn: q('.z-in'),
        origBtn: q('.orig-btn'),
        summary: q('.summary'),
        legend: q('.legend'),
        stage: q('.stage'),
        svg: q('svg.dg'),
        tip: q('.tip'),
        orig: q('.orig'),
        origImg: q('.orig img'),
        err: q('.err'),
        idx: q('.idx'),
        ctitle: q('.ctitle'),
        tag: q('.tag'),
        say: q('.say'),
        ref: q('.ref'),
        prev: q('.prev'),
        play: q('.play'),
        next: q('.next'),
        dots: q('.dots'),
        hint: q('.hint'),
      };
      const tap = (btn, fn) => btn.addEventListener('click', e => { e.stopPropagation(); btn.blur(); fn(); });
      tap(this.$.prev, () => { this.pause(); this.prev(); });
      tap(this.$.next, () => { this.pause(); this.next(); });
      tap(this.$.play, () => (this._playing ? this.pause() : this.play()));
      if (this.$.zOut) tap(this.$.zOut, () => this.zoomOut());
      if (this.$.zReset) tap(this.$.zReset, () => this.resetZoom());
      if (this.$.zIn) tap(this.$.zIn, () => this.zoomIn());
      tap(this.$.origBtn, () => this._toggleOrig());
      this.$.orig.addEventListener('click', () => this._toggleOrig(false));
      this._root.addEventListener('click', () => this.$.tip.classList.remove('show'));
      this._bindZoomPan();
    }

    _bindZoomPan() {
      const svg = this.$.svg;
      if (!svg || typeof svg.addEventListener !== 'function') return;

      svg.addEventListener('wheel', ev => {
        if (!this._ready || this._origOpen || !(ev.ctrlKey || ev.metaKey)) return;
        ev.preventDefault();
        const r = svg.getBoundingClientRect ? svg.getBoundingClientRect() : null;
        const fx = r && r.width > 0 ? clamp((ev.clientX - r.left) / r.width, 0, 1) : 0.5;
        const fy = r && r.height > 0 ? clamp((ev.clientY - r.top) / r.height, 0, 1) : 0.5;
        const factor = ev.deltaY < 0 ? 1.2 : 1 / 1.2;
        this.setZoom(this._zoom * factor, fx, fy);
      }, { passive: false });

      svg.addEventListener('dblclick', ev => {
        if (!this._ready || this._origOpen) return;
        if (this._zoom > 1.01) {
          this.resetZoom();
        } else {
          const r = svg.getBoundingClientRect ? svg.getBoundingClientRect() : null;
          const fx = r && r.width > 0 ? clamp((ev.clientX - r.left) / r.width, 0, 1) : 0.5;
          const fy = r && r.height > 0 ? clamp((ev.clientY - r.top) / r.height, 0, 1) : 0.5;
          this.setZoom(2, fx, fy);
        }
      });

      svg.addEventListener('pointerdown', ev => {
        if (!this._ready || this._origOpen || this._zoom <= 1.01 || ev.button !== 0) return;
        if (this._camera) this._camera.cancel();
        const r = svg.getBoundingClientRect ? svg.getBoundingClientRect() : null;
        if (!r || !(r.width > 0) || !(r.height > 0)) return;
        this._drag = {
          id: ev.pointerId,
          startX: ev.clientX,
          startY: ev.clientY,
          panX: this._panX,
          panY: this._panY,
          rectW: r.width,
          rectH: r.height,
        };
        if (this.$.stage && this.$.stage.classList) this.$.stage.classList.add('is-panning');
        if (typeof svg.setPointerCapture === 'function') {
          try { svg.setPointerCapture(ev.pointerId); } catch (_) { /* ignore */ }
        }
        ev.preventDefault();
      });

      svg.addEventListener('pointermove', ev => {
        const dr = this._drag;
        if (!dr || !this._vb) return;
        const curW = this._vb.w / this._zoom;
        const curH = this._vb.h / this._zoom;
        const scale = Math.min(dr.rectW / curW, dr.rectH / curH);
        const dxSvg = scale > 0 ? (ev.clientX - dr.startX) / scale : 0;
        const dySvg = scale > 0 ? (ev.clientY - dr.startY) / scale : 0;
        this._panX = clamp(dr.panX - dxSvg, 0, Math.max(0, this._vb.w - curW));
        this._panY = clamp(dr.panY - dySvg, 0, Math.max(0, this._vb.h - curH));
        this._applyViewBox();
      });

      const endDrag = ev => {
        if (!this._drag) return;
        const pid = this._drag.id;
        this._drag = null;
        if (this.$.stage && this.$.stage.classList) this.$.stage.classList.remove('is-panning');
        if (ev && typeof svg.releasePointerCapture === 'function') {
          try { svg.releasePointerCapture(pid); } catch (_) { /* ignore */ }
        }
      };
      svg.addEventListener('pointerup', endDrag);
      svg.addEventListener('pointercancel', endDrag);
    }

    get zoom() { return this._zoom; }

    get fullViewBox() {
      if (!this._vb) return null;
      return {
        x: this._vb.x || 0,
        y: this._vb.y || 0,
        w: this._vb.w,
        h: this._vb.h,
      };
    }

    get currentViewBox() {
      if (!this._vb) return null;
      if (this._zoom <= 1) {
        return {
          x: this._vb.x || 0,
          y: this._vb.y || 0,
          w: this._vb.w,
          h: this._vb.h,
        };
      }
      return {
        x: round1(this._vb.x + this._panX) || 0,
        y: round1(this._vb.y + this._panY) || 0,
        w: round1(this._vb.w / this._zoom),
        h: round1(this._vb.h / this._zoom),
      };
    }

    setZoom(level, fx = 0.5, fy = 0.5) {
      if (!this._vb) return;
      if (this._camera) this._camera.cancel();
      const next = clamp(Math.round(level * 100) / 100, 1, 4);
      const oldW = this._vb.w / this._zoom;
      const oldH = this._vb.h / this._zoom;
      const wx = this._vb.x + this._panX + fx * oldW;
      const wy = this._vb.y + this._panY + fy * oldH;
      this._zoom = next <= 1.02 ? 1 : next;
      const newW = this._vb.w / this._zoom;
      const newH = this._vb.h / this._zoom;
      if (this._zoom === 1) {
        this._panX = 0;
        this._panY = 0;
      } else {
        this._panX = clamp(wx - this._vb.x - fx * newW, 0, Math.max(0, this._vb.w - newW));
        this._panY = clamp(wy - this._vb.y - fy * newH, 0, Math.max(0, this._vb.h - newH));
      }
      this._applyViewBox();
    }

    zoomIn() {
      const steps = [1, 1.25, 1.5, 2, 2.5, 3, 4];
      const next = steps.find(s => s > this._zoom + 0.01) || 4;
      this.setZoom(next);
    }

    zoomOut() {
      const steps = [4, 3, 2.5, 2, 1.5, 1.25, 1];
      const next = steps.find(s => s < this._zoom - 0.01) || 1;
      this.setZoom(next);
    }

    resetZoom() {
      if (this._camera) this._camera.cancel();
      this._zoom = 1;
      this._panX = 0;
      this._panY = 0;
      this._drag = null;
      this._applyViewBox();
    }

    _applyViewBox() {
      if (!this._vb || !this.$ || !this.$.svg) return;
      if (this._zoom <= 1) {
        this.$.svg.setAttribute('viewBox', `${this._vb.x} ${this._vb.y} ${this._vb.w} ${this._vb.h}`);
      } else {
        const w = this._vb.w / this._zoom;
        const h = this._vb.h / this._zoom;
        this.$.svg.setAttribute(
          'viewBox',
          `${round1(this._vb.x + this._panX)} ${round1(this._vb.y + this._panY)} ${round1(w)} ${round1(h)}`
        );
      }
      if (this.$.stage && this.$.stage.classList) {
        this.$.stage.classList.toggle('is-zoomed', this._zoom > 1);
        if (this._zoom <= 1) this.$.stage.classList.remove('is-panning');
      }
      if (this.$.zReset) {
        this.$.zReset.textContent = `${Math.round(this._zoom * 100)}%`;
        this.$.zReset.disabled = this._zoom <= 1;
      }
      if (this.$.zOut) this.$.zOut.disabled = this._zoom <= 1;
      if (this.$.zIn) this.$.zIn.disabled = this._zoom >= 4;
    }

    _fail(errs) {
      this.$.err.hidden = false;
      this.$.err.textContent = '⚠ 图数据有错误\n' + errs.map(e => '• ' + e).join('\n');
    }

    _init() {
      const d = this._data;
      const errs = validateDiagramRuntime(d);
      if (errs.length) {
        this._fail(errs);
        return;
      }
      this.$.err.hidden = true;
      this._idx = {};
      d.elements.forEach(e => {
        if (!e.type) e.type = 'node';
        this._idx[e.id] = e;
      });
      this._kinds = d.kinds || {};
      this._gloss = d.glossary || {};

      const geom = resolveFallbackGeometry(d, this._idx);
      this._vb = geom.vb;
      this._base = geom.base;

      this.$.title.textContent = d.title || '';
      this.$.src.textContent = d.source || '';
      this.$.summary.hidden = !d.summary;
      this.$.summary.innerHTML = d.summary ? '<b>主线：</b>' + renderInlineMd(d.summary) : '';
      this.$.origBtn.hidden = !d.original;
      if (d.original) {
        this.$.origImg.src = d.original;
        this.$.hint.textContent = '← → 步进 · 空格 播放 · +/- 缩放 · O 原图';
      } else {
        this.$.hint.textContent = '← → 步进 · 空格 播放 · +/- 缩放';
      }
      this._buildLegend();
      this._buildScenes();
      this._render();
      this.resetZoom();

      this._ready = true;
      const sc = this.getAttribute('scene');
      const si = sc != null
        ? Math.max(0, d.scenes.findIndex(s => s.id === sc || String(d.scenes.indexOf(s)) === sc))
        : 0;
      this._si = -1;
      this.goto(si, parseInt(this.getAttribute('step'), 10) || 0);
    }

    _buildLegend() {
      const usage = {};
      this._data.elements.forEach(e => {
        if (!e.kind || e.hidden) return;
        const t = e.type || 'node';
        if (t === 'node') {
          if (e.shape === 'tag') return;
          usage[e.kind] = 'box';
        } else if (t === 'group') {
          const kDef = this._kinds[e.kind];
          const isColored = Boolean(kDef && kDef.slot != null && kDef.slot !== 'neutral');
          if (isColored && (e.border !== 'none' || e.fill === 'tint')) {
            usage[e.kind] = 'box';
          }
        } else if (t === 'wave') {
          usage[e.kind] = 'box';
        } else if (t === 'link') {
          if (!usage[e.kind]) usage[e.kind] = 'line';
        }
      });
      const items = Object.keys(this._kinds).filter(
        k => this._kinds[k].name && this._kinds[k].legend !== false && usage[k]
      );
      this.$.legend.hidden = !items.length;
      this.$.legend.innerHTML = items
        .map(k => `<span><i class="${usage[k] === 'line' ? '' : 'box'}" style="--k:${kindVar(this._kinds, k)}"></i>${escHtml(this._kinds[k].name)}</span>`)
        .join('');
    }

    _buildScenes() {
      const scenes = this._data.scenes;
      this.$.seg.innerHTML = '';
      if (scenes.length < 2) return;
      scenes.forEach((s, i) => {
        const b = document.createElement('button');
        b.textContent = s.label || s.id || ('场景 ' + (i + 1));
        b.addEventListener('click', e => {
          e.stopPropagation();
          b.blur();
          this.pause();
          this.goto(i, 0);
        });
        this.$.seg.appendChild(b);
      });
    }

    _buildDots() {
      const n = this._scene().steps.length;
      this.$.dots.innerHTML = '';
      for (let i = 0; i < n; i++) {
        const b = document.createElement('button');
        b.title = `${i + 1}. ${this._scene().steps[i].title || ''}`;
        b.addEventListener('click', e => {
          e.stopPropagation();
          b.blur();
          this.pause();
          this.goto(null, i);
        });
        this.$.dots.appendChild(b);
      }
      [...this.$.seg.children].forEach((b, i) => b.classList.toggle('on', i === this._si));
    }

    _render() {
      const rendered = renderDiagramSvg({
        svg: this.$.svg,
        data: this._data,
        idx: this._idx,
        kinds: this._kinds,
        gloss: this._gloss,
        vb: this._vb,
        base: this._base,
        tipEl: this.$.tip,
        placeTip: ev => this._placeTip(ev),
      });
      this._L = rendered.layers;
      this._g = rendered.gMap;
      this._wire = rendered.wireMap;
      this._txt = rendered.txtMap;
      this._tokenBoxes = [];
    }

    _placeTip(ev) {
      const r = this.$.stage.getBoundingClientRect();
      const t = this.$.tip;
      const tw = t.offsetWidth || 220;
      const th = t.offsetHeight || 50;
      let x = ev.clientX - r.left + 14;
      let y = ev.clientY - r.top - th - 12;
      if (x + tw > r.width - 6) x = Math.max(6, r.width - tw - 6);
      if (y < 6) y = ev.clientY - r.top + 18;
      t.style.left = x + 'px';
      t.style.top = y + 'px';
    }

    /* ---------- navigation ---------- */
    _scene() { return this._data.scenes[this._si]; }

    goto(scene, step) {
      if (!this._ready) return;
      if (scene != null) {
        const i = typeof scene === 'number'
          ? scene
          : this._data.scenes.findIndex(s => s.id === scene);
        if (i >= 0 && i !== this._si) {
          this._si = i;
          this._buildDots();
          this.resetZoom();
        }
      }
      const n = this._scene().steps.length;
      this._step = clamp(step | 0, 0, n - 1);
      this._apply();
    }

    next() {
      if (!this._ready) return;
      if (this._step < this._scene().steps.length - 1) this.goto(null, this._step + 1);
      else this.pause();
    }

    prev() {
      if (!this._ready) return;
      if (this._step > 0) this.goto(null, this._step - 1);
    }

    play() {
      if (!this._ready) return;
      if (this._step >= this._scene().steps.length - 1) this.goto(null, 0);
      this._playing = true;
      this.$.play.textContent = '暂停';
      this._schedule();
    }

    pause() {
      this._playing = false;
      clearTimeout(this._timer);
      if (this.$) this.$.play.textContent = '播放';
    }

    _schedule() {
      clearTimeout(this._timer);
      if (!this._playing) return;
      const st = this._scene().steps[this._step];
      const ms = st.dur ? st.dur * 1000 : clamp(2400 + plainText(st.say).length * 110, 3500, 10000);
      this._timer = setTimeout(() => {
        if (!this._playing) return;
        if (this._step < this._scene().steps.length - 1) {
          this.goto(null, this._step + 1);
          this._schedule();
        } else {
          this.pause();
        }
      }, ms);
    }

    _onKey(e) {
      if (!this._ready || e.ctrlKey || e.metaKey || e.altKey) return;
      const tg = e.composedPath()[0];
      if (tg && /^(INPUT|SELECT|TEXTAREA)$/.test(tg.tagName)) return;
      const k = e.key;
      if (this._origOpen) {
        if (k === 'Escape' || k === 'o' || k === 'O') {
          this._toggleOrig(false);
          e.preventDefault();
        }
        return;
      }
      if (k === 'ArrowRight') { this.pause(); this.next(); }
      else if (k === 'ArrowLeft') { this.pause(); this.prev(); }
      else if (k === ' ') { this._playing ? this.pause() : this.play(); }
      else if (k === 'Home') { this.pause(); this.goto(null, 0); }
      else if (k === 'End') { this.pause(); this.goto(null, 1e9); }
      else if (k === '+' || k === '=') { this.zoomIn(); }
      else if (k === '-') { this.zoomOut(); }
      else if (k === '0') { this.resetZoom(); }
      else if ((k === 'o' || k === 'O') && this._data.original) this._toggleOrig();
      else return;
      e.preventDefault();
    }

    _toggleOrig(force) {
      this._origOpen = force != null ? force : !this._origOpen;
      this.$.orig.classList.toggle('show', this._origOpen);
      this.$.origBtn.classList.toggle('primary', this._origOpen);
    }

    /* ---------- per-step state (stateless: every step fully describes itself) ---------- */
    _apply() {
      if (this._camera) this._camera.cancel();
      const sc = this._scene();
      const steps = sc.steps;
      const st = steps[this._step] || {};
      const show = new Set(arr(st.show));
      const hide = new Set(arr(st.hide));
      const focus = new Set(arr(st.focus));
      const ctx = new Set(arr(st.context));
      const pulse = new Set(arr(st.pulse));
      const flow = new Set();
      const flowRev = new Set();
      for (const raw of arr(st.flow)) {
        const fi = parseFlowItem(raw);
        if (!fi.id) continue;
        flow.add(fi.id);
        if (fi.reverse) flowRev.add(fi.id);
      }
      const trace = new Set();
      const traceRev = new Set();
      for (const raw of arr(st.trace)) {
        const ti = parseFlowItem(raw);
        if (!ti.id) continue;
        trace.add(ti.id);
        if (ti.reverse) traceRev.add(ti.id);
      }
      const marks = st.mark || {};
      const set = st.set || {};
      const visited = new Set();

      const addLinkEndsTo = (targetSet, id) => {
        const e = this._idx[id];
        if (e && e.type === 'link') {
          if (e._from) targetSet.add(e._from);
          if (e._to) targetSet.add(e._to);
        }
      };
      const expandGroupTo = (targetSet, groupId, seen = new Set()) => {
        if (seen.has(groupId)) return;
        seen.add(groupId);
        const e = this._idx[groupId];
        if (!e || e.type !== 'group' || !e._members) return;
        for (const m of e._members) {
          targetSet.add(m);
          const me = this._idx[m];
          if (me && me.type === 'group') expandGroupTo(targetSet, m, seen);
        }
      };
      for (const id of [...focus]) {
        addLinkEndsTo(ctx, id);
        expandGroupTo(ctx, id);
      }
      for (const id of [...ctx]) {
        expandGroupTo(ctx, id);
      }
      flow.forEach(id => { ctx.add(id); addLinkEndsTo(ctx, id); });
      trace.forEach(id => { ctx.add(id); addLinkEndsTo(ctx, id); });
      arr(st.tokens).forEach(t => arr(t.via || t.on).forEach(id => { ctx.add(id); addLinkEndsTo(ctx, id); }));
      arr(st.notes).forEach(n => ctx.add(n.at));
      arr(st.regions).forEach(reg => arr(reg && reg.of).forEach(id => { ctx.add(id); expandGroupTo(ctx, id); }));
      arr(st.badges).forEach(b => { if (b && b.at) ctx.add(b.at); });
      pulse.forEach(id => { ctx.add(id); addLinkEndsTo(ctx, id); expandGroupTo(ctx, id); });
      Object.keys(set).forEach(id => ctx.add(id));

      // 3-tier visual memory: stateless fold of prior focused steps (when scene.trail === 'auto') + step.visited
      if (sc.trail === 'auto') {
        for (let pi = 0; pi < this._step; pi++) {
          const prev = steps[pi] || {};
          const prevFocus = arr(prev.focus);
          if (!prevFocus.length) continue;
          for (const id of prevFocus) {
            visited.add(id);
            addLinkEndsTo(visited, id);
            expandGroupTo(visited, id);
          }
        }
      }
      for (const id of arr(st.visited)) {
        visited.add(id);
        addLinkEndsTo(visited, id);
        expandGroupTo(visited, id);
      }
      const anyFocus = focus.size > 0;

      const getAttachChain = el => {
        const chain = [];
        const seen = new Set([el.id]);
        let cur = el;
        for (let hop = 0; hop < 4 && cur && cur.attach; hop++) {
          const nextId = cur.attach;
          if (seen.has(nextId)) break;
          const nextEl = this._idx[nextId];
          if (!nextEl) break;
          seen.add(nextId);
          chain.push(nextEl);
          cur = nextEl;
        }
        return chain;
      };

      const isElHidden = (el, depth = 0, seen = new Set()) => {
        if (!el || seen.has(el.id)) return false;
        if ((el.hidden && !show.has(el.id)) || hide.has(el.id)) return true;
        if (show.has(el.id)) return false;
        if (depth < 4 && el.attach && this._idx[el.attach]) {
          seen.add(el.id);
          return isElHidden(this._idx[el.attach], depth + 1, seen);
        }
        return false;
      };

      for (const e of this._data.elements) {
        const g = this._g[e.id];
        if (!g) continue;
        const chain = getAttachChain(e);
        const hidden = isElHidden(e);
        const f = focus.has(e.id) || chain.some(a => focus.has(a.id));
        const c = ctx.has(e.id) || chain.some(a => ctx.has(a.id));
        const v = !f && !c && (visited.has(e.id) || chain.some(a => visited.has(a.id)));
        g.classList.toggle('is-hidden', hidden);
        g.classList.toggle('is-focus', f && !hidden);
        g.classList.toggle('is-visited', anyFocus && v && !hidden);
        g.classList.toggle('is-dim', anyFocus && !f && !c && !v && !hidden);
        g.classList.toggle('is-flow', flow.has(e.id));
        g.classList.toggle('is-flow-rev', flowRev.has(e.id));
        const hasTrace = trace.has(e.id) && !hidden;
        if (hasTrace) {
          let len = 0;
          const wire = this._wire && this._wire[e.id];
          if (wire && typeof wire.getTotalLength === 'function') {
            try { len = wire.getTotalLength(); } catch (_) { /* ignore */ }
          }
          g.style.setProperty('--_tl', String(round1(Math.max(1, len || 200))));
          g.classList.remove('is-trace', 'is-trace-rev');
          if (!this.hasAttribute('still')) {
            try { if (typeof g.getBoundingClientRect === 'function') g.getBoundingClientRect(); } catch (_) { /* force restart */ }
          }
          g.classList.add('is-trace');
          if (traceRev.has(e.id)) g.classList.add('is-trace-rev');
        } else {
          g.classList.remove('is-trace', 'is-trace-rev');
        }
        const hasPulse = pulse.has(e.id) && !hidden;
        g.classList.remove('is-pulse');
        if (hasPulse) {
          if (!this.hasAttribute('still')) {
            try { if (typeof g.getBoundingClientRect === 'function') g.getBoundingClientRect(); } catch (_) { /* force restart */ }
          }
          g.classList.add('is-pulse');
        }
        let m = marks[e.id] || null;
        if (!m) {
          for (const anc of chain) {
            const am = marks[anc.id];
            if (am && am !== 'off') {
              m = am;
              break;
            }
          }
        }
        for (const t of ['danger', 'ok', 'off']) g.classList.toggle('m-' + t, m === t);
      }

      // label overrides ("change") with persistent .is-changed state
      for (const id in this._txt) {
        const rec = this._txt[id];
        const e = this._idx[id];
        const isChanged = set[id] != null;
        if (this._g[id]) this._g[id].classList.toggle('is-changed', isChanged);
        const want = isChanged ? set[id] : (e.type === 'label' ? (e.text != null ? e.text : e.label) : e.label);
        if (want === rec.cur) continue;
        rec.cur = want;
        if (rec.plain) {
          if (String(want).includes('\n')) {
            rec.t.removeAttribute('x');
            rec.t.removeAttribute('y');
            writeSvgLines(rec.t, want, rec.x, rec.y, rec.size);
          } else {
            rec.t.setAttribute('x', rec.x);
            rec.t.setAttribute('y', rec.y);
            writeRichSpanContent(rec.t, want, rec.size);
          }
        } else {
          writeSvgLines(rec.t, want, rec.x, rec.y, rec.size, rec.sub);
        }
        rec.t.classList.remove('chg');
        try { rec.t.getBBox(); } catch (_) { /* force restyle */ }
        rec.t.classList.add('chg');
      }

      const stepCtx = {
        svg: this.$.svg,
        data: this._data,
        idx: this._idx,
        kinds: this._kinds,
        gMap: this._g,
        wireMap: this._wire,
        txtMap: this._txt,
        vb: this._vb,
        base: this._base,
      };
      this._regionBoxes = renderStepRegions(
        { ...stepCtx, layer: this._L.regions },
        arr(st.regions)
      );
      this._tokenBoxes = this._tokens.start(
        { ...stepCtx, layer: this._L.tokens, still: this.hasAttribute('still') },
        arr(st.tokens)
      );
      this._badgeBoxes = renderStepBadges(
        { ...stepCtx, layer: this._L.badges, tokenBoxes: this._tokenBoxes },
        arr(st.badges)
      );
      this._noteBoxes = renderStepNotes(
        { ...stepCtx, layer: this._L.notes, tokenBoxes: [...this._tokenBoxes, ...this._badgeBoxes] },
        arr(st.notes)
      );

      const sceneHasCamera = sc.camera != null || steps.some(s => s && s.camera != null);
      if (sceneHasCamera) {
        this._applyCamera(sc, st);
      }

      // caption
      const n = steps.length;
      this.$.idx.textContent = `${this._step + 1} / ${n}`;
      this.$.ctitle.textContent = st.title || '';
      this.$.tag.hidden = !st.tag;
      this.$.tag.textContent = st.tag || '';
      this.$.say.innerHTML = renderInlineMd(st.say || '');
      const quotes = arr(st.quote);
      const refTxt = [st.ref, quotes.length ? '“' + quotes.join('” … “') + '”' : ''].filter(Boolean).join('  ·  ');
      this.$.ref.hidden = !refTxt;
      this.$.ref.textContent = refTxt ? '原文 ' + refTxt : '';
      this.$.ref.title = refTxt;
      [...this.$.dots.children].forEach((b, i) => {
        b.classList.toggle('on', i === this._step);
        b.classList.toggle('done', i < this._step);
      });
      this.$.prev.disabled = this._step === 0;
      this.$.next.disabled = this._step === n - 1;

      this.dispatchEvent(new CustomEvent('dg-step', {
        bubbles: true,
        composed: true,
        detail: { scene: sc.id, step: this._step, total: n, data: st },
      }));
    }

    _applyCamera(sc, st) {
      if (!this._vb || !this._camera) return;
      const target = computeCameraTarget({
        svg: this.$.svg,
        idx: this._idx,
        gMap: this._g,
        vb: this._vb,
        noteBoxes: this._noteBoxes,
        regionBoxes: this._regionBoxes,
        badgeBoxes: this._badgeBoxes,
      }, sc, st);
      const reducedMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const instant = this.hasAttribute('still') || reducedMotion || target.dur === 0;
      this._camera.animateTo({
        vb: this._vb,
        from: { zoom: this._zoom, panX: this._panX, panY: this._panY },
        to: target,
        dur: target.dur,
        instant,
        onFrame: (z, px, py) => {
          this._zoom = z;
          this._panX = px;
          this._panY = py;
          this._applyViewBox();
        },
      });
    }
  }

  DgPlayer.check = validateDiagramRuntime;
  win.DgPlayer = DgPlayer;
  win.customElements.define('dg-player', DgPlayer);
  return DgPlayer;
}

if (typeof window !== 'undefined') {
  defineDgPlayer(window);
}
