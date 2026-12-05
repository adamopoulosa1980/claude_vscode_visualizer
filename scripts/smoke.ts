// Smoke test against the real log folder: lists sessions and loads the
// largest one, reporting timing and state size. Prints no conversation text.
//   npx esbuild scripts/smoke.ts --bundle --platform=node --outfile=scripts/.smoke.js && node scripts/.smoke.js
import os from "node:os"
import path from "node:path"
import { SessionStore } from "../src/watcher"

const root = process.argv[2] ?? path.join(os.homedir(), ".claude", "projects")
const store = new SessionStore(root, { onSessions() {}, onState() {}, log: console.error })

async function main() {
  let t = Date.now()
  await store.start()
  const list = store.list()
  console.log(`listed ${list.length} sessions in ${Date.now() - t} ms`)
  const fs = await import("node:fs")
  const bySize = [...list].sort((a, b) => fs.statSync(b.file).size - fs.statSync(a.file).size)
  for (const s of [bySize[0], list[0]]) {
    if (!s) continue
    t = Date.now()
    await store.select(s.id)
    const snap = store.snapshot()!
    const json = JSON.stringify(snap)
    console.log(
      `${s.id.slice(0, 8)} size=${(fs.statSync(s.file).size / 1e6).toFixed(1)}MB load=${Date.now() - t}ms ` +
        `nodes=${Object.keys(snap.nodes).length} agents=${Object.keys(snap.agents).length} thoughts=${snap.thoughts.length} ` +
        `tokens=${snap.totalTokensIn}/${snap.totalTokensOut} running=${snap.executionStarted && !snap.executionEnded} ` +
        `stateJSON=${(json.length / 1024).toFixed(0)}KB heap=${(process.memoryUsage().heapUsed / 1e6).toFixed(0)}MB`,
    )
  }
  store.dispose()
}
void main()
