import { createSignal, createEffect, createMemo, on, onCleanup, Show, Index, type JSX } from "solid-js"
import type { DagNode, VizState } from "../src/types"
import { styles } from "./styles"
import { themeStyles } from "./themeStyles"
import type { RunStatus } from "./components/NeuralMap"
import { MapView } from "./components/MapView"
import { Timeline } from "./components/Timeline"
import { ThoughtStream } from "./components/ThoughtStream"
import { AgentCards } from "./components/AgentCards"
import { NodeInspector } from "./components/NodeInspector"
import { Hud, Reactor } from "./components/Hud"
import { t } from "./i18n"
import { groupNodes } from "./grouping"

const GROUP_KEY = "agent-visualizer:grouped"

type TabId = "map" | "timeline" | "agents" | "stream"
const TAB_KEY = "agent-visualizer:tab"

function PaneEmpty(props: { title: string; sub: string }) {
  return (
    <div class="pane-empty">
      <div class="pane-empty-title">{props.title}</div>
      <div class="pane-empty-sub">{props.sub}</div>
    </div>
  )
}

// The webview shell (App.tsx) owns the connection to the extension host and
// hands the latest state in.
export function VizPage(props: {
  session: { id: string }
  state: VizState | null
  error?: string | null
  sessionSlot?: JSX.Element
  onDistill?: (runId: string) => void
  onGeneralize?: (runId: string) => void
}) {
  const [state, setState] = createSignal<VizState | null>(null)
  const error = () => props.error ?? null
  const [selectedId, setSelectedId] = createSignal<string | null>(null)
  const [now, setNow] = createSignal(Date.now())
  const [history, setHistory] = createSignal<{ t: number; v: number }[]>([])
  // Grouped view (on by default): runs and plan phases fold into single nodes.
  const [grouped, setGroupedRaw] = createSignal(readFlag(GROUP_KEY, true))
  const setGrouped = (v: boolean) => {
    setGroupedRaw(v)
    writeFlag(GROUP_KEY, v)
  }
  /** Groups whose default open/closed state the user flipped */
  const [toggled, setToggled] = createSignal<ReadonlySet<string>>(new Set())
  const toggleGroup = (key: string) =>
    setToggled((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  const apply = (s: VizState) => {
    const prev = state()
    if (!prev || prev.startedAt !== s.startedAt) setHistory([])
    setState(s)
    const v = s.totalTokensIn + s.totalTokensOut
    setHistory((h) => {
      const last = h[h.length - 1]
      if (last && last.v === v && h.length > 1) return h
      return [...h, { t: Date.now(), v }].slice(-120)
    })
    if (selectedId() && !s.nodes[selectedId()!]) setSelectedId(null)
  }

  // Reset when the shell switches session, then follow the streamed state
  createEffect(
    on(
      () => props.session.id,
      () => {
        setState(null)
        setSelectedId(null)
        setHistory([])
        setToggled(new Set<string>())
      },
    ),
  )
  createEffect(() => {
    const s = props.state
    if (s && s.sessionID === props.session.id) apply(s)
  })

  const status = createMemo<RunStatus>(() => {
    const s = state()
    if (!s || !s.executionStarted) return "idle"
    if (!s.executionEnded) return "running"
    return s.executionSucceeded ? "done" : "error"
  })

  // Live clock: fast while running, slow otherwise
  createEffect(() => {
    const ms = status() === "running" ? 100 : 1000
    const iv = setInterval(() => setNow(Date.now()), ms)
    onCleanup(() => clearInterval(iv))
  })

  const nodes = () => state()?.nodes ?? {}
  const nodeList = createMemo(() => Object.values(nodes()))
  const counts = createMemo(() => {
    let steps = 0
    let tools = 0
    let failed = 0
    let active = 0
    for (const n of nodeList()) {
      if (n.type === "step") steps++
      else if (n.type === "tool" || n.type === "shell" || n.type === "skill") tools++
      if (n.status === "failed") failed++
      if (n.status === "running") active++
    }
    return { steps, tools, failed, active }
  })
  const elapsed = () => {
    const s = state()
    if (!s?.startedAt) return 0
    return (s.endedAt ?? now()) - s.startedAt
  }
  /** What the map and timeline draw: grouped, or every node. */
  const view = createMemo(() => (grouped() ? groupNodes(nodes(), state()?.runs ?? [], toggled()).nodes : nodes()))
  const selected = () => {
    const id = selectedId()
    return id ? (view()[id] ?? nodes()[id] ?? null) : null
  }
  /** A click on a folded group opens it; on anything else it selects. */
  const select = (n: DagNode | null, allowToggleOff: boolean) => {
    if (n?.group) {
      toggleGroup(n.group.key)
      setSelectedId(null)
      return
    }
    setSelectedId(n && (!allowToggleOff || n.id !== selectedId()) ? n.id : null)
  }
  const agentCount = () => Object.keys(state()?.agents ?? {}).length
  const thoughtCount = () => state()?.thoughts.length ?? 0

  const initialTab = (): TabId => {
    try {
      const v = localStorage.getItem(TAB_KEY)
      if (v === "map" || v === "timeline" || v === "agents" || v === "stream") return v
    } catch {}
    return "map"
  }
  const [tab, setTabRaw] = createSignal<TabId>(initialTab())
  const setTab = (t: TabId) => {
    setTabRaw(t)
    try {
      localStorage.setItem(TAB_KEY, t)
    } catch {}
  }
  const tabs = () => [
    { id: "map" as const, glyph: "◉", label: t("tab.map"), count: nodeList().length, live: status() === "running" },
    { id: "timeline" as const, glyph: "▤", label: t("tab.timeline"), count: nodeList().length, live: false },
    { id: "agents" as const, glyph: "◈", label: t("tab.agents"), count: agentCount(), live: Object.values(state()?.agents ?? {}).some((a) => a.status === "running") },
    { id: "stream" as const, glyph: "❯", label: t("tab.stream"), count: thoughtCount(), live: false },
  ]
  const tabIndex = () => tabs().findIndex((t) => t.id === tab())

  return (
    <div class="aviz-root">
      <style>{styles}</style>
      <style>{themeStyles}</style>
      <div class="aurora">
        <i />
        <i />
        <i />
      </div>
      <div class="grain" />

      <Hud
        status={status()}
        elapsed={elapsed()}
        sessionID={props.session.id}
        sessionSlot={props.sessionSlot}
        tokensIn={state()?.totalTokensIn ?? 0}
        tokensOut={state()?.totalTokensOut ?? 0}
        agents={agentCount()}
        steps={counts().steps}
        tools={counts().tools}
        failed={counts().failed}
        active={counts().active}
        history={history()}
      />

      <Show when={error()}>
        <div class="aviz-error">⚠ {error()}</div>
      </Show>

      <Show
        when={state()}
        fallback={
          <Show when={!error()}>
            <div class="empty">
              <div>
                <div class="radar">
                  <div class="radar-sweep" />
                  <span class="radar-blip" style={{ left: "68%", top: "30%" }} />
                  <span class="radar-blip" style={{ left: "26%", top: "62%", "animation-delay": "-1.2s" }} />
                  <span class="radar-blip" style={{ left: "58%", top: "78%", "animation-delay": "-2.1s" }} />
                  <div class="radar-core">
                    <Reactor status="idle" size={34} />
                  </div>
                </div>
                <div class="empty-title">{t("empty.title")}</div>
                <div class="empty-sub">{t("empty.sub")}</div>
              </div>
            </div>
          </Show>
        }
      >
        <div class="aviz-body">
          <div class="tabs" role="tablist" style={{ "--n": tabs().length, "--i": tabIndex() }}>
            <span class="tab-ink" />
            <Index each={tabs()}>
              {(t) => (
                <button
                  class="tab"
                  role="tab"
                  aria-selected={tab() === t().id}
                  classList={{ on: tab() === t().id }}
                  onClick={() => setTab(t().id)}
                >
                  <span class="tab-glyph">{t().glyph}</span>
                  <span class="tab-label">{t().label}</span>
                  <Show when={t().count > 0}>
                    <span class="tab-count" classList={{ live: t().live }}>
                      {t().count}
                    </span>
                  </Show>
                </button>
              )}
            </Index>
          </div>

          <div class="stage">
            {/* Panes stay mounted (just hidden) so the map keeps its simulation state */}
            <div class="pane" classList={{ on: tab() === "map" }}>
              <MapView
                nodes={view()}
                status={status()}
                selectedId={selectedId()}
                onSelect={(n) => select(n, true)}
                grouped={grouped()}
                onToggleGrouping={() => setGrouped(!grouped())}
                onCollapseAll={() => setToggled(new Set<string>())}
              />
            </div>

            <div class="pane" classList={{ on: tab() === "timeline" }}>
              <Show
                when={nodeList().length > 0}
                fallback={<PaneEmpty title={t("empty.events.title")} sub={t("empty.events.sub")} />}
              >
                <Timeline
                  nodes={view()}
                  startedAt={state()!.startedAt}
                  endedAt={state()!.endedAt}
                  now={now()}
                  selectedId={selectedId()}
                  onSelect={(n) => select(n, true)}
                />
              </Show>
            </div>

            <div class="pane pane-pad" classList={{ on: tab() === "agents" }}>
              <Show
                when={agentCount() > 0}
                fallback={<PaneEmpty title={t("empty.agents.title")} sub={t("empty.agents.sub")} />}
              >
                <AgentCards agents={state()!.agents} />
              </Show>
            </div>

            <div class="pane" classList={{ on: tab() === "stream" }}>
              <Show
                when={thoughtCount() > 0}
                fallback={<PaneEmpty title={t("empty.stream.title")} sub={t("empty.stream.sub")} />}
              >
                <ThoughtStream thoughts={state()!.thoughts} />
              </Show>
            </div>

            <Show when={selected()}>
              {(node) => (
                <div class="drawer">
                  <NodeInspector node={node()} now={now()} onClose={() => setSelectedId(null)} onDistill={props.onDistill}
                    onGeneralize={props.onGeneralize}
                    onCollapse={(key) => {
                      toggleGroup(key)
                      setSelectedId(null)
                    }}
                  />
                </div>
              )}
            </Show>
          </div>
        </div>
      </Show>
    </div>
  )
}

function readFlag(key: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(key)
    return v === null ? fallback : v === "1"
  } catch {
    return fallback
  }
}

function writeFlag(key: string, v: boolean) {
  try {
    localStorage.setItem(key, v ? "1" : "0")
  } catch {}
}
