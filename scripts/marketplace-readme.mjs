// README for the Marketplace and the VS Code Extensions view.
//
//   node scripts/marketplace-readme.mjs    → README.marketplace.md (not committed)
//
// GitHub renders <picture> (the ASSERT logo that follows the light or dark
// theme) and alerts (> [!NOTE]); the Marketplace shows both as literal text.
// This copy drops the <picture> block and turns each alert into a plain quote
// with a bold label. Everything else stays identical to README.md.
// `vsce package --readme-path README.marketplace.md` ships it as README.md.
import fs from "node:fs"
import path from "node:path"

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..")
const src = fs.readFileSync(path.join(root, "README.md"), "utf8")

const label = { NOTE: "Note", TIP: "Tip", IMPORTANT: "Important", WARNING: "Warning", CAUTION: "Caution" }
const out = src
  .replace(/<picture>[\s\S]*?<\/picture>\s*/g, "")
  .replace(/^> \[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\r?\n> /gm, (_, k) => `> **${label[k]}:** `)

if (/<picture|<source|^> \[!/m.test(out)) throw new Error("unhandled GitHub-only markup in README.md")
fs.writeFileSync(path.join(root, "README.marketplace.md"), out)
console.log("README.marketplace.md")
