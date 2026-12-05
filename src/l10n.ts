// Localization bridge.
//
// - Manifest strings: package.nls.json / package.nls.<lang>.json
// - Extension runtime strings: vscode.l10n.t("English text"), translated in
//   l10n/bundle.l10n.<lang>.json (keyed by the English text)
// - Webview strings: ids from gui/i18n/en.ts, translated in the same
//   l10n/bundle.l10n.<lang>.json (keyed by the id). The host resolves them
//   here and posts the table to the webview.
import * as vscode from "vscode"
import { en } from "../gui/i18n/en"
import type { Translate } from "./reducer"

type BundleValue = string | { message: string; comment?: string[] }

/** Webview message table in the VS Code display language (English fallback). */
export function webviewMessages(): Record<string, string> {
  const bundle = (vscode.l10n.bundle ?? {}) as Record<string, BundleValue>
  const out: Record<string, string> = {}
  const pick = (v: BundleValue | undefined) => (typeof v === "string" ? v : v?.message)
  for (const [id, text] of Object.entries(en)) out[id] = pick(bundle[id]) ?? text
  // Extra plural categories a translation may add (e.g. "agent.steps.few").
  for (const [id, v] of Object.entries(bundle)) {
    if (/\.(zero|one|two|few|many|other)$/.test(id) && !(id in out)) {
      const m = pick(v)
      if (m) out[id] = m
    }
  }
  return out
}

/** Translator for strings produced by the reducer. */
export const reducerT: Translate = (message, ...args) => vscode.l10n.t(message, ...args)
