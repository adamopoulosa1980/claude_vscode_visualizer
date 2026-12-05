# Security policy

## Reporting a vulnerability

Please report vulnerabilities privately by email to
**[info@assert.gr](mailto:info@assert.gr)**, not in a public issue. Include
the version, what you found, and how to reproduce it. You will get an answer,
and a fix will be released with a note in the release.

## What matters most here

Agent Visualizer for Claude Code reads Claude Code session logs, which contain private
conversations, prompts, tool inputs and outputs. Reports about any of these
are especially welcome:

- log content leaving the machine other than through the consented
  generalization of a redacted skeleton
- script or HTML injection into the webview from log content
- reading files outside the configured projects folder
- the API key of the custom LLM provider leaking (logs, errors, redirects)
- secrets surviving the redaction of distilled skeletons

The checklist every change is reviewed against is in
[`.claude/agents/security-reviewer.md`](.claude/agents/security-reviewer.md).

## Supported versions

The latest release. Each release carries its SBOM and CBOM (CycloneDX 1.6).
