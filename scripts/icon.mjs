// Renders media/icon.svg to media/icon.png (the extension icon must be PNG).
//   node scripts/icon.mjs
import fs from "node:fs"
import { Resvg } from "@resvg/resvg-js"

const svg = fs.readFileSync("media/icon.svg", "utf8")
for (const [file, size] of [["media/icon.png", 256]]) {
  const png = new Resvg(svg, { fitTo: { mode: "width", value: size } }).render().asPng()
  fs.writeFileSync(file, png)
  console.log(`${file} ${size}x${size} ${png.length} bytes`)
}
// Preview of the 16px tab icon, for checking legibility at small size (not shipped).
const tab = fs.readFileSync("gui/public/icon.svg", "utf8")
fs.writeFileSync("scripts/.icon-16.png", new Resvg(tab, { fitTo: { mode: "width", value: 16 } }).render().asPng())
fs.writeFileSync("scripts/.icon-32.png", new Resvg(tab, { fitTo: { mode: "width", value: 32 } }).render().asPng())
