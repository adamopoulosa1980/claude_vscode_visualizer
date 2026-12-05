// Opens a run distillation as an untitled Markdown document. Nothing is saved
// or sent anywhere: the user decides what to do with it.
import * as vscode from "vscode"
import { toMarkdown } from "./distill"
import { reducerT } from "./l10n"
import type { SessionStore } from "./watcher"

export async function showDistillation(store: SessionStore, sessionId?: string, runId?: string) {
  const digest = await store.distill(sessionId, runId)
  if (!digest) {
    void vscode.window.showInformationMessage(vscode.l10n.t("No run found to distill in this session."))
    return
  }
  const doc = await vscode.workspace.openTextDocument({ language: "markdown", content: toMarkdown(digest, reducerT) })
  await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.One, preview: false })
}
