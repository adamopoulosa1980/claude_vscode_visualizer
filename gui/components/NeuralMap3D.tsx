// Full 3D (WebGL / three.js) Neural Map: same constellation, palette and
// controls as the canvas map, rendered with real spheres, lighting, bloom,
// depth fog and free orbit. Layout comes from mapLayout.ts.
import { createEffect, createSignal, For, onCleanup, onMount, Show } from "solid-js"
import * as THREE from "three"
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js"
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js"
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js"
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js"
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js"
import { CSS2DObject, CSS2DRenderer } from "three/examples/jsm/renderers/CSS2DRenderer.js"
import type { DagNode } from "../../src/types"
import { C, fmtDuration, groupLabel, nodeColor, nodeGlyph, nodeTitle, prefersReducedMotion, statusLabel, stepCaptionOrState, stepNumber, stepOrb, groupBoost, toolLook } from "../theme"
import { t, tn } from "../i18n"
import type { RunStatus } from "./NeuralMap"
import { CORE_H, layout } from "./mapLayout"

interface Props {
  nodes: Record<string, DagNode>
  status: RunStatus
  selectedId: string | null
  onSelect: (node: DagNode | null) => void
  onMode: (mode: "2d" | "3d") => void
  /** Grouped view controls (see gui/grouping.ts) */
  grouped?: boolean
  onToggleGrouping?: () => void
  onCollapseAll?: () => void
}

interface N3 {
  id: string
  kind: "step" | "leaf"
  data: DagNode
  num: number
  parent?: string
  pos: THREE.Vector3
  target: THREE.Vector3
  r: number
  color: THREE.Color
  hex: string
  status: string
  born: number
  spawned: boolean
  seed: number
  group: THREE.Group
  mesh: THREE.Mesh
  mat: THREE.MeshStandardMaterial
  halo: THREE.Sprite
  ring: THREE.Mesh
  label: CSS2DObject
  labelEl: HTMLDivElement
  labelText: string
  drop?: THREE.Line
  shadow?: THREE.Mesh
}

interface Fx {
  mesh: THREE.Mesh
  t0: number
  dur: number
  r0: number
  r1: number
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

const SEG = 12
const MAX_EDGES = 800
const MAX_PARTICLES = 4000
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))
const easeOutBack = (x: number) => 1 + 2.70158 * Math.pow(x - 1, 3) + 1.70158 * Math.pow(x - 1, 2)

function glowTexture(): THREE.Texture {
  const c = document.createElement("canvas")
  c.width = c.height = 128
  const g = c.getContext("2d")!
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64)
  grad.addColorStop(0, "rgba(255,255,255,1)")
  grad.addColorStop(0.18, "rgba(255,255,255,0.55)")
  grad.addColorStop(0.45, "rgba(255,255,255,0.14)")
  grad.addColorStop(1, "rgba(255,255,255,0)")
  g.fillStyle = grad
  g.fillRect(0, 0, 128, 128)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

export function NeuralMap3D(props: Props) {
  let wrap!: HTMLDivElement
  const [hover, setHover] = createSignal<{ node: DagNode; x: number; y: number } | null>(null)
  const [follow, setFollow] = createSignal(true)
  const [failed, setFailed] = createSignal(false)
  const reduced = prefersReducedMotion()
  const nodeCount = () => Object.keys(props.nodes).length

  // three objects (created on mount)
  let renderer: THREE.WebGLRenderer | undefined
  let labels: CSS2DRenderer | undefined
  let composer: EffectComposer | undefined
  let bloom: UnrealBloomPass | undefined
  let controls: OrbitControls | undefined
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(50, 1, 1, 6000)
  const glow = glowTexture()
  const sphereGeo = new THREE.SphereGeometry(1, 32, 24)
  const torusGeo = new THREE.TorusGeometry(1, 0.05, 8, 72)
  const ringGeo = new THREE.RingGeometry(0.92, 1, 64)
  const circleGeo = new THREE.CircleGeometry(1, 32)

  const nodes = new Map<string, N3>()
  const effects: Fx[] = []
  let hCenter = 0
  let hCenterT = 0
  let maxR = 120
  let gridR = 0
  let hoverId: string | null = null
  let interacting = false
  let visible = true
  let raf = 0
  let lastT = performance.now()
  let firstSync = true
  let W = 300
  let H = 300

  const floorY = () => CORE_H - hCenter
  const toV = (x: number, h: number, y: number, out = new THREE.Vector3()) => out.set(x, h - hCenter, y)

  // ── static scenery ─────────────────────────────────────────────────────
  scene.background = new THREE.Color(0x02040b)
  scene.fog = new THREE.FogExp2(0x040817, 0.00085)
  scene.add(new THREE.AmbientLight(0x6a7dff, 0.45))
  const key = new THREE.DirectionalLight(0xffffff, 0.55)
  key.position.set(300, 500, 200)
  scene.add(key)

  // stars on a far shell
  {
    const n = 2600
    const pos = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) {
      const u = Math.random() * 2 - 1
      const th = Math.random() * Math.PI * 2
      const r = 1400 + Math.random() * 1400
      const s = Math.sqrt(1 - u * u)
      pos.set([r * s * Math.cos(th), r * u, r * s * Math.sin(th)], i * 3)
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3))
    const m = new THREE.PointsMaterial({ size: 2.2, sizeAttenuation: false, map: glow, transparent: true, opacity: 0.85, depthWrite: false, fog: false })
    scene.add(new THREE.Points(g, m))
  }
  // nebulae
  for (const [color, x, y, z, s, o] of [
    ["#2563eb", -1500, 400, -1800, 2600, 0.22],
    ["#9333ea", 1700, -200, -1200, 2400, 0.2],
    ["#db2777", 400, -900, 1800, 2000, 0.12],
    ["#0891b2", -900, 900, 1500, 2000, 0.14],
  ] as const) {
    const m = new THREE.SpriteMaterial({ map: glow, color, transparent: true, opacity: o, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })
    const sp = new THREE.Sprite(m)
    sp.position.set(x, y, z)
    sp.scale.setScalar(s)
    scene.add(sp)
  }

  // floor grid (rebuilt when the constellation grows)
  const grid = new THREE.Group()
  scene.add(grid)
  function rebuildGrid() {
    for (const c of [...grid.children]) {
      grid.remove(c)
      ;(c as THREE.Line).geometry.dispose()
      ;((c as THREE.Line).material as THREE.Material).dispose()
    }
    gridR = maxR
    const mk = (pts: THREE.Vector3[], opacity: number, loop: boolean) => {
      const g = new THREE.BufferGeometry().setFromPoints(pts)
      const m = new THREE.LineBasicMaterial({ color: C.core, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false })
      grid.add(loop ? new THREE.LineLoop(g, m) : new THREE.Line(g, m))
    }
    for (let r = 60; r <= maxR; r += 60) {
      const pts: THREE.Vector3[] = []
      for (let i = 0; i < 96; i++) {
        const a = (i / 96) * Math.PI * 2
        pts.push(new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r))
      }
      mk(pts, r % 180 === 0 ? 0.16 : 0.08, true)
    }
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2
      mk([new THREE.Vector3(Math.cos(a) * 30, 0, Math.sin(a) * 30), new THREE.Vector3(Math.cos(a) * maxR, 0, Math.sin(a) * maxR)], 0.06, false)
    }
  }

  // core: glowing sphere + gyroscope rings + tick ring + light
  const core = new THREE.Group()
  core.scale.setScalar(1.8) // a larger heart: the compass and its sphere must read from the default camera distance
  scene.add(core)
  // The heart of the spiral: a glass sphere with a faint geodesic cage turning
  // slowly; the compass inside it is built below.
  const coreMat = new THREE.MeshStandardMaterial({
    color: C.core, emissive: C.core, emissiveIntensity: 0.25, roughness: 0.05, metalness: 0.1,
    transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide,
  })
  const coreSphere = new THREE.Mesh(sphereGeo, coreMat)
  coreSphere.scale.setScalar(13)
  coreSphere.userData.core = true
  coreSphere.renderOrder = 2
  core.add(coreSphere)
  const cage = new THREE.LineSegments(
    new THREE.WireframeGeometry(new THREE.IcosahedronGeometry(13.6, 1)),
    new THREE.LineBasicMaterial({ color: C.core, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false }),
  )
  core.add(cage)
  const coreHalo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: C.core, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false }))
  coreHalo.scale.setScalar(150)
  core.add(coreHalo)

  const CP_WRITE_MS = 1800 // the first circle
  const CP_SEED_MS = 420 // each circle of the Seed of Life
  const CP_SPARK_EVERY = 5200
  const CP_SPARK_MS = 1400
  const easeInOutCp = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2)
  const sigilBorn = performance.now()

  // The heart of the spiral: a pair of compasses drawing a circle of light
  // on a plane inside the sphere, the Seed of Life growing inside that circle,
  // and a soft cone of light from above. See sigil.ts for the 2D version.
  const CP_Y = -3.2 // the drawing plane, a little below the centre
  const CP_RHO = 9 // radius of the drawn circle
  const CP_LEG = 9.8
  const CP_H = Math.sqrt(CP_LEG * CP_LEG - (CP_RHO / 2) * (CP_RHO / 2))
  const CP_THETA0 = -Math.PI * 0.62
  const compassGroup = new THREE.Group()
  compassGroup.position.y = CP_Y
  core.add(compassGroup)
  const ringPath = (radius: number, cx: number, cz: number, start: number) => {
    const pts: THREE.Vector3[] = []
    for (let i = 0; i <= 96; i++) {
      const a = start + (i / 96) * Math.PI * 2
      pts.push(new THREE.Vector3(cx + Math.cos(a) * radius, 0, cz + Math.sin(a) * radius))
    }
    return new THREE.CatmullRomCurve3(pts, true)
  }
  const cpCircleGeo = new THREE.TubeGeometry(ringPath(CP_RHO, 0, 0, CP_THETA0), 240, 0.34, 10, true)
  const cpCircleMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: C.core, emissiveIntensity: 1.6, roughness: 0.3 })
  const cpCircleMesh = new THREE.Mesh(cpCircleGeo, cpCircleMat)
  compassGroup.add(cpCircleMesh)
  const cpCircleIdx = cpCircleGeo.index ? cpCircleGeo.index.count : 0
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xffe2a0, emissive: 0xffc857, emissiveIntensity: 1.1, roughness: 0.4 })
  const seed: { geo: THREE.TubeGeometry; count: number }[] = []
  for (let k = 0; k < 7; k++) {
    const a = CP_THETA0 + ((k - 1) * Math.PI) / 3
    const [cx, cz] = k === 0 ? [0, 0] : [(CP_RHO / 2) * Math.cos(a), (CP_RHO / 2) * Math.sin(a)]
    const geo = new THREE.TubeGeometry(ringPath(CP_RHO / 2, cx, cz, a), 160, 0.14, 8, true)
    geo.setDrawRange(0, 0)
    compassGroup.add(new THREE.Mesh(geo, goldMat))
    seed.push({ geo, count: geo.index ? geo.index.count : 0 })
  }
  // the arm: legs, hinge and handle, turning about the needle at the centre
  const arm = new THREE.Group()
  compassGroup.add(arm)
  const steelMat = new THREE.MeshStandardMaterial({ color: 0xdfe7ff, emissive: C.core, emissiveIntensity: 0.25, metalness: 0.85, roughness: 0.22 })
  const bar = (a: THREE.Vector3, b: THREE.Vector3, radius: number) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.45, radius, a.distanceTo(b), 12), steelMat)
    m.position.copy(a).add(b).multiplyScalar(0.5)
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), b.clone().sub(a).normalize())
    return m
  }
  const hingeP = new THREE.Vector3(CP_RHO / 2, CP_H, 0)
  arm.add(bar(hingeP, new THREE.Vector3(0, 0, 0), 0.55))
  arm.add(bar(hingeP, new THREE.Vector3(CP_RHO, 0, 0), 0.55))
  arm.add(bar(hingeP.clone().add(new THREE.Vector3(0, 2.6, 0)), hingeP, 0.4))
  const hingeKnob = new THREE.Mesh(sphereGeo, steelMat)
  hingeKnob.scale.setScalar(0.95)
  hingeKnob.position.copy(hingeP)
  arm.add(hingeKnob)
  const pencilGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xffffff, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }))
  pencilGlow.position.set(CP_RHO, 0, 0)
  pencilGlow.scale.setScalar(6)
  arm.add(pencilGlow)
  const needleGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xffffff, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false }))
  needleGlow.scale.setScalar(4)
  compassGroup.add(needleGlow)
  // light from above: an open cone, faint and additive
  const beam3 = new THREE.Mesh(
    new THREE.ConeGeometry(CP_RHO * 1.05, 14, 48, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xffecb4, transparent: true, opacity: 0.07, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
  )
  beam3.position.y = 7
  compassGroup.add(beam3)
  const cpSpark = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xffffff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }))
  cpSpark.scale.setScalar(7)
  compassGroup.add(cpSpark)

  const gyro: THREE.Mesh[] = []
  for (const [r, tube, rx, ry] of [
    [21, 0.55, Math.PI / 2, 0],
    [26, 0.4, Math.PI / 3, Math.PI / 4],
    [31, 0.3, Math.PI / 1.6, -Math.PI / 5],
  ] as const) {
    const m = new THREE.Mesh(
      new THREE.TorusGeometry(r, tube, 10, 120),
      new THREE.MeshBasicMaterial({ color: C.core, transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false }),
    )
    m.rotation.set(rx, ry, 0)
    gyro.push(m)
    core.add(m)
  }
  const ticks = (() => {
    const pts: number[] = []
    for (let i = 0; i < 60; i++) {
      const a = (i / 60) * Math.PI * 2
      const r0 = 36
      const r1 = i % 5 === 0 ? 43 : 39.5
      pts.push(Math.cos(a) * r0, 0, Math.sin(a) * r0, Math.cos(a) * r1, 0, Math.sin(a) * r1)
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3))
    return new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: C.core, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false }))
  })()
  core.add(ticks)
  const coreLight = new THREE.PointLight(C.core, 2.2, 0, 1.1)
  core.add(coreLight)

  // edges + flowing particles (dynamic buffers)
  const edgePos = new Float32Array(MAX_EDGES * SEG * 2 * 3)
  const edgeCol = new Float32Array(MAX_EDGES * SEG * 2 * 3)
  const edgeGeo = new THREE.BufferGeometry()
  edgeGeo.setAttribute("position", new THREE.BufferAttribute(edgePos, 3).setUsage(THREE.DynamicDrawUsage))
  edgeGeo.setAttribute("color", new THREE.BufferAttribute(edgeCol, 3).setUsage(THREE.DynamicDrawUsage))
  const edgeLines = new THREE.LineSegments(
    edgeGeo,
    new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }),
  )
  edgeLines.frustumCulled = false
  scene.add(edgeLines)

  const partPos = new Float32Array(MAX_PARTICLES * 3)
  const partCol = new Float32Array(MAX_PARTICLES * 3)
  const partGeo = new THREE.BufferGeometry()
  partGeo.setAttribute("position", new THREE.BufferAttribute(partPos, 3).setUsage(THREE.DynamicDrawUsage))
  partGeo.setAttribute("color", new THREE.BufferAttribute(partCol, 3).setUsage(THREE.DynamicDrawUsage))
  const particles = new THREE.Points(
    partGeo,
    new THREE.PointsMaterial({ size: 7, map: glow, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
  )
  particles.frustumCulled = false
  scene.add(particles)

  const beamGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()])
  const beam = new THREE.Line(beamGeo, new THREE.LineBasicMaterial({ color: C.core, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false }))
  beam.frustumCulled = false
  scene.add(beam)

  const selRing = new THREE.Mesh(torusGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }))
  selRing.visible = false
  scene.add(selRing)

  // ── nodes ──────────────────────────────────────────────────────────────
  function makeNode(n: DagNode, kind: "step" | "leaf", origin: THREE.Vector3, born: number): N3 {
    const hex = nodeColor(n)
    const color = new THREE.Color(hex)
    const r = kind === "step" ? 13 + groupBoost(n) : 8
    const group = new THREE.Group()
    const mat = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.6, roughness: 0.3, metalness: 0.15 })
    const mesh = new THREE.Mesh(sphereGeo, mat)
    mesh.userData.id = n.id
    group.add(mesh)
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false }))
    group.add(halo)
    const ring = new THREE.Mesh(torusGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false }))
    ring.visible = false
    group.add(ring)
    const labelEl = document.createElement("div")
    labelEl.className = "nm3-label"
    const label = new CSS2DObject(labelEl)
    label.position.set(0, -(r + 10), 0)
    group.add(label)
    group.visible = false
    scene.add(group)

    const node: N3 = {
      id: n.id,
      kind,
      data: n,
      num: 0,
      pos: origin.clone(),
      target: origin.clone(),
      r,
      color,
      hex,
      status: n.status,
      born,
      spawned: false,
      seed: Math.random() * 1000,
      group,
      mesh,
      mat,
      halo,
      ring,
      label,
      labelEl,
      labelText: "",
    }
    if (kind === "step") {
      const dg = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()])
      node.drop = new THREE.Line(dg, new THREE.LineDashedMaterial({ color: C.step, dashSize: 3, gapSize: 4, transparent: true, opacity: 0.35, depthWrite: false }))
      node.drop.frustumCulled = false
      scene.add(node.drop)
      node.shadow = new THREE.Mesh(
        circleGeo,
        new THREE.MeshBasicMaterial({ map: glow, color: C.step, transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false }),
      )
      node.shadow.rotation.x = -Math.PI / 2
      scene.add(node.shadow)
    }
    return node
  }

  function disposeNode(n: N3) {
    // CSS2D labels are DOM elements: three.js only detaches one when the label
    // object itself is removed, not when its parent group leaves the scene.
    // Without this, labels of removed nodes (e.g. when a group opens) stay
    // frozen on screen.
    n.group.remove(n.label)
    n.labelEl.remove()
    scene.remove(n.group)
    n.mat.dispose()
    ;(n.halo.material as THREE.Material).dispose()
    ;(n.ring.material as THREE.Material).dispose()
    if (n.drop) {
      scene.remove(n.drop)
      n.drop.geometry.dispose()
      ;(n.drop.material as THREE.Material).dispose()
    }
    if (n.shadow) {
      scene.remove(n.shadow)
      ;(n.shadow.material as THREE.Material).dispose()
    }
  }

  function shock(at: THREE.Vector3, color: string, r0: number, r1: number, dur: number) {
    if (reduced) return
    const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }))
    m.position.copy(at)
    scene.add(m)
    effects.push({ mesh: m, t0: performance.now(), dur, r0, r1 })
  }

  function sync(all: Record<string, DagNode>) {
    const now = performance.now()
    const { placed, hCenter: hc, maxR: mr } = layout(all)
    hCenterT = hc
    maxR = mr
    if (placed.size === 0) {
      for (const n of nodes.values()) disposeNode(n)
      nodes.clear()
      return
    }
    let stagger = 0
    for (const p of placed.values()) {
      const data = all[p.id]
      let n = nodes.get(p.id)
      if (!n) {
        const parent = p.parent ? nodes.get(p.parent) : undefined
        const origin = parent ? parent.pos : new THREE.Vector3(0, floorY(), 0)
        n = makeNode(data, p.kind, origin, now + (firstSync ? stagger++ * 45 : 0))
        nodes.set(p.id, n)
      } else if (n.status !== data.status && n.spawned) {
        if (data.status === "completed") shock(n.pos, C.ok, n.r, n.r * 3.4, 900)
        if (data.status === "failed") shock(n.pos, C.fail, n.r, n.r * 5, 1100)
      }
      n.data = data
      n.status = data.status
      n.num = p.num
      n.parent = p.parent
      const hex = nodeColor(data)
      if (hex !== n.hex) {
        n.hex = hex
        n.color.set(hex)
        n.mat.color.set(hex)
        n.mat.emissive.set(hex)
        ;(n.halo.material as THREE.SpriteMaterial).color.set(hex)
        ;(n.ring.material as THREE.MeshBasicMaterial).color.set(hex)
      }
      toV(p.x, p.h, p.y, n.target)
      const text = p.kind === "step" ? `${stepOrb(data)} · ${stepCaptionOrState(data, data.status === "running")}` : nodeTitle(data)
      if (text !== n.labelText) {
        n.labelText = text
        n.labelEl.textContent = text
      }
    }
    for (const [id, n] of [...nodes]) {
      if (!placed.has(id)) {
        disposeNode(n)
        nodes.delete(id)
      }
    }
    firstSync = false
  }

  // ── frame ──────────────────────────────────────────────────────────────
  const tmpA = new THREE.Vector3()
  const tmpB = new THREE.Vector3()
  const tmpC = new THREE.Vector3()
  const tmpP = new THREE.Vector3()
  const colA = new THREE.Color()
  const colB = new THREE.Color()
  const coreCol = new THREE.Color()

  const statusHex = () =>
    props.status === "running" ? C.core : props.status === "done" ? C.ok : props.status === "error" ? C.fail : C.idle

  function bezier(a: THREE.Vector3, c: THREE.Vector3, b: THREE.Vector3, u: number, out: THREE.Vector3) {
    const v = 1 - u
    return out.set(
      v * v * a.x + 2 * v * u * c.x + u * u * b.x,
      v * v * a.y + 2 * v * u * c.y + u * u * b.y,
      v * v * a.z + 2 * v * u * c.z + u * u * b.z,
    )
  }

  function fitCamera(cf: number) {
    if (!controls) return
    const box = new THREE.Box3()
    box.expandByPoint(new THREE.Vector3(0, floorY(), 0))
    for (const n of nodes.values()) box.expandByPoint(n.target)
    const sphere = box.getBoundingSphere(new THREE.Sphere())
    const radius = Math.max(90, sphere.radius + 30)
    const vfov = THREE.MathUtils.degToRad(camera.fov)
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * camera.aspect)
    const dist = radius / Math.sin(Math.min(vfov, hfov) / 2)
    controls.target.lerp(sphere.center, cf)
    const dir = tmpA.copy(camera.position).sub(controls.target).normalize()
    camera.position.lerp(tmpB.copy(controls.target).addScaledVector(dir, dist), cf)
  }

  function frame() {
    raf = requestAnimationFrame(frame)
    const t = performance.now()
    const dt = clamp(t - lastT, 0, 64)
    lastT = t
    if (!visible || !renderer || !composer || !controls || !labels) return
    const motion = reduced ? 0 : 1
    const running = props.status === "running"
    const sf = 1 - Math.pow(0.88, dt / 16)

    hCenter += (hCenterT - hCenter) * sf
    if (Math.abs(maxR - gridR) > 30 || grid.children.length === 0) rebuildGrid()
    grid.position.y = floorY()

    // core
    core.position.set(0, floorY(), 0)
    coreCol.set(statusHex())
    coreMat.color.copy(coreCol)
    coreMat.emissive.copy(coreCol)
    const pulse = 0.5 + 0.5 * Math.sin(t * (running ? 0.006 : 0.002))
    coreMat.emissiveIntensity = running ? 0.3 + 0.15 * pulse : 0.22
    ;(coreHalo.material as THREE.SpriteMaterial).color.copy(coreCol)
    ;(coreHalo.material as THREE.SpriteMaterial).opacity = running ? 0.22 + 0.18 * pulse : 0.16
    coreLight.color.copy(coreCol)
    // The compass: draw the first circle, grow the Seed of Life, then turn
    // slowly; now and then a spark runs round the circle.
    const write = motion ? Math.min(1, Math.max(0, (t - sigilBorn) / CP_WRITE_MS)) : 1
    const drawn = easeInOutCp(write)
    cage.rotation.y -= dt * 0.00012 * (motion || 0)
    cage.rotation.z += dt * 0.00005 * (motion || 0)
    ;(cage.material as THREE.LineBasicMaterial).color.copy(coreCol)
    const turn = write >= 1 ? (t - sigilBorn - CP_WRITE_MS) * 0.00018 * (motion || 0) : 0
    const theta = CP_THETA0 + Math.PI * 2 * drawn + turn
    arm.rotation.y = -theta
    cpCircleGeo.setDrawRange(0, Math.max(6, Math.floor((cpCircleIdx * drawn) / 6) * 6))
    cpCircleMat.emissive.copy(coreCol)
    cpCircleMat.emissiveIntensity = (running ? 1.5 : 1.1) + 0.4 * pulse
    steelMat.emissive.copy(coreCol)
    ;(pencilGlow.material as THREE.SpriteMaterial).opacity = write < 1 ? 0.95 : 0.45 + 0.25 * pulse
    const since = motion ? t - sigilBorn - CP_WRITE_MS : CP_SEED_MS * 7
    seed.forEach(({ geo, count }, k) => {
      const p = write < 1 ? 0 : Math.min(1, Math.max(0, (since - k * CP_SEED_MS) / CP_SEED_MS))
      geo.setDrawRange(0, Math.floor((count * easeInOutCp(p)) / 6) * 6)
    })
    ;(beam3.material as THREE.MeshBasicMaterial).opacity = (0.04 + 0.04 * pulse) * write
    {
      const sm = cpSpark.material as THREE.SpriteMaterial
      sm.color.copy(coreCol).lerp(new THREE.Color(0xffffff), 0.6)
      const lap = write >= 1 && motion ? (t - sigilBorn - CP_WRITE_MS) % CP_SPARK_EVERY : Infinity
      if (lap < CP_SPARK_MS) {
        const a = CP_THETA0 + Math.PI * 2 * easeInOutCp(lap / CP_SPARK_MS)
        cpSpark.position.set(Math.cos(a) * CP_RHO, 0, Math.sin(a) * CP_RHO)
        sm.opacity = Math.sin(Math.PI * (lap / CP_SPARK_MS)) * (running ? 1 : 0.7)
      } else sm.opacity = 0
    }
    const spin = dt * (running ? 0.0012 : 0.0003) * (motion || 0.2)
    gyro.forEach((g, i) => {
      ;(g.material as THREE.MeshBasicMaterial).color.copy(coreCol)
      g.rotation.x += spin * (i + 1) * 0.7
      g.rotation.y += spin * (i % 2 ? -1 : 1)
    })
    ticks.rotation.y += spin * 0.6
    ;(ticks.material as THREE.LineBasicMaterial).color.copy(coreCol)

    // nodes
    const camQ = camera.quaternion
    for (const n of nodes.values()) {
      if (!n.spawned && t >= n.born) {
        n.spawned = true
        n.group.visible = true
        const parent = n.parent ? nodes.get(n.parent) : undefined
        n.pos.copy(parent ? parent.pos : core.position)
        shock(n.target, n.hex, 1, n.r * 3, 800)
      }
      if (!n.spawned) continue
      n.pos.lerp(n.target, sf)
      n.group.position.copy(n.pos)
      n.group.position.x += Math.sin(t * 0.0007 * motion + n.seed) * 1.2
      n.group.position.y += Math.cos(t * 0.0009 * motion + n.seed) * 1.2

      const age = (t - n.born) / 650
      const sc = age >= 1 ? 1 : Math.max(0.001, easeOutBack(clamp(age, 0, 1)))
      const isRun = n.status === "running"
      const isFail = n.status === "failed"
      const isPend = n.status === "pending"
      const isHover = hoverId === n.id
      const isSel = props.selectedId === n.id
      const np = 0.5 + 0.5 * Math.sin(t * 0.005 + n.seed)
      const r = n.r * sc * (isHover ? 1.2 : 1)
      n.mesh.scale.setScalar(r)
      n.mat.emissiveIntensity = isRun ? 0.9 + 0.7 * np : isFail ? 0.9 : isPend ? 0.15 : isHover || isSel ? 0.9 : 0.5
      n.mat.opacity = isPend ? 0.6 : 1
      n.mat.transparent = isPend
      const hm = n.halo.material as THREE.SpriteMaterial
      hm.opacity = isRun ? 0.55 + 0.35 * np : isPend ? 0.12 : isSel || isHover ? 0.6 : 0.3
      n.halo.scale.setScalar(r * (isRun ? 9 : 7))
      n.ring.visible = isRun
      if (isRun) {
        n.ring.quaternion.copy(camQ)
        n.ring.rotateZ(t * 0.004 * (motion || 0.2))
        n.ring.scale.setScalar(r * 1.9)
      }
      // CSS2DRenderer owns element.style.display, so toggle the object instead
      n.label.visible = n.kind === "step" || isRun || isHover || isSel
      n.labelEl.classList.toggle("run", isRun)
      n.labelEl.classList.toggle("fail", isFail)
      n.labelEl.classList.toggle("hot", isHover || isSel)

      if (n.drop && n.shadow) {
        const pa = n.drop.geometry.attributes.position as THREE.BufferAttribute
        pa.setXYZ(0, n.group.position.x, n.group.position.y - r, n.group.position.z)
        pa.setXYZ(1, n.group.position.x, floorY(), n.group.position.z)
        pa.needsUpdate = true
        n.drop.computeLineDistances()
        n.shadow.position.set(n.group.position.x, floorY() + 0.5, n.group.position.z)
        n.shadow.scale.setScalar(n.r * 2.2 * sc)
      }
    }

    // selection ring
    const sel = props.selectedId ? nodes.get(props.selectedId) : undefined
    selRing.visible = !!sel?.spawned
    if (sel?.spawned) {
      selRing.position.copy(sel.group.position)
      selRing.quaternion.copy(camQ)
      selRing.rotateZ(t * 0.0012)
      selRing.scale.setScalar(sel.r * 2.4)
    }

    // edges + particles
    type E = { a: THREE.Vector3; b: THREE.Vector3; ca: string; cb: string; active: boolean; seed: number; bow: boolean }
    const edges: E[] = []
    const steps = [...nodes.values()].filter((n) => n.kind === "step" && n.spawned).sort((a, b) => a.num - b.num)
    let prev: THREE.Vector3 = core.position
    let prevHex = statusHex()
    for (const s of steps) {
      edges.push({ a: prev, b: s.group.position, ca: prevHex, cb: C.step, active: s.status === "running", seed: s.seed, bow: prev !== core.position })
      prev = s.group.position
      prevHex = C.step
    }
    for (const n of nodes.values()) {
      if (n.kind !== "leaf" || !n.spawned) continue
      const p = n.parent ? nodes.get(n.parent) : undefined
      if (p && !p.spawned) continue
      edges.push({ a: p ? p.group.position : core.position, b: n.group.position, ca: p ? p.hex : statusHex(), cb: n.hex, active: n.status === "running", seed: n.seed, bow: false })
    }

    let ev = 0
    let pv = 0
    for (const e of edges.slice(0, MAX_EDGES)) {
      tmpC.addVectors(e.a, e.b).multiplyScalar(0.5)
      if (e.bow) {
        tmpC.x *= 1.12
        tmpC.z *= 1.12
      }
      colA.set(e.ca).multiplyScalar(0.45)
      colB.set(e.cb).multiplyScalar(e.active ? 1 : 0.55)
      for (let i = 0; i < SEG; i++) {
        bezier(e.a, tmpC, e.b, i / SEG, tmpA)
        bezier(e.a, tmpC, e.b, (i + 1) / SEG, tmpB)
        edgePos.set([tmpA.x, tmpA.y, tmpA.z, tmpB.x, tmpB.y, tmpB.z], ev * 3)
        const k0 = i / SEG
        const k1 = (i + 1) / SEG
        edgeCol.set(
          [
            colA.r + (colB.r - colA.r) * k0, colA.g + (colB.g - colA.g) * k0, colA.b + (colB.b - colA.b) * k0,
            colA.r + (colB.r - colA.r) * k1, colA.g + (colB.g - colA.g) * k1, colA.b + (colB.b - colA.b) * k1,
          ],
          ev * 3,
        )
        ev += 2
      }
      if (motion) {
        const cnt = e.active ? 6 : 2
        const spd = e.active ? 0.0009 : 0.00028
        colB.set(e.cb)
        for (let i = 0; i < cnt && pv < MAX_PARTICLES; i++) {
          const u = (t * spd + i / cnt + e.seed) % 1
          bezier(e.a, tmpC, e.b, u, tmpP)
          const k = Math.sin(u * Math.PI) * (e.active ? 1 : 0.55)
          partPos.set([tmpP.x, tmpP.y, tmpP.z], pv * 3)
          partCol.set([colB.r * k, colB.g * k, colB.b * k], pv * 3)
          pv++
        }
      }
    }
    edgeGeo.setDrawRange(0, ev)
    ;(edgeGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true
    ;(edgeGeo.attributes.color as THREE.BufferAttribute).needsUpdate = true
    partGeo.setDrawRange(0, pv)
    ;(partGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true
    ;(partGeo.attributes.color as THREE.BufferAttribute).needsUpdate = true

    // energy beam core → running step
    const runStep = steps.find((s) => s.status === "running")
    beam.visible = !!runStep && running
    if (runStep && running) {
      const pa = beamGeo.attributes.position as THREE.BufferAttribute
      pa.setXYZ(0, core.position.x, core.position.y, core.position.z)
      pa.setXYZ(1, runStep.group.position.x, runStep.group.position.y, runStep.group.position.z)
      pa.needsUpdate = true
      ;(beam.material as THREE.LineBasicMaterial).opacity = 0.45 + 0.35 * Math.sin(t * 0.012)
    }

    // shock rings
    for (let i = effects.length - 1; i >= 0; i--) {
      const fx = effects[i]
      const p = clamp((t - fx.t0) / fx.dur, 0, 1)
      if (p >= 1) {
        scene.remove(fx.mesh)
        ;(fx.mesh.material as THREE.Material).dispose()
        effects.splice(i, 1)
        continue
      }
      const e = 1 - Math.pow(1 - p, 3)
      fx.mesh.quaternion.copy(camQ)
      fx.mesh.scale.setScalar(fx.r0 + (fx.r1 - fx.r0) * e)
      ;(fx.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - p) * 0.9
    }

    // camera
    controls.autoRotate = !reduced && !hoverId && !interacting
    if (follow() && !interacting) fitCamera(1 - Math.pow(0.93, dt / 16))
    controls.update()

    // keep the tooltip glued to its node
    if (hoverId) {
      const n = nodes.get(hoverId)
      if (n) {
        const v = tmpA.copy(n.group.position).project(camera)
        const h = hover()
        if (h) setHover({ node: n.data, x: ((v.x + 1) / 2) * W, y: ((1 - v.y) / 2) * H - 14 })
      }
    }

    composer.render()
    labels.render(scene, camera)
  }

  // ── lifecycle ──────────────────────────────────────────────────────────
  onMount(() => {
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" })
    } catch (err) {
      console.error("[agent-visualizer] WebGL unavailable:", err)
      setFailed(true)
      setTimeout(() => props.onMode("3d"), 1800)
      return
    }
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1))
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.05
    renderer.domElement.className = "nm-canvas"
    wrap.prepend(renderer.domElement)

    labels = new CSS2DRenderer()
    labels.domElement.className = "nm3-labels"
    wrap.insertBefore(labels.domElement, renderer.domElement.nextSibling)

    composer = new EffectComposer(renderer)
    composer.addPass(new RenderPass(scene, camera))
    bloom = new UnrealBloomPass(new THREE.Vector2(W, H), 0.8, 0.55, 0.2)
    composer.addPass(bloom)
    composer.addPass(new OutputPass())

    camera.position.set(0, 230, 420)
    controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.08
    controls.autoRotateSpeed = 0.55
    controls.minDistance = 60
    controls.maxDistance = 2600
    controls.maxPolarAngle = Math.PI * 0.95
    controls.addEventListener("start", () => {
      interacting = true
      setFollow(false)
    })
    controls.addEventListener("end", () => {
      interacting = false
    })

    const resize = () => {
      W = Math.max(50, wrap.clientWidth)
      H = Math.max(50, wrap.clientHeight)
      camera.aspect = W / H
      camera.updateProjectionMatrix()
      renderer!.setSize(W, H)
      composer!.setSize(W, H)
      bloom!.setSize(W, H)
      labels!.setSize(W, H)
    }
    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(wrap)
    const io = new IntersectionObserver((entries) => {
      visible = entries.some((e) => e.isIntersecting)
    })
    io.observe(wrap)

    // picking
    const ray = new THREE.Raycaster()
    const ndc = new THREE.Vector2()
    let down: { x: number; y: number } | null = null
    const pick = (e: PointerEvent) => {
      const rect = renderer!.domElement.getBoundingClientRect()
      ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1)
      ray.setFromCamera(ndc, camera)
      const meshes = [...nodes.values()].filter((n) => n.spawned).map((n) => n.mesh)
      const hit = ray.intersectObjects([...meshes, coreSphere], false)[0]
      if (!hit) return null
      return hit.object.userData.core ? "__core" : (hit.object.userData.id as string)
    }
    const el = renderer.domElement
    const onMove = (e: PointerEvent) => {
      if (down) return
      const id = pick(e)
      const n = id && id !== "__core" ? nodes.get(id) : undefined
      hoverId = n ? n.id : null
      el.style.cursor = n ? "pointer" : "grab"
      if (n) {
        const v = tmpA.copy(n.group.position).project(camera)
        setHover({ node: n.data, x: ((v.x + 1) / 2) * W, y: ((1 - v.y) / 2) * H - 14 })
      } else setHover(null)
    }
    const onDown = (e: PointerEvent) => {
      down = { x: e.clientX, y: e.clientY }
    }
    const onUp = (e: PointerEvent) => {
      if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 4) {
        const id = pick(e)
        const n = id && id !== "__core" ? nodes.get(id) : undefined
        props.onSelect(n ? n.data : null)
      }
      down = null
    }
    const onLeave = () => {
      hoverId = null
      setHover(null)
    }
    el.addEventListener("pointermove", onMove)
    el.addEventListener("pointerdown", onDown)
    el.addEventListener("pointerup", onUp)
    el.addEventListener("pointerleave", onLeave)
    el.addEventListener("dblclick", () => setFollow(true))

    raf = requestAnimationFrame(frame)

    onCleanup(() => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      io.disconnect()
      el.removeEventListener("pointermove", onMove)
      el.removeEventListener("pointerdown", onDown)
      el.removeEventListener("pointerup", onUp)
      el.removeEventListener("pointerleave", onLeave)
      controls?.dispose()
      for (const n of nodes.values()) disposeNode(n)
      nodes.clear()
      scene.traverse((o) => {
        const m = o as THREE.Mesh
        m.geometry?.dispose?.()
        const mat = m.material as THREE.Material | THREE.Material[] | undefined
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose())
        else mat?.dispose?.()
      })
      glow.dispose()
      cpCircleGeo.dispose()
      seed.forEach(({ geo }) => geo.dispose())
      cage.geometry.dispose()
      composer?.dispose()
      renderer?.dispose()
      renderer?.domElement.remove()
      labels?.domElement.remove()
    })
  })

  createEffect(() => sync(props.nodes))

  const zoomBy = (f: number) => {
    if (!controls) return
    const dir = tmpA.copy(camera.position).sub(controls.target)
    camera.position.copy(controls.target).addScaledVector(dir, 1 / f)
    setFollow(false)
  }
  const liveDuration = (n: DagNode) =>
    n.durationMs ?? (n.startedAt && n.status === "running" ? Date.now() - n.startedAt : undefined)

  return (
    <div class="nm-wrap nm3" ref={wrap}>
      <div class="nm-hud-tl">
        <span class="nm-hud-dot" classList={{ live: props.status === "running" }} />
        <span>{t("map.title")}</span>
        <span class="nm-hud-sep">/</span>
        <span class="nm-hud-num">{nodeCount()}</span>
        <span class="nm-hud-faint">{t("map.nodesWebgl")}</span>
      </div>

      <div class="nm-controls">
        <button class="nm-btn nm-btn-mode" title={t("map.flat")} onClick={() => props.onMode("2d")}>
          2D
        </button>
        <button class="nm-btn nm-btn-mode" title={t("map.pseudo3d")} onClick={() => props.onMode("3d")}>
          3D
        </button>
        <button class="nm-btn nm-btn-mode on" title={t("map.webgl")}>
          GL
        </button>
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

      <Show when={failed()}>
        <div class="nm-empty">
          <div class="nm-empty-title">{t("map.webglUnavailable")}</div>
          <div class="nm-empty-sub">{t("map.webglFallback")}</div>
        </div>
      </Show>
      <Show when={!failed() && nodeCount() === 0}>
        <div class="nm-empty">
          <div class="nm-empty-title">{t("empty.title")}</div>
          <div class="nm-empty-sub">{t("map.emptySub")}</div>
        </div>
      </Show>

      <Show when={hover()}>
        {(h) => {
          const n = () => h().node
          return (
            <div class="nm-tip" style={{ left: `${clamp(h().x, 90, W - 90)}px`, top: `${h().y}px`, "--c": nodeColor(n()) }}>
              <div class="nm-tip-head">
                <span class="nm-tip-glyph">{n().type === "step" ? stepOrb(n()) : nodeGlyph(n())}</span>
                <span class="nm-tip-title">{nodeTitle(n())}</span>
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
