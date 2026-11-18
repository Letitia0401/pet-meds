import { uid, nowIso } from './util.js';

// The conflict guard and inventory triggers run in the same SQLite statement.
export async function recordDose(db, med, slot, status, { member, caregiver, note = '' } = {}) {
  return db.prepare(`INSERT INTO doses (id, household_id, med_id, slot, status, amount, member_id, done_at, reminders_sent, caregiver, note)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 99, ?, ?)
    ON CONFLICT (med_id, slot) DO UPDATE SET status = excluded.status, amount = excluded.amount,
      member_id = excluded.member_id, done_at = excluded.done_at, caregiver = excluded.caregiver, note = excluded.note
    WHERE doses.status <> excluded.status AND (doses.status = 'pending' OR excluded.status = 'pending')
    RETURNING status, done_at`)
    .bind(uid(), med.household_id, med.id, slot, status, status === 'given' ? med.dose : 0,
      status === 'pending' ? null : member || null, status === 'pending' ? null : nowIso(),
      status === 'pending' ? null : caregiver || null, status === 'pending' ? '' : note).first();
}
