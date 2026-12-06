# Changelog

All notable changes to Agent Visualizer for Claude Code. Versions follow
[semantic versioning](https://semver.org).

## [0.5.3] - 2026-12-06

### Added
- Ask DeepWiki badge in the description.

## [0.5.2] - 2026-12-06

### Added
- An animated demo of the WebGL neural map at the top of the description.
- Also published to Open VSX (Cursor, Windsurf, VSCodium, Gitpod, Theia).

## [0.5.1] - 2026-12-05

### Fixed
- The Marketplace description showed raw markup: the logo `<picture>` block
  and the `[!NOTE]` marker of the "not an official Anthropic product" note.

### Changed
- No longer marked as a preview.
- Release workflow: GitHub Actions updated (upload-artifact 7, setup-node 7,
  OSV-Scanner 2.7).

## [0.5.0] - 2026-12-05

First public release.

### Live view of Claude Code
- Follows Claude Code's local session logs (CLI, VS Code extension, desktop
  app) and draws steps, tool calls, subagents and tokens as they happen.
- Neural map in 2D, pseudo-3D and WebGL, with a timeline, agent cards, node
  inspector and event stream.
- Subagents in their own orbit; MCP tools in their own colour; Skill calls
  labelled with the skill name.
- Long sessions keep the whole spiral: old steps fold into checkpoints, and
  on open only the last 20 prompts are read.
- Grouped view: earlier runs and plan phases fold into nodes that open on
  click.
- Session picker: follow the latest session or pin one; sessions of the open
  workspace by default, all on request.

### Plans and skills
- Distill a run into a Markdown plan skeleton, locally, with best-effort
  secret redaction.
- Generalize a plan with the local Claude Code CLI or an OpenAI-compatible
  endpoint, only after explicit consent; only the redacted skeleton is sent.
- Save a plan as a Claude Code skill (`SKILL.md`), in the project or in
  personal skills.

### Look and feel
- Follows the VS Code theme (the neural map stays neon), or the original neon
  look.
- Open the panel in a new window for a second monitor, or maximize it.

### Security and supply chain
- Strict webview CSP, no remote resources; session logs never leave the
  machine except the consented, redacted plan.
- CVE scans, dependency review and a Claude security review on every change
  (non-blocking); SBOM and CBOM (CycloneDX 1.6) attached to every release.
- Published to the Visual Studio Marketplace by trusted publishing (OIDC).

[0.5.3]: https://github.com/adamopoulosa1980/claude_vscode_visualizer/releases/tag/v0.5.3
[0.5.2]: https://github.com/adamopoulosa1980/claude_vscode_visualizer/releases/tag/v0.5.2
[0.5.1]: https://github.com/adamopoulosa1980/claude_vscode_visualizer/releases/tag/v0.5.1
[0.5.0]: https://github.com/adamopoulosa1980/claude_vscode_visualizer/releases/tag/v0.5.0
