// File helpers for Claude Code session logs. No vscode dependency.
import fs from "node:fs"
import path from "node:path"
import { isNewRunPrompt } from "./reducer"

const NL = 0x0a

/**
 * Follows a growing file from a byte offset and yields complete lines.
 * A partial last line is kept until its newline arrives. Splits on bytes, so
 * multi-byte UTF-8 characters are never cut in half.
 */
/** Most bytes read per call, so a burst of output never blocks for long. */
export const READ_CHUNK = 8 * 1024 * 1024
/** A single line longer than this is dropped (runaway or corrupt output). */
export const MAX_LINE = 16 * 1024 * 1024

export class LineTail {
  readonly file: string
  offset: number
  private pending: Buffer = Buffer.alloc(0)
  private reading = false
  /** Started mid-file: drop everything up to the first newline. */
  private skipPartial: boolean
  /** Discarding an over-long line until its newline arrives. */
  private discarding = false

  constructor(file: string, offset = 0) {
    this.file = file
    this.offset = offset
    this.skipPartial = false
  }

  /** Follow a file starting at most `maxBytes` before its end. */
  static fromTail(file: string, size: number, maxBytes: number): LineTail {
    const t = new LineTail(file, Math.max(0, size - maxBytes))
    t.skipPartial = t.offset > 0
    return t
  }

  /** Read until caught up with the end of the file (in READ_CHUNK steps). */
  async readAll(): Promise<string[]> {
    const out: string[] = []
    for (;;) {
      const before = this.offset
      const lines = await this.read()
      for (const l of lines) out.push(l)
      if (this.offset === before) return out
    }
  }

  /** Read what was appended since the last call (at most READ_CHUNK bytes). */
  async read(): Promise<string[]> {
    if (this.reading) return []
    this.reading = true
    try {
      let size: number
      try {
        size = (await fs.promises.stat(this.file)).size
      } catch {
        return []
      }
      if (size < this.offset) {
        // Truncated or replaced: start over.
        this.offset = 0
        this.pending = Buffer.alloc(0)
      }
      if (size === this.offset) return []
      const fh = await fs.promises.open(this.file, "r")
      try {
        const len = Math.min(size - this.offset, READ_CHUNK)
        const buf = Buffer.alloc(len)
        const { bytesRead } = await fh.read(buf, 0, len, this.offset)
        this.offset += bytesRead
        return this.split(buf.subarray(0, bytesRead))
      } finally {
        await fh.close()
      }
    } finally {
      this.reading = false
    }
  }

  private split(chunk: Buffer): string[] {
    const data = this.pending.length ? Buffer.concat([this.pending, chunk]) : chunk
    const out: string[] = []
    let start = 0
    let i = data.indexOf(NL)
    while (i !== -1) {
      if (this.skipPartial || this.discarding) {
        this.skipPartial = false
        this.discarding = false
      } else if (i > start) out.push(data.toString("utf8", start, i))
      start = i + 1
      i = data.indexOf(NL, start)
    }
    const rest = data.length - start
    if (rest > MAX_LINE || ((this.skipPartial || this.discarding) && rest > 0)) {
      // Over-long line (or the head of a line we're skipping): drop what we have
      // and keep dropping until its newline arrives.
      if (!this.skipPartial) this.discarding = true
      this.pending = Buffer.alloc(0)
    } else this.pending = Buffer.from(data.subarray(start))
    return out
  }
}

/** Default cap for how far back the load goes. */
export const MAX_SCAN_BYTES = 32 * 1024 * 1024
/** Default number of recent prompts to load when a session is opened. */
export const LOAD_RUNS = 20

/**
 * Byte offset of the `runs`-th last human prompt, found by reading backwards.
 * Large logs are only read from there on (the reducer keeps a rolling window
 * of steps anyway). Stops after `maxBytes` and returns the line boundary it
 * reached; returns 0 if the file has fewer prompts.
 */
export async function findRunStart(file: string, runs = LOAD_RUNS, maxBytes = MAX_SCAN_BYTES, chunkSize = 1 << 20): Promise<number> {
  let found = 0
  const fh = await fs.promises.open(file, "r")
  try {
    const size = (await fh.stat()).size
    let end = size
    let carry: Buffer = Buffer.alloc(0) // bytes after the first newline of the previous chunk
    let lastBoundary = size
    while (end > 0 && size - end < maxBytes) {
      const start = Math.max(0, end - chunkSize)
      const buf = Buffer.alloc(end - start)
      await fh.read(buf, 0, buf.length, start)
      const data = carry.length ? Buffer.concat([buf, carry]) : buf
      // Walk lines from the end of `data` backwards.
      let lineEnd = data.length
      for (let i = data.length - 1; i >= -1; i--) {
        if (i === -1 && start > 0) {
          // The first line of this chunk may be partial: keep it for the next round.
          carry = Buffer.from(data.subarray(0, lineEnd))
          break
        }
        if (i === -1 || data[i] === NL) {
          const lineStart = i + 1
          if (lineEnd > lineStart && looksLikePrompt(data, lineStart, lineEnd)) {
            try {
              if (isNewRunPrompt(JSON.parse(data.toString("utf8", lineStart, lineEnd))) && ++found >= runs) return start + lineStart
            } catch {
              // not a complete JSON line
            }
          }
          lastBoundary = start + lineStart
          lineEnd = i
        }
      }
      end = start
    }
    return end === 0 ? 0 : lastBoundary
  } finally {
    await fh.close()
  }
}

const USER_TAG = Buffer.from('"type":"user"')
const RESULT_TAG = Buffer.from('"tool_result"')
/** Cheap pre-filter before JSON.parse: a user line that holds no tool result. */
function looksLikePrompt(data: Buffer, start: number, end: number): boolean {
  const within = (tag: Buffer) => {
    const i = data.indexOf(tag, start)
    return i >= 0 && i + tag.length <= end
  }
  return within(USER_TAG) && !within(RESULT_TAG)
}

export interface SessionHead {
  cwd: string
  title: string
}

/**
 * Cheap metadata for the session list: cwd from the first lines, the latest
 * `ai-title` (or first prompt) from the head and tail of the file.
 */
export async function readSessionHead(file: string, bytes = 256 * 1024): Promise<SessionHead> {
  const out: SessionHead = { cwd: "", title: "" }
  let fh: fs.promises.FileHandle | undefined
  try {
    fh = await fs.promises.open(file, "r")
    const size = (await fh.stat()).size
    const read = async (pos: number, len: number) => {
      const buf = Buffer.alloc(len)
      const { bytesRead } = await fh!.read(buf, 0, len, pos)
      return buf.toString("utf8", 0, bytesRead)
    }
    const head = await read(0, Math.min(bytes, size))
    const tail = size > bytes ? await read(size - bytes, bytes) : ""
    let promptTitle = ""
    const scan = (text: string) => {
      for (const s of text.split(/\r?\n/)) {
        if (!s.startsWith("{")) continue
        let o: any
        try {
          o = JSON.parse(s)
        } catch {
          continue
        }
        if (!out.cwd && typeof o.cwd === "string") out.cwd = o.cwd
        if (o.type === "ai-title" && typeof o.aiTitle === "string" && o.aiTitle.trim()) out.title = o.aiTitle.trim()
        if (!promptTitle && isNewRunPrompt(o)) {
          const c = o.message?.content
          const text = typeof c === "string" ? c : Array.isArray(c) ? (c.find((b: any) => b?.type === "text" && !/^</.test(b.text))?.text ?? "") : ""
          promptTitle = text.replace(/\s+/g, " ").trim().slice(0, 60)
        }
      }
    }
    scan(head)
    if (tail) scan(tail)
    if (!out.title) out.title = promptTitle
  } catch {
    // unreadable: leave empty
  } finally {
    await fh?.close()
  }
  return out
}

/** `<dir>/<session>/subagents` for a session log path. */
export const subagentDir = (sessionFile: string) => path.join(sessionFile.replace(/\.jsonl$/i, ""), "subagents")

/** Parse `agent-<id>.jsonl` / `agent-<id>.meta.json`. */
export function subagentFileId(name: string): { id: string; kind: "log" | "meta" } | undefined {
  const m = /^agent-(.+?)(\.meta\.json|\.jsonl)$/i.exec(name)
  if (!m) return undefined
  return { id: m[1], kind: m[2].toLowerCase() === ".jsonl" ? "log" : "meta" }
}

/** Is `child` the same as or inside `parent`? Case-insensitive on Windows. */
export function isInside(child: string, parent: string): boolean {
  if (!child || !parent) return false
  const norm = (p: string) => {
    let r = path.resolve(p)
    if (process.platform === "win32") r = r.toLowerCase()
    return r.replace(/[\\/]+$/, "")
  }
  const c = norm(child)
  const p = norm(parent)
  return c === p || c.startsWith(p + path.sep)
}
