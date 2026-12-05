// The webview panel: hosts the built UI from dist/webview, relays session
// list and state from the SessionStore, debounced like the original hub
// (120 ms for state, 400 ms for the session list).
import { randomBytes } from "node:crypto"
import * as vscode from "vscode"
import { showDistillation } from "./distillView"
import { generalizeRun } from "./generalizeView"
import { webviewMessages } from "./l10n"
import type { HostToWebview, SessionSummary, WebviewToHost } from "./protocol"
import { inWorkspace, type SessionStore } from "./watcher"

const STATE_DEBOUNCE_MS = 120
const SESSIONS_DEBOUNCE_MS = 400

export class VisualizerPanel implements vscode.Disposable {
  static current: VisualizerPanel | undefined

  private readonly panel: vscode.WebviewPanel
  private readonly disposables: vscode.Disposable[] = []
  private stateTimer?: NodeJS.Timeout
  private sessionsTimer?: NodeJS.Timeout
  private ready = false

  static show(context: vscode.ExtensionContext, store: SessionStore) {
    if (VisualizerPanel.current) {
      VisualizerPanel.current.panel.reveal(vscode.ViewColumn.Beside)
      return VisualizerPanel.current
    }
    VisualizerPanel.current = new VisualizerPanel(context, store)
    return VisualizerPanel.current
  }

  /** Make the panel the active editor (needed before window commands act on it). */
  focus() {
    this.panel.reveal(undefined, false)
  }

  private constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly store: SessionStore,
  ) {
    const webviewRoot = vscode.Uri.joinPath(context.extensionUri, "dist", "webview")
    this.panel = vscode.window.createWebviewPanel("claudeAgentVisualizer", vscode.l10n.t("Agent Visualizer"), vscode.ViewColumn.Beside, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [webviewRoot],
      // No forms, no command links from the page.
      enableCommandUris: false,
    })
    this.panel.iconPath = vscode.Uri.joinPath(context.extensionUri, "dist", "webview", "icon.svg")
    this.panel.webview.html = this.html(webviewRoot)

    this.disposables.push(
      this.panel.onDidDispose(() => this.dispose()),
      this.panel.webview.onDidReceiveMessage((m: WebviewToHost) => this.onMessage(m)),
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.scheduleSessions()),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration("claudeAgentVisualizer.showAllSessions")) this.scheduleSessions()
        if (e.affectsConfiguration("claudeAgentVisualizer.appearance")) this.postAppearance()
      }),
    )
  }

  dispose() {
    if (VisualizerPanel.current === this) VisualizerPanel.current = undefined
    clearTimeout(this.stateTimer)
    clearTimeout(this.sessionsTimer)
    void this.store.select(null)
    for (const d of this.disposables) d.dispose()
    this.panel.dispose()
  }

  /** Called by the store when the session list changed. */
  scheduleSessions() {
    if (!this.ready || this.sessionsTimer) return
    this.sessionsTimer = setTimeout(() => {
      this.sessionsTimer = undefined
      this.postSessions()
    }, SESSIONS_DEBOUNCE_MS)
  }

  /** Called by the store when the active session's state changed. */
  scheduleState() {
    if (!this.ready || this.stateTimer) return
    this.stateTimer = setTimeout(() => {
      this.stateTimer = undefined
      const state = this.store.snapshot()
      if (state) this.post({ type: "state", state })
    }, STATE_DEBOUNCE_MS)
  }

  private onMessage(m: WebviewToHost) {
    if (!m || typeof m !== "object") return
    switch (m.type) {
      case "ready":
        this.ready = true
        this.post({ type: "i18n", locale: vscode.env.language, messages: webviewMessages() })
        this.postAppearance()
        this.postSessions()
        return
      case "select": {
        const id = typeof m.sessionId === "string" ? m.sessionId : null
        void this.store.select(id).then(() => {
          const state = this.store.snapshot()
          if (state && state.sessionID === id) this.post({ type: "state", state })
        })
        return
      }
      case "showAll":
        void vscode.workspace
          .getConfiguration("claudeAgentVisualizer")
          .update("showAllSessions", !!m.value, vscode.ConfigurationTarget.Global)
        return
      case "distill":
        // Only a run of the session being shown; the id is just a lookup key.
        if (typeof m.runId === "string" && m.runId.length <= 200 && this.store.activeId) {
          void showDistillation(this.store, this.store.activeId, m.runId)
        }
        return
      case "generalize":
        if (typeof m.runId === "string" && m.runId.length <= 200 && this.store.activeId) {
          void generalizeRun(this.context, this.store, this.store.activeId, m.runId)
        }
        return
    }
  }

  private postSessions() {
    const showAll = vscode.workspace.getConfiguration("claudeAgentVisualizer").get<boolean>("showAllSessions", false)
    const folders = (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath)
    const sessions: SessionSummary[] = this.store
      .list()
      .map((s) => ({
        id: s.id,
        title: s.title,
        directory: s.cwd,
        status: s.busy ? ("busy" as const) : ("idle" as const),
        updated: s.mtime,
        nodes: s.nodes,
        inWorkspace: inWorkspace(s.cwd, folders),
      }))
      // With no folder open there is nothing to filter by: show everything.
      .filter((s) => showAll || folders.length === 0 || s.inWorkspace)
    this.post({ type: "sessions", sessions, showAll })
  }

  private postAppearance() {
    if (!this.ready) return
    const v = vscode.workspace.getConfiguration("claudeAgentVisualizer").get<string>("appearance", "theme")
    this.post({ type: "appearance", value: v === "neon" ? "neon" : "theme" })
  }

  private post(m: HostToWebview) {
    void this.panel.webview.postMessage(m)
  }

  private html(root: vscode.Uri): string {
    const webview = this.panel.webview
    const nonce = makeNonce()
    const script = webview.asWebviewUri(vscode.Uri.joinPath(root, "main.js"))
    // Strict CSP: no remote anything. Scripts: the nonce'd entry plus lazy
    // chunks (three.js) from the extension's own dist folder. Styles are
    // injected by Solid at runtime, hence 'unsafe-inline' for style-src only.
    const csp = [
      "default-src 'none'",
      `script-src 'nonce-${nonce}' ${webview.cspSource}`,
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `img-src ${webview.cspSource} data:`,
      `font-src ${webview.cspSource}`,
      "connect-src 'none'",
      "frame-src 'none'",
      "form-action 'none'",
      "base-uri 'none'",
    ].join("; ")
    return `<!doctype html>
<html lang="${escapeAttr(vscode.env.language)}">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="color-scheme" content="dark" />
<title>Agent Visualizer</title>
<style nonce="${nonce}">html,body,#app{height:100%;margin:0;padding:0;background:#02040b}</style>
</head>
<body>
<div id="app"></div>
<script type="module" nonce="${nonce}" src="${script}"></script>
</body>
</html>`
  }
}

/** 128-bit CSP nonce from the OS CSPRNG. */
const makeNonce = () => randomBytes(16).toString("base64")

const escapeAttr = (s: string) => s.replace(/[^a-zA-Z0-9-]/g, "")
