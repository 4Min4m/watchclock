// Serves the Vercel production build (.vercel/output, from `NITRO_PRESET=vercel npm run build`) on
// 127.0.0.1:8080 for the e2e tests: static files from disk, everything else through the same
// server function Vercel runs. Testing the production build (not `npm run dev`) catches what
// only bundling changes — e.g. a side-effect import dropped by "sideEffects" (2026-12-04).
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(process.argv[2] ?? ".vercel/output");
const staticDir = path.join(root, "static");
const { default: handler } = await import(path.join(root, "functions/__server.func/index.mjs"));
const types = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png",
  ".ico": "image/x-icon", ".webmanifest": "application/manifest+json", ".json": "application/json",
};

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", "http://127.0.0.1:8080");
    const file = path.join(staticDir, decodeURIComponent(url.pathname));
    if (file.startsWith(staticDir + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) {
      res.writeHead(200, { "content-type": types[path.extname(file)] ?? "application/octet-stream" });
      fs.createReadStream(file).pipe(res);
      return;
    }
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
    const body = req.method === "GET" || req.method === "HEAD" ? undefined
      : await new Promise((ok) => { const c = []; req.on("data", (d) => c.push(d)).on("end", () => ok(Buffer.concat(c))); });
    const request = new Request(url, { method: req.method, headers, body });
    const r = await (handler.fetch ? handler.fetch(request) : handler(request));
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
  } catch (e) {
    console.error(e);
    res.writeHead(500).end("serve-build error");
  }
}).listen(8080, "127.0.0.1", () => console.log("serving", root, "on http://127.0.0.1:8080"));
