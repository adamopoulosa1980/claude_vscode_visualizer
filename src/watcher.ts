// Watches ~/.claude/projects: keeps a list of session logs and follows the one
// the panel is showing (main log + subagent logs). No vscode dependency.
import fs from "node:fs"
import path from "node:path"
import { digestRun, sliceRun, type RunDigest, type SubagentLog } from "./distill"
import { findRunStart, isInside, LineTail, LOAD_RUNS, MAX_SCAN_BYTES, readSessionHead, subagentDir, subagentFileId } from "./logfiles"
import { loadSession, parseLines, SessionModel, type SubagentMeta, type Translate } from "./reducer"
import type { VizState } from "./types"

export interface SessionEntry {
  id: string
  file: string
  mtime: number
  cwd: string
  title: string
}

export interface ListedSession extends SessionEntry {
  busy: boolean
  nodes: number
}

interface Active {
  id: string
  file: string
  model: SessionModel
  main: LineTail
  subs: Map<string, LineTail>
  metaMtime: Map<string, number>
  runStart: number
}

export interface StoreOptions {
  t?: Translate
  onSessions: () => void
  onState: (sessionId: string) => void
  log?: (msg: string) => void
  /** How often to poll the active session (ms). */
  pollMs?: number
  /** How often to rescan the project folders as a fallback (ms). */
  rescanMs?: number
}

/** A session counts as busy if its log was written this recently. */
const BUSY_WINDOW_MS = 20_000
/** A running model counts as busy until its log has been quiet this long. */
const RUNNING_STALE_MS = 10 * 60_000

export class SessionStore {
  private readonly root: string
  private readonly opts: StoreOptions
  private entries = new Map<string, SessionEntry>()
  private active?: Active
  private watcher?: fs.FSWatcher
  private timers: NodeJS.Timeout[] = []
  private queue: Promise<unknown> = Promise.resolve()
  private headPending = new Set<string>()
  private disposed = false

  constructor(root: string, opts: StoreOptions) {
    this.root = root
    this.opts = opts
  }

  async start() {
    await this.rescan()
    this.watch()
    this.timers.push(setInterval(() => void this.enqueue(() => this.pump()), this.opts.pollMs ?? 1000))
    this.timers.push(
      setInterval(() => {
        if (!this.watcher) this.watch()
        void this.rescan()
      }, this.opts.rescanMs ?? 5000),
    )
  }

  dispose() {
    this.disposed = true
    this.watcher?.close()
    for (const t of this.timers) clearInterval(t)
    this.timers = []
    this.active = undefined
  }

  /** All known sessions, most recently written first. */
  list(): ListedSession[] {
    const now = Date.now()
    return [...this.entries.values()]
      .map((e) => {
        const isActive = this.active?.id === e.id
        const info = isActive ? this.active!.model.info() : undefined
        const recent = now - e.mtime < BUSY_WINDOW_MS
        const busy = info ? info.running && now - e.mtime < RUNNING_STALE_MS : recent
        return { ...e, title: e.title || info?.title || e.id, busy, nodes: info?.nodes ?? 0 }
      })
      .sort((a, b) => b.mtime - a.mtime)
  }

  get activeId(): string | undefined {
    return this.active?.id
  }

  snapshot(): VizState | undefined {
    return this.active?.model.snapshot()
  }

  /** Show a session: read its current run, then follow it. */
  select(id: string | null): Promise<void> {
    return this.enqueue(async () => {
      if ((this.active?.id ?? null) === id) return
      this.active = undefined
      if (!id) return
      const entry = this.entries.get(id)
      if (!entry) return
      this.active = await this.load(entry)
      this.opts.onState(id)
      this.opts.onSessions()
    })
  }

  // ── internals ──────────────────────────────────────────────────────────

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn, fn)
    this.queue = next.catch((e) => this.opts.log?.(`watcher: ${e instanceof Error ? e.message : String(e)}`))
    return next
  }

  private watch() {
    if (this.disposed || !fs.existsSync(this.root)) return
    try {
      this.watcher = fs.watch(this.root, { recursive: true }, (_ev, filename) => {
        if (filename) this.onFsEvent(filename.toString())
      })
      this.watcher.on("error", () => {
        this.watcher?.close()
        this.watcher = undefined
      })
    } catch (e) {
      this.opts.log?.(`watch failed, polling only: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  private onFsEvent(rel: string) {
    const parts = rel.split(/[\\/]/)
    // <project>/<session>.jsonl
    if (parts.length === 2 && parts[1].toLowerCase().endsWith(".jsonl")) {
      void this.touchEntry(path.join(this.root, rel))
    }
    const a = this.active
    if (!a) return
    const sessionDir = path.basename(a.file, ".jsonl")
    if (parts.length >= 2 && (parts[1] === `${sessionDir}.jsonl` || parts[1] === sessionDir)) {
      void this.enqueue(() => this.pump())
    }
  }

  /** Re-list the project folders (fallback for missed watch events). */
  private async rescan() {
    let dirs: fs.Dirent[]
    try {
      dirs = await fs.promises.readdir(this.root, { withFileTypes: true })
    } catch {
      if (this.entries.size) {
        this.entries.clear()
        this.opts.onSessions()
      }
      return
    }
    const seen = new Set<string>()
    for (const d of dirs) {
      if (!d.isDirectory()) continue
      let files: string[]
      try {
        files = await fs.promises.readdir(path.join(this.root, d.name))
      } catch {
        continue
      }
      for (const f of files) {
        if (!f.toLowerCase().endsWith(".jsonl")) continue
        const file = path.join(this.root, d.name, f)
        seen.add(path.basename(f, ".jsonl"))
        await this.touchEntry(file, false)
      }
    }
    let removed = false
    for (const id of [...this.entries.keys()]) {
      if (!seen.has(id)) {
        this.entries.delete(id)
        removed = true
      }
    }
    if (removed) this.opts.onSessions()
  }

  /** Refresh one list entry from disk (mtime; head metadata if it changed). */
  private async touchEntry(file: string, notify = true) {
    const id = path.basename(file, ".jsonl")
    let st: fs.Stats
    try {
      st = await fs.promises.lstat(file)
      // Symlinked logs are not followed.
      if (!st.isFile()) throw new Error("not a regular file")
    } catch {
      if (this.entries.delete(id) && notify) this.opts.onSessions()
      return
    }
    const prev = this.entries.get(id)
    if (prev && prev.mtime === st.mtimeMs) return
    const entry: SessionEntry = prev ?? { id, file, mtime: st.mtimeMs, cwd: "", title: "" }
    entry.mtime = st.mtimeMs
    this.entries.set(id, entry)
    // Head/tail metadata: at most one read in flight per file.
    if (!this.headPending.has(file) && (!prev || !entry.title || !entry.cwd || Date.now() - (prev?.mtime ?? 0) > 5000)) {
      this.headPending.add(file)
      try {
        const head = await readSessionHead(file)
        if (head.cwd) entry.cwd = head.cwd
        if (head.title) entry.title = head.title
      } finally {
        this.headPending.delete(file)
      }
    }
    this.opts.onSessions()
  }

  private async load(entry: SessionEntry): Promise<Active> {
    // Load the last few prompts of the session, not the whole (possibly huge) log.
    const size = (await fs.promises.stat(entry.file).catch(() => undefined))?.size ?? 0
    const runStart = await findRunStart(entry.file).catch(() => -1)
    // If the scan fails, still read at most MAX_SCAN_BYTES from the end.
    const main = runStart >= 0 ? new LineTail(entry.file, runStart) : LineTail.fromTail(entry.file, size, MAX_SCAN_BYTES)
    const mainLines = parseLines((await main.readAll()).join("\n"))
    const firstTs = mainLines.find((l) => typeof l.timestamp === "string")?.timestamp
    const sinceMs = firstTs ? Date.parse(firstTs) : 0

    const subs = new Map<string, LineTail>()
    const metaMtime = new Map<string, number>()
    const subData: { agentId: string; lines: any[]; meta?: SubagentMeta }[] = []
    const dir = subagentDir(entry.file)
    for (const name of await readdirSafe(dir)) {
      const f = subagentFileId(name)
      if (!f || f.kind !== "log") continue
      const file = path.join(dir, name)
      const st = await fs.promises.lstat(file).catch(() => undefined)
      if (!st?.isFile()) continue
      // Subagent logs are read from at most MAX_SCAN_BYTES before their end.
      const tail = LineTail.fromTail(file, st.size, MAX_SCAN_BYTES)
      subs.set(f.id, tail)
      // Logs last written before this run began can't belong to it.
      if (st.mtimeMs < sinceMs - 1000) {
        tail.offset = st.size
        continue
      }
      const { meta, mtime } = await readMeta(path.join(dir, `agent-${f.id}.meta.json`))
      if (mtime) metaMtime.set(f.id, mtime)
      subData.push({ agentId: f.id, lines: parseLines((await tail.readAll()).join("\n")), meta })
    }
    const model = loadSession(entry.id, mainLines, subData, this.opts.t)
    if (!entry.title && model.info().title !== entry.id) entry.title = model.info().title
    if (!entry.cwd) entry.cwd = model.info().directory
    return { id: entry.id, file: entry.file, model, main, subs, metaMtime, runStart }
  }

  /**
   * Digest of one run, read straight from the log (not from VizState, whose
   * old steps may be folded). `runId` omitted = the last run. Reads are
   * bounded like load(): the last LOAD_RUNS prompts, at most MAX_SCAN_BYTES.
   */
  async distill(sessionId: string | undefined, runId?: string): Promise<RunDigest | undefined> {
    // The caller picks the session (shown session or a workspace session); no global fallback.
    const entry = this.entries.get(sessionId ?? this.active?.id ?? "")
    if (!entry) return undefined
    const size = (await fs.promises.stat(entry.file).catch(() => undefined))?.size ?? 0
    const start = await findRunStart(entry.file, runId ? LOAD_RUNS : 1).catch(() => -1)
    const tail = start >= 0 ? new LineTail(entry.file, start) : LineTail.fromTail(entry.file, size, MAX_SCAN_BYTES)
    const run = sliceRun(parseLines((await tail.readAll()).join("\n")), runId)
    if (!run?.length) return undefined
    const sinceMs = run[0].timestamp ? Date.parse(run[0].timestamp) : 0
    const subs: SubagentLog[] = []
    const dir = subagentDir(entry.file)
    for (const name of await readdirSafe(dir)) {
      const f = subagentFileId(name)
      if (!f || f.kind !== "log") continue
      const file = path.join(dir, name)
      const st = await fs.promises.lstat(file).catch(() => undefined)
      if (!st?.isFile() || st.mtimeMs < sinceMs - 1000) continue
      const { meta } = await readMeta(path.join(dir, `agent-${f.id}.meta.json`))
      const lines = parseLines((await LineTail.fromTail(file, st.size, MAX_SCAN_BYTES).readAll()).join("\n"))
      subs.push({ agentId: f.id, lines, meta })
    }
    return digestRun(entry.id, run, subs)
  }

  /** Read new lines of the active session and apply them. */
  private async pump() {
    const a = this.active
    if (!a) return
    let changed = false
    for (const s of await a.main.read()) {
      const [l] = parseLines(s)
      if (l && a.model.applyMain(l)) changed = true
    }
    const dir = subagentDir(a.file)
    for (const name of await readdirSafe(dir)) {
      const f = subagentFileId(name)
      if (!f) continue
      const file = path.join(dir, name)
      if (f.kind === "meta") {
        const { meta, mtime } = await readMeta(file)
        if (meta && mtime && a.metaMtime.get(f.id) !== mtime) {
          a.metaMtime.set(f.id, mtime)
          if (a.model.setSubagentMeta(f.id, meta)) changed = true
        }
        continue
      }
      let tail = a.subs.get(f.id)
      if (!tail) {
        const st = await fs.promises.lstat(file).catch(() => undefined)
        if (!st?.isFile()) continue
        tail = LineTail.fromTail(file, st.size, MAX_SCAN_BYTES)
        a.subs.set(f.id, tail)
        // Make sure the link to the spawning tool call is known first.
        const { meta, mtime } = await readMeta(path.join(dir, `agent-${f.id}.meta.json`))
        if (meta && mtime) {
          a.metaMtime.set(f.id, mtime)
          a.model.setSubagentMeta(f.id, meta)
        }
      }
      for (const s of await tail.read()) {
        const [l] = parseLines(s)
        if (l && a.model.applySub(f.id, l)) changed = true
      }
    }
    if (this.active !== a) return
    if (changed) {
      this.opts.onState(a.id)
      this.opts.onSessions()
    }
  }
}

async function readdirSafe(dir: string): Promise<string[]> {
  try {
    return await fs.promises.readdir(dir)
  } catch {
    return []
  }
}

async function readMeta(file: string): Promise<{ meta?: SubagentMeta; mtime?: number }> {
  try {
    const st = await fs.promises.stat(file)
    const meta = JSON.parse(await fs.promises.readFile(file, "utf8"))
    return { meta: meta && typeof meta === "object" ? meta : undefined, mtime: st.mtimeMs }
  } catch {
    return {}
  }
}

/** Is a session's working folder inside one of the given folders? */
export function inWorkspace(cwd: string, folders: string[]): boolean {
  return folders.some((f) => isInside(cwd, f))
}
