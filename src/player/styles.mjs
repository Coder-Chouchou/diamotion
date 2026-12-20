// Shadow DOM stylesheet for <dg-player>. Pure CSS string with --dg-* theme contract.

export const PLAYER_STYLES = `
:host{
  --_font: var(--dg-font, system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif);
  --_mono: var(--dg-font-mono, ui-monospace, "Cascadia Mono", Consolas, monospace);
  --_page: var(--dg-page, transparent);
  --_bg: var(--dg-bg, #ffffff);
  --_surface: var(--dg-surface, #ffffff);
  --_surface2: var(--dg-surface-2, #f6f7f9);
  --_border: var(--dg-border, #e4e6ea);
  --_ink: var(--dg-ink, #15181d);
  --_ink2: var(--dg-ink-2, #5b6270);
  --_ink3: var(--dg-ink-3, #9aa1ad);
  --_neutral: var(--dg-neutral, #8a919c);
  --_c1: var(--dg-c1, #3b6fd8);
  --_c2: var(--dg-c2, #e07b2a);
  --_c3: var(--dg-c3, #5aa83c);
  --_c4: var(--dg-c4, #d4473f);
  --_c5: var(--dg-c5, #8a5cd0);
  --_c6: var(--dg-c6, #2f7d73);
  --_accent: var(--dg-accent, #2563eb);
  --_danger: var(--dg-danger, #dc2626);
  --_ok: var(--dg-ok, #16a34a);
  --_on-solid: var(--dg-on-solid, #ffffff);
  --_fm: var(--dg-fill-mix, 14%);
  --_sm: var(--dg-stroke-mix, 70%);
  --_chip-mix: var(--dg-chip-mix, 45%);
  --_dim: var(--dg-dim, 0.22);
  --_visited: var(--dg-visited, 0.56);
  --_radius: var(--dg-radius, 6px);
  --_sw: var(--dg-stroke-w, 1.6);
  --_lw: var(--dg-link-w, 3.5);
  --_fw: var(--dg-focus-w, 3.5);
  --_focus-fx: var(--dg-focus-shadow, none);
  --_label-weight: var(--dg-label-weight, 600);
  --_dur: var(--dg-dur, 320ms);
  --_ease: var(--dg-ease, cubic-bezier(.22,1,.36,1));
  --_token-bg: var(--dg-token-bg, var(--_accent));
  --_token-ink: var(--dg-token-ink, #ffffff);
  --_note-bg: var(--dg-note-bg, var(--_bg));
  --_note-ink: var(--dg-note-ink, var(--_ink));
  --_group: var(--dg-group-stroke, var(--_ink2));
  --_maxh: var(--dg-max-h, 72vh);
  display:block; font-family:var(--_font); color:var(--_ink); outline:none;
}
:host(:focus-visible) .wrap{ box-shadow:0 0 0 2px var(--_accent); }
*{ box-sizing:border-box; }
.wrap{ background:var(--_surface); border:1px solid var(--_border); border-radius:calc(var(--_radius) * 1.6); overflow:hidden; }
.head{ display:flex; align-items:center; justify-content:space-between; gap:12px; padding:10px 16px; border-bottom:1px solid var(--_border); flex-wrap:wrap; }
.ttl{ display:flex; align-items:baseline; gap:10px; flex-wrap:wrap; min-width:0; }
.title{ font-size:14px; font-weight:600; }
.src{ font-size:12px; color:var(--_ink3); }
.tools{ display:flex; align-items:center; gap:8px; }
.seg{ display:inline-flex; gap:2px; padding:2px; border-radius:7px; background:var(--_surface2); }
.seg:empty{ display:none; }
.seg button{ border:0; background:transparent; color:var(--_ink2); padding:4px 10px; border-radius:5px; font-size:12px; }
.seg button.on{ background:var(--_surface); color:var(--_ink); font-weight:600; box-shadow:0 1px 2px rgba(0,0,0,.12); }
.zoom-ctl{ display:inline-flex; align-items:center; gap:2px; padding:2px; border-radius:7px; background:var(--_surface2); }
.zoom-ctl button{ border:0; background:transparent; color:var(--_ink2); padding:3px 7px; border-radius:5px; font-size:12px; min-width:24px; line-height:1.2; }
.zoom-ctl button:hover:not(:disabled){ background:var(--_surface); color:var(--_ink); }
.zoom-ctl .z-reset{ min-width:44px; font-family:var(--_mono); font-size:11px; font-variant-numeric:tabular-nums; }
.stage.is-zoomed{ overflow:hidden; }
.stage.is-zoomed svg.dg{ overflow:hidden; cursor:grab; touch-action:none; }
.stage.is-zoomed.is-panning svg.dg{ cursor:grabbing; }
.summary{ padding:7px 16px; font-size:13px; color:var(--_ink2); background:var(--_surface2); border-bottom:1px solid var(--_border); }
.summary b{ color:var(--_ink); font-weight:600; }
.legend{ display:flex; flex-wrap:wrap; gap:6px 16px; padding:6px 16px; font-size:12px; color:var(--_ink2); border-bottom:1px solid var(--_border); }
.legend span{ display:inline-flex; align-items:center; gap:6px; }
.legend i{ display:inline-block; width:18px; height:4px; border-radius:2px; background:var(--k); }
.legend i.box{ width:12px; height:12px; border-radius:3px; background:color-mix(in srgb, var(--k) 35%, var(--_bg)); border:1.5px solid var(--k); }
.stage{ position:relative; background:var(--_bg); padding:10px; }
svg.dg{ display:block; width:100%; height:auto; max-height:var(--_maxh); margin:0 auto; user-select:none; overflow:visible; }
svg.dg.is-tall{ max-height:var(--dg-tall-max-h, 88vh); }
.cap{ padding:10px 16px 6px; border-top:1px solid var(--_border); min-height:84px; }
.cap-head{ display:flex; align-items:baseline; gap:10px; flex-wrap:wrap; }
.idx{ font:600 12px var(--_mono); color:var(--_ink3); font-variant-numeric:tabular-nums; }
.ctitle{ font-size:15px; font-weight:600; }
.tag{ font-size:11px; color:var(--_ink2); border:1px solid var(--_border); border-radius:99px; padding:0 8px; }
.say{ font-size:14px; line-height:1.65; margin-top:3px; }
.say strong{ color:var(--_accent); font-weight:600; }
.say code, .ref code{ font-family:var(--_mono); font-size:.92em; background:var(--_surface2); padding:0 4px; border-radius:4px; }
.ref{ font-size:12px; color:var(--_ink3); margin-top:4px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.ctl{ display:flex; align-items:center; gap:8px; padding:8px 16px 12px; flex-wrap:wrap; }
button{ font:inherit; font-size:13px; padding:5px 12px; border-radius:6px; border:1px solid var(--_border); background:var(--_surface); color:var(--_ink); cursor:pointer; }
button:hover:not(:disabled){ border-color:var(--_ink3); }
button:disabled{ opacity:.35; cursor:default; }
button.primary{ background:var(--_ink); color:var(--_surface); border-color:var(--_ink); font-weight:600; min-width:64px; }
.dots{ display:flex; align-items:center; gap:clamp(2px, 0.5vw, 5px); flex:1 1 120px; justify-content:center; min-width:0; overflow:hidden; }
.dots button{ flex:0 1 22px; min-width:6px; width:auto; height:6px; padding:0; border:0; border-radius:3px; background:var(--_border); }
.dots button.done{ background:var(--_ink3); }
.dots button.on{ background:var(--_accent); }
.hint{ font-size:11px; color:var(--_ink3); }
:host([chrome=none]) .head, :host([chrome=none]) .summary, :host([chrome=none]) .legend,
:host([chrome=none]) .cap, :host([chrome=none]) .ctl{ display:none; }
:host([chrome=none]) .wrap{ border:0; border-radius:0; }
:host([chrome=none]) .stage{ padding:0; }
:host([chrome=minimal]) .head, :host([chrome=minimal]) .summary, :host([chrome=minimal]) .legend, :host([chrome=minimal]) .hint{ display:none; }
:host([chrome=static]) .cap, :host([chrome=static]) .ctl{ display:none; }

.tip{ position:absolute; z-index:5; max-width:280px; padding:7px 10px; border-radius:6px; background:var(--_ink); color:var(--_surface);
  font-size:12px; line-height:1.45; pointer-events:none; opacity:0; transform:translateY(3px); transition:opacity .14s, transform .14s; }
.tip.show{ opacity:1; transform:none; }
.tip b{ display:block; font-weight:600; }
.orig{ position:absolute; inset:0; z-index:8; display:none; align-items:center; justify-content:center; padding:10px; background:rgba(0,0,0,.6); }
.orig.show{ display:flex; }
.orig img{ max-width:100%; max-height:100%; object-fit:contain; background:#fff; border-radius:4px; }
.err{ margin:10px; padding:10px 14px; border:1.5px solid var(--_danger); border-radius:6px; color:var(--_danger); font:12px/1.6 var(--_mono); white-space:pre-wrap; }

/* ---------- diagram ---------- */
.el{ transition:opacity var(--_dur) var(--_ease); }
.el.is-dim{ opacity:var(--_dim); }
.el.is-visited{ opacity:var(--_visited); }
.el.is-hidden{ opacity:0; pointer-events:none; }
.el.is-pulse{ animation:dgpulse var(--dg-pulse-dur, 680ms) var(--_ease) 1; }
.node.is-pulse .shape, .group.is-pulse .frame{ animation:dgpulse-stroke var(--dg-pulse-dur, 680ms) var(--_ease) 1; }
.link.is-pulse .wire:not(.lane){ animation:dgpulse-wire var(--dg-pulse-dur, 680ms) var(--_ease) 1; }
.el[data-tip]{ cursor:help; }
text{ font-family:var(--_font); }

.node .shape{ fill:color-mix(in srgb, var(--k) var(--_fm), var(--_bg)); stroke:color-mix(in srgb, var(--k) var(--_sm), var(--_ink));
  stroke-width:var(--_sw); transition:stroke var(--_dur), stroke-width var(--_dur), fill var(--_dur); }
.node rect.shape{ rx:var(--_radius); }
.node.s-round rect.shape{ rx:calc(var(--_radius) * 3); }
.node.s-chip .shape{ fill:color-mix(in srgb, var(--k) var(--_chip-mix), var(--_bg)); }
.node .solid{ fill:var(--k); rx:calc(var(--_radius) * .6); }
.node.s-tag .shape{ fill:var(--_surface2); stroke:none; }
.node .stack-card{ fill:color-mix(in srgb, var(--k) calc(var(--_fm) * .75), var(--_bg));
  stroke:color-mix(in srgb, var(--k) var(--_sm), var(--_ink)); stroke-width:calc(var(--_sw) * .85);
  transition:stroke var(--_dur), fill var(--_dur); }
.node rect.stack-card{ rx:var(--_radius); }
.node.s-round rect.stack-card{ rx:calc(var(--_radius) * 3); }
.node .inner-ring{ fill:none; stroke:color-mix(in srgb, var(--k) var(--_sm), var(--_ink));
  stroke-width:calc(var(--_sw) * .85); pointer-events:none; transition:stroke var(--_dur); }
.node rect.inner-ring{ rx:max(0px, calc(var(--_radius) - 2px)); }
.node.s-round rect.inner-ring{ rx:max(0px, calc(var(--_radius) * 3 - 4px)); }
.node.is-sharp rect.shape, .node.is-sharp .solid, .node.is-sharp rect.inner-ring, .node.is-sharp rect.stack-card{ rx:0; }
.node.f-surface .shape{ fill:var(--_bg); }
.node.f-solid .shape{ fill:var(--k); stroke:var(--k); }
.node.f-solid .lbl{ fill:var(--_on-solid); }
.node.f-solid .lbl .sub{ fill:var(--_on-solid); fill-opacity:.86; }
.node.s-bar .shape{ fill:var(--_ink); stroke:none; rx:0; ry:0; }
.node.s-bar.has-kind .shape{ fill:var(--k); }
.node.s-bar .lbl{ fill:var(--_ink); font-weight:700; }
.node.s-bar.is-focus .shape{ fill:var(--_accent); stroke:none; filter:var(--_focus-fx); }
.node.s-bar.is-focus .lbl{ fill:var(--_accent); }
.node.is-dashed .shape, .node.is-dashed .cyl-cap, .node.is-dashed .stack-card{ stroke-dasharray:6 4; }
.node.is-dashed .inner-ring{ stroke-dasharray:5 3; }
.node .cyl-cap{ fill:color-mix(in srgb, var(--k) calc(var(--_fm) * 1.55), var(--_bg));
  stroke:color-mix(in srgb, var(--k) var(--_sm), var(--_ink)); stroke-width:var(--_sw); pointer-events:none;
  transition:stroke var(--_dur), stroke-width var(--_dur), fill var(--_dur); }
.node .xor-cross{ fill:none; stroke:color-mix(in srgb, var(--k) var(--_sm), var(--_ink));
  stroke-width:var(--_sw); stroke-linecap:round; pointer-events:none; transition:stroke var(--_dur), stroke-width var(--_dur); }
.node .shape.dot-fill{ fill:var(--k); stroke:var(--k); }
.node .shape.brace-path{ fill:none; stroke:var(--k); stroke-width:calc(var(--_sw) * 1.15); stroke-linecap:round; stroke-linejoin:round; }
.node .lbl{ fill:var(--_ink); font-weight:var(--_label-weight); }
.node .lbl.on-solid{ fill:var(--_on-solid); }
.node .sub{ fill:var(--_ink2); font-weight:400; }
.node .lbl.on-solid .sub{ fill:var(--_on-solid); fill-opacity:.86; }
.node .xmark{ stroke:var(--_danger); stroke-width:calc(var(--_fw) * 1.2); stroke-linecap:round; opacity:0; transition:opacity var(--_dur); }
.node.is-changed .shape{ fill:color-mix(in srgb, var(--_accent) 22%, var(--_bg)); stroke:var(--_accent); stroke-width:calc(var(--_sw) * 1.6); }
.node.is-changed .cyl-cap, .node.is-changed .xor-cross{ stroke:var(--_accent); }
.node.is-changed .inner-ring{ stroke:var(--_accent); }
.node.is-changed .lbl:not(.on-solid){ fill:var(--_accent); font-weight:700; }
.el.is-changed .label{ fill:var(--_accent); font-weight:700; }
.node.is-focus .shape{ stroke:var(--_accent); stroke-width:var(--_fw); filter:var(--_focus-fx); }
.node.is-focus .cyl-cap, .node.is-focus .xor-cross{ stroke:var(--_accent); stroke-width:var(--_fw); }
.node.is-focus .inner-ring{ stroke:var(--_accent); }
.node.is-focus .stack-card{ stroke:color-mix(in srgb, var(--_accent) 70%, var(--_bg)); }
.node.is-focus .shape.dot-fill{ fill:var(--_accent); stroke:var(--_accent); filter:var(--_focus-fx); }
.node.is-focus .shape.brace-path{ stroke:var(--_accent); stroke-width:var(--_fw); filter:var(--_focus-fx); }
.node.s-tag.is-focus .shape{ stroke:var(--_accent); }

.group .frame{ fill:transparent; stroke:var(--_group); stroke-width:var(--_sw); stroke-dasharray:7 5; stroke-linejoin:round; rx:var(--_radius); transition:stroke var(--_dur), fill var(--_dur); }
.group.has-kind .frame{ stroke:var(--k); }
.group.is-sharp .frame{ rx:0; ry:0; }
.group.b-solid .frame{ stroke-dasharray:none; }
.group.b-none .frame{ stroke:none; stroke-dasharray:none; fill:transparent; rx:2px; }
.group.f-tint .frame{ fill:color-mix(in srgb, var(--k) 10%, transparent); }
.group.f-surface .frame{ fill:var(--_bg); }
.group.f-solid .frame{ fill:var(--k); stroke:var(--k); }
.group .glbl{ fill:var(--_ink2); }
.group .glbl.on-solid{ fill:var(--_on-solid); font-weight:600; }
.group.is-focus .frame{ stroke:var(--_accent); stroke-width:var(--_fw); fill:color-mix(in srgb, var(--_accent) 6%, transparent); }
.group.f-tint.is-focus .frame{ fill:color-mix(in srgb, var(--k) 14%, transparent); }
.group.f-surface.is-focus .frame{ fill:var(--_bg); }
.group.f-solid.is-focus .frame{ fill:var(--k); stroke:var(--_accent); }
.group.is-focus .glbl{ fill:var(--_accent); font-weight:600; }
.group.is-focus .glbl.on-solid{ fill:var(--_on-solid); font-weight:700; }

.L-wave-grid .wave-grid{ stroke:color-mix(in srgb, var(--_ink3) 34%, transparent); stroke-width:1; stroke-dasharray:3 3; pointer-events:none; }
.L-wave-grid .wave-tick{ fill:var(--_ink3); font-family:var(--dg-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace); font-weight:500; font-variant-numeric:tabular-nums; pointer-events:none; }

.wave .wave-stroke{ fill:none; stroke:var(--k); stroke-width:calc(var(--_sw) * 1.25); stroke-linecap:round; stroke-linejoin:round; transition:stroke var(--_dur), stroke-width var(--_dur); }
.wave .wave-stroke.wave-z{ stroke:var(--_ink3); stroke-dasharray:4 3; stroke-width:calc(var(--_sw) * 1.05); }
.wave .wave-clk{ fill:none; stroke:var(--k); stroke-width:calc(var(--_sw) * 1.25); stroke-linecap:round; stroke-linejoin:round; transition:stroke var(--_dur), stroke-width var(--_dur); }
.wave .wave-clk.is-hi{ stroke-width:calc(var(--_sw) * 1.5); }
.wave .wave-edge-arr{ fill:var(--k); stroke:none; pointer-events:none; transition:fill var(--_dur); }
.wave .wave-hi-fill{ fill:color-mix(in srgb, var(--k) calc(var(--_fm) * .58), transparent); stroke:none; pointer-events:none; }
.wave .wave-data{ fill:color-mix(in srgb, var(--k) var(--_fm), var(--_bg)); stroke:var(--k); stroke-width:calc(var(--_sw) * 1.15); stroke-linejoin:round; transition:stroke var(--_dur), fill var(--_dur), stroke-width var(--_dur); }
.wave .wave-data.is-hi{ fill:color-mix(in srgb, var(--k) calc(var(--_fm) * 2.2), var(--_bg)); stroke-width:calc(var(--_sw) * 1.45); }
.wave .wave-hi{ fill:color-mix(in srgb, var(--k) calc(var(--_fm) * 1.6), transparent); stroke:none; }
.wave .wave-x{ fill:color-mix(in srgb, var(--_neutral) 14%, var(--_bg)); stroke:var(--k); stroke-width:calc(var(--_sw) * 1.1); stroke-linejoin:round; }
.wave .wave-hatch{ fill:none; stroke:color-mix(in srgb, var(--k) 45%, var(--_ink3)); stroke-width:1; }
.wave .wave-gap{ fill:none; stroke:var(--_ink2); stroke-width:calc(var(--_sw) * 1.15); stroke-linecap:round; }
.wave .wave-rail-lbl{ fill:var(--_ink); font-weight:var(--_label-weight); }
.wave .wave-lbl{ fill:var(--_ink); font-weight:600; paint-order:stroke; stroke:var(--_bg); stroke-width:3px; stroke-linejoin:round; }
.wave.is-focus .wave-stroke, .wave.is-focus .wave-data, .wave.is-focus .wave-clk, .wave.is-focus .wave-x{ stroke:var(--_accent); stroke-width:calc(var(--_fw) * .85); filter:var(--_focus-fx); }
.wave.is-focus .wave-edge-arr{ fill:var(--_accent); }
.wave.is-focus .wave-rail-lbl{ fill:var(--_accent); }

.link .wire{ fill:none; stroke:var(--k); stroke-width:var(--_lw); stroke-linecap:round; stroke-linejoin:round; transition:stroke-width var(--_dur), stroke var(--_dur), fill var(--_dur); }
.link .wire.lane{ stroke-width:calc(var(--_lw) * .5); stroke-linecap:butt; }
.link .wire.guide{ stroke-width:var(--_sw); }
.link .wire.block{ fill:color-mix(in srgb, var(--k) var(--_fm), var(--_bg)); stroke:var(--k); stroke-width:var(--_sw); stroke-linejoin:round; }
.link .wire.dashed{ stroke-dasharray:8 6; }
.link .wire.guide.dashed{ stroke-dasharray:7 5; }
.link .arrow{ fill:var(--k); }
.link .hit{ fill:none; stroke:transparent; stroke-width:18; }
.link .flow{ fill:none; stroke:var(--dg-flow, var(--_bg)); stroke-width:calc(var(--_lw) * .55); stroke-dasharray:6 14; stroke-linecap:round; opacity:0; }
.link.s-guide .flow{ stroke-width:calc(var(--_sw) * .7); }
.link.s-block .flow{ stroke:var(--k); }
.link.is-flow .flow{ opacity:.9; animation:dgflow .8s linear infinite; }
.link.is-flow.is-flow-rev .flow{ animation-name:dgflow-rev; }
.link .trace{ fill:none; stroke:var(--_accent); stroke-width:calc(var(--_lw) * 1.45); stroke-linecap:round; stroke-linejoin:round; opacity:0; pointer-events:none; }
.link.s-guide .trace{ stroke-width:calc(var(--_sw) * 1.75); }
.link.is-trace .trace{ opacity:1; stroke-dasharray:var(--_tl, 400); stroke-dashoffset:0; animation:dgtrace var(--dg-trace-dur, 650ms) var(--_ease) both; }
.link.is-trace.is-trace-rev .trace{ animation-name:dgtrace-rev; }
.link.is-focus .wire:not(.lane):not(.guide):not(.block){ stroke-width:calc(var(--_lw) * 1.7); filter:var(--_focus-fx); }
.link.is-focus .wire.guide{ stroke-width:calc(var(--_sw) * 1.8); filter:var(--_focus-fx); }
.link.is-focus .wire.block{ stroke:var(--_accent); stroke-width:calc(var(--_fw) * .85); fill:color-mix(in srgb, var(--_accent) 18%, var(--_bg)); filter:var(--_focus-fx); }
.link.is-focus .arrow{ filter:var(--_focus-fx); }
.link.is-focus.is-flow .flow{ stroke-width:calc(var(--_lw) * .8); }
.link.s-guide.is-focus.is-flow .flow{ stroke-width:calc(var(--_sw) * .9); }
.link .llbl-bg{ fill:var(--_bg); stroke:color-mix(in srgb, var(--k) 22%, transparent); stroke-width:.8; }
.llbl, .label{ fill:var(--_ink2); paint-order:stroke; stroke:var(--_bg); stroke-width:4px; stroke-linejoin:round; }
.label.strong{ fill:var(--_ink); font-weight:600; }

.el.m-danger .shape, .el.m-danger .frame, .el.m-danger .cyl-cap, .el.m-danger .xor-cross{ stroke:var(--_danger); stroke-width:var(--_fw); }
.el.m-danger .inner-ring{ stroke:var(--_danger); }
.el.m-danger .shape.dot-fill{ fill:var(--_danger); stroke:var(--_danger); }
.el.m-danger .wire{ stroke:var(--_danger); }
.el.m-danger .trace{ stroke:var(--_danger); }
.el.m-danger .wire.block{ fill:color-mix(in srgb, var(--_danger) 16%, var(--_bg)); }
.el.m-danger .arrow{ fill:var(--_danger); }
.el.m-danger.wave .wave-stroke, .el.m-danger.wave .wave-data, .el.m-danger.wave .wave-clk, .el.m-danger.wave .wave-x{ stroke:var(--_danger); }
.el.m-ok .shape, .el.m-ok .frame, .el.m-ok .cyl-cap, .el.m-ok .xor-cross{ stroke:var(--_ok); stroke-width:var(--_fw); }
.el.m-ok .inner-ring{ stroke:var(--_ok); }
.el.m-ok .shape.dot-fill{ fill:var(--_ok); stroke:var(--_ok); }
.el.m-ok .wire{ stroke:var(--_ok); }
.el.m-ok .trace{ stroke:var(--_ok); }
.el.m-ok .wire.block{ fill:color-mix(in srgb, var(--_ok) 16%, var(--_bg)); }
.el.m-ok .arrow{ fill:var(--_ok); }
.el.m-ok.wave .wave-stroke, .el.m-ok.wave .wave-data, .el.m-ok.wave .wave-clk, .el.m-ok.wave .wave-x{ stroke:var(--_ok); }
.el.m-off.is-dim{ opacity:calc(var(--_dim) * 1.6); }
.el.m-off:not(.is-dim):not(.is-focus){ opacity:0.82; }
.el.m-off.is-visited:not(.is-focus){ opacity:var(--_visited); }
.el.m-off.is-focus{ opacity:0.92; }
.el.m-off.is-hidden{ opacity:0 !important; }
.el.m-off .shape, .el.m-off .wire, .el.m-off .frame, .el.m-off .wave-stroke{ stroke-dasharray:5 4; }
.el.m-off .xmark{ opacity:1; }

.lbl.chg, .label.chg{ animation:dgchg .5s var(--_ease); }
.note{ animation:dgpop .38s var(--_ease) both; pointer-events:none; }
.note rect{ fill:var(--_note-bg); stroke:var(--_accent); stroke-width:1.8; }
.note text{ fill:var(--_note-ink); font-weight:600; }
.note .lead{ stroke:var(--_accent); stroke-width:1.6; stroke-dasharray:3 3; }
.note.t-danger rect, .note.t-danger .lead{ stroke:var(--_danger); }
.note.t-ok rect, .note.t-ok .lead{ stroke:var(--_ok); }
.token{ pointer-events:none; }
.token rect, .token circle{ fill:var(--_token-bg); stroke:var(--_bg); stroke-width:2; }
.token text{ fill:var(--_token-ink); font-weight:600; }
.token.t-ok rect, .token.t-ok circle{ fill:var(--_ok); }
.token.t-danger rect, .token.t-danger circle{ fill:var(--_danger); }
.token.t-kind rect, .token.t-kind circle{ fill:var(--k); }
.token.t-ok text, .token.t-danger text, .token.t-kind text{ fill:var(--_on-solid); }
.region{ pointer-events:none; animation:dgreg .32s var(--_ease) both; }
.region rect{ fill:color-mix(in srgb, var(--_accent) 11%, transparent); stroke:color-mix(in srgb, var(--_accent) 55%, transparent); stroke-width:calc(var(--_sw) * 1.15); rx:calc(var(--_radius) * 1.2); }
.region.is-dashed rect{ stroke-dasharray:6 4; }
.region.t-ok rect{ fill:color-mix(in srgb, var(--_ok) 12%, transparent); stroke:color-mix(in srgb, var(--_ok) 58%, transparent); }
.region.t-danger rect{ fill:color-mix(in srgb, var(--_danger) 12%, transparent); stroke:color-mix(in srgb, var(--_danger) 60%, transparent); }
.region.t-kind rect{ fill:color-mix(in srgb, var(--k) 13%, transparent); stroke:color-mix(in srgb, var(--k) 60%, transparent); }
.badge{ pointer-events:none; animation:dgpop .32s var(--_ease) both; }
.badge rect{ fill:var(--_token-bg); stroke:var(--_bg); stroke-width:2; }
.badge text{ fill:var(--_token-ink); font-weight:700; }
.badge.t-ok rect{ fill:var(--_ok); }
.badge.t-danger rect{ fill:var(--_danger); }
.badge.t-kind rect{ fill:var(--k); }
.badge.t-ok text, .badge.t-danger text, .badge.t-kind text{ fill:var(--_on-solid); }
@keyframes dgflow{ to{ stroke-dashoffset:-20; } }
@keyframes dgflow-rev{ to{ stroke-dashoffset:20; } }
@keyframes dgtrace{ from{ stroke-dashoffset:var(--_tl, 400); } to{ stroke-dashoffset:0; } }
@keyframes dgtrace-rev{ from{ stroke-dashoffset:calc(var(--_tl, 400) * -1); } to{ stroke-dashoffset:0; } }
@keyframes dgpop{ from{ opacity:0; transform:translateY(6px); } to{ opacity:1; transform:none; } }
@keyframes dgreg{ from{ opacity:0; } to{ opacity:1; } }
@keyframes dgchg{ 0%{ opacity:0; } 100%{ opacity:1; } }
@keyframes dgpulse{
  0%{ opacity:.78; filter:drop-shadow(0 0 0 transparent); }
  38%{ opacity:1; filter:drop-shadow(0 0 9px color-mix(in srgb, var(--_accent) 78%, transparent)); }
  100%{ opacity:1; filter:drop-shadow(0 0 0 transparent); }
}
@keyframes dgpulse-stroke{ 38%{ stroke-width:calc(var(--_fw) * 1.5); } }
@keyframes dgpulse-wire{ 38%{ stroke-width:calc(var(--_lw) * 2.2); } }
@media (prefers-reduced-motion: reduce){
  .el, .node .shape, .link .wire{ transition:none; }
  .link.is-flow .flow, .link.is-flow.is-flow-rev .flow{ animation:none; }
  .link.is-trace .trace, .link.is-trace.is-trace-rev .trace{ animation:none; }
  .el.is-pulse, .node.is-pulse .shape, .group.is-pulse .frame, .link.is-pulse .wire{ animation:none; }
  .note, .region, .badge, .lbl.chg, .label.chg{ animation:none; }
}
:host([still]) *{ transition:none !important; animation:none !important; }`;
