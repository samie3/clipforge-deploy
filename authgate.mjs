// Zero-dependency password gate in front of ClipForge.
// Listens on PUBLIC_PORT (default 3000), forwards to the app on APP_PORT (default 3001).
// Login: any username, password = CLIPFORGE_PASSWORD. If unset, the gate is open.
import http from "node:http";
import net from "node:net";

const PUB = Number(process.env.PUBLIC_PORT || 3000);
const APP = Number(process.env.APP_PORT || 3001);
const PASS = process.env.CLIPFORGE_PASSWORD || "";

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
  const up = http.request({ host: "127.0.0.1", port: APP, method: req.method, path: req.url, headers: req.headers }, (r) => {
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
