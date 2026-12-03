// 待辦事項：一次性或每天／每週／每月重複，出現在首頁「今日待辦」
import { uid, nowIso, json, fail, taipei, ymd, addDays } from './util.js';

const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
const str = (v, n) => (v ?? '').toString().trim().slice(0, n);
const REPEATS = ['none', 'daily', 'weekly', 'monthly'];

function cleanTodo(b, petIds) {
  const title = str(b.title, 40);
  if (!title) throw new Error('請輸入要做什麼');
  const repeat = REPEATS.includes(b.repeat) ? b.repeat : 'none';
  const times = [...new Set((b.times || []).filter((x) => /^\d{2}:\d{2}$/.test(x)))].sort().slice(0, 6);
  const weekdays = [...new Set((b.weekdays || []).map(Number).filter((x) => x >= 0 && x <= 6))];
  const monthday = Number(b.monthday);
  if (repeat === 'weekly' && !weekdays.length) throw new Error('請選擇星期幾');
  if (repeat === 'monthly' && !(monthday >= 1 && monthday <= 31)) throw new Error('請選擇每月幾號');
  if (repeat === 'none' && times.length > 1) times.length = 1;
  return {
    title, emoji: str(b.emoji, 4) || '📝', pet_id: petIds.has(b.pet_id) ? b.pet_id : null, repeat,
    times: JSON.stringify(times), weekdays: JSON.stringify(weekdays), monthday: repeat === 'monthly' ? monthday : null,
    date: isDate(b.date) ? b.date : ymd(taipei()),
  };
}
const parse = (t) => ({ ...t, times: JSON.parse(t.times), weekdays: JSON.parse(t.weekdays) });

/** 這個待辦在某一天有沒有要做 */
function occursOn(t, d) {
  if (t.repeat === 'none') return t.date === d;
  if (d < t.date) return false;
  if (t.repeat === 'daily') return true;
  const dt = new Date(d + 'T00:00:00Z');
  if (t.repeat === 'weekly') return t.weekdays.includes(dt.getUTCDay());
  const last = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate();
  return dt.getUTCDate() === Math.min(t.monthday, last); // 31 號在小月就算月底
}
const slotsOf = (t, d) => (t.times.length ? t.times.map((x) => `${d}T${x}`) : [d]);

export async function handleTodos(env, url, { h, me, path, method, body }) {
  const db = env.DB;
  const today = ymd(taipei());
  let m;

  if (path === '/todos' && method === 'GET') {
    const date = isDate(url.searchParams.get('date')) ? url.searchParams.get('date') : today;
    const { results } = await db.prepare('SELECT * FROM todos WHERE household_id = ? AND active = 1 ORDER BY created_at').bind(h.id).all();
    // 已經是小天使的毛孩，牠的待辦不再出現
    const { results: gone } = await db.prepare('SELECT id FROM pets WHERE household_id = ? AND passed_on IS NOT NULL').bind(h.id).all();
    const goneIds = new Set(gone.map((p) => p.id));
    const defs = results.map(parse).filter((t) => !t.pet_id || !goneIds.has(t.pet_id));
    const { results: done } = await db.prepare(`SELECT d.*, mb.nickname FROM todo_done d LEFT JOIN members mb ON mb.id = d.member_id
      WHERE d.household_id = ? AND (substr(d.slot, 1, 10) = ? OR d.todo_id IN (SELECT id FROM todos WHERE household_id = ? AND repeat = 'none' AND active = 1))`)
      .bind(h.id, date, h.id).all();
    const doneMap = new Map(done.map((x) => [x.todo_id + '|' + x.slot, x]));
    const items = [];
    const push = (t, slot, overdue = false) => {
      const dn = doneMap.get(t.id + '|' + slot);
      items.push({ todo_id: t.id, slot, time: slot.length > 10 ? slot.slice(11) : '', title: t.title, emoji: t.emoji, pet_id: t.pet_id,
        repeat: t.repeat, done: !!dn, nickname: dn?.nickname || null, done_at: dn?.done_at || null, overdue, due: t.date });
    };
    for (const t of defs) {
      if (occursOn(t, date)) slotsOf(t, date).forEach((s) => push(t, s));
      // 一次性的事沒做完，之後每天都會留在今日待辦（標示過期）
      else if (t.repeat === 'none' && date === today && t.date < today) {
        const s = slotsOf(t, t.date)[0];
        const dn = doneMap.get(t.id + '|' + s);
        if (!dn || dn.done_at.slice(0, 10) >= addDays(today, -1)) push(t, s, true);
      }
    }
    const upcoming = date === today
      ? defs.filter((t) => t.repeat === 'none' && t.date > today && t.date <= addDays(today, 7)).map((t) => ({ todo_id: t.id, title: t.title, emoji: t.emoji, pet_id: t.pet_id, date: t.date }))
      : [];
    return json({ date, items, upcoming, defs });
  }

  if (path === '/todos' && method === 'POST' || ((m = path.match(/^\/todos\/([\w-]+)$/)) && method === 'PATCH')) {
    const { results: pets } = await db.prepare('SELECT id FROM pets WHERE household_id = ? AND archived = 0').bind(h.id).all();
    let t; try { t = cleanTodo(body, new Set(pets.map((p) => p.id))); } catch (e) { return fail(e.message); }
    if (method === 'POST') {
      const id = uid();
      await db.prepare(`INSERT INTO todos (id, household_id, title, emoji, pet_id, repeat, times, weekdays, monthday, date, member_id, created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).bind(id, h.id, t.title, t.emoji, t.pet_id, t.repeat, t.times, t.weekdays, t.monthday, t.date, me?.id || null, nowIso()).run();
      return json({ id });
    }
    await db.prepare(`UPDATE todos SET title = ?, emoji = ?, pet_id = ?, repeat = ?, times = ?, weekdays = ?, monthday = ?, date = ? WHERE id = ? AND household_id = ?`)
      .bind(t.title, t.emoji, t.pet_id, t.repeat, t.times, t.weekdays, t.monthday, t.date, m[1], h.id).run();
    return json({ ok: true });
  }
  if ((m = path.match(/^\/todos\/([\w-]+)$/)) && method === 'DELETE') {
    await db.prepare('UPDATE todos SET active = 0 WHERE id = ? AND household_id = ?').bind(m[1], h.id).run();
    return json({ ok: true });
  }
  if ((m = path.match(/^\/todos\/([\w-]+)\/done$/)) && method === 'POST') {
    const slot = str(body.slot, 16);
    if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(slot)) return fail('時間格式不對');
    const own = await db.prepare('SELECT id FROM todos WHERE id = ? AND household_id = ?').bind(m[1], h.id).first();
    if (!own) return fail('找不到這個待辦', 404);
    if (body.done) {
      await db.prepare(`INSERT INTO todo_done (todo_id, household_id, slot, member_id, done_at) VALUES (?,?,?,?,?)
        ON CONFLICT(todo_id, slot) DO UPDATE SET member_id = excluded.member_id, done_at = excluded.done_at`).bind(m[1], h.id, slot, me?.id || null, nowIso()).run();
    } else {
      await db.prepare('DELETE FROM todo_done WHERE todo_id = ? AND slot = ?').bind(m[1], slot).run();
    }
    return json({ ok: true });
  }
  return null;
}

/** 首頁毛孩狀態卡用：最近 7 天散步公里數、最近 14 天症狀次數 */
export async function petStats(env, h) {
  const today = ymd(taipei());
  const [walks, syms] = await Promise.all([
    env.DB.prepare(`SELECT j.value AS pet_id, SUM(w.km) AS km, COUNT(*) AS n FROM walks w, json_each(w.pet_ids) j
      WHERE w.household_id = ? AND w.date >= ? GROUP BY j.value`).bind(h.id, addDays(today, -6)).all(),
    env.DB.prepare(`SELECT pet_id, COUNT(*) AS n, MAX(at) AS last FROM symptom_logs WHERE household_id = ? AND at >= ? GROUP BY pet_id`)
      .bind(h.id, addDays(today, -13)).all(),
  ]);
  const out = {};
  for (const w of walks.results) out[w.pet_id] = { ...(out[w.pet_id] || {}), week_km: Math.round(w.km * 100) / 100, week_walks: w.n };
  for (const s of syms.results) out[s.pet_id] = { ...(out[s.pet_id] || {}), sym14: s.n, sym_last: s.last };
  return out;
}
