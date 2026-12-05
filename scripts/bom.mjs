// Bills of materials for one version of the extension.
//
//   node scripts/bom.mjs [outDir]      (default: sbom/<version>)
//
// Writes:
//   sbom.cdx.json        CycloneDX 1.6 SBOM of what ships in the .vsix
//                        (runtime dependencies bundled into dist/)
//   sbom-build.cdx.json  CycloneDX 1.6 SBOM of the full build toolchain (dev deps)
//   cbom.cdx.json        CycloneDX 1.6 CBOM: cryptographic assets used by the
//                        extension's own code and by the shipped bundles, with
//                        evidence (file and line) for each use
//
// The CBOM is produced by a static scan for crypto API calls (node:crypto,
// WebCrypto, CSPRNG, TLS). Run `npm run build` first so dist/ is current.
import { execFileSync } from "node:child_process"
import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..")
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"))
const outDir = path.resolve(process.argv[2] ?? path.join(root, "sbom", pkg.version))
fs.mkdirSync(outDir, { recursive: true })

// ── SBOMs (official CycloneDX generator) ─────────────────────────────────
const cyclonedx = path.join(root, "node_modules", "@cyclonedx", "cyclonedx-npm", "bin", "cyclonedx-npm-cli.js")
// The build SBOM tolerates npm-ls problems: @types/node is pinned to the Node of
// the oldest supported VS Code (20), below the optional peer range vitest
// declares, which npm ls reports as "invalid". The shipped SBOM stays strict.
const sbom = (file, omitDev) =>
  execFileSync(
    process.execPath,
    [cyclonedx, "--spec-version", "1.6", "--output-format", "JSON", "--output-reproducible", ...(omitDev ? ["--omit", "dev"] : ["--ignore-npm-errors"]), "--output-file", path.join(outDir, file), path.join(root, "package.json")],
    { stdio: ["ignore", "ignore", "inherit"], cwd: root },
  )
sbom("sbom.cdx.json", true)
sbom("sbom-build.cdx.json", false)

// ── CBOM ─────────────────────────────────────────────────────────────────
const walk = (dir, exts) =>
  !fs.existsSync(dir)
    ? []
    : fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const p = path.join(dir, e.name)
        if (e.isDirectory()) return e.name === "node_modules" ? [] : walk(p, exts)
        return exts.some((x) => p.endsWith(x)) && !p.endsWith(".map") ? [p] : []
      })

const algo = (primitive, functions, extra = {}) => ({ assetType: "algorithm", algorithmProperties: { primitive, executionEnvironment: "software-plain-ram", implementationPlatform: "generic", cryptoFunctions: functions, ...extra } })

// Each rule: regex over source text → asset (name, cryptoProperties). A
// capture group, if any, names the algorithm.
const RULES = [
  // `\)?` also matches bundler output such as `(0, import_crypto.randomBytes)(16)`.
  { re: /\brandomBytes\)?\s*\(/g, name: () => "CSPRNG (node:crypto randomBytes)", props: () => algo("drbg", ["generate"]) },
  { re: /\brandomUUID\)?\s*\(/g, name: () => "CSPRNG (randomUUID, UUIDv4)", props: () => algo("drbg", ["generate"]) },
  { re: /\bgetRandomValues\)?\s*\(/g, name: () => "CSPRNG (WebCrypto getRandomValues)", props: () => algo("drbg", ["generate"]) },
  { re: /\bcreateHash\s*\(\s*["'`]([\w-]+)["'`]/g, name: (m) => m[1].toUpperCase(), props: () => algo("hash", ["digest"]) },
  { re: /\bcreateHmac\s*\(\s*["'`]([\w-]+)["'`]/g, name: (m) => `HMAC-${m[1].toUpperCase()}`, props: () => algo("mac", ["tag"]) },
  { re: /\bcreate(?:De)?[Cc]ipheriv\s*\(\s*["'`]([\w-]+)["'`]/g, name: (m) => m[1].toUpperCase(), props: (m) => algo(/gcm|ccm|poly1305/i.test(m[1]) ? "ae" : "block-cipher", ["encrypt", "decrypt"]) },
  { re: /\b(?:createSign|createVerify)\s*\(\s*["'`]([\w-]+)["'`]/g, name: (m) => m[1].toUpperCase(), props: () => algo("signature", ["sign", "verify"]) },
  { re: /\b(pbkdf2|scrypt|hkdf)(?:Sync)?\s*\(/g, name: (m) => m[1].toUpperCase(), props: () => algo("kdf", ["keyderive"]) },
  { re: /\bgenerateKeyPair(?:Sync)?\s*\(\s*["'`]([\w-]+)["'`]/g, name: (m) => m[1].toUpperCase(), props: () => algo("pke", ["keygen"]) },
  { re: /\bsubtle\.(digest|encrypt|decrypt|sign|verify|deriveKey|deriveBits|generateKey|importKey)\s*\(\s*(?:\{\s*name\s*:\s*)?["'`]([\w-]+)["'`]/g, name: (m) => m[2].toUpperCase(), props: (m) => algo(m[1] === "digest" ? "hash" : "other", [m[1].toLowerCase()]) },
  { re: /\bfrom\s+["'](?:node:)?(tls|https)["']|require\(["'](?:node:)?(tls|https)["']\)/g, name: () => "TLS", props: () => ({ assetType: "protocol", protocolProperties: { type: "tls" } }) },
  // fetch() to an https:// URL negotiates TLS through the runtime (Node/undici)
  { re: /(?<![\w.])fetch\)?\s*\(/g, name: () => "TLS (HTTPS client via fetch)", props: () => ({ assetType: "protocol", protocolProperties: { type: "tls" } }) },
]

const targets = [
  ...walk(path.join(root, "src"), [".ts"]).map((f) => ({ f, scope: "first-party" })),
  ...walk(path.join(root, "gui"), [".ts", ".tsx"]).map((f) => ({ f, scope: "first-party" })),
  ...walk(path.join(root, "dist"), [".js"]).map((f) => ({ f, scope: "shipped bundle" })),
]

const assets = new Map()
for (const { f, scope } of targets) {
  const text = fs.readFileSync(f, "utf8")
  const lineAt = (i) => text.slice(0, i).split("\n").length
  for (const rule of RULES) {
    for (const m of text.matchAll(rule.re)) {
      const name = rule.name(m)
      const ref = `crypto:${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`
      let a = assets.get(ref)
      if (!a) {
        a = { type: "cryptographic-asset", "bom-ref": ref, name, cryptoProperties: rule.props(m), evidence: { occurrences: [] } }
        assets.set(ref, a)
      }
      a.evidence.occurrences.push({ location: path.relative(root, f).replace(/\\/g, "/"), line: lineAt(m.index), symbol: m[0].slice(0, 60), additionalContext: scope })
    }
  }
}

const appRef = `pkg:npm/${pkg.name}@${pkg.version}`
const cbom = {
  bomFormat: "CycloneDX",
  specVersion: "1.6",
  serialNumber: `urn:uuid:${crypto.randomUUID()}`,
  version: 1,
  metadata: {
    timestamp: new Date().toISOString(),
    tools: { components: [{ type: "application", name: "scripts/bom.mjs (static crypto scan)", version: pkg.version }] },
    component: { type: "application", "bom-ref": appRef, name: pkg.name, version: pkg.version, purl: appRef },
    properties: [
      { name: "cbom:scan:scope", value: "src/**, gui/**, dist/** (shipped bundles)" },
      { name: "cbom:scan:files", value: String(targets.length) },
    ],
  },
  components: [...assets.values()],
  dependencies: [{ ref: appRef, provides: [...assets.keys()] }],
}
fs.writeFileSync(path.join(outDir, "cbom.cdx.json"), JSON.stringify(cbom, null, 2) + "\n")

const runtime = JSON.parse(fs.readFileSync(path.join(outDir, "sbom.cdx.json"), "utf8"))
console.log(`BOMs for ${pkg.name}@${pkg.version} → ${path.relative(root, outDir) || "."}`)
console.log(`  sbom.cdx.json        ${runtime.components?.length ?? 0} shipped components`)
console.log(`  sbom-build.cdx.json  full toolchain`)
console.log(`  cbom.cdx.json        ${assets.size} cryptographic assets: ${[...assets.values()].map((a) => `${a.name} (${a.evidence.occurrences.length})`).join(", ") || "none"}`)
