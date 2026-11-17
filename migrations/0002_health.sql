-- 健康紀錄：看診、疫苗／驅蟲、症狀日誌

ALTER TABLE households ADD COLUMN symptom_tags TEXT;   -- 自訂症狀清單 JSON，NULL = 用預設

CREATE TABLE IF NOT EXISTS vet_visits (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL,
  pet_id TEXT NOT NULL,
  date TEXT NOT NULL,                    -- YYYY-MM-DD
  hospital TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',       -- 看診原因
  diagnosis TEXT NOT NULL DEFAULT '',    -- 診斷／醫囑
  cost INTEGER,                          -- 新台幣
  next_visit TEXT,                       -- 下次回診日
  next_notified INTEGER NOT NULL DEFAULT 0,
  member_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_visits_pet ON vet_visits (pet_id, date);

CREATE TABLE IF NOT EXISTS care_records (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL,
  pet_id TEXT NOT NULL,
  kind TEXT NOT NULL,                    -- vaccine | deworm | other
  name TEXT NOT NULL,                    -- 例：狂犬病疫苗、心絲蟲藥
  date_given TEXT NOT NULL,
  next_due TEXT,                         -- 下次到期日，NULL = 不提醒
  remind_days INTEGER NOT NULL DEFAULT 7,-- 提前幾天提醒（0 = 只在當天）
  notified_before INTEGER NOT NULL DEFAULT 0,
  notified_due INTEGER NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  member_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_care_pet ON care_records (pet_id, name, date_given);

CREATE TABLE IF NOT EXISTS symptom_logs (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL,
  pet_id TEXT NOT NULL,
  at TEXT NOT NULL,                      -- 台灣時間 YYYY-MM-DDTHH:MM
  tags TEXT NOT NULL DEFAULT '[]',
  severity INTEGER NOT NULL DEFAULT 1,   -- 1 輕微 2 中等 3 嚴重
  note TEXT NOT NULL DEFAULT '',
  member_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_symptoms_pet ON symptom_logs (pet_id, at);

CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL,
  owner_type TEXT NOT NULL,              -- visit | symptom
  owner_id TEXT NOT NULL,
  data TEXT NOT NULL,                    -- 壓縮後的 JPEG data URL
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_attach_owner ON attachments (owner_type, owner_id);
