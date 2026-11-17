# 🐾 毛孩吃藥提醒

全家共用的寵物餵藥通知 PWA。Cloudflare Workers + D1 + Web Push。

## 本機開發

```bash
npm install
npm run vapid > .dev.vars && echo 'VAPID_SUBJECT=mailto:you@example.com' >> .dev.vars   # 只需一次
npm run db:local      # 建立本機資料庫
npm run dev           # http://localhost:8787
```

開發模式會在「今天」和「設定」頁出現「立刻檢查提醒」按鈕，不用等 cron。

## 檔案

| 檔案 | 用途 |
|---|---|
| `src/worker.js` | API、每分鐘排程（建立待餵紀錄 → 推播 → 漏餵再提醒 → 庫存檢查） |
| `src/health.js` | 看診、疫苗／驅蟲、症狀、獸醫摘要 API 與到期提醒 |
| `src/util.js`、`src/push.js` | 共用工具、推播發送 |
| `migrations/` | 資料庫結構（`npm run db:local` 會依序套用） |
| `public/app.js` | 前端（今天／毛孩／紀錄／設定） |
| `public/health.js` | 毛孩頁四個分頁、獸醫摘要 |
| `public/sw.js` | Service Worker：接收推播、點通知開 App |

## 規則

- 時區固定台灣（UTC+8）
- 時間到推播全家；沒人按「已餵」每 15 分鐘再提醒，最多 3 次
- 按「已餵」自動扣庫存，「復原」會加回；剩餘天數 ≤ 設定值時提醒一次（補貨後重置）
- 分享連結 = 家庭鑰匙；「重設連結」會讓舊連結全部失效
- 疫苗／驅蟲：同一隻毛孩同名項目只看最新一筆；到期前 N 天（每項自訂）提醒一次，到期當天再一次
- 看診填了下次回診日，前一天提醒全家
- 健康類提醒只在 09:00–22:00 發送
- 附件照片壓縮成最長邊 1400px 的 JPEG，每筆最多 4 張

## 部署（之後一起做）

```bash
npx wrangler login
npx wrangler d1 create pet-meds          # 把回傳的 database_id 填進 wrangler.toml
npm run db:remote
npm run vapid                            # 產生正式金鑰，分別用下面指令存進去
npx wrangler secret put VAPID_PUBLIC_KEY
npx wrangler secret put VAPID_PRIVATE_KEY
npx wrangler secret put VAPID_SUBJECT
npm run deploy
```

## 生活功能（散步、地點、照護）
- **散步**：按「開始」用手機定位算距離（座標只記到約 11 公尺），或手動記錄；可設每週目標
- **地點**：貼上 Google／Apple 地圖的分享連結自動帶入名稱、位置、地址（地址是用 OpenStreetMap 依座標推算）；❤️ 收藏夾全家共用
- **照護分頁**（毛孩頁）：生日／體重／獨處時間 → 規則式建議（不是 AI），問題含急症字眼時提醒立刻就醫
- 部署時 `npm run deploy` 會先套用新的資料庫 migration（會問一次 y/n）

## Google 地圖搜尋（地點頁「🔍 找地點」）

- 使用 Places API (New) 的 Text Search，只取 Pro 等級欄位（名稱、地址、位置、類型），Google 每月免費 5,000 次。
- 程式另外設了每日上限：全部合計 150 次／天、每個家庭 40 次／天（`src/life.js` 的 `DAY_CAP_*`），確保不會超過免費額度。
- 金鑰放在 `.prod.vars` 的 `GOOGLE_MAPS_KEY=`，`npm run deploy` 時會一起上傳成 secret。沒有金鑰時，地點頁自動退回「貼上分享連結」。
- 地圖模式用 Leaflet＋OpenStreetMap 圖磚（免費、不用金鑰）。
- 本機開發（DEV=1）沒有金鑰時會回傳假資料，方便測畫面。

## 首頁（毛孩照護網）

- App 名稱跟著「家的名字」（設定裡改），主畫面圖示下方也會顯示。
- 首頁由上到下：今日待辦（餵藥＋自訂待辦）→ 毛孩狀態卡 → 快要到的事 → 今日小建議。
- 待辦：`src/todos.js`、`migrations/0006_todos.sql`。可設一次／每天／每週／每月，時間選填（不填就是整天）。一次性的待辦沒做完會一直留在今日待辦並標示過期。
- 待辦目前沒有推播通知；餵藥的推播照舊。

## AI 毛孩照護師（毛孩頁 →「照護」最下面）

- `src/advisor.js`，用官方 `@anthropic-ai/sdk` 呼叫 Claude（預設 `claude-opus-5-5`，effort `low`，開啟伺服器端拒答備援）。
- 會帶這隻毛孩的基本資料、體重、最近 30 天症狀、就醫、疫苗驅蟲、正在吃的藥（不含散步）。
- 金鑰放 `.prod.vars` 的 `ANTHROPIC_API_KEY=`；沒有金鑰時退回原本的規則式建議。
- 想換模型：在 `wrangler.toml` 的 `[vars]` 加 `CLAUDE_MODEL = "claude-haiku-5-5"`（便宜很多）。
- 每日上限：每個家庭 20 次、全部合計 40 次（`DAY_CAP_*`）。對話只存在手機記憶體，不存資料庫。
