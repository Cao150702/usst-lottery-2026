// 本机联调：模拟 Vercel 的行为，用本地文件代替 GitHub API。
//
//   node local-dev.mjs            起服务（默认 8899）
//
// 它会：① 托管 site/ 下的页面 ② 把 /api/draw* 交给 api/draw.js
//       ③ 把 GitHub 读写换成 backend/state.json 的本地文件
// 用来在上线前把整条链路走一遍，不碰线上数据。

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STATE = path.join(HERE, "backend/state.json");
const SITE = path.join(HERE, "site");
const PORT = Number(process.env.PORT || 8899);
const ADMIN = process.env.ADMIN || "local-test-token";

// —— 把 GitHub API 换成本地文件 ——
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opts = {}) => {
  const u = String(url);
  if (!u.startsWith("https://api.github.com/")) return realFetch(url, opts);
  if (!opts.method || opts.method === "GET") {
    const raw = fs.readFileSync(STATE);
    return new Response(JSON.stringify({
      content: raw.toString("base64"), sha: "local", encoding: "base64",
    }), { status: 200, headers: { "content-type": "application/json" } });
  }
  if (opts.method === "PUT") {
    const body = JSON.parse(opts.body);
    const raw = Buffer.from(body.content, "base64");
    JSON.parse(raw.toString("utf8")); // 必须是合法 JSON
    fs.writeFileSync(STATE, raw);
    fs.appendFileSync(path.join(HERE, "backend/draw.log"),
      new Date().toISOString() + " " + body.message + "\n");
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }
  return new Response("{}", { status: 200 });
};

const { default: handler } = await import("./api/draw.js");

function vercelish(req, body) {
  return { method: req.method, url: req.url, body, headers: req.headers };
}

function mres(res) {
  const o = {};
  o.status = 200;
  const headers = {};
  o.setHeader = (k, v) => { headers[k] = v; };
  o.status = (c) => { o.status = c; return o; };
  o.json = (b) => { headers["content-type"] = "application/json; charset=utf-8"; res.writeHead(o.status, headers); res.end(JSON.stringify(b)); return o; };
  o.end = (b) => { res.writeHead(o.status, headers); res.end(b ?? ""); return o; };
  return o;
}

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".ico": "image/x-icon" };

http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://x");
  if (u.pathname.startsWith("/api/draw") || u.pathname.startsWith("/state") || u.pathname.startsWith("/list")) {
    let body = "";
    for await (const c of req) body += c;
    // 模拟 Vercel rewrite：/api/draw?p=xxx 之外的路径把 p 补上
    if (!u.searchParams.get("p")) {
      const seg = u.pathname.replace(/^\/api\/draw\/?/, "");
      if (seg) u.searchParams.set("p", seg);
      else if (u.pathname !== "/api/draw") u.searchParams.set("p", u.pathname.replace(/^\//, ""));
    }
    const r = mres(res);
    const vreq = vercelish(req, body || undefined);
    vreq.url = u.pathname + (u.search ? u.search : "");
    try { await handler(vreq, r); }
    catch (e) { res.writeHead(500, { "content-type": "application/json" }); res.end(JSON.stringify({ error: String(e) })); }
    return;
  }
  let p = u.pathname === "/" ? "/index.html" : u.pathname;
  const f = path.join(SITE, path.normalize(p).replace(/^(\.\.[/\\])+/, ""));
  if (fs.existsSync(f) && fs.statSync(f).isFile()) {
    res.writeHead(200, { "content-type": MIME[path.extname(f)] || "application/octet-stream" });
    res.end(fs.readFileSync(f));
    return;
  }
  res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
  res.end("not found");
}).listen(PORT, "127.0.0.1", () => {
  console.log(`本机联调 http://127.0.0.1:${PORT}  管理页 /admin.html?token=${ADMIN}`);
});
