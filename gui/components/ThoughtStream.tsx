import { For, createEffect, on } from "solid-js"
import type { ThoughtEntry } from "../../src/types"
import { C } from "../theme"
import { fmtClockTime, t, type MessageId } from "../i18n"

interface ThoughtStreamProps {
  thoughts: ThoughtEntry[]
}

const TYPES: Record<string, { color: string }> = {
  reasoning: { color: C.reasoning },
  text: { color: C.text },
  tool: { color: C.tool },
  system: { color: C.core },
  error: { color: C.fail },
}
const tag = (type: string) => t(`stream.tag.${TYPES[type] ? type : "system"}` as MessageId)

const clean = (s: string) => s.replace(/^[\p{Extended_Pictographic}️‍\s]+/u, "")

const time = fmtClockTime

// Thought objects are re-created on every state push; keep one per id so
// <For> doesn't rebuild (and re-animate) the whole log each time.
const cache = new Map<string, ThoughtEntry>()
const stable = (list: ThoughtEntry[]) => {
  const out = list.map((t) => {
    const c = cache.get(t.id)
    if (c && c.content === t.content && c.timestamp === t.timestamp) return c
    cache.set(t.id, t)
    return t
  })
  if (cache.size > 600) {
    const keep = new Set(out.map((t) => t.id))
    for (const k of cache.keys()) if (!keep.has(k)) cache.delete(k)
  }
  return out
}

export function ThoughtStream(props: ThoughtStreamProps) {
  let box!: HTMLDivElement
  const recent = () => stable(props.thoughts.slice(-60))
  let stick = true

  createEffect(
    on(
      () => props.thoughts.length,
      () => {
        if (stick && box) queueMicrotask(() => box.scrollTo({ top: box.scrollHeight, behavior: "smooth" }))
      },
    ),
  )

  return (
    <div
      class="ts-box"
      ref={box}
      onScroll={() => {
        stick = box.scrollHeight - box.scrollTop - box.clientHeight < 30
      }}
    >
      <For each={recent()}>
        {(th, i) => {
          const look = TYPES[th.type] ?? TYPES.system
          return (
            <div class="ts-line" classList={{ latest: i() === recent().length - 1 }} style={{ "--c": look.color }}>
              <span class="ts-time">{time(th.timestamp)}</span>
              <span class="ts-tag">{tag(th.type)}</span>
              <span class="ts-text">{clean(th.content)}</span>
            </div>
          )
        }}
      </For>
      <div class="ts-prompt">
        <span>❯</span>
        <i class="ts-caret" />
      </div>
    </div>
  )
}
