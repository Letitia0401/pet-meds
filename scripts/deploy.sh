#!/bin/bash
# 一鍵部署：更新資料庫 → 上傳程式 → 設定推播金鑰
set -e
cd "$(dirname "$0")/.."
echo "🗄  更新雲端資料庫（只會加新欄位，不會動到舊資料）…"
npx wrangler d1 migrations apply pet-meds --remote
echo "🚀 部署程式到 Cloudflare…"
npx wrangler deploy
if [ -f .prod.vars ]; then
  echo "🔑 設定推播金鑰…"
  npx wrangler secret bulk .prod.vars
fi
echo "✅ 完成！"
