// Distillation level 2: generalize a run skeleton (from distill.ts) into a
// reusable plan with an LLM. Two providers:
//
// - "claude": the local Claude Code CLI (`claude -p`), no tools, no session
//   persistence, run from the temp folder. Data goes where the user's Claude
//   Code conversations already go.
// - "custom": any OpenAI-compatible chat-completions endpoint (base URL, model,
//   API key). HTTPS is required except for localhost.
//
// Only the redacted skeleton is ever sent, never the raw log, and only after
// the user consents (see generalizeView.ts). No vscode dependency.
import { spawn } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

export const GENERALIZE_INSTRUCTIONS = `You turn the record of one AI coding-agent run into a reusable plan that
another agent can follow for a similar task.

The input is a Markdown skeleton extracted from a session log: the prompt,
the outcome, phases of tool calls, pitfalls (failed calls and what came next),
files, commands, subagents and the agent's notes. The agent's private
reasoning is not available; infer intent only from its actions and notes.

Write a Markdown document with exactly these sections:

# <short imperative title of the task type>
## When to use
## Inputs
(the parameters a new task of this kind needs, e.g. target files, names)
## Steps
(numbered; each step states its intent, then the concrete action)
## Decision points
## Pitfalls
(what went wrong in this run and how to avoid it)
## Verification
(how to check the result; reuse the commands that verified this run)

Rules:
- Generalize: replace project-specific names, paths and values with
  placeholders such as <source-file> unless they are essential to the method.
- If the record lists skills used, name the skill to invoke in the step where
  it was used (for example: "invoke the \`docs\` skill"), instead of repeating
  what the skill itself does.
- Do not invent steps, tools or results that the record does not support.
  If something is unclear, say so briefly.
- Keep it concise: at most about 60 lines.
- Never include secrets. Values shown as <redacted> stay redacted.
- Write in English. Output only the Markdown document, without code fences
  around it.`

/**
 * The instructions go in the user message: some OpenAI-compatible services
 * (agent platforms) replace or outrank the caller's system message with their
 * own, but always act on the user message.
 */
export function buildPrompt(skeleton: string): { system: string; user: string } {
  return {
    system: "You write concise, reusable Markdown plans for AI coding agents.",
    user: `${GENERALIZE_INSTRUCTIONS}\n\nHere is the run skeleton:\n\n<run-skeleton>\n${skeleton}\n</run-skeleton>`,
  }
}

/**
 * Clean the model's answer: remove a ```markdown fence wrapped around the
 * whole answer, and turn remote images into plain links so a Markdown preview
 * never loads anything (a prompt-injected log could otherwise plant a beacon).
 */
export function stripFences(s: string): string {
  const m = /^\s*```(?:markdown|md)?\s*\n([\s\S]*?)\n```\s*$/i.exec(s)
  const body = (m ? m[1] : s).trim()
  return body.replace(/!\[([^\]]*)\]\(\s*<?(?:https?:|\/\/|data:)[^)]*\)/gi, (_x, alt: string) => `[${alt || "image"}: removed]`) + "\n"
}

/** Make untrusted text safe to show in a VS Code notification (no links, short). */
export function plainDetail(s: string): string {
  return s
    .replace(/[\[\]()<>`]/g, " ")
    .replace(/\bcommand:/gi, "command ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200)
}

// ── custom: OpenAI-compatible endpoint ────────────────────────────────────

export interface Endpoint {
  /** Normalized base URL without trailing slash, e.g. https://host/v1 */
  base: string
  host: string
  local: boolean
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"])

/**
 * Validate a user-configured base URL. HTTPS is required unless the host is
 * the local machine; credentials in the URL are rejected (use the API key).
 */
export function parseEndpoint(baseUrl: string): Endpoint {
  let u: URL
  try {
    u = new URL(baseUrl.trim())
  } catch {
    throw new GeneralizeError("invalid-url")
  }
  const local = LOCAL_HOSTS.has(u.hostname)
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) throw new GeneralizeError("insecure-url")
  if (u.username || u.password) throw new GeneralizeError("credentials-in-url")
  u.hash = ""
  u.search = ""
  return { base: u.toString().replace(/\/+$/, ""), host: u.host, local }
}

export class GeneralizeError extends Error {
  readonly code: string
  readonly detail?: string
  constructor(code: string, detail?: string) {
    super(detail ? `${code}: ${detail}` : code)
    this.code = code
    this.detail = detail
  }
}

const MAX_RESPONSE = 2 * 1024 * 1024

export interface ChatOptions {
  baseUrl: string
  model: string
  apiKey?: string
  system: string
  user: string
  signal?: AbortSignal
  timeoutMs?: number
  fetchImpl?: typeof fetch
}

export async function chatCompletion(o: ChatOptions): Promise<string> {
  const ep = parseEndpoint(o.baseUrl)
  if (!o.model.trim()) throw new GeneralizeError("no-model")
  const timeout = AbortSignal.timeout(o.timeoutMs ?? 120_000)
  const signal = o.signal ? AbortSignal.any([o.signal, timeout]) : timeout
  let res: Response
  try {
    res = await (o.fetchImpl ?? fetch)(`${ep.base}/chat/completions`, {
      method: "POST",
      signal,
      redirect: "error", // never follow a redirect elsewhere with the key
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        ...(o.apiKey ? { Authorization: `Bearer ${o.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: o.model.trim(),
        temperature: 0.2,
        messages: [
          { role: "system", content: o.system },
          { role: "user", content: o.user },
        ],
      }),
    })
  } catch (e) {
    if (o.signal?.aborted) throw new GeneralizeError("cancelled")
    if (timeout.aborted) throw new GeneralizeError("timeout")
    // Never pass the raw message on: some fetch errors echo header values.
    throw new GeneralizeError("network", networkCode(e))
  }
  let text: string
  try {
    text = await readCapped(res, MAX_RESPONSE)
  } catch (e) {
    if (e instanceof GeneralizeError) throw e
    if (o.signal?.aborted) throw new GeneralizeError("cancelled")
    if (timeout.aborted) throw new GeneralizeError("timeout")
    throw new GeneralizeError("network", networkCode(e))
  }
  if (!res.ok) throw new GeneralizeError(`http-${res.status}`, plainDetail(text))
  let body: any
  try {
    body = JSON.parse(text)
  } catch {
    throw new GeneralizeError("bad-response", "not JSON")
  }
  const content = body?.choices?.[0]?.message?.content
  if (typeof content !== "string" || !content.trim()) throw new GeneralizeError("bad-response", "no choices[0].message.content")
  return stripFences(content)
}

/** Read a response body, refusing more than `max` bytes (checked while streaming). */
async function readCapped(res: Response, max: number): Promise<string> {
  const declared = Number(res.headers.get("content-length") ?? NaN)
  if (Number.isFinite(declared) && declared > max) throw new GeneralizeError("response-too-large")
  if (!res.body) return ""
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let size = 0
  let out = ""
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > max) {
      await reader.cancel().catch(() => {})
      throw new GeneralizeError("response-too-large")
    }
    out += decoder.decode(value, { stream: true })
  }
  return out + decoder.decode()
}

/** A short, safe description of a fetch failure (error codes only). */
function networkCode(e: unknown): string {
  const cause = (e as { cause?: { code?: unknown } })?.cause
  const code = typeof cause?.code === "string" ? cause.code : undefined
  return code ?? (e instanceof Error ? e.name : "error")
}

// ── claude: local Claude Code CLI ─────────────────────────────────────────

/**
 * Find the Claude Code CLI: the native binary bundled with the newest
 * installed Claude Code VS Code extension, else `claude` resolved on the PATH
 * to an absolute path (never a bare name, so nothing in the working folder
 * can be picked up instead). Returns "" if none is found.
 */
export function findClaudeCli(home = os.homedir(), platform = process.platform, envPath = process.env.PATH ?? ""): string {
  const exe = platform === "win32" ? "claude.exe" : "claude"
  for (const root of [path.join(home, ".vscode", "extensions"), path.join(home, ".vscode-insiders", "extensions")]) {
    let dirs: string[] = []
    try {
      dirs = fs.readdirSync(root).filter((d) => /^anthropic\.claude-code-\d/.test(d))
    } catch {
      continue
    }
    dirs.sort((a, b) => compareVersions(versionOf(b), versionOf(a)))
    for (const d of dirs) {
      const p = path.join(root, d, "resources", "native-binary", exe)
      if (fs.existsSync(p)) return p
    }
  }
  const names = platform === "win32" ? ["claude.exe", "claude.cmd"] : ["claude"]
  for (const dir of envPath.split(path.delimiter)) {
    if (!dir || !path.isAbsolute(dir)) continue
    for (const n of names) {
      const p = path.join(dir, n)
      if (fs.existsSync(p)) return p
    }
  }
  return ""
}

/** Model names for --model: letters, digits and . _ : - [ ] only. */
export const isSafeModelName = (m: string) => /^[\w.:\[\]-]{1,100}$/.test(m)

const versionOf = (dir: string) => /-(\d+(?:\.\d+)*)/.exec(dir)?.[1] ?? "0"
function compareVersions(a: string, b: string): number {
  const x = a.split(".").map(Number)
  const y = b.split(".").map(Number)
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0)
    if (d) return d
  }
  return 0
}

export interface ClaudeOptions {
  cliPath: string
  model?: string
  system: string
  user: string
  signal?: AbortSignal
  timeoutMs?: number
}

/** Arguments for a text-only, tool-less, non-persisted `claude -p` run. */
export function claudeArgs(model?: string): string[] {
  const args = ["-p", "--output-format", "text", "--no-session-persistence", "--tools", "", "--strict-mcp-config", "--setting-sources", "user"]
  const m = model?.trim()
  if (m) {
    if (!isSafeModelName(m)) throw new GeneralizeError("invalid-model")
    args.push("--model", m)
  }
  return args
}

export function runClaude(o: ClaudeOptions): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!o.cliPath || !path.isAbsolute(o.cliPath)) return reject(new GeneralizeError("cli-not-found"))
    let args: string[]
    try {
      args = claudeArgs(o.model)
    } catch (e) {
      return reject(e)
    }
    // Batch files (npm shims) need cmd.exe on Windows; the native binary doesn't.
    // For cmd.exe every argument is quoted (all of them are fixed or validated).
    const viaShell = process.platform === "win32" && /\.(cmd|bat)$/i.test(o.cliPath)
    const command = viaShell ? `"${o.cliPath}"` : o.cliPath
    if (viaShell) args = args.map((a) => `"${a}"`)
    // A fresh private folder as cwd: no project CLAUDE.md, hooks or settings,
    // and nothing planted in a shared temp folder can interfere.
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "aviz-claude-"))
    const cleanup = () => fs.rm(cwd, { recursive: true, force: true }, () => {})
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(command, args, { cwd, shell: viaShell, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] })
    } catch (e) {
      cleanup()
      return reject(new GeneralizeError("cli-not-found", e instanceof Error ? e.name : undefined))
    }
    let out = ""
    let err = ""
    let done = false
    const finish = (fn: () => void) => {
      if (done) return
      done = true
      clearTimeout(timer)
      o.signal?.removeEventListener("abort", onAbort)
      cleanup()
      fn()
    }
    const onAbort = () => {
      child.kill()
      finish(() => reject(new GeneralizeError("cancelled")))
    }
    const timer = setTimeout(() => {
      child.kill()
      finish(() => reject(new GeneralizeError("timeout")))
    }, o.timeoutMs ?? 180_000)
    o.signal?.addEventListener("abort", onAbort)
    child.stdout!.setEncoding("utf8").on("data", (d: string) => {
      out += d
      if (out.length > MAX_RESPONSE) {
        child.kill()
        finish(() => reject(new GeneralizeError("response-too-large")))
      }
    })
    child.stderr!.setEncoding("utf8").on("data", (d: string) => {
      if (err.length < 4000) err += d
    })
    child.on("error", (e: NodeJS.ErrnoException) =>
      finish(() => reject(new GeneralizeError(e.code === "ENOENT" ? "cli-not-found" : "cli-failed", e.code))),
    )
    child.on("close", (code) =>
      finish(() => {
        if (code === 0 && out.trim()) resolve(stripFences(out))
        else reject(new GeneralizeError("cli-failed", `exit ${code}: ${plainDetail(err)}`))
      }),
    )
    // Instructions and skeleton go through stdin: nothing sensitive on the command line.
    child.stdin!.end(`${o.system}\n\n${o.user}\n`)
  })
}
