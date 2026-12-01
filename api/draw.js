// 百廿上理 · 光影寻迹 —— 抽奖后台（GitHub Actions + 仓库里存 JSON）
//
// 页面（GitHub Pages，永久网址）POST 到这里；这个 Action 把结果写回仓库。
// 环境变量：
//   GH_TOKEN  仓库写权限的 token（仓库 Secrets 里配 DRAW_GH_TOKEN）
//   REPO      Cao150702/usst-lottery-2026
//   ADMIN    管理口令（只在 /admin 查询时用）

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

const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...CORS, "content-type": "application/json; charset=utf-8" } });

function ghHeaders() {
  return {
    authorization: `Bearer ${TOKEN}`,
    accept: "application/vnd.github+json",
    "content-type": "application/json",
    "user-agent": "usst-lottery-worker",
  };
}

async function readState() {
  const r = await fetch(`https://api.github.com/repos/${REPO}/contents/${FILE}?ref=${BRANCH}`, { headers: ghHeaders() });
  if (!r.ok) throw new Error("读不到 state.json: " + r.status);
  const j = await r.json();
  const text = Buffer.from(j.content, "base64").toString("utf8");
  return { state: JSON.parse(text), sha: j.sha };
}

async function writeState(state, sha, msg) {
  state.updated_at = new Date().toISOString();
  const body = {
    message: msg,
    content: Buffer.from(JSON.stringify(state, null, 2)).toString("base64"),
    branch: BRANCH,
    sha,
  };
  const r = await fetch(`https://api.github.com/repos/${REPO}/contents/${FILE}`, {
    method: "PUT", headers: ghHeaders(), body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error("写不进去: " + r.status + " " + (await r.text()).slice(0, 200));
  return r.json();
}

function tally(state, tid) {
  const t = state.tracks[tid];
  let drawn = 0, wins = 0;
  for (const k in state.draws) {
    const d = state.draws[k];
    if (d.track !== tid) continue;
    drawn++; if (d.win) wins++;
  }
  return { drawn, wins, leftPeople: t.names.length - drawn, leftSlots: Math.max(0, t.need - wins) };
}

export default async function handler(req, res) {
  for (const k in CORS) res.setHeader(k, CORS[k]);
  if (req.method === "OPTIONS") return res.status(204).end();

  const url = new URL(req.url, "https://x");
  const qp = url.searchParams.get("p") || "";
  const path = (qp || url.pathname.replace(/^\/api\/draw\/?/, "")).replace(/\/$/, "");

  try {
    if (path === "list") {
      if (url.searchParams.get("token") !== ADMIN) return res.status(403).json({ error: "口令不对" });
      const { state } = await readState();
      const rows = Object.keys(state.draws)
        .map((k) => state.draws[k])
        .sort((a, b) => (a.at < b.at ? -1 : 1));
      return res.status(200).json({ rows });
    }

    if (path === "state") {
      const { state } = await readState();
      const out = {};
      for (const tid in state.tracks) out[tid] = tally(state, tid);
      return res.status(200).json({ tracks: out });
    }

    if (path === "" || path === "index") {
      if (req.method !== "POST") return res.status(405).json({ error: "只接受 POST" });
      const data = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
      const tid = String(data.track || "");
      const name = String(data.name || "").trim();

      const { state, sha } = await readState();
      const t = state.tracks[tid];
      if (!t) return res.status(400).json({ error: "没有这个赛道" });
      if (!t.names.includes(name)) return res.status(400).json({ error: "名单里没有这个人" });

      const key = tid + "|" + name;
      if (state.draws[key]) {
        const d = state.draws[key];
        return res.status(200).json({ name, track: t.name, win: !!d.win, prize: d.prize || null, repeat: true });
      }

      let win, prize = null;
      if (t.fixed) {
        win = true; prize = t.prize;
      } else {
        const { leftPeople, leftSlots } = tally(state, tid);
        if (leftSlots <= 0) win = false;
        else if (leftSlots >= leftPeople) { win = true; prize = t.prize; }
        else {
          win = Math.random() < leftSlots / leftPeople;
          if (win) prize = t.prize;
        }
      }

      state.draws[key] = {
        track: tid, track_name: t.name, name, win: !!win, prize,
        at: new Date(Date.now() + 8 * 3600e3).toISOString().replace("T", " ").slice(0, 19),
      };
      await writeState(state, sha, `draw: ${t.name} ${name} ${win ? "win" : "lose"}`);
      return res.status(200).json({ name, track: t.name, win: !!win, prize });
    }

    return res.status(404).json({ error: "not found" });
  } catch (e) {
    return res.status(500).json({ error: String(e.message || e).slice(0, 300) });
  }
}
