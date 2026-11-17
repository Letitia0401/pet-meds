-- 生活：毛孩基本資料、體重、散步、寵物友善地點

ALTER TABLE pets ADD COLUMN birth TEXT;            -- 生日（約略即可）YYYY-MM-DD
ALTER TABLE pets ADD COLUMN alone_hours REAL;      -- 白天大約獨處幾小時
ALTER TABLE pets ADD COLUMN walk_goal_km REAL;     -- 每週散步目標（公里）

CREATE TABLE IF NOT EXISTS weights (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL,
  pet_id TEXT NOT NULL,
  date TEXT NOT NULL,          -- YYYY-MM-DD
  kg REAL NOT NULL,
  member_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_weights_pet ON weights (pet_id, date);

CREATE TABLE IF NOT EXISTS walks (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL,
  pet_ids TEXT NOT NULL DEFAULT '[]',  -- 一起去散步的毛孩 JSON
  date TEXT NOT NULL,
  km REAL NOT NULL DEFAULT 0,
  minutes INTEGER,
  place TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  start_lat REAL, start_lng REAL,      -- 約略到小數 4 位（約 11 公尺）
  end_lat REAL, end_lng REAL,
  member_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_walks_house ON walks (household_id, date);

CREATE TABLE IF NOT EXISTS places (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '其他',
  address TEXT NOT NULL DEFAULT '',
  lat REAL, lng REAL,
  maps_url TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  fav INTEGER NOT NULL DEFAULT 0,
  fav_by TEXT,                          -- 誰按的愛心
  member_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_places_house ON places (household_id, created_at);
