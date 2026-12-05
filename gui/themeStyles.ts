// "Follow the VS Code theme" appearance. Active when <html data-aviz="theme">
// (see appearance.ts); the original neon styles stay untouched otherwise.
// Everything maps to the --vscode-* variables VS Code defines in webviews, so
// light, dark and high-contrast themes all work and update live.
const T = `html[data-aviz="theme"] .aviz-root`

export const themeStyles = String.raw`
${T} {
  --bg0: var(--vscode-editor-background);
  --bg1: var(--vscode-sideBar-background, var(--vscode-editor-background));
  --surface: var(--vscode-editorWidget-background, var(--vscode-sideBar-background, var(--vscode-editor-background)));
  --glass: var(--surface);
  --line: var(--vscode-widget-border, var(--vscode-panel-border, rgba(128,128,128,.25)));
  --line2: var(--vscode-panel-border, var(--vscode-widget-border, rgba(128,128,128,.2)));
  --ink: var(--vscode-foreground);
  --dim: var(--vscode-descriptionForeground, var(--vscode-foreground));
  --faint: var(--vscode-disabledForeground, var(--vscode-descriptionForeground));
  --cyan: var(--vscode-textLink-foreground, var(--vscode-focusBorder));
  --violet: var(--vscode-charts-purple, var(--vscode-textLink-foreground));
  --pink: var(--vscode-charts-red, var(--vscode-errorForeground));
  --ok: var(--vscode-testing-iconPassed, var(--vscode-charts-green));
  --fail: var(--vscode-errorForeground, var(--vscode-charts-red));
  --hover: var(--vscode-list-hoverBackground, rgba(128,128,128,.12));
  --active: var(--vscode-list-activeSelectionBackground, var(--vscode-button-background));
  --sans: var(--vscode-font-family, system-ui, sans-serif);
  --mono: var(--vscode-editor-font-family, ui-monospace, Consolas, monospace);
  background: var(--vscode-editor-background);
  color: var(--ink);
}

/* decorative backdrops off: the theme provides the canvas */
${T} .aurora, ${T} .grain { display: none }

/* The neural map keeps its own dark neon look in every theme: restore the
   original variables inside it (controls, legend, tooltips, labels). */
${T} .nm-wrap {
  --ink: #e2e8f0; --dim: #94a3b8; --faint: #475569;
  --cyan: #67e8f9; --violet: #a78bfa; --pink: #f472b6; --ok: #34d399; --fail: #fb7185;
  --glass: rgba(15, 25, 50, .45); --line: rgba(103, 232, 249, .12); --line2: rgba(148, 163, 184, .12);
  color: var(--ink);
}

/* surfaces */
${T} .hud { background: var(--bg1); border-bottom: 1px solid var(--line2) }
${T} .hud::after { opacity: .5 }
${T} .stat, ${T} .tabs, ${T} .drawer, ${T} .ni-cell, ${T} .ni-code, ${T} .ts-box, ${T} .sec, ${T} .ag-card { background: var(--surface); box-shadow: none; backdrop-filter: none }
${T} .stat::before, ${T} .pane::before, ${T} .sec::before { display: none }
${T} .ni-code-head { background: var(--hover) }
${T} .tl-row:hover { background: var(--hover) }
${T} .tl-grid { background: var(--line2) }
${T} .ni-close { background: var(--surface); color: var(--dim) }
${T} .ni-close:hover { color: var(--vscode-errorForeground); background: var(--hover) }
${T} .tab-ink { background: var(--active); box-shadow: none }
${T} .tab-count { background: var(--vscode-badge-background, var(--hover)); color: var(--vscode-badge-foreground, var(--dim)) }
${T} .tab-count.live { background: var(--vscode-activityBarBadge-background, var(--cyan)); color: var(--vscode-activityBarBadge-foreground, var(--bg0)) }
${T} .stat-split, ${T} .ag-meter { background: var(--hover) }
${T} .aviz-error { background: var(--vscode-inputValidation-errorBackground, transparent); border-color: var(--vscode-inputValidation-errorBorder, var(--fail)); color: var(--vscode-errorForeground) }
${T} .radar::before, ${T} .radar::after { background: var(--line2) }
${T} .radar-sweep { background: conic-gradient(from 0deg, color-mix(in srgb, var(--cyan) 45%, transparent), transparent 25%, transparent) }
${T} .ag-avatar .ag-face { background: var(--hover) }

/* text that used light-on-dark colours */
${T} .tab { color: var(--dim) }
${T} .tab.on { color: var(--vscode-list-activeSelectionForeground, var(--ink)); text-shadow: none }
${T} .stat-value { color: var(--ink) }
${T} .stat-label, ${T} .nm-hud-tl { color: var(--dim) }
${T} .hud-title, ${T} .stat-value.grad {
  background: linear-gradient(90deg, var(--cyan), var(--violet));
  -webkit-background-clip: text; background-clip: text; color: transparent;
}

/* glows read as smudges on light themes */
body.vscode-light ${T} *:not(.nm-wrap, .nm-wrap *), body.vscode-high-contrast-light ${T} *:not(.nm-wrap, .nm-wrap *) { text-shadow: none }
body.vscode-light ${T} .stat-split i, body.vscode-light ${T} .dot, body.vscode-light ${T} .hud-status i, body.vscode-light ${T} .nm-hud-dot { box-shadow: none }

/* high contrast: borders everywhere, no translucency */
body.vscode-high-contrast ${T} .stat, body.vscode-high-contrast ${T} .tabs, body.vscode-high-contrast ${T} .drawer {
  border: 1px solid var(--vscode-contrastBorder, var(--line));
}

/* session picker (App.tsx) */
${T} .av-pick-menu { background: var(--vscode-quickInput-background, var(--surface)); border-color: var(--vscode-widget-border, var(--line)); box-shadow: 0 6px 20px rgba(0,0,0,.3); backdrop-filter: none }
${T} .av-pick-item:hover { background: var(--vscode-list-hoverBackground) }
${T} .av-pick-item.on { background: var(--vscode-list-activeSelectionBackground); color: var(--vscode-list-activeSelectionForeground, var(--ink)) }
`
