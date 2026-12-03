// 生活：散步（含定位計距）、寵物友善地點與收藏夾、毛孩照護分頁（體重＋建議）
import { AREAS, CITIES, areaOf } from './areas.js';

let C; // 共用工具，由 app.js 呼叫 install(ctx) 注入

export function install(ctx) { C = ctx; resumeTrack(); }

// ---------- 小工具 ----------
const today = () => C.state.data.today;
const md = (d) => `${+d.slice(5, 7)}/${+d.slice(8, 10)}`;
const addDays = (date, n) => { const d = new Date(date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dayDiff = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 86400000);
const kmText = (k) => (k >= 10 ? k.toFixed(1) : k.toFixed(2)).replace(/\.?0+$/, '') || '0';
function haversine(a, b) {
  const R = 6371, t = (d) => (d * Math.PI) / 180;
  const dLat = t(b.lat - a.lat), dLng = t(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(t(a.lat)) * Math.cos(t(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const r4 = (v) => Math.round(v * 1e4) / 1e4; // 約 11 公尺，保護隱私
const isWalker = (p) => p.species === '狗狗' || p.walk_goal_km > 0;
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

/** 年齡（月） */
export function ageMonths(birth, ref) {
  if (!birth) return null;
  ref ||= C?.state?.data?.today || new Date().toISOString().slice(0, 10); // 沒給參考日就用今天
  const [by, bm, bd] = birth.split('-').map(Number);
  const [ty, tm, td] = ref.split('-').map(Number);
  let m = (ty - by) * 12 + (tm - bm) - (td < bd ? 1 : 0);
  return m < 0 ? null : m;
}
export function ageText(birth, ref) {
  const m = ageMonths(birth, ref);
  if (m == null) return '';
  if (m < 12) return `${m} 個月`;
  return `${Math.floor(m / 12)} 歲${m % 12 ? ` ${m % 12} 個月` : ''}`;
}
/** 生命階段：狗 7 歲、貓 11 歲以上算老年 */
export function stageOf(pet, ref) {
  const m = ageMonths(pet.birth, ref);
  if (m == null) return null;
  if (m < 12) return '幼年';
  const senior = { 狗狗: 84, 貓咪: 132 }[pet.species];
  if (senior && m >= senior) return '老年';
  return '成年';
}

// =====================================================================
// 散步
// =====================================================================
export async function loadWalks() {
  try { C.state.walks = await C.api('/walks?days=60'); } catch (e) { C.toast(e.message); }
}

const weekFrom = () => addDays(today(), -6);
function weekKm(walks, petId) {
  const from = weekFrom();
  return walks.filter((w) => w.date >= from && w.pet_ids.includes(petId)).reduce((s, w) => s + w.km, 0);
}

export function viewWalks() {
  const { esc, state } = C;
  const w = state.walks;
  const pets = state.data.pets;
  let body = trackCard();

  if (!pets.length) {
    return `<div class="top"><h1>散步</h1></div><div class="empty"><div class="big">🦮</div><p>先到「毛孩」新增毛孩，才能記錄散步</p></div>`;
  }
  if (!w) return `<div class="top"><h1>散步</h1></div>${body}<div class="empty"><div class="big">⏳</div></div>`;

  // 本週（最近 7 天）每隻毛孩的里程
  const walkers = pets.filter((p) => !p.passed_on && (isWalker(p) || w.items.some((x) => x.pet_ids.includes(p.id))));
  if (walkers.length) {
    body += `<h3 class="sub-h">最近 7 天</h3><div class="walk-week">${walkers.map((p) => {
      const k = weekKm(w.items, p.id);
      const goal = p.walk_goal_km;
      const pct = goal ? Math.min(1, k / goal) : 0;
      return `<div class="ww">${C.avatar(p, 'sm')}<div class="ww-main"><div class="ww-top"><b>${esc(p.name)}</b>
        <span>${kmText(k)}${goal ? ` / ${kmText(goal)}` : ''} 公里${goal && k >= goal ? ' 🎉' : ''}</span></div>
        ${goal ? `<div class="bar"><i style="width:${pct * 100}%"></i></div>` : `<div class="ww-hint">到毛孩「編輯」可以設定每週目標</div>`}</div></div>`;
    }).join('')}</div>`;
  }

  if (!w.items.length) {
    body += `<div class="empty" style="padding:24px 16px"><div class="big">🐾</div><p>還沒有散步紀錄，出門走走吧！</p></div>`;
  } else {
    let last = '';
    body += `<h3 class="sub-h">紀錄</h3>`;
    for (const x of w.items) {
      if (x.date !== last) {
        const rel = x.date === today() ? '今天・' : x.date === addDays(today(), -1) ? '昨天・' : '';
        body += `<div class="hist-day">${rel}${md(x.date)}</div>`;
        last = x.date;
      }
      const ps = x.pet_ids.map(C.petById).filter(Boolean);
      body += `<button class="rec-card" data-act="walk-edit" data-id="${x.id}">
        <div class="walk-avs">${ps.slice(0, 3).map((p) => C.avatar(p, 'sm')).join('')}</div>
        <div class="rec-main">
          <div class="rec-title">${kmText(x.km)} 公里${x.minutes ? `・${x.minutes} 分鐘` : ''}</div>
          <div class="rec-sub">${esc(ps.map((p) => p.name).join('、'))}${x.place ? `・📍 ${esc(x.place)}` : ''}</div>
          ${x.note ? `<div class="rec-sub clamp">${esc(x.note)}</div>` : ''}
          <div class="rec-meta">🦶 ${esc(x.nickname || '')} 帶去的${x.has_route ? '・點開看路線' : x.start_lat != null ? '・有定位' : ''}</div>
        </div>${x.preview ? routeThumb(x.preview) : ''}</button>`;
    }
  }
  return `<div class="top"><h1>散步</h1><button class="btn sm ghost" data-act="walk-new">✏️ 手動記錄</button></div>${body}`;
}

// ---------- 定位計距 ----------
// 散步中的狀態存在這支手機，App 被關掉重開也接得回來
const TRACK_KEY = 'pm.walk';
let track = null; // { startedAt, km, first, last, watchId }
let tickTimer = null;
let wakeLock = null;

function trackCard() {
  if (!track) {
    return `<div class="track-card">
      <div class="track-ic">🦮</div>
      <div style="flex:1"><b>出門散步</b><div class="track-sub">用手機定位自動算距離和時間</div></div>
      <button class="btn" data-act="walk-start">開始</button></div>`;
  }
  return `<div class="track-card on">
    <div class="track-live"><div><span id="tk-km">${kmText(track.km)}</span><small>公里</small></div>
      <div><span id="tk-time">${elapsed()}</span><small>時間</small></div></div>
    <div class="track-sub" id="tk-msg">${track.msg || '散步中…螢幕請保持開著，關掉可能會停止計距'}</div>
    <div class="row" style="margin-top:12px"><button class="btn plain" data-act="walk-cancel">取消</button><button class="btn" data-act="walk-stop">結束散步</button></div>
  </div>`;
}
function elapsed() {
  const s = Math.max(0, Math.floor((Date.now() - track.startedAt) / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
  return (h ? `${h}:${String(m).padStart(2, '0')}` : `${m}`) + `:${String(ss).padStart(2, '0')}`;
}
function saveTrack() {
  if (!track) return store.set(TRACK_KEY, null);
  const { watchId, msg, ...keep } = track;
  store.set(TRACK_KEY, keep);
}
function paintTrack() {
  const k = document.getElementById('tk-km');
  if (!k) return;
  k.textContent = kmText(track.km);
  document.getElementById('tk-time').textContent = elapsed();
  if (track.msg) document.getElementById('tk-msg').textContent = track.msg;
}
function onPos(pos) {
  if (!track) return;
  const p = { lat: pos.coords.latitude, lng: pos.coords.longitude, t: pos.timestamp || Date.now() };
  if (pos.coords.accuracy > 50) { track.msg = `定位不太準（±${Math.round(pos.coords.accuracy)} 公尺），等一下訊號…`; return paintTrack(); }
  track.msg = '散步中…螢幕請保持開著，關掉可能會停止計距';
  if (!track.first) track.first = p;
  if (track.last) {
    const d = haversine(track.last, p);
    const hrs = Math.max(1 / 3600, (p.t - track.last.t) / 3600000);
    if (d < 0.005) return paintTrack();          // 原地晃動不算
    if (d / hrs <= 15) track.km += d;            // 時速超過 15 公里多半是定位跳動
  }
  track.last = p;
  addPt(p);
  saveTrack();
  paintTrack();
}
/** 路線點：離上一個點 8 公尺以上才記，最多 3000 點 */
function addPt(p, force) {
  track.pts ??= [];
  const prev = track.pts[track.pts.length - 1];
  if (!force && prev && haversine({ lat: prev[0], lng: prev[1] }, p) < 0.008) return;
  if (track.pts.length >= 3000) return;
  track.pts.push([Math.round(p.lat * 1e5) / 1e5, Math.round(p.lng * 1e5) / 1e5]);
}
function watch() {
  track.watchId = navigator.geolocation.watchPosition(onPos, (err) => {
    track.msg = err.code === 1 ? '沒有定位權限：請到 iPhone「設定 → 隱私權 → 定位服務」允許 Safari 網站使用定位' : '暫時抓不到定位，會繼續嘗試…';
    paintTrack();
  }, { enableHighAccuracy: true, maximumAge: 3000, timeout: 20000 });
  clearInterval(tickTimer);
  tickTimer = setInterval(paintTrack, 1000);
  navigator.wakeLock?.request('screen').then((l) => { wakeLock = l; }).catch(() => {});
}
function resumeTrack() {
  const saved = store.get(TRACK_KEY);
  if (!saved || !navigator.geolocation) return;
  if (Date.now() - saved.startedAt > 6 * 3600e3) return store.set(TRACK_KEY, null); // 太久以前的就不接了
  track = saved;
  watch();
}
document.addEventListener('visibilitychange', () => {
  if (track && document.visibilityState === 'visible' && !wakeLock) navigator.wakeLock?.request('screen').then((l) => { wakeLock = l; }).catch(() => {});
  if (document.visibilityState !== 'visible') wakeLock = null;
});
function endTrack() {
  if (track?.watchId != null) navigator.geolocation.clearWatch(track.watchId);
  clearInterval(tickTimer);
  wakeLock?.release?.().catch(() => {});
  wakeLock = null;
  const t = track;
  track = null;
  saveTrack();
  return t;
}

// ---------- 路線圖 ----------
/** 列表右邊的小路線縮圖（SVG，不用載地圖） */
function routeThumb(pts) {
  const S = 56, pad = 6;
  const k = Math.cos(pts[0][0] * Math.PI / 180);
  const xs = pts.map((p) => p[1] * k), ys = pts.map((p) => -p[0]);
  const minX = Math.min(...xs), minY = Math.min(...ys), w = Math.max(...xs) - minX, h = Math.max(...ys) - minY;
  const sc = (S - pad * 2) / (Math.max(w, h) || 1e-6);
  const offX = (S - w * sc) / 2, offY = (S - h * sc) / 2;
  const P = pts.map((_, i) => [((xs[i] - minX) * sc + offX).toFixed(1), ((ys[i] - minY) * sc + offY).toFixed(1)]);
  const a = P[0], b = P[P.length - 1];
  return `<svg class="route-thumb" viewBox="0 0 ${S} ${S}" aria-label="路線縮圖"><polyline points="${P.map((q) => q.join(',')).join(' ')}" fill="none" stroke="var(--accent)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="${a[0]}" cy="${a[1]}" r="4" fill="#4caf7a" stroke="#fff" stroke-width="1.5"/><circle cx="${b[0]}" cy="${b[1]}" r="4" fill="var(--late)" stroke="#fff" stroke-width="1.5"/></svg>`;
}
/** 在表單裡畫出完整路線（Leaflet＋OpenStreetMap） */
async function drawRoute(pts) {
  const el = C.$('#wf-map');
  if (!el) return;
  if (!pts || pts.length < 2) { el.style.display = 'none'; return; }
  let L;
  try { L = await loadLeaflet(); } catch { el.textContent = '地圖載入失敗'; return; }
  if (!document.body.contains(el)) return;
  const map = L.map(el, { zoomControl: false, attributionControl: true });
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
  const color = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#d0623a';
  const line = L.polyline(pts, { color, weight: 5, opacity: 0.9, lineJoin: 'round' }).addTo(map);
  const dot = (p, html) => L.marker(p, { icon: L.divIcon({ className: 'pin-wrap', html: `<div class="route-dot">${html}</div>`, iconSize: [28, 28], iconAnchor: [14, 14] }) }).addTo(map);
  dot(pts[0], '🟢');
  dot(pts[pts.length - 1], '🏁');
  map.fitBounds(line.getBounds().pad(0.15), { maxZoom: 17 });
}

// ---------- 散步表單 ----------
function walkForm(walk, pre = {}) {
  const { esc, state } = C;
  const pets = state.data.pets;
  const def = pets.filter(isWalker);
  let sel = walk ? [...walk.pet_ids] : (def.length ? def : pets.length === 1 ? pets : []).map((p) => p.id);
  const v = walk || { date: today(), km: pre.km ?? '', minutes: pre.minutes ?? '', place: '', note: '' };
  const placeNames = (state.places?.items || []).map((p) => p.name);
  const hasLoc = walk ? walk.start_lat != null : !!pre.start;
  C.sheet(`
    <div class="sheet-top"><h2>${walk ? '散步紀錄' : '記錄散步 🦮'}</h2></div>
    ${(walk?.has_route || pre.route) ? `<div class="walk-map" id="wf-map"></div><p class="hint-line" style="margin-top:0">🟢 起點　🏁 終點・路線只有家人看得到</p>` : ''}
    <div class="field"><div class="label">誰去散步（可複選）</div><div class="species" id="wf-pets">${pets.map((p) =>
      `<button type="button" data-wp="${p.id}" class="${sel.includes(p.id) ? 'on' : ''}">${C.speciesEmoji(p.species)} ${esc(p.name)}</button>`).join('')}</div></div>
    <div class="row"><div class="field"><label>日期</label><input class="input" type="date" id="wf-date" value="${v.date}"></div>
      <div class="field"><label>距離（公里）</label><input class="input" type="number" inputmode="decimal" step="0.01" min="0" id="wf-km" value="${v.km === '' ? '' : kmText(+v.km)}" placeholder="例：1.5"></div></div>
    <div class="row"><div class="field"><label>時間（分鐘）</label><input class="input" type="number" inputmode="numeric" min="0" id="wf-min" value="${v.minutes ?? ''}" placeholder="選填"></div>
      <div class="field"><label>地點</label><input class="input" id="wf-place" list="wf-places" maxlength="60" value="${esc(v.place)}" placeholder="選填">
        <datalist id="wf-places">${placeNames.map((n) => `<option value="${esc(n)}">`).join('')}</datalist></div></div>
    <div class="field"><label>備註</label><input class="input" id="wf-note" maxlength="300" value="${esc(v.note)}" placeholder="天氣、毛孩狀況（選填）"></div>
    ${(walk?.has_route || pre.route) ? '' : hasLoc ? `<p class="hint-line">📍 有記錄起點／終點（約略位置，只有家人看得到）</p>` : ''}
    ${walk?.start_lat != null && !walk.has_route ? `<p class="hint-line"><a href="${routeUrl(walk)}" target="_blank" rel="noopener">在 Google 地圖看起點終點 ↗</a></p>` : ''}
    <button class="btn block" id="wf-save">儲存</button>
    ${walk ? `<button class="btn block danger" style="margin-top:10px" id="wf-del">刪除這筆紀錄</button>` : ''}
  `);
  if (pre.route) drawRoute(pre.route);
  else if (walk?.has_route) C.api(`/walks/${walk.id}/route`).then((r) => drawRoute(r.route)).catch(() => {});
  C.$$('[data-wp]').forEach((b) => b.onclick = () => {
    const id = b.dataset.wp;
    sel = sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id];
    b.classList.toggle('on');
  });
  C.$('#wf-save').onclick = async (e) => {
    e.target.disabled = true;
    const body = {
      pet_ids: sel, date: C.$('#wf-date').value, km: C.$('#wf-km').value, minutes: C.$('#wf-min').value,
      place: C.$('#wf-place').value, note: C.$('#wf-note').value,
      ...(pre.start ? { start_lat: pre.start.lat, start_lng: pre.start.lng } : {}),
      ...(pre.end ? { end_lat: pre.end.lat, end_lng: pre.end.lng } : {}),
      ...(pre.route ? { route: pre.route } : {}),
    };
    try {
      if (walk) await C.api('/walks/' + walk.id, { method: 'PATCH', body });
      else await C.api('/walks', { method: 'POST', body });
      await loadWalks();
      C.closeSheet();
      C.toast(walk ? '已儲存' : '散步記好了，辛苦了 🐾');
    } catch (err) { C.toast(err.message); e.target.disabled = false; }
  };
  C.$('#wf-del')?.addEventListener('click', async () => {
    if (!await askConfirm('確定刪除這筆散步紀錄嗎？')) return;
    await C.api('/walks/' + walk.id, { method: 'DELETE' });
    await loadWalks();
    C.closeSheet();
    C.toast('已刪除');
  });
}
const routeUrl = (w) => w.end_lat != null
  ? `https://www.google.com/maps/dir/?api=1&origin=${w.start_lat},${w.start_lng}&destination=${w.end_lat},${w.end_lng}&travelmode=walking`
  : `https://www.google.com/maps/search/?api=1&query=${w.start_lat},${w.start_lng}`;

// =====================================================================
// 寵物友善地點
// =====================================================================
const pf = { fav: false, cat: 'all', q: '', near: false, city: '', dist: '', mode: 'list' };
let myPos = null;

export async function loadPlaces() {
  try { C.state.places = await C.api('/places'); } catch (e) { C.toast(e.message); }
}
const CAT_IC = { 餐廳: '🍽', 咖啡廳: '☕️', 公園: '🌳', 步道: '🥾', 民宿: '🏡', 動物醫院: '🏥', 寵物店: '🦴', 其他: '📍' };
const mapsLink = (p) => p.maps_url
  || (p.lat != null ? `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}` : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.name + ' ' + p.address)}`);

const withArea = (p) => (p._area ??= areaOf(p.address));
function filtered() {
  const P = C.state.places;
  const words = pf.q.toLowerCase().split(/\s+/).filter(Boolean);
  let list = P.items.filter((p) => (!pf.fav || p.fav) && (pf.cat === 'all' || p.category === pf.cat)
    && (!pf.city || withArea(p).city === pf.city) && (!pf.dist || withArea(p).district === pf.dist)
    && words.every((w) => `${p.name} ${p.address} ${p.note} ${p.category}`.toLowerCase().includes(w)))
    .map((p) => ({ p, d: myPos && p.lat != null ? haversine(myPos, p) : null }));
  if (pf.near && myPos) list.sort((a, b) => (a.d ?? 1e9) - (b.d ?? 1e9));
  return { list, words };
}

export function viewPlaces() {
  const { esc, state } = C;
  const P = state.places;
  if (!P) return `<div class="top"><h1>地點</h1></div><div class="empty"><div class="big">⏳</div></div>`;
  const favN = P.items.filter((p) => p.fav).length;
  const usedCats = P.categories.filter((c) => P.items.some((p) => p.category === c));
  // 縣市／區域選單：只列出已經有地點的
  const cities = CITIES.filter((c) => P.items.some((p) => withArea(p).city === c));
  if (pf.city && !cities.includes(pf.city)) { pf.city = ''; pf.dist = ''; }
  const dists = pf.city ? AREAS[pf.city].filter((d) => P.items.some((p) => withArea(p).city === pf.city && withArea(p).district === d)) : [];
  if (pf.mode === 'map') setTimeout(mountMap, 0);
  return `
    <div class="top"><h1>地點</h1>
      <div class="seg mini-seg">
        <button data-act="place-mode" data-m="list" class="${pf.mode === 'list' ? 'on' : ''}" aria-label="列表">📋</button>
        <button data-act="place-mode" data-m="map" class="${pf.mode === 'map' ? 'on' : ''}" aria-label="地圖">🗺</button>
      </div>
      <button class="btn sm" data-act="place-new">🔍 找地點</button></div>
    <div class="seg" style="margin-bottom:12px">
      <button data-act="place-fav" data-f="0" class="${pf.fav ? '' : 'on'}">全部（${P.items.length}）</button>
      <button data-act="place-fav" data-f="1" class="${pf.fav ? 'on' : ''}">❤️ 收藏夾（${favN}）</button>
    </div>
    ${P.items.length ? `
    <div class="area-row">
      <select class="input" id="pl-city" aria-label="縣市"><option value="">全部縣市</option>${cities.map((c) => `<option ${pf.city === c ? 'selected' : ''}>${c}</option>`).join('')}</select>
      <select class="input" id="pl-dist" aria-label="區域" ${pf.city ? '' : 'disabled'}><option value="">${pf.city ? '全部區域' : '先選縣市'}</option>${dists.map((d) => `<option ${pf.dist === d ? 'selected' : ''}>${d}</option>`).join('')}</select>
    </div>
    ${pf.mode === 'list' ? `<input class="input" type="search" id="pl-q" placeholder="在我的地點裡找名稱、地址、備註" value="${esc(pf.q)}" style="margin-bottom:10px">` : ''}
    <div class="chips">
      ${pf.mode === 'list' ? `<button class="chip ${pf.near ? 'on' : ''}" data-act="place-near">📍 離我最近</button>` : ''}
      <button class="chip ${pf.cat === 'all' ? 'on' : ''}" data-act="place-cat" data-c="all">全部類型</button>
      ${usedCats.map((c) => `<button class="chip ${pf.cat === c ? 'on' : ''}" data-act="place-cat" data-c="${c}">${CAT_IC[c]} ${c}</button>`).join('')}
    </div>` : ''}
    ${pf.mode === 'map' ? `<div id="pl-map" class="pl-map"></div><div class="hint" id="pl-map-msg"></div>` : `<div id="pl-list">${placeList()}</div>`}`;
}
function placeList() {
  const { esc, state } = C;
  const P = state.places;
  if (!P.items.length) {
    return `<div class="empty"><div class="big">🗺️</div><p>還沒有地點<br>按「🔍 找地點」直接搜尋 Google 地圖，<br>找到喜歡的店就能加進來</p>
      <button class="btn" data-act="place-new">🔍 找地點</button></div>`;
  }
  const { list, words } = filtered();
  if (!list.length) {
    return pf.fav && !words.length && pf.cat === 'all' && !pf.city
      ? `<div class="empty"><div class="big">🤍</div><p>收藏夾是空的<br>在想去的地點按 🤍 就會收進來，全家都看得到</p></div>`
      : `<div class="empty"><div class="big">🔍</div><p>沒有符合的地點</p></div>`;
  }
  return list.map(({ p, d }) => `
    <div class="place">
      <div class="pl-head">
        <div class="pl-ic">${CAT_IC[p.category] || '📍'}</div>
        <div class="pl-main">
          <div class="pl-name">${esc(p.name)}</div>
          <div class="pl-tags"><span class="mini-tag">${esc(p.category)}</span>${withArea(p).city ? `<span class="mini-tag">${esc(withArea(p).city.slice(0, 2) + withArea(p).district)}</span>` : ''}${d != null ? `<span class="mini-tag">約 ${d < 1 ? Math.round(d * 1000) + ' 公尺' : d.toFixed(1) + ' 公里'}</span>` : ''}</div>
        </div>
        <button class="heart ${p.fav ? 'on' : ''}" data-act="place-heart" data-id="${p.id}" aria-label="${p.fav ? '取消收藏' : '加入收藏'}">${p.fav ? '❤️' : '🤍'}</button>
      </div>
      ${p.address ? `<div class="pl-addr">${esc(p.address)}</div>` : ''}
      ${p.note ? `<div class="pl-note">📝 ${esc(p.note)}</div>` : ''}
      <div class="pl-foot">
        <span>${p.fav && p.fav_nickname ? `❤️ ${esc(p.fav_nickname)} 收藏` : `✍️ ${esc(p.nickname || '')} 新增`}</span>
        <a class="btn sm ghost" href="${esc(mapsLink(p))}" target="_blank" rel="noopener">🗺 開地圖</a>
        <button class="btn sm plain" data-act="place-edit" data-id="${p.id}">編輯</button>
      </div>
    </div>`).join('');
}

// ---------- 地圖模式（Leaflet＋OpenStreetMap 圖磚，免費、不需金鑰） ----------
let leafletP = null;
function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  leafletP ??= new Promise((resolve, reject) => {
    const css = document.createElement('link');
    css.rel = 'stylesheet'; css.href = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css';
    document.head.appendChild(css);
    const js = document.createElement('script');
    js.src = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js';
    js.onload = () => resolve(window.L);
    js.onerror = () => { leafletP = null; reject(new Error('地圖載入失敗，請檢查網路')); };
    document.head.appendChild(js);
  });
  return leafletP;
}
let mapView = null; // 記住上次看的範圍，切換篩選時不要一直跳
async function mountMap() {
  const el = C.$('#pl-map');
  if (!el || el.dataset.ready) return;
  el.dataset.ready = '1';
  let L;
  try { L = await loadLeaflet(); } catch (e) { C.$('#pl-map-msg').textContent = e.message; return; }
  if (!document.body.contains(el)) return;
  const map = L.map(el, { zoomControl: false, attributionControl: true });
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  const { list } = filtered();
  const pts = list.filter(({ p }) => p.lat != null);
  const { esc } = C;
  for (const { p } of pts) {
    const icon = L.divIcon({ className: 'pin-wrap', html: `<div class="pin ${p.fav ? 'fav' : ''}"><span>${p.fav ? '❤️' : CAT_IC[p.category] || '📍'}</span></div>`, iconSize: [38, 38], iconAnchor: [19, 46], popupAnchor: [0, -38] });
    L.marker([p.lat, p.lng], { icon }).addTo(map).bindPopup(`
      <div class="pop"><b>${esc(p.name)}</b><span>${esc(p.category)}${p.address ? '・' + esc(p.address) : ''}</span>
      ${p.note ? `<span>📝 ${esc(p.note)}</span>` : ''}
      <div class="pop-btns"><a href="${esc(mapsLink(p))}" target="_blank" rel="noopener">🗺 開 Google 地圖</a>
      <a href="https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}" target="_blank" rel="noopener">🧭 導航</a></div></div>`);
  }
  if (myPos) L.circleMarker([myPos.lat, myPos.lng], { radius: 8, color: '#fff', weight: 3, fillColor: '#3b82f6', fillOpacity: 1 }).addTo(map);
  const key = `${pf.city}|${pf.dist}|${pf.fav}|${pf.cat}`;
  if (mapView && mapView.key === key) map.setView(mapView.center, mapView.zoom);
  else if (pts.length) map.fitBounds(L.latLngBounds(pts.map(({ p }) => [p.lat, p.lng])).pad(0.25), { maxZoom: 16 });
  else if (myPos) map.setView([myPos.lat, myPos.lng], 14);
  else map.setView([23.7, 121], 7);
  map.on('moveend', () => { mapView = { key, center: map.getCenter(), zoom: map.getZoom() }; });
  const miss = list.length - pts.length;
  C.$('#pl-map-msg').textContent = !C.state.places.items.length ? '還沒有地點，按右上角「🔍 找地點」加進來，就會出現在地圖上' : !list.length ? '沒有符合的地點' : miss ? `有 ${miss} 個地點沒有位置，所以沒顯示在地圖上` : '點地圖上的圖釘看詳細資料';
}

function repaintPlaces() { const el = C.$('#pl-list'); if (el) el.innerHTML = placeList(); }
document.addEventListener('input', (e) => { if (e.target.id === 'pl-q') { pf.q = e.target.value; repaintPlaces(); } });
document.addEventListener('change', (e) => {
  if (e.target.id === 'pl-city') { pf.city = e.target.value; pf.dist = ''; C.render(); }
  if (e.target.id === 'pl-dist') { pf.dist = e.target.value; C.render(); }
});

function getPos() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('這支手機無法取得位置'));
    navigator.geolocation.getCurrentPosition((p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      (err) => reject(new Error(err.code === 1 ? '沒有定位權限，請到手機設定允許' : '暫時抓不到位置，等一下再試')),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
  });
}

// ---------- 搜尋 Google 地圖 ----------
const QUICK = ['寵物友善餐廳', '寵物友善咖啡', '動物醫院', '寵物店', '狗狗公園', '寵物友善住宿'];
const OSM_QUICK = ['動物醫院', '寵物店', '公園', '咖啡廳', '餐廳', '住宿'];
const QUICK_CAT = { 公園: '公園', 咖啡廳: '咖啡廳', 餐廳: '餐廳', 住宿: '民宿',  寵物友善餐廳: '餐廳', 寵物友善咖啡: '咖啡廳', 動物醫院: '動物醫院', 寵物店: '寵物店', 狗狗公園: '公園', 寵物友善住宿: '民宿' };
const srch = { city: null, dist: '', q: '', items: null, busy: false, msg: '' };
// 搜尋結果畫在地圖上：每個結果一根圖釘，點圖釘可以直接加入
let srchMap = null, srchPins = [];
async function mountSearchMap(res, saved, savedName) {
  const el = C.$('#gs-map');
  if (!el) return;
  let L;
  try { L = await loadLeaflet(); } catch { el.textContent = '地圖載入失敗'; return; }
  if (!document.body.contains(el)) return;
  const { esc } = C;
  srchMap = L.map(el, { zoomControl: false, attributionControl: true });
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(srchMap);
  srchPins = res.map((r, i) => {
    if (r.lat == null) return null;
    const has = saved.has(r.maps_url) || savedName.has(r.name);
    const icon = L.divIcon({ className: 'pin-wrap', html: `<div class="pin ${has ? 'fav' : ''}"><span>${has ? '✓' : CAT_IC[r.category] || '📍'}</span></div>`, iconSize: [38, 38], iconAnchor: [19, 46], popupAnchor: [0, -40] });
    return L.marker([r.lat, r.lng], { icon }).addTo(srchMap).bindPopup(`<div class="pop"><b>${esc(r.name)}</b>${r.address ? `<span>${esc(r.address)}</span>` : ''}
      <div class="pop-btns">${has ? '<span>已在我的地點 ✓</span>' : `<button class="btn sm" data-gadd="${i}">＋ 加入</button>`}<a href="${esc(r.maps_url)}" target="_blank" rel="noopener">Google 地圖</a></div></div>`);
  });
  if (myPos && !srch.city) L.circleMarker([myPos.lat, myPos.lng], { radius: 8, color: '#fff', weight: 3, fillColor: '#3b82f6', fillOpacity: 1 }).addTo(srchMap);
  const pts = res.filter((r) => r.lat != null).map((r) => [r.lat, r.lng]);
  if (pts.length) srchMap.fitBounds(L.latLngBounds(pts).pad(0.15), { maxZoom: 16 });
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-gadd]');
    if (!b) return;
    const r = srch.items[+b.dataset.gadd];
    placeForm(null, { name: r.name, category: r.category, address: r.address, lat: r.lat, lng: r.lng, maps_url: r.maps_url, fav: true });
  });
}
function focusPin(i) {
  const m = srchPins[i];
  if (!m || !srchMap) return;
  C.$('#gs-map')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  srchMap.setView(m.getLatLng(), Math.max(srchMap.getZoom(), 16));
  m.openPopup();
}

function searchSheet() {
  const { esc, state } = C;
  if (srch.city == null) {
    try { const v = JSON.parse(localStorage.getItem('pm.area') || 'null'); srch.city = v?.city || ''; srch.dist = v?.dist || ''; } catch { srch.city = ''; }
  }
  const saved = new Set(state.places.items.map((p) => p.maps_url).filter(Boolean));
  const savedName = new Set(state.places.items.map((p) => p.name));
  const res = srch.items;
  C.sheet(`
    <div class="sheet-top"><h2>🔍 找寵物友善地點</h2></div>
    <div class="area-row">
      <select class="input" id="gs-city" aria-label="縣市"><option value="">📍 我附近</option>${CITIES.map((c) => `<option ${srch.city === c ? 'selected' : ''}>${c}</option>`).join('')}</select>
      <select class="input" id="gs-dist" aria-label="區域" ${srch.city ? '' : 'disabled'}><option value="">${srch.city ? '全部區域' : '—'}</option>${(AREAS[srch.city] || []).map((d) => `<option ${srch.dist === d ? 'selected' : ''}>${d}</option>`).join('')}</select>
    </div>
    <form class="gs-bar" id="gs-form">
      <input class="input" type="search" id="gs-q" enterkeyhint="search" maxlength="60" placeholder="想找什麼？例：可以帶狗的火鍋" value="${esc(srch.q)}">
      <button class="btn" type="submit" ${srch.busy ? 'disabled' : ''}>${srch.busy ? '…' : '搜尋'}</button>
    </form>
    <div class="chips" style="margin-top:8px">${(state.places.google ? QUICK : OSM_QUICK).map((q) => `<button type="button" class="chip ${srch.q === q ? 'on' : ''}" data-gq="${q}">${q}</button>`).join('')}</div>
    ${!state.places.google ? `<details class="paste-more"><summary>在 Google 地圖找到的店，貼連結加入</summary><div class="import-box" style="margin-top:8px">
      <div class="label">在 Google 地圖找到喜歡的店後</div>
      <div class="hint">按「分享」→「複製連結」，回到這裡按「📋 貼上」就會自動帶入</div>
      <textarea class="input" id="gs-link" rows="2" placeholder="https://maps.app.goo.gl/..."></textarea>
      <div class="row" style="margin-top:8px">
        ${navigator.clipboard?.readText ? `<button type="button" class="btn sm plain" id="gs-paste">📋 貼上</button>` : ''}
        <button type="button" class="btn sm" id="gs-read">讀取地點資料</button>
      </div>
      <div class="hint" id="gs-readmsg"></div>
    </div></details>` : ''}
    <div class="gs-results">
      ${res && res.length ? `<div class="gs-map" id="gs-map"></div>` : ''}
      ${srch.msg ? `<div class="hint" style="margin:8px 2px">${esc(srch.msg)}</div>` : ''}
      ${res ? res.length ? res.map((r, i) => {
        const has = saved.has(r.maps_url) || savedName.has(r.name);
        const d = myPos && r.lat != null ? haversine(myPos, r) : null;
        return `<div class="gs-item">
          <div class="pl-ic">${CAT_IC[r.category] || '📍'}</div>
          <div class="pl-main" data-gfocus="${i}">
            <div class="pl-name">${esc(r.name)}</div>
            <div class="gs-sub">${esc(r.type || r.category)}${d != null ? `・${d < 1 ? Math.round(d * 1000) + ' 公尺' : d.toFixed(1) + ' 公里'}` : ''}${r.closed ? '・<b class="late-t">暫停營業</b>' : ''}</div>
            <div class="gs-sub">${esc(r.address)}</div>
          </div>
          ${has ? `<span class="gs-has">已加入 ✓</span>` : `<button class="btn sm" data-gi="${i}">＋ 加入</button>`}
        </div>`;
      }).join('') : `<div class="empty" style="padding:20px 0"><div class="big">🔍</div><p>找不到，換個關鍵字或區域試試</p></div>` : ''}
    </div>
    <div class="gs-foot">${state.places.google ? '找不到？' : ''}<button type="button" class="link-btn" id="gs-manual">${state.places.google ? '貼上分享連結或自己填' : '沒有連結，自己填'}</button></div>
    ${state.places.google ? '<p class="gs-credit">搜尋結果來自 Google 地圖</p>'
      : `<p class="gs-credit">地圖資料來自 OpenStreetMap，不會標示是否寵物友善，出發前先打電話問問看・<a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${srch.q || '寵物友善'} ${srch.city ? srch.city + srch.dist : ''}`)}" target="_blank" rel="noopener">改用 Google 地圖找</a></p>`}
  `);
  if (res && res.length) mountSearchMap(res, saved, savedName);
  const keep = () => {
    srch.city = C.$('#gs-city').value; srch.dist = C.$('#gs-dist').value; srch.q = C.$('#gs-q').value.trim();
    try { localStorage.setItem('pm.area', JSON.stringify({ city: srch.city, dist: srch.dist })); } catch {}
  };
  C.$('#gs-city').onchange = () => { keep(); srch.dist = ''; searchSheet(); };
  C.$('#gs-dist').onchange = () => { keep(); if (srch.q) run(); };
  const run = async () => {
    keep();
    if (!srch.q) { C.$('#gs-q').focus(); return; }
    srch.busy = true; srch.msg = ''; searchSheet();
    try {
      if (!srch.city && !myPos) { try { myPos = await getPos(); } catch (e) { srch.msg = e.message + '，可以改選縣市'; } }
      const body = { q: srch.q, city: srch.city, district: srch.dist, ...(!srch.city && myPos ? { lat: myPos.lat, lng: myPos.lng } : {}) };
      srch.items = (await C.api(state.places.google ? '/places/search' : '/places/osm', { method: 'POST', body })).items;
    } catch (e) { srch.items = null; srch.msg = e.message; }
    srch.busy = false;
    if (C.$('#gs-form')) searchSheet();
  };
  C.$('#gs-form').onsubmit = (e) => { e.preventDefault(); C.$('#gs-q').blur(); run(); };
  C.$$('[data-gq]').forEach((b) => b.onclick = () => { C.$('#gs-q').value = b.dataset.gq; run(); });
  C.$$('[data-gi]').forEach((b) => b.onclick = () => {
    const r = srch.items[+b.dataset.gi];
    placeForm(null, { name: r.name, category: r.category, address: r.address, lat: r.lat, lng: r.lng, maps_url: r.maps_url, fav: true });
  });
  C.$('#gs-manual').onclick = () => placeForm(null);
  C.$$('[data-gfocus]').forEach((el) => el.onclick = () => focusPin(+el.dataset.gfocus));
  const readLink = async () => {
    const text = C.$('#gs-link')?.value.trim();
    if (!text) return;
    const msg = C.$('#gs-readmsg');
    msg.textContent = '讀取中…';
    try {
      const r = await C.api('/places/resolve', { method: 'POST', body: { text } });
      if (!r.name && r.lat == null) { msg.textContent = '讀不到地點資料，請確認是 Google 地圖的分享連結'; return; }
      const cat = QUICK_CAT[srch.q] || '其他';
      placeForm(null, { name: r.name || '', category: cat, address: r.address || '', lat: r.lat, lng: r.lng, maps_url: r.maps_url || '', fav: true });
    } catch (err) { msg.textContent = err.message; }
  };
  C.$('#gs-read')?.addEventListener('click', readLink);
  C.$('#gs-link')?.addEventListener('paste', () => setTimeout(readLink, 50));
  C.$('#gs-paste')?.addEventListener('click', async () => {
    try { C.$('#gs-link').value = await navigator.clipboard.readText(); readLink(); } catch { C.toast('沒辦法讀取剪貼簿，請長按輸入框貼上'); }
  });
}

function placeForm(place, pre) {
  const { esc, state } = C;
  const cats = state.places.categories;
  const f = place ? { ...place } : { name: '', category: '餐廳', address: '', lat: null, lng: null, maps_url: '', note: '', fav: true, ...(pre || {}) };
  const locText = () => f.lat != null ? `📍 已有位置（${f.lat.toFixed(4)}, ${f.lng.toFixed(4)}）` : '還沒有位置，無法算距離';
  C.sheet(`
    <div class="sheet-top"><h2>${place ? '編輯地點' : pre ? '加入我的地點' : '自己新增地點'}</h2></div>
    ${place || pre ? '' : `<div class="import-box">
      <div class="label">從 Google 地圖匯入</div>
      <div class="hint">在 Google 地圖打開店家 → 按「分享」→「複製連結」，再貼到這裡（Apple 地圖的連結也可以）</div>
      <textarea class="input" id="pl-link" rows="2" placeholder="https://maps.app.goo.gl/..."></textarea>
      <div class="row" style="margin-top:8px">
        ${navigator.clipboard?.readText ? `<button type="button" class="btn sm plain" id="pl-paste">📋 貼上</button>` : ''}
        <button type="button" class="btn sm" id="pl-read">讀取地點資料</button>
      </div>
      <div class="hint" id="pl-readmsg"></div>
    </div>`}
    <div class="field"><label>名稱</label><input class="input" id="pl-name" maxlength="60" value="${esc(f.name)}" placeholder="例：森林小徑咖啡"></div>
    <div class="field"><div class="label">類型</div><div class="species" id="pl-cats">${cats.map((c) =>
      `<button type="button" data-pc="${c}" class="${f.category === c ? 'on' : ''}">${CAT_IC[c]} ${c}</button>`).join('')}</div></div>
    <div class="field"><label>地址</label><input class="input" id="pl-addr" maxlength="120" value="${esc(f.address)}" placeholder="選填"></div>
    <div class="field"><label>備註</label><textarea class="input" id="pl-note" rows="2" maxlength="300" placeholder="例：可以帶進店裡、要牽繩、週二公休">${esc(f.note)}</textarea></div>
    <div class="field"><div class="row"><div class="hint" id="pl-loc" style="flex:1;margin:0">${locText()}</div>
      <button type="button" class="btn sm plain" style="flex:none" id="pl-here">用我現在的位置</button></div></div>
    ${place ? '' : `<label class="check-row"><input type="checkbox" id="pl-fav" ${f.fav ? 'checked' : ''}> ❤️ 同時加到收藏夾</label>`}
    <button class="btn block" id="pl-save">儲存</button>
    ${place ? `<button class="btn block danger" style="margin-top:10px" id="pl-del">刪除這個地點</button>` : ''}
  `);
  const fill = (r) => {
    if (r.name) C.$('#pl-name').value = r.name;
    if (r.address) C.$('#pl-addr').value = r.address;
    if (r.lat != null) { f.lat = r.lat; f.lng = r.lng; }
    if (r.maps_url) f.maps_url = r.maps_url;
    C.$('#pl-loc').textContent = locText();
  };
  const read = async () => {
    const text = C.$('#pl-link').value.trim();
    if (!text) return;
    const msg = C.$('#pl-readmsg');
    msg.textContent = '讀取中…';
    try {
      const r = await C.api('/places/resolve', { method: 'POST', body: { text } });
      fill(r);
      msg.textContent = r.name ? `✓ 讀到「${r.name}」${r.lat == null ? '（這個連結沒有座標，可以到現場按「用我現在的位置」）' : ''}${r.address_guess ? '。地址是用位置推算的，門牌可能差幾號，可以自己改' : ''}，確認一下下面的資料` : '讀不到店名，請自己填一下名稱';
    } catch (err) { msg.textContent = err.message; }
  };
  C.$('#pl-read')?.addEventListener('click', read);
  C.$('#pl-link')?.addEventListener('paste', () => setTimeout(read, 50));
  C.$('#pl-paste')?.addEventListener('click', async () => {
    try { C.$('#pl-link').value = await navigator.clipboard.readText(); read(); } catch { C.toast('沒辦法讀取剪貼簿，請長按輸入框貼上'); }
  });
  C.$$('[data-pc]').forEach((b) => b.onclick = () => {
    f.category = b.dataset.pc;
    C.$$('[data-pc]').forEach((x) => x.classList.toggle('on', x === b));
  });
  C.$('#pl-here').onclick = async () => {
    C.$('#pl-loc').textContent = '定位中…';
    try { const p = await getPos(); f.lat = r4(p.lat); f.lng = r4(p.lng); } catch (err) { C.toast(err.message); }
    C.$('#pl-loc').textContent = locText();
  };
  C.$('#pl-save').onclick = async (e) => {
    e.target.disabled = true;
    const body = { ...f, name: C.$('#pl-name').value, address: C.$('#pl-addr').value, note: C.$('#pl-note').value, fav: C.$('#pl-fav')?.checked };
    try {
      if (place) await C.api('/places/' + place.id, { method: 'PATCH', body });
      else await C.api('/places', { method: 'POST', body });
      await loadPlaces();
      C.closeSheet();
      if (pre) searchSheet(); // 回到搜尋結果，可以繼續加
      C.toast(body.fav && !place ? '已加到收藏夾 ❤️' : '已儲存');
    } catch (err) { C.toast(err.message); e.target.disabled = false; }
  };
  C.$('#pl-del')?.addEventListener('click', async () => {
    if (!await askConfirm(`確定刪除「${place.name}」嗎？`)) return;
    await C.api('/places/' + place.id, { method: 'DELETE' });
    await loadPlaces();
    C.closeSheet();
    C.toast('已刪除');
  });
}

// =====================================================================
// 毛孩頁「照護」分頁：基本資料、體重、建議、問問看
// =====================================================================
export async function loadLife() {
  const id = C.state.petId;
  try {
    const d = await C.api(`/pets/${id}/life`);
    if (C.state.petId === id) C.state.life = d;
  } catch (e) { C.toast(e.message); }
}

function weightChart(ws) {
  const pts = ws.slice(-12);
  if (pts.length < 2) return '';
  const W = 320, H = 110, P = 18;
  const ks = pts.map((w) => w.kg);
  let lo = Math.min(...ks), hi = Math.max(...ks);
  if (hi - lo < 0.5) { lo -= 0.25; hi += 0.25; }
  const x = (i) => P + (i * (W - 2 * P)) / (pts.length - 1);
  const y = (k) => H - P - ((k - lo) * (H - 2 * P)) / (hi - lo);
  const line = pts.map((w, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(w.kg).toFixed(1)}`).join('');
  return `<svg class="wchart" viewBox="0 0 ${W} ${H}" role="img" aria-label="體重變化">
    <path d="${line}" fill="none" stroke="var(--primary)" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>
    ${pts.map((w, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(w.kg).toFixed(1)}" r="4" fill="var(--card)" stroke="var(--primary)" stroke-width="2.5"/>`).join('')}
    <text x="${x(0)}" y="${H - 2}" font-size="11" fill="var(--ink-soft)">${md(pts[0].date)}</text>
    <text x="${x(pts.length - 1)}" y="${H - 2}" font-size="11" fill="var(--ink-soft)" text-anchor="end">${md(pts.at(-1).date)}</text>
  </svg>`;
}

/** 規則式照護建議（不是 AI，也不能取代獸醫） */
function tips(p, L) {
  const out = [];
  const ref = L.today;
  const st = stageOf(p, ref);
  const dog = p.species === '狗狗', cat = p.species === '貓咪';
  if (st === '幼年') {
    if (dog) out.push(['🐾', '社會化', '每天安排幾次短暫接觸：不同的人、聲音、地面和搭車，過程保持正向、不強迫。'],
      ['🚽', '定點上廁所', '睡醒、吃飽、玩完後帶到固定地點，做對了馬上獎勵。']);
    else if (cat) out.push(['🐾', '社會化', '多讓牠習慣被抱、剪指甲、進外出籠，之後看醫生會輕鬆很多。'],
      ['🪵', '貓砂和磨爪', '貓砂盆放在安靜好到的地方，準備磨爪板，抓對地方就稱讚牠。']);
    else out.push(['🐾', '幼年期', '多觀察食量和精神，疫苗與驅蟲時程可以先和獸醫確認。']);
  } else if (st === '成年') {
    out.push(['⚖️', '日常活動', '依照牠的精力安排每天的散步和遊戲，留意體態有沒有維持穩定。']);
  } else if (st === '老年') {
    out.push(['👴', '老年關注', '留意喝水量、活動力、夜間行為的變化；行為改變時，先請獸醫排除身體因素。'],
      ['🩺', '定期健檢', '老年期建議每半年做一次健康檢查，可以在「疫苗驅蟲」加一個「健康檢查」提醒。']);
  }
  const alone = p.alone_hours || 0;
  if (alone >= 6) out.push(['🧩', '獨處安排', '白天獨處超過 6 小時，可以準備益智玩具、分段練習離開，或請保母／安排寄宿。']);
  else if (alone >= 3) out.push(['🚪', '獨處安排', '出門和回家時保持平靜，不要大張旗鼓道別，牠會比較不焦慮。']);

  const wk = L.walks.filter((w) => w.date >= addDays(ref, -6)).reduce((s, w) => s + w.km, 0);
  if (p.walk_goal_km) {
    out.push(['🦮', '本週散步', wk >= p.walk_goal_km ? `最近 7 天走了 ${kmText(wk)} 公里，已達目標 ${kmText(p.walk_goal_km)} 公里，很棒！`
      : `最近 7 天走了 ${kmText(wk)} 公里，離目標 ${kmText(p.walk_goal_km)} 公里還差 ${kmText(p.walk_goal_km - wk)} 公里。`]);
  } else if (dog) {
    out.push(['🦮', '散步目標', '可以在「編輯」設定每週散步目標，App 會幫你算進度。']);
  }

  const ws = L.weights;
  if (!ws.length) out.push(['⚖️', '量體重', '建議每個月量一次體重，體重變化常常是身體狀況的第一個訊號。']);
  else {
    const last = ws.at(-1);
    const base = [...ws].reverse().find((w) => dayDiff(last.date, w.date) >= 25 && dayDiff(last.date, w.date) <= 120);
    if (base) {
      const pct = ((last.kg - base.kg) / base.kg) * 100;
      if (Math.abs(pct) >= 10) out.push(['⚠️', '體重變化大', `從 ${md(base.date)} 的 ${base.kg} 公斤到 ${last.kg} 公斤（${pct > 0 ? '+' : ''}${pct.toFixed(0)}%），建議找獸醫檢查。`, 'warn']);
      else if (Math.abs(pct) >= 5) out.push(['👀', '體重有變化', `從 ${md(base.date)} 到現在${pct > 0 ? '增加' : '減少'}了 ${Math.abs(pct).toFixed(0)}%（${base.kg} → ${last.kg} 公斤），再觀察一下飲食和活動量。`]);
    }
    if (dayDiff(ref, last.date) > 45) out.push(['⚖️', '該量體重了', `上次量是 ${md(last.date)}，可以再量一次。`]);
  }

  const severe = L.symptoms.filter((s) => s.severity === 3);
  const cnt = {};
  L.symptoms.forEach((s) => s.tags.forEach((t) => { cnt[t] = (cnt[t] || 0) + 1; }));
  const rep = Object.entries(cnt).filter(([, n]) => n >= 3).map(([t]) => t);
  if (severe.length) out.push(['🏥', '有嚴重症狀', `最近兩週有 ${severe.length} 筆「嚴重」的症狀紀錄，如果還沒看醫生，建議盡快就醫。`, 'warn']);
  else if (rep.length) out.push(['🏥', '症狀反覆出現', `最近兩週「${rep.join('、')}」出現 3 次以上，建議帶去給獸醫看看。`, 'warn']);

  const overdue = (C.state.data.alerts || []).filter((a) => a.pet_id === p.id && a.type === 'care' && a.days < 0);
  if (overdue.length) out.push(['💉', '有項目過期', `${overdue.map((a) => a.name).join('、')} 已經過期，記得安排。`, 'warn']);
  return out;
}

const URGENT = /血尿|血便|吐血|抽搐|痙攣|呼吸困難|喘不過|一直喘|誤食|吃到|中毒|巧克力|葡萄|洋蔥|百合|木糖醇|癱|站不起|昏|休克|不吃|不喝|尿不出|不排尿|腫脹|肚子脹|中暑|車禍|流血|一直吐|嘔吐/;
function answer(q) {
  if (URGENT.test(q)) {
    return `<div class="tip warn"><b>🚨 這可能需要立刻就醫</b><div>請直接聯絡獸醫或最近的寵物急診，不要等待或自己餵人吃的藥。</div></div>`;
  }
  const t = /叫|吠/.test(q) ? '先找出叫的原因（無聊、警戒、想要注意），不要用吼的回應；在牠安靜下來的那一刻給獎勵。'
    : /咬|啃/.test(q) ? '被咬時先停止互動，改給耐咬玩具轉移注意力，不要用手打或拉扯。'
      : /分離|獨處|不安|焦慮/.test(q) ? '從很短的離開開始練習，再慢慢拉長；出門不要大張旗鼓，可以留咀嚼玩具給牠。'
        : /亂尿|亂大|尿尿|便便|廁所|貓砂/.test(q) ? '固定上廁所的地點和時間，做對馬上獎勵；出意外不要罵，用去味清潔劑清乾淨。貓咪突然不用貓砂盆，可能是身體不舒服，建議先看醫生。'
          : /抓|沙發|家具/.test(q) ? '在牠想抓的地方旁邊放磨爪板，抓對地方就稱讚；不要處罰，可以定期修剪指甲。'
            : /胖|減肥|肥/.test(q) ? '先請獸醫確認理想體重，再減少零食、分次餵食、增加散步和遊戲，每個月量體重追蹤。'
              : /挑食|吃飯|食慾/.test(q) ? '固定吃飯時間，放 20 分鐘沒吃就收起來，少給零食；如果一整天都不吃，請直接看醫生。'
                : '這個問題我沒有對應的建議，可以把狀況整理好（什麼時候開始、多常發生），問獸醫或行為訓練師。';
  return `<div class="tip"><b>一般參考</b><div>${C.esc(t)}</div><div class="tip-sub">如果情況持續或變嚴重，請諮詢獸醫或行為專業人員。</div></div>`;
}

// ---------- AI 照護師（對話只存在這支手機的記憶體，關掉 App 就清空） ----------
const chats = {}; // petId → [{ role, content, urgent? }]
let chatBusy = false;
const CHAT_IDEAS = ['最近有什麼要特別注意的？', '體重這樣正常嗎？', '正在吃的藥要注意什麼？', '適合給什麼零食？'];
const fmt = (t) => C.esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>');
function chatHtml(p) {
  const list = chats[p.id] || [];
  if (!list.length && !chatBusy) {
    return `<div class="bubble ai">嗨！我是 AI 照護師 🐾 我看得到${C.esc(p.name)}的基本資料、體重、症狀、就醫和用藥紀錄，有什麼照護問題都可以問我。</div>`;
  }
  return list.map((m) => `${m.urgent ? `<div class="tip warn"><b>🚨 這可能需要立刻就醫</b><div>請直接聯絡獸醫或最近的寵物急診，不要等待或自己餵人吃的藥。</div></div>` : ''}
    <div class="bubble ${m.role === 'user' ? 'me' : 'ai'}${m.error ? ' err' : ''}">${fmt(m.content)}</div>`).join('')
    + (chatBusy ? `<div class="bubble ai typing"><i></i><i></i><i></i></div>` : '');
}
function paintChat() {
  const p = C.petById(C.state.petId);
  const box = C.$('#chat-box');
  if (!p || !box) return;
  box.innerHTML = chatHtml(p);
  C.$('.chat-ideas')?.remove();
  box.lastElementChild?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
async function sendChat(q) {
  const p = C.petById(C.state.petId);
  if (!p || chatBusy) return;
  q = (q || '').trim();
  if (!q) return C.$('#chat-q')?.focus();
  const list = (chats[p.id] ||= []);
  list.push({ role: 'user', content: q, urgent: URGENT.test(q) });
  chatBusy = true;
  paintChat();
  const send = list.filter((m) => !m.error).map(({ role, content }) => ({ role, content }));
  try {
    const r = await C.api(`/pets/${p.id}/advisor`, { method: 'POST', body: { messages: send } });
    list.push({ role: 'assistant', content: r.text });
  } catch (e) {
    // 還沒設定金鑰時，退回原本的規則式建議
    if (e.status === 503) list.push({ role: 'assistant', content: 'AI 照護師還沒開通，先給你一般參考：\n' + plainAnswer(q), error: true });
    else list.push({ role: 'assistant', content: e.message, error: true });
  }
  chatBusy = false;
  paintChat();
}
function plainAnswer(q) {
  const d = document.createElement('div');
  d.innerHTML = answer(q);
  return d.innerText;
}

export function lifeTab(p) {
  const { esc, state } = C;
  const L = state.life;
  if (!L) return `<div class="empty"><div class="big">⏳</div></div>`;
  const ref = L.today;
  const am = ageMonths(p.birth, ref);
  const st = stageOf(p, ref);
  const ws = L.weights;
  const last = ws.at(-1);
  const missing = [!p.birth && '生日', !last && '體重', p.alone_hours == null && '獨處時間'].filter(Boolean);
  return `
    <div class="mini-stats">
      <div><b>${am == null ? '—' : am < 12 ? `${am} 個月` : `${Math.floor(am / 12)} 歲`}</b><span>年齡${st ? `・${st}` : ''}</span></div>
      <div><b>${last ? `${last.kg} kg` : '—'}</b><span>體重${last ? `・${md(last.date)}` : ''}</span></div>
      <div><b>${p.alone_hours != null ? `${p.alone_hours} 小時` : '—'}</b><span>白天獨處</span></div>
    </div>
    ${missing.length ? `<div class="banner info">✏️ <div>補上${missing.join('、')}，建議會更準</div><button class="btn sm" data-act="pet-edit" data-id="${p.id}">補資料</button></div>` : ''}

    <h3 class="sub-h">⚖️ 體重</h3>
    <div class="section" style="padding:12px 16px">
      ${weightChart(ws) || (ws.length ? '' : '<p class="hint-line" style="margin:4px 0 8px">還沒有體重紀錄</p>')}
      ${ws.slice(-4).reverse().map((w) => `<div class="wrow"><span>${md(w.date)}</span><b>${w.kg} kg</b><small>${esc(w.nickname || '')}</small>
        <button class="x" data-act="weight-del" data-id="${w.id}" aria-label="刪除">×</button></div>`).join('')}
      <button class="btn sm ghost" style="margin:8px 0 4px" data-act="weight-new">＋ 記錄體重</button>
    </div>

    <h3 class="sub-h">🧭 照護建議</h3>
    ${tips(p, L).map(([ic, t, d, cls]) => `<div class="tip ${cls || ''}"><b>${ic} ${esc(t)}</b><div>${esc(d)}</div></div>`).join('')}

    <p class="hint-line">上面的照護建議是依年齡、體重、散步和症狀紀錄整理的一般建議。</p>

    <h3 class="sub-h">🧑‍⚕️ AI 照護師</h3>
    <div class="advisor">
      <div class="chat-box" id="chat-box">${chatHtml(p)}</div>
      ${(chats[p.id] || []).length ? '' : `<div class="chips chat-ideas">${CHAT_IDEAS.map((q) => `<button class="chip" data-act="chat-idea" data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div>`}
      <div class="chat-input">
        <textarea class="input" id="chat-q" rows="1" maxlength="600" placeholder="問問${esc(p.name)}的照護問題…"></textarea>
        <button class="btn" data-act="chat-send" aria-label="送出">送出</button>
      </div>
      <p class="hint-line" style="margin:8px 2px 0">AI 回答僅供參考，不能取代獸醫診斷。提問時會把${esc(p.name)}的基本資料、體重、症狀、就醫和用藥紀錄交給${state.data.ai === 'school' ? '學校的 AI 服務處理' : state.data.ai === 'gemini' ? ' Google 的 Gemini 處理（免費版，Google 可能會用來改善服務）' : ' Anthropic 的 Claude 處理'}。${(chats[p.id] || []).length ? ' <button class="link-btn" data-act="chat-clear">清除對話</button>' : ''}</p>
    </div>`;
}

function weightForm() {
  const p = C.petById(C.state.petId);
  C.sheet(`
    <div class="sheet-top"><h2>記錄 ${C.esc(p.name)} 的體重</h2></div>
    <div class="row"><div class="field"><label>日期</label><input class="input" type="date" id="wt-date" value="${today()}"></div>
      <div class="field"><label>體重（公斤）</label><input class="input" type="number" inputmode="decimal" step="0.01" min="0" id="wt-kg" value="${p.kg ?? ''}" placeholder="例：4.2"></div></div>
    <p class="hint-line">小技巧：先自己站上體重計，再抱著牠量一次，相減就是牠的體重</p>
    <button class="btn block" id="wt-save">儲存</button>`);
  C.$('#wt-save').onclick = async (e) => {
    e.target.disabled = true;
    try {
      await C.api('/weights', { method: 'POST', body: { pet_id: p.id, date: C.$('#wt-date').value, kg: C.$('#wt-kg').value } });
      await Promise.all([loadLife(), C.refresh()]);
      C.closeSheet();
      C.toast('體重記好了 ⚖️');
    } catch (err) { C.toast(err.message); e.target.disabled = false; }
  };
}

// ---------- 事件 ----------
export const lifeActions = {
  'walk-new'() { if (!C.state.places) loadPlaces(); walkForm(null); },
  'walk-edit'({ id }) { walkForm(C.state.walks.items.find((w) => w.id === id)); },
  'walk-start'() {
    if (!navigator.geolocation) return C.toast('這支手機無法使用定位，請用「手動記錄」');
    track = { startedAt: Date.now(), km: 0, first: null, last: null, pts: [], msg: '正在取得定位…' };
    saveTrack();
    watch();
    C.render();
  },
  'walk-stop'() {
    if (track?.last) addPt(track.last, true);
    const t = endTrack();
    C.render();
    const minutes = Math.max(1, Math.round((Date.now() - t.startedAt) / 60000));
    const pt = (p) => p && { lat: r4(p.lat), lng: r4(p.lng) };
    if (!C.state.places) loadPlaces();
    walkForm(null, { km: Math.round(t.km * 100) / 100, minutes, start: pt(t.first), end: pt(t.last), route: (t.pts || []).length >= 2 ? t.pts : null });
  },
  async 'walk-cancel'() {
    if (!await askConfirm('確定取消這次散步嗎？距離不會被記錄。', { ok: '不記錄了', cancel: '繼續散步' })) return;
    endTrack();
    C.render();
  },
  'place-new'() { searchSheet(); },
  'place-mode'({ m }) { pf.mode = m; C.render(); },
  'place-edit'({ id }) { placeForm(C.state.places.items.find((p) => p.id === id)); },
  'place-fav'({ f }) { pf.fav = f === '1'; C.render(); },
  'place-cat'({ c }) { pf.cat = c; C.render(); },
  async 'place-near'() {
    if (pf.near) { pf.near = false; return C.render(); }
    try { myPos = await getPos(); pf.near = true; } catch (e) { C.toast(e.message); }
    C.render();
  },
  async 'place-heart'({ id }) {
    const p = C.state.places.items.find((x) => x.id === id);
    p.fav = p.fav ? 0 : 1;
    p.fav_nickname = C.state.data.me.nickname;
    repaintPlaces();
    C.render();
    try {
      await C.api(`/places/${id}/fav`, { method: 'POST', body: { fav: !!p.fav } });
      C.toast(p.fav ? '已加到收藏夾 ❤️ 全家都看得到' : '已從收藏夾移除');
    } catch (e) { p.fav = p.fav ? 0 : 1; C.render(); C.toast(e.message); }
  },
  'weight-new'() { weightForm(); },
  async 'weight-del'({ id }) {
    if (!await askConfirm('刪除這筆體重紀錄嗎？')) return;
    await C.api('/weights/' + id, { method: 'DELETE' });
    await Promise.all([loadLife(), C.refresh()]);
    C.render();
  },
  'chat-send'() { const el = C.$('#chat-q'); const q = el.value; el.value = ''; sendChat(q); },
  'chat-idea'({ q }) { sendChat(q); },
  'chat-clear'() { delete chats[C.state.petId]; C.render(); },
};
