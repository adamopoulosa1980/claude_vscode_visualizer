import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterAll, describe, expect, it } from "vitest"
import { buildPrompt, chatCompletion, claudeArgs, findClaudeCli, GeneralizeError, parseEndpoint, plainDetail, runClaude, stripFences } from "../src/generalize"

describe("parseEndpoint", () => {
  it("accepts HTTPS and normalizes the base URL", () => {
    expect(parseEndpoint("https://atlas.assert.gr/v1/")).toEqual({ base: "https://atlas.assert.gr/v1", host: "atlas.assert.gr", local: false })
    expect(parseEndpoint("https://host/v1?x=1#y").base).toBe("https://host/v1")
  })
  it("allows plain HTTP only for localhost", () => {
    expect(parseEndpoint("http://localhost:11434/v1").local).toBe(true)
    expect(parseEndpoint("http://127.0.0.1:1234/v1").local).toBe(true)
    expect(() => parseEndpoint("http://example.com/v1")).toThrow("insecure-url")
    expect(() => parseEndpoint("ftp://example.com")).toThrow("insecure-url")
  })
  it("rejects credentials in the URL and garbage", () => {
    expect(() => parseEndpoint("https://user:pw@host/v1")).toThrow("credentials-in-url")
    expect(() => parseEndpoint("not a url")).toThrow("invalid-url")
  })
})

describe("prompt", () => {
  it("puts the instructions and the skeleton in the user message", () => {
    const p = buildPrompt("# Run: x")
    expect(p.user).toContain("## Pitfalls")
    expect(p.user).toContain("<run-skeleton>\n# Run: x\n</run-skeleton>")
    expect(p.system.length).toBeLessThan(200)
  })
  it("strips a fence around the whole answer only", () => {
    expect(stripFences("```markdown\n# Plan\n```")).toBe("# Plan\n")
    expect(stripFences("# Plan\n\n```sh\nnpm test\n```")).toBe("# Plan\n\n```sh\nnpm test\n```\n")
  })
})

type Call = { url: string; init: RequestInit }
const fakeFetch = (status: number, body: unknown, calls: Call[] = []) =>
  (async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status })
  }) as unknown as typeof fetch

describe("chatCompletion", () => {
  const base = { baseUrl: "https://atlas.assert.gr/v1", model: "atlas-fast", apiKey: "k-123", system: "S", user: "U" }

  it("posts an OpenAI chat request with the key and no redirects", async () => {
    const calls: Call[] = []
    const out = await chatCompletion({ ...base, fetchImpl: fakeFetch(200, { choices: [{ message: { content: "```md\n# Plan\n```" } }] }, calls) })
    expect(out).toBe("# Plan\n")
    expect(calls[0].url).toBe("https://atlas.assert.gr/v1/chat/completions")
    expect(calls[0].init.redirect).toBe("error")
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe("Bearer k-123")
    const body = JSON.parse(calls[0].init.body as string)
    expect(body).toMatchObject({ model: "atlas-fast", messages: [{ role: "system", content: "S" }, { role: "user", content: "U" }] })
  })

  it("sends no Authorization header without a key", async () => {
    const calls: Call[] = []
    await chatCompletion({ ...base, baseUrl: "http://localhost:11434/v1", apiKey: undefined, fetchImpl: fakeFetch(200, { choices: [{ message: { content: "ok" } }] }, calls) })
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBeUndefined()
  })

  it("maps HTTP and format errors", async () => {
    await expect(chatCompletion({ ...base, fetchImpl: fakeFetch(401, { error: "bad key" }) })).rejects.toMatchObject({ code: "http-401" })
    await expect(chatCompletion({ ...base, fetchImpl: fakeFetch(200, "not json") })).rejects.toMatchObject({ code: "bad-response" })
    await expect(chatCompletion({ ...base, fetchImpl: fakeFetch(200, { choices: [] }) })).rejects.toMatchObject({ code: "bad-response" })
    await expect(chatCompletion({ ...base, model: " " })).rejects.toMatchObject({ code: "no-model" })
    await expect(chatCompletion({ ...base, baseUrl: "http://evil.example/v1" })).rejects.toBeInstanceOf(GeneralizeError)
  })

  it("refuses oversized answers, declared or streamed", async () => {
    const big = (async () => new Response("x", { status: 200, headers: { "content-length": String(10 * 1024 * 1024) } })) as unknown as typeof fetch
    await expect(chatCompletion({ ...base, fetchImpl: big })).rejects.toMatchObject({ code: "response-too-large" })
    const stream = (async () => {
      const chunk = new Uint8Array(512 * 1024)
      let n = 0
      const body = new ReadableStream({ pull(c) { n++ < 10 ? c.enqueue(chunk) : c.close() } })
      return new Response(body, { status: 200 })
    }) as unknown as typeof fetch
    await expect(chatCompletion({ ...base, fetchImpl: stream })).rejects.toMatchObject({ code: "response-too-large" })
  })

  it("never puts raw fetch error text (which may echo headers) in the error", async () => {
    const boom = (async () => { throw new TypeError("\"Bearer k-123\" is an invalid header value") }) as unknown as typeof fetch
    const err = await chatCompletion({ ...base, fetchImpl: boom }).catch((e) => e)
    expect(err.code).toBe("network")
    expect(String(err.message)).not.toContain("k-123")
  })

  it("reports cancellation", async () => {
    const ac = new AbortController()
    const hang = ((_u: string, init: RequestInit) =>
      new Promise((_res, rej) => init.signal!.addEventListener("abort", () => rej(new Error("aborted"))))) as unknown as typeof fetch
    const p = chatCompletion({ ...base, fetchImpl: hang, signal: ac.signal })
    ac.abort()
    await expect(p).rejects.toMatchObject({ code: "cancelled" })
  })
})

describe("claude CLI", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aviz-cli-"))
  afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }))

  it("runs without tools, MCP, project settings or session persistence", () => {
    const a = claudeArgs("haiku")
    expect(a).toEqual(expect.arrayContaining(["-p", "--no-session-persistence", "--strict-mcp-config"]))
    expect(a[a.indexOf("--tools") + 1]).toBe("")
    expect(a[a.indexOf("--setting-sources") + 1]).toBe("user")
    expect(a.slice(-2)).toEqual(["--model", "haiku"])
    expect(claudeArgs()).not.toContain("--model")
    expect(() => claudeArgs("haiku & calc")).toThrow("invalid-model")
  })

  it("refuses a relative or missing CLI path", async () => {
    await expect(runClaude({ cliPath: "claude", system: "s", user: "u" })).rejects.toMatchObject({ code: "cli-not-found" })
    await expect(runClaude({ cliPath: "", system: "s", user: "u" })).rejects.toMatchObject({ code: "cli-not-found" })
  })

  it("finds the binary bundled with the newest Claude Code extension", () => {
    const ext = path.join(tmp, ".vscode", "extensions")
    for (const v of ["2.1.9", "2.1.336", "2.1.40"]) {
      const dir = path.join(ext, `anthropic.claude-code-${v}-win32-x64`, "resources", "native-binary")
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(path.join(dir, "claude.exe"), "")
    }
    expect(findClaudeCli(tmp, "win32")).toContain("anthropic.claude-code-2.1.336-win32-x64")
    expect(findClaudeCli(path.join(tmp, "nowhere"), "win32", "")).toBe("")
    // PATH entries are resolved to absolute paths; relative entries are ignored
    const bin = path.join(tmp, "bin")
    fs.mkdirSync(bin)
    fs.writeFileSync(path.join(bin, "claude.cmd"), "")
    expect(findClaudeCli(path.join(tmp, "nowhere"), "win32", ["relative", bin].join(path.delimiter))).toBe(path.join(bin, "claude.cmd"))
  })
})
