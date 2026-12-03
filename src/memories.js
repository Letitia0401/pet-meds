// 與寶貝互動：回憶相簿、寫給寶貝的話、摸摸／零食／丟球、小天使紀念模式（點蠟燭、獻花）
import { uid, nowIso, json, fail, taipei, ymd } from './util.js';

const KINDS = ['pat', 'treat', 'ball', 'candle', 'flower'];
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
const str = (v, n) => (v ?? '').toString().trim().slice(0, n);
const img = (s, max) => (typeof s === 'string' && /^data:image\/(jpeg|png|webp);base64,/.test(s) && s.length <= max ? s : null);

export async function handleMemories(env, url, { h, me, path, method, body }) {
  const db = env.DB;
  const today = ymd(taipei());
  let m;
  const ownPet = (id) => db.prepare('SELECT * FROM pets WHERE id = ? AND household_id = ? AND archived = 0').bind(id, h.id).first();

  // 一次拿齊：相簿小圖、信、互動次數
  if ((m = path.match(/^\/pets\/([\w-]+)\/memories$/)) && method === 'GET') {
    const pet = await ownPet(m[1]);
    if (!pet) return fail('找不到這隻毛孩', 404);
    const [photos, letters, love, todayBy] = await Promise.all([
      db.prepare(`SELECT p.id, p.thumb, p.caption, p.date, p.member_id, mb.nickname FROM pet_photos p LEFT JOIN members mb ON mb.id = p.member_id
        WHERE p.pet_id = ? ORDER BY p.date DESC, p.created_at DESC`).bind(pet.id).all(),
      db.prepare(`SELECT l.id, l.body, l.created_at, l.member_id, mb.nickname FROM pet_letters l LEFT JOIN members mb ON mb.id = l.member_id
        WHERE l.pet_id = ? ORDER BY l.created_at DESC LIMIT 100`).bind(pet.id).all(),
      db.prepare('SELECT kind, SUM(n) AS total, SUM(CASE WHEN day = ? THEN n ELSE 0 END) AS today FROM pet_love WHERE pet_id = ? GROUP BY kind').bind(today, pet.id).all(),
      db.prepare(`SELECT l.kind, mb.nickname, l.n FROM pet_love l LEFT JOIN members mb ON mb.id = l.member_id
        WHERE l.pet_id = ? AND l.day = ? AND l.kind IN ('candle','flower') ORDER BY l.kind`).bind(pet.id, today).all(),
    ]);
    const counts = Object.fromEntries(KINDS.map((k) => [k, { total: 0, today: 0 }]));
    for (const r of love.results) if (counts[r.kind]) counts[r.kind] = { total: r.total || 0, today: r.today || 0 };
    return json({ today, photos: photos.results, letters: letters.results, love: counts, tributes: todayBy.results });
  }

  // 大圖
  if ((m = path.match(/^\/photos\/([\w-]+)$/)) && method === 'GET') {
    const r = await db.prepare('SELECT data FROM pet_photos WHERE id = ? AND household_id = ?').bind(m[1], h.id).first();
    return r ? json({ data: r.data }) : fail('找不到這張照片', 404);
  }
  if ((m = path.match(/^\/pets\/([\w-]+)\/photos$/)) && method === 'POST') {
    const pet = await ownPet(m[1]);
    if (!pet) return fail('找不到這隻毛孩', 404);
    const thumb = img(body.thumb, 60000), data = img(body.data, 600000);
    if (!thumb || !data) return fail('照片格式不對或太大，請換一張');
    const { n } = await db.prepare('SELECT COUNT(*) AS n FROM pet_photos WHERE pet_id = ?').bind(pet.id).first();
    if (n >= 300) return fail('相簿已經 300 張了，先刪掉一些再加');
    const id = uid();
    await db.prepare(`INSERT INTO pet_photos (id, household_id, pet_id, thumb, data, caption, date, member_id, created_at) VALUES (?,?,?,?,?,?,?,?,?)`)
      .bind(id, h.id, pet.id, thumb, data, str(body.caption, 120), isDate(body.date) ? body.date : today, me?.id || null, nowIso()).run();
    return json({ id });
  }
  if ((m = path.match(/^\/photos\/([\w-]+)$/))) {
    if (method === 'PATCH') {
      await db.prepare('UPDATE pet_photos SET caption = ?, date = ? WHERE id = ? AND household_id = ?')
        .bind(str(body.caption, 120), isDate(body.date) ? body.date : today, m[1], h.id).run();
      return json({ ok: true });
    }
    if (method === 'DELETE') {
      await db.prepare('DELETE FROM pet_photos WHERE id = ? AND household_id = ?').bind(m[1], h.id).run();
      return json({ ok: true });
    }
  }

  // 寫給寶貝的話
  if ((m = path.match(/^\/pets\/([\w-]+)\/letters$/)) && method === 'POST') {
    const pet = await ownPet(m[1]);
    if (!pet) return fail('找不到這隻毛孩', 404);
    const text = str(body.body, 1000);
    if (!text) return fail('寫點什麼給牠吧');
    const id = uid();
    await db.prepare('INSERT INTO pet_letters (id, household_id, pet_id, body, member_id, created_at) VALUES (?,?,?,?,?,?)')
      .bind(id, h.id, pet.id, text, me?.id || null, nowIso()).run();
    return json({ id });
  }
  if ((m = path.match(/^\/letters\/([\w-]+)$/)) && method === 'DELETE') {
    // 只能刪自己寫的
    await db.prepare('DELETE FROM pet_letters WHERE id = ? AND household_id = ? AND member_id IS ?').bind(m[1], h.id, me?.id || null).run();
    return json({ ok: true });
  }

  // 摸摸、零食、丟球、蠟燭、獻花（手機端累積一下再一起送）
  if ((m = path.match(/^\/pets\/([\w-]+)\/love$/)) && method === 'POST') {
    if (!me) return fail('請先加入家庭');
    const pet = await ownPet(m[1]);
    if (!pet) return fail('找不到這隻毛孩', 404);
    const kind = KINDS.includes(body.kind) ? body.kind : null;
    if (!kind) return fail('不知道這是什麼互動');
    // 蠟燭和獻花每人每天一次，其他每次最多 50 下（避免連點灌數字）
    const n = kind === 'candle' || kind === 'flower' ? 1 : Math.max(1, Math.min(50, Math.round(Number(body.n) || 1)));
    const sql = kind === 'candle' || kind === 'flower'
      ? `INSERT INTO pet_love (pet_id, household_id, member_id, kind, day, n) VALUES (?,?,?,?,?,1) ON CONFLICT DO NOTHING`
      : `INSERT INTO pet_love (pet_id, household_id, member_id, kind, day, n) VALUES (?,?,?,?,?,?) ON CONFLICT(pet_id, member_id, kind, day) DO UPDATE SET n = n + excluded.n`;
    const args = kind === 'candle' || kind === 'flower' ? [pet.id, h.id, me.id, kind, today] : [pet.id, h.id, me.id, kind, today, n];
    await db.prepare(sql).bind(...args).run();
    return json({ ok: true });
  }

  // AR 貼紙（去背後的寶貝）
  if ((m = path.match(/^\/pets\/([\w-]+)\/cutout$/))) {
    const pet = await ownPet(m[1]);
    if (!pet) return fail('找不到這隻毛孩', 404);
    if (method === 'GET') {
      const r = await db.prepare('SELECT data FROM pet_cutouts WHERE pet_id = ?').bind(pet.id).first();
      return json({ data: r?.data || null });
    }
    if (method === 'POST') {
      const data = typeof body.data === 'string' && body.data.startsWith('data:image/png;base64,') && body.data.length <= 900000 ? body.data : null;
      if (!data) return fail('貼紙太大或格式不對，請換一張照片');
      await db.prepare(`INSERT INTO pet_cutouts (pet_id, household_id, data, member_id, updated_at) VALUES (?,?,?,?,?)
        ON CONFLICT(pet_id) DO UPDATE SET data = excluded.data, member_id = excluded.member_id, updated_at = excluded.updated_at`)
        .bind(pet.id, h.id, data, me?.id || null, nowIso()).run();
      return json({ ok: true });
    }
  }

  // 標記為小天使（或取消）
  if ((m = path.match(/^\/pets\/([\w-]+)\/passed$/)) && method === 'POST') {
    const pet = await ownPet(m[1]);
    if (!pet) return fail('找不到這隻毛孩', 404);
    const date = body.date == null ? null : isDate(body.date) && body.date <= today ? body.date : null;
    if (body.date != null && !date) return fail('請選擇今天或之前的日子');
    await db.prepare('UPDATE pets SET passed_on = ? WHERE id = ? AND household_id = ?').bind(date, pet.id, h.id).run();
    return json({ ok: true });
  }
  return null;
}
