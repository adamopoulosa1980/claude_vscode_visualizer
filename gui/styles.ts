// All rules are nested under .aviz-root so nothing leaks into the host app.
export const styles = String.raw`
@keyframes av-spin { to { transform: rotate(360deg) } }
@keyframes av-spin-rev { to { transform: rotate(-360deg) } }
@keyframes av-pulse { 0%,100% { opacity: 1 } 50% { opacity: .35 } }
@keyframes av-ping { 0% { transform: scale(1); opacity: .8 } 100% { transform: scale(2.6); opacity: 0 } }
@keyframes av-drift {
  0% { transform: translate3d(0,0,0) scale(1) }
  50% { transform: translate3d(6%, 4%, 0) scale(1.12) }
  100% { transform: translate3d(0,0,0) scale(1) }
}
@keyframes av-in { from { opacity: 0; transform: translateY(6px) } to { opacity: 1; transform: none } }
@keyframes av-slide { from { opacity: 0; transform: translateX(-8px) } to { opacity: 1; transform: none } }
@keyframes av-shimmer { from { background-position: 0 0 } to { background-position: 28px 0 } }
@keyframes av-sheen { 0% { transform: translateX(-120%) } 60%,100% { transform: translateX(220%) } }
@keyframes av-blink { 50% { opacity: 0 } }
@keyframes av-hue { to { filter: hue-rotate(360deg) } }
@keyframes av-scan { from { transform: translateY(-100%) } to { transform: translateY(400%) } }
@keyframes av-radar { to { transform: rotate(360deg) } }
@keyframes av-drawer { from { opacity: 0; transform: translateX(24px) scale(.98) } to { opacity: 1; transform: none } }

.aviz-root {
  --bg0: #02040b;
  --bg1: #070d20;
  --glass: rgba(15, 25, 50, .45);
  --line: rgba(103, 232, 249, .12);
  --line2: rgba(148, 163, 184, .12);
  --ink: #e2e8f0;
  --dim: #94a3b8;
  --faint: #475569;
  --cyan: #67e8f9;
  --violet: #a78bfa;
  --pink: #f472b6;
  --ok: #34d399;
  --fail: #fb7185;
  --mono: 'JetBrains Mono', 'Cascadia Code', 'Fira Code', ui-monospace, Consolas, monospace;
  --sans: 'Inter', 'Segoe UI Variable', 'Segoe UI', system-ui, sans-serif;

  position: relative;
  container: aviz / inline-size;
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  isolation: isolate;
  background: radial-gradient(120% 80% at 50% 0%, #0b1631 0%, var(--bg1) 45%, var(--bg0) 100%);
  color: var(--ink);
  font-family: var(--sans);
  font-size: 12px;
  -webkit-font-smoothing: antialiased;

  & * { box-sizing: border-box }
  & button { font: inherit }

  /* ── animated aurora backdrop ─────────────────────────────── */
  & .aurora { position: absolute; inset: 0; z-index: -1; overflow: hidden; pointer-events: none }
  & .aurora i {
    position: absolute; border-radius: 50%; filter: blur(60px); opacity: .35;
    animation: av-drift 18s ease-in-out infinite;
  }
  & .aurora i:nth-child(1) { width: 70%; height: 40%; left: -20%; top: -10%; background: #1d4ed8 }
  & .aurora i:nth-child(2) { width: 60%; height: 45%; right: -25%; top: 25%; background: #7c3aed; animation-delay: -6s; animation-duration: 22s }
  & .aurora i:nth-child(3) { width: 55%; height: 35%; left: 10%; bottom: -15%; background: #0e7490; animation-delay: -11s; animation-duration: 26s }
  & .grain {
    position: absolute; inset: 0; z-index: -1; pointer-events: none; opacity: .5;
    background-image: linear-gradient(rgba(103,232,249,.035) 1px, transparent 1px),
                      linear-gradient(90deg, rgba(103,232,249,.035) 1px, transparent 1px);
    background-size: 22px 22px;
    mask-image: radial-gradient(ellipse at 50% 0%, #000 20%, transparent 75%);
  }

  /* ── HUD ──────────────────────────────────────────────────── */
  & .hud {
    padding: 14px 14px 12px;
    border-bottom: 1px solid var(--line);
    background: linear-gradient(180deg, rgba(10,20,45,.75), rgba(10,20,45,.35));
    backdrop-filter: blur(14px);
    position: relative;
  }
  & .hud::after {
    content: ""; position: absolute; left: 0; right: 0; bottom: -1px; height: 1px;
    background: linear-gradient(90deg, transparent, var(--cyan), var(--violet), var(--pink), transparent);
    opacity: .55;
  }
  & .hud-top { display: flex; align-items: center; gap: 12px }
  & .hud-titles { flex: 1; min-width: 0 }
  & .hud-title {
    font-size: 12.5px; font-weight: 800; letter-spacing: .22em;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    background: linear-gradient(90deg, #a5f3fc, #67e8f9 30%, #c4b5fd 65%, #f9a8d4);
    -webkit-background-clip: text; background-clip: text; color: transparent;
    filter: drop-shadow(0 0 10px rgba(103,232,249,.35));
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  & .hud-sub { display: flex; gap: 10px; margin-top: 3px; font-family: var(--mono); font-size: 10px; color: var(--faint) }
  & .hud-clock { color: var(--dim); font-variant-numeric: tabular-nums; letter-spacing: .05em }
  & .hud-status {
    display: inline-flex; align-items: center; gap: 7px;
    font: 700 9.5px var(--mono); letter-spacing: .18em;
    padding: 5px 10px 5px 9px; border-radius: 999px;
    border: 1px solid currentColor; background: color-mix(in srgb, currentColor 10%, transparent);
    position: relative;
  }
  & .hud-status i { width: 7px; height: 7px; border-radius: 50%; background: currentColor; box-shadow: 0 0 8px currentColor; position: relative }
  & .hud-status.st-running { color: var(--cyan) }
  & .hud-status.st-running i::after {
    content: ""; position: absolute; inset: 0; border-radius: 50%; background: currentColor;
    animation: av-ping 1.4s cubic-bezier(0,0,.2,1) infinite;
  }
  & .hud-status.st-done { color: var(--ok) }
  & .hud-status.st-error { color: var(--fail) }
  & .hud-status.st-idle { color: var(--faint) }

  & .reactor { flex-shrink: 0; overflow: visible; filter: drop-shadow(0 0 8px var(--rc)) }
  & .reactor.r-running { --rc: #67e8f9 }
  & .reactor.r-done { --rc: #34d399 }
  & .reactor.r-error { --rc: #fb7185 }
  & .reactor.r-idle { --rc: #64748b }
  & .reactor .rx-ticks, & .reactor .rx-arcs { transform-origin: 20px 20px; transform-box: view-box }
  & .reactor .rx-ticks { animation: av-spin 14s linear infinite }
  & .reactor .rx-arcs { animation: av-spin-rev 6s linear infinite }
  & .reactor.r-running .rx-ticks { animation-duration: 4s }
  & .reactor.r-running .rx-arcs { animation-duration: 1.6s }
  & .reactor.r-running .rx-core { animation: av-pulse 1.2s ease-in-out infinite }

  & .hud-stats { display: grid; grid-template-columns: 1.15fr 1fr; gap: 8px; margin-top: 12px }
  & .stat {
    position: relative; overflow: hidden;
    padding: 8px 10px; border-radius: 10px;
    background: linear-gradient(160deg, rgba(103,232,249,.07), rgba(167,139,250,.03) 60%, transparent);
    border: 1px solid var(--line);
    box-shadow: inset 0 1px 0 rgba(255,255,255,.04);
  }
  & .stat::before {
    content: ""; position: absolute; top: 0; bottom: 0; width: 40%;
    background: linear-gradient(90deg, transparent, rgba(255,255,255,.05), transparent);
    animation: av-sheen 6s ease-in-out infinite;
  }
  & .stat-wide { display: flex; flex-direction: column; padding-bottom: 0 }
  & .stat-col { display: grid; grid-template-columns: 1fr 1fr; gap: 6px }
  & .stat-head { display: flex; justify-content: space-between; align-items: center }
  & .stat-label { font: 600 8.5px var(--mono); letter-spacing: .18em; text-transform: uppercase; color: var(--faint) }
  & .stat-rate { font: 600 9px var(--mono); color: var(--cyan); animation: av-pulse 1.6s infinite }
  & .stat-value {
    font: 700 17px var(--mono); color: #f1f5f9; margin-top: 2px;
    font-variant-numeric: tabular-nums; letter-spacing: -.02em;
    display: flex; align-items: baseline; gap: 6px;
  }
  & .stat-value.grad {
    font-size: 24px; line-height: 1.1;
    background: linear-gradient(90deg, #ecfeff, #67e8f9 55%, #a78bfa);
    -webkit-background-clip: text; background-clip: text; color: transparent;
    filter: drop-shadow(0 0 12px rgba(103,232,249,.3));
  }
  & .stat-value.money { font-size: 14px; color: #fde68a }
  & .stat-value.pulse { color: var(--cyan); text-shadow: 0 0 10px var(--cyan) }
  & .stat-fail { font-size: 10px; color: var(--fail) }
  & .stat-split { display: flex; height: 3px; border-radius: 2px; overflow: hidden; margin-top: 6px; background: rgba(255,255,255,.05) }
  & .stat-split i { display: block; height: 100%; transition: width .6s ease }
  & .stat-split .in, & .dot.in { background: var(--cyan); box-shadow: 0 0 6px var(--cyan) }
  & .stat-split .out, & .dot.out { background: var(--violet); box-shadow: 0 0 6px var(--violet) }
  & .stat-legend { display: flex; gap: 10px; margin-top: 5px; font: 500 9px var(--mono); color: var(--dim) }
  & .stat-legend span { display: inline-flex; align-items: center; gap: 4px }
  & .dot { display: inline-block; width: 5px; height: 5px; border-radius: 50% }
  & .spark { display: block; width: calc(100% + 20px); margin: 4px -10px 0; height: 34px }

  /* ── body & sections ──────────────────────────────────────── */
  & .aviz-body {
    flex: 1; min-height: 0; overflow: hidden;
    padding: 10px 12px 12px; display: flex; flex-direction: column; gap: 10px;
  }

  /* ── tabs ─────────────────────────────────────────────────── */
  & .tabs {
    position: relative; flex-shrink: 0;
    display: grid; grid-template-columns: repeat(var(--n), 1fr);
    padding: 4px; border-radius: 12px;
    background: rgba(8,15,35,.6); border: 1px solid var(--line2);
    backdrop-filter: blur(12px);
    box-shadow: inset 0 1px 0 rgba(255,255,255,.04);
  }
  & .tab-ink {
    position: absolute; top: 4px; bottom: 4px; left: 4px;
    width: calc((100% - 8px) / var(--n));
    transform: translateX(calc(var(--i) * 100%));
    transition: transform .38s cubic-bezier(.2,.9,.25,1.12);
    border-radius: 9px;
    background: linear-gradient(135deg, rgba(103,232,249,.2), rgba(167,139,250,.16));
    border: 1px solid rgba(103,232,249,.38);
    box-shadow: 0 0 18px rgba(103,232,249,.22), inset 0 1px 0 rgba(255,255,255,.1);
  }
  & .tab-ink::after {
    content: ""; position: absolute; left: 20%; right: 20%; bottom: -1px; height: 2px; border-radius: 2px;
    background: linear-gradient(90deg, transparent, var(--cyan), transparent);
    box-shadow: 0 0 8px var(--cyan);
  }
  & .tab {
    position: relative; z-index: 1; min-width: 0;
    display: flex; align-items: center; justify-content: center; gap: 6px;
    padding: 8px 6px; border: none; background: none; cursor: pointer;
    color: var(--dim); font: 700 9.5px var(--mono); letter-spacing: .14em; text-transform: uppercase;
    transition: color .2s ease;
  }
  & .tab:hover { color: var(--ink) }
  & .tab.on { color: #fff; text-shadow: 0 0 10px rgba(103,232,249,.5) }
  & .tab-glyph { color: var(--cyan); font-size: 11px; transition: transform .3s ease }
  & .tab.on .tab-glyph { transform: scale(1.2); filter: drop-shadow(0 0 5px var(--cyan)) }
  & .tab-label { white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
  & .tab-count {
    font-size: 8.5px; letter-spacing: 0; padding: 1px 6px; border-radius: 999px;
    background: rgba(255,255,255,.07); color: var(--dim);
  }
  & .tab-count.live {
    color: var(--cyan); background: rgba(103,232,249,.16);
    box-shadow: 0 0 8px rgba(103,232,249,.4); animation: av-pulse 1.4s ease-in-out infinite;
  }

  /* ── stage / panes / drawer ──────────────────────────────── */
  & .stage { position: relative; flex: 1; min-height: 0 }
  & .pane {
    display: none; position: absolute; inset: 0; flex-direction: column;
    border-radius: 14px; overflow: hidden;
    background: var(--glass); border: 1px solid var(--line2);
    backdrop-filter: blur(16px) saturate(140%);
    box-shadow: 0 10px 30px -12px rgba(0,0,0,.6), inset 0 1px 0 rgba(255,255,255,.05);
  }
  & .pane.on { display: flex; animation: av-in .35s ease both }
  & .pane::before {
    content: ""; position: absolute; inset: 0; border-radius: inherit; padding: 1px; pointer-events: none; z-index: 2;
    background: linear-gradient(140deg, rgba(103,232,249,.45), transparent 35%, transparent 65%, rgba(167,139,250,.35));
    -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
    -webkit-mask-composite: xor; mask-composite: exclude;
  }
  & .pane-pad { padding: 12px; overflow-y: auto; scrollbar-width: thin; scrollbar-color: rgba(103,232,249,.25) transparent }
  & .pane-empty { margin: auto; text-align: center; padding: 30px 20px }
  & .pane-empty-title { font: 800 10px var(--mono); letter-spacing: .4em; color: var(--cyan); opacity: .8; animation: av-pulse 2.6s infinite }
  & .pane-empty-sub { margin-top: 8px; font-size: 11px; color: var(--faint) }
  & .drawer {
    position: absolute; top: 10px; right: 10px; bottom: 10px; z-index: 5;
    width: min(380px, calc(100% - 20px)); overflow-y: auto;
    border-radius: 14px;
    background: rgba(6,12,28,.84); backdrop-filter: blur(18px) saturate(150%);
    border: 1px solid rgba(103,232,249,.25);
    box-shadow: -18px 0 40px -10px rgba(0,0,0,.7), 0 0 30px -8px rgba(103,232,249,.25);
    animation: av-drawer .38s cubic-bezier(.2,.9,.25,1.05) both;
    scrollbar-width: thin; scrollbar-color: rgba(103,232,249,.25) transparent;
  }
  & .drawer .ni-code pre { max-height: 260px }

  @container aviz (max-width: 520px) {
    & .tab:not(.on) .tab-label { display: none }
    & .ni-grid { grid-template-columns: repeat(2, 1fr) }
  }

  & .sec {
    position: relative; border-radius: 14px; overflow: hidden;
    background: var(--glass);
    border: 1px solid var(--line2);
    backdrop-filter: blur(16px) saturate(140%);
    box-shadow: 0 10px 30px -12px rgba(0,0,0,.6), inset 0 1px 0 rgba(255,255,255,.05);
    animation: av-in .45s ease both;
  }
  & .sec::before {
    content: ""; position: absolute; inset: 0; border-radius: inherit; padding: 1px; pointer-events: none;
    background: linear-gradient(140deg, rgba(103,232,249,.45), transparent 35%, transparent 65%, rgba(167,139,250,.35));
    -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
    -webkit-mask-composite: xor; mask-composite: exclude;
  }
  & .sec-head {
    display: flex; align-items: center; gap: 8px;
    padding: 9px 12px; border-bottom: 1px solid var(--line2);
    font: 700 9.5px var(--mono); letter-spacing: .2em; text-transform: uppercase; color: var(--dim);
  }
  & .sec-idx { color: var(--cyan); opacity: .8 }
  & .sec-head .sec-line { flex: 1; height: 1px; background: linear-gradient(90deg, var(--line), transparent) }
  & .sec-count { color: var(--faint); font-weight: 500; letter-spacing: .08em }
  & .sec-body { padding: 10px }

  & .aviz-error {
    margin: 10px 12px 0; padding: 10px 12px; border-radius: 10px;
    color: var(--fail); font: 500 11px var(--mono);
    background: rgba(251,113,133,.08); border: 1px solid rgba(251,113,133,.3);
  }

  /* ── Neural map ───────────────────────────────────────────── */
  & .nm-wrap { position: relative; flex: 1; min-height: 0; background: #02040b }
  & .nm-canvas { position: absolute; inset: 0; display: block; cursor: grab; touch-action: none }
  & .nm-hud-tl {
    position: absolute; top: 9px; left: 10px; display: flex; align-items: center; gap: 6px;
    font: 700 9px var(--mono); letter-spacing: .18em; color: var(--dim); pointer-events: none;
    text-shadow: 0 1px 4px #000;
  }
  & .nm-hud-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--faint) }
  & .nm-hud-dot.live { background: var(--cyan); box-shadow: 0 0 8px var(--cyan); animation: av-pulse 1s infinite }
  & .nm-hud-sep { color: var(--faint) }
  & .nm-hud-num { color: var(--cyan); letter-spacing: 0 }
  & .nm-hud-faint { color: var(--faint); font-weight: 500; letter-spacing: .1em }
  & .nm-controls { position: absolute; top: 8px; right: 8px; display: flex; flex-direction: column; gap: 4px }
  & .nm-btn {
    width: 26px; height: 26px; border-radius: 8px; display: grid; place-items: center;
    color: var(--dim); font-size: 13px; cursor: pointer;
    background: rgba(8,15,35,.7); border: 1px solid var(--line2); backdrop-filter: blur(8px);
    transition: all .2s ease;
  }
  & .nm-btn:hover { color: #fff; border-color: var(--cyan); box-shadow: 0 0 12px rgba(103,232,249,.35) }
  & .nm-btn.on { color: var(--cyan); border-color: rgba(103,232,249,.5) }
  & .nm-btn-mode { font: 800 9px var(--mono); letter-spacing: .04em }
  & .nm3-labels { position: absolute; inset: 0; pointer-events: none; overflow: hidden }
  & .nm3-label {
    font: 600 9px var(--sans); color: var(--dim); white-space: nowrap; pointer-events: none;
    padding: 1px 5px; border-radius: 4px; background: rgba(3,8,20,.72);
    text-shadow: 0 1px 3px #000;
  }
  & .nm3-label.run, & .nm3-label.hot { color: #fff }
  & .nm3-label.fail { color: var(--fail) }
  & .nm-legend {
    position: absolute; left: 8px; right: 40px; bottom: 7px; display: flex; flex-wrap: wrap; gap: 4px 9px;
    font: 500 8.5px var(--mono); color: var(--dim); pointer-events: none; text-shadow: 0 1px 3px #000;
  }
  & .nm-legend-item { display: inline-flex; align-items: center; gap: 4px }
  & .nm-legend-item i { width: 6px; height: 6px; border-radius: 50% }
  & .nm-empty {
    position: absolute; left: 0; right: 0; top: 62%; text-align: center; pointer-events: none;
    animation: av-in .6s ease both;
  }
  & .nm-empty-title { font: 700 10px var(--mono); letter-spacing: .4em; color: var(--cyan); animation: av-pulse 2.4s infinite }
  & .nm-empty-sub { margin-top: 6px; font-size: 10.5px; color: var(--faint) }
  & .nm-tip {
    position: absolute; transform: translate(-50%, calc(-100% - 12px)); pointer-events: none;
    min-width: 150px; max-width: 240px; padding: 8px 10px; border-radius: 10px;
    background: rgba(6,12,28,.88); backdrop-filter: blur(10px);
    border: 1px solid color-mix(in srgb, var(--c) 55%, transparent);
    box-shadow: 0 0 0 1px rgba(0,0,0,.4), 0 8px 24px rgba(0,0,0,.5), 0 0 18px color-mix(in srgb, var(--c) 25%, transparent);
    animation: av-in .15s ease both;
  }
  & .nm-tip::after {
    content: ""; position: absolute; left: 50%; bottom: -5px; width: 8px; height: 8px; transform: translateX(-50%) rotate(45deg);
    background: rgba(6,12,28,.95); border-right: 1px solid color-mix(in srgb, var(--c) 55%, transparent); border-bottom: 1px solid color-mix(in srgb, var(--c) 55%, transparent);
  }
  & .nm-tip-head { display: flex; align-items: center; gap: 7px }
  & .nm-tip-glyph {
    width: 18px; height: 18px; border-radius: 50%; display: grid; place-items: center; flex-shrink: 0;
    background: radial-gradient(circle at 35% 30%, #fff, var(--c) 45%, color-mix(in srgb, var(--c) 30%, #000));
    color: #030a18; font: 800 9px var(--sans); box-shadow: 0 0 10px var(--c);
  }
  & .nm-tip-title { font-weight: 700; font-size: 11.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
  & .nm-tip-meta { display: flex; gap: 8px; margin-top: 5px; font: 500 9.5px var(--mono); color: var(--dim) }
  & .nm-tip-faint { color: var(--faint) }
  & .nm-tip-status { text-transform: uppercase; letter-spacing: .1em; font-weight: 700 }

  & .s-running { color: var(--cyan) }
  & .s-completed { color: var(--ok) }
  & .s-failed { color: var(--fail) }
  & .s-pending { color: var(--faint) }

  /* ── Timeline ─────────────────────────────────────────────── */
  & .tl-root { position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; padding: 8px 10px 10px }
  & .tl-axis, & .tl-row { display: grid; grid-template-columns: 118px 1fr; gap: 8px; align-items: center }
  & .tl-axis { height: 16px; margin-bottom: 2px }
  & .tl-axis-track { position: relative; height: 100% }
  & .tl-tick { position: absolute; transform: translateX(-50%); font: 500 8px var(--mono); color: var(--faint); top: 2px }
  & .tl-rows { flex: 1; min-height: 0; overflow-y: auto; scrollbar-width: thin; scrollbar-color: rgba(103,232,249,.25) transparent }
  & .tl-row { height: 20px; border-radius: 6px; cursor: pointer; transition: background .15s ease }
  & .tl-row:hover { background: rgba(255,255,255,.04) }
  & .tl-row.sel { background: color-mix(in srgb, var(--c) 14%, transparent) }
  & .tl-label { display: flex; align-items: center; gap: 5px; min-width: 0; font-size: 10.5px; color: var(--dim) }
  & .tl-row.step .tl-label { color: var(--ink); font-weight: 600 }
  & .tl-glyph { color: var(--c); font-size: 10px; width: 10px; text-align: center; flex-shrink: 0; text-shadow: 0 0 6px var(--c) }
  & .tl-name { white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
  & .tl-track { position: relative; height: 100% }
  & .tl-grid { position: absolute; top: 0; bottom: 0; width: 1px; background: rgba(148,163,184,.07) }
  & .tl-bar {
    position: absolute; top: 50%; height: 8px; transform: translateY(-50%); border-radius: 4px; min-width: 3px;
    background: linear-gradient(90deg, color-mix(in srgb, var(--c) 55%, transparent), var(--c));
    box-shadow: 0 0 10px color-mix(in srgb, var(--c) 45%, transparent);
    transition: left .4s ease, width .4s ease;
  }
  & .tl-row.step .tl-bar { height: 4px; opacity: .65 }
  & .tl-bar.s-running {
    background-image: repeating-linear-gradient(-45deg, rgba(255,255,255,.28) 0 6px, transparent 6px 14px),
                      linear-gradient(90deg, color-mix(in srgb, var(--c) 55%, transparent), var(--c));
    background-size: 28px 100%, 100% 100%;
    animation: av-shimmer .6s linear infinite;
    transition: left .4s ease, width .12s linear;
  }
  & .tl-bar.s-running::after {
    content: ""; position: absolute; right: -3px; top: 50%; width: 7px; height: 7px; border-radius: 50%;
    transform: translateY(-50%); background: #fff; box-shadow: 0 0 10px var(--c), 0 0 18px var(--c);
  }
  & .tl-bar.s-failed { --c: #fb7185 }
  & .tl-dur { position: absolute; top: 50%; transform: translateY(-50%); font: 500 8.5px var(--mono); color: var(--faint); white-space: nowrap }

  /* ── Inspector ────────────────────────────────────────────── */
  & .ni { padding: 12px; display: flex; flex-direction: column; gap: 10px; animation: av-in .3s ease both }
  & .ni-head { display: flex; align-items: center; gap: 10px }
  & .ni-orb {
    width: 34px; height: 34px; border-radius: 50%; flex-shrink: 0; display: grid; place-items: center;
    background: radial-gradient(circle at 35% 30%, #fff, var(--c) 42%, color-mix(in srgb, var(--c) 25%, #000));
    color: #030a18; font: 800 14px var(--sans);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--c) 20%, transparent), 0 0 22px color-mix(in srgb, var(--c) 60%, transparent);
  }
  & .ni-titles { flex: 1; min-width: 0 }
  & .ni-kicker { font: 700 8.5px var(--mono); letter-spacing: .2em; color: var(--c) }
  & .ni-title { font-size: 14px; font-weight: 700; margin-top: 2px; word-break: break-word }
  & .ni-close {
    width: 24px; height: 24px; border-radius: 7px; border: 1px solid var(--line2); background: rgba(255,255,255,.03);
    color: var(--dim); cursor: pointer; font-size: 10px; transition: all .15s ease;
  }
  & .ni-close:hover { color: #fff; border-color: var(--fail); background: rgba(251,113,133,.12) }
  & .ni-row { display: flex; flex-wrap: wrap; gap: 6px }
  & .ni-action {
    align-self: flex-start; padding: 5px 10px; border-radius: 8px; cursor: pointer;
    border: 1px solid color-mix(in srgb, var(--c) 45%, transparent); background: color-mix(in srgb, var(--c) 12%, transparent);
    color: var(--ink); font: 600 10.5px var(--sans); letter-spacing: .02em; transition: background .15s ease;
  }
  & .ni-action:hover { background: color-mix(in srgb, var(--c) 24%, transparent) }
  & .ni-note { font: 400 10.5px var(--sans); color: var(--faint); font-style: italic }
  & .ni-status {
    align-self: flex-start; display: inline-flex; align-items: center; gap: 6px;
    font: 700 10px var(--sans); letter-spacing: .04em;
    padding: 3px 10px; border-radius: 999px; border: 1px solid currentColor;
    background: color-mix(in srgb, currentColor 10%, transparent);
  }
  & .ni-status i { width: 6px; height: 6px; border-radius: 50%; background: currentColor; box-shadow: 0 0 6px currentColor }
  & .ni-status.s-running i { animation: av-pulse .9s infinite }
  & .ni-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px }
  & .ni-cell {
    padding: 6px 8px; border-radius: 8px; background: rgba(255,255,255,.03); border: 1px solid var(--line2);
    display: flex; flex-direction: column; gap: 2px; min-width: 0;
  }
  & .ni-cell span { font: 600 7.5px var(--mono); letter-spacing: .16em; text-transform: uppercase; color: var(--faint) }
  & .ni-cell b { font: 600 10.5px var(--mono); color: var(--ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
  & .ni-code { border-radius: 10px; overflow: hidden; border: 1px solid var(--line2); background: rgba(2,6,16,.7) }
  & .ni-code.in { border-color: rgba(167,139,250,.28) }
  & .ni-code.out { border-color: rgba(52,211,153,.25) }
  & .ni-code-head {
    display: flex; justify-content: space-between; align-items: center; padding: 5px 9px;
    font: 700 8.5px var(--mono); letter-spacing: .2em; color: var(--faint);
    background: rgba(255,255,255,.025); border-bottom: 1px solid var(--line2);
  }
  & .ni-copy {
    border: none; background: none; color: var(--dim); cursor: pointer; font: 600 8.5px var(--mono); letter-spacing: .1em;
  }
  & .ni-copy:hover { color: var(--cyan) }
  & .ni-code pre {
    margin: 0; padding: 8px 10px; max-height: 160px; overflow: auto;
    font: 400 10px/1.55 var(--mono); color: #cbd5e1; white-space: pre-wrap; word-break: break-word;
    scrollbar-width: thin;
  }
  & .j-key { color: #7dd3fc }
  & .j-str { color: #86efac }
  & .j-num { color: #fbbf24 }
  & .j-lit { color: #f472b6 }

  /* ── Agents ───────────────────────────────────────────────── */
  & .ag-list { display: flex; flex-direction: column; gap: 8px }
  & .ag-card {
    --hc: hsl(var(--h) 90% 65%);
    display: flex; align-items: center; gap: 11px; padding: 9px 11px; border-radius: 12px;
    background: linear-gradient(110deg, hsl(var(--h) 80% 50% / .1), transparent 70%);
    border: 1px solid hsl(var(--h) 80% 60% / .2);
    animation: av-slide .35s ease both;
  }
  & .ag-avatar { position: relative; width: 34px; height: 34px; flex-shrink: 0 }
  & .ag-ring {
    position: absolute; inset: 0; border-radius: 50%;
    background: conic-gradient(from 0deg, var(--hc), transparent 35%, var(--hc) 60%, transparent 85%, var(--hc));
    opacity: .45;
  }
  & .ag-card.st-running .ag-ring { opacity: 1; animation: av-spin 2.2s linear infinite; filter: drop-shadow(0 0 6px var(--hc)) }
  & .ag-card.st-error { --hc: #fb7185 }
  & .ag-face {
    position: absolute; inset: 2.5px; border-radius: 50%; display: grid; place-items: center;
    background: radial-gradient(circle at 35% 30%, hsl(var(--h) 60% 30%), #050b1a 75%);
    font: 800 11px var(--sans); color: var(--hc); letter-spacing: .04em;
  }
  & .ag-main { flex: 1; min-width: 0 }
  & .ag-row { display: flex; justify-content: space-between; align-items: baseline; gap: 8px }
  & .ag-name { font-weight: 700; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
  & .ag-tokens { font: 700 11px var(--mono); color: var(--hc) }
  & .ag-meta { display: flex; gap: 8px; margin-top: 2px; font: 500 9px var(--mono); color: var(--faint) }
  & .ag-status { color: var(--hc); letter-spacing: .12em; font-weight: 700 }
  & .ag-card.st-idle .ag-status { color: var(--faint) }
  & .ag-meter { height: 3px; margin-top: 6px; border-radius: 2px; background: rgba(255,255,255,.05); overflow: hidden }
  & .ag-meter i {
    display: block; height: 100%; border-radius: 2px; transition: width .7s ease;
    background: linear-gradient(90deg, hsl(var(--h) 80% 45%), var(--hc)); box-shadow: 0 0 8px var(--hc);
  }

  /* ── Thought stream (terminal) ────────────────────────────── */
  & .ts-box {
    position: relative; flex: 1; min-height: 0; overflow-y: auto; padding: 10px 4px 8px;
    font: 400 10.5px/1.5 var(--mono);
    background: linear-gradient(180deg, rgba(2,6,16,.6), rgba(2,6,16,.85));
    scrollbar-width: thin; scrollbar-color: rgba(103,232,249,.25) transparent;
  }
  & .ts-line {
    display: grid; grid-template-columns: auto auto 1fr; gap: 8px; align-items: baseline;
    padding: 2px 8px; border-left: 2px solid transparent; animation: av-slide .3s ease both;
  }
  & .ts-line:hover { background: rgba(255,255,255,.03); border-left-color: var(--c) }
  & .ts-line.latest { background: linear-gradient(90deg, color-mix(in srgb, var(--c) 12%, transparent), transparent); border-left-color: var(--c) }
  & .ts-time { color: var(--faint); font-size: 9px }
  & .ts-tag {
    font-size: 8px; font-weight: 700; letter-spacing: .14em; color: var(--c);
    padding: 0 5px; border-radius: 4px; border: 1px solid color-mix(in srgb, var(--c) 40%, transparent);
    background: color-mix(in srgb, var(--c) 10%, transparent); text-align: center; min-width: 40px;
  }
  & .ts-text { color: #cbd5e1; word-break: break-word }
  & .ts-line.latest .ts-text { color: #fff }
  & .ts-prompt { display: flex; align-items: center; gap: 6px; padding: 4px 10px 0; color: var(--cyan) }
  & .ts-caret { display: inline-block; width: 6px; height: 12px; background: var(--cyan); box-shadow: 0 0 6px var(--cyan); animation: av-blink 1s steps(1) infinite }

  /* ── Big empty state ──────────────────────────────────────── */
  & .empty { flex: 1; display: grid; place-items: center; padding: 30px 20px; text-align: center }
  & .radar {
    position: relative; width: 170px; height: 170px; margin: 0 auto 22px; border-radius: 50%;
    background:
      radial-gradient(circle, transparent 0 29%, rgba(103,232,249,.18) 29.5% 30%, transparent 30.5% 59%, rgba(103,232,249,.14) 59.5% 60%, transparent 60.5% 99%, rgba(103,232,249,.25) 99.5%),
      radial-gradient(circle, rgba(103,232,249,.08), transparent 70%);
  }
  & .radar::before, & .radar::after {
    content: ""; position: absolute; background: rgba(103,232,249,.12);
  }
  & .radar::before { left: 50%; top: 0; bottom: 0; width: 1px }
  & .radar::after { top: 50%; left: 0; right: 0; height: 1px }
  & .radar-sweep {
    position: absolute; inset: 0; border-radius: 50%;
    background: conic-gradient(from 0deg, rgba(103,232,249,.45), rgba(103,232,249,0) 25%, transparent);
    animation: av-radar 3s linear infinite;
    mask-image: radial-gradient(circle, #000 69%, transparent 70%);
  }
  & .radar-blip {
    position: absolute; width: 6px; height: 6px; border-radius: 50%; background: var(--cyan); box-shadow: 0 0 10px var(--cyan);
    animation: av-pulse 3s ease-in-out infinite;
  }
  & .radar-core {
    position: absolute; left: 50%; top: 50%; transform: translate(-50%,-50%);
  }
  & .empty-title { font: 800 11px var(--mono); letter-spacing: .45em; color: var(--cyan); text-shadow: 0 0 14px rgba(103,232,249,.6) }
  & .empty-sub { margin-top: 8px; color: var(--faint); font-size: 11px }

  @media (prefers-reduced-motion: reduce) {
    & *, & *::before, & *::after { animation-duration: 0.001ms !important; animation-iteration-count: 1 !important; transition: none !important }
  }
}
`
