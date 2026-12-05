// Shared types for the Agent Visualizer plugin

export interface DagNode {
  id: string
  type: "step" | "tool" | "text" | "reasoning" | "shell" | "skill" | "execution"
  label: string
  status: "pending" | "running" | "completed" | "failed"
  startedAt?: number
  endedAt?: number
  durationMs?: number
  // Tool-specific
  toolName?: string
  toolInput?: string
  toolOutput?: string
  // Text/Reasoning
  content?: string
  // Usage
  tokensIn?: number
  tokensOut?: number
  cost?: number
  // Relationships
  parentID?: string
  children: string[]
  /**
   * Set on a checkpoint: a step node that stands for several older steps
   * folded together on long runs, so the spiral keeps its full length.
   */
  summary?: CheckpointSummary
  /** On step nodes: the run (human prompt) the step belongs to. */
  runId?: string
  /** View only (gui/grouping.ts): set on a folded group of steps. */
  group?: GroupInfo
  /** View only: keys of the open groups this step is shown inside. */
  groupKeys?: string[]
}

/** A folded run or plan phase in the grouped view. */
export interface GroupInfo {
  /** Stable key, used to open/close the group */
  key: string
  level: "run" | "phase"
  /** For phases: what kind of work (explore, change, verify, …, respond) */
  phase?: string
  /** The run's prompt (clipped) */
  title: string
  running: boolean
}

/** One human prompt and the work it triggered. */
export interface RunInfo {
  /** uuid of the prompt line in the session log */
  id: string
  startedAt: number
  /** First line of the prompt, clipped */
  prompt: string
}

export interface CheckpointSummary {
  /** First and last step number folded into this node */
  from: number
  to: number
  steps: number
  tools: number
  failed: number
}

export interface AgentStatus {
  id: string
  name: string
  status: "idle" | "running" | "error"
  tokensIn: number
  tokensOut: number
  cost: number
  steps: number
  toolCalls: number
}

export interface ThoughtEntry {
  id: string
  type: "reasoning" | "text" | "tool" | "system" | "error"
  content: string
  timestamp: number
  agentID?: string
  toolName?: string
}

export interface VizState {
  sessionID: string
  nodes: Record<string, DagNode>
  edges: { from: string; to: string }[]
  agents: Record<string, AgentStatus>
  thoughts: ThoughtEntry[]
  totalTokensIn: number
  totalTokensOut: number
  totalCost: number
  executionStarted: boolean
  executionEnded: boolean
  executionSucceeded: boolean
  startedAt?: number
  endedAt?: number
  /** Runs in the loaded window, oldest first */
  runs?: RunInfo[]
}
