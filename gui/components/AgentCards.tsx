import { Index } from "solid-js"
import type { AgentStatus } from "../../src/types"
import { fmtTokens } from "../theme"
import { t, tn, type MessageId } from "../i18n"

interface AgentCardsProps {
  agents: Record<string, AgentStatus>
}

const statusText = (s: string) => t(`agent.status.${s}` as MessageId)

const HUES = [190, 265, 320, 150, 35, 210]
const hueOf = (name: string) => {
  let h = 0
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return HUES[h % HUES.length]
}
const initials = (name: string) =>
  name
    .split(/[\s\-_]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "A"

export function AgentCards(props: AgentCardsProps) {
  const agents = () => Object.values(props.agents)
  const maxTokens = () => Math.max(1, ...agents().map((a) => a.tokensIn + a.tokensOut))

  return (
    <div class="ag-list">
      <Index each={agents()}>
        {(agent) => {
          const a = agent
          const total = () => a().tokensIn + a().tokensOut
          return (
            <div class={`ag-card st-${a().status}`} style={{ "--h": `${hueOf(a().name)}` }}>
              <div class="ag-avatar">
                <div class="ag-ring" />
                <div class="ag-face">{initials(a().name)}</div>
              </div>
              <div class="ag-main">
                <div class="ag-row">
                  <span class="ag-name">{a().name}</span>
                  <span class="ag-tokens">{fmtTokens(total())}</span>
                </div>
                <div class="ag-meta">
                  <span class="ag-status">{statusText(a().status)}</span>
                  {a().steps > 0 && <span>{tn("agent.steps", a().steps)}</span>}
                  {a().toolCalls > 0 && <span>{tn("agent.tools", a().toolCalls)}</span>}
                </div>
                <div class="ag-meter">
                  <i style={{ width: `${(total() / maxTokens()) * 100}%` }} />
                </div>
              </div>
            </div>
          )
        }}
      </Index>
    </div>
  )
}
