// README for the Marketplace and the VS Code Extensions view.
//
//   node scripts/marketplace-readme.mjs    → README.marketplace.md (not committed)
//
// GitHub renders <picture> (the ASSERT logo that follows the light or dark
// theme) and alerts (> [!NOTE]); the Marketplace shows both as literal text.
// This copy drops the <picture> block and turns each alert into a plain quote
// with a bold label. vsce also refuses SVG images from unknown hosts, so
// such badges become shields.io badges, and an unknown one stops the build.
// Everything else stays identical to README.md.
// `vsce package --readme-path README.marketplace.md` ships it as README.md.
import fs from "node:fs"
import path from "node:path"

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..")
const src = fs.readFileSync(path.join(root, "README.md"), "utf8")

const label = { NOTE: "Note", TIP: "Tip", IMPORTANT: "Important", WARNING: "Warning", CAUTION: "Caution" }
// vsce refuses SVG images except from known badge providers (shields.io, …):
// swap other SVG badges for a shields.io equivalent.
const SVG_BADGES = { "https://deepwiki.com/badge.svg": "https://img.shields.io/badge/Ask-DeepWiki-1f6feb" }
let out = src
  .replace(/<picture>[\s\S]*?<\/picture>\s*/g, "")
  .replace(/^> \[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\r?\n> /gm, (_, k) => `> **${label[k]}:** `)
for (const [svg, png] of Object.entries(SVG_BADGES)) out = out.replaceAll(`](${svg})`, `](${png})`)

if (/<picture|<source|^> \[!/m.test(out)) throw new Error("unhandled GitHub-only markup in README.md")
const svg = out.match(/\]\((https?:\/\/(?!img\.shields\.io\/|github\.com\/[^)]*\/badge\.svg)[^)\s]*\.svg)\)/)
if (svg) throw new Error(`SVG image the Marketplace will refuse: ${svg[1]} (add it to SVG_BADGES)`)
fs.writeFileSync(path.join(root, "README.marketplace.md"), out)
console.log("README.marketplace.md")
