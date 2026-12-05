// VS Code side of distillation level 2: picks the provider from settings,
// asks for consent before anything leaves the extension, shows progress, and
// opens the generalized plan as an unsaved Markdown document.
import * as vscode from "vscode"
import { toMarkdown } from "./distill"
import type { RunDigest } from "./distill"
import { buildPrompt, chatCompletion, findClaudeCli, GeneralizeError, parseEndpoint, plainDetail, runClaude } from "./generalize"
import { reducerT } from "./l10n"
import { saveAsSkill } from "./skillView"
import type { SessionStore } from "./watcher"

/** API keys are stored per origin, so changing the base URL never sends a key to another host. */
const secretKeyFor = (origin: string) => `claudeAgentVisualizer.customLlm.apiKey:${origin}`
const TRUSTED_KEY = "claudeAgentVisualizer.generalize.trustedDestinations"

type Provider = "claude" | "custom" | "off"

interface Target {
  provider: Exclude<Provider, "off">
  /** Shown to the user and used as the consent key */
  destination: string
  model: string
  local: boolean
  run: (system: string, user: string, signal: AbortSignal) => Promise<string>
}

function config() {
  return vscode.workspace.getConfiguration("claudeAgentVisualizer.generalize")
}

/** User-level value only: these settings must not come from a workspace. */
function userSetting<T>(key: string, fallback: T): T {
  const i = config().inspect<T>(key)
  return (i?.globalValue ?? i?.defaultValue ?? fallback) as T
}

async function resolveTarget(context: vscode.ExtensionContext): Promise<Target | undefined> {
  const provider = userSetting<Provider>("provider", "claude")
  const timeoutMs = Math.max(10, userSetting<number>("timeoutSeconds", 180)) * 1000
  if (provider === "off") {
    const open = vscode.l10n.t("Open Settings")
    if ((await vscode.window.showInformationMessage(vscode.l10n.t("Generalization with an LLM is turned off."), open)) === open) {
      void vscode.commands.executeCommand("workbench.action.openSettings", "claudeAgentVisualizer.generalize")
    }
    return undefined
  }
  if (provider === "custom") {
    const baseUrl = userSetting<string>("custom.baseUrl", "")
    const model = userSetting<string>("custom.model", "")
    if (!baseUrl.trim() || !model.trim()) {
      const open = vscode.l10n.t("Open Settings")
      const pick = await vscode.window.showWarningMessage(vscode.l10n.t("Set the custom LLM base URL and model in the settings first."), open)
      if (pick === open) void vscode.commands.executeCommand("workbench.action.openSettings", "claudeAgentVisualizer.generalize.custom")
      return undefined
    }
    let ep
    try {
      ep = parseEndpoint(baseUrl)
    } catch (e) {
      void vscode.window.showErrorMessage(describeError(e))
      return undefined
    }
    const apiKey = await context.secrets.get(secretKeyFor(new URL(ep.base).origin))
    if (!apiKey && !ep.local) {
      const set = vscode.l10n.t("Set API Key")
      const pick = await vscode.window.showWarningMessage(vscode.l10n.t("No API key is stored for {0}.", new URL(ep.base).origin), set)
      if (pick === set) void vscode.commands.executeCommand("claudeAgentVisualizer.setCustomLlmApiKey")
      return undefined
    }
    return {
      provider,
      destination: ep.base,
      model: model.trim(),
      local: ep.local,
      run: (system, user, signal) => chatCompletion({ baseUrl: ep.base, model, apiKey, system, user, signal, timeoutMs }),
    }
  }
  const cliPath = userSetting<string>("claude.path", "").trim() || findClaudeCli()
  if (!cliPath) {
    void vscode.window.showErrorMessage(describeError(new GeneralizeError("cli-not-found")))
    return undefined
  }
  const model = userSetting<string>("claude.model", "").trim()
  return {
    provider: "claude",
    destination: vscode.l10n.t("Claude Code ({0})", cliPath),
    model: model || vscode.l10n.t("default model"),
    local: false,
    run: (system, user, signal) => runClaude({ cliPath, model, system, user, signal, timeoutMs }),
  }
}

/** Ask before sending. Returns false if the user declined or chose to review. */
async function consent(context: vscode.ExtensionContext, target: Target, skeleton: string, digest: RunDigest): Promise<boolean> {
  const trusted = context.globalState.get<string[]>(TRUSTED_KEY, [])
  if (trusted.includes(target.destination)) return true
  const send = vscode.l10n.t("Send")
  const always = vscode.l10n.t("Always send to this destination")
  const review = vscode.l10n.t("Review the skeleton first")
  const kb = (Buffer.byteLength(skeleton, "utf8") / 1024).toFixed(1)
  const where = target.local ? vscode.l10n.t("This endpoint is on this machine.") : vscode.l10n.t("This destination is outside this machine.")
  const pick = await vscode.window.showWarningMessage(
    vscode.l10n.t("Send the distilled skeleton of this run ({0} KB) to {1}, model {2}?", kb, target.destination, target.model),
    {
      modal: true,
      detail: [
        vscode.l10n.t("Run: {0}", (digest.prompt.split("\n")[0] ?? "").slice(0, 100) || "—"),
        vscode.l10n.t("Project: {0}", digest.cwd || "—"),
        "",
        `${where} ${vscode.l10n.t("Only the skeleton is sent, not the session log. Secrets are redacted on a best-effort basis, so review it if the run handled sensitive data.")}`,
      ].join("\n"),
    },
    send,
    always,
    review,
  )
  if (pick === review) {
    const doc = await vscode.workspace.openTextDocument({ language: "markdown", content: skeleton })
    await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.One, preview: false })
    return false
  }
  if (pick === always) await context.globalState.update(TRUSTED_KEY, [...trusted, target.destination])
  return pick === send || pick === always
}

export async function generalizeRun(context: vscode.ExtensionContext, store: SessionStore, sessionId?: string, runId?: string) {
  const digest = await store.distill(sessionId, runId)
  if (!digest) {
    void vscode.window.showInformationMessage(vscode.l10n.t("No run found to distill in this session."))
    return
  }
  const target = await resolveTarget(context)
  if (!target) return
  const skeleton = toMarkdown(digest, reducerT)
  if (!(await consent(context, target, skeleton, digest))) return
  const { system, user } = buildPrompt(skeleton)
  try {
    const plan = await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: vscode.l10n.t("Generalizing the run with {0}…", target.model),
        cancellable: true,
      },
      (_p, token) => {
        const ac = new AbortController()
        token.onCancellationRequested(() => ac.abort())
        return target.run(system, user, ac.signal)
      },
    )
    const header = `<!-- ${vscode.l10n.t("Generalized by {0} ({1}) from a distilled run of session {2}. Review before reuse.", target.model, target.provider, digest.sessionId.slice(0, 8))} -->\n\n`
    const doc = await vscode.workspace.openTextDocument({ language: "markdown", content: header + plan })
    await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.One, preview: false })
    const save = vscode.l10n.t("Save as Skill")
    void vscode.window.showInformationMessage(vscode.l10n.t("Plan ready. Review it, then save it as a Claude Code skill if it is useful."), save).then((pick) => {
      // Use the document as edited by then, not the original answer.
      if (pick === save) void saveAsSkill(doc.getText(), { sessionId: digest.sessionId, model: target.model })
    })
  } catch (e) {
    if (e instanceof GeneralizeError && e.code === "cancelled") return
    void vscode.window.showErrorMessage(describeError(e))
  }
}

export async function setApiKey(context: vscode.ExtensionContext) {
  // The key is bound to the origin of the configured base URL.
  let origin: string
  try {
    origin = new URL(parseEndpoint(userSetting<string>("custom.baseUrl", "")).base).origin
  } catch {
    const open = vscode.l10n.t("Open Settings")
    const pick = await vscode.window.showWarningMessage(vscode.l10n.t("Set a valid custom LLM base URL first; the key is stored for that address."), open)
    if (pick === open) void vscode.commands.executeCommand("workbench.action.openSettings", "claudeAgentVisualizer.generalize.custom.baseUrl")
    return
  }
  const value = await vscode.window.showInputBox({
    title: vscode.l10n.t("API key for {0}", origin),
    prompt: vscode.l10n.t("Stored in the VS Code secret storage and sent only to {0}. Leave empty to remove it.", origin),
    password: true,
    ignoreFocusOut: true,
  })
  if (value === undefined) return
  const key = value.replace(/[\r\n\0]/g, "").trim()
  if (key) {
    await context.secrets.store(secretKeyFor(origin), key)
    void vscode.window.showInformationMessage(vscode.l10n.t("API key saved for {0}.", origin))
  } else {
    await context.secrets.delete(secretKeyFor(origin))
    void vscode.window.showInformationMessage(vscode.l10n.t("API key removed for {0}.", origin))
  }
}

/**
 * After the provider or base URL changes: if the custom endpoint needs a key
 * and none is stored for its origin, offer to set one right away.
 */
export async function offerApiKeyIfMissing(context: vscode.ExtensionContext) {
  if (userSetting<Provider>("provider", "claude") !== "custom") return
  let ep
  try {
    ep = parseEndpoint(userSetting<string>("custom.baseUrl", ""))
  } catch {
    return // not set yet, or invalid: reported when used
  }
  const origin = new URL(ep.base).origin
  if (ep.local || (await context.secrets.get(secretKeyFor(origin)))) return
  const set = vscode.l10n.t("Set API Key")
  const pick = await vscode.window.showInformationMessage(vscode.l10n.t("No API key is stored for {0}.", origin), set)
  if (pick === set) await setApiKey(context)
}

export async function forgetTrusted(context: vscode.ExtensionContext) {
  await context.globalState.update(TRUSTED_KEY, [])
  void vscode.window.showInformationMessage(vscode.l10n.t("You will be asked again before anything is sent."))
}

function describeError(e: unknown): string {
  // Details may come from a remote server or a process: shown as plain text only.
  if (!(e instanceof GeneralizeError)) return vscode.l10n.t("Generalization failed: {0}", plainDetail(e instanceof Error ? e.name : "error"))
  const detail = e.detail ? ` (${plainDetail(e.detail)})` : ""
  switch (true) {
    case e.code === "invalid-url":
      return vscode.l10n.t("The custom LLM base URL is not a valid URL.")
    case e.code === "insecure-url":
      return vscode.l10n.t("The custom LLM base URL must use HTTPS (plain HTTP is allowed only for localhost).")
    case e.code === "credentials-in-url":
      return vscode.l10n.t("Remove the user name or password from the base URL and use the API key command instead.")
    case e.code === "no-model":
      return vscode.l10n.t("Set the custom LLM model in the settings.")
    case e.code === "invalid-model":
      return vscode.l10n.t("The Claude model name may only contain letters, digits and . _ : - [ ].")
    case e.code === "response-too-large":
      return vscode.l10n.t("The LLM answer was larger than 2 MB and was discarded.")
    case e.code === "timeout":
      return vscode.l10n.t("The LLM did not answer in time.")
    case e.code === "cli-not-found":
      return vscode.l10n.t("The Claude Code CLI was not found. Set claudeAgentVisualizer.generalize.claude.path.")
    case e.code === "http-401" || e.code === "http-403":
      return vscode.l10n.t("The custom LLM rejected the API key.")
    case e.code.startsWith("http-"):
      return vscode.l10n.t("The custom LLM returned an error: {0}", e.code.slice(5) + detail)
    default:
      return vscode.l10n.t("Generalization failed: {0}", e.code + detail)
  }
}
