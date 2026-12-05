// README for the Marketplace and the VS Code Extensions view.
//
//   node scripts/marketplace-readme.mjs    → README.marketplace.md (not committed)
//
// GitHub renders <picture> (the ASSERT logo that follows the light or dark
// theme); the Marketplace does not, and shows the markup as text. This copy
// drops that block; everything else stays identical to README.md.
// `vsce package --readme-path README.marketplace.md` ships it as README.md.
import fs from "node:fs"
import path from "node:path"

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..")
const src = fs.readFileSync(path.join(root, "README.md"), "utf8")
const out = src.replace(/<picture>[\s\S]*?<\/picture>\s*/g, "")
if (out.includes("<picture") || out.includes("<source")) throw new Error("unhandled <picture> markup in README.md")
fs.writeFileSync(path.join(root, "README.marketplace.md"), out)
console.log("README.marketplace.md")
