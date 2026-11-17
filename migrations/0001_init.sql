-- 寵物吃藥通知系統 資料庫結構（Cloudflare D1 / SQLite）

CREATE TABLE IF NOT EXISTS households (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,      -- 分享連結祕密代碼的 SHA-256
  name TEXT NOT NULL,
  low_stock_days INTEGER NOT NULL DEFAULT 5,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS members (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL,
  nickname TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pets (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL,
  name TEXT NOT NULL,
  species TEXT NOT NULL DEFAULT '',
  photo TEXT,                            -- 壓縮後的 JPEG data URL
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dosage_forms (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL,
  name TEXT NOT NULL,                    -- 例：藥丸、液體
  unit TEXT NOT NULL,                    -- 例：顆、ml
  emoji TEXT NOT NULL DEFAULT '💊'
);

CREATE TABLE IF NOT EXISTS meds (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL,
  pet_id TEXT NOT NULL,
  name TEXT NOT NULL,
  form_id TEXT NOT NULL,
  dose REAL NOT NULL DEFAULT 1,
  notes TEXT NOT NULL DEFAULT '',
  schedule_type TEXT NOT NULL,           -- daily | weekly | monthly
  times TEXT NOT NULL DEFAULT '[]',      -- ["08:00","20:00"]
  weekdays TEXT NOT NULL DEFAULT '[]',   -- [0..6]，0 = 星期日
  monthdays TEXT NOT NULL DEFAULT '[]',  -- [1..31]
  start_date TEXT NOT NULL,              -- YYYY-MM-DD
  end_date TEXT,                         -- 療程最後一天，NULL = 長期
  stock REAL,                            -- 剩餘量，NULL = 不追蹤
  low_stock_notified INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS doses (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL,
  med_id TEXT NOT NULL,
  slot TEXT NOT NULL,                    -- 台灣時間 YYYY-MM-DDTHH:MM
  status TEXT NOT NULL DEFAULT 'pending',-- pending | given | skipped
  amount REAL,                           -- 實際扣除量
  member_id TEXT,
  done_at TEXT,
  reminders_sent INTEGER NOT NULL DEFAULT 0,
  last_reminded_at TEXT,
  UNIQUE (med_id, slot)
);
CREATE INDEX IF NOT EXISTS idx_doses_house_slot ON doses (household_id, slot);
CREATE INDEX IF NOT EXISTS idx_doses_pending ON doses (status, last_reminded_at);

CREATE TABLE IF NOT EXISTS push_subs (
  endpoint TEXT PRIMARY KEY,
  household_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notify_log (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'dose',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notify_house ON notify_log (household_id, created_at);
