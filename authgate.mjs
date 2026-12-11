// Zero-dependency password gate in front of ClipForge.
// Listens on PUBLIC_PORT (default 3000), forwards to the app on APP_PORT (default 3001).
// Login: any username, password = CLIPFORGE_PASSWORD. If unset, the gate is open.
import http from "node:http";
import net from "node:net";

const PUB = Number(process.env.PUBLIC_PORT || 3000);
const APP = Number(process.env.APP_PORT || 3001);
const PASS = process.env.CLIPFORGE_PASSWORD || "";

// Seeds ClipForge's browser settings (zustand key "daihuo-jianshou-settings") so every browser
// opens pre-configured: script LLM + voice go through the local key rotator. No real keys here.
const SEED = process.env.CLIPFORGE_SEED_JSON || JSON.stringify({
  llm: { provider: "Groq (rotator)", baseUrl: "http://127.0.0.1:8787/groq", apiKey: "rotator", model: "openai/gpt-oss-120b", visionModel: "" },
  tts: { enabled: true, provider: "openai", baseUrl: "http://127.0.0.1:8787/groq", apiKey: "rotator", model: "canopylabs/orpheus-arabic-saudi", voice: "abdullah", speed: 1 },
  defaultResolution: "1080p", defaultAspectRatio: "9:16",
});
const SEED_TAG = `<script>(function(){try{var K="daihuo-jianshou-settings",S=${SEED};var cur=JSON.parse(localStorage.getItem(K)||"null")||{state:{},version:5};var st=cur.state||{};var changed=false;if(!st.llm||!st.llm.baseUrl){st.llm=S.llm;changed=true}if(!st.tts||!st.tts.enabled||!st.tts.baseUrl){st.tts=S.tts;changed=true}if(!st.defaultResolution||changed){st.defaultResolution=S.defaultResolution;st.defaultAspectRatio=S.defaultAspectRatio}cur.state=st;if(cur.version==null)cur.version=5;localStorage.setItem(K,JSON.stringify(cur));}catch(e){}})();</script>`;


function ok(req) {
  if (!PASS) return true;
  const url = req.url || "";
  if (url === "/health" || url === "/api/health") return true;
  const h = req.headers["authorization"] || "";
  if (!h.startsWith("Basic ")) return false;
  const dec = Buffer.from(h.slice(6), "base64").toString();
  return dec.slice(dec.indexOf(":") + 1) === PASS;
}

const server = http.createServer((req, res) => {
  if (!ok(req)) {
    res.writeHead(401, { "WWW-Authenticate": 'Basic realm="ClipForge"', "Content-Type": "text/plain" });
    return res.end("Password required");
  }
  const headers = { ...req.headers };
  const wantsHtml = req.method === "GET" && (req.headers["accept"] || "").includes("text/html");
  if (wantsHtml) delete headers["accept-encoding"];
  // ClipForge's one-click pipeline calls its own API at req.nextUrl.origin. Behind an HTTPS proxy that
  // becomes https://localhost:3000 (plain HTTP) -> ERR_SSL_WRONG_VERSION_NUMBER. Point those calls at the app directly.
  if (/^\/api\/(project\/[^/]+\/pipeline|tasks)/.test(req.url || "")) {
    headers.host = `127.0.0.1:${PUB}`; headers["x-forwarded-proto"] = "http";
    delete headers["x-forwarded-host"]; delete headers["x-forwarded-port"]; delete headers["forwarded"];
  }
  const isCompose = req.method === "POST" && /^\/api\/project\/[^/]+\/compose(\?|$)/.test(req.url || "");
  if (isCompose && process.env.CF_SOCIAL_STYLE !== "off") {
    const chunks = []; req.on("data", (d) => chunks.push(d));
    req.on("end", () => {
      let buf = Buffer.concat(chunks);
      try {
        const b = JSON.parse(buf.toString("utf8") || "{}");
        const AR = /[\u0600-\u06FF]/;
        // TikTok / Reels look: word-by-word highlighted captions via libass (also the only path that shapes Arabic)
        if (b.captionPreset !== "none" && b.subtitles !== false) { b.captionPreset = "karaoke"; b.karaoke = true; }
        // drawtext can't shape Arabic, and the stock badge is Chinese text: drop those overlays
        b.aigcBadge = false;
        if (typeof b.ctaText === "string" && AR.test(b.ctaText)) delete b.ctaText;
        if (b.freeBgm === undefined && !b.bgmPath) b.freeBgm = true;
        if (b.bgmDuck === undefined) b.bgmDuck = true;
        buf = Buffer.from(JSON.stringify(b));
        console.log("[authgate] compose -> social style (karaoke captions, bgm)");
      } catch (e) { console.log("[authgate] compose body not JSON, passed through"); }
      const h = { ...headers, "content-length": String(buf.length) }; delete h["transfer-encoding"];
      const up2 = http.request({ host: "127.0.0.1", port: APP, method: "POST", path: req.url, headers: h }, (r) => { res.writeHead(r.statusCode || 502, r.headers); r.pipe(res); });
      up2.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end("App starting, retry in a few seconds"); });
      up2.end(buf);
    });
    return;
  }
  const up = http.request({ host: "127.0.0.1", port: APP, method: req.method, path: req.url, headers }, (r) => {
    const ct = String(r.headers["content-type"] || "");
    if (wantsHtml && ct.includes("text/html") && !r.headers["content-encoding"]) {
      const chunks = []; r.on("data", (d) => chunks.push(d));
      r.on("end", () => {
        let html = Buffer.concat(chunks).toString("utf8");
        html = html.includes("<head>") ? html.replace("<head>", "<head>" + SEED_TAG) : SEED_TAG + html;
        const h = { ...r.headers }; delete h["content-length"]; delete h["transfer-encoding"];
        res.writeHead(r.statusCode || 200, h); res.end(html);
      });
      return;
    }
    res.writeHead(r.statusCode || 502, r.headers);
    r.pipe(res);
  });
  up.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end("App starting, retry in a few seconds"); });
  req.pipe(up);
});

server.on("upgrade", (req, sock, head) => {
  if (!ok(req)) return sock.destroy();
  const up = net.connect(APP, "127.0.0.1", () => {
    let raw = `${req.method} ${req.url} HTTP/1.1\r\n`;
    for (let i = 0; i < req.rawHeaders.length; i += 2) raw += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`;
    up.write(raw + "\r\n"); up.write(head); sock.pipe(up).pipe(sock);
  });
  up.on("error", () => sock.destroy()); sock.on("error", () => up.destroy());
});

server.requestTimeout = 0; server.headersTimeout = 120000;
server.listen(PUB, "0.0.0.0", () => console.log(`[authgate] :${PUB} -> :${APP} ${PASS ? "password ON" : "OPEN (set CLIPFORGE_PASSWORD)"}`));
