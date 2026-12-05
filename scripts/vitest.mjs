// Starts vitest from a working folder with an upper-case drive letter.
//
// On Windows, when the working folder starts with a lower-case drive letter
// ("c:\…", as Git Bash and some terminals report it), vitest 5 loads its
// runner twice under two module ids ("c:" and "C:") and every suite fails
// with "Cannot read properties of undefined (reading 'config')". The fix has
// to happen before vitest starts, so `npm test` goes through this script.
//
//   node scripts/vitest.mjs [vitest args]   (default: run)
import { spawnSync } from "node:child_process"
import path from "node:path"

let cwd = process.cwd()
if (process.platform === "win32" && /^[a-z]:/.test(cwd)) cwd = cwd[0].toUpperCase() + cwd.slice(1)

const bin = path.join(cwd, "node_modules", "vitest", "vitest.mjs")
const args = process.argv.slice(2)
const r = spawnSync(process.execPath, [bin, ...(args.length ? args : ["run"])], { cwd, stdio: "inherit" })
process.exit(r.status ?? 1)
