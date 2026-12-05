# Contributing

Thanks for your interest. Ideas, bug reports, translations and code are all
welcome, from a one-line typo fix to a new view of the agent's work.

## Ways to help

- **Share an idea.** Open a [feature request](../../issues/new?template=feature_request.yml).
  Say what you want to see or do, and why it would help when you work with an
  agent. A rough sketch is plenty.
- **Report a bug.** Open a [bug report](../../issues/new?template=bug_report.yml).
- **Translate the UI.** Add `l10n/bundle.l10n.<lang>.json` (and optionally
  `package.nls.<lang>.json`); see [Languages](README.md#languages-i18n).
- **Pick up an idea from the list** in the README
  ([Ideas we'd love help with](README.md#ideas-wed-love-help-with)), or an issue
  labelled `good first issue`.
- **Security issues** go privately to [info@assert.gr](mailto:info@assert.gr),
  never in a public issue (see [SECURITY.md](SECURITY.md)).

## Never share session logs

Claude Code session logs contain your private conversations, file contents
and command output. **Do not attach them to issues or pull requests.** If a
bug needs a log to reproduce, turn it into a sanitized fixture first: every
prompt, text, path and output is replaced by a placeholder and only the
structure is kept.

```
node scripts/sanitize-fixture.mjs ~/.claude/projects/<project>/<session>.jsonl <name>
```

Review the result in `test/fixtures/<name>/` before attaching it.

## Development setup

Requirements: Node.js 20 or newer and VS Code 1.90 or newer.

```
npm install
npm run build        # extension (esbuild) + webview (Vite) → dist/
npm test             # vitest
npm run typecheck
npm run l10n:check
```

Press **F5** in VS Code to start an Extension Development Host with the
extension loaded, then run **Agent Visualizer: Open**.

`npm run screenshots` and `npm run demo-gif` regenerate the README images and animation from a synthetic demo
session (`scripts/demo-session.ts`), never from real logs.

## Branches (git flow)

| Branch | What it is |
|---|---|
| `master` | Released code only. Every release is a tag `vX.Y.Z` on `master`. |
| `develop` | Where work comes together. **Open pull requests against `develop`.** |
| `feature/<short-name>` | New work, branched from `develop`, merged back by pull request. |
| `fix/<short-name>` | Bug fixes for the next release, same as features. |
| `release/<X.Y.Z>` | Release preparation from `develop`: version bump, notes. Merged into `master` (tagged) and back into `develop`. |
| `hotfix/<X.Y.Z>` | Urgent fix from `master`, merged into `master` (tagged) and `develop`. |

```
git switch develop && git pull
git switch -c feature/my-idea
# … commit …
git push -u origin feature/my-idea     # then open a pull request into develop
```

Nobody pushes directly to `master` or `develop`; everything goes through a
pull request with a green CI.

Pushing a tag `vX.Y.Z` (it must match `package.json`) publishes the release:
`release.yml` attaches the `.vsix`, SBOMs and CBOM to a GitHub release, then
`publish.yml` sends that same `.vsix` to the Visual Studio Marketplace and
Open VSX by trusted publishing. Only maintainers push tags.

## Pull requests

- Keep a pull request to one change, and say in the description what it does
  and how you checked it.
- Add or update tests for behaviour changes (`test/`). Parsing and grouping
  are pure functions on purpose, so they are easy to test.
- No hard-coded user-visible text: use `t()` / `tn()` in the webview and
  `vscode.l10n.t()` in the extension (`npm run l10n` regenerates the bundle).
- Keep the privacy rules: no network access except the consented
  generalization, no remote resources in the webview, nothing from the logs
  written anywhere but the panel.
- `npm run typecheck`, `npm test` and `npm run l10n:check` must pass; CI runs
  them too. Security scans in CI report but never block.

The project's design decisions are written down in [CLAUDE.md](CLAUDE.md);
read it before larger changes. It is also what a coding agent working on this
repository reads first.

## Conduct

Be kind and assume good intent. See [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

By contributing you agree that your contribution is licensed under the
[MIT License](LICENSE) of this project.
