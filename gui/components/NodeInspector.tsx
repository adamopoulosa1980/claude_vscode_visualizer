import { For, Show, createSignal } from "solid-js"
import type { DagNode } from "../../src/types"
import { fmtDuration, fmtTime, fmtTokens, groupLabel, mcpParts, nodeColor, nodeGlyph, nodeTitle, statusLabel, stepOrb, toolLook } from "../theme"
import { t, tn, type MessageId } from "../i18n"

interface NodeInspectorProps {
  node: DagNode
  now: number
  onClose: () => void
  /** Distill the run this step belongs to (shown on steps with a runId). */
  onDistill?: (runId: string) => void
  /** Generalize that run with the configured LLM. */
  onGeneralize?: (runId: string) => void
  /** Close an open group this step is shown inside (grouped view). */
  onCollapse?: (groupKey: string) => void
}

const typeLabel = (type: string) => t(`node.type.${type}` as MessageId)

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")

// Tiny JSON-ish highlighter (keys, strings, numbers, literals)
function highlight(src: string): string {
  return esc(src).replace(
    /("(?:\\.|[^"\\])*")(\s*:)?|\b(-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)\b|\b(true|false|null)\b/gi,
    (m, str, colon, num, lit) => {
      if (str) return colon ? `<span class="j-key">${str}</span>${colon}` : `<span class="j-str">${str}</span>`
      if (num) return `<span class="j-num">${m}</span>`
      if (lit) return `<span class="j-lit">${m}</span>`
      return m
    },
  )
}

function CodeBlock(props: { title: string; text: string; tone: string }) {
  const [copied, setCopied] = createSignal(false)
  const copy = () => {
    void navigator.clipboard?.writeText(props.text).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1200)
    })
  }
  return (
    <div class={`ni-code ${props.tone}`}>
      <div class="ni-code-head">
        <span>{props.title}</span>
        <button class="ni-copy" onClick={copy}>
          {copied() ? t("inspector.copied") : t("inspector.copy")}
        </button>
      </div>
      <pre innerHTML={highlight(props.text)} />
    </div>
  )
}

export function NodeInspector(props: NodeInspectorProps) {
  const n = () => props.node
  const color = () => nodeColor(n())
  const dur = () =>
    n().durationMs ?? (n().status === "running" && n().startedAt ? props.now - n().startedAt! : undefined)

  return (
    <div class="ni" style={{ "--c": color() }}>
      <div class="ni-head">
        <div class="ni-orb">{n().type === "step" ? stepOrb(n()) : nodeGlyph(n())}</div>
        <div class="ni-titles">
          <div class="ni-kicker">
            {n().summary ? t("node.type.checkpoint") : typeLabel(n().type)}
            <Show when={n().type === "tool" || n().type === "shell" || n().type === "skill"}>
              <span> · {mcpParts(n().toolName) ? t("inspector.mcpServer", mcpParts(n().toolName)!.server) : groupLabel(toolLook(n().toolName).group)}</span>
            </Show>
          </div>
          <div class="ni-title">{nodeTitle(n())}</div>
        </div>
        <button class="ni-close" onClick={props.onClose} title={t("inspector.close")}>
          ✕
        </button>
      </div>

      <div class={`ni-status s-${n().status}`}>
        <i />
        {statusLabel(n().status)}
      </div>

      <Show when={props.onCollapse && n().groupKeys?.length}>
        <div class="ni-row">
          <For each={n().groupKeys}>
            {(key) => (
              <button class="ni-action" onClick={() => props.onCollapse!(key)}>
                {key.startsWith("phase:") ? t("inspector.collapsePhase") : t("inspector.collapseRun")}
              </button>
            )}
          </For>
        </div>
      </Show>

      <Show when={n().type === "step" && n().runId && props.onDistill}>
        <button class="ni-action" title={t("inspector.distillHint")} onClick={() => props.onDistill!(n().runId!)}>
          {t("inspector.distill")}
        </button>
      </Show>
      <Show when={n().type === "step" && n().runId && props.onGeneralize}>
        <button class="ni-action" title={t("inspector.generalizeHint")} onClick={() => props.onGeneralize!(n().runId!)}>
          {t("inspector.generalize")}
        </button>
      </Show>

      <div class="ni-grid">
        <div class="ni-cell">
          <span>{t("inspector.start")}</span>
          <b>{fmtTime(n().startedAt)}</b>
        </div>
        <div class="ni-cell">
          <span>{t("inspector.end")}</span>
          <b>{fmtTime(n().endedAt)}</b>
        </div>
        <div class="ni-cell">
          <span>{t("inspector.duration")}</span>
          <b>{fmtDuration(dur())}</b>
        </div>
        <div class="ni-cell">
          <span>{n().type === "step" ? t("inspector.tools") : t("inspector.id")}</span>
          <b>{n().type === "step" ? (n().summary?.tools ?? n().children.length) : n().id}</b>
        </div>
      </div>

      <Show when={(n().tokensIn ?? 0) + (n().tokensOut ?? 0) > 0}>
        <div class="ni-grid">
          <div class="ni-cell" style={{ "grid-column": "1 / -1" }}>
            <span>{t("inspector.tokens")}</span>
            <b>{t("hud.split", fmtTokens(n().tokensIn ?? 0), fmtTokens(n().tokensOut ?? 0))}</b>
          </div>
        </div>
      </Show>

      <Show when={n().type === "reasoning" && !n().content}>
        <div class="ni-note">{t("inspector.redacted")}</div>
      </Show>

      <Show when={n().summary}>
        {(sum) => <div class="ni-note">{tn("node.folded", sum().steps)}{sum().failed > 0 ? ` · ${tn("node.failedTools", sum().failed)}` : ""}</div>}
      </Show>

      <Show when={n().toolInput}>
        <CodeBlock title={t("inspector.input")} text={n().toolInput!} tone="in" />
      </Show>
      <Show when={n().toolOutput}>
        <CodeBlock title={t("inspector.output")} text={n().toolOutput!} tone="out" />
      </Show>
      <Show when={n().content}>
        <CodeBlock title={t("inspector.content")} text={n().content!} tone="out" />
      </Show>
    </div>
  )
}
