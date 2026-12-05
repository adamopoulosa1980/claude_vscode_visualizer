// English source strings for the webview UI. This is the single source of
// truth for webview text and the fallback for every other language.
//
// Translations live in l10n/bundle.l10n.<lang>.json, keyed by these ids.
// The extension host reads the active bundle and posts the translated table
// to the webview (see src/l10n.ts).
//
// Placeholders: {0}, {1}, ...
// Plurals: ids ending in ".one" / ".other" (add ".zero", ".two", ".few",
// ".many" in a translation if the language needs them; Intl.PluralRules
// picks the category).
export const en = {
  // Top bar
  "hud.title": "CLAUDE AGENT VISUALIZER",
  "hud.session": "SID {0}",
  "hud.status.running": "LIVE",
  "hud.status.done": "COMPLETE",
  "hud.status.error": "FAULT",
  "hud.status.idle": "STANDBY",
  "hud.tokens": "Tokens",
  "hud.rate": "{0}/s",
  "hud.split": "in {0} · out {1}",
  "hud.in": "in {0}",
  "hud.out": "out {0}",
  "hud.steps": "Steps",
  "hud.tools": "Tools",
  "hud.agents": "Agents",
  "hud.active": "Active",

  // Tabs and empty panes
  "tab.map": "Map",
  "tab.timeline": "Timeline",
  "tab.agents": "Agents",
  "tab.stream": "Stream",
  "empty.title": "AWAITING SIGNAL",
  "empty.sub": "Start a Claude Code session to see it here",
  "empty.events.title": "NO EVENTS",
  "empty.events.sub": "Steps and tool calls will appear here live",
  "empty.agents.title": "NO AGENTS",
  "empty.agents.sub": "No agent has run in this session yet",
  "empty.stream.title": "SILENCE",
  "empty.stream.sub": "The thought stream is empty",

  // Neural map
  "map.title": "NEURAL MAP",
  "map.nodes": "nodes",
  "map.nodesWebgl": "nodes · webgl",
  "map.to2d": "Back to 2D",
  "map.to3d": "3D view (drag to rotate)",
  "map.flat": "Flat view (2D)",
  "map.pseudo3d": "Pseudo-3D (canvas)",
  "map.webgl": "Full 3D (WebGL)",
  "map.autofit": "Auto-fit (double-click)",
  "map.zoomIn": "Zoom in",
  "map.zoomOut": "Zoom out",
  "map.emptySub": "The graph will bloom once a run starts",
  "map.loadingWebgl": "LOADING WEBGL",
  "map.webglUnavailable": "WEBGL UNAVAILABLE",
  "map.webglFallback": "Falling back to the 3D canvas view…",
  "map.legend.fail": "fail",

  // Tool groups (also used as legend labels)
  "group.step": "step",
  "group.plan": "plan",
  "group.read": "read",
  "group.edit": "edit",
  "group.shell": "shell",
  "group.search": "search",
  "group.web": "web",
  "group.agent": "agent",
  "group.skill": "skill",
  "group.mcp": "mcp",
  "group.tool": "tool",

  // Nodes
  "node.stepTitle": "Step {0}",
  "node.runTitle": "Prompt: {0}",
  "node.groupSteps.one": "{0} step",
  "node.groupSteps.other": "{0} steps",

  // Plan phases (grouped view)
  "phase.explore": "Explore",
  "phase.change": "Change",
  "phase.verify": "Verify",
  "phase.run": "Run",
  "phase.vcs": "Version control",
  "phase.delegate": "Delegate",
  "phase.ask": "Ask",
  "phase.plan": "Plan",
  "phase.web": "Web",
  "phase.mcp": "MCP",
  "phase.skill": "Skill",
  "phase.other": "Other",
  "phase.respond": "Respond",
  "map.grouped": "Grouped by prompt and plan phase. Click a + node to open it. Click to show every step.",
  "map.ungrouped": "Every step is shown. Click to group by prompt and plan phase.",
  "map.collapseAll": "Close all opened groups",
  "inspector.collapsePhase": "Close this phase",
  "inspector.collapseRun": "Close this prompt",
  "inspector.group": "Click the node to open this group",
  "node.checkpointTitle": "Steps {0}–{1}",
  "node.folded.one": "{0} step folded into this checkpoint",
  "node.folded.other": "{0} steps folded into this checkpoint",
  "node.failedTools.one": "{0} failed tool",
  "node.failedTools.other": "{0} failed tools",
  "node.type.checkpoint": "CHECKPOINT",
  "node.thinking": "thinking",
  "node.thinkingLive": "thinking…",
  "node.response": "response",
  "node.tools.one": "{0} tool",
  "node.tools.other": "{0} tools",
  "node.type.step": "STEP",
  "node.type.tool": "TOOL",
  "node.type.text": "TEXT",
  "node.type.reasoning": "REASONING",
  "node.type.shell": "SHELL",
  "node.type.skill": "SKILL",
  "node.type.execution": "EXECUTION",
  "node.status.running": "Running",
  "node.status.completed": "Completed",
  "node.status.failed": "Failed",
  "node.status.pending": "Pending",

  // Inspector
  "inspector.close": "Close",
  "inspector.start": "Start",
  "inspector.end": "End",
  "inspector.duration": "Duration",
  "inspector.tools": "Tools",
  "inspector.id": "ID",
  "inspector.mcpServer": "MCP server {0}",
  "inspector.tokens": "Tokens",
  "inspector.input": "INPUT",
  "inspector.output": "OUTPUT",
  "inspector.content": "CONTENT",
  "inspector.redacted": "Reasoning content is not stored in the session log.",
  "inspector.distill": "Distill this run as Markdown",
  "inspector.distillHint": "Open a reusable plan skeleton of this prompt: phases, pitfalls, files and commands",
  "inspector.generalize": "Generalize into a reusable plan (LLM)",
  "inspector.generalizeHint": "Send the distilled skeleton of this run to the configured LLM (Claude Code or a custom endpoint). You are asked first.",
  "inspector.copy": "copy",
  "inspector.copied": "✓ copied",

  // Agents
  "agent.status.running": "RUNNING",
  "agent.status.idle": "IDLE",
  "agent.status.error": "ERROR",
  "agent.steps.one": "{0} step",
  "agent.steps.other": "{0} steps",
  "agent.tools.one": "{0} tool",
  "agent.tools.other": "{0} tools",

  // Thought stream tags
  "stream.tag.reasoning": "THINK",
  "stream.tag.text": "SAY",
  "stream.tag.tool": "TOOL",
  "stream.tag.system": "SYS",
  "stream.tag.error": "ERR",

  // Session picker
  "picker.choose": "Choose session",
  "picker.auto": "AUTO",
  "picker.pin": "PIN",
  "picker.none": "no session",
  "picker.followActive": "Automatic: follow the most recent session",
  "picker.empty": "No Claude Code sessions found",
  "picker.emptyWorkspace": "No sessions for this workspace yet",
  "picker.showAll": "Show sessions outside this workspace",
} as const

export type MessageId = keyof typeof en
export type Messages = Partial<Record<string, string>>
