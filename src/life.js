// 生活：體重、散步、寵物友善地點（含 Google 地圖連結匯入）
import { uid, nowIso, json, fail, taipei, ymd, addDays } from './util.js';

export const PLACE_CATS = ['餐廳', '咖啡廳', '公園', '步道', '民宿', '動物醫院', '寵物店', '其他'];
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
const str = (v, n) => (v ?? '').toString().trim().slice(0, n);
const numOr = (v, lo, hi) => {
  if (v === '' || v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= lo && n <= hi ? n : null;
};
const r4 = (v) => (v == null || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 1e4) / 1e4);
const coord = (lat, lng) => {
  const a = r4(lat), b = r4(lng);
  return a != null && b != null && Math.abs(a) <= 90 && Math.abs(b) <= 180 ? [a, b] : [null, null];
};

/** 新增一筆體重（和最近一筆同一天同重量就不重複記） */
export async function addWeight(env, h, me, petId, kg, date) {
  const w = numOr(kg, 0.01, 200);
  if (w == null) return false;
  const d = isDate(date) ? date : ymd(taipei());
  const last = await env.DB.prepare('SELECT date, kg FROM weights WHERE pet_id = ? ORDER BY date DESC, created_at DESC LIMIT 1').bind(petId).first();
  if (last && last.date === d && Math.abs(last.kg - w) < 1e-6) return false;
  await env.DB.prepare('INSERT INTO weights (id, household_id, pet_id, date, kg, member_id, created_at) VALUES (?,?,?,?,?,?,?)')
    .bind(uid(), h.id, petId, d, w, me?.id || null, nowIso()).run();
  return true;
}

function cleanWalk(b, petIds) {
  const pets = Array.isArray(b.pet_ids) ? [...new Set(b.pet_ids.filter((id) => petIds.has(id)))] : [];
  if (!pets.length) throw new Error('請選擇一起散步的毛孩');
  if (!isDate(b.date)) throw new Error('請選擇日期');
  const km = numOr(b.km, 0, 100);
  if (km == null) throw new Error('請填入距離');
  const [sl, sg] = coord(b.start_lat, b.start_lng);
  const [el, eg] = coord(b.end_lat, b.end_lng);
  return {
    pet_ids: JSON.stringify(pets), date: b.date, km: Math.round(km * 100) / 100,
    minutes: numOr(b.minutes, 0, 1440) == null ? null : Math.round(Number(b.minutes)),
    place: str(b.place, 60), note: str(b.note, 300), start_lat: sl, start_lng: sg, end_lat: el, end_lng: eg,
    route: cleanRoute(b.route),
  };
}
/** 路線：最多 3000 個點，座標到小數 5 位（約 1 公尺） */
function cleanRoute(r) {
  if (!Array.isArray(r) || r.length < 2) return null;
  const pts = [];
  for (const p of r.slice(0, 3000)) {
    if (!Array.isArray(p)) continue;
    const a = Number(p[0]), b = Number(p[1]);
    if (Number.isFinite(a) && Number.isFinite(b) && Math.abs(a) <= 90 && Math.abs(b) <= 180) pts.push([Math.round(a * 1e5) / 1e5, Math.round(b * 1e5) / 1e5]);
  }
  return pts.length >= 2 ? JSON.stringify(pts) : null;
}
/** 列表用的小縮圖：平均取最多 32 個點 */
function preview(route) {
  if (!route) return null;
  try {
    const r = JSON.parse(route);
    if (r.length <= 32) return r;
    const out = [];
    for (let i = 0; i < 31; i++) out.push(r[Math.floor(i * (r.length - 1) / 31)]);
    out.push(r[r.length - 1]);
    return out;
  } catch { return null; }
}

function cleanPlace(b) {
  const name = str(b.name, 60);
  if (!name) throw new Error('請輸入地點名稱');
  const [lat, lng] = coord(b.lat, b.lng);
  const url = str(b.maps_url, 500);
  return {
    name, category: PLACE_CATS.includes(b.category) ? b.category : '其他', address: str(b.address, 120),
    lat, lng, maps_url: /^https:\/\//.test(url) ? url : '', note: str(b.note, 300),
  };
}

// ---------- Google 地圖搜尋（Places API (New) Text Search，只取 Pro 等級欄位） ----------
// 免費額度：Text Search Pro 每月 5,000 次。這裡再加每日上限，確保不會超過、不會被收費。
const DAY_CAP_ALL = 150;      // 全部家庭合計每天（150 × 31 = 4,650 < 5,000）
const DAY_CAP_HOUSE = 40;     // 每個家庭每天
const FIELDS = ['id', 'displayName', 'formattedAddress', 'location', 'googleMapsUri', 'primaryType', 'primaryTypeDisplayName', 'types', 'businessStatus']
  .map((f) => 'places.' + f).join(',');
const TYPE_CAT = [
  [/veterinary/, '動物醫院'], [/pet_store/, '寵物店'], [/cafe|coffee|tea_house|bakery|dessert/, '咖啡廳'],
  [/dog_park|park|garden|playground/, '公園'], [/hiking|trail|national_park|nature/, '步道'],
  [/lodging|hotel|motel|bed_and_breakfast|guest_house|hostel|resort|campground/, '民宿'],
  [/restaurant|food|meal|bar|brunch/, '餐廳'],
];
export const guessCat = (types = []) => (TYPE_CAT.find(([re]) => types.some((t) => re.test(t))) || [, '其他'])[1];
export const cleanAddr = (a = '') => a.replace(/^\d{3,6}\s*/, '').replace(/^(台灣|臺灣)\s*/, '').trim();

async function bumpUsage(env, h) {
  const day = ymd(taipei());
  const db = env.DB;
  const rows = await db.batch([
    db.prepare(`INSERT INTO api_usage (day, scope, n) VALUES (?, 'all', 1) ON CONFLICT(day, scope) DO UPDATE SET n = n + 1 RETURNING n`).bind(day),
    db.prepare(`INSERT INTO api_usage (day, scope, n) VALUES (?, ?, 1) ON CONFLICT(day, scope) DO UPDATE SET n = n + 1 RETURNING n`).bind(day, h.id),
  ]);
  const all = rows[0].results[0].n, house = rows[1].results[0].n;
  if (house > DAY_CAP_HOUSE) throw new Error(`今天已經搜尋 ${DAY_CAP_HOUSE} 次了（為了維持免費），明天再試，或改用貼上分享連結`);
  if (all > DAY_CAP_ALL) throw new Error('今天的免費搜尋次數用完了，明天再試，或改用貼上分享連結');
}

// ---------- 免費地圖搜尋（OpenStreetMap Nominatim，不需金鑰） ----------
// 使用規範：每秒最多 1 次、要有 User-Agent、不能做即時自動完成；這裡只在按「搜尋」時查，並設每日上限
const OSM_UA = 'pet-meds-family-app/1.0';
const OSM_WORD = { 動物醫院: '動物醫院', 寵物店: 'pet shop', 公園: 'park', 咖啡廳: 'cafe', 餐廳: 'restaurant', 住宿: 'hotel' };
const OSM_CAT = [[/veterinary/, '動物醫院'], [/^pet|pet_grooming/, '寵物店'], [/cafe|coffee/, '咖啡廳'], [/restaurant|fast_food|food_court/, '餐廳'],
  [/dog_park|park|garden/, '公園'], [/hotel|guest_house|hostel|motel|chalet/, '民宿']];
const areaBox = new Map(); // 「臺中市西區」→ 範圍，Worker 存活期間記住，少查一次
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function nominatim(params) {
  const u = new URL('https://nominatim.openstreetmap.org/search');
  for (const [k, v] of Object.entries({ format: 'jsonv2', countrycodes: 'tw', 'accept-language': 'zh-TW', ...params })) u.searchParams.set(k, v);
  const res = await fetch(u, { headers: { 'user-agent': OSM_UA, accept: 'application/json' } });
  if (!res.ok) throw new Error(res.status === 429 ? '地圖搜尋太頻繁了，等一下再試' : '地圖搜尋暫時連不上，稍後再試');
  return res.json();
}
async function osmSearch(env, h, b) {
  const q = str(b.q, 60), city = str(b.city, 10), dist = str(b.district, 10);
  if (!q) throw new Error('請輸入要找什麼');
  // 每日上限：每家 60 次、全部 600 次
  const day = ymd(taipei());
  const rows = await env.DB.batch([
    env.DB.prepare(`INSERT INTO api_usage (day, scope, n) VALUES (?, 'osm:all', 1) ON CONFLICT(day, scope) DO UPDATE SET n = n + 1 RETURNING n`).bind(day),
    env.DB.prepare(`INSERT INTO api_usage (day, scope, n) VALUES (?, ?, 1) ON CONFLICT(day, scope) DO UPDATE SET n = n + 1 RETURNING n`).bind(day, 'osm:' + h.id),
  ]);
  if (rows[1].results[0].n > 60 || rows[0].results[0].n > 600) throw new Error('今天的地圖搜尋次數用完了，明天再試');

  const [lat, lng] = coord(b.lat, b.lng);
  let box = null; // [西, 北, 東, 南]
  if (lat != null && !city) box = [lng - 0.035, lat + 0.03, lng + 0.035, lat - 0.03];
  else if (city) {
    const key = city + dist;
    if (!areaBox.has(key)) {
      const [g] = await nominatim({ q: key, limit: '1' });
      if (g?.boundingbox) { const [s, n, w, e] = g.boundingbox.map(Number); areaBox.set(key, [w, n, e, s]); }
      await wait(1100); // 遵守每秒一次
    }
    box = areaBox.get(key) || null;
  }
  const word = OSM_WORD[q] || q;
  const list = await nominatim({ q: word, limit: '30', addressdetails: '1', ...(box ? { viewbox: box.join(','), bounded: '1' } : {}) });
  const out = list.filter((r) => r.name).map((r) => {
    const a = r.address || {};
    const addr = [a.city || a.county || a.state, a.city_district || a.suburb || a.town || a.village, a.road, a.house_number ? a.house_number + '號' : '']
      .filter(Boolean).join('').replace(/^臺灣/, '');
    const la = r4(r.lat), lo = r4(r.lon);
    const kind = `${r.type}`;
    return {
      name: r.name, address: addr, lat: la, lng: lo, type: OSM_WORD[q] ? q : '',
      category: (OSM_CAT.find(([re]) => re.test(kind)) || [, OSM_WORD[q] ? ({ 住宿: '民宿' }[q] || q) : '其他'])[1],
      maps_url: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${r.name} ${addr}`.trim())}`,
    };
  });
  if (lat != null) out.sort((x, y) => Math.hypot(x.lat - lat, x.lng - lng) - Math.hypot(y.lat - lat, y.lng - lng));
  return out.slice(0, 25);
}

async function googleSearch(env, h, b) {
  const q = str(b.q, 60), city = str(b.city, 10), dist = str(b.district, 10);
  if (!q) throw new Error('請輸入要找什麼');
  const body = { textQuery: [q, city + dist].filter(Boolean).join(' '), languageCode: 'zh-TW', regionCode: 'TW', pageSize: 10 };
  const [lat, lng] = coord(b.lat, b.lng);
  if (!city && lat != null) body.locationBias = { circle: { center: { latitude: lat, longitude: lng }, radius: 5000 } };
  if (!env.GOOGLE_MAPS_KEY) {
    if (env.DEV === '1') return devMock(body.textQuery, lat, lng);
    const e = new Error('還沒設定 Google 地圖金鑰'); e.disabled = true; throw e;
  }
  await bumpUsage(env, h);
  const res = await fetch('https://places.googleapis.com/v1/places:searchText', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'X-Goog-Api-Key': env.GOOGLE_MAPS_KEY, 'X-Goog-FieldMask': FIELDS },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.log('places search error', res.status, JSON.stringify(data).slice(0, 300));
    throw new Error(res.status === 429 ? '搜尋太頻繁了，稍等一下再試' : 'Google 地圖暫時連不上，稍後再試');
  }
  return (data.places || []).filter((p) => p.businessStatus !== 'CLOSED_PERMANENTLY').map((p) => ({
    gid: p.id, name: p.displayName?.text || '', address: cleanAddr(p.formattedAddress),
    lat: r4(p.location?.latitude), lng: r4(p.location?.longitude), maps_url: p.googleMapsUri || '',
    type: p.primaryTypeDisplayName?.text || '', category: guessCat([p.primaryType, ...(p.types || [])].filter(Boolean)),
    closed: p.businessStatus === 'CLOSED_TEMPORARILY',
  }));
}

/** 本機開發用的假資料（沒有金鑰時測畫面） */
function devMock(q, lat, lng) {
  const base = [24.1477, 120.6736];
  const mk = (i, name, address, type, types) => ({ gid: 'mock' + i, name, address, lat: r4((lat ?? base[0]) + i * 0.003), lng: r4((lng ?? base[1]) + i * 0.002),
    maps_url: 'https://maps.google.com/?cid=' + (1000 + i), type, category: guessCat(types), closed: i === 3 });
  return [
    mk(1, `毛孩友善咖啡（${q}）`, '臺中市西區臺灣大道二段218號', '咖啡廳', ['cafe']),
    mk(2, '汪汪動物醫院', '臺中市南屯區公益路二段51號', '獸醫院', ['veterinary_care']),
    mk(3, '草悟道狗狗公園', '臺中市西區英才路', '公園', ['park']),
  ];
}

// ---------- Google／Apple 地圖連結解析 ----------
const SHORT_HOSTS = /^(maps\.app\.goo\.gl|goo\.gl|g\.co|maps\.apple\.com)$/i;
const MAP_HOSTS = /(^|\.)(google\.[a-z.]+|goo\.gl|g\.co|maps\.apple\.com|apple\.co)$/i;
const dec = (s) => { try { return decodeURIComponent(s.replace(/\+/g, ' ')); } catch { return s; } };

export function parseMapUrl(href) {
  const out = {};
  let u;
  try { u = new URL(href); } catch { return out; }
  // 歐盟同意頁會把真正網址包在 continue 參數裡
  if (/consent\.google/.test(u.hostname) && u.searchParams.get('continue')) return parseMapUrl(u.searchParams.get('continue'));
  const p = u.pathname;
  let m;
  if (/apple\.com$/.test(u.hostname)) {
    const ll = u.searchParams.get('ll') || u.searchParams.get('coordinate') || u.searchParams.get('sll');
    if (ll && (m = ll.match(/^(-?\d+\.?\d*),\s*(-?\d+\.?\d*)$/))) [out.lat, out.lng] = [+m[1], +m[2]];
    out.name = u.searchParams.get('name') || u.searchParams.get('q') || '';
    out.address = u.searchParams.get('address') || '';
    return out;
  }
  if ((m = p.match(/\/maps\/place\/([^/]+)/))) out.name = dec(m[1]);
  else if ((m = p.match(/\/maps\/search\/([^/]+)/))) out.query = dec(m[1]);
  if ((m = href.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/))) [out.lat, out.lng] = [+m[1], +m[2]];
  else if ((m = href.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/))) [out.lat, out.lng] = [+m[1], +m[2]];
  const q = u.searchParams.get('q') || u.searchParams.get('query') || out.query;
  if (q) {
    if ((m = q.match(/^(-?\d+\.\d+),\s*(-?\d+\.\d+)$/))) { if (out.lat == null) [out.lat, out.lng] = [+m[1], +m[2]]; }
    else if (!out.name) {
      const i = q.indexOf(',');
      if (i > 0) { out.name = q.slice(0, i).trim(); out.address = q.slice(i + 1).trim(); } else out.name = q.trim();
    }
  }
  delete out.query;
  return out;
}

async function reverseAddress(lat, lng) {
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&accept-language=zh-TW&lat=${lat}&lon=${lng}`, {
      headers: { 'user-agent': 'pet-meds-family-app/1.0' }, cf: { cacheTtl: 86400 },
    });
    if (!r.ok) return '';
    const a = (await r.json()).address || {};
    const city = a.city || a.county || a.state || '';
    const dist = a.city_district || a.suburb || a.town || a.district || a.village || '';
    let no = a.house_number || '';
    if (no && !/號$/.test(no)) no += '號';
    return [city, dist, a.road || '', no].filter((x, i, arr) => x && arr.indexOf(x) === i).join('');
  } catch { return ''; }
}

export async function resolveMapText(text) {
  text = str(text, 2000);
  const urlM = text.match(/https?:\/\/[^\s<>"']+/);
  const rest = (urlM ? text.replace(urlM[0], '\n') : text).split(/\n+/).map((s) => s.trim()).filter(Boolean);
  const out = { name: rest[0] || '', address: rest[1] || '', lat: null, lng: null, maps_url: '' };
  if (urlM) {
    let href = urlM[0];
    let host = '';
    try { host = new URL(href).hostname; } catch { return out; }
    if (!MAP_HOSTS.test(host)) throw new Error('這不是 Google 或 Apple 地圖的連結');
    out.maps_url = href;
    // 短網址：一路跟著轉址找到真正的地圖網址（只跟地圖網域）
    for (let i = 0; i < 6 && SHORT_HOSTS.test(new URL(href).hostname); i++) {
      const r = await fetch(href, { redirect: 'manual', headers: { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' } });
      const loc = r.headers.get('location');
      if (!loc) break;
      const next = new URL(loc, href).href;
      if (!MAP_HOSTS.test(new URL(next).hostname)) break;
      href = next;
    }
    const p = parseMapUrl(href);
    if (p.name) out.name = p.name;
    if (p.address && !out.address) out.address = p.address;
    if (p.lat != null) [out.lat, out.lng] = coord(p.lat, p.lng);
  }
  if (!out.address && out.lat != null) {
    out.address = await reverseAddress(out.lat, out.lng);
    out.address_guess = !!out.address;
  }
  return out;
}

// ---------- API ----------
export async function handleLife(env, url, { h, me, path, method, body }) {
  const db = env.DB;
  const ownPet = (id) => db.prepare('SELECT * FROM pets WHERE id = ? AND household_id = ?').bind(id, h.id).first();
  let m;

  // 毛孩的體重 + 最近散步（給「照護」分頁和建議用）
  if ((m = path.match(/^\/pets\/([\w-]+)\/life$/)) && method === 'GET') {
    const pet = await ownPet(m[1]);
    if (!pet) return fail('找不到這隻毛孩', 404);
    const today = ymd(taipei());
    const [weights, walks, sym] = await Promise.all([
      db.prepare(`SELECT w.*, mb.nickname FROM weights w LEFT JOIN members mb ON mb.id = w.member_id
        WHERE w.pet_id = ? ORDER BY w.date, w.created_at`).bind(pet.id).all(),
      db.prepare(`SELECT w.date, w.km, w.minutes FROM walks w, json_each(w.pet_ids) j
        WHERE w.household_id = ? AND j.value = ? AND w.date >= ? ORDER BY w.date DESC`).bind(h.id, pet.id, addDays(today, -27)).all(),
      db.prepare(`SELECT tags, severity, at FROM symptom_logs WHERE pet_id = ? AND at >= ? ORDER BY at DESC`).bind(pet.id, addDays(today, -13)).all(),
    ]);
    return json({
      today, weights: weights.results, walks: walks.results,
      symptoms: sym.results.map((s) => ({ ...s, tags: JSON.parse(s.tags) })),
    });
  }

  // 體重
  if (path === '/weights' && method === 'POST') {
    const pet = await ownPet(body.pet_id);
    if (!pet) return fail('找不到這隻毛孩');
    if (numOr(body.kg, 0.01, 200) == null) return fail('請輸入體重（公斤）');
    await addWeight(env, h, me, pet.id, body.kg, body.date);
    return json({ ok: true });
  }
  if ((m = path.match(/^\/weights\/([\w-]+)$/)) && method === 'DELETE') {
    await db.prepare('DELETE FROM weights WHERE id = ? AND household_id = ?').bind(m[1], h.id).run();
    return json({ ok: true });
  }

  // 散步
  if (path === '/walks' && method === 'GET') {
    const days = Math.min(365, Math.max(7, Number(url.searchParams.get('days')) || 60));
    const { results } = await db.prepare(`SELECT w.*, mb.nickname FROM walks w LEFT JOIN members mb ON mb.id = w.member_id
      WHERE w.household_id = ? AND w.date >= ? ORDER BY w.date DESC, w.created_at DESC`).bind(h.id, addDays(ymd(taipei()), -(days - 1))).all();
    return json({ today: ymd(taipei()), items: results.map(({ route, ...w }) => ({ ...w, pet_ids: JSON.parse(w.pet_ids), has_route: !!route, preview: preview(route) })) });
  }
  if ((m = path.match(/^\/walks\/([\w-]+)\/route$/)) && method === 'GET') {
    const r = await db.prepare('SELECT route FROM walks WHERE id = ? AND household_id = ?').bind(m[1], h.id).first();
    return json({ route: r?.route ? JSON.parse(r.route) : [] });
  }
  if (path === '/walks' && method === 'POST' || ((m = path.match(/^\/walks\/([\w-]+)$/)) && method === 'PATCH')) {
    const { results: pets } = await db.prepare('SELECT id FROM pets WHERE household_id = ? AND archived = 0').bind(h.id).all();
    let w; try { w = cleanWalk(body, new Set(pets.map((p) => p.id))); } catch (e) { return fail(e.message); }
    if (method === 'POST') {
      await db.prepare(`INSERT INTO walks (id, household_id, pet_ids, date, km, minutes, place, note, start_lat, start_lng, end_lat, end_lng, route, member_id, created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(uid(), h.id, w.pet_ids, w.date, w.km, w.minutes, w.place, w.note,
        w.start_lat, w.start_lng, w.end_lat, w.end_lng, w.route, me?.id || null, nowIso()).run();
    } else {
      await db.prepare(`UPDATE walks SET pet_ids = ?, date = ?, km = ?, minutes = ?, place = ?, note = ? WHERE id = ? AND household_id = ?`)
        .bind(w.pet_ids, w.date, w.km, w.minutes, w.place, w.note, m[1], h.id).run();
    }
    return json({ ok: true });
  }
  if ((m = path.match(/^\/walks\/([\w-]+)$/)) && method === 'DELETE') {
    await db.prepare('DELETE FROM walks WHERE id = ? AND household_id = ?').bind(m[1], h.id).run();
    return json({ ok: true });
  }

  // 地點
  if (path === '/places' && method === 'GET') {
    const { results } = await db.prepare(`SELECT p.*, a.nickname, f.nickname AS fav_nickname FROM places p
      LEFT JOIN members a ON a.id = p.member_id LEFT JOIN members f ON f.id = p.fav_by
      WHERE p.household_id = ? ORDER BY p.created_at DESC`).bind(h.id).all();
    return json({ items: results, categories: PLACE_CATS, google: !!env.GOOGLE_MAPS_KEY });
  }
  if (path === '/places/osm' && method === 'POST') {
    try { return json({ items: await osmSearch(env, h, body) }); }
    catch (e) { return fail(e.message || '搜尋失敗'); }
  }
  if (path === '/places/search' && method === 'POST') {
    try { return json({ items: await googleSearch(env, h, body) }); }
    catch (e) { return e.disabled ? json({ error: e.message, disabled: true }, 503) : fail(e.message || '搜尋失敗'); }
  }
  if (path === '/places/resolve' && method === 'POST') {
    try { return json(await resolveMapText(body.text)); } catch (e) { return fail(e.message || '讀不出這個連結'); }
  }
  if (path === '/places' && method === 'POST') {
    let p; try { p = cleanPlace(body); } catch (e) { return fail(e.message); }
    const id = uid();
    const fav = body.fav ? 1 : 0;
    await db.prepare(`INSERT INTO places (id, household_id, name, category, address, lat, lng, maps_url, note, fav, fav_by, member_id, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(id, h.id, p.name, p.category, p.address, p.lat, p.lng, p.maps_url, p.note,
      fav, fav ? me?.id || null : null, me?.id || null, nowIso()).run();
    return json({ id });
  }
  if ((m = path.match(/^\/places\/([\w-]+)\/fav$/)) && method === 'POST') {
    const fav = body.fav ? 1 : 0;
    await db.prepare('UPDATE places SET fav = ?, fav_by = ? WHERE id = ? AND household_id = ?').bind(fav, fav ? me?.id || null : null, m[1], h.id).run();
    return json({ ok: true });
  }
  if ((m = path.match(/^\/places\/([\w-]+)$/))) {
    if (method === 'PATCH') {
      let p; try { p = cleanPlace(body); } catch (e) { return fail(e.message); }
      await db.prepare(`UPDATE places SET name = ?, category = ?, address = ?, lat = ?, lng = ?, maps_url = ?, note = ? WHERE id = ? AND household_id = ?`)
        .bind(p.name, p.category, p.address, p.lat, p.lng, p.maps_url, p.note, m[1], h.id).run();
      return json({ ok: true });
    }
    if (method === 'DELETE') {
      await db.prepare('DELETE FROM places WHERE id = ? AND household_id = ?').bind(m[1], h.id).run();
      return json({ ok: true });
    }
  }
  return null;
}
