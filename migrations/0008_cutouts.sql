-- AR 用的寶貝貼紙（去背後的 PNG），全家共用；分開放，避免每次載入首頁都帶著大圖
CREATE TABLE IF NOT EXISTS pet_cutouts (
  pet_id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL,
  data TEXT NOT NULL,            -- 去背 PNG data URL
  member_id TEXT,
  updated_at TEXT NOT NULL
);
