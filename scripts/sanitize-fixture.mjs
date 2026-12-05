// Copy a Claude Code session log (and its subagent logs) into test/fixtures
// with all conversation content removed. Only the structure the reducer needs
// is kept: line types, ids, timestamps, usage, tool names, error flags.
//
//   node scripts/sanitize-fixture.mjs <session.jsonl> <fixture-name>
import fs from "node:fs"
import path from "node:path"

const [src, name] = process.argv.slice(2)
if (!src || !name) {
  console.error("usage: node scripts/sanitize-fixture.mjs <session.jsonl> <fixture-name>")
  process.exit(1)
}

const KEEP_TYPES = new Set(["user", "assistant", "system", "ai-title"])
// Prefixes the reducer looks at; the rest of the text is replaced.
const PREFIXES = [/^\[Request interrupted by user[^\]]*\]/, /^<command-name>[^<]*<\/command-name>/, /^<(ide_opened_file|ide_selection|task-notification|local-command-stdout|local-command-caveat|system-reminder)>/]

const redact = (s) => {
  if (typeof s !== "string") return s
  for (const re of PREFIXES) {
    const m = re.exec(s)
    if (m) return m[0] + " redacted"
  }
  return s.length ? `redacted text (${s.length} chars)` : ""
}
const redactInput = (input) => {
  if (!input || typeof input !== "object") return input
  const out = {}
  for (const [k, v] of Object.entries(input)) {
    if (k === "subagent_type") out[k] = v
    else if (k === "file_path" || k === "path") out[k] = "C:/redacted/dir/file.txt"
    else if (typeof v === "string") out[k] = `redacted ${k}`
    else if (typeof v === "number" || typeof v === "boolean") out[k] = v
    else out[k] = "redacted"
  }
  return out
}
const pickUsage = (u) =>
  u && {
    input_tokens: u.input_tokens,
    cache_creation_input_tokens: u.cache_creation_input_tokens,
    cache_read_input_tokens: u.cache_read_input_tokens,
    output_tokens: u.output_tokens,
    ...(u.output_tokens_details ? { output_tokens_details: { thinking_tokens: u.output_tokens_details.thinking_tokens } } : {}),
  }

function sanitizeLine(o) {
  if (!KEEP_TYPES.has(o.type)) return { type: o.type, timestamp: o.timestamp } // unknown types stay, empty
  const base = {
    type: o.type,
    uuid: o.uuid,
    parentUuid: o.parentUuid,
    timestamp: o.timestamp,
    sessionId: "00000000-0000-4000-8000-000000000000",
    cwd: "C:\\Projects\\sample",
    isSidechain: o.isSidechain,
    entrypoint: o.entrypoint,
    version: o.version,
  }
  if (o.type === "ai-title") return { type: o.type, aiTitle: "Sample session title", sessionId: base.sessionId }
  if (o.type === "system") return { ...base, subtype: o.subtype, content: o.subtype === "api_error" ? "redacted error" : undefined }
  if (o.type === "user") {
    const c = o.message?.content
    const content =
      typeof c === "string"
        ? redact(c)
        : (c ?? []).map((b) =>
            b.type === "text"
              ? { type: "text", text: redact(b.text) }
              : b.type === "tool_result"
                ? { type: "tool_result", tool_use_id: b.tool_use_id, is_error: b.is_error, content: "redacted tool output" }
                : { type: b.type },
          )
    const tur = o.toolUseResult && typeof o.toolUseResult === "object" && o.toolUseResult.agentId ? { agentId: o.toolUseResult.agentId } : undefined
    return { ...base, isMeta: o.isMeta, origin: o.origin ? { kind: o.origin.kind } : undefined, message: { role: "user", content }, toolUseResult: tur }
  }
  // assistant
  const m = o.message ?? {}
  return {
    ...base,
    thinkingDurationMs: o.thinkingDurationMs,
    message: {
      id: m.id,
      model: m.model,
      role: "assistant",
      stop_reason: m.stop_reason,
      usage: pickUsage(m.usage),
      content: (m.content ?? []).map((b) =>
        b.type === "tool_use"
          ? { type: "tool_use", id: b.id, name: b.name, input: redactInput(b.input) }
          : b.type === "text"
            ? { type: "text", text: redact(b.text) }
            : b.type === "thinking"
              ? { type: "thinking", thinking: "" }
              : { type: b.type },
      ),
    },
  }
}

function sanitizeFile(from, to) {
  const out = []
  for (const l of fs.readFileSync(from, "utf8").split(/\r?\n/)) {
    if (!l.trim()) continue
    try {
      out.push(JSON.stringify(sanitizeLine(JSON.parse(l))))
    } catch {}
  }
  fs.mkdirSync(path.dirname(to), { recursive: true })
  fs.writeFileSync(to, out.join("\n") + "\n")
  return out.length
}

const outDir = path.resolve("test/fixtures", name)
fs.rmSync(outDir, { recursive: true, force: true })
console.log("main:", sanitizeFile(src, path.join(outDir, "session.jsonl")), "lines")
const subDir = path.join(src.replace(/\.jsonl$/, ""), "subagents")
if (fs.existsSync(subDir)) {
  for (const f of fs.readdirSync(subDir)) {
    const p = path.join(subDir, f)
    if (f.endsWith(".jsonl")) console.log(f, sanitizeFile(p, path.join(outDir, "subagents", f)), "lines")
    else if (f.endsWith(".meta.json")) {
      const m = JSON.parse(fs.readFileSync(p, "utf8"))
      const keep = { agentType: m.agentType, description: "redacted description", toolUseId: m.toolUseId, model: m.model, spawnDepth: m.spawnDepth, finished: m.finished }
      fs.writeFileSync(path.join(outDir, "subagents", f), JSON.stringify(keep) + "\n")
    }
  }
}
