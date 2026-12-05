import type { DagNode } from "../src/types"
import { fmtClockTime, t, tn, type MessageId } from "./i18n"

// ── Palette ────────────────────────────────────────────────────────────────
export const C = {
  core: "#67e8f9",
  step: "#38bdf8",
  file: "#22d3ee",
  edit: "#a78bfa",
  shell: "#fb923c",
  search: "#facc15",
  web: "#60a5fa",
  task: "#f472b6",
  todo: "#4ade80",
  tool: "#c084fc",
  text: "#34d399",
  reasoning: "#fbbf24",
  skill: "#f472b6",
  mcp: "#2dd4bf",
  ok: "#34d399",
  fail: "#fb7185",
  idle: "#64748b",
  ink: "#e2e8f0",
  dim: "#94a3b8",
  faint: "#475569",
}

export interface ToolLook {
  color: string
  glyph: string
  group: string
}

// Visual identity per tool name — gives the graph real variety
/** "mcp__github__create_issue" → { server: "github", tool: "create_issue" } */
export function mcpParts(name?: string): { server: string; tool: string } | undefined {
  const m = /^mcp__(.+?)__(.+)$/.exec(name ?? "")
  return m ? { server: m[1], tool: m[2] } : undefined
}

export function toolLook(name?: string): ToolLook {
  // MCP tools (from mcp.json / plugins / connectors) get their own identity.
  if (mcpParts(name)) return { color: C.mcp, glyph: "⬡", group: "mcp" }
  const n = (name ?? "").toLowerCase()
  if (/(todo|plan)/.test(n)) return { color: C.todo, glyph: "☰", group: "plan" }
  if (/^(read|view|cat|ls|list)/.test(n)) return { color: C.file, glyph: "◧", group: "read" }
  if (/(write|edit|patch|multiedit|apply)/.test(n)) return { color: C.edit, glyph: "✎", group: "edit" }
  if (/(bash|shell|exec|cmd|powershell|terminal)/.test(n)) return { color: C.shell, glyph: "❯", group: "shell" }
  if (/(grep|glob|search|find|codesearch)/.test(n)) return { color: C.search, glyph: "⌕", group: "search" }
  if (/(web|fetch|http|url|browser)/.test(n)) return { color: C.web, glyph: "◎", group: "web" }
  if (/(task|agent|subagent|delegate)/.test(n)) return { color: C.task, glyph: "◈", group: "agent" }
  if (/skill/.test(n)) return { color: C.skill, glyph: "✦", group: "skill" }
  return { color: C.tool, glyph: "◆", group: "tool" }
}

/** Colour of a plan phase (explore, change, verify, …) in the grouped view. */
export const PHASE_COLOR: Record<string, string> = {
  explore: C.file,
  change: C.edit,
  verify: C.ok,
  run: C.shell,
  vcs: C.shell,
  delegate: C.task,
  ask: C.todo,
  plan: C.todo,
  web: C.web,
  mcp: C.mcp,
  skill: C.skill,
  other: C.tool,
  respond: C.text,
}

export function nodeColor(node: Pick<DagNode, "type" | "status" | "toolName" | "group">): string {
  if (node.status === "failed" && !node.group) return C.fail
  if (node.group) return node.group.level === "phase" ? (PHASE_COLOR[node.group.phase ?? ""] ?? C.step) : C.step
  switch (node.type) {
    case "tool":
      return toolLook(node.toolName).color
    case "step":
      return C.step
    case "text":
      return C.text
    case "reasoning":
      return C.reasoning
    case "shell":
      return C.shell
    case "skill":
      return C.skill
    default:
      return C.core
  }
}

export function nodeGlyph(node: Pick<DagNode, "type" | "toolName">): string {
  if (node.type === "tool") return toolLook(node.toolName).glyph
  if (node.type === "reasoning") return "✧"
  if (node.type === "text") return "¶"
  if (node.type === "shell") return "❯"
  if (node.type === "skill") return "✦"
  return "●"
}

// "Step 3: bash" → "bash"
export function stepCaption(label: string): string {
  const i = label.indexOf(":")
  return i >= 0 ? label.slice(i + 1).trim() : ""
}

// Step labels use a fixed internal format ("Step 3" / "Step 3: Bash") set by
// the reducer; it is never shown as-is, see stepTitle().
export function stepNumber(label: string): string {
  const m = /Step\s+(\d+)/.exec(label)
  return m ? m[1] : "·"
}

type StepLike = Pick<DagNode, "label" | "summary" | "group">

/** What a folded group says about itself: the run prompt, or the phase and its size. */
function groupCaption(node: StepLike): string | undefined {
  const g = node.group
  if (!g || !node.summary) return undefined
  if (g.level === "run") return g.title ? `${g.title.slice(0, 40)}${g.title.length > 40 ? "…" : ""}` : tn("node.groupSteps", node.summary.steps)
  return `${phaseLabel(g.phase ?? "other")} · ${tn("node.groupSteps", node.summary.steps)}`
}

export const phaseLabel = (phase: string) => t(`phase.${phase}` as MessageId)

/** Extra radius for a folded group, growing slowly with its size. */
export const groupBoost = (node: Pick<DagNode, "group" | "summary">) =>
  node.group && node.summary ? Math.min(9, Math.log2(1 + node.summary.steps) * 2) : 0

/** The text inside a step orb: its number, or "+" for a group that opens on click. */
export const stepOrb = (node: StepLike) => (node.group ? "+" : stepNumber(node.label))

/** Localized step title, e.g. "Step 3: Bash" or, for a checkpoint, "Steps 1–25". */
export function stepTitle(node: StepLike): string {
  const g = groupCaption(node)
  if (g) return node.group!.level === "run" ? t("node.runTitle", g) : g
  if (node.summary) return t("node.checkpointTitle", node.summary.from, node.summary.to)
  const cap = stepCaption(node.label)
  const base = t("node.stepTitle", stepNumber(node.label))
  return cap ? `${base}: ${cap}` : base
}

/** Localized caption for a step: its first tool, "thinking…"/"response", or a checkpoint range. */
export function stepCaptionOrState(node: StepLike, running: boolean, live = true): string {
  const g = groupCaption(node)
  if (g) return g
  if (node.summary) return t("node.checkpointTitle", node.summary.from, node.summary.to)
  return stepCaption(node.label) || (running ? t(live ? "node.thinkingLive" : "node.thinking") : t("node.response"))
}

/** Display title for any node. */
export function nodeTitle(node: Pick<DagNode, "type" | "label" | "toolName" | "summary" | "group">): string {
  if (node.type === "step") return stepTitle(node)
  if (node.type === "tool") return node.toolName ?? node.label
  return node.label
}

export const groupLabel = (group: string) => t(`group.${group}` as MessageId)
export const statusLabel = (status: string) => t(`node.status.${status}` as MessageId)

// ── Formatting ─────────────────────────────────────────────────────────────
export function fmtTokens(n: number): string {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(2) + "M"
  if (n >= 10_000) return (n / 1000).toFixed(1) + "K"
  if (n >= 1000) return (n / 1000).toFixed(2) + "K"
  return Math.round(n).toString()
}

export function fmtDuration(ms?: number): string {
  if (ms === undefined || ms < 0) return "—"
  if (ms < 1000) return `${Math.round(ms)}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`
  const m = Math.floor(ms / 60_000)
  const s = Math.floor((ms % 60_000) / 1000)
  return `${m}m ${s.toString().padStart(2, "0")}s`
}

export function fmtClock(ms: number): string {
  const total = Math.max(0, ms)
  const m = Math.floor(total / 60_000)
  const s = Math.floor((total % 60_000) / 1000)
  const t = Math.floor((total % 1000) / 100)
  return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}.${t}`
}

export function fmtTime(ts?: number): string {
  if (ts === undefined) return "—"
  return fmtClockTime(ts)
}

export function hexA(hex: string, a: number): string {
  const h = hex.replace("#", "")
  const r = parseInt(h.slice(0, 2), 16)
  const g = parseInt(h.slice(2, 4), 16)
  const b = parseInt(h.slice(4, 6), 16)
  return `rgba(${r},${g},${b},${a})`
}

export const prefersReducedMotion = (): boolean =>
  typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches
