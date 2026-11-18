CREATE TABLE care_reports (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES care_trips(id),
  at TEXT NOT NULL,
  note TEXT NOT NULL
);
CREATE INDEX care_reports_trip ON care_reports(trip_id, at);
