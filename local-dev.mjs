// 本机联调：模拟 Vercel 的行为，用本地文件代替 GitHub API。
//
//   node local-dev.mjs            起服务（默认 8899）
//
// 会：① 托管 site/ 下的页面 ② 把请求交给 api/draw.js
//     ③ 把 GitHub 读写换成 backend/state.json 的本地文件
// 上线前用它把整条链路走一遍，不碰线上数据。

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STATE = path.join(HERE, "backend/state.json");
const SITE = path.join(HERE, "site");
const PORT = Number(process.env.PORT || 8899);
const ADMIN = process.env.ADMIN || "local-admin";

process.env.ADMIN = ADMIN;
process.env.REPO = process.env.REPO || "local/repo";
process.env.GH_TOKEN = process.env.GH_TOKEN || "local";

const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opts = {}) => {
  const u = String(url);
  if (!u.startsWith("https://api.github.com/")) return realFetch(url, opts);
  if (!opts.method || opts.method === "GET") {
    return new Response(JSON.stringify({
      content: fs.readFileSync(STATE).toString("base64"),
      sha: "local",
    }), { status: 200 });
  }
  if (opts.method === "PUT") {
    const body = JSON.parse(opts.body);
    const raw = Buffer.from(body.content, "base64");
    JSON.parse(raw.toString("utf8"));
    fs.writeFileSync(STATE, raw);
    fs.appendFileSync(path.join(HERE, "backend", "draw.log"), new Date().toISOString() + " " + body.message + "\n");
    return new Response("{}", { status: 200 });
  }
  return new Response("{}", { status: 200 });
};

const { default: handler } = await import("./api/draw.js");

function mkRes(nodeRes) {
  const o = {
    code: 200,
    headers: {},
    setHeader(k, v) { o.headers[k] = v; },
    status(c) { o.code = c; return o; },
    json(b) {
      if (!nodeRes.writableEnded) {
        nodeRes.writeHead(o.code, { ...o.headers, "content-type": "application/json; charset=utf-8" });
        nodeRes.end(JSON.stringify(b));
      }
      return o;
    },
    end(b) {
      if (!nodeRes.writableEnded) { nodeRes.writeHead(o.code, o.headers); nodeRes.end(b ?? ""); }
      return o;
    },
  };
  return o;
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://x");
  let body = "";
  for await (const c of req) body += c;

  // 页面文件优先
  let p = u.pathname === "/" ? "/index.html" : u.pathname;
  if (p === "/admin" || p === "/admin/") p = "/admin.html";
  const f = path.join(SITE, path.normalize(p).replace(/^(\.\.[/\\])+/, ""));
  if (!u.pathname.startsWith("/api/") && fs.existsSync(f) && fs.statSync(f).isFile()) {
    res.writeHead(200, { "content-type": MIME[path.extname(f)] || "application/octet-stream" });
    res.end(fs.readFileSync(f));
    return;
  }

  const r = mkRes(res);
  await handler({ method: req.method, url: req.url, body: body || undefined }, r);
  if (!res.writableEnded) r.end();
});

server.listen(PORT, "127.0.0.1", () => {
  console.log("本机联调 http://127.0.0.1:" + PORT);
});
