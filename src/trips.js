import { addDays, fail, json, nowIso, parseMed, randomToken, sha256, slotOf, slotsForDate, taipei, uid } from './util.js';
import { occursOn, parse as parseTodo, slotsOf } from './todos.js';
import { recordDose } from './doses.js';

const text = (v, n) => String(v ?? '').trim().slice(0, n);
const validSlot = (v) => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return false;
  const d = new Date(v + 'Z');
  return Number.isFinite(+d) && d.toISOString().slice(0, 16) === v;
};

async function tasksFor(db, trip) {
  return (await db.prepare(`
    SELECT t.id, t.kind, t.slot, t.title, t.detail,
      CASE t.kind WHEN 'dose' THEN COALESCE(d.status, 'pending')
        WHEN 'todo' THEN IIF(td.done_at IS NULL, 'pending', 'given')
        ELSE IIF(t.done_at IS NULL, 'pending', 'given') END status,
      COALESCE(d.done_at, td.done_at, t.done_at) AS done_at,
      COALESCE(d.caregiver, dm.nickname, td.caregiver, tm.nickname, IIF(t.done_at IS NULL, NULL, c.caregiver)) AS nickname,
      COALESCE(d.note, t.note) AS note
    FROM care_tasks t JOIN care_trips c ON c.id = t.trip_id
      LEFT JOIN doses d ON t.kind = 'dose' AND d.med_id = t.source_id AND d.slot = t.slot
      LEFT JOIN members dm ON dm.id = d.member_id
      LEFT JOIN todo_done td ON t.kind = 'todo' AND td.todo_id = t.source_id AND td.slot = t.slot
      LEFT JOIN members tm ON tm.id = td.member_id
    WHERE t.trip_id = ? ORDER BY t.slot, t.kind, t.title`).bind(trip.id).all()).results;
}

async function details(db, trip, mode) {
  const { id, pet_name, caregiver, begins, ends, instructions, pet_id } = trip;
  const symptoms = (await db.prepare('SELECT at, note FROM care_reports WHERE trip_id = ? ORDER BY at DESC').bind(id).all()).results;
  return json({ trip: { id, pet_name, caregiver, begins, ends, instructions, pet_id }, tasks: await tasksFor(db, trip), symptoms, mode });
}

export async function handleTrips(env, { path, method, body, h, guest, checkLowStock }) {
  const db = env.DB;
  const now = slotOf(taipei());
  const base = 'SELECT c.*, p.name AS pet_name FROM care_trips c JOIN pets p ON p.id = c.pet_id';
  if (!h) {
    if (!guest || !/^[\w-]{32}$/.test(guest)) return fail('照護連結無效', 401);
    const trip = await db.prepare(base + ' WHERE c.token_hash = ?').bind(await sha256(guest)).first();
    if (!trip || now > trip.ends) return fail('照護連結已失效', 410);
    if (path === '/care-guest/view' && method === 'GET') return details(db, trip, now < trip.begins ? 'upcoming' : 'active');
    if (now < trip.begins) return fail('照護還沒開始', 403);
    if (path === '/care-guest/symptom' && method === 'POST') {
      const note = text(body.note, 500);
      if (!note) return fail('請描述毛孩的狀況');
      const id = uid();
      await db.batch([
        db.prepare('INSERT INTO care_reports (id, trip_id, at, note) VALUES (?,?,?,?)').bind(id, trip.id, now, note),
        db.prepare('INSERT INTO symptom_logs (id, household_id, pet_id, at, tags, severity, note, created_at) VALUES (?,?,?,?,?,?,?,?)')
          .bind(id, trip.household_id, trip.pet_id, now, '["照護回報"]', 1, trip.caregiver + '：' + note, nowIso()),
      ]);
    } else if (path === '/care-guest/task' && method === 'POST') {
      const task = await db.prepare('SELECT * FROM care_tasks WHERE id = ? AND trip_id = ?').bind(text(body.id, 64), trip.id).first();
      if (!task) return fail('找不到這項照護', 404);
      if (task.slot.slice(0, 10) > now.slice(0, 10)) return fail('請在照護日期當天回報');
      const note = text(body.note, 500);
      if (task.kind === 'dose') {
        const med = await db.prepare('SELECT * FROM meds WHERE id = ? AND household_id = ? AND pet_id = ?').bind(task.source_id, trip.household_id, trip.pet_id).first();
        if (!med || !slotsForDate(parseMed(med), task.slot.slice(0, 10)).includes(task.slot) ||
            `${med.name}|${med.dose}|${med.form_id}` !== task.detail) return fail('用藥排程或劑量已變更，請聯絡家人', 409);
        const saved = await recordDose(db, med, task.slot, body.skip ? 'skipped' : 'given', { caregiver: trip.caregiver, note });
        if (saved) {
          const household = await db.prepare('SELECT * FROM households WHERE id = ?').bind(trip.household_id).first();
          await checkLowStock(env, await db.prepare('SELECT * FROM meds WHERE id = ?').bind(med.id).first(), household);
        }
      } else if (task.kind === 'todo') {
        await db.batch([
          db.prepare('INSERT OR IGNORE INTO todo_done (todo_id, household_id, slot, caregiver, done_at) VALUES (?,?,?,?,?)')
            .bind(task.source_id, trip.household_id, task.slot, trip.caregiver, nowIso()),
          db.prepare('UPDATE care_tasks SET note = ? WHERE id = ? AND changes() = 1').bind(note, task.id),
        ]);
      } else {
        await db.prepare('UPDATE care_tasks SET done_at = ?, note = ? WHERE id = ? AND done_at IS NULL').bind(nowIso(), note, task.id).run();
      }
    } else return fail('找不到這個功能', 404);
    return details(db, trip, 'active');
  }

  if (path === '/care-trips/active' && method === 'GET') {
    const { results: trips } = await db.prepare(`${base}
      WHERE c.household_id = ? AND c.begins <= ? AND c.ends >= ?
      ORDER BY c.begins DESC`).bind(h.id, now, now).all();
    const today = now.slice(0, 10);
    const summaries = await Promise.all(trips.map(async (trip) => {
      const pending = (await tasksFor(db, trip)).filter((task) => task.status === 'pending');
      const overdue = pending.filter((task) => task.slot.length === 10 ? task.slot < today : task.slot <= now);
      const todayOpen = pending.filter((task) => task.slot.startsWith(today));
      const next = pending.find((task) => task.slot.length > 10 && task.slot > now);
      return {
        id: trip.id, pet_name: trip.pet_name, caregiver: trip.caregiver,
        today_open: todayOpen.length, overdue: overdue.length,
        outstanding: overdue[0] ? { slot: overdue[0].slot, title: overdue[0].title } : null,
        next: next ? { slot: next.slot, title: next.title } : null,
      };
    }));
    return json({ trips: summaries });
  }

  if (path === '/care-trips' && method === 'GET') {
    const { results } = await db.prepare(`${base} WHERE c.household_id = ? ORDER BY c.created_at DESC`).bind(h.id).all();
    return json({ trips: results.map(({ id, pet_name, caregiver, begins, ends }) => ({ id, pet_name, caregiver, begins, ends })) });
  }
  const id = path.match(/^\/care-trips\/([\w-]+)(?:\/(link))?$/);
  if (id) {
    const trip = await db.prepare(base + ' WHERE c.household_id = ? AND c.id = ?').bind(h.id, id[1]).first();
    if (!trip) return fail('找不到這次外出照護', 404);
    if (method === 'GET' && !id[2]) return details(db, trip);
    if (method === 'POST' && id[2]) {
      if (now > trip.ends) return fail('這次外出已結束');
      const token = randomToken();
      await db.prepare('UPDATE care_trips SET token_hash = ? WHERE id = ?').bind(await sha256(token), trip.id).run();
      return json({ token });
    }
  }
  if (path !== '/care-trips' || method !== 'POST') return fail('找不到這個功能', 404);
  const { begins, ends } = body;
  if (!validSlot(begins) || !validSlot(ends) || begins >= ends || ends <= now || ends.slice(0, 10) > addDays(begins.slice(0, 10), 14)) return fail('請設定有效的台灣時間，外出最多 15 個日曆日');
  const caregiver = text(body.caregiver, 30);
  if (!caregiver) return fail('請輸入照顧者的名字');
  const pet = await db.prepare('SELECT id FROM pets WHERE id = ? AND household_id = ? AND archived = 0').bind(text(body.pet, 64), h.id).first();
  if (!pet) return fail('請選擇毛孩');
  const meals = (Array.isArray(body.meals) ? body.meals : []).slice(0, 4).filter((m) => m && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(m.time) && text(m.title, 80));
  const { results: meds } = await db.prepare(`SELECT m.*, f.unit FROM meds m JOIN dosage_forms f ON f.id = m.form_id
    WHERE m.household_id = ? AND m.pet_id = ? AND m.active = 1`).bind(h.id, pet.id).all();
  const { results: todos } = await db.prepare('SELECT * FROM todos WHERE household_id = ? AND pet_id = ? AND active = 1').bind(h.id, pet.id).all();
  const token = randomToken(), trip = uid(), tasks = [];
  for (let day = begins.slice(0, 10); day <= ends.slice(0, 10); day = addDays(day, 1)) {
    const push = (kind, src, slot, title, detail = '') => {
      const inTrip = slot.length === 10 ? slot >= begins.slice(0, 10) && slot <= ends.slice(0, 10) : slot >= begins && slot <= ends;
      if (inTrip) tasks.push({ kind, src, slot, title, detail });
    };
    for (const m of meds) for (const slot of slotsForDate(parseMed(m), day)) push('dose', m.id, slot, `${m.name}・${m.dose} ${m.unit}`, `${m.name}|${m.dose}|${m.form_id}`);
    for (const t of todos.map(parseTodo)) if (occursOn(t, day)) for (const slot of slotsOf(t, day)) push('todo', t.id, slot, t.title);
    for (const m of meals) push('meal', null, day + 'T' + m.time, text(m.title, 80));
  }
  if (tasks.length > 300) return fail('照護清單太長，請縮短期間');
  await db.batch([
    db.prepare('INSERT INTO care_trips (id, household_id, pet_id, caregiver, begins, ends, instructions, token_hash, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .bind(trip, h.id, pet.id, caregiver, begins, ends, text(body.instructions, 1500), await sha256(token), nowIso()),
    ...tasks.map((t) => db.prepare('INSERT INTO care_tasks (id, trip_id, kind, source_id, slot, title, detail) VALUES (?,?,?,?,?,?,?)')
      .bind(uid(), trip, t.kind, t.src, t.slot, t.title, t.detail)),
  ]);
  return json({ id: trip, token });
}
