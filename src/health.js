// 健康紀錄：看診、疫苗／驅蟲、症狀日誌、獸醫摘要
import { uid, nowIso, json, fail, taipei, ymd, slotOf, addDays, parseMed, slotsForDate } from './util.js';
import { notifyHousehold } from './push.js';

export const DEFAULT_SYMPTOMS = [
  '嘔吐', '拉肚子', '軟便', '食慾不好', '沒精神', '咳嗽', '打噴嚏',
  '搔癢', '掉毛', '喝水變多', '尿尿異常', '跛腳', '眼睛分泌物', '發抖',
];
const KINDS = ['vaccine', 'deworm', 'other'];
const KIND_LABEL = { vaccine: '💉', deworm: '🐛', other: '📌' };
const MAX_PHOTOS = 4;
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
const dayDiff = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 86400000); // a - b
const md = (d) => `${+d.slice(5, 7)}/${+d.slice(8, 10)}`;
const str = (v, n) => (v ?? '').toString().trim().slice(0, n);

/** 每個毛孩 + 名稱只看最新一筆（例：今年打的狂犬病疫苗取代去年的） */
const LATEST_CARE = `
  SELECT c.* FROM care_records c
   WHERE NOT EXISTS (SELECT 1 FROM care_records c2
     WHERE c2.pet_id = c.pet_id AND c2.name = c.name
       AND (c2.date_given > c.date_given OR (c2.date_given = c.date_given AND c2.created_at > c.created_at)))`;

export function symptomTags(h) {
  try { const t = JSON.parse(h.symptom_tags || 'null'); if (Array.isArray(t) && t.length) return t; } catch {}
  return DEFAULT_SYMPTOMS;
}

// ---------- 首頁提醒條 ----------
export async function healthAlerts(env, h) {
  const today = ymd(taipei());
  const { results: care } = await env.DB.prepare(
    `SELECT x.* FROM (${LATEST_CARE}) x JOIN pets p ON p.id = x.pet_id
      WHERE x.household_id = ? AND p.archived = 0 AND x.next_due IS NOT NULL`
  ).bind(h.id).all();
  const alerts = [];
  for (const c of care) {
    const days = dayDiff(c.next_due, today);
    if (days <= Math.max(c.remind_days, 0)) {
      alerts.push({ type: 'care', kind: c.kind, id: c.id, pet_id: c.pet_id, name: c.name, due: c.next_due, days });
    }
  }
  const { results: visits } = await env.DB.prepare(
    `SELECT v.* FROM vet_visits v JOIN pets p ON p.id = v.pet_id
      WHERE v.household_id = ? AND p.archived = 0 AND v.next_visit >= ? AND v.next_visit <= ?`
  ).bind(h.id, today, addDays(today, 3)).all();
  for (const v of visits) {
    alerts.push({ type: 'visit', id: v.id, pet_id: v.pet_id, name: v.hospital || '回診', due: v.next_visit, days: dayDiff(v.next_visit, today) });
  }
  return alerts.sort((a, b) => a.days - b.days);
}

// ---------- 排程：到期提醒（早上 9 點到晚上 10 點之間） ----------
export async function healthTick(env, now = new Date()) {
  const t = taipei(now);
  const hour = t.getUTCHours();
  if (hour < 9 || hour >= 22) return { skipped: 'quiet-hours' };
  const today = ymd(t);
  let sent = 0;

  const { results: care } = await env.DB.prepare(
    `SELECT x.*, p.name AS pet_name FROM (${LATEST_CARE}) x JOIN pets p ON p.id = x.pet_id
      WHERE p.archived = 0 AND x.next_due IS NOT NULL AND x.notified_due = 0 AND x.next_due <= ?`
  ).bind(addDays(today, 60)).all();
  for (const c of care) {
    const days = dayDiff(c.next_due, today);
    const ic = KIND_LABEL[c.kind] || '📌';
    if (days <= 0) {
      await notifyHousehold(env, c.household_id, {
        title: days === 0 ? `${ic} ${c.pet_name} 的「${c.name}」今天到期` : `${ic} ${c.pet_name} 的「${c.name}」已經過期 ${-days} 天`,
        body: `原本預計 ${md(c.next_due)}，記得安排時間處理喔！`,
        kind: 'care', tag: 'care-' + c.id,
      });
      await env.DB.prepare('UPDATE care_records SET notified_due = 1, notified_before = 1 WHERE id = ?').bind(c.id).run();
      sent++;
    } else if (c.remind_days > 0 && days <= c.remind_days && !c.notified_before) {
      await notifyHousehold(env, c.household_id, {
        title: `${ic} ${c.pet_name} 的「${c.name}」${days} 天後到期`,
        body: `到期日是 ${md(c.next_due)}，可以先預約獸醫囉。`,
        kind: 'care', tag: 'care-' + c.id,
      });
      await env.DB.prepare('UPDATE care_records SET notified_before = 1 WHERE id = ?').bind(c.id).run();
      sent++;
    }
  }

  const { results: visits } = await env.DB.prepare(
    `SELECT v.*, p.name AS pet_name FROM vet_visits v JOIN pets p ON p.id = v.pet_id
      WHERE p.archived = 0 AND v.next_notified = 0 AND v.next_visit >= ? AND v.next_visit <= ?`
  ).bind(today, addDays(today, 1)).all();
  for (const v of visits) {
    const days = dayDiff(v.next_visit, today);
    await notifyHousehold(env, v.household_id, {
      title: `🏥 ${days === 0 ? '今天' : '明天'}要帶 ${v.pet_name} 回診`,
      body: `${v.hospital ? v.hospital + '・' : ''}${md(v.next_visit)}${v.reason ? `\n上次看診：${v.reason}` : ''}`,
      kind: 'visit', tag: 'visit-' + v.id,
    });
    await env.DB.prepare('UPDATE vet_visits SET next_notified = 1 WHERE id = ?').bind(v.id).run();
    sent++;
  }
  return { sent };
}

// ---------- 附件 ----------
function cleanPhotos(list) {
  if (!Array.isArray(list)) return null; // null = 不變更
  return list.slice(0, MAX_PHOTOS).filter((p) =>
    (p && typeof p.id === 'string') ||
    (p && typeof p.data === 'string' && p.data.startsWith('data:image/') && p.data.length < 700000));
}
async function savePhotos(env, h, ownerType, ownerId, photos) {
  if (!photos) return;
  const keep = photos.filter((p) => p.id).map((p) => p.id);
  const { results: existing } = await env.DB.prepare('SELECT id FROM attachments WHERE owner_type = ? AND owner_id = ?')
    .bind(ownerType, ownerId).all();
  const stmts = existing.filter((e) => !keep.includes(e.id))
    .map((e) => env.DB.prepare('DELETE FROM attachments WHERE id = ?').bind(e.id));
  for (const p of photos.filter((x) => x.data)) {
    stmts.push(env.DB.prepare('INSERT INTO attachments (id, household_id, owner_type, owner_id, data, created_at) VALUES (?,?,?,?,?,?)')
      .bind(uid(), h.id, ownerType, ownerId, p.data, nowIso()));
  }
  if (stmts.length) await env.DB.batch(stmts);
}
const photosOf = async (env, type, id) => (await env.DB.prepare(
  'SELECT id, data FROM attachments WHERE owner_type = ? AND owner_id = ? ORDER BY created_at'
).bind(type, id).all()).results;
const deletePhotos = (env, type, id) => env.DB.prepare('DELETE FROM attachments WHERE owner_type = ? AND owner_id = ?').bind(type, id).run();

function cleanVisit(b) {
  if (!isDate(b.date)) throw new Error('請選擇看診日期');
  const cost = b.cost === '' || b.cost == null ? null : Math.round(Number(b.cost));
  return {
    date: b.date, hospital: str(b.hospital, 40), reason: str(b.reason, 100), diagnosis: str(b.diagnosis, 2000),
    cost: Number.isFinite(cost) ? cost : null, next_visit: isDate(b.next_visit) ? b.next_visit : null,
  };
}
function cleanCare(b) {
  if (!str(b.name, 40)) throw new Error('請輸入名稱，例如「狂犬病疫苗」');
  if (!isDate(b.date_given)) throw new Error('請選擇施打／給藥日期');
  const next = isDate(b.next_due) ? b.next_due : null;
  if (next && next <= b.date_given) throw new Error('下次到期日要在這次之後');
  return {
    kind: KINDS.includes(b.kind) ? b.kind : 'other', name: str(b.name, 40), date_given: b.date_given, next_due: next,
    remind_days: Math.max(0, Math.min(60, Math.round(Number(b.remind_days) || 0))), notes: str(b.notes, 300),
  };
}
function cleanSymptom(b) {
  const tags = Array.isArray(b.tags) ? [...new Set(b.tags.map((x) => str(x, 12)).filter(Boolean))].slice(0, 10) : [];
  const note = str(b.note, 1000);
  if (!tags.length && !note) throw new Error('請選擇症狀或寫一點描述');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(b.at || '')) throw new Error('請選擇時間');
  return { at: b.at, tags: JSON.stringify(tags), severity: [1, 2, 3].includes(Number(b.severity)) ? Number(b.severity) : 1, note };
}

// ---------- API ----------
export async function handleHealth(env, url, { h, me, path, method, body }) {
  const db = env.DB;
  const ownPet = async (id) => db.prepare('SELECT * FROM pets WHERE id = ? AND household_id = ?').bind(id, h.id).first();
  let m;

  if (path === '/symptom-tags' && method === 'PATCH') {
    const tags = Array.isArray(body.tags) ? [...new Set(body.tags.map((x) => str(x, 12)).filter(Boolean))].slice(0, 40) : [];
    await db.prepare('UPDATE households SET symptom_tags = ? WHERE id = ?').bind(tags.length ? JSON.stringify(tags) : null, h.id).run();
    return json({ ok: true });
  }

  // 某隻毛孩的所有健康紀錄（不含照片本體）
  if ((m = path.match(/^\/pets\/([\w-]+)\/health$/)) && method === 'GET') {
    const pet = await ownPet(m[1]);
    if (!pet) return fail('找不到這隻毛孩', 404);
    const [visits, care, symptoms, latest] = await Promise.all([
      db.prepare(`SELECT v.*, mb.nickname, (SELECT COUNT(*) FROM attachments a WHERE a.owner_type='visit' AND a.owner_id=v.id) AS photo_count
        FROM vet_visits v LEFT JOIN members mb ON mb.id = v.member_id WHERE v.pet_id = ? ORDER BY v.date DESC, v.created_at DESC`).bind(pet.id).all(),
      db.prepare(`SELECT c.*, mb.nickname FROM care_records c LEFT JOIN members mb ON mb.id = c.member_id
        WHERE c.pet_id = ? ORDER BY c.date_given DESC, c.created_at DESC`).bind(pet.id).all(),
      db.prepare(`SELECT s.*, mb.nickname, (SELECT COUNT(*) FROM attachments a WHERE a.owner_type='symptom' AND a.owner_id=s.id) AS photo_count
        FROM symptom_logs s LEFT JOIN members mb ON mb.id = s.member_id WHERE s.pet_id = ? ORDER BY s.at DESC LIMIT 200`).bind(pet.id).all(),
      db.prepare(`SELECT id FROM (${LATEST_CARE}) WHERE pet_id = ?`).bind(pet.id).all(),
    ]);
    const latestIds = new Set(latest.results.map((r) => r.id));
    return json({
      visits: visits.results,
      care: care.results.map((c) => ({ ...c, latest: latestIds.has(c.id) })),
      symptoms: symptoms.results.map((s) => ({ ...s, tags: JSON.parse(s.tags) })),
    });
  }

  // 看診
  if (path === '/visits' && method === 'POST') {
    const pet = await ownPet(body.pet_id);
    if (!pet) return fail('找不到這隻毛孩');
    let v; try { v = cleanVisit(body); } catch (e) { return fail(e.message); }
    const id = uid();
    await db.prepare(`INSERT INTO vet_visits (id, household_id, pet_id, date, hospital, reason, diagnosis, cost, next_visit, member_id, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).bind(id, h.id, pet.id, v.date, v.hospital, v.reason, v.diagnosis, v.cost, v.next_visit, me?.id || null, nowIso()).run();
    await savePhotos(env, h, 'visit', id, cleanPhotos(body.photos));
    return json({ id });
  }
  if ((m = path.match(/^\/visits\/([\w-]+)$/))) {
    const row = await db.prepare(`SELECT v.*, mb.nickname FROM vet_visits v LEFT JOIN members mb ON mb.id = v.member_id
      WHERE v.id = ? AND v.household_id = ?`).bind(m[1], h.id).first();
    if (!row) return fail('找不到這筆看診紀錄', 404);
    if (method === 'GET') return json({ ...row, photos: await photosOf(env, 'visit', row.id) });
    if (method === 'PATCH') {
      let v; try { v = cleanVisit(body); } catch (e) { return fail(e.message); }
      await db.prepare(`UPDATE vet_visits SET date=?, hospital=?, reason=?, diagnosis=?, cost=?, next_visit=?,
        next_notified = CASE WHEN next_visit IS ? THEN next_notified ELSE 0 END WHERE id = ?`)
        .bind(v.date, v.hospital, v.reason, v.diagnosis, v.cost, v.next_visit, v.next_visit, row.id).run();
      await savePhotos(env, h, 'visit', row.id, cleanPhotos(body.photos));
      return json({ ok: true });
    }
    if (method === 'DELETE') {
      await db.prepare('DELETE FROM vet_visits WHERE id = ?').bind(row.id).run();
      await deletePhotos(env, 'visit', row.id);
      return json({ ok: true });
    }
  }

  // 疫苗／驅蟲
  if (path === '/care' && method === 'POST') {
    const pet = await ownPet(body.pet_id);
    if (!pet) return fail('找不到這隻毛孩');
    let c; try { c = cleanCare(body); } catch (e) { return fail(e.message); }
    const id = uid();
    await db.prepare(`INSERT INTO care_records (id, household_id, pet_id, kind, name, date_given, next_due, remind_days, notes, member_id, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).bind(id, h.id, pet.id, c.kind, c.name, c.date_given, c.next_due, c.remind_days, c.notes, me?.id || null, nowIso()).run();
    return json({ id });
  }
  if ((m = path.match(/^\/care\/([\w-]+)$/))) {
    const row = await db.prepare('SELECT * FROM care_records WHERE id = ? AND household_id = ?').bind(m[1], h.id).first();
    if (!row) return fail('找不到這筆紀錄', 404);
    if (method === 'PATCH') {
      let c; try { c = cleanCare(body); } catch (e) { return fail(e.message); }
      await db.prepare(`UPDATE care_records SET kind=?, name=?, date_given=?, next_due=?, remind_days=?, notes=?,
        notified_before=0, notified_due=0 WHERE id = ?`).bind(c.kind, c.name, c.date_given, c.next_due, c.remind_days, c.notes, row.id).run();
      return json({ ok: true });
    }
    if (method === 'DELETE') {
      await db.prepare('DELETE FROM care_records WHERE id = ?').bind(row.id).run();
      return json({ ok: true });
    }
  }

  // 症狀
  if (path === '/symptoms' && method === 'POST') {
    const pet = await ownPet(body.pet_id);
    if (!pet) return fail('找不到這隻毛孩');
    let s; try { s = cleanSymptom(body); } catch (e) { return fail(e.message); }
    const id = uid();
    await db.prepare(`INSERT INTO symptom_logs (id, household_id, pet_id, at, tags, severity, note, member_id, created_at)
      VALUES (?,?,?,?,?,?,?,?,?)`).bind(id, h.id, pet.id, s.at, s.tags, s.severity, s.note, me?.id || null, nowIso()).run();
    await savePhotos(env, h, 'symptom', id, cleanPhotos(body.photos));
    return json({ id });
  }
  if ((m = path.match(/^\/symptoms\/([\w-]+)$/))) {
    const row = await db.prepare(`SELECT s.*, mb.nickname FROM symptom_logs s LEFT JOIN members mb ON mb.id = s.member_id
      WHERE s.id = ? AND s.household_id = ?`).bind(m[1], h.id).first();
    if (!row) return fail('找不到這筆症狀紀錄', 404);
    if (method === 'GET') return json({ ...row, tags: JSON.parse(row.tags), photos: await photosOf(env, 'symptom', row.id) });
    if (method === 'PATCH') {
      let s; try { s = cleanSymptom(body); } catch (e) { return fail(e.message); }
      await db.prepare('UPDATE symptom_logs SET at=?, tags=?, severity=?, note=? WHERE id = ?').bind(s.at, s.tags, s.severity, s.note, row.id).run();
      await savePhotos(env, h, 'symptom', row.id, cleanPhotos(body.photos));
      return json({ ok: true });
    }
    if (method === 'DELETE') {
      await db.prepare('DELETE FROM symptom_logs WHERE id = ?').bind(row.id).run();
      await deletePhotos(env, 'symptom', row.id);
      return json({ ok: true });
    }
  }

  // 獸醫摘要
  if ((m = path.match(/^\/pets\/([\w-]+)\/summary$/)) && method === 'GET') {
    const pet = await ownPet(m[1]);
    if (!pet) return fail('找不到這隻毛孩', 404);
    const days = [30, 90, 180].includes(Number(url.searchParams.get('days'))) ? Number(url.searchParams.get('days')) : 30;
    const t = taipei();
    const today = ymd(t);
    const nowSlot = slotOf(t);
    const from = addDays(today, -(days - 1));

    const { results: medRows } = await db.prepare(
      `SELECT m.*, f.name AS form_name, f.unit, f.emoji FROM meds m JOIN dosage_forms f ON f.id = m.form_id
        WHERE m.pet_id = ? AND (m.active = 1 OR m.end_date >= ?)`
    ).bind(pet.id, from).all();
    const { results: doseRows } = await db.prepare(
      `SELECT d.med_id, d.slot, d.status FROM doses d JOIN meds m ON m.id = d.med_id WHERE m.pet_id = ? AND d.slot >= ?`
    ).bind(pet.id, from + 'T').all();
    const { results: doseLog } = await db.prepare(`
      SELECT d.slot, d.status, d.amount, d.done_at, d.note, COALESCE(d.caregiver, mb.nickname) AS nickname, m.name, f.unit
      FROM doses d JOIN meds m ON m.id = d.med_id LEFT JOIN dosage_forms f ON f.id = m.form_id
      LEFT JOIN members mb ON mb.id = d.member_id
      WHERE m.pet_id = ? AND d.slot >= ? AND d.slot < ? AND d.status IN ('given', 'skipped')
      ORDER BY d.slot DESC`).bind(pet.id, from + 'T', today + 'U').all();
    const doseMap = new Map(doseRows.map((d) => [d.med_id + '|' + d.slot, d.status]));
    const meds = medRows.map((r) => {
      const med = parseMed(r);
      const stats = { given: 0, skipped: 0, missed: 0, total: 0 };
      for (let d = from; d <= today; d = addDays(d, 1)) {
        for (const slot of slotsForDate({ ...med, active: 1 }, d)) {
          if (slot > nowSlot) continue;
          if (!med.active && slot.slice(0, 10) > (med.end_date || today)) continue;
          stats.total++;
          const st = doseMap.get(med.id + '|' + slot);
          if (st === 'given') stats.given++;
          else if (st === 'skipped') stats.skipped++;
          else stats.missed++;
        }
      }
      return {
        name: med.name, dose: med.dose, unit: r.unit, form: r.form_name, emoji: r.emoji, notes: med.notes,
        schedule_type: med.schedule_type, times: med.times, weekdays: med.weekdays, monthdays: med.monthdays,
        start_date: med.start_date, end_date: med.end_date, active: !!med.active, stats,
      };
    });
    const [care, symptoms, visits, recentVisits] = await Promise.all([
      db.prepare(`SELECT * FROM (${LATEST_CARE}) WHERE pet_id = ? ORDER BY kind, name`).bind(pet.id).all(),
      db.prepare(`SELECT s.*, mb.nickname FROM symptom_logs s LEFT JOIN members mb ON mb.id = s.member_id
        WHERE s.pet_id = ? AND s.at >= ? ORDER BY s.at DESC`).bind(pet.id, from).all(),
      db.prepare(`SELECT * FROM vet_visits WHERE pet_id = ? AND date >= ? ORDER BY date DESC`).bind(pet.id, from).all(),
      db.prepare(`SELECT * FROM vet_visits WHERE pet_id = ? ORDER BY date DESC LIMIT 3`).bind(pet.id).all(),
    ]);
    const visitList = visits.results.length ? visits.results : recentVisits.results;
    return json({
      household: h.name, generated: today, from, days,
      pet: { name: pet.name, species: pet.species, photo: pet.photo },
      meds, doseLog, care: care.results,
      symptoms: symptoms.results.map((s) => ({ ...s, tags: JSON.parse(s.tags) })),
      visits: visitList, visits_in_range: visits.results.length > 0,
    });
  }

  return null;
}
