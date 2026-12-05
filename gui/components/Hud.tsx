import { createSignal, createEffect, onCleanup, untrack, Show, type JSX } from "solid-js"
import { fmtClock, fmtTokens, prefersReducedMotion } from "../theme"
import type { RunStatus } from "./NeuralMap"
import { t, type MessageId } from "../i18n"

// Smoothly animates a number toward its latest value
export function useTween(source: () => number, ms = 650) {
  const [value, setValue] = createSignal(source())
  let raf = 0
  createEffect(() => {
    const to = source()
    const from = untrack(value)
    if (prefersReducedMotion() || from === to) {
      setValue(to)
      return
    }
    cancelAnimationFrame(raf)
    const t0 = performance.now()
    const step = () => {
      const p = Math.max(0, Math.min(1, (performance.now() - t0) / ms))
      const e = 1 - Math.pow(1 - p, 4)
      setValue(from + (to - from) * e)
      if (p < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
  })
  onCleanup(() => cancelAnimationFrame(raf))
  return value
}

const statusText = (s: RunStatus) => t(`hud.status.${s}` as MessageId)

export function Reactor(props: { status: RunStatus; size?: number }) {
  const s = () => props.size ?? 40
  return (
    <svg class={`reactor r-${props.status}`} width={s()} height={s()} viewBox="0 0 40 40" aria-hidden="true">
      <defs>
        <radialGradient id="rx-core" cx="40%" cy="35%" r="70%">
          <stop offset="0%" stop-color="#ffffff" />
          <stop offset="35%" stop-color="var(--rc)" />
          <stop offset="100%" stop-color="var(--rc)" stop-opacity="0.15" />
        </radialGradient>
      </defs>
      <g class="rx-ticks">
        <circle cx="20" cy="20" r="18" fill="none" stroke="var(--rc)" stroke-width="2" stroke-dasharray="1 3.71" opacity="0.7" />
      </g>
      <g class="rx-arcs">
        <circle cx="20" cy="20" r="14" fill="none" stroke="var(--rc)" stroke-width="1.6" stroke-dasharray="14 8" opacity="0.9" />
      </g>
      <circle class="rx-core" cx="20" cy="20" r="8.5" fill="url(#rx-core)" />
      <polygon
        points="20,15.5 23.9,17.75 23.9,22.25 20,24.5 16.1,22.25 16.1,17.75"
        fill="none"
        stroke="#04101f"
        stroke-width="1.4"
      />
    </svg>
  )
}

export function Sparkline(props: { points: { t: number; v: number }[]; color: string }) {
  const W = 300
  const H = 34
  const path = () => {
    const pts = props.points
    if (pts.length < 2) return { line: "", area: "" }
    const t0 = pts[0].t
    const t1 = pts[pts.length - 1].t || t0 + 1
    const maxV = Math.max(1, ...pts.map((p) => p.v))
    const xy = pts.map((p) => [((p.t - t0) / Math.max(1, t1 - t0)) * W, H - 3 - (p.v / maxV) * (H - 8)] as const)
    let d = `M${xy[0][0].toFixed(1)},${xy[0][1].toFixed(1)}`
    for (let i = 1; i < xy.length; i++) {
      const [x0, y0] = xy[i - 1]
      const [x1, y1] = xy[i]
      const mx = (x0 + x1) / 2
      d += ` C${mx.toFixed(1)},${y0.toFixed(1)} ${mx.toFixed(1)},${y1.toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`
    }
    const last = xy[xy.length - 1]
    return { line: d, area: `${d} L${last[0].toFixed(1)},${H} L0,${H} Z`, end: last }
  }
  return (
    <svg class="spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ "--c": props.color }}>
      <defs>
        <linearGradient id="spark-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color={props.color} stop-opacity="0.45" />
          <stop offset="100%" stop-color={props.color} stop-opacity="0" />
        </linearGradient>
      </defs>
      <path d={path().area} fill="url(#spark-fill)" />
      <path d={path().line} fill="none" stroke={props.color} stroke-width="1.5" vector-effect="non-scaling-stroke" />
    </svg>
  )
}

interface HudProps {
  status: RunStatus
  elapsed: number
  sessionID: string
  tokensIn: number
  tokensOut: number
  agents: number
  steps: number
  tools: number
  failed: number
  active: number
  history: { t: number; v: number }[]
  sessionSlot?: JSX.Element
}

export function Hud(props: HudProps) {
  const tokens = useTween(() => props.tokensIn + props.tokensOut)
  const tin = useTween(() => props.tokensIn)
  const steps = useTween(() => props.steps)
  const tools = useTween(() => props.tools)
  const inPct = () => {
    const tot = props.tokensIn + props.tokensOut
    return tot > 0 ? (props.tokensIn / tot) * 100 : 50
  }
  const rate = () => {
    const h = props.history
    if (h.length < 2) return 0
    const a = h[Math.max(0, h.length - 6)]
    const b = h[h.length - 1]
    const dt = (b.t - a.t) / 1000
    return dt > 0 ? Math.max(0, (b.v - a.v) / dt) : 0
  }

  return (
    <div class="hud">
      <div class="hud-top">
        <Reactor status={props.status} />
        <div class="hud-titles">
          <div class="hud-title">{t("hud.title")}</div>
          <div class="hud-sub">
            <Show when={props.sessionSlot} fallback={<span class="hud-session">{t("hud.session", props.sessionID.slice(-8))}</span>}>
              {props.sessionSlot}
            </Show>
            <span class="hud-clock">{fmtClock(props.elapsed)}</span>
          </div>
        </div>
        <div class={`hud-status st-${props.status}`}>
          <i />
          {statusText(props.status)}
        </div>
      </div>

      <div class="hud-stats">
        <div class="stat stat-wide">
          <div class="stat-head">
            <span class="stat-label">{t("hud.tokens")}</span>
            <Show when={props.status === "running" && rate() > 0}>
              <span class="stat-rate">{t("hud.rate", fmtTokens(rate()))}</span>
            </Show>
          </div>
          <div class="stat-value grad">{fmtTokens(tokens())}</div>
          <div class="stat-split" title={t("hud.split", fmtTokens(props.tokensIn), fmtTokens(props.tokensOut))}>
            <i class="in" style={{ width: `${inPct()}%` }} />
            <i class="out" style={{ width: `${100 - inPct()}%` }} />
          </div>
          <div class="stat-legend">
            <span>
              <b class="dot in" />
              {t("hud.in", fmtTokens(tin()))}
            </span>
            <span>
              <b class="dot out" />
              {t("hud.out", fmtTokens(tokens() - tin()))}
            </span>
          </div>
          <Sparkline points={props.history} color="#67e8f9" />
        </div>
        <div class="stat-col">
          <div class="stat">
            <span class="stat-label">{t("hud.steps")}</span>
            <div class="stat-value">{Math.round(steps())}</div>
          </div>
          <div class="stat">
            <span class="stat-label">{t("hud.tools")}</span>
            <div class="stat-value">
              {Math.round(tools())}
              <Show when={props.failed > 0}>
                <span class="stat-fail">✕{props.failed}</span>
              </Show>
            </div>
          </div>
          <div class="stat">
            <span class="stat-label">{t("hud.agents")}</span>
            <div class="stat-value">{props.agents}</div>
          </div>
          <div class="stat">
            <span class="stat-label">{t("hud.active")}</span>
            <div class="stat-value" classList={{ pulse: props.active > 0 }}>
              {props.active}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
