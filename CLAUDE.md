# Claude VS Code Visualizer

Build a VS Code extension that shows live what Claude Code is doing: steps,
tool calls, subagents, tokens. It runs in a webview panel next to the Claude
Code extension's chat, using the UI of an existing OpenCode plugin.

## Background

The user already has an OpenCode plugin that does this for OpenCode:

    %USERPROFILE%\.config\opencode\agent-visualizer-v1

- `src/plugin.ts`: an OpenCode 1 plugin. Its `event` hook passes OpenCode bus
  events to the reducer.
- `src/server/reducer.ts`: turns OpenCode events (`session.*`,
  `message.updated`, `message.part.updated` with `step-start`/`step-finish`/
  `tool`/`reasoning`/`text` parts) into `VizState`.
- `src/server/hub.ts`: a `node:http` server that serves `dist/web` and sends
  state over SSE (`/api/stream`, `/api/sessions`, `/api/state`), with a
  debounce of 120 ms for state and 400 ms for the session list.
- `src/types.ts`: `DagNode`, `AgentStatus`, `ThoughtEntry`, `VizState`.
- `src/gui/*`: the UI, written in **Solid** (not React) and built with Vite plus
  `vite-plugin-solid`. It includes NeuralMap in 2D, pseudo-3D and WebGL
  (three.js, loaded only when selected), Timeline, Hud, AgentCards,
  NodeInspector and ThoughtStream.
- `src/web/*`: the shell for the standalone page.

Its README is in Greek. Read it, along with `reducer.ts` and `types.ts`, before
starting.

Claude Code has no in-process event bus a third-party extension can hook into,
and the Claude Code VS Code extension's source is not public. **The event
source is the session log Claude Code writes to disk.** The CLI, the VS Code
extension and the desktop app all write it.

## Event source: session logs

    %USERPROFILE%\.claude\projects\<project-slug>\<session-id>.jsonl
    %USERPROFILE%\.claude\projects\<project-slug>\<session-id>\subagents\agent-<agentId>.jsonl
    %USERPROFILE%\.claude\projects\<project-slug>\<session-id>\subagents\agent-<agentId>.meta.json

`<project-slug>` is the cwd with `:` and path separators replaced by `-`, for
example `c--Development-Sources-claude-code`.

One JSON object per line. These facts were checked against real files on this
machine in December 2026. The format is undocumented and changes between
versions, so parse defensively and ignore line types you don't know.

- Common fields: `type`, `uuid`, `parentUuid`, `timestamp` (ISO),
  `sessionId`, `cwd`, `gitBranch`, `version`, `entrypoint` (`claude-vscode`
  for the VS Code extension), and `isSidechain` (true in subagent logs).
- `type: "user"`: `message.content` is a string or array. Holds the user's
  prompt `text` blocks and `tool_result` blocks (`tool_use_id`, `content`,
  `is_error`). The `toolUseResult` field at the top level of the entry carries
  structured results. For a subagent call it includes `agentId`.
- `type: "assistant"`: `message` has `id`, `model`, `content`, `stop_reason`
  and `usage`. Content blocks are `thinking`, `text` and `tool_use` (`id`,
  `name`, `input`).
  - **One API message is split across several lines**, one content block per
    line, all with the same `message.id` and the same `usage` repeated.
    Count tokens once per `message.id`.
  - The `usage` fields are `input_tokens`, `cache_creation_input_tokens`,
    `cache_read_input_tokens` and `output_tokens`.
  - **`thinking` blocks have empty text**: the reasoning is redacted. Show a
    reasoning node with its token count and timing, never its content.
- Subagents: the parent log has a `tool_use` named `Agent` (older versions:
  `Task`) with input `description`, `subagent_type` and `prompt`. Its
  `tool_result` line has `toolUseResult.agentId`, which names
  `subagents/agent-<agentId>.jsonl`. The `.meta.json` file has `agentType`,
  `description`, `toolUseId` (which links to the parent `tool_use`),
  `model`, `spawnDepth` and `finished`.
- There are many other line types (`attachment`, `queue-operation`,
  `file-history-snapshot`, `ai-title`, `last-prompt`, `api-request*`,
  `data-flow-records`, …). Skip them, except that `ai-title` is useful as a
  session title.
- No cost is logged. If the UI needs cost, calculate it from a per-model price
  table, or hide it.
- Lines are written when a content block finishes, not as tokens stream. Tool
  start (`tool_use`) and end (`tool_result`) arrive close to real time.

## Mapping to `VizState`

| Log | VizState |
|---|---|
| user prompt `text` (not a `tool_result`) | new `step` node, execution started |
| assistant `tool_use` | `tool` node, `running`, `toolName`/`toolInput` |
| user `tool_result` matched by `tool_use_id` | tool node `completed`/`failed` (`is_error`), `toolOutput`, `durationMs` from the timestamps |
| assistant `text` | `text` node + `ThoughtEntry` |
| assistant `thinking` | `reasoning` node (empty content) |
| `usage` (once per `message.id`) | node, agent and session token totals |
| `Agent`/`Task` tool + subagent log | child agent in `agents`, its nodes with `parentID` set to the tool node (the subagent orbit and timeline indent) |
| `stop_reason: "end_turn"` with no open tools | execution ended, agent `idle` |
| `Bash`/`PowerShell` tools | `shell` node type; `Skill` tool → `skill` |

## Architecture

```
src/extension.ts        activate(): command "Agent Visualizer: Open", status bar item
src/watcher.ts          watch ~/.claude/projects recursively; follow each .jsonl
                        from the last byte read and split it into complete lines
                        (keep the partial last line in a buffer); handle new
                        subagent files
src/reducer.ts          NEW: JSONL lines → VizState per session (replaces the
                        OpenCode reducer; same output types)
src/types.ts            copied from agent-visualizer-v1
src/panel.ts            WebviewPanel (ViewColumn.Beside, retainContextWhenHidden),
                        debounced postMessage of {sessions} / {state}
gui/                    copied from agent-visualizer-v1/src/gui, plus a small
                        entry that receives state via window 'message' events
                        instead of EventSource
```

- Session picker: AUTO follows the most recently written log, as the original
  does. PIN keeps one session. By default list only sessions whose `cwd` is
  inside the open workspace folders, with a toggle to show all.
- When a session is opened, read the whole existing file first, then follow
  new lines.
- The webview needs a strict CSP. Load the built assets through
  `webview.asWebviewUri`. three.js must be bundled locally, with no CDN, as in
  the original.
- Two builds: esbuild for the extension (CommonJS, `vscode` external), Vite
  plus `vite-plugin-solid` for the webview into `dist/webview`.
- Use Node's `fs` for watching, not `vscode.workspace.createFileSystemWatcher`,
  because the logs are outside the workspace. On Windows, `fs.watch` with
  `recursive: true` works. Also poll the active file's size every ~1 s as a
  fallback.
- Optional later: a standalone browser mode that reuses `hub.ts` from the
  original. Possibly `settings.json` hooks (`PreToolUse`, `PostToolUse`,
  `SubagentStop`, `Stop`) for exact timing. Not part of v1.

## Order of work

1. Scaffold: `package.json` (VS Code engine, `contributes.commands`),
   `tsconfig`, esbuild and Vite configs, `.vscode/launch.json` for F5
   (Extension Development Host).
2. Copy `types.ts` and `gui/`, and get the webview rendering an empty
   `VizState`.
3. Reducer plus unit tests (vitest) run against real `.jsonl` samples. Copy a
   few from `%USERPROFILE%\.claude\projects` into `test/fixtures/`, with any
   sensitive content removed. Include one with subagents, for example from
   `c--Development-Sources-confluence2md`.
4. Watcher, then connect watcher → reducer → panel, and test live in the
   Extension Development Host while using Claude Code in it.
5. Session picker, workspace filter, and package with `vsce package`.

## Notes

- This project is separate from `C:\Development\Sources\claude-code`, which is
  a clone of Anthropic's public repo. Don't change that clone for this work.
- Copy the GUI from the original for now. A shared package for both projects
  can come later if they drift apart.
- Logs contain private conversation content. Never send them anywhere (the
  only exception is the consented generalization of a redacted skeleton,
  see Decisions), and keep the webview offline (no remote resources).

## Decisions (December 2026)

- **English only, fully localizable.** No user-visible string is hard-coded:
  webview text goes through `t()`/`tn()` with ids from `gui/i18n/en.ts`;
  extension text through `vscode.l10n.t()`; manifest text through
  `package.nls.json`. Translations go in `l10n/bundle.l10n.<lang>.json`.
  `npm run l10n:check` fails on non-English text in `src/` or `gui/`.
  Step labels in `VizState` use a fixed internal format (`Step N: Tool`);
  the GUI localizes them (`stepTitle`).
- **Continuity.** A new prompt does not clear the graph. Long sessions fold
  old steps into checkpoint nodes (`DagNode.summary`) so the spiral keeps
  its full length with bounded memory. On open, only the last 20 prompts
  (≤ 32 MB) are read, scanning backwards.
- **Grouped view** (`gui/grouping.ts`, pure and tested). It is view-only
  and on by default: earlier runs fold into one node, and the current run
  into plan phases (`src/classify.ts`, shared with `distill.ts`). A click
  on a `+` group opens it, and the live run and phase stay open. Group
  nodes are synthetic `step` nodes with `summary` + `group`. `▦` toggles the
  grouping, and `⊟` resets opened groups.
- **Appearance.** `claudeAgentVisualizer.appearance`: `theme` (default)
  maps the panel onto `--vscode-*` variables (`gui/themeStyles.ts`, under
  `html[data-aviz="theme"]`). `neon` keeps the original look. The neural
  map stays neon in both modes: the user prefers it, and `.nm-wrap`
  restores the neon variables.
- **Second monitor.** Commands and title-bar buttons move the panel to a new
  window (`workbench.action.moveEditorToNewWindow`) or maximize its group.
- **The heart of the spiral** is a compass inside a glass sphere
  (`gui/components/sigil.ts` for the canvas map, built in 3D in
  `NeuralMap3D.tsx`). It draws the first circle, the Seed of Life grows inside
  it in gold, and light falls from above. It replaced the original core orb.
- **MCP tools** (`mcp__<server>__<tool>`) have their own group/colour.
- **Security pipeline is non-blocking.** Only the build job gates. CVE scans,
  BOMs and the Claude security review report; remediation opens a PR.
  SBOM + CBOM (CycloneDX 1.6) are generated for every release tag.
- `solid-js` and `three` are `dependencies` (bundled into the shipped
  webview) so the runtime SBOM lists exactly what ships.
- **Run distillation (level 1).** `src/distill.ts` turns one run's raw log
  lines (not `VizState`) into a Markdown plan skeleton: phases, pitfalls,
  files, commands, subagents, outcome. Deterministic, local, with
  best-effort secret redaction; it opens as an unsaved document. Runs are
  identified by the prompt line's `uuid` (`VizState.runs`, `DagNode.runId`).
- **Run generalization (level 2).** `src/generalize.ts` sends the redacted
  skeleton, never raw logs, to the provider chosen in
  `claudeAgentVisualizer.generalize.provider`: `claude` (the local Claude Code
  CLI, no tools, no session persistence) or `custom` (an OpenAI-compatible
  endpoint, for example `https://atlas.assert.gr/v1` with model `atlas-fast`).
  It runs only when the user starts it and confirms a consent dialog (or has
  chosen to always trust that destination). Settings are user-scoped, the API
  key lives in SecretStorage, HTTPS is required except for localhost, and
  redirects are refused. Instructions go in the user message, because some
  agent platforms ignore the caller system prompt. This is the only outbound
  path in the extension.
- **Save as Skill.** `src/skill.ts` (pure) and `src/skillView.ts` write a
  plan as `<skills>/<name>/SKILL.md`, in the project or in personal skills,
  with `name` and `description` frontmatter. Skill tool calls are labelled
  with the skill name, and the skeleton lists them under *Skills used*. The
  injected skill body (an `isMeta` line) is never copied into the skeleton.
- **Commit attribution.** The project is maintained by atlas, a self-evolving
  agent project run by Alex Adamopoulos at assert.gr. Commits are authored
  as `Alex Adamopoulos <info@assert.gr>` (the repository's git identity),
  and every commit message ends with one trailer block, with no blank line
  between the lines (otherwise GitHub only reads the last one):

  ```
  Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
  Co-Authored-By: atlas <info@assert.gr>
  ```
- **Git flow.** `master` holds releases only (tags `vX.Y.Z`); `develop` is
  the integration branch. Work happens on `feature/*` or `fix/*` branched
  from `develop` and merges back by pull request. `release/X.Y.Z` and
  `hotfix/X.Y.Z` merge into `master` (tagged) and back into `develop`. Never
  commit directly to `master` or `develop`. Security remediation PRs target
  `develop`.
- **Tests on Windows:** run `npm test` (`scripts/vitest.mjs`), not bare
  `npx vitest`. Vitest 5 loads its runner twice when the working folder starts
  with a lower-case drive letter (`c:…`), and every suite fails with
  "reading config".
- **Never commit or package credential files** (`atlas_creds.txt`,
  `*creds*`, `.env*`): they are in `.gitignore` and `.vscodeignore`.
