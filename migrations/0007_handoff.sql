ALTER TABLE doses ADD COLUMN note TEXT NOT NULL DEFAULT '';
ALTER TABLE doses ADD COLUMN caregiver TEXT;
ALTER TABLE todo_done ADD COLUMN caregiver TEXT;

CREATE TRIGGER dose_stock_insert AFTER INSERT ON doses
WHEN NEW.status = 'given'
BEGIN
  UPDATE meds SET stock = ROUND(stock - NEW.amount, 8)
    WHERE id = NEW.med_id AND stock IS NOT NULL;
END;

CREATE TRIGGER dose_stock_update AFTER UPDATE OF status ON doses
WHEN OLD.status <> NEW.status
BEGIN
  UPDATE meds SET stock = ROUND(stock
    + CASE WHEN OLD.status = 'given' THEN COALESCE(OLD.amount, 0) ELSE 0 END
    - CASE WHEN NEW.status = 'given' THEN COALESCE(NEW.amount, 0) ELSE 0 END, 8)
    WHERE id = NEW.med_id AND stock IS NOT NULL;
END;

CREATE TABLE care_trips (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL,
  pet_id TEXT NOT NULL,
  caregiver TEXT NOT NULL,
  begins TEXT NOT NULL,
  ends TEXT NOT NULL,
  instructions TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);
CREATE INDEX care_trips_house ON care_trips(household_id, created_at);
CREATE TABLE care_tasks (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES care_trips(id),
  kind TEXT NOT NULL CHECK(kind IN ('dose','todo','meal')),
  source_id TEXT,
  slot TEXT NOT NULL,
  title TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  done_at TEXT,
  note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX care_tasks_trip ON care_tasks(trip_id, slot);
