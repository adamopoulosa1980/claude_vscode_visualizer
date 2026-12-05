// A synthetic but realistic Claude Code session, used for README screenshots.
// No real conversation content: every prompt, path, command and number here
// is made up (no real papers are referenced). It goes through the real
// reducer, so it produces exactly the VizState the extension would show.
//
// The scenario is a computational-science project (Gray–Scott
// reaction–diffusion): a numerical method verified by its convergence order,
// a Bayesian calibration whose sampler does not converge, and a global
// sensitivity analysis that is still running.
//
//   npx esbuild scripts/demo-session.ts --bundle --platform=node --outfile=scripts/.demo.js
//   node scripts/.demo.js <out.json> [frames.json]
//
// With a second path it also writes the session as it grows, one state per
// step of the log (for the README animation, scripts/demo-gif.mjs).
import fs from "node:fs"
import { loadSession } from "../src/reducer"

const CWD = "C:\\Research\\reaction-diffusion"
let clock = Date.now() - 52 * 60_000
const at = (sec = 4) => new Date((clock += sec * 1000)).toISOString()
let uid = 0
const uuid = () => `00000000-0000-4000-8000-${String(++uid).padStart(12, "0")}`
let mid = 0
let tid = 0

type Line = Record<string, unknown>
const main: Line[] = []
const sub: Line[] = []

const usage = (cache: number, out: number) => ({ input_tokens: 40, cache_creation_input_tokens: 900, cache_read_input_tokens: cache, output_tokens: out })

function prompt(text: string) {
  main.push({ type: "user", uuid: uuid(), cwd: CWD, timestamp: at(25), origin: { kind: "human" }, message: { role: "user", content: text } })
}

/** One API message: optional thinking, optional text, tool calls. Returns the tool ids. */
function turn(opts: { think?: number; text?: string; tools?: [string, Record<string, unknown>][]; stop?: string; to?: Line[]; model?: string }): string[] {
  const id = `msg_demo_${++mid}`
  const to = opts.to ?? main
  const u = usage(36_000 + mid * 2_800, 220 + (opts.text?.length ?? 0) * 2)
  const thinkingTokens = opts.think ? Math.round(opts.think / 8) : 0
  const msg = (content: unknown[], stop: string) => ({
    type: "assistant",
    cwd: CWD,
    timestamp: at(opts.think ? Math.ceil(opts.think / 1000) : 3),
    isSidechain: to === sub,
    thinkingDurationMs: opts.think,
    message: { id, model: opts.model ?? "claude-opus-5-5", role: "assistant", stop_reason: stop, usage: { ...u, output_tokens_details: { thinking_tokens: thinkingTokens } }, content },
  })
  const stop = opts.stop ?? (opts.tools?.length ? "tool_use" : "end_turn")
  if (opts.think) to.push(msg([{ type: "thinking", thinking: "" }], stop))
  if (opts.text) to.push(msg([{ type: "text", text: opts.text }], stop))
  const ids: string[] = []
  for (const [name, input] of opts.tools ?? []) {
    const tuid = `toolu_demo_${++tid}`
    ids.push(tuid)
    to.push(msg([{ type: "tool_use", id: tuid, name, input }], stop))
  }
  return ids
}

function result(id: string, opts: { error?: string; text?: string; sec?: number; agentId?: string; to?: Line[] } = {}) {
  ;(opts.to ?? main).push({
    type: "user",
    timestamp: at(opts.sec ?? 2),
    message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, is_error: !!opts.error, content: opts.error ?? opts.text ?? "ok" }] },
    ...(opts.agentId ? { toolUseResult: { agentId: opts.agentId } } : {}),
  })
}

const file = (p: string) => `${CWD}\\${p.replace(/\//g, "\\")}`

// ── Run 1: an IMEX integrator, verified by manufactured solutions ─────────
prompt(
  "Implement a second-order IMEX Runge–Kutta integrator (ARS(2,2,2)) for the Gray–Scott system " +
    "u_t = D_u ∇²u − uv² + F(1−u), v_t = D_v ∇²v + uv² − (F+k)v on a periodic 2-D domain, " +
    "diffusion implicit with a pseudo-spectral Laplacian, reaction explicit. " +
    "Verify the temporal order with the method of manufactured solutions.",
)
main.push({ type: "ai-title", aiTitle: "IMEX ARS(2,2,2) for Gray–Scott, MMS order study" })
let ids = turn({ think: 8200, tools: [["Grep", { pattern: "def step_rk4|def laplacian_hat" }]] })
result(ids[0], { text: "src/integrators/rk4.py:22, src/operators/spectral.py:41" })
ids = turn({ tools: [["Read", { file_path: file("src/integrators/rk4.py") }], ["Read", { file_path: file("src/operators/spectral.py") }]] })
result(ids[0])
result(ids[1])
ids = turn({
  think: 11400,
  text:
    "Explicit RK4 is limited by Δt ≲ 2.8/(D_v k²_max): the stiffness is entirely in the diffusion term. " +
    "In Fourier space the implicit stage is diagonal, (1 − γΔt D k²)⁻¹, so ARS(2,2,2) costs two FFT pairs per step " +
    "and removes the diffusive limit. I will keep the 2/3-rule dealiasing on the cubic reaction term.",
  tools: [["Write", { file_path: file("src/integrators/imex_ars222.py") }]],
})
result(ids[0], { sec: 3 })
ids = turn({ tools: [["Write", { file_path: file("tests/test_mms_order.py") }]] })
result(ids[0])
ids = turn({ tools: [["Bash", { command: "pytest tests/test_mms_order.py -q" }]] })
result(ids[0], { error: "FAILED test_temporal_order: observed order p_t = 1.03, expected 2.00 ± 0.05 (5 refinements)", sec: 14 })
ids = turn({
  think: 13700,
  text:
    "p_t ≈ 1 is order reduction, not a scheme error: the manufactured forcing f(x, t) is evaluated at t_n in every stage. " +
    "In an additive RK method each stage needs f(x, t_n + c_i Δt). With stage times fixed the error constants vanish at second order.",
  tools: [["Edit", { file_path: file("src/integrators/imex_ars222.py") }]],
})
result(ids[0])
ids = turn({ tools: [["Bash", { command: "pytest tests/test_mms_order.py -q" }]] })
result(ids[0], { text: "3 passed: p_t = 1.99 (Richardson), p_x spectral (error at 1e-13 for N ≥ 64)", sec: 13 })
ids = turn({ tools: [["Bash", { command: "python -m bench.stability --scheme imex --nx 512 --dt-sweep" }]] })
result(ids[0], { text: "stable up to Δt = 41 × explicit limit; wall time per unit t: 0.032 s (RK4: 1.21 s)", sec: 19 })
turn({
  text:
    "ARS(2,2,2) is in place. MMS gives a temporal order of 1.99 by Richardson extrapolation and spectral accuracy in space. " +
    "The first run measured 1.03: the manufactured forcing was evaluated at t_n instead of the stage times. " +
    "The scheme is stable at 41× the explicit step and about 38× faster than RK4 at N = 512.",
})

// ── Run 2: a sampler that does not converge, diagnosed by a subagent ──────
prompt(
  "The Bayesian calibration of (F, k) against the measured pattern wavelengths does not converge: " +
    "R-hat is above 1.3 and NUTS reports hundreds of divergent transitions. Diagnose and fix the sampler.",
)
ids = turn({ think: 7600, tools: [["Agent", { description: "Diagnose divergences in the hierarchical calibration model", subagent_type: "Explore", prompt: "…" }]] })
const agentUse = ids[0]
const subTurn = (tools: [string, Record<string, unknown>][], text?: string) => turn({ to: sub, tools, text, model: "claude-haiku-5-5" })
let s = subTurn([["Grep", { pattern: "numpyro.sample|NUTS\\(" }]])
result(s[0], { to: sub })
s = subTurn([["Read", { file_path: file("inference/model.py") }], ["Read", { file_path: file("inference/run_mcmc.py") }]])
result(s[0], { to: sub })
result(s[1], { to: sub })
s = subTurn([["WebSearch", { query: "NUTS divergent transitions hierarchical model funnel non-centered parameterization" }]])
result(s[0], { to: sub, sec: 4 })
subTurn([], "Per-experiment offsets are drawn as Normal(μ, σ) with σ ~ HalfNormal(0.1): divergences cluster at small σ, a Neal's-funnel geometry.")
result(agentUse, { agentId: "a1d2e3f4demo", sec: 3 })
ids = turn({ tools: [["Bash", { command: "python -m inference.run_mcmc --chains 4 --warmup 1000 --samples 2000 --diagnostics" }]] })
result(ids[0], { text: "R-hat max 1.31, ESS_bulk min 38, divergences 212 / 8000", sec: 24 })
ids = turn({
  think: 9100,
  text: "The posterior has a funnel between the offsets and their scale σ. A non-centred parameterisation, θ_j = μ + σ·z_j with z_j ~ N(0, 1), decouples them.",
  tools: [["Edit", { file_path: file("inference/model.py") }]],
})
result(ids[0])
ids = turn({ tools: [["Bash", { command: "python -m inference.run_mcmc --chains 4 --warmup 1000 --samples 2000 --diagnostics" }]] })
result(ids[0], { text: "R-hat max 1.004, ESS_bulk min 1840, divergences 0 / 8000", sec: 22 })
turn({
  text:
    "The divergences came from Neal's funnel in the hierarchical noise model. After the non-centred reparameterisation: " +
    "R-hat ≤ 1.004, minimum bulk ESS 1840, no divergences. Posterior means move by less than one posterior standard deviation.",
})

// ── Run 3: still running: global sensitivity analysis (skill + MCP) ───────
prompt(
  "Run a variance-based global sensitivity analysis (Sobol first-order and total indices, Saltelli sampling) of the " +
    "pattern wavelength with respect to (D_u, D_v, F, k), and reproduce the sensitivity figure of the reference paper.",
)
ids = turn({ tools: [["Skill", { skill: "scientific-plotting" }]] })
result(ids[0], { text: "Launching skill: scientific-plotting" })
ids = turn({ tools: [["mcp__zotero__get_item", { key: "REFPAPER01" }]] })
result(ids[0], { sec: 2 })
ids = turn({ tools: [["Read", { file_path: file("configs/sobol.toml") }]] })
result(ids[0])
ids = turn({ tools: [["Write", { file_path: file("analysis/sobol_wavelength.py") }]] })
result(ids[0])
turn({ think: 3200, tools: [["Bash", { command: "python analysis/sobol_wavelength.py --samples 4096 --workers 8" }]] }) // still running

// Shift the whole session so its last line is ~20 s before now: the step
// still running then shows a realistic duration in the screenshots.
const last = Math.max(...[...main, ...sub].map((l) => (typeof l.timestamp === "string" ? Date.parse(l.timestamp) : 0)))
const shift = Date.now() - 20_000 - last
for (const l of [...main, ...sub]) if (typeof l.timestamp === "string") l.timestamp = new Date(Date.parse(l.timestamp) + shift).toISOString()

const SESSION = "3f9c2a7e-demo-4c1b-9a55-1d2e3f4a5b6c"
const META = { agentType: "Explore", description: "Diagnose divergences in the hierarchical calibration model", toolUseId: agentUse }
const tsOf = (l: Line) => (typeof l.timestamp === "string" ? Date.parse(l.timestamp) : 0)
/** The session after its first n main-log lines (subagent lines up to the same time). */
const stateAt = (n: number) => {
  const prefix = main.slice(0, n)
  const until = Math.max(0, ...prefix.map(tsOf))
  return loadSession(SESSION, prefix, [{ agentId: "a1d2e3f4demo", lines: sub.filter((l) => tsOf(l) <= until), meta: META }]).snapshot()
}
const state = stateAt(main.length)
fs.writeFileSync(process.argv[2] ?? "demo-state.json", JSON.stringify(state))
if (process.argv[3]) {
  // One frame per timestamped line; the last one is the full session.
  const frames = main.map((l, i) => (tsOf(l) ? stateAt(i + 1) : null)).filter((s) => s && Object.keys(s.nodes).length)
  fs.writeFileSync(process.argv[3], JSON.stringify(frames))
  console.log(`demo: ${frames.length} frames`)
}
console.log(`demo: ${Object.keys(state.nodes).length} nodes, ${state.runs?.length} runs, running=${state.executionStarted && !state.executionEnded}`)
