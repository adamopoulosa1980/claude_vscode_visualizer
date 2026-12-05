// Shared constellation layout (same formulas as the canvas Neural Map):
// steps on a golden spiral that climbs a helix in time, tools fanned outward
// from their step, subagent calls orbiting the `task` node that spawned them.
import type { DagNode } from "../../src/types"

export const HSTEP = 44
export const LEAF_RISE = 14
export const CORE_H = -HSTEP * 1.5

export interface Placed {
  id: string
  kind: "step" | "leaf"
  x: number
  y: number
  h: number
  a: number
  parent?: string
  num: number
}

export const idNum = (id: string) => {
  const m = /(\d+)$/.exec(id)
  return m ? parseInt(m[1], 10) : 0
}

export function layout(nodes: Record<string, DagNode>): { placed: Map<string, Placed>; hCenter: number; maxR: number } {
  const list = Object.values(nodes).filter((n) => n.id !== "execution")
  const steps = list.filter((n) => n.type === "step").sort((a, b) => idNum(a.id) - idNum(b.id))
  const leaves = list.filter((n) => n.type !== "step").sort((a, b) => idNum(a.id) - idNum(b.id))
  const placed = new Map<string, Placed>()

  steps.forEach((s, i) => {
    const a = -Math.PI / 2 + i * 0.85
    const R = 84 + i * 24
    placed.set(s.id, { id: s.id, kind: "step", x: Math.cos(a) * R, y: Math.sin(a) * R, a, h: i * HSTEP, num: idNum(s.id) })
  })

  const groups = new Map<string, DagNode[]>()
  const nested = new Map<string, DagNode[]>()
  for (const l of leaves) {
    if (l.parentID && nodes[l.parentID] && nodes[l.parentID].type !== "step") {
      if (!nested.has(l.parentID)) nested.set(l.parentID, [])
      nested.get(l.parentID)!.push(l)
      continue
    }
    const key = l.parentID && placed.has(l.parentID) ? l.parentID : "__core"
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(l)
  }
  const leaf = (k: DagNode, x: number, y: number, a: number, h: number, parent?: string) =>
    placed.set(k.id, { id: k.id, kind: "leaf", x, y, a, h, parent, num: idNum(k.id) })

  for (const [pid, kids] of groups) {
    const m = kids.length
    if (pid === "__core") {
      kids.forEach((k, j) => {
        const a = (j / m) * Math.PI * 2
        leaf(k, Math.cos(a) * 50, Math.sin(a) * 50, a, CORE_H + LEAF_RISE)
      })
      continue
    }
    const base = placed.get(pid)!
    const span = Math.min(Math.PI * 1.25, 0.6 * (m - 1))
    kids.forEach((k, j) => {
      const a = base.a + (m === 1 ? 0 : -span / 2 + (span * j) / (m - 1))
      const R = 40 + (m > 4 ? (j % 2) * 14 : 0)
      leaf(k, base.x + Math.cos(a) * R, base.y + Math.sin(a) * R, a, base.h + LEAF_RISE, pid)
    })
  }
  for (let depth = 0; depth < 4 && nested.size > 0; depth++) {
    for (const [pid, kids] of [...nested]) {
      const base = placed.get(pid)
      if (!base) continue
      nested.delete(pid)
      const m = kids.length
      const span = Math.min(Math.PI * 1.5, 0.5 * (m - 1))
      kids.forEach((k, j) => {
        const a = base.a + (m === 1 ? 0 : -span / 2 + (span * j) / (m - 1))
        const R = 28 + (m > 5 ? (j % 3) * 11 : 0)
        leaf(k, base.x + Math.cos(a) * R, base.y + Math.sin(a) * R, a, base.h + LEAF_RISE, pid)
      })
    }
  }
  for (const kids of nested.values())
    kids.forEach((k, j) => {
      const a = (j / Math.max(1, kids.length)) * Math.PI * 2
      leaf(k, Math.cos(a) * 50, Math.sin(a) * 50, a, CORE_H + LEAF_RISE)
    })

  let maxR = 120
  for (const p of placed.values()) maxR = Math.max(maxR, Math.hypot(p.x, p.y) + 50)
  const hCenter = (CORE_H + Math.max(0, steps.length - 1) * HSTEP) / 2
  return { placed, hCenter, maxR }
}
