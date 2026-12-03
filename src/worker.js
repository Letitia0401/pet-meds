// 寵物吃藥通知系統 — Cloudflare Worker（API + 每分鐘排程推播）
import { notifyHousehold } from './push.js';

import {
  TZ_OFFSET_MIN, FOLLOW_UPS, FOLLOW_UP_MIN, DEFAULT_FORMS, uid, nowIso, json, fail,
  randomToken, sha256, taipei, pad, ymd, hm, slotOf, addDays, fmtNum,
  parseMed, slotsForDate, daysLeft,
} from './util.js';
import { handleHealth, healthTick, healthAlerts, symptomTags } from './health.js';
import { handleLife, addWeight } from './life.js';
import { handleTodos, petStats } from './todos.js';
import { handleAdvisor, aiProvider } from './advisor.js';
import { handleMemories } from './memories.js';

export { slotsForDate };

async function checkLowStock(env, med, household) {
  const m = med.times ? med : parseMed(med);
  const left = daysLeft(m);
  if (left == null || m.low_stock_notified) return;
  if (left <= household.low_stock_days) {
    const pet = await env.DB.prepare('SELECT name FROM pets WHERE id = ?').bind(m.pet_id).first();
    const form = await env.DB.prepare('SELECT unit FROM dosage_forms WHERE id = ?').bind(m.form_id).first();
    await env.DB.prepare('UPDATE meds SET low_stock_notified = 1 WHERE id = ?').bind(m.id).run();
    await notifyHousehold(env, household.id, {
      title: `📦 ${pet?.name || ''} 的「${m.name}」快吃完了`,
      body: `剩 ${fmtNum(m.stock)} ${form?.unit || ''}，大約只夠 ${Math.max(0, Math.floor(left))} 天，記得買藥或回診喔！`,
      kind: 'stock',
      tag: 'stock-' + m.id,
    });
  }
}

// ---------- 排程：每分鐘跑一次 ----------
export async function tick(env, now = new Date()) {
  const t = taipei(now);
  const nowSlot = slotOf(t);
  const windowStart = slotOf(taipei(new Date(now.getTime() - 10 * 60000)));
  const today = ymd(t);

  // 1) 把剛到時間的時段建立成「待餵」紀錄
  const { results: medRows } = await env.DB.prepare(
    `SELECT m.* FROM meds m JOIN pets p ON p.id = m.pet_id WHERE m.active = 1 AND p.archived = 0 AND p.passed_on IS NULL`
  ).all();
  const inserts = [];
  for (const row of medRows) {
    const med = parseMed(row);
    for (const date of [addDays(today, -1), today]) {
      for (const slot of slotsForDate(med, date)) {
        if (slot <= nowSlot && slot > windowStart) {
          inserts.push(env.DB.prepare(
            'INSERT OR IGNORE INTO doses (id, household_id, med_id, slot) VALUES (?,?,?,?)'
          ).bind(uid(), med.household_id, med.id, slot));
        }
      }
    }
  }
  let created = 0;
  if (inserts.length) created = (await env.DB.batch(inserts)).reduce((n, r) => n + (r.meta?.changes || 0), 0);

  // 2) 找出需要發提醒的待餵紀錄（第一次 + 每 15 分鐘再提醒，最多 3 次）
  const followCutoff = new Date(now.getTime() - (FOLLOW_UP_MIN - 1) * 60000).toISOString();
  const oldest = slotOf(taipei(new Date(now.getTime() - 3 * 3600000)));
  const { results: due } = await env.DB.prepare(
    `SELECT d.*, m.name AS med_name, m.dose, p.name AS pet_name, f.unit, f.emoji
       FROM doses d
       JOIN meds m ON m.id = d.med_id
       JOIN pets p ON p.id = m.pet_id
       JOIN dosage_forms f ON f.id = m.form_id
      WHERE d.status = 'pending' AND d.slot >= ? AND d.slot <= ? AND m.active = 1 AND p.passed_on IS NULL
        AND (d.reminders_sent = 0 OR (d.reminders_sent <= ? AND d.last_reminded_at <= ?))`
  ).bind(oldest, nowSlot, FOLLOW_UPS, followCutoff).all();

  const byHouse = new Map();
  for (const d of due) {
    if (!byHouse.has(d.household_id)) byHouse.set(d.household_id, []);
    byHouse.get(d.household_id).push(d);
  }
  const iso = now.toISOString();
  for (const [hid, list] of byHouse) {
    const followUp = list.every((d) => d.reminders_sent > 0);
    const lines = list.map((d) => `${d.emoji} ${d.pet_name}：${d.med_name} ${fmtNum(d.dose)} ${d.unit}（${d.slot.slice(11)}）`);
    let title;
    if (followUp) {
      const n = Math.max(...list.map((d) => d.reminders_sent));
      title = `⏰ 還沒有人餵藥喔！（第 ${n} 次提醒）`;
    } else if (list.length === 1) {
      title = `🐾 ${list[0].pet_name} 該吃藥囉！`;
    } else {
      title = `🐾 有 ${list.length} 份藥該餵囉！`;
    }
    await notifyHousehold(env, hid, { title, body: lines.join('\n'), kind: 'dose', tag: 'dose' });
    await env.DB.batch(list.map((d) => env.DB.prepare(
      'UPDATE doses SET reminders_sent = reminders_sent + 1, last_reminded_at = ? WHERE id = ?'
    ).bind(iso, d.id)));
  }

  // 3) 庫存檢查
  const houses = new Map();
  for (const row of medRows) {
    if (row.stock == null || row.low_stock_notified) continue;
    if (!houses.has(row.household_id)) {
      houses.set(row.household_id, await env.DB.prepare('SELECT * FROM households WHERE id = ?').bind(row.household_id).first());
    }
    await checkLowStock(env, row, houses.get(row.household_id));
  }
  const health = await healthTick(env, now);
  return { nowSlot, created, reminded: due.length, health: health.sent || 0 };
}

// ---------- API ----------
async function auth(req, env) {
  const token = req.headers.get('x-token');
  if (!token) return null;
  return env.DB.prepare('SELECT * FROM households WHERE token_hash = ?').bind(await sha256(token)).first();
}

async function bootstrap(env, h) {
  const db = env.DB;
  const [members, pets, forms, meds] = await Promise.all([
    db.prepare('SELECT id, nickname FROM members WHERE household_id = ? ORDER BY created_at').bind(h.id).all(),
    db.prepare(`SELECT p.*, (SELECT kg FROM weights w WHERE w.pet_id = p.id ORDER BY w.date DESC, w.created_at DESC LIMIT 1) AS kg
      FROM pets p WHERE p.household_id = ? AND p.archived = 0 ORDER BY p.created_at`).bind(h.id).all(),
    db.prepare('SELECT * FROM dosage_forms WHERE household_id = ? ORDER BY rowid').bind(h.id).all(),
    db.prepare('SELECT * FROM meds WHERE household_id = ? AND active = 1 ORDER BY created_at').bind(h.id).all(),
  ]);
  return {
    household: { id: h.id, name: h.name, low_stock_days: h.low_stock_days },
    members: members.results,
    pets: pets.results,
    forms: forms.results,
    meds: meds.results.map((m) => {
      const pm = parseMed(m);
      return { ...pm, days_left: daysLeft(pm) };
    }),
    alerts: await healthAlerts(env, h),
    petStats: await petStats(env, h),
    ai: aiProvider(env),
    symptomTags: symptomTags(h),
    vapidPublicKey: env.VAPID_PUBLIC_KEY || null,
    today: ymd(taipei()),
    dev: env.DEV === '1',
  };
}

function cleanMed(body) {
  const type = ['daily', 'weekly', 'monthly'].includes(body.schedule_type) ? body.schedule_type : 'daily';
  const times = [...new Set((body.times || []).filter((x) => /^\d{2}:\d{2}$/.test(x)))].sort();
  const weekdays = (body.weekdays || []).map(Number).filter((x) => x >= 0 && x <= 6);
  const monthdays = (body.monthdays || []).map(Number).filter((x) => x >= 1 && x <= 31);
  if (!body.name?.trim()) throw new Error('請輸入藥名');
  if (!times.length) throw new Error('請至少設定一個給藥時間');
  if (type === 'weekly' && !weekdays.length) throw new Error('請選擇星期幾');
  if (type === 'monthly' && !monthdays.length) throw new Error('請選擇每月幾號');
  const dose = Number(body.dose);
  if (!(dose > 0)) throw new Error('劑量要大於 0');
  const start = /^\d{4}-\d{2}-\d{2}$/.test(body.start_date || '') ? body.start_date : ymd(taipei());
  let end = null;
  if (body.course_days && Number(body.course_days) > 0) end = addDays(start, Number(body.course_days) - 1);
  else if (/^\d{4}-\d{2}-\d{2}$/.test(body.end_date || '')) end = body.end_date;
  const stock = body.stock === '' || body.stock == null ? null : Number(body.stock);
  return {
    name: body.name.trim().slice(0, 40), form_id: body.form_id, dose,
    notes: (body.notes || '').slice(0, 200), schedule_type: type,
    times: JSON.stringify(times), weekdays: JSON.stringify(weekdays), monthdays: JSON.stringify(monthdays),
    start_date: start, end_date: end, stock: Number.isFinite(stock) ? stock : null,
  };
}

async function handleApi(req, env, url) {
  const path = url.pathname.replace(/^\/api/, '');
  const method = req.method;
  const body = method === 'GET' ? {} : await req.json().catch(() => ({}));
  const db = env.DB;

  // 建立新家庭（不需要驗證）
  if (path === '/households' && method === 'POST') {
    const name = (body.name || '').trim() || '我們家';
    const nickname = (body.nickname || '').trim();
    if (!nickname) return fail('請輸入你的暱稱');
    const token = randomToken();
    const h = { id: uid(), name: name.slice(0, 30) };
    const m = { id: uid(), nickname: nickname.slice(0, 20) };
    const ts = nowIso();
    await db.batch([
      db.prepare('INSERT INTO households (id, token_hash, name, created_at) VALUES (?,?,?,?)').bind(h.id, await sha256(token), h.name, ts),
      db.prepare('INSERT INTO members (id, household_id, nickname, created_at) VALUES (?,?,?,?)').bind(m.id, h.id, m.nickname, ts),
      ...DEFAULT_FORMS.map(([n, u, e]) => db.prepare('INSERT INTO dosage_forms (id, household_id, name, unit, emoji) VALUES (?,?,?,?,?)').bind(uid(), h.id, n, u, e)),
    ]);
    return json({ token, member: m });
  }

  const h = await auth(req, env);
  if (!h) return fail('連結無效或已重設，請向家人要新的分享連結', 401);
  const memberId = req.headers.get('x-member');
  const me = memberId
    ? await db.prepare('SELECT * FROM members WHERE id = ? AND household_id = ?').bind(memberId, h.id).first()
    : null;

  // 加入家庭
  if (path === '/join' && method === 'POST') {
    const nickname = (body.nickname || '').trim();
    if (!nickname) return fail('請輸入你的暱稱');
    const m = { id: uid(), nickname: nickname.slice(0, 20) };
    await db.prepare('INSERT INTO members (id, household_id, nickname, created_at) VALUES (?,?,?,?)').bind(m.id, h.id, m.nickname, nowIso()).run();
    return json({ member: m, household: { name: h.name } });
  }
  if (path === '/peek' && method === 'GET') return json({ name: h.name });
  if (path === '/bootstrap' && method === 'GET') return json({ ...(await bootstrap(env, h)), me });

  // 家庭設定
  if (path === '/household' && method === 'PATCH') {
    const name = (body.name ?? h.name).toString().trim().slice(0, 30) || h.name;
    const lsd = Math.max(1, Math.min(60, Number(body.low_stock_days ?? h.low_stock_days) || 5));
    await db.prepare('UPDATE households SET name = ?, low_stock_days = ? WHERE id = ?').bind(name, lsd, h.id).run();
    if (lsd !== h.low_stock_days) await db.prepare('UPDATE meds SET low_stock_notified = 0 WHERE household_id = ?').bind(h.id).run();
    return json({ ok: true });
  }
  if (path === '/household/rotate' && method === 'POST') {
    const token = randomToken();
    await db.prepare('UPDATE households SET token_hash = ? WHERE id = ?').bind(await sha256(token), h.id).run();
    return json({ token });
  }
  let mm;
  if ((mm = path.match(/^\/members\/([\w-]+)$/)) && method === 'PATCH') {
    const nickname = (body.nickname || '').trim().slice(0, 20);
    if (!nickname) return fail('暱稱不能空白');
    await db.prepare('UPDATE members SET nickname = ? WHERE id = ? AND household_id = ?').bind(nickname, mm[1], h.id).run();
    return json({ ok: true });
  }

  // 寵物
  if (path === '/pets' && method === 'POST') {
    if (!body.name?.trim()) return fail('請輸入寵物名字');
    const id = uid();
    const pf = petProfile(body);
    await db.prepare('INSERT INTO pets (id, household_id, name, species, photo, birth, alone_hours, walk_goal_km, home_date, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .bind(id, h.id, body.name.trim().slice(0, 20), (body.species || '').slice(0, 10), checkPhoto(body.photo), pf.birth, pf.alone_hours, pf.walk_goal_km, pf.home_date, nowIso()).run();
    await addWeight(env, h, me, id, body.kg);
    return json({ id });
  }
  if ((mm = path.match(/^\/pets\/([\w-]+)$/))) {
    if (method === 'PATCH') {
      if (!body.name?.trim()) return fail('請輸入寵物名字');
      const photo = body.photo === undefined ? undefined : checkPhoto(body.photo);
      const pf = petProfile(body);
      const r = await db.prepare(`UPDATE pets SET name = ?, species = ?, birth = ?, alone_hours = ?, walk_goal_km = ?, home_date = ?${photo !== undefined ? ', photo = ?' : ''} WHERE id = ? AND household_id = ?`)
        .bind(...[body.name.trim().slice(0, 20), (body.species || '').slice(0, 10), pf.birth, pf.alone_hours, pf.walk_goal_km, pf.home_date, ...(photo !== undefined ? [photo] : []), mm[1], h.id]).run();
      if (r.meta.changes) await addWeight(env, h, me, mm[1], body.kg);
      return json({ ok: true });
    }
    if (method === 'DELETE') {
      await db.batch([
        db.prepare('UPDATE pets SET archived = 1 WHERE id = ? AND household_id = ?').bind(mm[1], h.id),
        db.prepare('UPDATE meds SET active = 0 WHERE pet_id = ? AND household_id = ?').bind(mm[1], h.id),
      ]);
      return json({ ok: true });
    }
  }

  // 劑型
  if (path === '/forms' && method === 'POST') {
    if (!body.name?.trim() || !body.unit?.trim()) return fail('請輸入劑型名稱和單位');
    const id = uid();
    await db.prepare('INSERT INTO dosage_forms (id, household_id, name, unit, emoji) VALUES (?,?,?,?,?)')
      .bind(id, h.id, body.name.trim().slice(0, 12), body.unit.trim().slice(0, 6), (body.emoji || '💊').slice(0, 4)).run();
    return json({ id });
  }
  if ((mm = path.match(/^\/forms\/([\w-]+)$/))) {
    if (method === 'PATCH') {
      await db.prepare('UPDATE dosage_forms SET name = ?, unit = ?, emoji = ? WHERE id = ? AND household_id = ?')
        .bind(body.name.trim().slice(0, 12), body.unit.trim().slice(0, 6), (body.emoji || '💊').slice(0, 4), mm[1], h.id).run();
      return json({ ok: true });
    }
    if (method === 'DELETE') {
      const used = await db.prepare('SELECT COUNT(*) AS n FROM meds WHERE form_id = ? AND active = 1').bind(mm[1]).first();
      if (used.n > 0) return fail('還有藥物使用這個劑型，無法刪除');
      await db.prepare('DELETE FROM dosage_forms WHERE id = ? AND household_id = ?').bind(mm[1], h.id).run();
      return json({ ok: true });
    }
  }

  // 藥物
  if (path === '/meds' && method === 'POST') {
    let m;
    try { m = cleanMed(body); } catch (e) { return fail(e.message); }
    const pet = await db.prepare('SELECT id FROM pets WHERE id = ? AND household_id = ?').bind(body.pet_id, h.id).first();
    const form = await db.prepare('SELECT id FROM dosage_forms WHERE id = ? AND household_id = ?').bind(m.form_id, h.id).first();
    if (!pet || !form) return fail('寵物或劑型不存在');
    const id = uid();
    await db.prepare(`INSERT INTO meds (id, household_id, pet_id, name, form_id, dose, notes, schedule_type, times, weekdays, monthdays, start_date, end_date, stock, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(id, h.id, pet.id, m.name, m.form_id, m.dose, m.notes, m.schedule_type,
      m.times, m.weekdays, m.monthdays, m.start_date, m.end_date, m.stock, nowIso()).run();
    await checkLowStock(env, await db.prepare('SELECT * FROM meds WHERE id = ?').bind(id).first(), h);
    return json({ id });
  }
  if ((mm = path.match(/^\/meds\/([\w-]+)$/))) {
    if (method === 'PATCH') {
      let m;
      try { m = cleanMed(body); } catch (e) { return fail(e.message); }
      await db.prepare(`UPDATE meds SET name=?, form_id=?, dose=?, notes=?, schedule_type=?, times=?, weekdays=?, monthdays=?, start_date=?, end_date=?, stock=?, low_stock_notified=0
        WHERE id = ? AND household_id = ?`).bind(m.name, m.form_id, m.dose, m.notes, m.schedule_type, m.times, m.weekdays,
        m.monthdays, m.start_date, m.end_date, m.stock, mm[1], h.id).run();
      await checkLowStock(env, await db.prepare('SELECT * FROM meds WHERE id = ?').bind(mm[1]).first(), h);
      return json({ ok: true });
    }
    if (method === 'DELETE') {
      await db.prepare('UPDATE meds SET active = 0 WHERE id = ? AND household_id = ?').bind(mm[1], h.id).run();
      return json({ ok: true });
    }
  }
  if ((mm = path.match(/^\/meds\/([\w-]+)\/refill$/)) && method === 'POST') {
    const amt = Number(body.amount);
    if (!Number.isFinite(amt)) return fail('請輸入數量');
    const mode = body.mode === 'set' ? 'set' : 'add';
    await db.prepare(`UPDATE meds SET stock = ${mode === 'set' ? '?' : 'COALESCE(stock, 0) + ?'}, low_stock_notified = 0 WHERE id = ? AND household_id = ?`)
      .bind(amt, mm[1], h.id).run();
    await checkLowStock(env, await db.prepare('SELECT * FROM meds WHERE id = ?').bind(mm[1]).first(), h);
    return json({ ok: true });
  }

  // 今天（或指定日期）的給藥清單
  if (path === '/day' && method === 'GET') {
    const t = taipei();
    const date = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get('date') || '') ? url.searchParams.get('date') : ymd(t);
    const { results: medRows } = await db.prepare(
      `SELECT m.* FROM meds m JOIN pets p ON p.id = m.pet_id WHERE m.household_id = ? AND p.archived = 0 AND m.active = 1
        AND (p.passed_on IS NULL OR p.passed_on > ?)`
    ).bind(h.id, date).all();
    const { results: doseRows } = await db.prepare(
      `SELECT d.*, mb.nickname FROM doses d LEFT JOIN members mb ON mb.id = d.member_id
        WHERE d.household_id = ? AND d.slot >= ? AND d.slot < ?`
    ).bind(h.id, date + 'T', date + 'U').all();
    const doseMap = new Map(doseRows.map((d) => [d.med_id + '|' + d.slot, d]));
    const items = [];
    for (const row of medRows) {
      const med = parseMed(row);
      for (const slot of slotsForDate(med, date)) {
        const d = doseMap.get(med.id + '|' + slot);
        items.push({
          med_id: med.id, pet_id: med.pet_id, slot, time: slot.slice(11),
          status: d?.status || 'pending', nickname: d?.nickname || null, done_at: d?.done_at || null,
          reminders_sent: d?.reminders_sent || 0,
        });
      }
    }
    items.sort((a, b) => a.slot.localeCompare(b.slot));
    return json({ date, now: slotOf(t), items });
  }

  // 標記已餵 / 略過 / 復原
  if (path === '/doses' && method === 'POST') {
    const status = body.status;
    if (!['given', 'skipped', 'pending'].includes(status)) return fail('狀態錯誤');
    const med = await db.prepare('SELECT * FROM meds WHERE id = ? AND household_id = ?').bind(body.med_id, h.id).first();
    if (!med || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(body.slot || '')) return fail('找不到這筆給藥');
    const existing = await db.prepare('SELECT * FROM doses WHERE med_id = ? AND slot = ?').bind(med.id, body.slot).first();
    const prevAmount = existing?.status === 'given' ? existing.amount || 0 : 0;
    const newAmount = status === 'given' ? med.dose : 0;
    const delta = newAmount - prevAmount; // 庫存要扣掉的量
    const stmts = [
      db.prepare(`INSERT INTO doses (id, household_id, med_id, slot, status, amount, member_id, done_at, reminders_sent)
                  VALUES (?,?,?,?,?,?,?,?, 99)
                  ON CONFLICT (med_id, slot) DO UPDATE SET status = excluded.status, amount = excluded.amount,
                  member_id = excluded.member_id, done_at = excluded.done_at`)
        .bind(uid(), h.id, med.id, body.slot, status, newAmount, status === 'pending' ? null : me?.id || null,
          status === 'pending' ? null : nowIso()),
    ];
    if (med.stock != null && delta !== 0) {
      stmts.push(db.prepare('UPDATE meds SET stock = MAX(0, stock - ?) WHERE id = ?').bind(delta, med.id));
    }
    await db.batch(stmts);
    await checkLowStock(env, await db.prepare('SELECT * FROM meds WHERE id = ?').bind(med.id).first(), h);
    return json({ ok: true });
  }

  // 歷史紀錄
  if (path === '/history' && method === 'GET') {
    const pet = url.searchParams.get('pet');
    const before = url.searchParams.get('before') || '9999';
    const { results } = await db.prepare(
      `SELECT d.slot, d.status, d.amount, d.done_at, mb.nickname, m.name AS med_name, m.pet_id, f.unit, f.emoji
         FROM doses d JOIN meds m ON m.id = d.med_id JOIN dosage_forms f ON f.id = m.form_id
         LEFT JOIN members mb ON mb.id = d.member_id
        WHERE d.household_id = ? AND d.status IN ('given','skipped') AND d.slot < ? ${pet ? 'AND m.pet_id = ?' : ''}
        ORDER BY d.slot DESC LIMIT 60`
    ).bind(...[h.id, before, ...(pet ? [pet] : [])]).all();
    // 也列出逾時沒人處理的紀錄
    const { results: missed } = await db.prepare(
      `SELECT d.slot, 'missed' AS status, m.name AS med_name, m.pet_id, f.emoji, f.unit
         FROM doses d JOIN meds m ON m.id = d.med_id JOIN dosage_forms f ON f.id = m.form_id
        WHERE d.household_id = ? AND d.status = 'pending' AND d.slot < ? AND d.slot < ? ${pet ? 'AND m.pet_id = ?' : ''}
        ORDER BY d.slot DESC LIMIT 60`
    ).bind(...[h.id, before, slotOf(taipei(new Date(Date.now() - 3 * 3600000))), ...(pet ? [pet] : [])]).all();
    const all = [...results, ...missed].sort((a, b) => b.slot.localeCompare(a.slot)).slice(0, 60);
    return json({ items: all });
  }

  // 通知中心
  if (path === '/notifications' && method === 'GET') {
    const { results } = await db.prepare(
      'SELECT title, body, kind, created_at FROM notify_log WHERE household_id = ? ORDER BY created_at DESC LIMIT 30'
    ).bind(h.id).all();
    return json({ items: results });
  }

  // 推播訂閱
  if (path === '/push/subscribe' && method === 'POST') {
    const s = body.subscription;
    if (!s?.endpoint || !s?.keys?.p256dh || !s?.keys?.auth) return fail('訂閱資料不完整');
    if (!me) return fail('請先設定暱稱');
    await db.prepare(`INSERT INTO push_subs (endpoint, household_id, member_id, p256dh, auth, created_at) VALUES (?,?,?,?,?,?)
      ON CONFLICT (endpoint) DO UPDATE SET household_id = excluded.household_id, member_id = excluded.member_id,
      p256dh = excluded.p256dh, auth = excluded.auth`).bind(s.endpoint, h.id, me.id, s.keys.p256dh, s.keys.auth, nowIso()).run();
    return json({ ok: true });
  }
  if (path === '/push/unsubscribe' && method === 'POST') {
    await db.prepare('DELETE FROM push_subs WHERE endpoint = ? AND household_id = ?').bind(body.endpoint || '', h.id).run();
    return json({ ok: true });
  }
  if (path === '/push/test' && method === 'POST') {
    const r = await notifyHousehold(env, h.id, {
      title: '🔔 測試通知', body: `${me?.nickname || '家人'} 送出了一則測試通知，看到就代表設定成功囉！`, kind: 'test', tag: 'test',
    });
    return json(r);
  }

  const hr = await handleHealth(env, url, { h, me, path, method, body });
  if (hr) return hr;
  const lr = await handleLife(env, url, { h, me, path, method, body });
  if (lr) return lr;
  const tr = await handleTodos(env, url, { h, me, path, method, body });
  if (tr) return tr;
  const ar = await handleAdvisor(env, url, { h, me, path, method, body });
  if (ar) return ar;
  const mr = await handleMemories(env, url, { h, me, path, method, body });
  if (mr) return mr;

  // 開發用：立刻跑一次排程
  if (path === '/dev/tick' && method === 'POST' && env.DEV === '1') {
    return json(await tick(env));
  }

  return fail('找不到這個功能', 404);
}

function petProfile(b) {
  const n = (v, lo, hi) => { if (v === '' || v == null) return null; const x = Number(v); return Number.isFinite(x) && x >= lo && x <= hi ? x : null; };
  return {
    birth: /^\d{4}-\d{2}-\d{2}$/.test(b.birth || '') ? b.birth : null,
    alone_hours: n(b.alone_hours, 0, 24),
    walk_goal_km: n(b.walk_goal_km, 0, 500),
    home_date: /^\d{4}-\d{2}-\d{2}$/.test(b.home_date || '') ? b.home_date : null,
  };
}

function checkPhoto(p) {
  if (!p) return null;
  if (typeof p !== 'string' || !p.startsWith('data:image/') || p.length > 400000) return null;
  return p;
}

async function manifest(url, env) {
  const h = url.searchParams.get('h');
  const m = url.searchParams.get('m');
  const q = h ? `?h=${encodeURIComponent(h)}${m ? `&m=${encodeURIComponent(m)}` : ''}` : '';
  // App 名稱用家的名字（主畫面圖示下方顯示）
  let name = '毛孩照護網';
  if (h) {
    const row = await env.DB.prepare('SELECT name FROM households WHERE token_hash = ?').bind(await sha256(h)).first().catch(() => null);
    if (row?.name) name = row.name;
  }
  return new Response(JSON.stringify({
    name,
    short_name: name.slice(0, 12),
    start_url: '/' + q,
    scope: '/',
    display: 'standalone',
    background_color: '#fff8f0',
    theme_color: '#ff9f7a',
    lang: 'zh-Hant-TW',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
  }), { headers: { 'content-type': 'application/manifest+json', 'cache-control': 'no-store' } });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === '/manifest.webmanifest') return manifest(url, env);
    if (url.pathname.startsWith('/api/')) {
      try {
        return await handleApi(req, env, url);
      } catch (e) {
        console.log('api error', e.stack || e.message);
        return fail('伺服器出了點問題，請稍後再試', 500);
      }
    }
    return env.ASSETS.fetch(req);
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(tick(env, new Date(event.scheduledTime)).then((r) => console.log('tick', JSON.stringify(r))));
  },
};
