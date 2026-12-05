// Classifies tool calls into plan phases (explore, change, verify, …).
// Shared by the distillation (src/distill.ts) and the webview grouping
// (gui/grouping.ts). No dependencies.

export type PhaseKind = "explore" | "change" | "verify" | "run" | "vcs" | "delegate" | "ask" | "plan" | "web" | "mcp" | "skill" | "other"

// Shell commands are classified per segment (split on && || ; |), by the
// program at the start of each segment, not by words anywhere in it.
const VERIFY_SEG =
  /^(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|build|typecheck|lint|check|package|audit|l10n:check)\b|^npx\s+(?:vitest|jest|tsc|eslint|vsce|playwright|mocha)\b|^(?:vitest|jest|tsc|eslint|pytest|mypy|ruff|tox|make|mvn|gradle|ctest)\b|^(?:cargo|go|dotnet)\s+(?:test|build|check|vet)\b|^python3?\s+-m\s+(?:pytest|unittest|mypy)\b/i
const READ_SEG =
  /^(?:cat|head|tail|less|grep|rg|ag|find|fd|ls|dir|tree|wc|stat|file|which|where|echo|pwd|du|diff|jq|sed\s+-n|awk|sort|uniq|Get-Content|Get-ChildItem|Select-String|Test-Path|Get-Item|type)\b/i
const VCS_SEG = /^(?:git|gh)\s/i
const ENV_SEG = /^(?:cd|pushd|popd|set|export|source|\.|Set-Location)\b/i

/** Split a shell command on && || ; | and newlines, outside quotes. */
function shellSegments(cmd: string): string[] {
  const out: string[] = []
  let cur = ""
  let quote: string | null = null
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i]
    if (quote) {
      if (c === quote) quote = null
      else if (c === "\\" && quote === '"' && i + 1 < cmd.length) cur += c + cmd[++i]
      else cur += c
      if (quote) continue
      cur += c
      continue
    }
    if (c === '"' || c === "'") {
      quote = c
      cur += c
    } else if (c === ";" || c === "\n" || c === "|" || (c === "&" && cmd[i + 1] === "&")) {
      out.push(cur)
      cur = ""
      if ((c === "|" || c === "&") && cmd[i + 1] === c) i++
    } else cur += c
  }
  out.push(cur)
  return out
}

export function classifyShell(cmd: string): PhaseKind {
  const segs = shellSegments(cmd)
    .map((s) => s.trim().replace(/^(?:[A-Z_][A-Z0-9_]*=\S*\s+)+/, "")) // leading VAR=value
    .filter((s) => s && !ENV_SEG.test(s))
  if (!segs.length) return "run"
  if (segs.some((s) => VERIFY_SEG.test(s))) return "verify"
  if (VCS_SEG.test(segs[0])) return "vcs"
  if (segs.every((s) => READ_SEG.test(s) || VCS_SEG.test(s) || /^git\s+(?:status|log|diff|show)\b/.test(s))) return "explore"
  return "run"
}

export function classify(name: string, input: Record<string, unknown> | undefined): PhaseKind {
  if (/^mcp__/.test(name)) return "mcp"
  switch (name) {
    case "Read":
    case "Grep":
    case "Glob":
    case "LS":
    case "NotebookRead":
    case "ToolSearch":
      return "explore"
    case "Edit":
    case "Write":
    case "MultiEdit":
    case "NotebookEdit":
      return "change"
    case "Agent":
    case "Task":
      return "delegate"
    case "AskUserQuestion":
      return "ask"
    case "TodoWrite":
    case "EnterPlanMode":
    case "ExitPlanMode":
      return "plan"
    case "WebFetch":
    case "WebSearch":
      return "web"
    case "Skill":
      return "skill"
    case "Bash":
    case "PowerShell":
      return classifyShell(typeof input?.command === "string" ? input.command : "")
    default:
      return "other"
  }
}
