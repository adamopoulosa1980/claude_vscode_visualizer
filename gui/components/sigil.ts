// The sigil at the heart of the spiral: a pair of compasses inside a glass
// sphere, an allegory of creation measured out in geometry.
//
// When the map opens the compass draws the first circle; inside it the Seed
// of Life grows, seven golden circles of half its radius; light falls from
// above. Then it turns slowly, and now and then a spark runs round the circle.
// Seven faint marks orbit the sphere at uneven spacing. Drawn on a 2D canvas
// centred on the origin (the canvas map); the WebGL map builds the same scene
// in 3D (NeuralMap3D.tsx).

/** How long the compass takes to draw the first circle. */
const WRITE_MS = 1800
/** A spark runs round the circle every this many ms. */
const SPARK_EVERY = 5200
const SPARK_MS = 1400
/** Each circle of the Seed of Life takes this long to draw. */
const SEED_MS = 420
const GOLD = "#ffd479"
/** Uneven angles of the orbiting marks (radians), so the ring never looks regular. */
const MARKS = [0, 0.74, 1.31, 2.42, 3.05, 4.18, 5.21]

const easeInOut = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2)

export interface SigilOptions {
  /** Status colour of the run (glow, corona, spark) */
  color: string
  running: boolean
  /** performance.now() when the map opened: the circle is drawn from here */
  born: number
  /** 0 disables motion (prefers-reduced-motion) */
  motion: number
}

/** Draw the sphere and the compass, body radius r, at the origin of ctx. */
export function drawSigil(ctx: CanvasRenderingContext2D, r: number, t: number, o: SigilOptions) {
  const write = o.motion ? Math.min(1, Math.max(0, (t - o.born) / WRITE_MS)) : 1
  const breathe = 0.5 + 0.5 * Math.sin(t * (o.running ? 0.0032 : 0.0011))

  ctx.save()

  // Eclipse: a dark disc with a thin corona of the status colour.
  ctx.globalCompositeOperation = "source-over"
  ctx.globalAlpha = 1
  const disc = ctx.createRadialGradient(0, 0, r * 0.2, 0, 0, r)
  disc.addColorStop(0, "#020611")
  disc.addColorStop(0.78, "#050b1c")
  disc.addColorStop(1, "#0b1631")
  ctx.fillStyle = disc
  ctx.beginPath()
  ctx.arc(0, 0, r, 0, Math.PI * 2)
  ctx.fill()

  ctx.globalCompositeOperation = "lighter"
  const corona = ctx.createRadialGradient(0, 0, r * 0.86, 0, 0, r * 1.22)
  corona.addColorStop(0, "rgba(0,0,0,0)")
  corona.addColorStop(0.35, o.color)
  corona.addColorStop(1, "rgba(0,0,0,0)")
  ctx.globalAlpha = 0.35 + 0.35 * breathe
  ctx.fillStyle = corona
  ctx.beginPath()
  ctx.arc(0, 0, r * 1.22, 0, Math.PI * 2)
  ctx.fill()

  // Seven marks at uneven angles, drifting slowly the other way.
  const drift = -t * 0.00012 * (o.motion || 0)
  for (let i = 0; i < MARKS.length; i++) {
    const a = MARKS[i] + drift
    const flicker = 0.35 + 0.65 * Math.abs(Math.sin(t * 0.0007 * (o.motion || 0) + i * 1.7))
    ctx.globalAlpha = 0.25 + 0.45 * flicker * write
    ctx.fillStyle = i === 0 ? "#ffffff" : o.color
    ctx.beginPath()
    ctx.arc(Math.cos(a) * r * 0.84, Math.sin(a) * r * 0.84, i === 0 ? r * 0.035 : r * 0.022, 0, Math.PI * 2)
    ctx.fill()
  }

  drawCompass(ctx, r, t, o, write, breathe)

  // Glass: a soft highlight on the upper left and a thin bright rim, so the
  // eclipse reads as a glass sphere the compass works inside.
  ctx.globalCompositeOperation = "lighter"
  const hl = ctx.createRadialGradient(-r * 0.38, -r * 0.46, 0, -r * 0.38, -r * 0.46, r * 0.62)
  hl.addColorStop(0, "rgba(255,255,255,0.22)")
  hl.addColorStop(1, "rgba(255,255,255,0)")
  ctx.globalAlpha = 1
  ctx.fillStyle = hl
  ctx.beginPath()
  ctx.arc(0, 0, r, 0, Math.PI * 2)
  ctx.fill()
  ctx.globalAlpha = 0.45 + 0.25 * breathe
  ctx.strokeStyle = o.color
  ctx.lineWidth = Math.max(1, r * 0.05)
  ctx.beginPath()
  ctx.arc(0, 0, r * 0.985, 0, Math.PI * 2)
  ctx.stroke()

  ctx.restore()
}

/**
 * A pair of compasses drawing a circle of light, seen at an angle: the needle
 * stays at the centre of the sphere, the pencil leg traces the circle on a
 * tilted plane, and the hinge rises above it. On open it draws the full
 * circle once; then it turns very slowly and a spark now and then runs round
 * the circle.
 */
function drawCompass(ctx: CanvasRenderingContext2D, r: number, t: number, o: SigilOptions, write: number, breathe: number) {
  const tilt = 0.42 // how flat the drawing plane looks
  const oy = r * 0.24 // the plane sits a little below the centre
  const rho = r * 0.72 // radius of the circle being drawn
  const leg = r * 0.76
  const H = Math.sqrt(leg * leg - (rho / 2) * (rho / 2)) // hinge height above the plane
  const project = (x: number, y: number, z: number): [number, number] => [x, oy + y * tilt - z]

  const drawn = easeInOut(write)
  const theta0 = -Math.PI * 0.62
  const theta = theta0 + Math.PI * 2 * drawn + (write >= 1 ? (t - o.born - WRITE_MS) * 0.00018 * (o.motion || 0) : 0)
  const cos = Math.cos(theta)
  const sin = Math.sin(theta)
  const needle = project(0, 0, 0)
  const pencil = project(rho * cos, rho * sin, 0)
  const hinge = project((rho / 2) * cos, (rho / 2) * sin, H)
  const top = project((rho / 2) * cos, (rho / 2) * sin, H + r * 0.17)
  const shadowHinge = project((rho / 2) * cos, (rho / 2) * sin, 0)

  ctx.save()
  ctx.lineCap = "round"
  ctx.lineJoin = "round"

  // The circle: a faint guide, then the drawn arc as light (glow + bright core).
  ctx.globalCompositeOperation = "lighter"
  ctx.globalAlpha = 0.1
  ctx.strokeStyle = o.color
  ctx.lineWidth = r * 0.02
  ctx.beginPath()
  ctx.ellipse(0, oy, rho, rho * tilt, 0, 0, Math.PI * 2)
  ctx.stroke()
  const arcEnd = theta0 + Math.PI * 2 * drawn
  const arc = () => {
    ctx.beginPath()
    if (drawn >= 0.999) ctx.ellipse(0, oy, rho, rho * tilt, 0, 0, Math.PI * 2)
    else ctx.ellipse(0, oy, rho, rho * tilt, 0, theta0, arcEnd)
  }
  arc()
  ctx.globalAlpha = 0.25 + 0.2 * breathe
  ctx.lineWidth = r * 0.16
  ctx.stroke()
  ctx.globalAlpha = 0.6 + 0.25 * breathe
  ctx.lineWidth = r * 0.07
  ctx.stroke()
  ctx.globalAlpha = 0.95
  ctx.strokeStyle = "#ffffff"
  ctx.lineWidth = r * 0.025
  ctx.stroke()

  // The allegory: once the first circle is drawn, the Seed of Life grows
  // inside it, seven circles of half its radius (one at the centre, six on a
  // circle around it), each drawn in turn in gold. The first circle is their
  // boundary; their overlaps form the vesica piscis.
  if (write >= 1) {
    const since = o.motion ? t - o.born - WRITE_MS : SEED_MS * 7
    const half = rho / 2
    const centres: [number, number][] = [[0, 0]]
    for (let k = 0; k < 6; k++) centres.push([half * Math.cos(theta0 + (k * Math.PI) / 3), half * Math.sin(theta0 + (k * Math.PI) / 3)])
    centres.forEach(([cx, cy], k) => {
      const p = Math.min(1, Math.max(0, (since - k * SEED_MS) / SEED_MS))
      if (p <= 0) return
      const [px, py] = project(cx, cy, 0)
      const start = theta0 + (k * Math.PI) / 3
      ctx.beginPath()
      ctx.ellipse(px, py, half, half * tilt, 0, start, start + Math.PI * 2 * easeInOut(p))
      ctx.globalAlpha = (0.55 + 0.25 * breathe) * (k === 0 ? 1 : 0.9)
      ctx.strokeStyle = GOLD
      ctx.lineWidth = r * 0.03
      ctx.stroke()
    })
    // the six points where the outer circles meet the boundary: faint stars
    const bloom = Math.min(1, Math.max(0, (since - 7 * SEED_MS) / SEED_MS))
    if (bloom > 0)
      for (let k = 0; k < 6; k++) {
        const a = theta0 + Math.PI / 6 + (k * Math.PI) / 3
        const [sx, sy] = project(rho * Math.cos(a), rho * Math.sin(a), 0)
        ctx.globalAlpha = bloom * (0.4 + 0.4 * Math.abs(Math.sin(t * 0.0013 * (o.motion || 0) + k)))
        ctx.fillStyle = GOLD
        ctx.beginPath()
        ctx.arc(sx, sy, r * 0.025, 0, Math.PI * 2)
        ctx.fill()
      }
  }

  // Light from above: soft rays falling on the compass.
  const rays = ctx.createLinearGradient(0, -r, 0, oy)
  rays.addColorStop(0, "rgba(255,236,180,0.18)")
  rays.addColorStop(1, "rgba(255,236,180,0)")
  ctx.fillStyle = rays
  for (let k = -2; k <= 2; k++) {
    const sway = Math.sin(t * 0.0004 * (o.motion || 0) + k) * r * 0.03
    ctx.globalAlpha = (0.5 + 0.5 * breathe) * (1 - Math.abs(k) * 0.18) * write
    ctx.beginPath()
    ctx.moveTo(k * r * 0.06 + sway, -r * 0.98)
    ctx.lineTo(k * r * 0.3 - r * 0.05 + sway, oy)
    ctx.lineTo(k * r * 0.3 + r * 0.05 + sway, oy)
    ctx.closePath()
    ctx.fill()
  }

  // Shadow of the legs on the plane: a depth cue.
  ctx.globalCompositeOperation = "source-over"
  ctx.globalAlpha = 0.35
  ctx.strokeStyle = "#000000"
  ctx.lineWidth = r * 0.05
  ctx.beginPath()
  ctx.moveTo(...needle)
  ctx.lineTo(...shadowHinge)
  ctx.lineTo(...pencil)
  ctx.stroke()

  // The legs: a dark outline, then a metallic stroke from hinge to tip.
  const legPath = (from: [number, number], to: [number, number], width: number) => {
    ctx.globalAlpha = 1
    ctx.strokeStyle = "#020611"
    ctx.lineWidth = width + r * 0.035
    ctx.beginPath()
    ctx.moveTo(...from)
    ctx.lineTo(...to)
    ctx.stroke()
    const steel = ctx.createLinearGradient(from[0], from[1], to[0], to[1])
    steel.addColorStop(0, "#f2f5ff")
    steel.addColorStop(0.45, o.color)
    steel.addColorStop(1, "#9aa6c7")
    ctx.strokeStyle = steel
    ctx.lineWidth = width
    ctx.beginPath()
    ctx.moveTo(...from)
    ctx.lineTo(...to)
    ctx.stroke()
  }
  // The leg further from the viewer first.
  const pencilBehind = sin < 0
  const needleLeg = () => legPath(hinge, needle, r * 0.07)
  const pencilLeg = () => legPath(hinge, pencil, r * 0.07)
  if (pencilBehind) {
    pencilLeg()
    needleLeg()
  } else {
    needleLeg()
    pencilLeg()
  }

  // The needle point, pinned at the centre: a small steady light.
  ctx.globalCompositeOperation = "lighter"
  const pin = ctx.createRadialGradient(needle[0], needle[1], 0, needle[0], needle[1], r * 0.16)
  pin.addColorStop(0, "rgba(255,255,255,0.9)")
  pin.addColorStop(0.4, o.color)
  pin.addColorStop(1, "rgba(0,0,0,0)")
  ctx.globalAlpha = 0.55 + 0.3 * breathe
  ctx.fillStyle = pin
  ctx.beginPath()
  ctx.arc(needle[0], needle[1], r * 0.16, 0, Math.PI * 2)
  ctx.fill()

  // The pencil tip: bright while drawing, a soft glow afterwards.
  const tip = ctx.createRadialGradient(pencil[0], pencil[1], 0, pencil[0], pencil[1], r * 0.24)
  tip.addColorStop(0, "rgba(255,255,255,0.95)")
  tip.addColorStop(0.35, o.color)
  tip.addColorStop(1, "rgba(0,0,0,0)")
  ctx.globalAlpha = write < 1 ? 0.95 : 0.45 + 0.25 * breathe
  ctx.fillStyle = tip
  ctx.beginPath()
  ctx.arc(pencil[0], pencil[1], r * 0.24, 0, Math.PI * 2)
  ctx.fill()

  // Hinge and handle.
  ctx.globalCompositeOperation = "source-over"
  ctx.globalAlpha = 1
  ctx.strokeStyle = "#020611"
  ctx.lineWidth = r * 0.075
  ctx.beginPath()
  ctx.moveTo(...hinge)
  ctx.lineTo(...top)
  ctx.stroke()
  ctx.strokeStyle = "#c9d6f2"
  ctx.lineWidth = r * 0.04
  ctx.stroke()
  const knob = ctx.createRadialGradient(hinge[0] - r * 0.03, hinge[1] - r * 0.03, 0, hinge[0], hinge[1], r * 0.095)
  knob.addColorStop(0, "#ffffff")
  knob.addColorStop(0.5, o.color)
  knob.addColorStop(1, "#0b1631")
  ctx.fillStyle = knob
  ctx.beginPath()
  ctx.arc(hinge[0], hinge[1], r * 0.095, 0, Math.PI * 2)
  ctx.fill()

  // A spark running round the circle now and then.
  if (write >= 1 && o.motion) {
    const since = (t - o.born - WRITE_MS) % SPARK_EVERY
    if (since < SPARK_MS) {
      const a = theta0 + Math.PI * 2 * easeInOut(since / SPARK_MS)
      const [x, y] = project(rho * Math.cos(a), rho * Math.sin(a), 0)
      const sp = ctx.createRadialGradient(x, y, 0, x, y, r * 0.2)
      sp.addColorStop(0, "rgba(255,255,255,0.95)")
      sp.addColorStop(0.35, o.color)
      sp.addColorStop(1, "rgba(0,0,0,0)")
      ctx.globalCompositeOperation = "lighter"
      ctx.globalAlpha = Math.sin(Math.PI * (since / SPARK_MS)) * (o.running ? 0.95 : 0.6)
      ctx.fillStyle = sp
      ctx.beginPath()
      ctx.arc(x, y, r * 0.2, 0, Math.PI * 2)
      ctx.fill()
    }
  }
  ctx.restore()
}
