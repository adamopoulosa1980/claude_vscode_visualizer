import fs from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { classify, digestRun, redact, sliceRun, toMarkdown } from "../src/distill"
import { parseLines } from "../src/reducer"

let clock = Date.parse("2026-12-01T10:00:00.000Z")
const at = (ms = 1000) => new Date((clock += ms)).toISOString()
const CWD = "C:\\proj"
const prompt = (text: string, uuid: string) => ({ type: "user", uuid, cwd: CWD, timestamp: at(), origin: { kind: "human" }, message: { role: "user", content: text } })
const usage = { input_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 90, output_tokens: 5 }
const asst = (id: string, block: object, stop = "tool_use") => ({ type: "assistant", cwd: CWD, timestamp: at(), message: { id, model: "claude-opus-5-5", stop_reason: stop, usage, content: [block] } })
const use = (id: string, name: string, input: object) => ({ type: "tool_use", id, name, input })
const result = (id: string, opts: { error?: boolean; content?: string; agentId?: string } = {}) => ({
  type: "user",
  timestamp: at(),
  message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, is_error: opts.error, content: opts.content ?? "ok" }] },
  ...(opts.agentId ? { toolUseResult: { agentId: opts.agentId } } : {}),
})

function sampleSession() {
  return [
    prompt("Earlier question", "run-a"),
    asst("m0", { type: "text", text: "Answer." }, "end_turn"),
    prompt("Fix the failing parser test\nand keep the API stable", "run-b"),
    asst("m1", use("t1", "Grep", { pattern: "parseLine" })),
    result("t1"),
    asst("m2", use("t2", "Read", { file_path: "C:\\proj\\src\\parser.ts" })),
    result("t2"),
    asst("m3", { type: "text", text: "The test fails because the tokenizer drops trailing commas." }),
    asst("m3", use("t3", "Edit", { file_path: "C:\\proj\\src\\parser.ts", old_string: "a", new_string: "b" })),
    result("t3", { error: true, content: "String to replace not found" }),
    asst("m4", use("t4", "Read", { file_path: "C:\\proj\\src\\parser.ts" })),
    result("t4"),
    asst("m5", use("t5", "Edit", { file_path: "C:\\proj\\src\\parser.ts", old_string: "x", new_string: "y" })),
    result("t5"),
    asst("m6", use("t6", "Agent", { description: "Check other callers", subagent_type: "Explore", prompt: "..." })),
    result("t6", { agentId: "sub1" }),
    asst("m7", use("t7", "Bash", { command: "API_TOKEN=abcd1234secret npm test" })),
    result("t7"),
    asst("m8", use("t8", "Bash", { command: "git commit -m 'fix parser'" })),
    result("t8"),
    asst("m9", { type: "text", text: "Fixed the tokenizer; all tests pass." }, "end_turn"),
  ]
}

describe("classify", () => {
  it("maps tools and shell commands to phases", () => {
    expect(classify("Read", {})).toBe("explore")
    expect(classify("Edit", {})).toBe("change")
    expect(classify("Bash", { command: "npx vitest run" })).toBe("verify")
    expect(classify("PowerShell", { command: "git status" })).toBe("vcs")
    expect(classify("Bash", { command: "ls -la" })).toBe("explore")
    expect(classify("Bash", { command: "mkdir out && cp a out/" })).toBe("run")
    expect(classify("mcp__github__create_issue", {})).toBe("mcp")
    expect(classify("Agent", {})).toBe("delegate")
  })

  it("classifies shell commands by the program of each segment", () => {
    const sh = (command: string) => classify("Bash", { command })
    expect(sh("cd /repo && npm test 2>&1 | tail -5")).toBe("verify")
    expect(sh("npx tsc --noEmit -p . && npx vitest run")).toBe("verify")
    expect(sh("grep -n foo src/a.ts; cat package.json | head")).toBe("explore")
    expect(sh("cd /repo && git status --short")).toBe("vcs")
    // a word like "package" or "test" inside an argument is not a verify step
    expect(sh(`node -e 'require("./package.json")'`)).toBe("run")
    expect(sh("echo test > out.txt && mv out.txt x")).toBe("run")
    expect(sh("API_KEY=x npm run build")).toBe("verify")
    // pipes inside quotes are not separators
    expect(sh(`grep -n "foo\\|bar|baz" src/a.ts | head -3`)).toBe("explore")
    expect(sh(`echo 'a && npm test'`)).toBe("explore")
  })
})

describe("phase smoothing", () => {
  it("absorbs a single lookup inside a stretch of edits, but keeps failures visible", () => {
    const run = [
      prompt("go", "run-s"),
      asst("a1", use("e1", "Edit", { file_path: "C:\\proj\\a.ts" })),
      result("e1"),
      asst("a2", use("g1", "Grep", { pattern: "x" })),
      result("g1"),
      asst("a3", use("e2", "Edit", { file_path: "C:\\proj\\b.ts" })),
      result("e2"),
      asst("a4", use("b1", "Bash", { command: "npm test" })),
      result("b1", { error: true, content: "1 failing" }),
      asst("a5", use("e3", "Edit", { file_path: "C:\\proj\\b.ts" })),
      result("e3"),
    ]
    const d = digestRun("s", run)
    expect(d.phases.map((p) => [p.kind, p.calls.length])).toEqual([
      ["change", 3],
      ["verify", 1],
      ["change", 1],
    ])
    expect(toMarkdown(d)).toContain("(1 call,")
    expect(d.calls.find((c) => c.name === "Bash")!.target).toBe("npm test")
  })

  it("never absorbs a verification step", () => {
    const run = [
      prompt("go", "run-v"),
      asst("a1", use("e1", "Edit", { file_path: "C:\\proj\\a.ts" })),
      result("e1"),
      asst("a2", use("b1", "Bash", { command: "npm test" })),
      result("b1"),
      asst("a3", use("e2", "Edit", { file_path: "C:\\proj\\a.ts" })),
      result("e2"),
    ]
    expect(digestRun("s", run).phases.map((p) => p.kind)).toEqual(["change", "verify", "change"])
  })
})

describe("redact", () => {
  it("removes secret-looking values and keeps ordinary text", () => {
    expect(redact("API_TOKEN=abcd1234secret npm test")).toBe("API_TOKEN=<redacted> npm test")
    expect(redact("curl -H 'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload'")).toContain("Bearer <redacted>")
    expect(redact("key sk-ant-REDACTED_EXAMPLE_KEY")).toBe("key <redacted>")
    expect(redact("https://user:hunter2@example.com/x")).toBe("https://<redacted>@example.com/x")
    expect(redact("mysql --password hunter2 db")).toBe("mysql --password <redacted> db")
    expect(redact("export GITHUB_TOKEN=abc123; run")).toBe("export GITHUB_TOKEN=<redacted>; run")
    expect(redact('{"api_key": "abc"}')).toBe('{"api_key": <redacted>}')
    // formats found missing in the security review
    const leaks: [string, string][] = [
      ["token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.c2lnbmF0dXJlLXZhbHVl", "eyJhbGci"],
      ["jwt=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.c2lnbmF0dXJlLXZhbHVl", "eyJzdWIi"],
      ["aws secret wJalrXUtnFEMI/K7MDENG/bPxRfiCYzEXAMPLEKEY", "wJalrXUtnFEMI"],
      ["DefaultEndpointsProtocol=https;AccountName=x;AccountKey=Zm9vYmFyYmF6/cXV4cXV1eDEyMzQ1Njc4OTA=;", "Zm9vYmFy"],
      ["https://acct.blob.core.windows.net/c?sv=2022&sig=AbCdEf123%2Bxyz%3D&se=2026", "AbCdEf123"],
      ["curl -u admin:S3cretPass https://x", "S3cretPass"],
      ["mysql -h db -u root -pHunter2xyz shop", "Hunter2xyz"],
      ["git remote add o https://oauth2:glpat-AbCdEfGhIjKlMnOpQrSt@gitlab.com/x", "glpat-AbCd"],
      ["stripe sk_live_51HxAbCdEfGhIjKlMnOpQr", "sk_live_51H"],
      ["hf_AbCdEfGhIjKlMnOpQrStUvWx in env", "hf_AbCd"],
      ["AZURE_OPENAI_KEY=0123456789abcdef0123456789abcdef", "0123456789abcdef"],
      ["$p = ConvertTo-SecureString 'P@ssw0rd!' -AsPlainText", "P@ssw0rd!"],
      ["Authorization: token ghx0123456789", "ghx0123456789"],
    ]
    for (const [input, secret] of leaks) expect(redact(input), input).not.toContain(secret)
    // ordinary words are left alone
    const prose = "The tokenizer drops commas; the author: Jane; secretary role; --verbose on"
    expect(redact(prose)).toBe(prose)
    const path = "C:/Development/Sources/claude_vscode_visualizer/gui/components/NeuralMap3D.tsx"
    expect(redact(path)).toBe(path)
    expect(redact("c--Development-Sources-claude-vscode-visualizer-and-more")).toBe("c--Development-Sources-claude-vscode-visualizer-and-more")
  })
})

describe("sliceRun", () => {
  it("returns the last run by default and a given run by id", () => {
    const lines = sampleSession()
    expect(sliceRun(lines)![0].uuid).toBe("run-b")
    const a = sliceRun(lines, "run-a")!
    expect(a).toHaveLength(2)
    expect(sliceRun(lines, "nope")).toBeUndefined()
  })
})

describe("digestRun + toMarkdown", () => {
  const lines = sampleSession()
  const run = sliceRun(lines)!
  const sub = {
    agentId: "sub1",
    meta: { agentType: "Explore", toolUseId: "t6", description: "Check other callers" },
    lines: [asst("s1", use("st1", "Grep", { pattern: "parseLine(" })), result("st1"), asst("s2", { type: "text", text: "2 callers" }, "end_turn")],
  }
  const d = digestRun("abcdef1234567890", run, [sub])

  it("summarises the run", () => {
    expect(d.prompt).toBe("Fix the failing parser test\nand keep the API stable")
    expect(d.outcome).toBe("Fixed the tokenizer; all tests pass.")
    expect(d.steps).toBe(9)
    expect(d.tokensIn).toBe(100 * 9 + 100 * 2)
    expect(d.model).toBe("claude-opus-5-5")
    expect(d.filesChanged).toEqual(["src/parser.ts"])
    expect(d.filesRead).toEqual(["src/parser.ts"])
    expect(d.commands).toEqual(["API_TOKEN=<redacted> npm test", "git commit -m 'fix parser'"])
  })

  it("groups consecutive calls into phases", () => {
    // The failed edit, the re-read and the retry form one "change" stretch.
    expect(d.phases.map((p) => [p.kind, p.calls.length])).toEqual([
      ["explore", 2],
      ["change", 3],
      ["delegate", 1],
      ["verify", 1],
      ["vcs", 1],
    ])
  })

  it("records pitfalls with the recovery step", () => {
    expect(d.pitfalls).toHaveLength(1)
    expect(d.pitfalls[0].call).toMatchObject({ name: "Edit", target: "src/parser.ts", error: "String to replace not found" })
    expect(d.pitfalls[0].recovery).toMatchObject({ name: "Read" })
  })

  it("includes subagents of this run only", () => {
    expect(d.subagents).toEqual([expect.objectContaining({ id: "sub1", type: "Explore", toolCalls: 1, failed: 0 })])
    const other = digestRun("x", sliceRun(lines, "run-a")!, [sub])
    expect(other.subagents).toHaveLength(0)
  })

  it("renders markdown with every section and no secrets", () => {
    const md = toMarkdown(d)
    for (const h of ["# Run: Fix the failing parser test", "## Prompt", "## Outcome", "## Phases", "## Pitfalls", "## Files", "## Commands", "## Subagents", "## Agent notes"]) {
      expect(md).toContain(h)
    }
    expect(md).toContain("> and keep the API stable")
    expect(md).toContain("1. **Explore** (2 calls")
    expect(md).toContain("- `Edit` `src/parser.ts` failed: String to replace not found → next: `Read` `src/parser.ts`")
    expect(md).toContain("The test fails because the tokenizer drops trailing commas.")
    expect(md).not.toContain("abcd1234secret")
    expect(md.startsWith("---\nsource: Claude Code session abcdef12\n")).toBe(true)
  })

  it("uses the translator for every heading", () => {
    const md = toMarkdown(d, (m, ...a) => `«${m.replace(/\{(\d+)\}/g, (_x, i) => String(a[+i]))}»`)
    expect(md).toContain("## «Phases»")
    expect(md).toContain("**«Explore»**")
  })
})

describe("skills", () => {
  it("lists skills invoked by the agent and by the user, never the injected skill body", () => {
    const run = [
      { type: "user", uuid: "r", cwd: CWD, timestamp: at(), origin: { kind: "human" }, message: { content: "<command-name>/review-pr</command-name><command-args>12</command-args>" } },
      asst("k1", use("s1", "Skill", { skill: "anthropic-skills:docs" })),
      result("s1", { content: "Launching skill: anthropic-skills:docs" }),
      { type: "user", isMeta: true, timestamp: at(), message: { content: [{ type: "text", text: "Base directory for this skill: C:/x\n\nSECRET SKILL BODY" }] } },
      asst("k2", use("s2", "Skill", { skill: "anthropic-skills:docs" })),
      result("s2"),
    ]
    const d = digestRun("s", run)
    expect(d.skills).toEqual([
      { name: "review-pr", by: "user", count: 1, failed: 0 },
      { name: "anthropic-skills:docs", by: "agent", count: 2, failed: 0 },
    ])
    expect(d.phases.map((p) => p.kind)).toEqual(["skill"])
    const md = toMarkdown(d)
    expect(md).toContain("## Skills used")
    expect(md).toContain("- `anthropic-skills:docs`: invoked by the agent 2 times")
    expect(md).toContain("- `review-pr`: invoked by the user")
    expect(md).not.toContain("SECRET SKILL BODY")
  })
})

describe("fixture", () => {
  it("distills the last run of a sanitized real session", () => {
    const dir = path.join(__dirname, "fixtures", "subagents")
    const lines = parseLines(fs.readFileSync(path.join(dir, "session.jsonl"), "utf8"))
    const run = sliceRun(lines)!
    const d = digestRun("fixture", run)
    const md = toMarkdown(d)
    expect(d.calls.length).toBeGreaterThan(0)
    expect(d.phases.length).toBeGreaterThan(0)
    expect(md).toContain("## Phases")
    expect(md).not.toMatch(/C:\\\\Projects\\\\sample\\\\/)
  })
})
