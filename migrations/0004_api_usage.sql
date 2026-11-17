-- 外部付費 API（Google 地點搜尋）每日使用次數，用來設上限、避免超過免費額度
CREATE TABLE IF NOT EXISTS api_usage (
  day TEXT NOT NULL,          -- YYYY-MM-DD（台北時間）
  scope TEXT NOT NULL,        -- 'all' 或 household id
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, scope)
);
