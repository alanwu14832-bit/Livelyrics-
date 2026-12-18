// A stand-in for the Anthropic Messages API, for end-to-end checks that must not call the real one.
// Point the server at it with ANTHROPIC_BASE_URL (and any ANTHROPIC_API_KEY):
//
//   CLAUDE_STUB_PORT=3457 node scripts/claude-stub.cjs &
//   ANTHROPIC_API_KEY=test ANTHROPIC_BASE_URL=http://127.0.0.1:3457 npx next start -p 3360
//
// or in-process: const { createClaudeStub } = require("./claude-stub.cjs").
//
// It answers POST /v1/messages (streamed as server-sent events, or as JSON) with the next queued
// answer, else with `fallback` (a JSON text the caller sets). What it saw is kept in `log()`: per
// request the model, whether a key came in a header, the image blocks (media type, bytes, the JPEG's
// width and height), the text blocks before the last one (the labels) and the prompt.
//
//   stub.queue({ text: "…" })        the assistant's text (a JSON string for structured outputs)
//   stub.queue({ refusal: true })     stop_reason "refusal"
//   stub.queue({ status: 400 })       an API error (not retried by the SDK)
//   stub.queue({ text, delayMs: 1500 }) any of the above, answered after a pause (to watch a page wait)
const http = require("node:http");

/** Width and height of a JPEG (its SOF0–SOF2 segment), or null. */
function jpegSize(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) return null;
    const marker = buf[i + 1];
    const length = buf.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xc2) return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    i += 2 + length;
  }
  return null;
}

function sse(message) {
  const events = [{ type: "message_start", message: { ...message, content: [], stop_reason: null, stop_details: null } }];
  message.content.forEach((block, index) => {
    events.push({ type: "content_block_start", index, content_block: { type: "text", text: "", citations: null } });
    events.push({ type: "content_block_delta", index, delta: { type: "text_delta", text: block.text } });
    events.push({ type: "content_block_stop", index });
  });
  events.push({ type: "message_delta", delta: { stop_reason: message.stop_reason, stop_sequence: null, stop_details: message.stop_details, container: null }, usage: { output_tokens: message.usage.output_tokens } });
  events.push({ type: "message_stop" });
  return events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
}

function createClaudeStub({ fallback = "{}" } = {}) {
  const queue = [];
  const log = [];
  let seq = 0;
  let fallbackText = fallback;

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (req.method !== "POST" || url.pathname !== "/v1/messages") {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ type: "error", error: { type: "not_found_error", message: "claude stub: only POST /v1/messages" } }));
      return;
    }
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      let body = {};
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        /* recorded as an empty request */
      }
      const content = Array.isArray(body.messages) ? body.messages.flatMap((m) => (Array.isArray(m.content) ? m.content : [{ type: "text", text: String(m.content ?? "") }])) : [];
      const texts = content.filter((b) => b && b.type === "text").map((b) => String(b.text ?? ""));
      const images = content
        .filter((b) => b && b.type === "image" && b.source && b.source.type === "base64")
        .map((b) => {
          const bytes = Buffer.from(String(b.source.data ?? ""), "base64");
          return { mediaType: b.source.media_type, bytes: bytes.length, size: jpegSize(bytes), data: bytes };
        });
      log.push({
        model: body.model,
        key: typeof req.headers["x-api-key"] === "string" && req.headers["x-api-key"].length > 0,
        keyInUrl: /key=|api[-_]?key/i.test(req.url),
        stream: body.stream === true,
        system: Array.isArray(body.system) ? body.system.map((b) => b.text).join("\n") : String(body.system ?? ""),
        images,
        labels: texts.slice(0, -1),
        prompt: texts[texts.length - 1] ?? "",
        structured: !!(body.output_config && body.output_config.format),
      });
      const next = queue.shift() ?? { text: fallbackText };
      if (next.delayMs > 0) setTimeout(() => answer(res, body, next), next.delayMs);
      else answer(res, body, next);
    });
  });

  /** Send the scripted answer `next` for the request `body`. */
  function answer(res, body, next) {
    if (next.status) {
      res.writeHead(next.status, { "content-type": "application/json" });
      res.end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: next.message ?? "claude stub: scripted error" } }));
      return;
    }
    const message = {
      id: `msg_stub_${++seq}`,
      type: "message",
      role: "assistant",
      model: next.model ?? "claude-stub",
      content: next.refusal ? [] : [{ type: "text", text: next.text ?? "{}", citations: null }],
      stop_reason: next.refusal ? "refusal" : "end_turn",
      stop_sequence: null,
      stop_details: next.refusal ? { type: "refusal", category: null, explanation: "scripted refusal" } : null,
      usage: { input_tokens: 1200, output_tokens: 300, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    };
    if (body.stream === true) {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      res.end(sse(message));
    } else {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(message));
    }
  }

  return {
    listen: (port) => new Promise((resolve, reject) => server.once("error", reject).listen(port, "127.0.0.1", resolve)),
    close: () => new Promise((resolve) => server.close(resolve)),
    queue: (...answers) => queue.push(...answers),
    setFallback: (text) => {
      fallbackText = text;
    },
    log: () => log,
    pending: () => queue.length,
  };
}

module.exports = { createClaudeStub, jpegSize };

if (require.main === module) {
  const port = Number(process.env.CLAUDE_STUB_PORT || 3457);
  createClaudeStub({ fallback: JSON.stringify({ seen: "（替身）", verdict: "keep", notes: "替身：畫面成立。", program: null }) })
    .listen(port)
    .then(() => console.log(`claude stub on http://127.0.0.1:${port} (POST /v1/messages)`));
}
