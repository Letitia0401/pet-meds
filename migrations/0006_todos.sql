-- 待辦事項（帶去散步、買乾糧、買罐罐…），可設定重複
CREATE TABLE IF NOT EXISTS todos (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL,
  title TEXT NOT NULL,
  emoji TEXT NOT NULL DEFAULT '📝',
  pet_id TEXT,                          -- 空白 = 全家
  repeat TEXT NOT NULL DEFAULT 'none',  -- none | daily | weekly | monthly
  times TEXT NOT NULL DEFAULT '[]',     -- ["07:00","18:00"]，空 = 整天
  weekdays TEXT NOT NULL DEFAULT '[]',
  monthday INTEGER,
  date TEXT NOT NULL,                   -- 一次性：哪一天；重複：從哪天開始
  active INTEGER NOT NULL DEFAULT 1,
  member_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_todos_house ON todos (household_id, active);

CREATE TABLE IF NOT EXISTS todo_done (
  todo_id TEXT NOT NULL,
  household_id TEXT NOT NULL,
  slot TEXT NOT NULL,                   -- YYYY-MM-DD 或 YYYY-MM-DDTHH:MM
  member_id TEXT,
  done_at TEXT NOT NULL,
  PRIMARY KEY (todo_id, slot)
);
CREATE INDEX IF NOT EXISTS idx_todo_done_house ON todo_done (household_id, slot);
