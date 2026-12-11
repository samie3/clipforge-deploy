#!/usr/bin/env node
// ffmpeg wrapper that gives ClipForge renders a TikTok / Reels look without touching app code:
//  1) letterboxed clips (black bars) -> full-bleed blurred background with the sharp media on top
//  2) karaoke ASS captions -> short 2-3 word chunks, big bold, pop-in, auto-wrap
// Set CF_SOCIAL_STYLE=off to bypass. Real binary: REAL_FFMPEG (default /usr/bin/ffmpeg).
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const REAL = process.env.REAL_FFMPEG || "/usr/bin/ffmpeg";
const args = process.argv.slice(2);
const off = process.env.CF_SOCIAL_STYLE === "off";
const MAX_WORDS = Number(process.env.CF_CAPTION_WORDS || 3);
const MAX_CHARS = Number(process.env.CF_CAPTION_CHARS || 18);

function blurFill(graph) {
  return graph.replace(
    /\[(\d+):v\]scale=(\d+):(\d+):force_original_aspect_ratio=decrease,pad=\2:\3:\(ow-iw\)\/2:\(oh-ih\)\/2/g,
    (_m, i, w, h) =>
      `[${i}:v]split[sf${i}a][sf${i}b];[sf${i}a]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},boxblur=30:3,eq=brightness=-0.07:saturation=1.15[sf${i}c];` +
      `[sf${i}b]scale=${w}:${h}:force_original_aspect_ratio=decrease[sf${i}d];[sf${i}c][sf${i}d]overlay=(W-w)/2:(H-h)/2`
  );
}

function toCs(t) { const [h, m, s] = t.split(":"); return Math.round((Number(h) * 3600 + Number(m) * 60 + Number(s)) * 100); }
function toAss(cs) { cs = Math.max(0, cs); const h = Math.floor(cs / 360000), m = Math.floor(cs / 6000) % 60, s = Math.floor(cs / 100) % 60, c = cs % 100; return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(c).padStart(2, "0")}`; }

function chunkAss(path) {
  if (!existsSync(path)) return;
  let src = readFileSync(path, "utf8");
  if (src.includes("; social-chunked")) return;
  src = src.replace("WrapStyle: 2", "WrapStyle: 0");
  const out = [];
  for (const line of src.split("\n")) {
    const m = line.match(/^Dialogue: (\d+),([^,]+),([^,]+),([^,]*),([^,]*),(\d+),(\d+),(\d+),([^,]*),(.*)$/);
    if (!m) { out.push(line); continue; }
    const [, layer, st, en, style, name, ml, mr, mv, eff, body] = m;
    const start = toCs(st), end = toCs(en);
    const units = []; let lead = 0;
    for (const t of body.matchAll(/\{([^}]*)\}([^{]*)/g)) {
      const k = Number((t[1].match(/\\k(\d+)/) || [])[1] || 0);
      const tags = t[1].replace(/\\k\d+/, "");
      if (!t[2].trim()) { if (units.length === 0) lead += k; else units[units.length - 1].k += k; continue; }
      units.push({ k, tags, text: t[2] });
    }
    if (units.length === 0) { out.push(line); continue; }
    const chunks = []; let cur = [];
    for (const u of units) {
      const words = cur.reduce((n, x) => n + x.text.trim().split(/\s+/).length, 0);
      const chars = cur.reduce((n, x) => n + x.text.trim().length, 0);
      if (cur.length && (words >= MAX_WORDS || chars + u.text.trim().length > MAX_CHARS)) { chunks.push(cur); cur = []; }
      cur.push(u);
    }
    if (cur.length) chunks.push(cur);
    let t = start + lead;
    chunks.forEach((c, idx) => {
      const dur = c.reduce((n, x) => n + x.k, 0);
      const cs = t, ce = idx === chunks.length - 1 ? Math.max(end, t + dur) : t + dur;
      const pop = "{\\fscx78\\fscy78\\t(0,90,\\fscx108\\fscy108)\\t(90,160,\\fscx100\\fscy100)}";
      const text = c.map((u, j) => `{\\k${u.k}${u.tags}}${j === c.length - 1 ? u.text.trimEnd() : u.text}`).join("");
      out.push(`Dialogue: ${layer},${toAss(cs)},${toAss(ce)},${style},${name},${ml},${mr},${mv},${eff},${pop}${text}`);
      t += dur;
    });
  }
  writeFileSync(path, out.join("\n") + "\n; social-chunked\n");
}

function patchGraph(g) {
  for (const m of g.matchAll(/(\/[^'"\[\]\s:;,]*?karaoke_[A-Za-z0-9_-]+\.ass)/g)) { try { chunkAss(m[1]); } catch (e) { console.error("[social] ass", e.message); } }
  return blurFill(g);
}

if (!off) {
  try {
    for (let i = 0; i < args.length - 1; i++) {
      if (args[i] === "-filter_complex_script" || args[i] === "-/filter_complex") {
        const f = args[i + 1]; const g = readFileSync(f, "utf8"); const p = patchGraph(g); if (p !== g) writeFileSync(f, p);
      } else if (args[i] === "-filter_complex" || args[i] === "-vf" || args[i] === "-filter:v") {
        args[i + 1] = patchGraph(args[i + 1]);
      }
    }
  } catch (e) { console.error("[social] patch skipped:", e.message); }
}
const p = spawn(REAL, args, { stdio: "inherit" });
p.on("exit", (code, sig) => process.exit(sig ? 1 : code ?? 1));
p.on("error", (e) => { console.error(e.message); process.exit(1); });
