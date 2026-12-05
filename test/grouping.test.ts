import { describe, expect, it } from "vitest"
import { groupNodes, phases, stepKind } from "../gui/grouping"
import type { DagNode } from "../src/types"

// Build a graph: runs of steps, each step with tool children.
function graph(runs: { id: string; steps: (string | string[])[] }[]) {
  const nodes: Record<string, DagNode> = {}
  let s = 0
  let t = 0
  let ts = 1000
  for (const r of runs) {
    for (const tools of r.steps) {
      s++
      const step: DagNode = { id: `step-${s}`, type: "step", label: `Step ${s}`, status: "completed", startedAt: ts, endedAt: ts + 500, children: [], runId: r.id, tokensIn: 10, tokensOut: 1 }
      nodes[step.id] = step
      for (const spec of (Array.isArray(tools) ? tools : [tools]).filter(Boolean)) {
        t++
        const [name, arg, status] = spec.split("|")
        const input = name === "Bash" ? { command: arg } : arg ? { file_path: arg } : {}
        const tool: DagNode = { id: `tool-${t}`, type: name === "Bash" ? "shell" : "tool", label: name, toolName: name, toolInput: JSON.stringify(input), status: (status as DagNode["status"]) ?? "completed", startedAt: ts, parentID: step.id, children: [] }
        nodes[tool.id] = tool
        step.children.push(tool.id)
      }
      ts += 1000
    }
  }
  return nodes
}

describe("step kinds and phases", () => {
  it("classifies a step by its most telling tool", () => {
    const n = graph([{ id: "r", steps: [["Read|a.ts", "Edit|a.ts"], ["Bash|npm test"], ["Grep"], [""]] }])
    expect(stepKind(n["step-1"], n)).toBe("change")
    expect(stepKind(n["step-2"], n)).toBe("verify")
    expect(stepKind(n["step-3"], n)).toBe("explore")
    expect(stepKind(n["step-4"], n)).toBe("respond")
  })

  it("recovers a shell command from clipped JSON", () => {
    const n = graph([{ id: "r", steps: [["Bash|npm test"]] }])
    n["tool-1"].toolInput = '{\n  "command": "npm test && echo very long…'
    expect(stepKind(n["step-1"], n)).toBe("verify")
  })

  it("groups consecutive steps and absorbs a lone lookup between edits", () => {
    const n = graph([{ id: "r", steps: ["Read", "Grep", "Edit", "Read", "Edit", "Bash|npm test", "Bash|npm test", ""] }])
    const steps = Object.values(n).filter((x) => x.type === "step")
    expect(phases(steps, n).map((p) => [p.kind, p.steps.length])).toEqual([
      ["explore", 2],
      ["change", 3],
      ["verify", 3], // the final answer joins the last phase
    ])
  })
})

describe("groupNodes", () => {
  const runs = [
    { id: "r1", startedAt: 0, prompt: "First task" },
    { id: "r2", startedAt: 0, prompt: "Second task" },
  ]
  const n = graph([
    { id: "r1", steps: ["Read", "Edit|x.ts|failed", "Edit"] },
    { id: "r2", steps: ["Read", "Grep", "Edit", "Edit", "Bash|npm test"] },
  ])

  it("folds older runs and older phases of the latest run, keeping the live phase open", () => {
    const g = groupNodes(n, runs)
    const steps = Object.values(g.nodes).filter((x) => x.type === "step")
    const run1 = steps.find((x) => x.group?.level === "run")!
    expect(run1).toMatchObject({ id: "grp-run-1", group: { key: "run:r1", title: "First task" }, summary: { from: 1, to: 3, steps: 3, tools: 3, failed: 1 } })
    expect(run1.tokensIn).toBe(30)
    const phasesShown = steps.filter((x) => x.group?.level === "phase").map((x) => [x.id, x.group!.phase, x.summary!.steps])
    expect(phasesShown).toEqual([
      ["grp-phase-4", "explore", 2],
      ["grp-phase-6", "change", 2],
    ])
    // the last phase is a single step: shown as itself with its tool
    expect(g.nodes["step-8"]).toMatchObject({ groupKeys: ["run:r2"] })
    expect(g.nodes["tool-8"]).toBeDefined()
    // folded steps and their tools are gone
    expect(g.nodes["step-1"]).toBeUndefined()
    expect(g.nodes["tool-1"]).toBeUndefined()
    expect(g.open).toEqual(new Set(["run:r2"]))
  })

  it("opens a group when toggled, and closes the default-open run when toggled", () => {
    const g1 = groupNodes(n, runs, new Set(["run:r1", "phase:r2:6"]))
    expect(g1.nodes["grp-run-1"]).toBeUndefined()
    expect(g1.nodes["step-6"]).toMatchObject({ groupKeys: ["phase:r2:6", "run:r2"] })
    expect(g1.open.has("phase:r2:6")).toBe(true)
    const g2 = groupNodes(n, runs, new Set(["run:r2"]))
    expect(Object.values(g2.nodes).filter((x) => x.type === "step").map((x) => x.id)).toEqual(["grp-run-1", "grp-run-4"])
  })

  it("marks a group running when any of its work runs", () => {
    const m = graph([{ id: "r1", steps: ["Read", "Read"] }, { id: "r2", steps: ["Edit"] }])
    m["tool-2"].status = "running"
    expect(groupNodes(m, runs).nodes["grp-run-1"]).toMatchObject({ status: "running", group: { running: true } })
  })

  it("leaves an empty graph alone", () => {
    expect(groupNodes({}).nodes).toEqual({})
  })
})
