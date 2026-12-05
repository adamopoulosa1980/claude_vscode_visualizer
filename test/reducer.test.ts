import fs from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { loadSession, parseLines, SessionModel, type SubagentMeta } from "../src/reducer"

const FIX = path.join(__dirname, "fixtures")

function loadFixture(name: string) {
  const dir = path.join(FIX, name)
  const main = parseLines(fs.readFileSync(path.join(dir, "session.jsonl"), "utf8"))
  const subDir = path.join(dir, "subagents")
  const subs: { agentId: string; lines: any[]; meta?: SubagentMeta }[] = []
  if (fs.existsSync(subDir)) {
    for (const f of fs.readdirSync(subDir)) {
      const m = /^agent-(.+)\.jsonl$/.exec(f)
      if (!m) continue
      const metaPath = path.join(subDir, `agent-${m[1]}.meta.json`)
      subs.push({
        agentId: m[1],
        lines: parseLines(fs.readFileSync(path.join(subDir, f), "utf8")),
        meta: fs.existsSync(metaPath) ? JSON.parse(fs.readFileSync(metaPath, "utf8")) : undefined,
      })
    }
  }
  return { main, subs }
}

// ── synthetic line builders ────────────────────────────────────────────────
let clock = Date.parse("2026-12-01T10:00:00.000Z")
const at = (ms = 1000) => new Date((clock += ms)).toISOString()
const prompt = (text: string, extra: object = {}) => ({ type: "user", timestamp: at(), origin: { kind: "human" }, message: { role: "user", content: text }, ...extra })
const usage = { input_tokens: 10, cache_creation_input_tokens: 5, cache_read_input_tokens: 100, output_tokens: 20 }
const asst = (id: string, block: object, stop = "tool_use", extra: object = {}) => ({
  type: "assistant",
  timestamp: at(),
  message: { id, role: "assistant", stop_reason: stop, usage, content: [block] },
  ...extra,
})
const toolUse = (id: string, name: string, input: object = {}) => ({ type: "tool_use", id, name, input })
const result = (id: string, opts: { error?: boolean; content?: unknown; tur?: object } = {}) => ({
  type: "user",
  timestamp: at(),
  message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, is_error: opts.error, content: opts.content ?? "ok" }] },
  toolUseResult: opts.tur,
})

describe("SessionModel (synthetic)", () => {
  it("builds steps, tools, text and reasoning nodes from one run", () => {
    const m = new SessionModel("s1")
    m.applyMain({ type: "ai-title", aiTitle: "Fix the bug" })
    m.applyMain(prompt("please fix it", { cwd: "C:\\proj" }))
    m.applyMain(asst("msg_1", { type: "thinking", thinking: "" }, "tool_use", { thinkingDurationMs: 400 }))
    m.applyMain(asst("msg_1", toolUse("tu_1", "Bash", { command: "npm test" })))
    let s = m.snapshot()
    expect(s.executionStarted).toBe(true)
    expect(s.executionEnded).toBe(false)
    expect(s.nodes["step-1"].label).toBe("Step 1: Bash")
    expect(s.nodes["tool-1"]).toMatchObject({ type: "shell", toolName: "Bash", status: "running", parentID: "step-1" })
    expect(s.nodes["reasoning-1"]).toMatchObject({ type: "reasoning", durationMs: 400 })
    expect(s.nodes["reasoning-1"].content).toBeUndefined()
    // only tools count as children of a step
    expect(s.nodes["step-1"].children).toEqual(["tool-1"])

    m.applyMain(result("tu_1", { content: [{ type: "text", text: "all green" }] }))
    m.applyMain(asst("msg_2", { type: "text", text: "Done." }, "end_turn"))
    s = m.snapshot()
    expect(s.nodes["tool-1"]).toMatchObject({ status: "completed", toolOutput: "all green" })
    expect(s.nodes["tool-1"].durationMs).toBe(1000)
    expect(s.nodes["step-1"].status).toBe("completed")
    expect(s.nodes["step-2"].label).toBe("Step 2")
    expect(s.nodes["text-2"]).toMatchObject({ type: "text", parentID: "step-2" })
    expect(s.executionEnded).toBe(true)
    expect(s.agents.main.status).toBe("idle")
    expect(m.info()).toMatchObject({ title: "Fix the bug", directory: "C:\\proj", running: false })
  })

  it("counts usage once per message.id", () => {
    const m = new SessionModel("s2")
    m.applyMain(prompt("go"))
    m.applyMain(asst("msg_1", { type: "thinking", thinking: "" }))
    m.applyMain(asst("msg_1", toolUse("tu_1", "Read")))
    m.applyMain(asst("msg_1", toolUse("tu_2", "Read")))
    const s = m.snapshot()
    expect(s.totalTokensIn).toBe(115)
    expect(s.totalTokensOut).toBe(20)
    expect(s.agents.main.tokensIn).toBe(115)
    expect(s.agents.main.steps).toBe(1)
  })

  it("marks failed tools and logs an error thought", () => {
    const m = new SessionModel("s3")
    m.applyMain(prompt("go"))
    m.applyMain(asst("msg_1", toolUse("tu_1", "Edit", { file_path: "a/b/c.ts" })))
    m.applyMain(result("tu_1", { error: true, content: "String not found" }))
    const s = m.snapshot()
    expect(s.nodes["tool-1"].status).toBe("failed")
    expect(s.thoughts.some((t) => t.type === "error" && t.content === "Edit failed: String not found")).toBe(true)
    expect(s.thoughts.some((t) => t.type === "tool" && t.content === "Edit · b/c.ts")).toBe(true)
  })

  it("keeps earlier prompts on a new prompt (continuity)", () => {
    const m = new SessionModel("s4")
    m.applyMain(prompt("one"))
    const first = m.snapshot().startedAt
    m.applyMain(asst("msg_1", { type: "text", text: "hi" }, "end_turn"))
    m.applyMain(prompt("two"))
    m.applyMain(asst("msg_2", toolUse("tu_1", "Read")))
    const s = m.snapshot()
    expect(s.nodes["step-1"].status).toBe("completed")
    expect(s.nodes["step-2"].label).toBe("Step 2: Read")
    expect(s.startedAt).toBe(first)
    expect(s.executionEnded).toBe(false)
    expect(s.totalTokensIn).toBe(230)
    expect(s.thoughts.filter((t) => t.type === "system").map((t) => t.content)).toEqual(["one", "two"])
  })

  it("closes an unfinished run when a new prompt arrives", () => {
    const m = new SessionModel("s4b")
    m.applyMain(prompt("one"))
    m.applyMain(asst("msg_1", toolUse("tu_1", "Bash")))
    m.applyMain(prompt("two"))
    const s = m.snapshot()
    expect(s.nodes["tool-1"].status).toBe("completed")
    expect(s.executionEnded).toBe(false)
  })

  it("ends the run on interrupt and fails open tools", () => {
    const m = new SessionModel("s5")
    m.applyMain(prompt("go"))
    m.applyMain(asst("msg_1", toolUse("tu_1", "Bash", { command: "sleep 100" })))
    m.applyMain({ type: "user", timestamp: at(), message: { role: "user", content: [{ type: "text", text: "[Request interrupted by user for tool use]" }] } })
    const s = m.snapshot()
    expect(s.executionEnded).toBe(true)
    expect(s.nodes["tool-1"].status).toBe("failed")
    expect(s.thoughts.at(-1)).toMatchObject({ type: "system", content: "Interrupted" })
  })

  it("continues the same run on a task notification", () => {
    const m = new SessionModel("s6")
    m.applyMain(prompt("go"))
    m.applyMain(asst("msg_1", { type: "text", text: "started" }, "end_turn"))
    expect(m.snapshot().executionEnded).toBe(true)
    m.applyMain({ type: "user", timestamp: at(), origin: { kind: "task-notification" }, message: { role: "user", content: "<task-notification>x</task-notification>" } })
    const s = m.snapshot()
    expect(s.executionEnded).toBe(false)
    expect(s.nodes["step-1"]).toBeDefined()
  })

  it("does not end while tools of the final message are open", () => {
    const m = new SessionModel("s7")
    m.applyMain(prompt("go"))
    m.applyMain(asst("msg_1", toolUse("tu_1", "Read"), "end_turn"))
    expect(m.snapshot().executionEnded).toBe(false)
  })

  it("folds subagent logs under the Agent tool node", () => {
    const m = new SessionModel("s8")
    m.applyMain(prompt("research"))
    m.applyMain(asst("msg_1", toolUse("tu_a", "Agent", { description: "Look things up", subagent_type: "Explore", prompt: "..." })))
    m.setSubagentMeta("abc", { agentType: "Explore", toolUseId: "tu_a" })
    m.applySub("abc", { type: "user", isSidechain: true, timestamp: at(), message: { role: "user", content: "sub prompt" } })
    m.applySub("abc", asst("sub_1", toolUse("tu_s1", "Grep", { pattern: "foo" }), "tool_use", { isSidechain: true }))
    m.applySub("abc", result("tu_s1"))
    m.applySub("abc", asst("sub_2", { type: "text", text: "found" }, "end_turn", { isSidechain: true }))
    m.applyMain(result("tu_a", { tur: { agentId: "abc" } }))
    const s = m.snapshot()
    expect(s.nodes["tool-1"]).toMatchObject({ toolName: "Agent", content: "Look things up", status: "completed" })
    expect(s.nodes["tool-2"]).toMatchObject({ toolName: "Grep", parentID: "tool-1", status: "completed" })
    expect(s.nodes["tool-1"].children).toContain("tool-2")
    expect(s.agents.abc).toMatchObject({ name: "Explore", status: "idle", toolCalls: 1, steps: 2 })
    // subagent tokens count toward the session total
    expect(s.totalTokensIn).toBe(115 * 3)
    // subagent text does not add nodes, only thoughts
    expect(Object.values(s.nodes).filter((n) => n.type === "text")).toHaveLength(0)
    expect(s.thoughts.some((t) => t.agentID === "abc" && t.type === "text")).toBe(true)
  })

  it("folds old steps into checkpoints on long runs, keeping the spiral and exact totals", () => {
    const m = new SessionModel("long", undefined, { maxSteps: 4, checkpointSize: 2, maxCheckpoints: 100 })
    m.applyMain(prompt("go"))
    for (let i = 1; i <= 10; i++) {
      m.applyMain(asst(`msg_${i}`, toolUse(`tu_${i}`, "Read", { file_path: `f${i}.ts` })))
      m.applyMain(result(`tu_${i}`, { error: i === 1 }))
    }
    const s = m.snapshot()
    const steps = Object.values(s.nodes).filter((n) => n.type === "step")
    const checkpoints = steps.filter((n) => n.summary)
    const detailed = steps.filter((n) => !n.summary)
    expect(detailed.map((n) => n.id)).toEqual(["step-7", "step-8", "step-9", "step-10"])
    expect(checkpoints.map((n) => [n.id, n.summary!.from, n.summary!.to])).toEqual([
      ["step-2", 1, 2],
      ["step-4", 3, 4],
      ["step-6", 5, 6],
    ])
    expect(checkpoints[0].summary).toMatchObject({ steps: 2, tools: 2, failed: 1 })
    expect(checkpoints[0].tokensIn).toBe(230)
    // every step position of the run is still represented
    expect(checkpoints.reduce((a, n) => a + n.summary!.steps, 0) + detailed.length).toBe(10)
    expect(Object.values(s.nodes).filter((n) => n.type !== "step")).toHaveLength(4)
    expect(s.edges.every((e) => (e.from === "execution" || s.nodes[e.from]) && s.nodes[e.to])).toBe(true)
    expect(s.totalTokensIn).toBe(115 * 10)
    expect(s.totalTokensOut).toBe(20 * 10)
    expect(s.agents.main).toMatchObject({ steps: 10, toolCalls: 10, tokensIn: 1150 })
    // a late result for a folded tool is ignored
    expect(m.applyMain(result("tu_1"))).toBe(false)
  })

  it("merges the oldest checkpoints when there are too many", () => {
    const m = new SessionModel("longer", undefined, { maxSteps: 2, checkpointSize: 1, maxCheckpoints: 3 })
    m.applyMain(prompt("go"))
    for (let i = 1; i <= 12; i++) m.applyMain(asst(`msg_${i}`, { type: "text", text: `t${i}` }))
    const steps = Object.values(m.snapshot().nodes).filter((n) => n.type === "step")
    const checkpoints = steps.filter((n) => n.summary)
    expect(checkpoints.length).toBeLessThanOrEqual(3)
    expect(checkpoints.reduce((a, n) => a + n.summary!.steps, 0) + steps.filter((n) => !n.summary).length).toBe(12)
    expect(m.snapshot().totalTokensIn).toBe(115 * 12)
  })

  it("labels skill nodes with the skill's name", () => {
    const m = new SessionModel("sk")
    m.applyMain(prompt("go"))
    m.applyMain(asst("msg_1", toolUse("tu_1", "Skill", { skill: "anthropic-skills:docs" })))
    expect(m.snapshot().nodes["tool-1"]).toMatchObject({ type: "skill", toolName: "Skill", label: "anthropic-skills:docs" })
  })

  it("ignores unknown and malformed lines", () => {
    const m = new SessionModel("s9")
    expect(m.applyMain({ type: "queue-operation" })).toBe(false)
    expect(m.applyMain({} as any)).toBe(false)
    expect(m.applyMain({ type: "assistant", message: "nope" })).toBe(false)
    expect(parseLines('{"type":"user"}\nnot json\n\n{"type":"x"')).toHaveLength(1)
  })

  it("uses the injected translator", () => {
    const m = new SessionModel("s10", (msg, ...a) => `[de] ${msg.replace(/\{(\d+)\}/g, (_x, i) => String(a[+i]))}`)
    m.applyMain(prompt("go"))
    m.applyMain({ type: "user", timestamp: at(), message: { role: "user", content: "[Request interrupted by user]" } })
    expect(m.snapshot().thoughts.at(-1)?.content).toBe("[de] Interrupted")
  })
})

describe("fixtures (sanitized real logs)", () => {
  it("small session: one finished run", () => {
    const { main } = loadFixture("small")
    const s = loadSession("small", main).snapshot()
    expect(s.executionStarted).toBe(true)
    expect(s.executionEnded).toBe(true)
    expect(Object.values(s.nodes).some((n) => n.type === "step")).toBe(true)
    for (const n of Object.values(s.nodes)) expect(n.status === "completed" || n.status === "failed").toBe(true)
  })

  it("subagent session: subagent tools hang off the Agent node", () => {
    const { main, subs } = loadFixture("subagents")
    const model = loadSession("subagents", main, subs)
    const info = model.info()
    expect(info.title).toBe("Sample session title")
    expect(info.directory).toBe("C:\\Projects\\sample")
    // The last run is shown; the subagent ran in an earlier run, so look at a
    // replay that stops right after the Agent call finishes.
    const cut = main.findIndex((l) => l.toolUseResult?.agentId)
    expect(cut).toBeGreaterThan(0)
    const partial = loadSession("subagents", main.slice(0, cut + 1), subs.map((x) => ({ ...x, lines: x.lines })))
    const s = partial.snapshot()
    const agentNode = Object.values(s.nodes).find((n) => n.toolName === "Agent")!
    expect(agentNode).toBeDefined()
    const kids = Object.values(s.nodes).filter((n) => n.parentID === agentNode.id)
    expect(kids.length).toBeGreaterThan(0)
    const subId = subs[0].agentId
    expect(s.agents[subId]).toMatchObject({ name: "web-fetch" })
    expect(s.agents[subId].tokensIn).toBeGreaterThan(0)
  })
})
