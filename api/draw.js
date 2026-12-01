// 百廿上理 · 光影寻迹 —— 抽奖后台（Vercel 函数 v2）
//
// 网页 POST 到这里；函数把结果写回 GitHub 仓库里的 backend/state.json。
// 环境变量：GH_TOKEN（仓库写权限）、REPO、ADMIN（管理员口令）
//
// 路由（vercel.json rewrite 把所有路径打到这个函数，用 ?p= 区分）：
//   POST ?p=           现场工作人员开抽（要现场口令）
//   POST ?p=remote     远程自助抽（每人一次）
//   GET  ?p=list       记录表（要管理员口令）
//   GET  ?p=state      各赛道剩余名额

const REPO = process.env.REPO || "Cao150702/usst-lottery-2026";
const TOKEN = process.env.GH_TOKEN;
const ADMIN = process.env.ADMIN || "";
const FILE = "backend/state.json";
const BRANCH = "main";

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "content-type",
  "access-control-allow-methods": "POST,GET,OPTIONS",
  "cache-control": "no-store",
};

function json(res, o, s) {
  return respond(res, JSON.stringify(o), s);
}

function respond(res, text, s) {
  const headers = Object.assign({}, CORS, { "content-type": "application/json; charset=utf-8" });
  if (res && typeof res.status === "function" && typeof res.json === "function") {
    for (const k in headers) res.setHeader(k, headers[k]);
    res.status(s || 200);
    return res.json(JSON.parse(text));
  }
  return new Response(text, {
    status: s || 200,
    headers: headers,
  });
}

function ghHeaders() {
  return {
    authorization: "Bearer " + TOKEN,
    accept: "application/vnd.github+json",
    "content-type": "application/json",
    "user-agent": "usst-lottery",
  };
}

async function readState() {
  const r = await fetch("https://api.github.com/repos/" + REPO + "/contents/" + FILE + "?ref=" + BRANCH, { headers: ghHeaders() });
  if (!r.ok) throw new Error("读不到 state.json: " + r.status);
  const j = await r.json();
  return { state: JSON.parse(Buffer.from(j.content, "base64").toString("utf8")), sha: j.sha };
}

async function writeState(state, sha, msg) {
  state.updated_at = new Date(Date.now() + 8 * 3600e3).toISOString().replace("T", " ").slice(0, 19);
  const r = await fetch("https://api.github.com/repos/" + REPO + "/contents/" + FILE, {
    method: "PUT",
    headers: ghHeaders(),
    body: JSON.stringify({
      message: msg,
      content: Buffer.from(JSON.stringify(state, null, 2)).toString("base64"),
      branch: BRANCH,
      sha: sha,
    }),
  });
  if (!r.ok) throw new Error("写不进去: " + r.status + " " + (await r.text()).slice(0, 160));
  return r.json();
}

function tally(state, tid) {
  const t = state.tracks[tid];
  let drawn = 0;
  let wins = 0;
  for (const k in state.draws) {
    const d = state.draws[k];
    if (d.track !== tid) continue;
    drawn++;
    if (d.win) wins++;
  }
  return {
    drawn: drawn,
    wins: wins,
    leftPeople: t.names.length - drawn,
    leftSlots: Math.max(0, t.need - wins),
  };
}

async function drawOne(res, state, sha, tid, name, byStaff) {
  const t = state.tracks[tid];
  if (!t) return json(res, { error: "没有这个赛道" }, 400);
  if (!t.names.includes(name)) return json(res, { error: "名单里没有这个人" }, 400);

  const key = tid + "|" + name;
  if (state.draws[key]) {
    const d = state.draws[key];
    return json(res, { name: name, track: t.name, win: !!d.win, prize: d.prize || null, repeat: true });
  }

  let win = false;
  let prize = null;
  if (t.fixed) {
    win = true;
    prize = t.prize;
  } else {
    const left = tally(state, tid);
    if (left.leftSlots <= 0) {
      win = false;
    } else if (left.leftSlots >= left.leftPeople) {
      win = true;
      prize = t.prize;
    } else {
      win = Math.random() < left.leftSlots / left.leftPeople;
      if (win) prize = t.prize;
    }
  }

  state.draws[key] = {
    track: tid,
    track_name: t.name,
    name: name,
    win: !!win,
    prize: prize,
    by_staff: !!byStaff,
    at: new Date(Date.now() + 8 * 3600e3).toISOString().replace("T", " ").slice(0, 19),
  };
  await writeState(state, sha, "draw " + t.name + " " + name + " " + (win ? "WIN" : "lose"));
  return json(res, { name: name, track: t.name, win: !!win, prize: prize, left: tally(state, tid) });
}

export default async function handler(req, res) {
  for (const k in CORS) res.setHeader(k, CORS[k]);
  if (req.method === "OPTIONS") return res.status(204).end();

  const url = new URL(req.url, "https://x");
  const p = (url.searchParams.get("p") || "")
    .replace(/^\/+/, "")
    .replace(/^api\/draw\/?/, "")
    .replace(/\/$/, "");

  try {
    if (p === "list") {
      if (url.searchParams.get("token") !== ADMIN) return json(res, { error: "口令不对" }, 403);
      const got = await readState();
      const state = got.state;
      const rows = Object.values(state.draws).sort(function (a, b) { return a.at < b.at ? -1 : 1; });
      const summary = {};
      for (const tid in state.tracks) summary[tid] = tally(state, tid);
      return json(res, { rows: rows, summary: summary, tracks: state.tracks });
    }

    if (p === "state") {
      const got = await readState();
      const out = {};
      for (const tid in got.state.tracks) out[tid] = tally(got.state, tid);
      return json(res, { tracks: out });
    }

    if (req.method !== "POST") return json(res, { error: "只接受 POST" }, 405);

    const data = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const tid = String(data.track || "");
    const pin = String(data.pin || "");
    const name = String(data.name || "").trim();

    const got = await readState();
    const state = got.state;
    const isAdmin = !!ADMIN && pin === ADMIN;
    const isStaff = isAdmin || (!!state.staff_pin && pin === state.staff_pin);

    if (p === "remote") {
      if (!state.remote_open) return json(res, { error: "远程抽奖没开" }, 403);
      if (!name) return json(res, { error: "没选人" }, 400);
      return drawOne(res, state, got.sha, tid, name, isStaff);
    }

    if (p === "" || p === "index") {
      if (!isStaff) return json(res, { error: "现场口令不对" }, 403);
      if (!name) return json(res, { error: "没选人" }, 400);
      return drawOne(res, state, got.sha, tid, name, true);
    }

    return json(res, { error: "not found" }, 404);
  } catch (e) {
    return json(res, { error: String((e && e.message) || e).slice(0, 300) });
  }
}
