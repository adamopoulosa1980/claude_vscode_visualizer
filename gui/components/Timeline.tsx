import { For, Index, Show, createMemo } from "solid-js"
import type { DagNode } from "../../src/types"
import { fmtDuration, nodeColor, nodeGlyph, nodeTitle, stepCaptionOrState, stepOrb } from "../theme"

interface TimelineProps {
  nodes: Record<string, DagNode>
  startedAt?: number
  endedAt?: number
  now: number
  selectedId: string | null
  onSelect: (node: DagNode) => void
}

const idNum = (id: string) => {
  const m = /(\d+)$/.exec(id)
  return m ? parseInt(m[1], 10) : 0
}

export function Timeline(props: TimelineProps) {
  const rows = createMemo(() => {
    const all = Object.values(props.nodes).filter((n) => n.id !== "execution" && n.startedAt)
    const steps = all.filter((n) => n.type === "step").sort((a, b) => idNum(a.id) - idNum(b.id))
    const kids = new Map<string, DagNode[]>()
    const orphans: DagNode[] = []
    for (const n of all) {
      if (n.type === "step") continue
      if (n.parentID && props.nodes[n.parentID]) {
        if (!kids.has(n.parentID)) kids.set(n.parentID, [])
        kids.get(n.parentID)!.push(n)
      } else orphans.push(n)
    }
    const out: { node: DagNode; depth: number }[] = []
    // depth-first so subagent calls appear indented under their `task`
    const walk = (n: DagNode, depth: number) => {
      out.push({ node: n, depth: Math.min(depth, 4) })
      if (depth > 6) return
      for (const k of (kids.get(n.id) ?? []).sort((a, b) => idNum(a.id) - idNum(b.id))) walk(k, depth + 1)
    }
    for (const s of steps) walk(s, 0)
    for (const o of orphans) walk(o, 0)
    return out
  })

  const t0 = () => {
    if (props.startedAt) return props.startedAt
    const starts = rows().map((r) => r.node.startedAt!)
    return starts.length ? Math.min(...starts) : props.now
  }
  const t1 = () => Math.max(t0() + 1000, props.endedAt ?? props.now)
  const span = () => t1() - t0()

  const ticks = createMemo(() => {
    const s = span()
    const steps = [500, 1000, 2000, 5000, 10_000, 15_000, 30_000, 60_000, 120_000, 300_000, 600_000]
    const step = steps.find((x) => s / x <= 5) ?? 600_000
    const out: { pct: number; label: string }[] = []
    for (let v = step; v < s; v += step) out.push({ pct: (v / s) * 100, label: fmtDuration(v) })
    return out
  })

  return (
    <div class="tl-root">
      <div class="tl-axis">
        <div class="tl-axis-label" />
        <div class="tl-axis-track">
          <For each={ticks()}>
            {(tk) => (
              <span class="tl-tick" style={{ left: `${tk.pct}%` }}>
                {tk.label}
              </span>
            )}
          </For>
        </div>
      </div>
      <div class="tl-rows">
        <Index each={rows()}>
          {(row) => {
            const n = () => row().node
            const color = () => nodeColor(n())
            const start = () => ((n().startedAt! - t0()) / span()) * 100
            const end = () => {
              const e = n().endedAt ?? (n().status === "running" ? props.now : n().startedAt! + 200)
              return ((e - t0()) / span()) * 100
            }
            const width = () => Math.max(0.8, end() - start())
            const label = () =>
              n().type === "step"
                ? `${stepOrb(n())} · ${stepCaptionOrState(n(), n().status === "running", false)}`
                : nodeTitle(n())
            const dur = () =>
              n().durationMs ?? (n().status === "running" && n().startedAt ? props.now - n().startedAt! : undefined)
            return (
              <div
                class="tl-row"
                classList={{
                  sel: props.selectedId === n().id,
                  step: n().type === "step",
                }}
                style={{ "--c": color() }}
                onClick={() => props.onSelect(n())}
              >
                <div class="tl-label" style={{ "padding-left": `${row().depth * 12}px` }}>
                  <span class="tl-glyph">{n().type === "step" ? "▸" : nodeGlyph(n())}</span>
                  <span class="tl-name">{label()}</span>
                </div>
                <div class="tl-track">
                  <For each={ticks()}>{(tk) => <i class="tl-grid" style={{ left: `${tk.pct}%` }} />}</For>
                  <div
                    class={`tl-bar s-${n().status}`}
                    style={{ left: `${start()}%`, width: `${width()}%` }}
                  />
                  <Show when={dur() !== undefined}>
                    <span
                      class="tl-dur"
                      style={
                        end() > 78
                          ? { right: `${100 - start() + 1}%` }
                          : { left: `calc(${end()}% + 4px)` }
                      }
                    >
                      {fmtDuration(dur())}
                    </span>
                  </Show>
                </div>
              </div>
            )
          }}
        </Index>
      </div>
      <Show when={props.endedAt === undefined && props.startedAt !== undefined}>
        <div class="tl-now" />
      </Show>
    </div>
  )
}
