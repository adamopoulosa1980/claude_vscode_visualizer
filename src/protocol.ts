// Messages between the extension host and the webview.
import type { VizState } from "./types"

export interface SessionSummary {
  id: string
  title: string
  directory: string
  status: "busy" | "idle"
  /** Last log write, epoch ms */
  updated: number
  nodes: number
  inWorkspace: boolean
}

export type HostToWebview =
  | { type: "i18n"; locale: string; messages: Record<string, string> }
  | { type: "sessions"; sessions: SessionSummary[]; showAll: boolean }
  | { type: "state"; state: VizState }
  /** "theme": follow the VS Code colour theme; "neon": the original look */
  | { type: "appearance"; value: "theme" | "neon" }

export type WebviewToHost =
  | { type: "ready" }
  /** The session the webview wants to watch (null = none) */
  | { type: "select"; sessionId: string | null }
  | { type: "showAll"; value: boolean }
  /** Open a Markdown distillation of a run of the shown session */
  | { type: "distill"; runId: string }
  /** Generalize a run into a reusable plan with the configured LLM (asks first) */
  | { type: "generalize"; runId: string }
