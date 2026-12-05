// Localization checks (run in CI):
//
// 1. Regenerates l10n/bundle.l10n.json, the English source bundle, from
//    - gui/i18n/en.ts (webview ids → English text)
//    - vscode.l10n.t("...") calls in src/ (extension runtime strings)
//    - this.t("...") / t("...") calls in src/ (reducer and distillation strings)
//    With --check, fails instead if the committed file is out of date.
// 2. Validates every l10n/bundle.l10n.<lang>.json and package.nls.<lang>.json:
//    unknown keys and placeholder mismatches fail; missing keys are reported.
// 3. English-only source: fails if Greek or Cyrillic text appears in src/,
//    gui/ or the English manifest strings (translations belong in l10n/).
//
//   node scripts/check-l10n.mjs           # regenerate + validate
//   node scripts/check-l10n.mjs --check   # validate only (CI)
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..")
const checkOnly = process.argv.includes("--check")
const errors = []
const warnings = []

// ── 1. source bundle ─────────────────────────────────────────────────────
const { en } = await import(pathToFileURL(path.join(root, "gui/i18n/en.ts")).href)

const walk = (dir, exts) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) return e.name === "node_modules" ? [] : walk(p, exts)
    return exts.some((x) => p.endsWith(x)) ? [p] : []
  })

const runtime = new Set()
// vscode.l10n.t("…"), this.t("…"), and t("…") with an injected Translate
const callRe = /(?:\bl10n\.t|\bthis\.t|(?<![\w.])t)\(\s*"((?:[^"\\]|\\.)*)"/g
for (const f of walk(path.join(root, "src"), [".ts"])) {
  const src = fs.readFileSync(f, "utf8")
  for (const m of src.matchAll(callRe)) runtime.add(JSON.parse(`"${m[1]}"`))
}

const bundle = {}
for (const [id, text] of Object.entries(en)) bundle[id] = text
for (const s of [...runtime].sort()) bundle[s] = s
const bundleText = JSON.stringify(bundle, null, 2) + "\n"
const bundlePath = path.join(root, "l10n", "bundle.l10n.json")
// Line endings do not count: Windows checkouts may turn LF into CRLF.
const current = fs.existsSync(bundlePath) ? fs.readFileSync(bundlePath, "utf8").replace(/\r\n/g, "\n") : ""
if (current !== bundleText) {
  if (checkOnly) errors.push("l10n/bundle.l10n.json is out of date: run `npm run l10n`")
  else {
    fs.mkdirSync(path.dirname(bundlePath), { recursive: true })
    fs.writeFileSync(bundlePath, bundleText)
    console.log("updated l10n/bundle.l10n.json")
  }
}

// ── 2. translations ──────────────────────────────────────────────────────
const placeholders = (s) => [...String(s).matchAll(/\{(\d+)\}/g)].map((m) => m[1]).sort().join(",")
const pluralBase = (k) => k.replace(/\.(zero|one|two|few|many|other)$/, "")
const pluralBases = new Set(Object.keys(en).filter((k) => /\.(one|other)$/.test(k)).map(pluralBase))

function validate(file, source, { plurals }) {
  const tr = JSON.parse(fs.readFileSync(file, "utf8"))
  const rel = path.relative(root, file)
  for (const [k, v] of Object.entries(tr)) {
    const msg = typeof v === "string" ? v : v?.message
    const isExtraPlural = plurals && pluralBases.has(pluralBase(k)) && !(k in source)
    if (!(k in source) && !isExtraPlural) {
      errors.push(`${rel}: unknown key "${k}"`)
      continue
    }
    const ref = source[k] ?? source[`${pluralBase(k)}.other`]
    if (typeof msg !== "string") errors.push(`${rel}: "${k}" is not a string`)
    else if (placeholders(msg) !== placeholders(ref)) errors.push(`${rel}: "${k}" placeholders {${placeholders(msg)}} differ from source {${placeholders(ref)}}`)
  }
  const missing = Object.keys(source).filter((k) => !(k in tr))
  if (missing.length) warnings.push(`${rel}: ${missing.length} untranslated (English is used)`)
}

for (const f of fs.readdirSync(path.join(root, "l10n"))) {
  if (/^bundle\.l10n\.[^.]+\.json$/.test(f)) validate(path.join(root, "l10n", f), bundle, { plurals: true })
}
const nls = JSON.parse(fs.readFileSync(path.join(root, "package.nls.json"), "utf8"))
for (const f of fs.readdirSync(root)) {
  if (/^package\.nls\.[^.]+\.json$/.test(f)) validate(path.join(root, f), nls, { plurals: false })
}
// Every %key% in package.json must exist in package.nls.json
const manifest = fs.readFileSync(path.join(root, "package.json"), "utf8")
for (const m of manifest.matchAll(/"%([^%"]+)%"/g)) if (!(m[1] in nls)) errors.push(`package.json: %${m[1]}% missing from package.nls.json`)

// ── 3. English-only source ───────────────────────────────────────────────
const NON_ENGLISH = /[Ͱ-Ͽἀ-῿Ѐ-ӿ]/
const sources = [...walk(path.join(root, "src"), [".ts"]), ...walk(path.join(root, "gui"), [".ts", ".tsx", ".html"]), path.join(root, "package.nls.json"), path.join(root, "package.json")]
for (const f of sources) {
  fs.readFileSync(f, "utf8")
    .split(/\r?\n/)
    .forEach((line, i) => {
      if (NON_ENGLISH.test(line)) errors.push(`${path.relative(root, f)}:${i + 1}: non-English text in source (move it to l10n/)`)
    })
}

for (const w of warnings) console.warn(`warning: ${w}`)
for (const e of errors) console.error(`error: ${e}`)
if (errors.length) process.exit(1)
console.log(`l10n ok: ${Object.keys(en).length} webview strings, ${runtime.size} extension strings`)
