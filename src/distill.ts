// Distillation (level 1): turns the log lines of one run (a human prompt and
// everything it triggered) into a Markdown plan skeleton that can be reused as
// input or example for other agents.
//
// Deterministic and local: no LLM, no network. Reads the raw log lines, not
// VizState (which may have folded old steps into checkpoints). Values that
// look like secrets are redacted on a best-effort basis.
//
// No vscode dependency, so it can be unit-tested.
import { classify, type PhaseKind } from "./classify"
import { isNewRunPrompt, promptText, runIdOf, type Translate } from "./reducer"

export { classify, type PhaseKind }

type Line = Record<string, any>


export interface ToolCall {
  id: string
  name: string
  kind: PhaseKind
  /** Short, redacted description of the call target (file, command, pattern…) */
  target: string
  startedAt: number
  endedAt?: number
  failed: boolean
  error?: string
  agent: string
}

export interface Phase {
  kind: PhaseKind
  calls: ToolCall[]
  startedAt: number
  endedAt: number
}

export interface Pitfall {
  call: ToolCall
  recovery?: ToolCall
}

export interface SubagentDigest {
  id: string
  type: string
  description: string
  toolCalls: number
  failed: number
  durationMs?: number
}

export interface RunDigest {
  sessionId: string
  runId: string
  cwd: string
  model?: string
  prompt: string
  outcome: string
  notes: string[]
  startedAt: number
  endedAt: number
  steps: number
  tokensIn: number
  tokensOut: number
  calls: ToolCall[]
  phases: Phase[]
  pitfalls: Pitfall[]
  filesChanged: string[]
  filesRead: string[]
  commands: string[]
  subagents: SubagentDigest[]
  /** Skills invoked in the run: by the agent (Skill tool) or the user (/command) */
  skills: SkillUse[]
}

export interface SkillUse {
  name: string
  by: "agent" | "user"
  count: number
  failed: number
}

export interface SubagentLog {
  agentId: string
  lines: Line[]
  meta?: { agentType?: string; description?: string; toolUseId?: string }
}

// ── redaction ────────────────────────────────────────────────────────────

/**
 * Key names that hold secrets ("token" but not "tokenizer", "auth" but not
 * "author", "key" as a word or suffix such as AZURE_OPENAI_KEY / AccountKey).
 */
const SECRET_KEY =
  "(?:api[_-]?key|access[_-]?key|account[_-]?key|private[_-]?key|client[_-]?secret|key(?![a-z])|token(?![a-z])|secret(?![a-z])|passw(?:or)?d|pwd(?![a-z])|pass(?![a-z])|authorization|auth(?![a-z])|credentials?(?![a-z])|sig(?![a-z])|signature(?![a-z]))"

/** Shannon entropy in bits per character. */
function entropy(s: string): number {
  const counts = new Map<string, number>()
  for (const ch of s) counts.set(ch, (counts.get(ch) ?? 0) + 1)
  let h = 0
  for (const n of counts.values()) {
    const p = n / s.length
    h -= p * Math.log2(p)
  }
  return h
}

/** A long base64/hex-like token that looks random rather than like a path or name. */
function looksRandom(m: string): boolean {
  const core = m.replace(/=+$/, "")
  if (core.length < 32) return false
  const hasDigit = /\d/.test(core)
  const hasUpper = /[A-Z]/.test(core)
  const hasLower = /[a-z]/.test(core)
  const classes = +hasDigit + +hasUpper + +hasLower + +/[+/_-]/.test(core)
  if (/^[0-9a-f]+$/i.test(core)) return core.length >= 40 // hex digests / hex keys
  return classes >= 3 && entropy(core) >= 4.2
}

const SECRET_PATTERNS: [RegExp, string | ((m: string) => string)][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "<redacted private key>"],
  // JWTs (header.payload.signature)
  [/\beyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]{5,}/g, "<redacted>"],
  // Auth schemes first, so "Authorization: Bearer x" redacts x, not "Bearer".
  [/\b(Bearer|Basic|Token|Bot)\s+[A-Za-z0-9._~+/=-]{8,}/gi, "$1 <redacted>"],
  // Known token formats
  [
    /\b(sk-(?:ant-|proj-)?[A-Za-z0-9_-]{16,}|sk_(?:live|test)_[A-Za-z0-9]{16,}|rk_(?:live|test)_[A-Za-z0-9]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{16,}|xox[abprs]-[A-Za-z0-9-]{10,}|hf_[A-Za-z0-9]{20,}|npm_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{16}|ASIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|atl[A-Za-z0-9_-]{20,})\b/g,
    "<redacted>",
  ],
  // key=value / key: value for secret-like keys (value not already handled)
  [new RegExp(`\\b([\\w.-]*${SECRET_KEY}[\\w.-]*["']?)(\\s*[=:]\\s*)(?!(?:Bearer|Basic|Token|Bot) <redacted>|<redacted>)("[^"]*"|'[^']*'|[^\\s"',;&]+)`, "gi"), "$1$2<redacted>"],
  // CLI flags: --password hunter2, -token abc
  [new RegExp(`(\\s--?[\\w-]*${SECRET_KEY}[\\w-]*)(\\s+)(?!-|<redacted>)("[^"]*"|'[^']*'|[^\\s"',;]+)`, "gi"), "$1$2<redacted>"],
  // curl/wget style: -u user:password, --user user:password
  [/(\s(?:-u|--user|--proxy-user)\s+)("[^"]*"|'[^']*'|[^\s:]+:[^\s]+)/g, "$1<redacted>"],
  // mysql/psql style: -pPassword (attached) after a db client
  [/\b((?:mysql|mysqldump|mariadb|mysqladmin)\b[^\n|;&]*?\s-p)(?!\s)("[^"]*"|'[^']*'|\S+)/gi, "$1<redacted>"],
  // PowerShell secure strings and plain-text credentials
  [/(ConvertTo-SecureString\s+(?:-String\s+)?)("[^"]*"|'[^']*'|\S+)/gi, "$1<redacted>"],
  // user:password@ in URLs
  [/(\w+:\/\/)[^\s/:@]+:[^\s/@]+@/g, "$1<redacted>@"],
  // long opaque tokens (base64 with / and +, hex): only if they look random
  [/(?<![\w/\\.:-])[A-Za-z0-9+/_-]{32,}={0,2}(?![\w/\\.-])/g, (m) => (looksRandom(m) ? "<redacted>" : m)],
]

/** Best-effort removal of secrets from free text. */
export function redact(s: string): string {
  let out = s
  for (const [re, rep] of SECRET_PATTERNS) out = typeof rep === "string" ? out.replace(re, rep) : out.replace(re, rep)
  return out
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + "…" : s)
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim()
const tsOf = (l: Line, fallback: number) => {
  const t = typeof l.timestamp === "string" ? Date.parse(l.timestamp) : NaN
  return Number.isFinite(t) ? t : fallback
}

// ── classification (see classify.ts) ───────────────────────────────────

/** Drop leading `cd <dir> &&` noise from a shell command. */
const stripCd = (cmd: string) => cmd.replace(/^\s*(?:(?:cd|Set-Location|pushd)\s+(?:"[^"]*"|'[^']*'|\S+)\s*(?:&&|;)\s*)+/i, "")


function relPath(p: string, cwd: string): string {
  const norm = (s: string) => s.replace(/\\/g, "/")
  const np = norm(p)
  const nc = norm(cwd).replace(/\/+$/, "")
  if (nc && np.toLowerCase().startsWith(nc.toLowerCase() + "/")) return np.slice(nc.length + 1)
  return np
}

function target(name: string, input: Record<string, unknown> | undefined, cwd: string): string {
  if (!input) return ""
  const s = (k: string) => (typeof input[k] === "string" ? (input[k] as string) : undefined)
  const path = s("file_path") ?? s("notebook_path") ?? s("path")
  let v: string | undefined
  if (name === "Agent" || name === "Task") v = s("description") ?? s("subagent_type")
  else if (name === "Skill") v = s("skill") ?? s("name")
  else
    v =
      (s("command") !== undefined ? stripCd(s("command")!) : undefined) ??
      (path ? relPath(path, cwd) : undefined) ??
      s("pattern") ??
      s("url") ??
      s("query") ??
      s("description") ??
      s("prompt")
  return v ? clip(redact(oneLine(v)), 100) : ""
}

function resultText(content: unknown): string {
  if (typeof content === "string") return content
  if (!Array.isArray(content)) return ""
  return content
    .map((b) => (b?.type === "text" && typeof b.text === "string" ? b.text : ""))
    .filter(Boolean)
    .join("\n")
}

// ── extraction ───────────────────────────────────────────────────────────

/**
 * Lines of one run: from its prompt line up to (not including) the next
 * human prompt. `runId` is the prompt line's uuid; omit it for the last run.
 */
export function sliceRun(lines: Line[], runId?: string): Line[] | undefined {
  const starts: number[] = []
  let fallbackTs = 0
  const ids: string[] = []
  lines.forEach((l, i) => {
    fallbackTs = tsOf(l, fallbackTs)
    if (isNewRunPrompt(l)) {
      starts.push(i)
      ids.push(runIdOf(l, fallbackTs))
    }
  })
  if (!starts.length) return undefined
  const k = runId === undefined ? starts.length - 1 : ids.indexOf(runId)
  if (k < 0) return undefined
  return lines.slice(starts[k], k + 1 < starts.length ? starts[k + 1] : lines.length)
}

/** Build the digest of one run from its main-log lines and subagent logs. */
export function digestRun(sessionId: string, run: Line[], subs: SubagentLog[] = []): RunDigest {
  const first = run[0] ?? {}
  const startedAt = tsOf(first, 0)
  const cwd = typeof first.cwd === "string" ? first.cwd : (run.find((l) => typeof l.cwd === "string")?.cwd ?? "")
  const d: RunDigest = {
    sessionId,
    runId: runIdOf(first, startedAt),
    cwd,
    prompt: redact(promptText(first)),
    outcome: "",
    notes: [],
    startedAt,
    endedAt: startedAt,
    steps: 0,
    tokensIn: 0,
    tokensOut: 0,
    calls: [],
    phases: [],
    pitfalls: [],
    filesChanged: [],
    filesRead: [],
    commands: [],
    subagents: [],
    skills: [],
  }

  const byId = new Map<string, ToolCall>()
  const usage = new Map<string, { tin: number; tout: number }>()
  const texts: { ts: number; text: string }[] = []
  const agentUseIds = new Map<string, string>() // tool_use id → description
  const agentResults = new Map<string, string>() // tool_use id → agentId
  let last = startedAt

  const walk = (lines: Line[], agent: string) => {
    for (const l of lines) {
      const ts = tsOf(l, last)
      if (agent === "main") last = Math.max(last, ts)
      if (l.type === "assistant" && l.message && typeof l.message === "object") {
        const m = l.message
        if (typeof m.model === "string" && agent === "main" && !m.model.startsWith("<")) d.model = m.model
        const mid = typeof m.id === "string" ? m.id : `${l.uuid}`
        if (m.usage && typeof m.usage === "object") {
          const u = m.usage
          usage.set(`${agent}:${mid}`, {
            tin: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
            tout: u.output_tokens ?? 0,
          })
        }
        for (const b of Array.isArray(m.content) ? m.content : []) {
          if (b?.type === "tool_use" && typeof b.id === "string" && !byId.has(b.id)) {
            const name = typeof b.name === "string" ? b.name : "tool"
            const input = b.input && typeof b.input === "object" ? b.input : undefined
            const call: ToolCall = { id: b.id, name, kind: classify(name, input), target: target(name, input, cwd), startedAt: ts, failed: false, agent }
            byId.set(b.id, call)
            d.calls.push(call)
            if (agent === "main" && (name === "Agent" || name === "Task")) agentUseIds.set(b.id, typeof input?.description === "string" ? input.description : "")
            if (agent === "main" && call.kind !== "other") {
              const path = input && (input.file_path ?? input.notebook_path)
              if (typeof path === "string") {
                const rel = relPath(path, cwd)
                if (call.kind === "change") pushUnique(d.filesChanged, rel)
                else if (name === "Read" || name === "NotebookRead") pushUnique(d.filesRead, rel)
              }
              if ((name === "Bash" || name === "PowerShell") && typeof input?.command === "string") {
                pushUnique(d.commands, clip(redact(input.command.trim()), 300))
              }
            }
          } else if (agent === "main" && b?.type === "text" && typeof b.text === "string" && b.text.trim()) {
            texts.push({ ts, text: b.text.trim() })
          }
        }
      } else if (l.type === "user" && Array.isArray(l.message?.content)) {
        for (const b of l.message.content) {
          if (b?.type !== "tool_result" || typeof b.tool_use_id !== "string") continue
          const call = byId.get(b.tool_use_id)
          if (!call) continue
          call.endedAt = ts
          if (b.is_error === true) {
            call.failed = true
            call.error = clip(redact(oneLine(resultText(b.content))), 200)
          }
          const agentId = l.toolUseResult && typeof l.toolUseResult === "object" ? l.toolUseResult.agentId : undefined
          if (typeof agentId === "string") agentResults.set(b.tool_use_id, agentId)
        }
      }
    }
  }

  walk(run, "main")
  d.endedAt = last

  // Subagents spawned in this run
  for (const s of subs) {
    const useId = s.meta?.toolUseId ?? [...agentResults].find(([, id]) => id === s.agentId)?.[0]
    if (!useId || !agentUseIds.has(useId)) continue
    const before = d.calls.length
    walk(s.lines, s.agentId)
    const own = d.calls.slice(before)
    const parent = byId.get(useId)
    d.subagents.push({
      id: s.agentId,
      type: s.meta?.agentType ?? "subagent",
      description: clip(redact(oneLine(s.meta?.description ?? agentUseIds.get(useId) ?? "")), 140),
      toolCalls: own.length,
      failed: own.filter((c) => c.failed).length,
      durationMs: parent?.endedAt !== undefined ? parent.endedAt - parent.startedAt : undefined,
    })
  }

  for (const [key, u] of usage) {
    d.tokensIn += u.tin
    d.tokensOut += u.tout
    if (key.startsWith("main:")) d.steps++
  }

  // Phases: consecutive main-agent calls of the same kind
  const main = d.calls.filter((c) => c.agent === "main")
  for (const c of main) {
    const p = d.phases.at(-1)
    if (p && p.kind === c.kind) {
      p.calls.push(c)
      p.endedAt = Math.max(p.endedAt, c.endedAt ?? c.startedAt)
    } else d.phases.push({ kind: c.kind, calls: [c], startedAt: c.startedAt, endedAt: c.endedAt ?? c.startedAt })
  }

  d.phases = smoothPhases(d.phases)

  // Skills: a /command typed as the prompt, and Skill tool calls (any agent).
  // The skill body that Claude Code injects after the call (an isMeta line)
  // is never read: it is long and already lives in the skill's own file.
  const userCmd = /<command-name>\/?([^<]+)<\/command-name>/.exec(JSON.stringify(first.message?.content ?? ""))?.[1]
  if (userCmd) d.skills.push({ name: clip(userCmd.trim(), 80), by: "user", count: 1, failed: 0 })
  for (const c of d.calls) {
    if (c.name !== "Skill" || !c.target) continue
    const s = d.skills.find((x) => x.by === "agent" && x.name === c.target)
    if (s) {
      s.count++
      if (c.failed) s.failed++
    } else d.skills.push({ name: c.target, by: "agent", count: 1, failed: c.failed ? 1 : 0 })
  }

  // Pitfalls: failed main calls, with the next call as the recovery
  main.forEach((c, i) => {
    if (c.failed) d.pitfalls.push({ call: c, recovery: main[i + 1] })
  })

  // Outcome: the last text; notes: earlier texts between tool calls
  const outcome = texts.at(-1)
  if (outcome) d.outcome = clip(redact(outcome.text), 1500)
  d.notes = texts
    .slice(0, -1)
    .map((t) => clip(redact(oneLine(t.text)), 220))
    .filter((t) => t.length > 12)
    .slice(-10)
  return d
}

/**
 * Absorb a single-call phase sitting between two phases of the same kind
 * (A, x, A → A), so a quick lookup inside a stretch of edits doesn't split it.
 * Only neutral calls are absorbed; failures, verification, delegation,
 * questions and version control stay visible as their own phases.
 */
const ABSORBABLE = new Set<PhaseKind>(["explore", "run", "other"])

function smoothPhases(phases: Phase[]): Phase[] {
  const out: Phase[] = []
  for (const p of phases) {
    const prev = out.at(-1)
    if (prev && prev.kind === p.kind) {
      prev.calls.push(...p.calls)
      prev.endedAt = Math.max(prev.endedAt, p.endedAt)
      continue
    }
    const before = out.at(-2)
    if (before && before.kind === p.kind && prev && prev.calls.length === 1 && !prev.calls[0].failed && ABSORBABLE.has(prev.kind)) {
      out.pop()
      before.calls.push(...prev.calls, ...p.calls)
      before.endedAt = Math.max(before.endedAt, p.endedAt)
      continue
    }
    out.push({ ...p, calls: [...p.calls] })
  }
  return out
}

function pushUnique(list: string[], v: string) {
  if (v && !list.includes(v)) list.push(v)
}

// ── markdown ─────────────────────────────────────────────────────────────

const englishT: Translate = (message, ...args) =>
  message.replace(/\{(\d+)\}/g, (m, i) => (args[+i] !== undefined ? String(args[+i]) : m))

export function fmtDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "—"
  if (ms < 1000) return `${Math.round(ms)}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`
  const h = Math.floor(ms / 3_600_000)
  const m = Math.floor((ms % 3_600_000) / 60_000)
  const s = Math.floor((ms % 60_000) / 1000)
  return h ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m ${String(s).padStart(2, "0")}s`
}

const fmtTokens = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(n))

/** Markdown code span that survives backticks in the content. */
const code = (s: string) => {
  const ticks = s.match(/`+/g)?.reduce((a, b) => Math.max(a, b.length), 0) ?? 0
  const fence = "`".repeat(ticks + 1)
  return ticks ? `${fence} ${s} ${fence}` : `${fence}${s}${fence}`
}

const MAX_TARGETS = 6

export function toMarkdown(d: RunDigest, t: Translate = englishT): string {
  const phaseName: Record<PhaseKind, string> = {
    explore: t("Explore"),
    change: t("Change"),
    verify: t("Verify"),
    run: t("Run"),
    vcs: t("Version control"),
    delegate: t("Delegate"),
    ask: t("Ask the user"),
    plan: t("Plan"),
    web: t("Web research"),
    mcp: t("MCP tools"),
    skill: t("Skill"),
    other: t("Other"),
  }
  const calls = (n: number) => (n === 1 ? t("1 call") : t("{0} calls", n))
  const failedCount = d.calls.filter((c) => c.failed).length
  const title = oneLine(d.prompt.split("\n")[0] ?? "") || t("Untitled run")
  const out: string[] = []

  out.push("---")
  out.push(`source: ${t("Claude Code session {0}", d.sessionId.slice(0, 8))}`)
  out.push(`run: ${new Date(d.startedAt).toISOString()}`)
  if (d.model) out.push(`model: ${d.model}`)
  out.push(`duration: ${fmtDuration(d.endedAt - d.startedAt)}`)
  out.push(`steps: ${d.steps}`)
  out.push(`tool_calls: ${d.calls.length}${failedCount ? ` (${t("{0} failed", failedCount)})` : ""}`)
  out.push(`tokens: in ${fmtTokens(d.tokensIn)} / out ${fmtTokens(d.tokensOut)}`)
  out.push("---", "")

  out.push(`# ${t("Run: {0}", clip(title, 90))}`, "")

  out.push(`## ${t("Prompt")}`, "")
  for (const line of clip(d.prompt, 2000).split("\n")) out.push(`> ${line}`)
  out.push("")

  if (d.outcome) {
    // The agent's own headings must not compete with the document's sections.
    const demoted = d.outcome.replace(/^(#{1,6})(?=\s)/gm, (h) => "#".repeat(Math.min(6, h.length + 2)))
    out.push(`## ${t("Outcome")}`, "", demoted, "")
  }

  if (d.phases.length) {
    out.push(`## ${t("Phases")}`, "")
    d.phases.forEach((p, i) => {
      const counts = new Map<string, number>()
      for (const c of p.calls) counts.set(c.name, (counts.get(c.name) ?? 0) + 1)
      const tools = [...counts].map(([n, k]) => (k > 1 ? `${n} ×${k}` : n)).join(", ")
      const targets = [...new Set(p.calls.map((c) => c.target).filter(Boolean))]
      const shown = targets.slice(0, MAX_TARGETS).map(code).join(", ")
      const more = targets.length > MAX_TARGETS ? `, ${t("+{0} more", targets.length - MAX_TARGETS)}` : ""
      const failed = p.calls.filter((c) => c.failed).length
      out.push(
        `${i + 1}. **${phaseName[p.kind]}** (${calls(p.calls.length)}, ${fmtDuration(p.endedAt - p.startedAt)}${failed ? `, ${t("{0} failed", failed)}` : ""}): ${tools}` +
          (shown ? `\n   ${shown}${more}` : ""),
      )
    })
    out.push("")
  }

  if (d.pitfalls.length) {
    out.push(`## ${t("Pitfalls")}`, "")
    for (const p of d.pitfalls.slice(0, 15)) {
      const what = `${code(p.call.name)}${p.call.target ? ` ${code(p.call.target)}` : ""}`
      const err = p.call.error ? `: ${p.call.error}` : ""
      const rec = p.recovery ? ` → ${t("next: {0}", `${code(p.recovery.name)}${p.recovery.target ? ` ${code(p.recovery.target)}` : ""}`)}` : ""
      out.push(`- ${t("{0} failed", what)}${err}${rec}`)
    }
    out.push("")
  }

  if (d.filesChanged.length || d.filesRead.length) {
    out.push(`## ${t("Files")}`, "")
    if (d.filesChanged.length) out.push(`**${t("Changed")}:** ${d.filesChanged.map(code).join(", ")}`, "")
    const readOnly = d.filesRead.filter((f) => !d.filesChanged.includes(f))
    if (readOnly.length) out.push(`**${t("Read")}:** ${readOnly.slice(0, 40).map(code).join(", ")}${readOnly.length > 40 ? `, ${t("+{0} more", readOnly.length - 40)}` : ""}`, "")
  }

  if (d.commands.length) {
    out.push(`## ${t("Commands")}`, "", "```sh")
    for (const c of d.commands.slice(0, 40)) out.push(c.replace(/```/g, "'''"))
    out.push("```", "")
  }

  if (d.skills.length) {
    out.push(`## ${t("Skills used")}`, "")
    for (const s of d.skills) {
      const who = s.by === "user" ? t("invoked by the user") : s.count > 1 ? t("invoked by the agent {0} times", s.count) : t("invoked by the agent")
      out.push(`- ${code(s.name)}: ${who}${s.failed ? `, ${t("{0} failed", s.failed)}` : ""}`)
    }
    out.push("")
  }

  if (d.subagents.length) {
    out.push(`## ${t("Subagents")}`, "")
    for (const s of d.subagents) {
      const dur = s.durationMs !== undefined ? `, ${fmtDuration(s.durationMs)}` : ""
      out.push(`- **${s.type}**: ${s.description || "—"} (${calls(s.toolCalls)}${s.failed ? `, ${t("{0} failed", s.failed)}` : ""}${dur})`)
    }
    out.push("")
  }

  if (d.notes.length) {
    out.push(`## ${t("Agent notes")}`, "")
    for (const n of d.notes) out.push(`- ${n}`)
    out.push("")
  }

  out.push(`<!-- ${t("Generated by Agent Visualizer for Claude Code from the local session log. Secrets are redacted on a best-effort basis: review before sharing.")} -->`)
  return out.join("\n") + "\n"
}
