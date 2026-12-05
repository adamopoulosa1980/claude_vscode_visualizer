import os from "node:os"
import path from "node:path"
import * as vscode from "vscode"
import { showDistillation } from "./distillView"
import { forgetTrusted, generalizeRun, offerApiKeyIfMissing, setApiKey } from "./generalizeView"
import { reducerT } from "./l10n"
import { saveAsSkill } from "./skillView"
import { VisualizerPanel } from "./panel"
import { inWorkspace, SessionStore } from "./watcher"

/** UNC / device paths (\\host\share, //host/share, \\?\…): never touched, see isLocalPath. */
const isRemoteLikePath = (p: string) => /^[\\/]{2}/.test(p)

/** Where Claude Code writes its session logs. */
export function projectsDir(output?: vscode.LogOutputChannel): string {
  const defaultDir = () => {
    const configDir = process.env.CLAUDE_CONFIG_DIR?.trim()
    return path.join(configDir && !isRemoteLikePath(configDir) ? configDir : path.join(os.homedir(), ".claude"), "projects")
  }
  // Machine-scoped setting: workspace settings cannot set it (a cloned repo
  // must not be able to point the extension at a network share).
  const configured = vscode.workspace.getConfiguration("claudeAgentVisualizer").inspect<string>("projectsDir")?.globalValue?.trim()
  if (!configured) return defaultDir()
  const resolved = path.resolve(configured.replace(/^~(?=$|[\\/])/, os.homedir()))
  if (isRemoteLikePath(configured) || isRemoteLikePath(resolved)) {
    output?.warn(vscode.l10n.t("Ignoring network path in claudeAgentVisualizer.projectsDir; using the default folder."))
    return defaultDir()
  }
  return resolved
}

export function activate(context: vscode.ExtensionContext) {
  const output = vscode.window.createOutputChannel(vscode.l10n.t("Agent Visualizer"), { log: true })
  context.subscriptions.push(output)

  let store = createStore()
  void store.start()

  function createStore() {
    return new SessionStore(projectsDir(output), {
      t: reducerT,
      log: (m) => output.warn(m),
      onSessions: () => {
        VisualizerPanel.current?.scheduleSessions()
        updateStatusBar()
      },
      onState: () => VisualizerPanel.current?.scheduleState(),
    })
  }

  // ── status bar ────────────────────────────────────────────────────────
  const item = vscode.window.createStatusBarItem("claudeAgentVisualizer.status", vscode.StatusBarAlignment.Right, 100)
  item.name = vscode.l10n.t("Agent Visualizer")
  item.command = "claudeAgentVisualizer.open"
  context.subscriptions.push(item)
  let lastBusy = -1
  function updateStatusBar() {
    if (!vscode.workspace.getConfiguration("claudeAgentVisualizer").get<boolean>("showStatusBar", true)) {
      item.hide()
      return
    }
    const folders = (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath)
    const busy = store.list().filter((s) => s.busy && (folders.length === 0 || inWorkspace(s.cwd, folders))).length
    if (busy !== lastBusy) {
      lastBusy = busy
      item.text = busy > 0 ? `$(loading~spin) ${vscode.l10n.t("Claude")}` : `$(pulse) ${vscode.l10n.t("Claude")}`
      item.tooltip =
        busy > 0
          ? vscode.l10n.t("Claude Code is working ({0} active). Click to open the Agent Visualizer.", busy)
          : vscode.l10n.t("Open the Agent Visualizer")
    }
    item.show()
  }
  updateStatusBar()

  /** The session shown in the panel, else the most recent one of this workspace. */
  function defaultSession(): string | undefined {
    if (store.activeId) return store.activeId
    const folders = (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath)
    return store.list().find((s) => folders.length === 0 || inWorkspace(s.cwd, folders))?.id
  }

  // ── commands ──────────────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand("claudeAgentVisualizer.open", () => {
      VisualizerPanel.show(context, store)
    }),
    // A second monitor: move the panel into its own VS Code window (1.85+),
    // or maximize it inside the current one. Both act on the active editor.
    vscode.commands.registerCommand("claudeAgentVisualizer.openInNewWindow", async () => {
      const panel = VisualizerPanel.show(context, store)
      panel.focus()
      await new Promise((r) => setTimeout(r, 150))
      await vscode.commands.executeCommand("workbench.action.moveEditorToNewWindow")
    }),
    vscode.commands.registerCommand("claudeAgentVisualizer.toggleMaximized", async () => {
      const panel = VisualizerPanel.show(context, store)
      panel.focus()
      await new Promise((r) => setTimeout(r, 150))
      await vscode.commands.executeCommand("workbench.action.toggleMaximizeEditorGroup")
    }),
    vscode.commands.registerCommand("claudeAgentVisualizer.distillLastRun", () => showDistillation(store, defaultSession())),
    vscode.commands.registerCommand("claudeAgentVisualizer.generalizeLastRun", () => generalizeRun(context, store, defaultSession())),
    vscode.commands.registerCommand("claudeAgentVisualizer.setCustomLlmApiKey", () => setApiKey(context)),
    vscode.commands.registerCommand("claudeAgentVisualizer.saveAsSkill", () => saveAsSkill()),
    vscode.commands.registerCommand("claudeAgentVisualizer.forgetTrustedDestinations", () => forgetTrusted(context)),
    vscode.commands.registerCommand("claudeAgentVisualizer.toggleAllSessions", async () => {
      const cfg = vscode.workspace.getConfiguration("claudeAgentVisualizer")
      await cfg.update("showAllSessions", !cfg.get<boolean>("showAllSessions", false), vscode.ConfigurationTarget.Global)
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("claudeAgentVisualizer.projectsDir")) {
        VisualizerPanel.current?.dispose()
        store.dispose()
        store = createStore()
        void store.start()
      }
      if (e.affectsConfiguration("claudeAgentVisualizer.generalize.provider") || e.affectsConfiguration("claudeAgentVisualizer.generalize.custom.baseUrl")) {
        void offerApiKeyIfMissing(context)
      }
      if (e.affectsConfiguration("claudeAgentVisualizer.showStatusBar")) {
        lastBusy = -1
        updateStatusBar()
      }
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      lastBusy = -1
      updateStatusBar()
    }),
    { dispose: () => store.dispose() },
  )
}

export function deactivate() {}
