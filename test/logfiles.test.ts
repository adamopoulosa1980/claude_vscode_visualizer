import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterAll, describe, expect, it } from "vitest"
import { findRunStart, isInside, LineTail, MAX_LINE, readSessionHead, subagentFileId } from "../src/logfiles"

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aviz-test-"))
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }))
const file = (name: string, text: string) => {
  const p = path.join(tmp, name)
  fs.writeFileSync(p, text)
  return p
}

const human = (text: string) => JSON.stringify({ type: "user", origin: { kind: "human" }, cwd: "C:\\proj", message: { role: "user", content: text } })
const toolRes = JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "x", content: "ok" }] } })
const asst = JSON.stringify({ type: "assistant", message: { id: "m", content: [{ type: "text", text: "hi" }] } })

describe("LineTail", () => {
  it("yields complete lines and buffers the partial last one", async () => {
    const p = file("tail.jsonl", '{"a":1}\n{"b":')
    const t = new LineTail(p)
    expect(await t.read()).toEqual(['{"a":1}'])
    fs.appendFileSync(p, '2}\n{"c":3}\n')
    expect(await t.read()).toEqual(['{"b":2}', '{"c":3}'])
    expect(await t.read()).toEqual([])
  })

  it("never splits a multi-byte UTF-8 character", async () => {
    const p = file("utf8.jsonl", "")
    const t = new LineTail(p)
    const line = '{"t":"Καλημέρα κόσμε ✓"}\n'
    const bytes = Buffer.from(line, "utf8")
    // Append one byte at a time, reading after each.
    const got: string[] = []
    for (let i = 0; i < bytes.length; i++) {
      fs.appendFileSync(p, bytes.subarray(i, i + 1))
      got.push(...(await t.read()))
    }
    expect(got).toEqual([line.trim()])
  })

  it("starting from the tail skips the first partial line", async () => {
    const body = '{"a":"xxxxxxxx"}\n{"b":2}\n{"c":3}\n'
    const p = file("fromtail.jsonl", body)
    const t = LineTail.fromTail(p, Buffer.byteLength(body), 20)
    expect(await t.readAll()).toEqual(['{"b":2}', '{"c":3}'])
  })

  it("drops a runaway line instead of buffering it forever", async () => {
    const p = file("runaway.jsonl", '{"a":1}\n')
    const t = new LineTail(p)
    expect(await t.read()).toEqual(['{"a":1}'])
    fs.appendFileSync(p, Buffer.alloc(MAX_LINE + 10, 0x78)) // no newline yet
    await t.readAll()
    fs.appendFileSync(p, 'tail-of-runaway\n{"b":2}\n')
    expect(await t.readAll()).toEqual(['{"b":2}'])
  })

  it("starts over when the file is truncated", async () => {
    const p = file("trunc.jsonl", '{"a":1}\n{"b":2}\n')
    const t = new LineTail(p)
    await t.read()
    fs.writeFileSync(p, '{"z":0}\n')
    expect(await t.read()).toEqual(['{"z":0}'])
  })
})

describe("findRunStart", () => {
  const body = [human("first"), asst, toolRes, human("second"), asst, toolRes, asst, human("third"), asst].join("\n") + "\n"
  const p = file("runs.jsonl", body)
  const offsetOf = (needle: string) => Buffer.byteLength(body.slice(0, body.indexOf(needle)), "utf8")

  it("finds the last prompt", async () => {
    expect(await findRunStart(p, 1)).toBe(offsetOf(human("third")))
  })
  it("finds the n-th last prompt across small chunks", async () => {
    expect(await findRunStart(p, 2, 1 << 20, 7)).toBe(offsetOf(human("second")))
  })
  it("returns 0 when there are fewer prompts", async () => {
    expect(await findRunStart(p, 10, 1 << 20, 16)).toBe(0)
  })
  it("ignores tool results", async () => {
    const q = file("noprompt.jsonl", [toolRes, asst, toolRes].join("\n") + "\n")
    expect(await findRunStart(q, 1)).toBe(0)
  })
})

describe("helpers", () => {
  it("reads cwd and title cheaply", async () => {
    const p = file("head.jsonl", [human("Please refactor   the parser"), asst, JSON.stringify({ type: "ai-title", aiTitle: "Refactor parser" })].join("\n"))
    expect(await readSessionHead(p)).toEqual({ cwd: "C:\\proj", title: "Refactor parser" })
    const q = file("head2.jsonl", human("Please refactor   the parser"))
    expect((await readSessionHead(q)).title).toBe("Please refactor the parser")
  })

  it("parses subagent file names", () => {
    expect(subagentFileId("agent-a633ff.jsonl")).toEqual({ id: "a633ff", kind: "log" })
    expect(subagentFileId("agent-a633ff.meta.json")).toEqual({ id: "a633ff", kind: "meta" })
    expect(subagentFileId("other.txt")).toBeUndefined()
  })

  it("checks folder containment", () => {
    const base = path.join(tmp, "ws")
    expect(isInside(path.join(base, "sub"), base)).toBe(true)
    expect(isInside(base, base)).toBe(true)
    expect(isInside(base + "-other", base)).toBe(false)
    expect(isInside("", base)).toBe(false)
  })
})
