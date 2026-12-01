# 百廿上理 · 光影寻迹 · 线上抽奖

- `site/index.html`  投票人页面（静态，放到任意静态托管）
- `site/admin.html`  后台记录页（口令查表）
- `api/draw.js`      Vercel 接口：写仓库里的 `backend/state.json`
- `backend/state.json` 名单 + 抽奖记录（单一数据源）
- `local-dev.mjs`    本机联调（node local-dev.mjs，默认 8899）

部署：`vercel deploy`，环境变量 `GH_TOKEN`（仓库写权限）、`REPO=Cao150702/usst-lottery-2026`、`ADMIN=<口令>`。
