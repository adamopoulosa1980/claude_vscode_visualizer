// README screenshots of the real webview, rendered in headless Microsoft Edge
// (or Chrome) with the colours of a VS Code theme and the synthetic demo
// session from scripts/demo-session.ts. No real session logs are used.
//
//   npm run build:web && node scripts/screenshots.mjs
//
// Output: docs/images/*.png
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..")
const out = path.join(root, "docs", "images")
const work = fs.mkdtempSync(path.join(os.tmpdir(), "aviz-shots-"))
fs.mkdirSync(out, { recursive: true })

const browser = [
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].find((p) => fs.existsSync(p))
if (!browser) throw new Error("No Edge or Chrome found")

// 1. Demo state through the real reducer
const demoJs = path.join(work, "demo.js")
execFileSync(process.execPath, [path.join(root, "node_modules", "esbuild", "bin", "esbuild"), path.join(root, "scripts", "demo-session.ts"), "--bundle", "--platform=node", `--outfile=${demoJs}`, "--log-level=error"])
execFileSync(process.execPath, [demoJs, path.join(work, "state.json")], { stdio: "inherit" })
const state = fs.readFileSync(path.join(work, "state.json"), "utf8")

// 2. The built webview
for (const f of fs.readdirSync(path.join(root, "dist", "webview"))) fs.copyFileSync(path.join(root, "dist", "webview", f), path.join(work, f))

// VS Code Dark Modern / Light Modern colours (the subset the panel uses)
const THEMES = {
  dark: { cls: "vscode-dark", vars: { "editor-background": "#1f1f1f", foreground: "#cccccc", descriptionForeground: "#9d9d9d", disabledForeground: "#cccccc80", "sideBar-background": "#181818", "editorWidget-background": "#202020", "panel-border": "#2b2b2b", "widget-border": "#313131", "textLink-foreground": "#4daafc", focusBorder: "#0078d4", "charts-blue": "#3794ff", "charts-red": "#f14c4c", "charts-green": "#89d185", "charts-yellow": "#cca700", "charts-orange": "#d18616", "charts-purple": "#b180d7", errorForeground: "#f85149", "list-hoverBackground": "#2a2d2e", "list-activeSelectionBackground": "#04395e", "list-activeSelectionForeground": "#ffffff", "badge-background": "#616161", "badge-foreground": "#f8f8f8", "font-family": "Segoe UI", "editor-font-family": "Consolas" } },
  light: { cls: "vscode-light", vars: { "editor-background": "#ffffff", foreground: "#3b3b3b", descriptionForeground: "#717171", disabledForeground: "#61616180", "sideBar-background": "#f8f8f8", "editorWidget-background": "#f8f8f8", "panel-border": "#e5e5e5", "widget-border": "#e5e5e5", "textLink-foreground": "#005fb8", focusBorder: "#005fb8", "charts-blue": "#1a85ff", "charts-red": "#e51400", "charts-green": "#388a34", "charts-yellow": "#bf8803", "charts-orange": "#d18616", "charts-purple": "#652d90", errorForeground: "#f85149", "list-hoverBackground": "#f2f2f2", "list-activeSelectionBackground": "#e8e8e8", "list-activeSelectionForeground": "#000000", "badge-background": "#cccccc", "badge-foreground": "#3b3b3b", "font-family": "Segoe UI", "editor-font-family": "Consolas" } },
}

// Each shot: theme, tab, grouping, WebGL, an optional timeline row to select, size
const SHOTS = [
  { name: "map-grouped", theme: "dark", tab: "map", grouped: true, size: [980, 900] },
  { name: "map-all-steps", theme: "dark", tab: "map", grouped: false, size: [980, 900] },
  { name: "map-webgl", theme: "dark", tab: "map", grouped: false, gl: true, size: [980, 900] },
  { name: "timeline-inspector", theme: "dark", tab: "timeline", grouped: false, select: "Edit", size: [980, 900] },
  { name: "stream", theme: "dark", tab: "stream", grouped: true, size: [980, 760] },
  { name: "agents", theme: "dark", tab: "agents", grouped: true, size: [980, 560] },
  { name: "light-theme", theme: "light", tab: "timeline", grouped: true, size: [980, 760] },
]

for (const shot of SHOTS) {
  const t = THEMES[shot.theme]
  const style = Object.entries(t.vars).map(([k, v]) => `--vscode-${k}: ${v}`).join("; ")
  const html = `<!doctype html>
<html style="${style}"><head><meta charset="utf-8">
<style>html,body,#app{height:100%;margin:0;background:var(--vscode-editor-background)}
/* headless virtual time does not advance CSS animations: show end states */
*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important;transition:none!important}</style></head>
<body class="${t.cls}"><div id="app"></div>
<script>
localStorage.setItem("agent-visualizer:tab", ${JSON.stringify(shot.tab === "timeline" && shot.select ? "timeline" : shot.tab)});
localStorage.setItem("agent-visualizer:grouped", ${JSON.stringify(shot.grouped ? "1" : "0")});
localStorage.setItem("agent-visualizer:mapgl", ${JSON.stringify(shot.gl ? "1" : "0")});
const STATE = ${state};
const SESSIONS = [{ id: STATE.sessionID, title: "IMEX ARS(2,2,2) for Gray–Scott, MMS order study", directory: "C:/Research/reaction-diffusion", status: "busy", updated: Date.now(), nodes: Object.keys(STATE.nodes).length, inWorkspace: true }];
window.acquireVsCodeApi = () => ({
  getState: () => undefined, setState() {},
  postMessage(m) {
    if (m.type === "ready") setTimeout(() => window.postMessage({ type: "sessions", sessions: SESSIONS, showAll: false }, "*"), 20);
    if (m.type === "select" && m.sessionId) setTimeout(() => window.postMessage({ type: "state", state: STATE }, "*"), 20);
  },
});
${shot.select ? `setTimeout(() => {
  const row = [...document.querySelectorAll(".tl-row")].find((r) => r.textContent.includes(${JSON.stringify(shot.select)}));
  row && row.click();
}, 1500);` : ""}
</script>
<script type="module" src="./main.js"></script>
</body></html>`
  const page = path.join(work, `${shot.name}.html`)
  fs.writeFileSync(page, html)
  const png = path.join(out, `${shot.name}.png`)
  const profile = fs.mkdtempSync(path.join(work, "profile-"))
  const args = [
    "--headless=new",
    `--user-data-dir=${profile}`,
    "--allow-file-access-from-files",
    "--hide-scrollbars",
    "--force-device-scale-factor=1",
    `--window-size=${shot.size[0]},${shot.size[1]}`,
    "--virtual-time-budget=9000",
    ...(shot.gl ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] : ["--disable-gpu"]),
    `--screenshot=${png}`,
    "file:///" + page.replace(/\\/g, "/"),
  ]
  try {
    execFileSync(browser, args, { stdio: "ignore", timeout: 90_000 })
    console.log(`docs/images/${shot.name}.png`)
  } catch (e) {
    console.error(`failed: ${shot.name}: ${e.message}`)
  }
}
fs.rmSync(work, { recursive: true, force: true })
