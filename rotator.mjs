// Zero-dependency API-key rotating reverse proxy for ClipForge.
// /<name>/<path>  ->  ROTATE_<NAME>_UPSTREAM/<path>, with a real key from ROTATE_<NAME>_KEYS.
import http from "node:http";

const PORT = Number(process.env.ROTATOR_PORT || 8787);
const COOLDOWN = Number(process.env.ROTATE_COOLDOWN_SEC || 60) * 1000;
const RETRY_STATUS = new Set([401, 402, 403, 408, 429, 500, 502, 503, 504]);
const HOP = new Set(["host", "connection", "content-length", "transfer-encoding", "keep-alive", "accept-encoding"]);

const routes = {};
for (const [k, v] of Object.entries(process.env)) {
  const m = k.match(/^ROTATE_(.+)_UPSTREAM$/);
  if (!m) continue;
  const keys = (process.env[`ROTATE_${m[1]}_KEYS`] || "").split(/[,\n]/).map((s) => s.trim()).filter(Boolean);
  if (!keys.length) continue;
  routes[m[1].toLowerCase()] = { upstream: v.replace(/\/+$/, ""), keys, next: 0, restUntil: keys.map(() => 0) };
}
const sticky = new Map(); // job id -> { route, idx, t }
const mask = (s) => s.slice(0, 4) + "…" + s.slice(-4);

function pickOrder(r) {
  const now = Date.now(), order = [];
  for (let i = 0; i < r.keys.length; i++) order.push((r.next + i) % r.keys.length);
  r.next = (r.next + 1) % r.keys.length;
  const fresh = order.filter((i) => r.restUntil[i] <= now);
  const rested = order.filter((i) => r.restUntil[i] > now).sort((a, b) => r.restUntil[a] - r.restUntil[b]);
  return [...fresh, ...rested];
}

function withKey(headers, url, key) {
  const h = { ...headers };
  const auth = h["authorization"];
  if (auth) { const sp = auth.indexOf(" "); h["authorization"] = (sp > 0 ? auth.slice(0, sp + 1) : "Bearer ") + key; }
  else if (!h["x-api-key"] && !h["x-goog-api-key"] && !url.searchParams.has("key")) h["authorization"] = "Bearer " + key;
  if (h["x-api-key"]) h["x-api-key"] = key;
  if (h["x-goog-api-key"]) h["x-goog-api-key"] = key;
  if (url.searchParams.has("key")) url.searchParams.set("key", key);
  return h;
}

function harvestIds(text, name, idx) {
  try {
    const walk = (o, d) => {
      if (!o || typeof o !== "object" || d > 4) return;
      for (const [k, v] of Object.entries(o)) {
        if (typeof v === "string" && /(^|_)(id|request_id|task_id|job_id|prediction_id|generation_id)$/i.test(k) && v.length >= 8) sticky.set(v, { route: name, idx, t: Date.now() });
        else if (typeof v === "object") walk(v, d + 1);
      }
    };
    walk(JSON.parse(text), 0);
  } catch {}
  if (sticky.size > 5000) for (const [k, v] of sticky) if (Date.now() - v.t > 864e5) sticky.delete(k);
}


import { spawn } from "node:child_process";
function ffmpegToMp3(bufs) {
  return new Promise((ok, bad) => {
    const args = [];
    bufs.forEach(() => args.push("-i", "pipe:0"));
    // concat via filter when several parts: write them sequentially to one wav stream is unsafe, so convert each then join
    const p = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-f", "wav", "-i", "pipe:0", "-f", "mp3", "-b:a", "128k", "pipe:1"]);
    const out = []; p.stdout.on("data", (d) => out.push(d)); p.on("error", bad);
    p.on("close", (c) => c === 0 ? ok(Buffer.concat(out)) : bad(new Error("ffmpeg exit " + c)));
    p.stdin.end(bufs[0]);
  });
}
function splitText(t, max = 180) {
  const parts = []; let cur = "";
  for (const w of t.split(/(?<=[.!?،؟!\n])\s+|\s+/)) {
    if ((cur + " " + w).trim().length > max && cur) { parts.push(cur.trim()); cur = w; } else cur = (cur + " " + w).trim();
  }
  if (cur) parts.push(cur.trim());
  return parts.length ? parts : [t];
}
async function groqSpeech(r, path, body, res) {
  const j = JSON.parse(body.toString() || "{}");
  const parts = splitText(String(j.input || ""));
  const mp3s = [];
  for (const part of parts) {
    let done = null, lastErr = "";
    for (const idx of pickOrder(r)) {
      const url = new URL(r.upstream + path);
      const headers = withKey({ "content-type": "application/json" }, url, r.keys[idx]);
      const up = await fetch(url, { method: "POST", headers, body: JSON.stringify({ model: j.model, voice: j.voice, input: part, response_format: "wav" }) });
      if (up.ok) { done = Buffer.from(await up.arrayBuffer()); break; }
      lastErr = `${up.status} ${await up.text().catch(() => "")}`;
      if (RETRY_STATUS.has(up.status)) { r.restUntil[idx] = Date.now() + COOLDOWN; continue; }
      break;
    }
    if (!done) { res.statusCode = 502; return res.end("groq tts failed: " + lastErr); }
    mp3s.push(await ffmpegToMp3([done]));
  }
  res.statusCode = 200; res.setHeader("content-type", "audio/mpeg");
  return res.end(Buffer.concat(mp3s));
}

http.createServer(async (req, res) => {
  const [, name, ...rest] = req.url.split("/");
  if (req.url === "/" || req.url === "/health") {
    res.setHeader("content-type", "application/json");
    return res.end(JSON.stringify(Object.fromEntries(Object.entries(routes).map(([n, r]) => [n, { upstream: r.upstream, keys: r.keys.length, resting: r.restUntil.filter((t) => t > Date.now()).length }]))));
  }
  const r = routes[name?.toLowerCase()];
  if (!r) { res.statusCode = 404; return res.end(`unknown route "${name}". Configured: ${Object.keys(routes).join(", ") || "none"}`); }
  const body = await new Promise((ok) => { const c = []; req.on("data", (d) => c.push(d)); req.on("end", () => ok(Buffer.concat(c))); });
  const path = "/" + rest.join("/");
  if (req.method === "POST" && /\/audio\/speech$/.test(path) && /groq\.com/.test(r.upstream)) {
    try { return await groqSpeech(r, path, body, res); } catch (e) { res.statusCode = 502; return res.end("tts error: " + e.message); }
  }
  let order = pickOrder(r);
  for (const [id, s] of sticky) if (s.route === name && path.includes(id)) { order = [s.idx, ...order.filter((i) => i !== s.idx)]; break; }

  let last;
  for (const idx of order) {
    const url = new URL(r.upstream + path);
    const headers = withKey(Object.fromEntries(Object.entries(req.headers).filter(([k]) => !HOP.has(k))), url, r.keys[idx]);
    try {
      const up = await fetch(url, { method: req.method, headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : body, redirect: "follow" });
      const hasFb = !!process.env[`ROTATE_${name.toUpperCase()}_FALLBACK`] && /chat\/completions/.test(path) && !req.headers["x-rotator-fallback"];
      if (RETRY_STATUS.has(up.status) && (idx !== order[order.length - 1] || hasFb)) {
        r.restUntil[idx] = Date.now() + (up.status === 401 || up.status === 402 ? COOLDOWN * 30 : COOLDOWN);
        console.log(`[rotator] ${name} key ${mask(r.keys[idx])} -> ${up.status}, trying next`);
        last = up; continue;
      }
      const ct = up.headers.get("content-type") || "";
      res.statusCode = up.status;
      up.headers.forEach((v, k) => { if (!HOP.has(k) && k !== "content-encoding") res.setHeader(k, v); });
      if (ct.includes("json")) { const t = await up.text(); if (up.ok) harvestIds(t, name, idx); return res.end(t); }
      if (!up.body) return res.end();
      for await (const chunk of up.body) res.write(chunk);
      return res.end();
    } catch (e) { console.log(`[rotator] ${name} key ${mask(r.keys[idx])} network error: ${e.message}`); last = e; }
  }
  // Fallback chain on rate limits: ROTATE_<NAME>_FALLBACK="zai:glm-4.5-flash,openrouter:openai/gpt-oss-120b:free"
  const fb = process.env[`ROTATE_${name.toUpperCase()}_FALLBACK`];
  if (fb && /chat\/completions/.test(path) && (!last?.status || [429, 413, 500, 502, 503].includes(last.status)) && !req.headers["x-rotator-fallback"]) {
    for (const hop of fb.split(",").map((x) => x.trim()).filter(Boolean)) {
      const i = hop.indexOf(":"); const route = hop.slice(0, i); const model = hop.slice(i + 1);
      try {
        const j = JSON.parse(body.toString() || "{}"); j.model = model;
        const up = await fetch(`http://127.0.0.1:${PORT}/${route}${path}`, { method: "POST", headers: { "content-type": "application/json", "x-rotator-fallback": "1" }, body: JSON.stringify(j) });
        if (!up.ok) { console.log(`[rotator] fallback ${route}:${model} -> ${up.status}`); continue; }
        console.log(`[rotator] ${name} rate-limited, served by ${route}:${model}`);
        res.statusCode = up.status; res.setHeader("content-type", up.headers.get("content-type") || "application/json");
        if (!up.body) return res.end();
        for await (const chunk of up.body) res.write(chunk);
        return res.end();
      } catch (e) { console.log(`[rotator] fallback ${hop} error ${e.message}`); }
    }
  }
  res.statusCode = last?.status || 502;
  res.end(last?.status ? await last.text().catch(() => "all keys failed") : "all keys failed: " + last?.message);
}).listen(PORT, "127.0.0.1", () => console.log(`[rotator] on 127.0.0.1:${PORT} routes: ${Object.entries(routes).map(([n, r]) => `${n}(${r.keys.length})`).join(", ") || "none"}`));
