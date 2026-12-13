// A stand-in for the Gemini (and OpenAI) image API during the AI 背景圖 e2e run. No dependencies:
// the still is a real PNG built with node:zlib — a soft dark gradient with one lighter shape, at
// the size each provider returns (Gemini 1K: 1376×768 for 16:9, 768×1376 for 9:16, 1024×1024 for
// 1:1). Start it next to a production server and point the server at it:
//
//   IMAGE_STUB_PORT=3456 node scripts/image-stub.cjs &
//   GEMINI_API_KEY=test AI_BACKGROUND_TEST_BASE_URL=http://127.0.0.1:3456 npx next start -p 3354
//
// (AI_BACKGROUND_TEST_BASE_URL is accepted only on localhost / 127.0.0.1 / ::1.)
//
// IMAGE_STUB_STILL=busy answers a hostile still instead (for scripts/legibility.cjs with a still on
// stage): a photo-like frame with fine high-frequency detail and bright shapes everywhere, the
// lyric zone included — what a real generated image may hold despite the prompt.
//
// Each request takes the next scripted answer, else an image:
//   POST /__stub/queue  ["model-404", "invalid-400", "rate-429", "billing-429", "no-image", "safety", "prompt-blocked", "image"]
//   ("safety": the image was refused; "prompt-blocked": the description was refused, Gemini's
//   promptFeedback.blockReason / OpenAI's input-stage moderation_blocked)
//   GET  /__stub/log    the requests seen: { path, model, aspectRatio, imageSize, thinking, key, prompt }
//   POST /__stub/reset  clears the queue and the log
// The same functions are exported for scripts/e2e-ai-background.cjs, which runs the stub in-process.
const http = require("node:http");
const zlib = require("node:zlib");

// ---------------------------------------------------------------------------
// PNG
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** A soft dark gradient (deep blue-violet to near black) with one lighter, blurred disc in the upper left third. */
function stillPng(width, height) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  const cx = width * 0.28;
  const cy = height * 0.3;
  const radius = Math.min(width, height) * 0.22;
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1);
    raw[row] = 0;
    const v = y / (height - 1);
    for (let x = 0; x < width; x++) {
      const d = Math.hypot(x - cx, y - cy) / radius;
      const glow = Math.max(0, 1 - d * d) ** 1.5;
      const base = 10 + 14 * (1 - v);
      const i = row + 1 + x * 3;
      raw[i] = Math.min(255, Math.round(base * 0.7 + glow * 150));
      raw[i + 1] = Math.min(255, Math.round(base * 0.5 + glow * 120));
      raw[i + 2] = Math.min(255, Math.round(base * 1.4 + glow * 170));
    }
  }
  return png(width, height, raw);
}

function png(width, height, raw) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 6 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/**
 * A hostile still: mid-grey ground with per-pixel noise and fine stripes (high-frequency detail),
 * many near-white discs and bright bars spread over the whole frame, the centre and the lower third
 * included. Deterministic.
 */
function busyPng(width, height) {
  let seed = 0x9e3779b9;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const discs = [];
  for (let i = 0; i < 90; i++) {
    discs.push({ x: rand() * width, y: rand() * height, r: (0.01 + rand() * 0.06) * Math.min(width, height), hue: rand() });
  }
  const bars = [];
  for (let i = 0; i < 14; i++) bars.push({ y: rand() * height, h: 2 + rand() * 10, x0: rand() * width * 0.5, x1: width * (0.5 + rand() * 0.5) });
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x++) {
      const noise = (rand() - 0.5) * 120;
      const stripes = 45 * Math.sin(x * 1.3) * Math.sin(y * 0.9);
      let r = 90 + 40 * Math.sin(x / 97 + y / 61) + noise + stripes;
      let g = 80 + 40 * Math.sin(x / 71 - y / 83) + noise + stripes;
      let b = 100 + 40 * Math.cos(x / 53 + y / 89) + noise + stripes;
      for (const d of discs) {
        const dx = x - d.x;
        const dy = y - d.y;
        if (dx * dx + dy * dy < d.r * d.r) {
          r = 225 + 30 * d.hue;
          g = 235;
          b = 255 - 30 * d.hue;
        }
      }
      for (const bar of bars) if (y >= bar.y && y < bar.y + bar.h && x >= bar.x0 && x < bar.x1) r = g = b = 255;
      const i = row + 1 + x * 3;
      raw[i] = Math.max(0, Math.min(255, Math.round(r)));
      raw[i + 1] = Math.max(0, Math.min(255, Math.round(g)));
      raw[i + 2] = Math.max(0, Math.min(255, Math.round(b)));
    }
  }
  return png(width, height, raw);
}

const SIZES = { "16:9": [1376, 768], "9:16": [768, 1376], "1:1": [1024, 1024] };
const OPENAI_SIZES = { "1536x864": "16:9", "864x1536": "9:16", "1024x1024": "1:1" };
const STILLS = { soft: stillPng, busy: busyPng };
const cache = new Map();
function stillFor(aspect, kind = "soft") {
  const key = SIZES[aspect] ? aspect : "16:9";
  const make = STILLS[kind] || stillPng;
  const id = `${kind}:${key}`;
  if (!cache.has(id)) cache.set(id, make(...SIZES[key]));
  return cache.get(id);
}

// ---------------------------------------------------------------------------
// the server
// ---------------------------------------------------------------------------

/** `still`: "soft" (default, a dark gradient with one disc) or "busy" (busyPng). */
function createImageStub({ still = "soft" } = {}) {
  const queue = [];
  const log = [];

  function send(res, status, body, headers = {}) {
    res.writeHead(status, { "content-type": "application/json", ...headers });
    res.end(typeof body === "string" ? body : JSON.stringify(body));
  }

  function geminiError(res, status, code, message, details = []) {
    send(res, status, { error: { code: status, message, status: code, details } });
  }

  function answer(res, kind, provider, aspect, model) {
    const png = stillFor(aspect, still);
    if (provider === "openai") {
      if (kind === "model-404") return send(res, 404, { error: { message: `The model \`${model}\` does not exist`, type: "invalid_request_error", param: null, code: "model_not_found" } });
      if (kind === "invalid-400") return send(res, 400, { error: { message: "Invalid size", type: "invalid_request_error", param: "size", code: "invalid_value" } });
      if (kind === "rate-429") return send(res, 429, { error: { message: "Rate limit reached", type: "requests", param: null, code: "rate_limit_exceeded" } }, { "retry-after": "0" });
      if (kind === "billing-429") return send(res, 429, { error: { message: "You exceeded your current quota", type: "insufficient_quota", param: null, code: "insufficient_quota" } });
      if (kind === "no-image" || kind === "safety") return send(res, 200, { created: 1, data: [] });
      if (kind === "prompt-blocked") {
        return send(res, 400, { error: { message: "Your request was rejected by the safety system.", type: "image_generation_user_error", param: null, code: "moderation_blocked", moderation_details: { moderation_stage: "input", categories: ["violence"] } } });
      }
      return send(res, 200, { created: 1, data: [{ b64_json: png.toString("base64") }] });
    }
    if (kind === "model-404") return geminiError(res, 404, "NOT_FOUND", `models/${model} is not found for API version v1beta, or is not supported for generateContent.`);
    if (kind === "invalid-400") return geminiError(res, 400, "INVALID_ARGUMENT", "Request contains an invalid argument.");
    if (kind === "rate-429") {
      res.setHeader("retry-after", "0");
      return geminiError(res, 429, "RESOURCE_EXHAUSTED", "Resource has been exhausted (e.g. check quota).");
    }
    if (kind === "billing-429") {
      return geminiError(res, 429, "RESOURCE_EXHAUSTED", "Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 0", [
        { "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier", quotaValue: "0" }] },
      ]);
    }
    if (kind === "no-image") return send(res, 200, { candidates: [{ content: { role: "model", parts: [{ text: "I could not make that image." }] }, finishReason: "STOP" }] });
    if (kind === "safety") return send(res, 200, { candidates: [{ finishReason: "IMAGE_SAFETY" }] });
    if (kind === "prompt-blocked") return send(res, 200, { promptFeedback: { blockReason: "SAFETY" }, usageMetadata: { promptTokenCount: 200 } });
    return send(res, 200, {
      candidates: [{ content: { role: "model", parts: [{ inlineData: { mimeType: "image/png", data: png.toString("base64") } }] }, finishReason: "STOP" }],
      usageMetadata: { promptTokenCount: 200, candidatesTokenCount: 1120 },
    });
  }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      if (url.pathname === "/__stub/queue" && req.method === "POST") {
        const items = JSON.parse(text || "[]");
        queue.push(...(Array.isArray(items) ? items : [items]));
        return send(res, 200, { queued: queue.length });
      }
      if (url.pathname === "/__stub/reset" && req.method === "POST") {
        queue.length = 0;
        log.length = 0;
        return send(res, 200, { ok: true });
      }
      if (url.pathname === "/__stub/log") return send(res, 200, log);

      const gemini = url.pathname.match(/^\/v1beta\/models\/([^/:]+):generateContent$/);
      const openai = url.pathname === "/v1/images/generations";
      if (req.method !== "POST" || (!gemini && !openai)) return send(res, 404, { error: { code: 404, message: "unknown path", status: "NOT_FOUND" } });
      let body = {};
      try {
        body = JSON.parse(text);
      } catch {
        return geminiError(res, 400, "INVALID_ARGUMENT", "Invalid JSON payload received.");
      }
      const provider = gemini ? "gemini" : "openai";
      const model = gemini ? decodeURIComponent(gemini[1]) : body.model;
      const config = body.generationConfig || {};
      const aspect = gemini ? config.imageConfig?.aspectRatio : OPENAI_SIZES[body.size];
      const key = gemini ? req.headers["x-goog-api-key"] : (req.headers.authorization || "").replace(/^Bearer /, "");
      log.push({
        path: url.pathname,
        provider,
        model,
        aspectRatio: aspect || null,
        imageSize: config.imageConfig?.imageSize ?? null,
        thinking: config.thinkingConfig?.thinkingLevel ?? null,
        // whether a key came in a header (never its value)
        key: typeof key === "string" && key.length > 0,
        keyInUrl: /key=/i.test(url.search),
        prompt: gemini ? (body.contents?.[0]?.parts ?? []).find((p) => typeof p?.text === "string")?.text ?? "" : body.prompt ?? "",
        // round 32: the reference pictures a Gemini request carried (media types and sizes, never the bytes)
        references: gemini
          ? (body.contents?.[0]?.parts ?? [])
              .map((p) => p?.inline_data ?? p?.inlineData)
              .filter(Boolean)
              .map((d) => ({ type: d.mime_type ?? d.mimeType ?? null, bytes: Buffer.from(String(d.data ?? ""), "base64").length }))
          : [],
      });
      answer(res, queue.shift() || "image", provider, aspect, model);
    });
  });

  return {
    server,
    queue: (...items) => queue.push(...items),
    log: () => log.slice(),
    reset: () => {
      queue.length = 0;
      log.length = 0;
    },
    stillFor: (aspect) => stillFor(aspect, still),
    listen: (port) => new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, "127.0.0.1", () => resolve(server));
    }),
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

module.exports = { createImageStub, stillPng, busyPng, stillFor, crc32 };

if (require.main === module) {
  const port = Number(process.env.IMAGE_STUB_PORT || 3456);
  const still = process.env.IMAGE_STUB_STILL === "busy" ? "busy" : "soft";
  createImageStub({ still })
    .listen(port)
    .then(() => console.log(`image stub (${still} still) on http://127.0.0.1:${port} (Gemini /v1beta/models/<id>:generateContent, OpenAI /v1/images/generations)`));
}
