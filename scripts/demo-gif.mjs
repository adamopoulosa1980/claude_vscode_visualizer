// README animation: the real webview (WebGL neural map) drawing the synthetic
// demo session as it grows, one log line at a time, rendered in headless Microsoft Edge (or
// Chrome) and encoded as a GIF. No real session logs are used.
//
//   npm run build:web && node scripts/demo-gif.mjs
//
// Output: docs/images/demo.gif
import { execFileSync, spawn } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import gifenc from "gifenc"
import { PNG } from "pngjs"

const { GIFEncoder, quantize, applyPalette } = gifenc

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..")
const out = path.join(root, "docs", "images", "demo.gif")
const work = fs.mkdtempSync(path.join(os.tmpdir(), "aviz-gif-"))

const SIZE = [900, 760] // window, CSS px
const SCALE = 0.8 // output size relative to the window
const FRAME_MS = 260 // per log line
// Time for the WebGL map (software renderer) to draw after each state: more
// nodes take longer, and the last frame gets the camera time to settle.
const settle = (i) => (i === frames.length - 1 ? 4000 : 400 + 25 * Object.keys(frames[i].nodes).length)
const HOLD_MS = 2600 // last frame

const browser = [
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].find((p) => fs.existsSync(p))
if (!browser) throw new Error("No Edge or Chrome found")

// 1. The demo session as it grows, through the real reducer
const demoJs = path.join(work, "demo.js")
execFileSync(process.execPath, [path.join(root, "node_modules", "esbuild", "bin", "esbuild"), path.join(root, "scripts", "demo-session.ts"), "--bundle", "--platform=node", `--outfile=${demoJs}`, "--log-level=error"])
execFileSync(process.execPath, [demoJs, path.join(work, "state.json"), path.join(work, "frames.json")], { stdio: "inherit" })
const frames = JSON.parse(fs.readFileSync(path.join(work, "frames.json"), "utf8"))

// 2. The built webview with VS Code Dark Modern colours
for (const f of fs.readdirSync(path.join(root, "dist", "webview"))) fs.copyFileSync(path.join(root, "dist", "webview", f), path.join(work, f))
const vars = { "editor-background": "#1f1f1f", foreground: "#cccccc", descriptionForeground: "#9d9d9d", "sideBar-background": "#181818", "editorWidget-background": "#202020", "panel-border": "#2b2b2b", "widget-border": "#313131", "textLink-foreground": "#4daafc", focusBorder: "#0078d4", "charts-blue": "#3794ff", "charts-red": "#f14c4c", "charts-green": "#89d185", "charts-yellow": "#cca700", "charts-orange": "#d18616", "charts-purple": "#b180d7", errorForeground: "#f85149", "badge-background": "#616161", "badge-foreground": "#f8f8f8", "font-family": "Segoe UI", "editor-font-family": "Consolas" }
const style = Object.entries(vars).map(([k, v]) => `--vscode-${k}: ${v}`).join("; ")
fs.writeFileSync(path.join(work, "frames.js"), `window.FRAMES = ${JSON.stringify(frames)};`)
fs.writeFileSync(
  path.join(work, "demo.html"),
  `<!doctype html>
<html style="${style}"><head><meta charset="utf-8">
<style>html,body,#app{height:100%;margin:0;background:var(--vscode-editor-background)}</style></head>
<body class="vscode-dark"><div id="app"></div>
<script src="./frames.js"></script>
<script>
localStorage.setItem("agent-visualizer:tab", "map");
localStorage.setItem("agent-visualizer:grouped", "1");
localStorage.setItem("agent-visualizer:mapgl", "1");
const last = FRAMES[FRAMES.length - 1];
const SESSIONS = [{ id: last.sessionID, title: "IMEX ARS(2,2,2) for Gray–Scott, MMS order study", directory: "C:/Research/reaction-diffusion", status: "busy", updated: Date.now(), nodes: Object.keys(last.nodes).length, inWorkspace: true }];
window.__frame = (i) => window.postMessage({ type: "state", state: FRAMES[i] }, "*");
window.acquireVsCodeApi = () => ({
  getState: () => undefined, setState() {},
  postMessage(m) {
    if (m.type === "ready") setTimeout(() => window.postMessage({ type: "sessions", sessions: SESSIONS, showAll: false }, "*"), 20);
    if (m.type === "select" && m.sessionId) setTimeout(() => { window.__frame(0); window.__ready = true }, 20);
  },
});
</script>
<script type="module" src="./main.js"></script>
</body></html>`,
)

// 3. Drive the page over the DevTools protocol
const profile = path.join(work, "profile")
const edge = spawn(browser, [
  "--headless=new",
  `--user-data-dir=${profile}`,
  "--remote-debugging-port=0",
  "--allow-file-access-from-files",
  "--hide-scrollbars",
  // WebGL map through the software renderer, as in the screenshots
  "--use-angle=swiftshader",
  "--enable-unsafe-swiftshader",
  "--ignore-gpu-blocklist",
  "--force-device-scale-factor=1",
  `--window-size=${SIZE[0]},${SIZE[1]}`,
  "about:blank",
], { stdio: "ignore" })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let port
for (let i = 0; i < 100 && !port; i++) {
  await sleep(100)
  try { port = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0] } catch {}
}
if (!port) throw new Error("the browser did not open a DevTools port")
const target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page")
const ws = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j })
let seq = 0
const pending = new Map()
ws.onmessage = (e) => {
  const m = JSON.parse(e.data)
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) }
}
const cdp = (method, params = {}) => new Promise((r, j) => {
  const id = ++seq
  pending.set(id, (m) => (m.error ? j(new Error(`${method}: ${m.error.message}`)) : r(m.result)))
  ws.send(JSON.stringify({ id, method, params }))
})
const evaluate = async (expression) => (await cdp("Runtime.evaluate", { expression, returnByValue: true })).result.value

await cdp("Page.enable")
await cdp("Emulation.setDeviceMetricsOverride", { width: SIZE[0], height: SIZE[1], deviceScaleFactor: 1, mobile: false })
await cdp("Page.navigate", { url: "file:///" + path.join(work, "demo.html").replace(/\\/g, "/") })
for (let i = 0; i < 100 && !(await evaluate("!!window.__ready").catch(() => false)); i++) await sleep(100)
await sleep(3000) // three.js chunk and first WebGL frame

const shot = async () => {
  const { data } = await cdp("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: SIZE[0], height: SIZE[1], scale: SCALE } })
  return PNG.sync.read(Buffer.from(data, "base64"))
}
const images = []
for (let i = 0; i < frames.length; i++) {
  await evaluate(`window.__frame(${i})`)
  await sleep(settle(i))
  images.push(await shot())
}
ws.close()
edge.kill()
// AVIZ_GIF_FRAMES=<dir> also writes each frame as PNG, to inspect them.
if (process.env.AVIZ_GIF_FRAMES) images.forEach((img, i) => fs.writeFileSync(path.join(process.env.AVIZ_GIF_FRAMES, `frame-${String(i).padStart(2, "0")}.png`), PNG.sync.write(img)))

// 4. GIF: one palette from the final frame (it has every colour in use)
const { width, height } = images[images.length - 1]
const palette = quantize(images[images.length - 1].data, 256)
const gif = GIFEncoder()
images.forEach((img, i) => {
  const index = applyPalette(img.data, palette)
  gif.writeFrame(index, width, height, { palette: i === 0 ? palette : undefined, delay: i === images.length - 1 ? HOLD_MS : FRAME_MS })
})
gif.finish()
fs.writeFileSync(out, gif.bytes())
console.log(`docs/images/demo.gif ${width}×${height}, ${images.length} frames, ${(gif.bytes().length / 1024 / 1024).toFixed(1)} MB`)
fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
