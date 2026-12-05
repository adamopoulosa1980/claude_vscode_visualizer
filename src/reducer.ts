// Turns Claude Code session-log lines (JSONL) into the VizState the UI renders.
//
// One SessionModel per session file. Subagent logs (subagents/agent-*.jsonl)
// are folded into their parent session: their tool calls hang off the
// `Agent`/`Task` tool node that spawned them, and each subagent gets its own
// agent card.
//
// The log format is undocumented and changes between versions. Everything here
// is defensive: unknown line types and fields are ignored.
//
// Unlike the original OpenCode visualizer, a new human prompt does not clear
// the graph: the session is one continuous timeline. Long sessions are kept
// bounded by a rolling window of the most recent steps (MAX_STEPS).
import type { AgentStatus, CheckpointSummary, DagNode, RunInfo, ThoughtEntry, VizState } from "./types"

/** Translator for the few user-visible strings the reducer produces. */
export type Translate = (message: string, ...args: (string | number)[]) => string

const englishT: Translate = (message, ...args) =>
  message.replace(/\{(\d+)\}/g, (m, i) => (args[+i] !== undefined ? String(args[+i]) : m))

export interface SubagentMeta {
  agentType?: string
  description?: string
  toolUseId?: string
  model?: string
  spawnDepth?: number
  finished?: boolean
}

export interface SessionInfo {
  id: string
  title: string
  directory: string
  running: boolean
  /** Latest timestamp seen in the logs (epoch ms) */
  updated: number
  nodes: number
}

// Any parsed JSON line. Kept loose on purpose.
type Line = Record<string, any>

const MAX_THOUGHTS = 200
/**
 * Long sessions: at most this many steps are kept in full detail. Older ones
 * are folded into checkpoint nodes (see compact()), so the spiral keeps its
 * full length. Token totals and agent counters always cover everything loaded.
 */
export const MAX_STEPS = 250
/** Steps folded into one checkpoint. */
export const CHECKPOINT_SIZE = 25
/** Past this many checkpoints, the two oldest merge. */
export const MAX_CHECKPOINTS = 120
const KEEP_MESSAGE_IDS = 64
const TOTAL = "__total:"
const MAIN = "main"
const stepNum = (id: string) => Number(/(\d+)$/.exec(id)?.[1] ?? 0)
const END_REASONS = new Set(["end_turn", "stop_sequence", "refusal", "max_tokens"])
const AGENT_TOOLS = new Set(["Agent", "Task"])
const SHELL_TOOLS = new Set(["Bash", "PowerShell"])

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + "…" : s)
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim()
const tsOf = (l: Line, fallback: number) => {
  const t = typeof l.timestamp === "string" ? Date.parse(l.timestamp) : NaN
  return Number.isFinite(t) ? t : fallback
}

function inputSummary(tool: string, input: Record<string, unknown> | undefined): string {
  if (!input || typeof input !== "object") return ""
  const pick = (k: string) => (typeof input[k] === "string" ? (input[k] as string) : undefined)
  const path = pick("file_path") ?? pick("notebook_path") ?? pick("path")
  const v = AGENT_TOOLS.has(tool)
    ? (pick("description") ?? pick("subagent_type"))
    : (pick("command") ??
      (path ? path.split(/[\\/]/).slice(-2).join("/") : undefined) ??
      pick("pattern") ??
      pick("url") ??
      pick("query") ??
      pick("skill") ??
      pick("description") ??
      pick("prompt"))
  return v ? clip(oneLine(v), 90) : ""
}

/** Text of a tool_result `content` (string or array of blocks). */
function resultText(content: unknown): string {
  if (typeof content === "string") return content
  if (!Array.isArray(content)) return ""
  return content
    .map((b) => (b && typeof b === "object" && b.type === "text" && typeof b.text === "string" ? b.text : b?.type === "image" ? "[image]" : ""))
    .filter(Boolean)
    .join("\n")
}

function userTexts(content: unknown): string[] {
  if (typeof content === "string") return [content]
  if (!Array.isArray(content)) return []
  return content.filter((b) => b?.type === "text" && typeof b.text === "string").map((b) => b.text as string)
}

interface StreamCtx {
  /** message.id of the step being generated (main stream only) */
  msgId?: string
  stepId?: string
  /** Timestamp of the last user/tool_result line: when the next API call began */
  lastInputTs?: number
  messages: Set<string>
}

interface Usage {
  agent: string
  tin: number
  tout: number
}

export class SessionModel {
  readonly id: string
  title = ""
  private promptTitle = ""
  directory = ""
  updated = 0

  private nodes = new Map<string, DagNode>()
  private edges = new Map<string, { from: string; to: string }>()
  private thoughts: ThoughtEntry[] = []
  private agents = new Map<string, AgentStatus>()
  private usage = new Map<string, Usage>()
  private streams = new Map<string, StreamCtx>()
  /** tool_use id → node id (current execution) */
  private toolIds = new Map<string, string>()
  /** tool_use id → start timestamp */
  private toolStart = new Map<string, number>()
  /** subagent id → tool_use id of the Agent/Task call that spawned it (persistent) */
  private subLinks = new Map<string, string>()
  private subMeta = new Map<string, SubagentMeta>()
  private runs: RunInfo[] = []
  private stepCounter = 0
  private toolCounter = 0
  private leafCounter = 0
  private thoughtCounter = 0
  private executionStarted = false
  private executionEnded = false
  private executionSucceeded = true
  private startedAt?: number
  private endedAt?: number
  private readonly t: Translate
  private readonly maxSteps: number
  private readonly checkpointSize: number
  private readonly maxCheckpoints: number

  constructor(id: string, t: Translate = englishT, limits: { maxSteps?: number; checkpointSize?: number; maxCheckpoints?: number } = {}) {
    this.id = id
    this.t = t
    this.maxSteps = limits.maxSteps ?? MAX_STEPS
    this.checkpointSize = limits.checkpointSize ?? CHECKPOINT_SIZE
    this.maxCheckpoints = limits.maxCheckpoints ?? MAX_CHECKPOINTS
  }

  // ── public API ─────────────────────────────────────────────────────────

  /** Apply one line of the main session log. Returns true if the state changed. */
  applyMain(raw: Line): boolean {
    return this.apply(raw, MAIN)
  }

  /** Apply one line of a subagent log. */
  applySub(agentId: string, raw: Line): boolean {
    return this.apply(raw, agentId)
  }

  setSubagentMeta(agentId: string, meta: SubagentMeta): boolean {
    if (!meta || typeof meta !== "object") return false
    this.subMeta.set(agentId, meta)
    if (typeof meta.toolUseId === "string") this.subLinks.set(agentId, meta.toolUseId)
    const a = this.agents.get(agentId)
    if (a) {
      if (meta.agentType) a.name = meta.agentType
      if (meta.finished && a.status === "running") a.status = "idle"
    }
    return !!a
  }

  snapshot(): VizState {
    const out: VizState = {
      sessionID: this.id,
      nodes: Object.fromEntries([...this.nodes].map(([k, v]) => [k, { ...v, children: [...v.children] }])),
      edges: [...this.edges.values()],
      agents: Object.fromEntries([...this.agents].map(([k, v]) => [k, { ...v }])),
      thoughts: [...this.thoughts].sort((a, b) => a.timestamp - b.timestamp),
      totalTokensIn: 0,
      totalTokensOut: 0,
      totalCost: 0,
      executionStarted: this.executionStarted,
      executionEnded: this.executionEnded,
      executionSucceeded: this.executionSucceeded,
    }
    for (const u of this.usage.values()) {
      out.totalTokensIn += u.tin
      out.totalTokensOut += u.tout
    }
    if (this.runs.length) out.runs = this.runs.map((r) => ({ ...r }))
    if (this.startedAt !== undefined) out.startedAt = this.startedAt
    if (this.endedAt !== undefined) out.endedAt = this.endedAt
    return out
  }

  info(): SessionInfo {
    return {
      id: this.id,
      title: this.title || this.promptTitle || this.id,
      directory: this.directory,
      running: this.executionStarted && !this.executionEnded,
      updated: this.updated,
      nodes: this.nodes.size,
    }
  }

  // ── dispatch ───────────────────────────────────────────────────────────

  private apply(l: Line, stream: string): boolean {
    if (!l || typeof l !== "object" || typeof l.type !== "string") return false
    const ts = tsOf(l, this.updated || Date.now())
    if (ts > this.updated) this.updated = ts
    if (stream === MAIN && typeof l.cwd === "string" && l.cwd) this.directory = l.cwd
    switch (l.type) {
      case "ai-title":
        if (stream === MAIN && typeof l.aiTitle === "string" && l.aiTitle.trim()) {
          this.title = oneLine(l.aiTitle)
          return true
        }
        return false
      case "user":
        return this.onUser(l, stream, ts)
      case "assistant":
        return this.onAssistant(l, stream, ts)
      case "system":
        return this.onSystem(l, stream, ts)
      default:
        return false
    }
  }

  // ── helpers ────────────────────────────────────────────────────────────

  private ctx(stream: string): StreamCtx {
    let c = this.streams.get(stream)
    if (!c) {
      c = { messages: new Set() }
      this.streams.set(stream, c)
    }
    return c
  }

  private think(entry: Omit<ThoughtEntry, "id">) {
    this.thoughtCounter++
    this.thoughts.push({ id: `thought-${this.thoughtCounter}`, ...entry })
    if (this.thoughts.length > MAX_THOUGHTS) this.thoughts = this.thoughts.slice(-MAX_THOUGHTS)
  }

  private agent(stream: string): AgentStatus {
    let a = this.agents.get(stream)
    if (!a) {
      const meta = this.subMeta.get(stream)
      a = {
        id: stream,
        name: stream === MAIN ? "Claude Code" : (meta?.agentType ?? this.subagentNameFromTool(stream) ?? "subagent"),
        status: "running",
        tokensIn: 0,
        tokensOut: 0,
        cost: 0,
        steps: 0,
        toolCalls: 0,
      }
      this.agents.set(stream, a)
    }
    return a
  }

  private subagentNameFromTool(agentId: string): string | undefined {
    const nodeId = this.subParent(agentId, false)
    const input = nodeId ? this.nodes.get(nodeId)?.toolInput : undefined
    if (!input) return undefined
    try {
      const v = JSON.parse(input)
      return typeof v.subagent_type === "string" ? v.subagent_type : undefined
    } catch {
      return undefined
    }
  }

  /**
   * A new human prompt. Earlier prompts stay in the graph (continuity); the
   * rolling window bounds memory. Run status (LIVE/COMPLETE) follows the
   * latest prompt; `startedAt` marks the start of what is loaded.
   */
  private startExecution(ts: number) {
    if (this.executionStarted && !this.executionEnded) this.endExecution(ts)
    if (!this.executionStarted) this.startedAt = ts
    this.executionStarted = true
    this.executionEnded = false
    this.executionSucceeded = true
    this.endedAt = undefined
    this.agent(MAIN).status = "running"
  }

  /** Continue (without clearing) after the run had ended, e.g. a task notification. */
  private reopen(ts: number) {
    if (!this.executionStarted) return this.startExecution(ts)
    if (!this.executionEnded) return
    this.executionEnded = false
    this.endedAt = undefined
    this.agent(MAIN).status = "running"
  }

  private endExecution(ts: number, interrupted = false) {
    if (!this.executionStarted || this.executionEnded) return
    this.executionEnded = true
    this.endedAt = ts
    for (const n of this.nodes.values()) {
      if (n.status === "running" || n.status === "pending") {
        n.status = interrupted && n.type !== "step" ? "failed" : "completed"
        n.endedAt ??= ts
        if (n.startedAt !== undefined) n.durationMs = Math.max(0, n.endedAt - n.startedAt)
      }
    }
    for (const a of this.agents.values()) if (a.status === "running") a.status = "idle"
    const main = this.ctx(MAIN)
    main.msgId = undefined
    main.stepId = undefined
  }

  private finishStep(stepId: string | undefined) {
    if (!stepId) return
    const n = this.nodes.get(stepId)
    if (!n || n.status !== "running") return
    n.status = "completed"
    if (n.endedAt !== undefined && n.startedAt !== undefined) n.durationMs = Math.max(0, n.endedAt - n.startedAt)
  }

  private openMainTools(): boolean {
    for (const n of this.nodes.values()) {
      if ((n.status === "running" || n.status === "pending") && n.type !== "step" && !n.parentID?.startsWith("tool-")) {
        if (n.type === "tool" || n.type === "shell" || n.type === "skill") return true
      }
    }
    return false
  }

  /** Node id of the Agent/Task call a subagent belongs to. */
  private subParent(agentId: string, guess = true): string | undefined {
    const toolUseId = this.subLinks.get(agentId)
    if (toolUseId) return this.toolIds.get(toolUseId)
    if (!guess) return undefined
    // Heuristic: the most recent running Agent/Task call not linked yet.
    const linked = new Set([...this.subLinks.values()].map((u) => this.toolIds.get(u)))
    const pick = [...this.nodes.values()]
      .filter((n) => n.toolName && AGENT_TOOLS.has(n.toolName) && n.status === "running" && !linked.has(n.id))
      .sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0))[0]
    if (!pick) return undefined
    for (const [use, id] of this.toolIds) if (id === pick.id) this.subLinks.set(agentId, use)
    return pick.id
  }

  private link(parentID: string, childID: string, asChild: boolean) {
    this.edges.set(`${parentID}->${childID}`, { from: parentID, to: childID })
    const p = this.nodes.get(parentID)
    if (p && asChild && !p.children.includes(childID)) p.children.push(childID)
  }

  // ── long runs: checkpoints ─────────────────────────────────────────────
  //
  // When there are more than `maxSteps` detailed steps, the oldest
  // CHECKPOINT_SIZE are folded into one checkpoint node: a step node with a
  // `summary` and no children. The spiral keeps every position; only the
  // detail of old steps is dropped. Checkpoints themselves merge pairwise past
  // MAX_CHECKPOINTS, so memory stays bounded however long the session runs.

  private compact() {
    const steps = [...this.nodes.values()].filter((n) => n.type === "step")
    const detailed = steps.filter((n) => !n.summary)
    if (detailed.length <= this.maxSteps) return
    const current = this.ctx(MAIN).stepId
    const group = detailed.slice(0, this.checkpointSize).filter((n) => n.id !== current)
    if (group.length) this.fold(group)
    const checkpoints = [...this.nodes.values()].filter((n) => n.type === "step" && n.summary).sort((a, b) => stepNum(a.id) - stepNum(b.id))
    if (checkpoints.length > this.maxCheckpoints) this.fold(checkpoints.slice(0, 2))
    this.foldUsage()
  }

  /** Replace consecutive step nodes (detailed or checkpoints) by one checkpoint. */
  private fold(group: DagNode[]) {
    const ids = new Set(group.map((n) => n.id))
    const sub = this.subtree(ids)
    const summary: CheckpointSummary = { from: Infinity, to: 0, steps: 0, tools: 0, failed: 0 }
    let tin = 0
    let tout = 0
    let start = Infinity
    let end = 0
    for (const s of group) {
      const num = stepNum(s.id)
      summary.from = Math.min(summary.from, s.summary?.from ?? num)
      summary.to = Math.max(summary.to, s.summary?.to ?? num)
      summary.steps += s.summary?.steps ?? 1
      summary.tools += s.summary?.tools ?? 0
      summary.failed += s.summary?.failed ?? 0
      tin += s.tokensIn ?? 0
      tout += s.tokensOut ?? 0
      if (s.startedAt !== undefined) start = Math.min(start, s.startedAt)
      if (s.endedAt !== undefined) end = Math.max(end, s.endedAt)
    }
    for (const id of sub) {
      const n = this.nodes.get(id)
      if (!n || ids.has(id)) continue
      if (n.type === "tool" || n.type === "shell" || n.type === "skill") {
        summary.tools++
        if (n.status === "failed") summary.failed++
      }
    }
    this.removeNodes(sub)
    const last = group[group.length - 1]
    const node: DagNode = {
      id: last.id,
      type: "step",
      label: `Step ${summary.to}`,
      status: "completed",
      children: [],
      summary,
    }
    if (start !== Infinity) node.startedAt = start
    if (end) node.endedAt = end
    if (node.startedAt !== undefined && node.endedAt !== undefined) node.durationMs = node.endedAt - node.startedAt
    if (tin) node.tokensIn = tin
    if (tout) node.tokensOut = tout
    const runIds = new Set(group.map((n) => n.runId))
    if (runIds.size === 1 && last.runId) node.runId = last.runId
    this.nodes.set(node.id, node)
    this.edges.set(`execution->${node.id}`, { from: "execution", to: node.id })
  }

  /** The given nodes plus everything hanging off them. */
  private subtree(roots: Set<string>): Set<string> {
    const out = new Set(roots)
    // Node ids are created parent-first, so one pass in insertion order suffices.
    for (const n of this.nodes.values()) if (n.parentID && out.has(n.parentID)) out.add(n.id)
    return out
  }

  private removeNodes(ids: Set<string>) {
    for (const id of ids) this.nodes.delete(id)
    for (const [k, e] of this.edges) if (ids.has(e.from) || ids.has(e.to)) this.edges.delete(k)
    for (const [use, id] of this.toolIds) {
      if (ids.has(id)) {
        this.toolIds.delete(use)
        this.toolStart.delete(use)
      }
    }
  }

  /** Fold per-message usage of old messages into one total per agent. */
  private foldUsage() {
    for (const c of this.streams.values()) c.messages = new Set([...c.messages].slice(-KEEP_MESSAGE_IDS))
    const recent = new Set<string>()
    for (const c of this.streams.values()) for (const id of c.messages) recent.add(id)
    for (const [id, u] of this.usage) {
      if (recent.has(id) || id.startsWith(TOTAL)) continue
      const key = `${TOTAL}${u.agent}`
      const acc = this.usage.get(key) ?? { agent: u.agent, tin: 0, tout: 0 }
      acc.tin += u.tin
      acc.tout += u.tout
      this.usage.set(key, acc)
      this.usage.delete(id)
    }
  }

  private recountTokens() {
    const per = new Map<string, { tin: number; tout: number }>()
    for (const u of this.usage.values()) {
      const acc = per.get(u.agent) ?? { tin: 0, tout: 0 }
      acc.tin += u.tin
      acc.tout += u.tout
      per.set(u.agent, acc)
    }
    for (const [agentId, acc] of per) {
      const a = this.agents.get(agentId)
      if (!a) continue
      a.tokensIn = acc.tin
      a.tokensOut = acc.tout
    }
  }

  // ── handlers ───────────────────────────────────────────────────────────

  private onSystem(l: Line, stream: string, ts: number): boolean {
    if (!this.executionStarted) return false
    switch (l.subtype) {
      case "api_error": {
        const detail = typeof l.content === "string" ? l.content : (l.error?.message ?? l.error?.error?.message ?? "")
        this.think({ type: "error", content: clip(oneLine(this.t("API error: {0}", String(detail || "?"))), 220), timestamp: ts, agentID: stream })
        return true
      }
      case "compact_boundary":
        this.think({ type: "system", content: this.t("Context compacted"), timestamp: ts, agentID: stream })
        return true
      default:
        return false
    }
  }

  private onUser(l: Line, stream: string, ts: number): boolean {
    const content = l.message?.content
    let changed = false

    // Tool results
    if (Array.isArray(content)) {
      for (const b of content) {
        if (b?.type !== "tool_result" || typeof b.tool_use_id !== "string") continue
        changed = this.onToolResult(b, l.toolUseResult, stream, ts) || changed
      }
    }
    this.ctx(stream).lastInputTs = ts

    const texts = userTexts(content)
    if (!texts.length || l.isMeta) return changed
    const first = texts[0]

    if (stream !== MAIN || l.isSidechain) {
      // A subagent's own prompt: only a thought.
      return changed
    }

    if (INTERRUPT.test(first)) {
      this.think({ type: "system", content: this.t("Interrupted"), timestamp: ts, agentID: MAIN })
      this.endExecution(ts, true)
      return true
    }
    if (LOCAL_CMD.test(first)) return changed

    if (!isNewRunPrompt(l)) {
      // Task notifications, peer messages, …: the agent continues the same run.
      this.reopen(ts)
      return true
    }

    // A human prompt: new execution.
    this.startExecution(ts)
    const shown = promptText(l)
    this.runs.push({ id: runIdOf(l, ts), startedAt: ts, prompt: clip(oneLine(shown), 80) })
    if (this.runs.length > MAX_RUNS) this.runs = this.runs.slice(-MAX_RUNS)
    if (shown) {
      if (!this.promptTitle) this.promptTitle = clip(oneLine(shown), 60)
      this.think({ type: "system", content: clip(oneLine(shown), 240), timestamp: ts, agentID: MAIN })
    }
    return true
  }

  private onAssistant(l: Line, stream: string, ts: number): boolean {
    const msg = l.message
    if (!msg || typeof msg !== "object") return false
    const isMain = stream === MAIN
    if (isMain && !this.executionStarted) this.startExecution(this.ctx(MAIN).lastInputTs ?? ts)

    // Subagent lines from an earlier execution (their spawning call is gone): skip.
    let subParent: string | undefined
    if (!isMain) {
      subParent = this.subParent(stream)
      if (!subParent) return false
    }

    const c = this.ctx(stream)
    const msgId: string = typeof msg.id === "string" ? msg.id : `${l.uuid ?? ts}`
    const a = this.agent(stream)
    const fresh = !c.messages.has(msgId)

    if (fresh) {
      c.messages.add(msgId)
      a.steps++
      if (a.status !== "error") a.status = "running"
      if (isMain && this.executionEnded) this.reopen(ts)
    }

    // Tokens: one usage per message.id (it is repeated on every line).
    const u = msg.usage
    if (u && typeof u === "object") {
      const tin = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0)
      const tout = u.output_tokens ?? 0
      this.usage.set(msgId, { agent: stream, tin, tout })
      this.recountTokens()
    }

    // Step node per API message (main stream only).
    let stepId: string | undefined
    if (isMain) {
      if (c.msgId !== msgId) {
        this.finishStep(c.stepId)
        this.stepCounter++
        stepId = `step-${this.stepCounter}`
        const start = Math.min(c.lastInputTs ?? ts, ts)
        const runId = this.runs.at(-1)?.id
        this.nodes.set(stepId, { id: stepId, type: "step", label: `Step ${this.stepCounter}`, status: "running", startedAt: start, endedAt: ts, children: [], ...(runId ? { runId } : {}) })
        this.edges.set(`execution->${stepId}`, { from: "execution", to: stepId })
        c.msgId = msgId
        c.stepId = stepId
        this.compact()
      } else stepId = c.stepId
      const step = stepId ? this.nodes.get(stepId) : undefined
      if (step) {
        step.endedAt = Math.max(step.endedAt ?? ts, ts)
        if (u) {
          const usage = this.usage.get(msgId)!
          step.tokensIn = usage.tin
          step.tokensOut = usage.tout
        }
      }
    }

    const blocks: any[] = Array.isArray(msg.content) ? msg.content : []
    for (const b of blocks) {
      if (!b || typeof b !== "object") continue
      if (b.type === "tool_use") this.onToolUse(b, stream, isMain ? stepId : subParent, ts)
      else if (b.type === "text" && typeof b.text === "string" && b.text.trim()) {
        const text = oneLine(b.text)
        this.think({ type: "text", content: clip(text, 240), timestamp: ts, agentID: stream })
        if (isMain && stepId) {
          this.leafCounter++
          const id = `text-${this.leafCounter}`
          this.nodes.set(id, { id, type: "text", label: clip(text, 48), status: "completed", startedAt: ts, endedAt: ts, durationMs: 0, content: clip(b.text, 4000), parentID: stepId, children: [] })
          this.link(stepId, id, false)
        }
      } else if (b.type === "thinking" || b.type === "redacted_thinking") {
        const tokens: number | undefined = u?.output_tokens_details?.thinking_tokens
        const dur = typeof l.thinkingDurationMs === "number" ? l.thinkingDurationMs : undefined
        this.think({
          type: "reasoning",
          content: tokens ? this.t("Reasoning ({0} tokens)", tokens) : this.t("Reasoning"),
          timestamp: ts,
          agentID: stream,
        })
        if (isMain && stepId) {
          this.leafCounter++
          const id = `reasoning-${this.leafCounter}`
          const start = dur !== undefined ? ts - dur : ts
          const node: DagNode = { id, type: "reasoning", label: this.t("Reasoning"), status: "completed", startedAt: start, endedAt: ts, durationMs: dur ?? 0, parentID: stepId, children: [] }
          if (tokens) node.tokensOut = tokens
          // Reasoning text is redacted in the logs; never show it even if present.
          this.nodes.set(id, node)
          this.link(stepId, id, false)
        }
      }
    }

    if (isMain && typeof msg.stop_reason === "string" && END_REASONS.has(msg.stop_reason)) {
      if (msg.stop_reason === "refusal") this.executionSucceeded = false
      if (!this.openMainTools()) {
        this.finishStep(stepId)
        this.endExecution(ts)
      }
    }
    if (!isMain && typeof msg.stop_reason === "string" && END_REASONS.has(msg.stop_reason) && a.status === "running") a.status = "idle"
    return true
  }

  private onToolUse(b: any, stream: string, parentID: string | undefined, ts: number) {
    const useId: string = typeof b.id === "string" ? b.id : `anon-${this.toolCounter + 1}`
    if (this.toolIds.has(useId)) return
    const name: string = typeof b.name === "string" ? b.name : "tool"
    this.toolCounter++
    const id = `tool-${this.toolCounter}`
    this.toolIds.set(useId, id)
    this.toolStart.set(useId, ts)
    const input = b.input && typeof b.input === "object" && Object.keys(b.input).length ? b.input : undefined
    const node: DagNode = {
      id,
      type: SHELL_TOOLS.has(name) ? "shell" : name === "Skill" ? "skill" : "tool",
      // Skill nodes show the skill's name (e.g. "anthropic-skills:docs"), not "Skill".
      label: name === "Skill" && typeof input?.skill === "string" && input.skill ? clip(input.skill, 80) : name,
      toolName: name,
      status: "running",
      startedAt: ts,
      parentID,
      children: [],
    }
    if (input) node.toolInput = clip(JSON.stringify(input, null, 2), 1200)
    if (AGENT_TOOLS.has(name) && typeof input?.description === "string") node.content = input.description
    this.nodes.set(id, node)
    if (parentID) {
      this.link(parentID, id, true)
      const p = this.nodes.get(parentID)
      if (p?.type === "step" && !p.label.includes(":")) p.label = `${p.label}: ${name}`
    }
    this.agent(stream).toolCalls++
    const summary = inputSummary(name, input)
    this.think({ type: "tool", content: summary ? `${name} · ${summary}` : name, timestamp: ts, agentID: stream, toolName: name })
  }

  private onToolResult(b: any, toolUseResult: any, stream: string, ts: number): boolean {
    const useId: string = b.tool_use_id
    const id = this.toolIds.get(useId)
    if (!id) return false
    const n = this.nodes.get(id)
    if (!n) return false
    const failed = b.is_error === true
    n.status = failed ? "failed" : "completed"
    n.endedAt = ts
    n.durationMs = Math.max(0, ts - (this.toolStart.get(useId) ?? n.startedAt ?? ts))
    const text = resultText(b.content)
    if (text) n.toolOutput = clip(text, 1500)

    // The generating step is done once its tools report back.
    if (stream === MAIN && n.parentID?.startsWith("step-")) this.finishStep(n.parentID)

    if (n.toolName && AGENT_TOOLS.has(n.toolName)) {
      const agentId = toolUseResult && typeof toolUseResult === "object" ? toolUseResult.agentId : undefined
      if (typeof agentId === "string") {
        this.subLinks.set(agentId, useId)
        const sub = this.agents.get(agentId)
        if (sub) sub.status = failed ? "error" : "idle"
      }
    }
    if (failed) {
      this.think({
        type: "error",
        content: this.t("{0} failed: {1}", n.toolName ?? "tool", clip(oneLine(text), 180)),
        timestamp: ts,
        agentID: stream,
        toolName: n.toolName,
      })
    }
    return true
  }
}

const MAX_RUNS = 200

/** Identifier of a run: the uuid of its prompt line. */
export const runIdOf = (l: Line, ts: number) => (typeof l.uuid === "string" && l.uuid ? l.uuid : `run-${ts}`)

/** The visible text of a prompt line (slash command name, or prompt without IDE context). */
export function promptText(l: Line): string {
  const texts = userTexts(l?.message?.content)
  const cmd = /<command-name>([^<]+)<\/command-name>/.exec(texts[0] ?? "")?.[1]
  if (cmd) return cmd.trim()
  return texts
    .filter((s) => !/^<(ide_opened_file|ide_selection|system-reminder)>/.test(s))
    .join("\n")
    .trim()
}

const INTERRUPT = /^\[Request interrupted by user/
const LOCAL_CMD = /^<(local-command-stdout|local-command-caveat|local-command-stderr)>/

/**
 * True for a main-log line that starts a new run: a human prompt (not a tool
 * result, meta line, interrupt marker, local command output or notification).
 * The watcher uses this to skip straight to the last run of a large log.
 */
export function isNewRunPrompt(l: Line): boolean {
  if (!l || l.type !== "user" || l.isMeta || l.isSidechain) return false
  const texts = userTexts(l.message?.content)
  if (!texts.length) return false
  if (INTERRUPT.test(texts[0]) || LOCAL_CMD.test(texts[0])) return false
  const origin = l.origin?.kind
  return !origin || origin === "human"
}

/**
 * Parse JSONL text into objects, skipping blank and malformed lines.
 * Exported for the initial load and for tests.
 */
export function parseLines(text: string): Line[] {
  const out: Line[] = []
  for (const s of text.split(/\r?\n/)) {
    if (!s.trim()) continue
    try {
      const o = JSON.parse(s)
      if (o && typeof o === "object") out.push(o)
    } catch {
      // partial or corrupt line: ignore
    }
  }
  return out
}

/**
 * Build a model from complete files: main log plus subagent logs, applied in
 * timestamp order so subagent work interleaves with the parent as it happened.
 */
export function loadSession(
  id: string,
  main: Line[],
  subs: { agentId: string; lines: Line[]; meta?: SubagentMeta }[] = [],
  t?: Translate,
): SessionModel {
  const model = new SessionModel(id, t)
  for (const s of subs) if (s.meta) model.setSubagentMeta(s.agentId, s.meta)
  type Item = { ts: number; seq: number; stream: string; line: Line }
  const items: Item[] = []
  let seq = 0
  const push = (stream: string, lines: Line[]) => {
    let last = 0
    for (const line of lines) {
      last = tsOf(line, last)
      items.push({ ts: last, seq: seq++, stream, line })
    }
  }
  push(MAIN, main)
  for (const s of subs) push(s.agentId, s.lines)
  items.sort((a, b) => a.ts - b.ts || a.seq - b.seq)
  for (const it of items) {
    if (it.stream === MAIN) model.applyMain(it.line)
    else model.applySub(it.stream, it.line)
  }
  return model
}

export function emptyState(sessionID: string): VizState {
  return {
    sessionID,
    nodes: {},
    edges: [],
    agents: {},
    thoughts: [],
    totalTokensIn: 0,
    totalTokensOut: 0,
    totalCost: 0,
    executionStarted: false,
    executionEnded: false,
    executionSucceeded: true,
  }
}
