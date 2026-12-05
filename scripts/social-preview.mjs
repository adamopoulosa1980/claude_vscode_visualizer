// GitHub social preview (1280×640): the image shown when the repository link
// is shared. Upload docs/images/social-preview.png in the repository's
// Settings → General → Social preview.
//
//   node scripts/social-preview.mjs      (after npm run screenshots)
import fs from "node:fs"
import path from "node:path"
import { Resvg } from "@resvg/resvg-js"

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..")
const img = (f) => "data:image/png;base64," + fs.readFileSync(path.join(root, f)).toString("base64")
const shot = img("docs/images/map-grouped.png") // 980×900
const icon = img("media/icon.png")

const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 1280 640" width="1280" height="640">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0b1022"/><stop offset="1" stop-color="#171a3a"/></linearGradient>
    <radialGradient id="ga" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#4fd1ff" stop-opacity="0.32"/><stop offset="1" stop-color="#4fd1ff" stop-opacity="0"/></radialGradient>
    <radialGradient id="gb" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#b18cff" stop-opacity="0.32"/><stop offset="1" stop-color="#b18cff" stop-opacity="0"/></radialGradient>
    <linearGradient id="title" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#4fd1ff"/><stop offset="0.5" stop-color="#ffc857"/><stop offset="1" stop-color="#b18cff"/></linearGradient>
    <clipPath id="shot"><rect x="676" y="63" width="560" height="514" rx="18"/></clipPath>
  </defs>
  <rect width="1280" height="640" fill="url(#bg)"/>
  <circle cx="90" cy="40" r="330" fill="url(#ga)"/>
  <circle cx="1240" cy="640" r="380" fill="url(#gb)"/>

  <image x="48" y="52" width="64" height="64" href="${icon}"/>
  <text x="128" y="80" font-family="Segoe UI, Helvetica, Arial, sans-serif" font-size="15" font-weight="700" letter-spacing="3" fill="#4fd1ff">AGENT VISUALIZER</text>
  <text x="128" y="104" font-family="Segoe UI, Helvetica, Arial, sans-serif" font-size="14" fill="#9aa6c7">for Claude Code · VS Code · by assert</text>

  <text font-family="Segoe UI, Helvetica, Arial, sans-serif" font-weight="800" fill="#f2f5ff" font-size="46">
    <tspan x="48" y="196">See what your</tspan>
    <tspan x="48" y="252">coding agent is doing,</tspan>
    <tspan x="48" y="308">as it does it.</tspan>
  </text>
  <rect x="48" y="326" width="140" height="5" rx="2.5" fill="url(#title)"/>

  <!-- bullets: dots drawn as shapes so every line keeps the same font -->
  <circle cx="56" cy="372" r="6" fill="#4fd1ff"/>
  <circle cx="56" cy="408" r="6" fill="#ffc857"/>
  <circle cx="56" cy="444" r="6" fill="#b18cff"/>
  <circle cx="56" cy="480" r="6" fill="#3ddc97"/>
  <g font-family="Segoe UI, Helvetica, Arial, sans-serif" font-size="19" fill="#d6ddf5">
    <text x="74" y="378">Steps, tools, subagents and tokens, live</text>
    <text x="74" y="414">Neural map, timeline and event stream</text>
    <text x="74" y="450">Turn any run into a reusable plan or skill</text>
    <text x="74" y="486">Reads Claude Code&apos;s own logs, 100% local</text>
  </g>

  <text x="48" y="580" font-family="Segoe UI, Helvetica, Arial, sans-serif" font-size="14" fill="#9aa6c7">Open source (MIT) · community extension, not affiliated with Anthropic</text>

  <rect x="674" y="61" width="564" height="518" rx="20" fill="#05070f" stroke="#4fd1ff" stroke-opacity="0.45" stroke-width="2"/>
  <image x="676" y="63" width="560" height="514" href="${shot}" clip-path="url(#shot)"/>
</svg>`

const png = new Resvg(svg, { fitTo: { mode: "width", value: 1280 }, font: { loadSystemFonts: true, defaultFontFamily: "Segoe UI" } }).render().asPng()
const out = path.join(root, "docs", "images", "social-preview.png")
fs.writeFileSync(out, png)
console.log(`docs/images/social-preview.png ${png.length} bytes`)
