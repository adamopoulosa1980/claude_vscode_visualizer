import { createEffect, createSignal, onCleanup, onMount, Show, For } from "solid-js"
import type { DagNode } from "../../src/types"
import {
  C,
  fmtDuration,
  hexA,
  nodeColor,
  nodeGlyph,
  prefersReducedMotion,
  groupLabel,
  nodeTitle,
  statusLabel,
  stepCaptionOrState,
  stepNumber,
  stepOrb,
  groupBoost,
  toolLook,
} from "../theme"
import { drawSigil } from "./sigil"
import { t, tn } from "../i18n"

export type RunStatus = "idle" | "running" | "error" | "done"

interface NeuralMapProps {
  nodes: Record<string, DagNode>
  status: RunStatus
  selectedId: string | null
  onSelect: (node: DagNode | null) => void
  onFull3d?: () => void
  /** Grouped view controls (see gui/grouping.ts) */
  grouped?: boolean
  onToggleGrouping?: () => void
  onCollapseAll?: () => void
}

interface Sim {
  id: string
  kind: "core" | "step" | "leaf"
  data?: DagNode
  num: number
  x: number
  y: number
  tx: number
  ty: number
  a: number
  r: number
  color: string
  status: string
  born: number
  spawned: boolean
  flash: number
  parent?: string
  seed: number
  // pseudo-3D: height (time axis) + projected position/scale/depth for this frame
  h: number
  th: number
  px: number
  py: number
  pf: number
  pd: number
}

interface Spark {
  x: number
  y: number
  vx: number
  vy: number
  life: number
  max: number
  color: string
  size: number
}

interface Ring {
  x: number
  y: number
  t0: number
  dur: number
  r0: number
  r1: number
  color: string
}

const LEGEND = [
  { id: "step", color: C.step },
  { id: "read", color: C.file },
  { id: "edit", color: C.edit },
  { id: "shell", color: C.shell },
  { id: "search", color: C.search },
  { id: "web", color: C.web },
  { id: "agent", color: C.task },
  { id: "mcp", color: C.mcp },
  { id: "fail", color: C.fail },
]
const legendLabel = (id: string) => (id === "fail" ? t("map.legend.fail") : groupLabel(id))

const idNum = (id: string) => {
  const m = /(\d+)$/.exec(id)
  return m ? parseInt(m[1], 10) : 0
}
const easeOutBack = (x: number) => {
  const c1 = 1.70158
  const c3 = c1 + 1
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2)
}
const easeOut = (x: number) => 1 - Math.pow(1 - x, 3)
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))

// pseudo-3D constants
const HSTEP = 44 // height gained per step (time axis)
const LEAF_RISE = 14 // tools float a little above their step
const PITCH_3D = 0.42 // camera tilt in 3D (pi/2 = straight down = 2D)
const PERSP_D = 420 // perspective distance
const AUTO_SPIN = 0.00012 // rad/ms idle rotation in 3D
const MODE_KEY = "agent-visualizer:map3d"
const readMode3d = () => {
  try {
    return localStorage.getItem(MODE_KEY) === "3d"
  } catch {
    return false
  }
}

export function NeuralMap(props: NeuralMapProps) {
  let wrap!: HTMLDivElement
  let canvas!: HTMLCanvasElement
  let ctx!: CanvasRenderingContext2D

  const [hover, setHover] = createSignal<{ node: DagNode; x: number; y: number } | null>(null)
  const [follow, setFollow] = createSignal(true)
  const [, setTick] = createSignal(0)

  const reduced = prefersReducedMotion()
  /** When the map opened: the sigil at the core writes itself from here. */
  const sigilBorn = performance.now()
  const sims = new Map<string, Sim>()
  let sparks: Spark[] = []
  let rings: Ring[] = []
  let firstSync = true
  let hoverId: string | null = null
  let visible = true
  let raf = 0
  let lastT = performance.now()

  const cam = { x: 0, y: 0, k: 1 }
  const camT = { x: 0, y: 0, k: 1 }
  let W = 300
  let H = 300
  let dpr = 1

  const core: Sim = {
    id: "__core",
    kind: "core",
    num: 0,
    x: 0,
    y: 0,
    tx: 0,
    ty: 0,
    a: 0,
    r: 24, // the sigil at the heart of the spiral (see sigil.ts)
    color: C.core,
    status: "idle",
    born: performance.now(),
    spawned: true,
    flash: 0,
    seed: 1.3,
    h: -HSTEP * 1.5,
    th: -HSTEP * 1.5,
    px: 0,
    py: 0,
    pf: 1,
    pd: 0,
  }

  // ── Pseudo-3D view ─────────────────────────────────────────────────────
  // One projection for both modes. In 2D (yaw 0, pitch 90° = top-down, no
  // height, no perspective) it is the identity, so the 2D map is unchanged.
  // In 3D the camera tilts, steps climb a helix along the time axis and the
  // whole constellation slowly turns.
  const [mode3d, setMode3dRaw] = createSignal(readMode3d())
  const setMode3d = (v: boolean) => {
    setMode3dRaw(v)
    try {
      localStorage.setItem(MODE_KEY, v ? "3d" : "2d")
    } catch {}
    if (!v) viewT.yaw = Math.round(view.yaw / (Math.PI * 2)) * Math.PI * 2 // unwind to the nearest full turn
  }
  const TOP = Math.PI / 2
  const view = { yaw: 0, pitch: TOP, hs: 0, persp: 0, hc: 0 }
  const viewT = { yaw: 0, pitch: TOP, hs: 0, persp: 0, hc: 0 }
  if (mode3d()) Object.assign(viewT, { pitch: PITCH_3D, hs: 1, persp: 1 })
  let rotating = false

  function project(x: number, h: number, y: number) {
    const Yd = -(h - view.hc) * view.hs
    const cy = Math.cos(view.yaw)
    const sy = Math.sin(view.yaw)
    const X1 = x * cy + y * sy
    const Z1 = -x * sy + y * cy
    const cp = Math.cos(view.pitch)
    const sp = Math.sin(view.pitch)
    const Y2 = Yd * cp + Z1 * sp
    const Z2 = -Yd * sp + Z1 * cp
    const f = clamp(PERSP_D / (PERSP_D + Z2 * view.persp), 0.35, 2.5)
    return { x: X1 * f, y: Y2 * f, f, d: Z2 }
  }
  const projectSim = (s: Sim) => {
    const p = project(s.x, s.h, s.y)
    s.px = p.x
    s.py = p.y
    s.pf = p.f
    s.pd = p.d
  }
  // farther = dimmer (1 in 2D)
  const depthAlpha = (s: Sim) => (view.hs < 0.01 ? 1 : 1 - view.hs * clamp((1 - s.pf) * 1.6, 0, 0.6))

  // ── Background layers (screen space) ───────────────────────────────────
  const stars = Array.from({ length: 170 }, () => ({
    x: Math.random(),
    y: Math.random(),
    z: 0.2 + Math.random() * 0.8,
    s: Math.random() < 0.9 ? 1 : 1.8,
    ph: Math.random() * Math.PI * 2,
    sp: 0.0006 + Math.random() * 0.0025,
  }))
  const nebulae = [
    { x: 0.2, y: 0.25, r: 0.75, color: "#2563eb", a: 0.16, ph: 0, sp: 0.00011 },
    { x: 0.85, y: 0.7, r: 0.65, color: "#9333ea", a: 0.14, ph: 2, sp: 0.00009 },
    { x: 0.55, y: 1.0, r: 0.55, color: "#db2777", a: 0.08, ph: 4, sp: 0.00013 },
    { x: 0.6, y: 0.1, r: 0.5, color: "#0891b2", a: 0.1, ph: 1, sp: 0.00015 },
  ]

  // ── Glow sprite cache ──────────────────────────────────────────────────
  const sprites = new Map<string, HTMLCanvasElement>()
  const sprite = (color: string) => {
    let s = sprites.get(color)
    if (s) return s
    s = document.createElement("canvas")
    s.width = s.height = 64
    const g = s.getContext("2d")!
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32)
    grad.addColorStop(0, hexA(color, 1))
    grad.addColorStop(0.18, hexA(color, 0.55))
    grad.addColorStop(0.45, hexA(color, 0.14))
    grad.addColorStop(1, hexA(color, 0))
    g.fillStyle = grad
    g.fillRect(0, 0, 64, 64)
    sprites.set(color, s)
    return s
  }

  // ── Layout: steps on a golden spiral, tools fanned outward ─────────────
  function sync(nodes: Record<string, DagNode>) {
    const now = performance.now()
    const list = Object.values(nodes).filter((n) => n.id !== "execution")
    if (list.length === 0) {
      if (sims.size > 0) {
        sims.clear()
        sparks = []
        rings.push({ x: core.px, y: core.py, t0: now, dur: 1200, r0: 10, r1: 220, color: C.core })
      }
      viewT.hc = core.th
      return
    }
    const steps = list.filter((n) => n.type === "step").sort((a, b) => idNum(a.id) - idNum(b.id))
    const leaves = list.filter((n) => n.type !== "step").sort((a, b) => idNum(a.id) - idNum(b.id))

    const targets = new Map<string, { x: number; y: number; a: number; h: number }>()
    steps.forEach((s, i) => {
      const a = -Math.PI / 2 + i * 0.85
      const R = 84 + i * 24
      targets.set(s.id, { x: Math.cos(a) * R, y: Math.sin(a) * R, a, h: i * HSTEP })
    })
    // rotate around the middle of the helix
    viewT.hc = (core.th + Math.max(0, steps.length - 1) * HSTEP) / 2
    const groups = new Map<string, DagNode[]>()
    // Subagent calls hang off the `task` node that spawned them (leaf → leaf)
    const nested = new Map<string, DagNode[]>()
    for (const l of leaves) {
      if (l.parentID && nodes[l.parentID] && nodes[l.parentID].type !== "step") {
        if (!nested.has(l.parentID)) nested.set(l.parentID, [])
        nested.get(l.parentID)!.push(l)
        continue
      }
      const key = l.parentID && targets.has(l.parentID) ? l.parentID : "__core"
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key)!.push(l)
    }
    for (const [pid, kids] of groups) {
      const m = kids.length
      if (pid === "__core") {
        kids.forEach((k, j) => {
          const a = (j / m) * Math.PI * 2
          targets.set(k.id, { x: Math.cos(a) * 50, y: Math.sin(a) * 50, a, h: core.th + LEAF_RISE })
        })
        continue
      }
      const base = targets.get(pid)!
      const span = Math.min(Math.PI * 1.25, 0.6 * (m - 1))
      kids.forEach((k, j) => {
        const a = base.a + (m === 1 ? 0 : -span / 2 + (span * j) / (m - 1))
        const R = 40 + (m > 4 ? (j % 2) * 14 : 0)
        targets.set(k.id, { x: base.x + Math.cos(a) * R, y: base.y + Math.sin(a) * R, a, h: base.h + LEAF_RISE })
      })
    }
    // Nested orbits (a few levels deep is plenty for subagents of subagents)
    for (let depth = 0; depth < 4 && nested.size > 0; depth++) {
      for (const [pid, kids] of [...nested]) {
        const base = targets.get(pid)
        if (!base) continue
        nested.delete(pid)
        const m = kids.length
        const span = Math.min(Math.PI * 1.5, 0.5 * (m - 1))
        kids.forEach((k, j) => {
          const a = base.a + (m === 1 ? 0 : -span / 2 + (span * j) / (m - 1))
          const R = 28 + (m > 5 ? (j % 3) * 11 : 0)
          targets.set(k.id, { x: base.x + Math.cos(a) * R, y: base.y + Math.sin(a) * R, a, h: base.h + LEAF_RISE })
        })
      }
    }
    // Anything still unplaced (parent missing) orbits the core
    for (const kids of nested.values())
      kids.forEach((k, j) => {
        const a = (j / Math.max(1, kids.length)) * Math.PI * 2
        targets.set(k.id, { x: Math.cos(a) * 50, y: Math.sin(a) * 50, a, h: core.th + LEAF_RISE })
      })

    const seen = new Set<string>()
    let stagger = 0
    for (const n of [...steps, ...leaves]) {
      seen.add(n.id)
      const tgt = targets.get(n.id)!
      const color = nodeColor(n)
      let s = sims.get(n.id)
      if (!s) {
        const origin = (n.parentID && sims.get(n.parentID)) || core
        s = {
          id: n.id,
          kind: n.type === "step" ? "step" : "leaf",
          data: n,
          num: idNum(n.id),
          x: origin.x,
          y: origin.y,
          tx: tgt.x,
          ty: tgt.y,
          a: tgt.a,
          r: n.type === "step" ? 12 + groupBoost(n) : 7.5,
          color,
          status: n.status,
          born: now + (firstSync ? stagger++ * 55 : 0),
          spawned: false,
          flash: 0,
          parent: n.parentID,
          seed: Math.random() * 1000,
          h: origin.h,
          th: tgt.h,
          px: origin.px,
          py: origin.py,
          pf: origin.pf,
          pd: origin.pd,
        }
        sims.set(n.id, s)
      } else {
        if (s.status !== n.status && s.spawned) {
          s.flash = now
          // effects live in projected (screen-world) space
          if (n.status === "completed") {
            rings.push({ x: s.px, y: s.py, t0: now, dur: 900, r0: s.r * s.pf, r1: s.r * 3.2 * s.pf, color: C.ok })
            burst(s.px, s.py, color, 8, 0.06)
          } else if (n.status === "failed") {
            rings.push({ x: s.px, y: s.py, t0: now, dur: 1100, r0: s.r * s.pf, r1: s.r * 4.5 * s.pf, color: C.fail })
            burst(s.px, s.py, C.fail, 22, 0.12)
          }
        }
        s.data = n
        s.color = color
        s.status = n.status
        s.tx = tgt.x
        s.ty = tgt.y
        s.th = tgt.h
        s.a = tgt.a
        s.parent = n.parentID
      }
    }
    for (const id of [...sims.keys()]) if (!seen.has(id)) sims.delete(id)
    firstSync = false
  }

  function burst(x: number, y: number, color: string, n: number, speed: number) {
    if (reduced) return
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2
      const v = speed * (0.4 + Math.random())
      sparks.push({
        x,
        y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v,
        life: 0,
        max: 500 + Math.random() * 600,
        color,
        size: 3 + Math.random() * 5,
      })
    }
  }

  // ── Camera ─────────────────────────────────────────────────────────────
  function fit() {
    // bounds of the projected *targets* (identical to tx/ty in 2D)
    const c = project(0, core.th, 0)
    let minX = c.x - 60
    let maxX = c.x + 60
    let minY = c.y - 60
    let maxY = c.y + 60
    for (const s of sims.values()) {
      const p = project(s.tx, s.th, s.ty)
      minX = Math.min(minX, p.x - 34)
      maxX = Math.max(maxX, p.x + 34)
      minY = Math.min(minY, p.y - 30)
      maxY = Math.max(maxY, p.y + 38)
    }
    const k = clamp(Math.min(W / (maxX - minX), H / (maxY - minY)), 0.3, 1.7)
    camT.x = (minX + maxX) / 2
    camT.y = (minY + maxY) / 2
    camT.k = k
  }

  const toWorld = (px: number, py: number) => ({
    x: (px - W / 2) / cam.k + cam.x,
    y: (py - H / 2) / cam.k + cam.y,
  })
  const toScreen = (x: number, y: number) => ({
    x: (x - cam.x) * cam.k + W / 2,
    y: (y - cam.y) * cam.k + H / 2,
  })

  function hit(px: number, py: number): Sim | null {
    const w = toWorld(px, py)
    let best: Sim | null = null
    let bestD = Infinity
    for (const s of [core, ...sims.values()]) {
      if (!s.spawned) continue
      const d = Math.hypot(s.px - w.x, s.py - w.y)
      if (d < s.r * s.pf + 6 / cam.k + 3 && d < bestD) {
        best = s
        bestD = d
      }
    }
    return best
  }

  // ── Drawing ────────────────────────────────────────────────────────────
  const statusColor = () =>
    props.status === "running" ? C.core : props.status === "done" ? C.ok : props.status === "error" ? C.fail : C.idle

  function bez(ax: number, ay: number, cx: number, cy: number, bx: number, by: number, u: number) {
    const v = 1 - u
    return { x: v * v * ax + 2 * v * u * cx + u * u * bx, y: v * v * ay + 2 * v * u * cy + u * u * by }
  }

  function draw(t: number, dt: number) {
    const running = props.status === "running"
    const motion = reduced ? 0 : 1

    // background
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = "source-over"
    const bg = ctx.createRadialGradient(W / 2, H * 0.45, 0, W / 2, H * 0.45, Math.max(W, H) * 0.8)
    bg.addColorStop(0, "#0c1734")
    bg.addColorStop(0.55, "#070d20")
    bg.addColorStop(1, "#02040b")
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, W, H)

    ctx.globalCompositeOperation = "lighter"
    const spinShift = view.yaw * W * 0.12 // background parallax while the 3D view turns (0 in 2D)
    for (const nb of nebulae) {
      const r = nb.r * Math.max(W, H)
      const x = nb.x * W + Math.sin(t * nb.sp * motion + nb.ph) * 40 - cam.x * cam.k * 0.05 - spinShift * 0.25
      const y = nb.y * H + Math.cos(t * nb.sp * motion + nb.ph) * 30 - cam.y * cam.k * 0.05
      ctx.globalAlpha = nb.a
      ctx.drawImage(sprite(nb.color), x - r, y - r, r * 2, r * 2)
    }
    ctx.fillStyle = "#ffffff"
    for (const st of stars) {
      const px = (((st.x * W - cam.x * cam.k * st.z * 0.2 - spinShift * st.z) % W) + W) % W
      const py = (((st.y * H - cam.y * cam.k * st.z * 0.2) % H) + H) % H
      ctx.globalAlpha = st.z * (0.35 + 0.45 * (0.5 + 0.5 * Math.sin(t * st.sp * motion + st.ph)))
      ctx.fillRect(px, py, st.s, st.s)
    }

    // world transform
    const k = cam.k
    ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * (W / 2 - cam.x * k), dpr * (H / 2 - cam.y * k))
    ctx.globalCompositeOperation = "source-over"
    ctx.globalAlpha = 1

    // polar HUD grid — a "floor" at the core's height (plain circles in 2D)
    let maxR = 120
    for (const s of sims.values()) maxR = Math.max(maxR, Math.hypot(s.tx, s.ty) + 50)
    ctx.lineWidth = 1 / k
    const SEG = 72
    for (let r = 60; r <= maxR; r += 60) {
      ctx.strokeStyle = hexA(C.core, r % 180 === 0 ? 0.09 : 0.045)
      ctx.beginPath()
      for (let i = 0; i <= SEG; i++) {
        const a = (i / SEG) * Math.PI * 2
        const p = project(Math.cos(a) * r, core.h, Math.sin(a) * r)
        if (i === 0) ctx.moveTo(p.x, p.y)
        else ctx.lineTo(p.x, p.y)
      }
      ctx.stroke()
    }
    ctx.strokeStyle = hexA(C.core, 0.035)
    ctx.beginPath()
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2
      const p0 = project(Math.cos(a) * 30, core.h, Math.sin(a) * 30)
      const p1 = project(Math.cos(a) * maxR, core.h, Math.sin(a) * maxR)
      ctx.moveTo(p0.x, p0.y)
      ctx.lineTo(p1.x, p1.y)
    }
    ctx.stroke()

    // radar sweep while running (flat effect: fades out as the view tilts)
    const anyCtx = ctx as CanvasRenderingContext2D & {
      createConicGradient?: (a: number, x: number, y: number) => CanvasGradient
    }
    if (running && motion && anyCtx.createConicGradient && view.hs < 0.98) {
      ctx.globalAlpha = 1 - view.hs
      const sweep = (t * 0.0011) % (Math.PI * 2)
      const wedge = 0.14
      const g = anyCtx.createConicGradient(sweep - wedge * Math.PI * 2, 0, 0)
      g.addColorStop(0, hexA(C.core, 0))
      g.addColorStop(wedge, hexA(C.core, 0.1))
      g.addColorStop(wedge + 0.001, hexA(C.core, 0))
      g.addColorStop(1, hexA(C.core, 0))
      ctx.fillStyle = g
      ctx.beginPath()
      ctx.arc(0, 0, maxR, 0, Math.PI * 2)
      ctx.fill()
      ctx.globalAlpha = 1
    }

    // edges
    const live = [...sims.values()].filter((s) => s.spawned)
    const steps = live.filter((s) => s.kind === "step").sort((a, b) => a.num - b.num)

    // 3D depth cue: drop lines from each step to the floor + a soft "shadow"
    // (zero length in 2D, so nothing is drawn there)
    if (view.hs > 0.02) {
      ctx.setLineDash([2, 4])
      ctx.lineWidth = 1 / k
      for (const s of steps) {
        const foot = project(s.x, core.h, s.y)
        const da = depthAlpha(s) * view.hs
        ctx.strokeStyle = hexA(C.step, 0.28 * da)
        ctx.beginPath()
        ctx.moveTo(s.px, s.py)
        ctx.lineTo(foot.x, foot.y)
        ctx.stroke()
        ctx.globalCompositeOperation = "lighter"
        ctx.globalAlpha = 0.35 * da
        const sr = s.r * 1.6 * foot.f
        ctx.drawImage(sprite(C.step), foot.x - sr, foot.y - sr * 0.45, sr * 2, sr * 0.9)
        ctx.globalAlpha = 1
        ctx.globalCompositeOperation = "source-over"
      }
      ctx.setLineDash([])
    }
    type Edge = { a: Sim; b: Sim; cx: number; cy: number; color: string; active: boolean; seed: number }
    const edges: Edge[] = []
    let prev: Sim = core
    for (const s of steps) {
      const mx = (prev.px + s.px) / 2
      const my = (prev.py + s.py) / 2
      // bow the spine outward from the core (same curve as before in 2D)
      const f = prev === core ? 0 : 0.12
      edges.push({
        a: prev,
        b: s,
        cx: mx + (mx - core.px) * f,
        cy: my + (my - core.py) * f,
        color: C.step,
        active: s.status === "running",
        seed: s.seed,
      })
      prev = s
    }
    for (const s of live) {
      if (s.kind !== "leaf") continue
      const p = (s.parent && sims.get(s.parent)) || core
      if (!p.spawned) continue
      edges.push({
        a: p,
        b: s,
        cx: (p.px + s.px) / 2,
        cy: (p.py + s.py) / 2,
        color: s.color,
        active: s.status === "running",
        seed: s.seed,
      })
    }

    ctx.lineCap = "round"
    for (const e of edges) {
      const da = Math.min(depthAlpha(e.a), depthAlpha(e.b))
      const g = ctx.createLinearGradient(e.a.px, e.a.py, e.b.px, e.b.py)
      g.addColorStop(0, hexA(e.a === core ? C.core : e.a.color, 0.35 * da))
      g.addColorStop(1, hexA(e.color, (e.active ? 0.8 : 0.4) * da))
      ctx.strokeStyle = g
      ctx.lineWidth = (e.b.kind === "step" ? 1.6 : 1.1) * Math.sqrt(e.b.pf)
      ctx.beginPath()
      ctx.moveTo(e.a.px, e.a.py)
      ctx.quadraticCurveTo(e.cx, e.cy, e.b.px, e.b.py)
      ctx.stroke()
    }

    // energy beam from core to the running step
    const runStep = steps.find((s) => s.status === "running")
    if (runStep && running) {
      ctx.save()
      ctx.shadowColor = C.core
      ctx.shadowBlur = 14
      ctx.strokeStyle = hexA(C.core, 0.35 + 0.25 * Math.sin(t * 0.012))
      ctx.lineWidth = 2.2
      ctx.setLineDash([2, 7])
      ctx.lineDashOffset = -t * 0.04 * motion
      ctx.beginPath()
      ctx.moveTo(core.px, core.py)
      ctx.lineTo(runStep.px, runStep.py)
      ctx.stroke()
      ctx.restore()
    }

    // flowing particles (stateless — derived from time)
    ctx.globalCompositeOperation = "lighter"
    if (motion) {
      for (const e of edges) {
        const n = e.active ? 5 : 2
        const spd = e.active ? 0.0009 : 0.00028
        const size = e.active ? 9 : 6
        const spr = sprite(e.color)
        const da = Math.min(depthAlpha(e.a), depthAlpha(e.b))
        for (let i = 0; i < n; i++) {
          const u = (t * spd + i / n + e.seed) % 1
          const p = bez(e.a.px, e.a.py, e.cx, e.cy, e.b.px, e.b.py, u)
          ctx.globalAlpha = (e.active ? 0.95 : 0.6) * Math.sin(u * Math.PI) * da
          ctx.drawImage(spr, p.x - size / 2, p.y - size / 2, size, size)
        }
      }
    }

    // shock rings
    rings = rings.filter((r) => t - r.t0 < r.dur)
    for (const r of rings) {
      const p = clamp((t - r.t0) / r.dur, 0, 1)
      const e = easeOut(p)
      ctx.globalAlpha = (1 - p) * 0.9
      ctx.strokeStyle = r.color
      ctx.lineWidth = 2.2 * (1 - p) + 0.4
      ctx.beginPath()
      ctx.arc(r.x, r.y, r.r0 + (r.r1 - r.r0) * e, 0, Math.PI * 2)
      ctx.stroke()
    }

    // sparks
    sparks = sparks.filter((s) => s.life < s.max)
    for (const s of sparks) {
      s.life += dt
      s.x += s.vx * dt
      s.y += s.vy * dt
      s.vx *= 0.985
      s.vy *= 0.985
      const p = s.life / s.max
      ctx.globalAlpha = 1 - p
      const sz = s.size * (1 - p * 0.6)
      ctx.drawImage(sprite(s.color), s.x - sz / 2, s.y - sz / 2, sz, sz)
    }

    // core + nodes; in 3D painted far → near so closer nodes overlap farther ones
    const labelsOn = k > 0.55
    const order: Sim[] = [core, ...live]
    if (view.hs > 0.01) order.sort((a, b) => b.pd - a.pd)
    for (const s of order) {
      if (s === core) {
        drawCore(t, running, motion)
        continue
      }
      const da = depthAlpha(s)
      const A = (v: number) => v * da
      const age = (t - s.born) / 650
      const sc = age >= 1 ? 1 : Math.max(0, easeOutBack(clamp(age, 0, 1)))
      const isRun = s.status === "running"
      const isFail = s.status === "failed"
      const isPend = s.status === "pending"
      const isHover = hoverId === s.id
      const isSel = props.selectedId === s.id
      const jitter = isFail && t - s.flash < 400 ? Math.sin(t * 0.25) * 2.2 : 0
      const fx = s.px + Math.sin(t * 0.0007 * motion + s.seed) * 1.3 + jitter
      const fy = s.py + Math.cos(t * 0.0009 * motion + s.seed) * 1.3
      const r = s.r * s.pf * sc * (isHover ? 1.18 : 1)
      if (r <= 0.2) continue
      const pulse = 0.5 + 0.5 * Math.sin(t * 0.005 + s.seed)

      // halo
      ctx.globalCompositeOperation = "lighter"
      ctx.globalAlpha = A(isRun ? 0.6 + 0.35 * pulse : isPend ? 0.15 : isSel || isHover ? 0.65 : 0.32)
      const hr = r * (isRun ? 4 : 3.2)
      ctx.drawImage(sprite(s.color), fx - hr, fy - hr, hr * 2, hr * 2)

      // ripples
      if (isRun && motion) {
        ctx.strokeStyle = s.color
        for (let j = 0; j < 2; j++) {
          const p = (t / 1400 + j / 2) % 1
          ctx.globalAlpha = A((1 - p) * 0.55)
          ctx.lineWidth = 1.2
          ctx.beginPath()
          ctx.arc(fx, fy, r + p * r * 2.2, 0, Math.PI * 2)
          ctx.stroke()
        }
      }

      // body
      ctx.globalCompositeOperation = "source-over"
      ctx.globalAlpha = A(isPend ? 0.55 : 1)
      ctx.fillStyle = "#081124"
      ctx.beginPath()
      ctx.arc(fx, fy, r, 0, Math.PI * 2)
      ctx.fill()
      const g = ctx.createRadialGradient(fx - r * 0.35, fy - r * 0.45, r * 0.05, fx, fy, r)
      g.addColorStop(0, "rgba(255,255,255,0.95)")
      g.addColorStop(0.28, s.color)
      g.addColorStop(1, hexA(s.color, 0.25))
      ctx.fillStyle = g
      ctx.fill()
      ctx.strokeStyle = s.color
      ctx.lineWidth = isSel ? 2 : 1.1
      ctx.stroke()

      // glyph
      ctx.fillStyle = "#030a18"
      ctx.textAlign = "center"
      ctx.textBaseline = "middle"
      if (s.kind === "step") {
        ctx.font = `800 ${r * 0.95}px ui-sans-serif, system-ui, sans-serif`
        ctx.fillText(s.data ? stepOrb(s.data) : "", fx, fy + 0.5)
      } else {
        ctx.font = `700 ${r * 1.15}px ui-sans-serif, system-ui, sans-serif`
        ctx.fillText(s.data ? nodeGlyph(s.data) : "◆", fx, fy + 0.5)
      }

      // orbiting arcs on running nodes
      if (isRun) {
        const rot = t * 0.004 * (motion || 0.2)
        ctx.strokeStyle = s.color
        ctx.lineWidth = 1.5
        ctx.globalAlpha = A(0.95)
        ctx.beginPath()
        ctx.arc(fx, fy, r + 5, rot, rot + 1.5)
        ctx.stroke()
        ctx.beginPath()
        ctx.arc(fx, fy, r + 5, rot + Math.PI, rot + Math.PI + 1.5)
        ctx.stroke()
        ctx.globalAlpha = A(0.5)
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.arc(fx, fy, r + 9, -rot * 0.7, -rot * 0.7 + 0.9)
        ctx.stroke()
      }

      // completion tick badge on steps
      if (s.kind === "step" && s.status === "completed") {
        ctx.globalAlpha = A(1)
        ctx.fillStyle = C.ok
        ctx.beginPath()
        ctx.arc(fx + r * 0.75, fy - r * 0.75, 3.2 * s.pf, 0, Math.PI * 2)
        ctx.fill()
      }
      if (isFail) {
        ctx.globalAlpha = A(1)
        ctx.fillStyle = C.fail
        ctx.font = `800 7px ui-sans-serif, system-ui, sans-serif`
        ctx.fillText("✕", fx + r * 0.85, fy - r * 0.85)
      }

      // selection brackets
      if (isSel) {
        const b = r + 8
        const rot = t * 0.0012 * (motion || 0.3)
        ctx.save()
        ctx.translate(fx, fy)
        ctx.rotate(rot)
        ctx.strokeStyle = "#ffffff"
        ctx.globalAlpha = A(0.9)
        ctx.lineWidth = 1.3
        const L = 5
        for (let q = 0; q < 4; q++) {
          ctx.rotate(Math.PI / 2)
          ctx.beginPath()
          ctx.moveTo(b - L, -b)
          ctx.lineTo(b, -b)
          ctx.lineTo(b, -b + L)
          ctx.stroke()
        }
        ctx.restore()
      }

      // labels
      const showLabel = labelsOn && (s.kind === "step" || isRun || isHover || isSel || k > 2.2)
      if (showLabel && s.data) {
        const text =
          s.kind === "step" ? stepCaptionOrState(s.data, isRun) : nodeTitle(s.data)
        ctx.globalAlpha = A(sc * (isRun || isHover || isSel ? 1 : 0.75))
        ctx.font = `600 ${s.kind === "step" ? 9 : 8}px ui-sans-serif, system-ui, sans-serif`
        ctx.textBaseline = "top"
        const ly = fy + r + (isRun ? 12 : 5)
        ctx.fillStyle = "rgba(3,8,20,0.75)"
        const w = ctx.measureText(text).width
        ctx.fillRect(fx - w / 2 - 3, ly - 1, w + 6, 11)
        ctx.fillStyle = isFail ? C.fail : isRun ? "#ffffff" : C.dim
        ctx.fillText(text, fx, ly)
      }
    }

    // vignette
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.globalCompositeOperation = "source-over"
    ctx.globalAlpha = 1
    const v = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75)
    v.addColorStop(0, "rgba(0,0,0,0)")
    v.addColorStop(1, "rgba(0,0,0,0.6)")
    ctx.fillStyle = v
    ctx.fillRect(0, 0, W, H)
  }

  function drawCore(t: number, running: boolean, motion: number) {
    ctx.save()
    ctx.translate(core.px, core.py) // (0,0) in 2D
    ctx.scale(core.pf, core.pf)
    drawCoreBody(t, running, motion)
    ctx.restore()
  }

  function drawCoreBody(t: number, running: boolean, motion: number) {
    const col = statusColor()
    const pulse = 0.5 + 0.5 * Math.sin(t * (running ? 0.006 : 0.002))
    const hov = hoverId === core.id ? 1.08 : 1
    const r = core.r * hov

    ctx.globalCompositeOperation = "lighter"
    ctx.globalAlpha = running ? 0.55 + 0.35 * pulse : 0.35
    const hr = r * (running ? 5.5 : 4)
    ctx.drawImage(sprite(col), -hr, -hr, hr * 2, hr * 2)

    // tick ring
    ctx.globalCompositeOperation = "source-over"
    const spin = t * (running ? 0.0009 : 0.00015) * (motion || 0.2)
    ctx.strokeStyle = col
    ctx.lineWidth = 1
    for (let i = 0; i < 60; i++) {
      const a = spin + (i / 60) * Math.PI * 2
      const long = i % 5 === 0
      ctx.globalAlpha = long ? 0.85 : 0.35
      ctx.beginPath()
      ctx.moveTo(Math.cos(a) * (r + 9), Math.sin(a) * (r + 9))
      ctx.lineTo(Math.cos(a) * (r + (long ? 15 : 12)), Math.sin(a) * (r + (long ? 15 : 12)))
      ctx.stroke()
    }
    // counter-rotating segmented ring
    ctx.globalAlpha = 0.7
    ctx.lineWidth = 1.6
    for (let i = 0; i < 3; i++) {
      const a = -spin * 1.8 + (i / 3) * Math.PI * 2
      ctx.beginPath()
      ctx.arc(0, 0, r + 5, a, a + 1.4)
      ctx.stroke()
    }

    // body: the sigil (a compass inside a glass sphere, drawing the first circle)
    drawSigil(ctx, r, t, { color: col, running, born: sigilBorn, motion })
  }

  function frame() {
    raf = requestAnimationFrame(frame)
    // one clock for everything (rAF timestamps can drift from performance.now())
    const t = performance.now()
    const dt = clamp(t - lastT, 0, 64)
    lastT = t
    if (!visible || !ctx) return

    // view: ease toward 2D/3D targets; idle spin in 3D
    const vf = 1 - Math.pow(0.92, dt / 16)
    if (mode3d()) {
      viewT.hs = 1
      viewT.persp = 1
      if (!rotating) viewT.pitch = viewT.pitch === TOP ? PITCH_3D : viewT.pitch
      if (!rotating && !hoverId && !reduced) viewT.yaw += dt * AUTO_SPIN
    } else {
      viewT.hs = 0
      viewT.persp = 0
      viewT.pitch = TOP
    }
    view.yaw += (viewT.yaw - view.yaw) * (rotating ? 1 : vf)
    view.pitch += (viewT.pitch - view.pitch) * (rotating ? 1 : vf)
    view.hs += (viewT.hs - view.hs) * vf
    view.persp += (viewT.persp - view.persp) * vf
    view.hc += (viewT.hc - view.hc) * vf
    if (!mode3d() && Math.abs(view.yaw - viewT.yaw) < 1e-4) view.yaw = viewT.yaw = 0
    if (!mode3d() && Math.abs(view.pitch - TOP) < 1e-4) view.pitch = TOP

    const sf = 1 - Math.pow(0.88, dt / 16)
    projectSim(core)
    for (const s of sims.values()) {
      if (!s.spawned && t >= s.born) {
        s.spawned = true
        const p = (s.parent && sims.get(s.parent)) || core
        s.x = p.x
        s.y = p.y
        s.h = p.h
        const at = project(s.tx, s.th, s.ty)
        burst(at.x, at.y, s.color, s.kind === "step" ? 16 : 9, 0.07)
        rings.push({ x: at.x, y: at.y, t0: t, dur: 800, r0: 2, r1: s.r * 3 * at.f, color: s.color })
      }
      if (!s.spawned) continue
      s.x += (s.tx - s.x) * sf
      s.y += (s.ty - s.y) * sf
      s.h += (s.th - s.h) * sf
      projectSim(s)
    }

    if (follow()) fit()
    const cf = 1 - Math.pow(0.9, dt / 16)
    cam.x += (camT.x - cam.x) * cf
    cam.y += (camT.y - cam.y) * cf
    cam.k += (camT.k - cam.k) * cf

    draw(t, dt)
  }

  // ── Lifecycle ──────────────────────────────────────────────────────────
  onMount(() => {
    ctx = canvas.getContext("2d")!
    const resize = () => {
      dpr = Math.min(2, window.devicePixelRatio || 1)
      W = Math.max(50, wrap.clientWidth)
      H = Math.max(50, wrap.clientHeight)
      canvas.width = Math.round(W * dpr)
      canvas.height = Math.round(H * dpr)
      canvas.style.width = `${W}px`
      canvas.style.height = `${H}px`
    }
    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(wrap)
    const io = new IntersectionObserver((entries) => {
      visible = entries.some((e) => e.isIntersecting)
    })
    io.observe(wrap)

    // wheel zoom around the cursor
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const rect = canvas.getBoundingClientRect()
      const px = e.clientX - rect.left
      const py = e.clientY - rect.top
      const w = toWorld(px, py)
      const nk = clamp(camT.k * (e.deltaY > 0 ? 0.88 : 1.14), 0.2, 4)
      camT.k = cam.k = nk
      camT.x = cam.x = w.x - (px - W / 2) / nk
      camT.y = cam.y = w.y - (py - H / 2) / nk
      setFollow(false)
    }
    canvas.addEventListener("wheel", onWheel, { passive: false })

    // ticking signal so the tooltip duration stays live
    const iv = setInterval(() => hover() && setTick((x) => x + 1), 200)

    raf = requestAnimationFrame(frame)
    onCleanup(() => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      io.disconnect()
      clearInterval(iv)
      canvas.removeEventListener("wheel", onWheel)
    })
  })

  createEffect(() => sync(props.nodes))

  // ── Pointer ────────────────────────────────────────────────────────────
  let drag: { x: number; y: number; cx: number; cy: number; yaw: number; pitch: number; moved: boolean } | null = null
  const local = (e: PointerEvent | MouseEvent) => {
    const rect = canvas.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }
  const onDown = (e: PointerEvent) => {
    drag = { x: e.clientX, y: e.clientY, cx: camT.x, cy: camT.y, yaw: viewT.yaw, pitch: viewT.pitch, moved: false }
    canvas.setPointerCapture(e.pointerId)
  }
  const onMove = (e: PointerEvent) => {
    if (drag) {
      const dx = e.clientX - drag.x
      const dy = e.clientY - drag.y
      if (!drag.moved && Math.hypot(dx, dy) > 4) {
        drag.moved = true
        if (!mode3d()) setFollow(false)
        setHover(null)
        hoverId = null
      }
      if (drag.moved) {
        if (mode3d()) {
          // 3D: drag orbits the camera (horizontal = turn, vertical = tilt)
          rotating = true
          viewT.yaw = drag.yaw - dx * 0.008
          viewT.pitch = clamp(drag.pitch + dy * 0.005, 0.12, 1.45)
        } else {
          camT.x = cam.x = drag.cx - dx / cam.k
          camT.y = cam.y = drag.cy - dy / cam.k
        }
        return
      }
    }
    const p = local(e)
    const h = hit(p.x, p.y)
    hoverId = h?.id ?? null
    canvas.style.cursor = h ? "pointer" : drag ? "grabbing" : "grab"
    if (h && h.data) {
      const sp = toScreen(h.px, h.py)
      setHover({ node: h.data, x: sp.x, y: sp.y - h.r * h.pf * cam.k })
    } else setHover(null)
  }
  const onUp = (e: PointerEvent) => {
    if (drag && !drag.moved) {
      const p = local(e)
      const h = hit(p.x, p.y)
      props.onSelect(h?.data ?? null)
    }
    drag = null
    rotating = false
  }
  const onLeave = () => {
    hoverId = null
    setHover(null)
  }

  const zoomBy = (f: number) => {
    camT.k = clamp(camT.k * f, 0.2, 4)
    setFollow(false)
  }

  const liveDuration = (n: DagNode) =>
    n.durationMs ?? (n.startedAt && n.status === "running" ? Date.now() - n.startedAt : undefined)

  const nodeCount = () => Object.keys(props.nodes).length

  return (
    <div class="nm-wrap" ref={wrap}>
      <canvas
        ref={canvas}
        class="nm-canvas"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerLeave={onLeave}
        onDblClick={() => setFollow(true)}
      />

      <div class="nm-hud-tl">
        <span class="nm-hud-dot" classList={{ live: props.status === "running" }} />
        <span>{t("map.title")}</span>
        <span class="nm-hud-sep">/</span>
        <span class="nm-hud-num">{nodeCount()}</span>
        <span class="nm-hud-faint">{t("map.nodes")}</span>
      </div>

      <div class="nm-controls">
        <button
          class="nm-btn nm-btn-mode"
          classList={{ on: mode3d() }}
          title={mode3d() ? t("map.to2d") : t("map.to3d")}
          onClick={() => setMode3d(!mode3d())}
        >
          3D
        </button>
        <Show when={props.onFull3d}>
          <button class="nm-btn nm-btn-mode" title={t("map.webgl")} onClick={() => props.onFull3d?.()}>
            GL
          </button>
        </Show>
        <Show when={props.onToggleGrouping}>
          <button class="nm-btn" classList={{ on: !!props.grouped }} title={props.grouped ? t("map.grouped") : t("map.ungrouped")} onClick={() => props.onToggleGrouping?.()}>
            ▦
          </button>
        </Show>
        <Show when={props.grouped && props.onCollapseAll}>
          <button class="nm-btn" title={t("map.collapseAll")} onClick={() => props.onCollapseAll?.()}>
            ⊟
          </button>
        </Show>
        <button class="nm-btn" classList={{ on: follow() }} title={t("map.autofit")} onClick={() => setFollow(true)}>
          ⤢
        </button>
        <button class="nm-btn" title={t("map.zoomIn")} onClick={() => zoomBy(1.25)}>
          +
        </button>
        <button class="nm-btn" title={t("map.zoomOut")} onClick={() => zoomBy(0.8)}>
          −
        </button>
      </div>

      <div class="nm-legend">
        <For each={LEGEND}>
          {(l) => (
            <span class="nm-legend-item">
              <i style={{ background: l.color, "box-shadow": `0 0 6px ${l.color}` }} />
              {legendLabel(l.id)}
            </span>
          )}
        </For>
      </div>

      <Show when={nodeCount() === 0}>
        <div class="nm-empty">
          <div class="nm-empty-title">{t("empty.title")}</div>
          <div class="nm-empty-sub">{t("map.emptySub")}</div>
        </div>
      </Show>

      <Show when={hover()}>
        {(h) => {
          const n = () => h().node
          const color = () => nodeColor(n())
          return (
            <div
              class="nm-tip"
              style={{
                left: `${clamp(h().x, 90, W - 90)}px`,
                top: `${h().y}px`,
                "--c": color(),
              }}
            >
              <div class="nm-tip-head">
                <span class="nm-tip-glyph">{n().type === "step" ? stepOrb(n()) : nodeGlyph(n())}</span>
                <span class="nm-tip-title">
                  {nodeTitle(n())}
                </span>
              </div>
              <div class="nm-tip-meta">
                <span class={`nm-tip-status s-${n().status}`}>{statusLabel(n().status)}</span>
                <span>{fmtDuration(liveDuration(n()))}</span>
                <Show when={n().type === "tool"}>
                  <span class="nm-tip-faint">{groupLabel(toolLook(n().toolName).group)}</span>
                </Show>
                <Show when={n().type === "step" && n().children.length > 0}>
                  <span class="nm-tip-faint">{tn("node.tools", n().children.length)}</span>
                </Show>
              </div>
            </div>
          )
        }}
      </Show>
    </div>
  )
}
