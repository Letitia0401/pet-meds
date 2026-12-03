-- 與寶貝互動：回憶相簿、寫給寶貝的話、摸摸／零食／蠟燭等互動次數、小天使紀念模式

ALTER TABLE pets ADD COLUMN home_date TEXT;   -- 到家日（YYYY-MM-DD）
ALTER TABLE pets ADD COLUMN passed_on TEXT;   -- 當小天使的日子；NULL = 還在身邊

CREATE TABLE IF NOT EXISTS pet_photos (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL,
  pet_id TEXT NOT NULL,
  thumb TEXT NOT NULL,           -- 小圖 data URL（相簿格子用）
  data TEXT NOT NULL,            -- 大圖 data URL（點開看）
  caption TEXT NOT NULL DEFAULT '',
  date TEXT NOT NULL,            -- 照片的日子
  member_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_photos_pet ON pet_photos (pet_id, date);

CREATE TABLE IF NOT EXISTS pet_letters (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL,
  pet_id TEXT NOT NULL,
  body TEXT NOT NULL,
  member_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_letters_pet ON pet_letters (pet_id, created_at);

-- 每位家人每天對每隻毛孩做了幾次（pat 摸摸、treat 零食、ball 丟球、candle 蠟燭、flower 獻花）
CREATE TABLE IF NOT EXISTS pet_love (
  pet_id TEXT NOT NULL,
  household_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  day TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (pet_id, member_id, kind, day)
);
