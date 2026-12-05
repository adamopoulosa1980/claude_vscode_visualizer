// Webview shell: talks to the extension host over postMessage (instead of the
// original's EventSource), owns the session picker and feeds VizPage.
import { createEffect, createSignal, For, on, onCleanup, onMount, Show } from "solid-js"
import type { VizState } from "../src/types"
import type { HostToWebview, SessionSummary, WebviewToHost } from "../src/protocol"
import { VizPage } from "./page"
import { setI18n, t } from "./i18n"
import { setAppearance } from "./appearance"

// Follow the VS Code theme until the host says otherwise.
setAppearance("theme")

interface VsCodeApi {
  postMessage(msg: WebviewToHost): void
  getState(): unknown
  setState(s: unknown): void
}
declare function acquireVsCodeApi(): VsCodeApi
const vscode = acquireVsCodeApi()
const post = (m: WebviewToHost) => vscode.postMessage(m)

interface Saved {
  follow: boolean
  picked: string | null
}
const saved = (vscode.getState() as Saved | undefined) ?? { follow: true, picked: null }

const shellStyles = String.raw`
.aviz-root {
  & .av-pick { position: relative; display: inline-flex; min-width: 0 }
  & .av-pick-btn {
    display: inline-flex; align-items: center; gap: 6px; max-width: 340px; min-width: 0;
    padding: 0; border: none; background: none; cursor: pointer;
    font: 400 10px var(--mono); color: var(--faint); transition: color .15s ease;
  }
  & .av-pick-btn:hover, & .av-pick.open .av-pick-btn { color: var(--dim) }
  & .av-pick-mode { color: var(--cyan); letter-spacing: .12em; font-weight: 700 }
  & .av-pick-title { white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
  & .av-pick-caret { font-size: 8px; opacity: .7 }
  & .av-pick-menu {
    position: absolute; top: calc(100% + 8px); left: -8px; z-index: 50;
    width: min(380px, 80vw); max-height: 360px; overflow-y: auto; padding: 5px;
    border-radius: 12px; background: rgba(6,12,28,.94); backdrop-filter: blur(16px);
    border: 1px solid rgba(103,232,249,.25);
    box-shadow: 0 18px 40px -10px rgba(0,0,0,.75), 0 0 24px -8px rgba(103,232,249,.25);
    animation: av-in .18s ease both;
    scrollbar-width: thin; scrollbar-color: rgba(103,232,249,.25) transparent;
  }
  & .av-pick-item {
    display: grid; grid-template-columns: 10px 1fr auto; align-items: center; gap: 8px; width: 100%;
    padding: 7px 9px; border: none; border-radius: 8px; background: none; cursor: pointer; text-align: left;
    color: var(--ink); font: 500 11px var(--sans);
  }
  & .av-pick-item:hover { background: rgba(255,255,255,.05) }
  & .av-pick-item.on { background: rgba(103,232,249,.12) }
  & .av-pick-item .t { white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
  & .av-pick-item .m { font: 500 9px var(--mono); color: var(--faint) }
  & .av-pick-item i { width: 7px; height: 7px; border-radius: 50%; background: var(--faint) }
  & .av-pick-item i.busy { background: var(--cyan); box-shadow: 0 0 8px var(--cyan); animation: av-pulse 1s infinite }
  & .av-pick-item i.auto { background: none; width: auto; height: auto; color: var(--cyan); font-style: normal }
  & .av-pick-sep { height: 1px; margin: 4px 6px; background: var(--line2) }
  & .av-pick-empty { padding: 10px; font-size: 11px; color: var(--faint) }
  & .av-pick-toggle {
    display: flex; align-items: center; gap: 8px; width: 100%; padding: 7px 9px; border: none; border-radius: 8px;
    background: none; cursor: pointer; color: var(--dim); font: 500 10.5px var(--sans); text-align: left;
  }
  & .av-pick-toggle:hover { background: rgba(255,255,255,.05) }
  & .av-pick-toggle b { width: 12px; height: 12px; border-radius: 3px; border: 1px solid var(--line2); display: grid; place-items: center; font-size: 9px; color: var(--cyan) }
}
`

const base = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p

export function App() {
  const [sessions, setSessions] = createSignal<SessionSummary[]>([])
  const [showAll, setShowAll] = createSignal(false)
  const [follow, setFollow] = createSignal(saved.follow)
  const [picked, setPicked] = createSignal<string | null>(saved.picked)
  const [followId, setFollowId] = createSignal<string | null>(null)
  const [state, setState] = createSignal<VizState | null>(null)
  const [open, setOpen] = createSignal(false)

  createEffect(() => vscode.setState({ follow: follow(), picked: picked() } satisfies Saved))

  // AUTO: follow the most recently written session, but don't leave one that
  // is still running for another.
  createEffect(
    on(sessions, (list) => {
      const latest = list[0]
      if (!latest) return setFollowId(null)
      const info = list.find((s) => s.id === followId())
      if (!info) return setFollowId(latest.id)
      if (latest.id !== info.id && info.status !== "busy" && latest.updated > info.updated) setFollowId(latest.id)
    }),
  )

  const current = () => (follow() ? followId() : picked())
  const currentInfo = () => sessions().find((s) => s.id === current())

  createEffect(
    on(current, (sid) => {
      setState(null)
      post({ type: "select", sessionId: sid })
    }),
  )

  onMount(() => {
    const onMessage = (e: MessageEvent<HostToWebview>) => {
      const m = e.data
      if (!m || typeof m !== "object") return
      if (m.type === "i18n") setI18n({ locale: m.locale, messages: m.messages })
      else if (m.type === "appearance") setAppearance(m.value)
      else if (m.type === "sessions") {
        setSessions(m.sessions)
        setShowAll(m.showAll)
      } else if (m.type === "state" && m.state.sessionID === current()) setState(m.state)
    }
    const close = (e: MouseEvent) => {
      if (!(e.target as Element).closest?.(".av-pick")) setOpen(false)
    }
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false)
    window.addEventListener("message", onMessage)
    document.addEventListener("mousedown", close)
    document.addEventListener("keydown", esc)
    post({ type: "ready" })
    onCleanup(() => {
      window.removeEventListener("message", onMessage)
      document.removeEventListener("mousedown", close)
      document.removeEventListener("keydown", esc)
    })
  })

  const picker = (
    <div class="av-pick" classList={{ open: open() }}>
      <button class="av-pick-btn" onClick={() => setOpen(!open())} title={t("picker.choose")}>
        <span class="av-pick-mode">{follow() ? t("picker.auto") : t("picker.pin")}</span>
        <span class="av-pick-title">
          {currentInfo()?.title ?? (current() ? t("hud.session", current()!.slice(-8)) : t("picker.none"))}
        </span>
        <span class="av-pick-caret">▾</span>
      </button>
      <Show when={open()}>
        <div class="av-pick-menu">
          <button
            class="av-pick-item"
            classList={{ on: follow() }}
            onClick={() => {
              setFollowId(sessions()[0]?.id ?? null)
              setFollow(true)
              setOpen(false)
            }}
          >
            <i class="auto">⟳</i>
            <span class="t">{t("picker.followActive")}</span>
            <span class="m" />
          </button>
          <div class="av-pick-sep" />
          <Show
            when={sessions().length > 0}
            fallback={<div class="av-pick-empty">{showAll() ? t("picker.empty") : t("picker.emptyWorkspace")}</div>}
          >
            <For each={sessions()}>
              {(s) => (
                <button
                  class="av-pick-item"
                  classList={{ on: !follow() && picked() === s.id }}
                  onClick={() => {
                    setPicked(s.id)
                    setFollow(false)
                    setOpen(false)
                  }}
                  title={s.directory}
                >
                  <i class={s.status} />
                  <span class="t">{s.title}</span>
                  <span class="m">
                    {base(s.directory)}
                    {s.nodes ? ` · ${s.nodes}` : ""}
                  </span>
                </button>
              )}
            </For>
          </Show>
          <div class="av-pick-sep" />
          <button class="av-pick-toggle" onClick={() => post({ type: "showAll", value: !showAll() })}>
            <b>{showAll() ? "✓" : ""}</b>
            <span>{t("picker.showAll")}</span>
          </button>
        </div>
      </Show>
    </div>
  )

  return (
    <>
      <style>{shellStyles}</style>
      <VizPage
        session={{ id: current() ?? "" }}
        state={state()}
        sessionSlot={picker}
        onDistill={(runId) => post({ type: "distill", runId })}
        onGeneralize={(runId) => post({ type: "generalize", runId })}
      />
    </>
  )
}
