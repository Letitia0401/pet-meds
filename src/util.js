// 共用小工具
export const TZ_OFFSET_MIN = 8 * 60; // 台灣時間 UTC+8，無日光節約
export const FOLLOW_UPS = 3;         // 漏餵後再提醒次數
export const FOLLOW_UP_MIN = 15;     // 每幾分鐘再提醒一次

export const DEFAULT_FORMS = [
  ['藥丸', '顆', '💊'],
  ['液體', 'ml', '🧪'],
  ['滴劑', '滴', '💧'],
  ['外用藥膏', '次', '🧴'],
  ['粉劑', '包', '🥄'],
  ['針劑', '劑', '💉'],
];

// ---------- 小工具 ----------
export const uid = () => crypto.randomUUID();
export const nowIso = () => new Date().toISOString();
export const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
export const fail = (msg, status = 400) => json({ error: msg }, status);

export function randomToken() {
  const b = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export async function sha256(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/** 台灣時間的 Date 物件（用 UTC 欄位讀取） */
export function taipei(date = new Date()) {
  return new Date(date.getTime() + TZ_OFFSET_MIN * 60000);
}
export const pad = (n) => String(n).padStart(2, '0');
export const ymd = (t) => `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
export const hm = (t) => `${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}`;
export const slotOf = (t) => `${ymd(t)}T${hm(t)}`;
export function addDays(dateStr, n) {
  const d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return ymd(d);
}


export const fmtNum = (n) => (Math.round(n * 100) / 100).toString();

export function parseMed(m) {
  return {
    ...m,
    times: JSON.parse(m.times || '[]'),
    weekdays: JSON.parse(m.weekdays || '[]'),
    monthdays: JSON.parse(m.monthdays || '[]'),
  };
}

/** 某藥物在某天（YYYY-MM-DD）的所有給藥時段 */
export function slotsForDate(med, date) {
  if (!med.active) return [];
  if (date < med.start_date) return [];
  if (med.end_date && date > med.end_date) return [];
  const d = new Date(date + 'T00:00:00Z');
  if (med.schedule_type === 'weekly' && !med.weekdays.includes(d.getUTCDay())) return [];
  if (med.schedule_type === 'monthly') {
    const day = d.getUTCDate();
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    // 若設定 31 號但當月沒有 31 號，就在月底那天提醒
    const hit = med.monthdays.some((md) => md === day || (md > last && day === last));
    if (!hit) return [];
  }
  return [...med.times].sort().map((t) => `${date}T${t}`);
}

/** 平均每天用量，用來估計庫存還剩幾天 */
export function dailyUsage(med) {
  const perDay = med.times.length * med.dose;
  if (med.schedule_type === 'weekly') return (perDay * med.weekdays.length) / 7;
  if (med.schedule_type === 'monthly') return (perDay * med.monthdays.length) / 30;
  return perDay;
}
export function daysLeft(med) {
  if (med.stock == null) return null;
  const u = dailyUsage(med);
  return u > 0 ? med.stock / u : null;
}

