// Groups the graph so long sessions stay readable: steps are folded into
// their run (one human prompt) and, inside a run, into plan phases (explore,
// change, verify, …). A folded group is a synthetic step node that the map
// and timeline render like any step; clicking it opens it.
//
// What is open by default: the latest run (as phases) and its latest phase
// (as steps), so live work is always visible. The user's clicks flip that
// default per group (`toggled`).
//
// Pure: no Solid, no DOM, so it can be unit-tested.
import { classify, type PhaseKind } from "../src/classify"
import type { CheckpointSummary, DagNode, GroupInfo, RunInfo } from "../src/types"

export type StepKind = PhaseKind | "respond"

const idNum = (id: string) => Number(/(\d+)$/.exec(id)?.[1] ?? 0)

/** Parse a node's toolInput (JSON, possibly clipped) enough to classify it. */
function toolInput(n: DagNode): Record<string, unknown> | undefined {
  if (!n.toolInput) return undefined
  try {
    return JSON.parse(n.toolInput)
  } catch {
    // Clipped JSON: recover the command, which is all classify() needs.
    const m = /"command"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(n.toolInput)
    if (!m) return undefined
    try {
      return { command: JSON.parse(`"${m[1]}"`) }
    } catch {
      return { command: m[1] }
    }
  }
}

const TOOL_TYPES = new Set(["tool", "shell", "skill"])
/** Which kind wins when a step mixes tools (changing files says most about intent). */
const PRIORITY: StepKind[] = ["change", "verify", "delegate", "vcs", "ask", "plan", "skill", "mcp", "web", "run", "explore", "other", "respond"]

/** The kind of one step, from its own tool calls (not subagent ones). */
export function stepKind(step: DagNode, nodes: Record<string, DagNode>): StepKind {
  const kinds = new Set<StepKind>()
  for (const id of step.children) {
    const n = nodes[id]
    if (n && TOOL_TYPES.has(n.type)) kinds.add(classify(n.toolName ?? n.label, toolInput(n)))
  }
  for (const k of PRIORITY) if (kinds.has(k)) return k
  return "respond"
}

interface Span {
  kind: StepKind
  steps: DagNode[]
}

/** Neutral steps that may be absorbed into a surrounding phase of the same kind. */
const ABSORBABLE = new Set<StepKind>(["explore", "respond", "run", "other"])

/** Consecutive steps of the same kind form a phase; a lone neutral step between two equal phases is absorbed. */
export function phases(steps: DagNode[], nodes: Record<string, DagNode>): Span[] {
  const out: Span[] = []
  for (const s of steps) {
    const kind = stepKind(s, nodes)
    const prev = out.at(-1)
    if (prev && prev.kind === kind) {
      prev.steps.push(s)
      continue
    }
    const before = out.at(-2)
    if (before && before.kind === kind && prev && prev.steps.length === 1 && ABSORBABLE.has(prev.kind) && prev.steps[0].status !== "failed") {
      out.pop()
      before.steps.push(...prev.steps, s)
      continue
    }
    out.push({ kind, steps: [s] })
  }
  // A "respond" step at the very end (the final answer) joins the phase before it.
  if (out.length > 1 && out.at(-1)!.kind === "respond" && out.at(-1)!.steps.length === 1) {
    const last = out.pop()!
    out.at(-1)!.steps.push(...last.steps)
  }
  return out
}

/** Every node hanging off a step (tools, text, reasoning, subagent calls). */
function descendants(nodes: Record<string, DagNode>): Map<string, DagNode[]> {
  const owner = new Map<string, string>() // node id → owning step id
  const stepOf = (n: DagNode): string | undefined => {
    let cur: DagNode | undefined = n
    for (let i = 0; i < 12 && cur; i++) {
      if (cur.type === "step") return cur.id
      const cached = owner.get(cur.id)
      if (cached) return cached
      cur = cur.parentID ? nodes[cur.parentID] : undefined
    }
    return undefined
  }
  const out = new Map<string, DagNode[]>()
  for (const n of Object.values(nodes)) {
    if (n.type === "step") continue
    const s = stepOf(n)
    if (!s) continue
    owner.set(n.id, s)
    if (!out.has(s)) out.set(s, [])
    out.get(s)!.push(n)
  }
  return out
}

function fold(id: string, steps: DagNode[], kids: Map<string, DagNode[]>, group: Omit<GroupInfo, "running">): DagNode {
  const summary: CheckpointSummary = { from: Infinity, to: 0, steps: 0, tools: 0, failed: 0 }
  let start = Infinity
  let end = 0
  let tin = 0
  let tout = 0
  let running = false
  let failedStep = false
  for (const s of steps) {
    const num = idNum(s.id)
    summary.from = Math.min(summary.from, s.summary?.from ?? num)
    summary.to = Math.max(summary.to, s.summary?.to ?? num)
    summary.steps += s.summary?.steps ?? 1
    summary.tools += s.summary?.tools ?? 0
    summary.failed += s.summary?.failed ?? 0
    for (const k of kids.get(s.id) ?? []) {
      if (!TOOL_TYPES.has(k.type)) continue
      summary.tools++
      if (k.status === "failed") summary.failed++
      if (k.status === "running") running = true
    }
    if (s.status === "running") running = true
    if (s.status === "failed") failedStep = true
    if (s.startedAt !== undefined) start = Math.min(start, s.startedAt)
    if (s.endedAt !== undefined) end = Math.max(end, s.endedAt)
    tin += s.tokensIn ?? 0
    tout += s.tokensOut ?? 0
  }
  const node: DagNode = {
    id,
    type: "step",
    label: `Step ${summary.to}`,
    status: running ? "running" : failedStep ? "failed" : "completed",
    children: [],
    summary,
    group: { ...group, running },
  }
  if (start !== Infinity) node.startedAt = start
  if (end) node.endedAt = end
  if (node.startedAt !== undefined && node.endedAt !== undefined) node.durationMs = node.endedAt - node.startedAt
  if (tin) node.tokensIn = tin
  if (tout) node.tokensOut = tout
  return node
}

export interface Grouped {
  nodes: Record<string, DagNode>
  /** Keys of groups that are open (for "collapse" buttons on their members). */
  open: Set<string>
}

/**
 * The grouped view of `nodes`. `toggled` holds the keys of groups whose
 * default open/closed state the user flipped.
 */
export function groupNodes(nodes: Record<string, DagNode>, runs: RunInfo[] = [], toggled: ReadonlySet<string> = new Set()): Grouped {
  const steps = Object.values(nodes)
    .filter((n) => n.type === "step")
    .sort((a, b) => idNum(a.id) - idNum(b.id))
  if (!steps.length) return { nodes, open: new Set() }

  const kids = descendants(nodes)
  const prompts = new Map(runs.map((r) => [r.id, r.prompt]))
  // Runs in step order; steps without a run id form their own leading run.
  const byRun: { key: string; steps: DagNode[] }[] = []
  for (const s of steps) {
    const key = `run:${s.runId ?? "-"}`
    const last = byRun.at(-1)
    if (last && last.key === key) last.steps.push(s)
    else byRun.push({ key, steps: [s] })
  }

  const isOpen = (key: string, byDefault: boolean) => byDefault !== toggled.has(key)
  const out: Record<string, DagNode> = {}
  const open = new Set<string>()
  const keep = (s: DagNode, memberOf: string[]) => {
    out[s.id] = { ...s, groupKeys: memberOf }
    for (const k of kids.get(s.id) ?? []) out[k.id] = k
  }

  byRun.forEach((run, ri) => {
    const lastRun = ri === byRun.length - 1
    const runId = run.key.slice(4)
    const prompt = prompts.get(runId) ?? ""
    if (!isOpen(run.key, lastRun)) {
      const n = fold(`grp-run-${idNum(run.steps[0].id)}`, run.steps, kids, { key: run.key, level: "run", title: prompt })
      out[n.id] = n
      return
    }
    open.add(run.key)
    const spans = phases(run.steps, nodes)
    spans.forEach((span, pi) => {
      const key = `phase:${runId}:${idNum(span.steps[0].id)}`
      const lastPhase = lastRun && pi === spans.length - 1
      if (span.steps.length === 1 || isOpen(key, lastPhase)) {
        if (span.steps.length > 1) open.add(key)
        for (const s of span.steps) keep(s, span.steps.length > 1 ? [key, run.key] : [run.key])
        return
      }
      const n = fold(`grp-phase-${idNum(span.steps[0].id)}`, span.steps, kids, { key, level: "phase", phase: span.kind, title: prompt })
      out[n.id] = n
    })
  })

  // Nodes that belong to no step (rare: orphaned tools) stay visible.
  for (const n of Object.values(nodes)) if (n.type !== "step" && !out[n.id] && !isOwned(n, nodes)) out[n.id] = n
  return { nodes: out, open }
}

function isOwned(n: DagNode, nodes: Record<string, DagNode>): boolean {
  let cur: DagNode | undefined = n
  for (let i = 0; i < 12 && cur?.parentID; i++) {
    cur = nodes[cur.parentID]
    if (cur?.type === "step") return true
  }
  return false
}
