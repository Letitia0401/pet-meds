import { installTrips, loadTrips, viewTrips, startGuest, renderGuest, tripActions } from './trips.js';
// 毛孩照護網 — 前端
import { install as installHealth, viewPet, viewSummary, loadHealth, alertBanners, healthActions } from '/health.js';
import { install as installLife, viewWalks, viewPlaces, loadWalks, loadPlaces, loadLife, lifeTab, lifeActions, ageText } from '/life.js';
import { install as installHome, loadTodos, petCards, upcoming, dailyTip, todoForm, repeatText } from '/home.js';
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (n) => (Math.round(n * 100) / 100).toString();
const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
const SPECIES = [['狗狗', '🐶'], ['貓咪', '🐱'], ['兔兔', '🐰'], ['鼠鼠', '🐹'], ['鳥', '🐦'], ['其他', '🐾']];
const speciesEmoji = (s) => (SPECIES.find(([n]) => n === s) || [, '🐾'])[1];

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} },
};

const state = {
  token: null, memberId: null, data: null, view: 'today',
  date: null, day: null, histPet: 'all', history: null, notifs: [], hasUnread: false,
  pushOn: false,
};

// ---------- API ----------
async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch('/api' + path, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(state.token ? { 'x-token': state.token } : {}),
      ...(state.memberId ? { 'x-member': state.memberId } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || '連線失敗，請稍後再試');
    err.status = res.status;
    throw err;
  }
  return data;
}

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 2200);
}

// ---------- 日期 ----------
function addDays(date, n) {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function dayLabel(date) {
  const today = state.data.today;
  const d = new Date(date + 'T00:00:00Z');
  const md = `${d.getUTCMonth() + 1}/${d.getUTCDate()}（${WEEK[d.getUTCDay()]}）`;
  const rel = date === today ? '今天' : date === addDays(today, -1) ? '昨天' : date === addDays(today, 1) ? '明天' : '';
  return { rel, md };
}
const slotMinutes = (slot) => Date.parse(slot + ':00Z') / 60000;

// ---------- 網址 & 安裝 ----------
function persistIdentity() {
  store.set('pm.token', state.token);
  store.set('pm.member', state.memberId);
  const q = `?h=${encodeURIComponent(state.token)}${state.memberId ? `&m=${encodeURIComponent(state.memberId)}` : ''}`;
  history.replaceState(null, '', '/' + q);
  // iPhone 加到主畫面時，主畫面 App 會用這個網址開啟，才記得是哪個家
  $('#manifest-link').href = '/manifest.webmanifest' + q;
}
/** App 名稱用家的名字（網頁標題、加到主畫面時的名字） */
function applyAppName() {
  const name = state.data?.household?.name || '毛孩照護網';
  document.title = name;
  document.querySelector('meta[name="apple-mobile-web-app-title"]')?.setAttribute('content', name.slice(0, 12));
}
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

// ---------- 啟動 ----------
async function boot() {
  const guest = new URLSearchParams(location.search).get('care');
  if (guest) return startGuest(guest);
  const demo = new URLSearchParams(location.search);
  if (sessionStorage.getItem('pm.preview') && demo.has('demoTrip') && demo.has('demoGuest')) {
    sessionStorage.setItem('pm.demoTrip', JSON.stringify({ id: demo.get('demoTrip'), token: demo.get('demoGuest') }));
    history.replaceState(null, '', '/');
  }
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
    navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.type === 'refresh') refresh(); });
  }
  const p = new URLSearchParams(location.search);
  const join = p.get('join');
  if (join && join !== store.get('pm.token')) {
    state.token = join;
    try {
      const { name } = await api('/peek');
      return renderJoin(name);
    } catch (e) {
      state.token = null;
      return renderWelcome('這個邀請連結已失效，請向家人要新的連結。');
    }
  }
  state.token = join || p.get('h') || store.get('pm.token');
  state.memberId = p.get('m') || store.get('pm.member');
  if (!state.token) return renderWelcome();
  // 別人複製了「網址列」的連結（裡面帶著某位家人的身分）在新手機打開：先問是誰，不要直接變成那個人
  const fresh = p.get('h') && p.get('m') && (store.get('pm.token') !== p.get('h') || !store.get('pm.member'));
  if (fresh && !isStandalone()) return pickMember();
  await load();
}

async function pickMember() {
  state.memberId = null;
  let data;
  try { data = await api('/bootstrap'); } catch { return renderWelcome('這個家的連結已經重設，請向家人要新的分享連結。'); }
  const members = data.members || [];
  $('#app').innerHTML = `
    <div class="welcome">
      <div class="hero">👋</div>
      <h1>你是哪一位？</h1>
      <p>「${esc(data.household.name)}」的家人，請選你自己的名字；第一次來的請按「我是新家人」</p>
      <div class="card">
        ${members.map((m) => `<button class="btn block plain who" data-id="${esc(m.id)}" style="margin-bottom:10px">${esc(m.nickname)}</button>`).join('')}
        <button class="btn block" id="who-new">我是新家人</button>
      </div>
    </div>`;
  $$('.who').forEach((b) => b.onclick = async () => {
    state.memberId = b.dataset.id;
    persistIdentity();
    await load();
  });
  $('#who-new').onclick = () => renderJoin(data.household.name);
}

async function load() {
  try {
    state.data = await api('/bootstrap');
  } catch (e) {
    if (e.status === 401) {
      store.set('pm.token', null);
      state.token = null;
      return renderWelcome('這個家的連結已經重設，請向家人要新的分享連結。');
    }
    $('#app').innerHTML = `<div class="empty"><div class="big">😿</div><p>${esc(e.message)}</p><button class="btn" onclick="location.reload()">重新整理</button></div>`;
    return;
  }
  if (!state.data.me) {
    state.memberId = null;
    return renderJoin(state.data.household.name);
  }
  persistIdentity();
  state.date ||= state.data.today;
  await checkPush();
  await loadDay();
  render();
  loadNotifs();
}

async function refresh() {
  if (!state.data) return;
  try {
    state.data = { ...state.data, ...(await api('/bootstrap')) };
    if (state.view === 'today') await loadDay();
    if (state.view === 'care') await loadTrips();
    if (state.view === 'history') await loadHistory();
    if (state.view === 'pet') await (state.petTab === 'life' ? loadLife() : loadHealth());
    if (state.view === 'walks') await loadWalks();
    if (state.view === 'places') await loadPlaces();
    render();
    loadNotifs();
  } catch {}
}

// ---------- 歡迎 / 加入 ----------
function renderWelcome(msg) {
  $('#app').innerHTML = `
    <div class="welcome">
      <div class="hero">🐾</div>
      <h1>毛孩照護網</h1>
      <p>全家一起照顧毛孩：待辦、散步、健康紀錄，誰做了大家都知道</p>
      ${msg ? `<div class="banner">${esc(msg)}</div>` : ''}
      <form class="card" id="create">
        <div class="field"><label>家的名字</label><input class="input" name="name" placeholder="例：林家毛孩" maxlength="30"></div>
        <div class="field"><label>你的暱稱</label><input class="input" name="nickname" placeholder="例：媽媽、阿明" maxlength="20" required></div>
        <button class="btn block">建立我們家 🏠</button>
        <p class="hint" style="margin:12px 0 0;font-size:13px;text-align:center">家人要加入嗎？請已經在用的家人到「設定」分享連結給你</p>
      </form>
    </div>`;
  $('#create').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    try {
      const r = await api('/households', { method: 'POST', body: { name: f.get('name'), nickname: f.get('nickname') } });
      state.token = r.token;
      state.memberId = r.member.id;
      persistIdentity();
      await load();
      toast('歡迎！先新增你的毛孩吧 🐾');
      state.view = 'pets';
      render();
    } catch (err) { toast(err.message); }
  };
}

function renderJoin(houseName) {
  $('#app').innerHTML = `
    <div class="welcome">
      <div class="hero">🏠</div>
      <h1>加入「${esc(houseName)}」</h1>
      <p>輸入暱稱，家人就知道是誰餵的藥</p>
      <form class="card" id="join">
        <div class="field"><label>你的暱稱</label><input class="input" name="nickname" placeholder="例：爸爸、小美" maxlength="20" required autofocus></div>
        <button class="btn block">加入 🐾</button>
      </form>
    </div>`;
  $('#join').onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = await api('/join', { method: 'POST', body: { nickname: new FormData(e.target).get('nickname') } });
      state.memberId = r.member.id;
      persistIdentity();
      await load();
      toast(`歡迎加入 ${houseName}！`);
    } catch (err) { toast(err.message); }
  };
}

// ---------- 主畫面 ----------
function render() {
  if (renderGuest()) return;
  applyAppName();
  if ((state.view === 'pet' || state.view === 'summary') && !petById(state.petId)) state.view = 'pets';
  const views = { today: viewToday, pets: viewPets, walks: viewWalks, places: viewPlaces, history: viewHistory, settings: viewSettings, pet: viewPet, summary: viewSummary, care: viewTrips, more: viewMore };
  let html;
  try { html = views[state.view](); } catch (e) {
    // 畫面出錯時不要整片空白：顯示錯誤，還能切到其他分頁
    console.error(e);
    html = `<div class="empty"><div class="big">😿</div><p>這一頁出了點問題，請截圖給開發的人：<br><small>${esc(e?.message || e)}</small></p></div>`;
  }
  $('#app').innerHTML = html + tabsHtml();
}
function tabsHtml() {
  const tabs = [
    ['today', '🏠', '首頁', ['today']],
    ['pets', '🐶', '毛孩', ['pets', 'pet', 'summary']],
    ['care', '🧳', '外出照護', ['care']],
    ['history', '📖', '紀錄', ['history']],
    ['more', '⋯', '更多', ['more', 'walks', 'places', 'settings']],
  ];
  return `<div class="tabs"><nav aria-label="主要功能">${tabs.map(([key, icon, label, views]) => {
    const selected = views.includes(state.view);
    return `<button data-act="tab" data-v="${key}" class="${selected ? 'on' : ''}" ${selected ? 'aria-current="page"' : ''} aria-label="${label}"><span class="ic" aria-hidden="true">${icon}</span><span class="lb">${label}</span></button>`;
  }).join('')}</nav></div>`;
}

function viewMore() {
  const items = [['walks', '🦮', '散步'], ['places', '📍', '地點'], ['settings', '⚙️', '設定']];
  return `<div class="top"><h1>更多</h1></div><div class="care-card more-menu">${items.map(([key, icon, label]) =>
    `<button data-act="tab" data-v="${key}"><span><span aria-hidden="true">${icon}</span> ${label}</span><span aria-hidden="true">›</span></button>`).join('')}</div>`;
}

const petById = (id) => state.data.pets.find((p) => p.id === id);
const medById = (id) => state.data.meds.find((m) => m.id === id);
const formById = (id) => state.data.forms.find((f) => f.id === id) || { name: '', unit: '', emoji: '💊' };
function avatar(pet, cls = '') {
  if (!pet) return `<div class="avatar ${cls}">🐾</div>`;
  return pet.photo
    ? `<img class="avatar ${cls}" src="${esc(pet.photo)}" alt="${esc(pet.name)}">`
    : `<div class="avatar ${cls}">${speciesEmoji(pet.species)}</div>`;
}

async function loadDay() {
  const [day, todos, care] = await Promise.all([
    api('/day?date=' + state.date),
    api('/todos?date=' + state.date).catch(() => null),
    state.date === state.data.today ? api('/care-trips/active').catch(() => null) : null,
  ]);
  state.activeCare = care?.trips ?? [];
  state.day = day;
  state.todos = todos;
}

function activeCareCards() {
  const when = (slot) => slot.slice(0, 10) === state.data.today ? (slot.slice(11) || '今天') : slot.slice(5, 10).replace('-', '/') + ' ' + slot.slice(11);
  return (state.activeCare || []).map((trip) => `<section class="care-card home-care">
    <div class="care-section"><h2>🧳 ${esc(trip.pet_name)}的外出照護</h2>
      <button class="btn sm ghost" data-act="care-home-open" data-id="${esc(trip.id)}">查看清單</button></div>
    <p><strong>${esc(trip.caregiver)}</strong> 正在照顧 · 今日 ${trip.today_open ? trip.today_open + ' 項待回報' : '無待回報'}</p>
    ${trip.outstanding ? `<p class="home-care-due">已到時間，尚未回報 · ${when(trip.outstanding.slot)} ${esc(trip.outstanding.title)}${trip.overdue > 1 ? `，共 ${trip.overdue} 項` : ''}</p>` : ''}
    ${trip.next ? `<p>下一項 · ${when(trip.next.slot)} ${esc(trip.next.title)}</p>` : ''}
  </section>`).join('');
}

function viewToday() {
  const { rel, md } = dayLabel(state.date);
  const isToday = state.date === state.data.today;
  const rows = todayRows();
  const done = rows.filter((r) => r.done).length;

  let banners = '';
  if (!state.pushOn && isToday && state.data.meds.length) {
    if (isIOS() && !isStandalone()) {
      banners += `<div class="banner info">📲 <div>把 App 加到主畫面，才收得到餵藥通知</div><button class="btn sm" data-act="install">教我</button></div>`;
    } else if (pushSupported() && Notification.permission !== 'denied') {
      banners += `<div class="banner info">🔔 <div>開啟通知，餵藥時間到會提醒全家</div><button class="btn sm" data-act="push-on">開啟</button></div>`;
    }
  }
  let lowStock = '';
  for (const m of state.data.meds.filter((m) => m.days_left != null && m.days_left <= state.data.household.low_stock_days)) {
    const pet = petById(m.pet_id);
    lowStock += `<div class="banner">📦 <div><b>${esc(pet?.name)}</b> 的「${esc(m.name)}」剩 ${num(m.stock)} ${esc(formById(m.form_id).unit)}，${m.stock < 0 ? '庫存需盤點' : `約 ${Math.floor(m.days_left)} 天份`}</div><button class="btn sm" data-act="refill" data-id="${m.id}">補貨</button></div>`;
  }

  const doses = rows.filter((r) => r.kind === 'dose');
  const regular = rows.filter((r) => r.kind !== 'dose');
  let list;
  if (!state.data.pets.length) {
    list = `<div class="empty"><div class="big">🐶🐱</div><p>先新增一隻毛孩，開始照顧牠吧！</p><button class="btn" data-act="pet-new">新增毛孩</button></div>`;
  } else if (!regular.length) {
    list = `<div class="todo-empty">🌿 ${rel || md}沒有待辦<br><small>可以加「帶去散步」「買乾糧」這類要記得的事</small></div>`;
  } else {
    list = `<div class="todo-card">${regular.map(todoRow).join('')}</div>`;
  }
  const pct = rows.length ? done / rows.length : 0;
  return `
    <div class="top">
      <div style="flex:1"><div class="sub">${esc(state.data.household.name)}</div><h1>${greeting()}，${esc(state.data.me.nickname)}</h1></div>
      <button class="icon-btn" data-act="notifs" aria-label="通知紀錄">🔔${state.hasUnread ? '<span class="dot"></span>' : ''}</button>
    </div>
    ${isToday ? activeCareCards() : ''}
    ${banners}
    <div class="home-h-row"><h3 class="home-h">💊 ${isToday ? '今日用藥' : md + ' 用藥'}</h3>
    </div>
    ${doses.length ? `<div class="todo-card">${doses.map(todoRow).join('')}</div>` : '<div class="todo-empty">這天沒有用藥排程</div>'}
    ${isToday && lowStock ? `<h3 class="home-h">📦 補藥待辦</h3>${lowStock}` : ''}
    <div class="home-h-row">
      <h3 class="home-h">📝 ${isToday ? '今日待辦' : `${rel || md} 的待辦`}</h3>
      ${rows.length ? `<span class="todo-count ${done === rows.length ? 'all' : ''}">${done === rows.length ? '全部完成 🎉' : `${done}/${rows.length}`}</span>` : ''}
      <button class="btn sm ghost" data-act="todo-new">＋ 新增</button>
    </div>
    <div class="daynav mini">
      <button data-act="day" data-d="-1" aria-label="前一天">◀</button>
      <div class="label">${rel || md}${rel ? `<small>${md}</small>` : ''}</div>
      <button data-act="day" data-d="1" aria-label="後一天">▶</button>
    </div>
    ${rows.length ? `<div class="todo-bar"><i style="width:${pct * 100}%"></i></div>` : ''}
    ${list}
    ${isToday ? petCards() + upcoming(alertBanners(), '') + dailyTip() : ''}
    ${state.data.dev ? `<div style="text-align:center;margin-top:20px"><button class="btn sm plain" data-act="dev-tick">🛠 開發用：立刻檢查提醒</button></div>` : ''}
  `;
}

/** 今日待辦：餵藥＋自訂待辦，依時間排序（過期的一次性待辦在最前面，整天的在最後） */
function todayRows() {
  const now = state.day?.now;
  const doses = (state.day?.items || []).map((it) => ({
    kind: 'dose', it, time: it.time, done: it.status !== 'pending', late: it.status === 'pending' && now && it.slot < now,
  }));
  const todos = (state.todos?.items || []).map((it) => ({
    kind: 'todo', it, time: it.time, done: it.done,
    late: !it.done && (it.overdue || (it.time && now && it.slot < now)),
  }));
  const key = (r) => (r.kind === 'todo' && r.it.overdue ? '0' : r.time ? '1' + r.time : '2');
  return [...doses, ...todos].sort((a, b) => key(a).localeCompare(key(b)));
}
function pendingCount() {
  return (state.day?.items || []).filter((i) => i.status === 'pending').length + (state.todos?.items || []).filter((i) => !i.done).length;
}

function todoRow(r) {
  const tm = (iso) => new Date(iso).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Taipei' });
  if (r.kind === 'dose') {
    const it = r.it, med = medById(it.med_id), pet = petById(it.pet_id);
    if (!med) return '';
    const form = formById(med.form_id);
    const key = `data-med="${it.med_id}" data-slot="${it.slot}"`;
    let meta;
    if (it.status === 'given') meta = `✓ ${esc(it.nickname || '有人')} ${it.done_at ? tm(it.done_at) : ''} 餵了`;
    else if (it.status === 'skipped') meta = `已略過（${esc(it.nickname || '')}）`;
    else if (r.late) { const mins = slotMinutes(state.day.now) - slotMinutes(it.slot); meta = mins >= 60 ? `過了 ${Math.floor(mins / 60)} 小時 ${mins % 60} 分` : `過了 ${mins} 分鐘`; }
    else meta = med.notes ? esc(med.notes) : '待給藥';
    return `<div class="td-row ${r.done ? 'done' : ''} ${r.late ? 'late' : ''} ${it.status === 'skipped' ? 'skipped' : ''}" id="d-${it.med_id}-${it.slot.replace(':', '')}">
      <button class="td-check" data-act="dose" data-s="${r.done ? 'pending' : 'given'}" ${key} aria-label="${r.done ? '復原' : '餵好了'}">${r.done ? '✓' : ''}</button>
      <div class="td-main"><div class="td-title">${form.emoji} ${esc(pet?.name || '')} ${esc(med.name)}</div>
        <div class="td-meta"><span class="td-time">${it.time}</span>${num(med.dose)} ${esc(form.unit)} · ${meta}${it.note ? ` · ${esc(it.note)}` : ''}</div></div>
      ${!r.done ? `<button class="more-btn" data-act="dose-more" ${key} aria-label="更多">⋯</button>` : ''}
    </div>`;
  }
  const it = r.it, pet = it.pet_id ? petById(it.pet_id) : null;
  let meta = it.done ? `✓ ${esc(it.nickname || '有人')} ${it.done_at ? tm(it.done_at) : ''} 完成` : it.overdue ? `原本是 ${it.due.slice(5).replace('-', '/')}，還沒做` : '';
  const def = state.todos?.defs.find((d) => d.id === it.todo_id);
  const rep = def ? repeatText(def) : "";
  return `<div class="td-row ${r.done ? 'done' : ''} ${r.late ? 'late' : ''}" id="t-${it.todo_id}-${it.slot.replace(/[:T-]/g, '')}">
    <button class="td-check" data-act="todo-check" data-id="${it.todo_id}" data-slot="${it.slot}" data-done="${r.done ? 0 : 1}" aria-label="${r.done ? '取消完成' : '完成'}">${r.done ? '✓' : ''}</button>
    <button class="td-main" data-act="todo-edit" data-id="${it.todo_id}"><div class="td-title">${esc(it.emoji)} ${pet ? esc(pet.name) + ' ' : ''}${esc(it.title)}</div>
      <div class="td-meta"><span class="td-time">${it.time || '整天'}</span>${meta || (rep ? `🔁 ${rep}` : '')}</div></button>
    ${pet ? avatar(pet, 'sm') : ''}
  </div>`;
}

async function setTodo(id, slot, done) {
  const it = state.todos?.items.find((i) => i.todo_id === id && i.slot === slot);
  const before = pendingCount();
  const prev = it && { ...it };
  if (it) { it.done = done; it.nickname = state.data.me.nickname; it.done_at = new Date().toISOString(); }
  render();
  if (done) { navigator.vibrate?.(30); document.getElementById(`t-${id}-${slot.replace(/[:T-]/g, '')}`)?.classList.add('pop'); }
  try {
    await api(`/todos/${id}/done`, { method: 'POST', body: { slot, done } });
    const day = state.date;
    await refresh();
    if (done && before > 0 && day === state.data.today && state.date === day && pendingCount() === 0) celebrate();
    else toast(done ? '完成了 ✓' : '已取消完成');
  } catch (e) {
    if (it) Object.assign(it, prev);
    render();
    toast(e.message);
  }
}

function greeting() {
  const h = +new Date().toLocaleString('en-US', { timeZone: 'Asia/Taipei', hour: 'numeric', hour12: false }) % 24;
  return h < 5 ? '夜深了' : h < 11 ? '早安' : h < 14 ? '午安' : h < 18 ? '午後好' : '晚安';
}

/** 今天全部完成時的小慶祝 */
function celebrate() {
  const paws = Array.from({ length: 14 }, (_, i) =>
    `<i style="left:${5 + Math.random() * 90}%;animation-delay:${(i * 0.07).toFixed(2)}s;font-size:${20 + Math.random() * 18}px">${['🐾', '🎉', '💛', '✨'][i % 4]}</i>`).join('');
  const el = document.createElement('div');
  el.className = 'celebrate';
  el.innerHTML = `${paws}<div class="cel-card"><div class="cel-big">🎉</div><b>今天任務達成！</b><span>今天的待辦全部完成了，辛苦了～</span></div>`;
  el.addEventListener('click', () => el.remove());
  document.body.appendChild(el);
  navigator.vibrate?.([30, 60, 30]);
  setTimeout(() => el.classList.add('out'), 2600);
  setTimeout(() => el.remove(), 3000);
}

function doseCard(it, now, grouped = false) {
  const med = medById(it.med_id);
  const pet = petById(it.pet_id);
  if (!med) return '';
  const form = formById(med.form_id);
  const key = `data-med="${it.med_id}" data-slot="${it.slot}"`;
  let cls = '', meta = '', action = '';
  if (it.status === 'given') {
    cls = 'given';
    const t = it.done_at ? new Date(it.done_at).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Taipei' }) : '';
    meta = `✓ ${esc(it.nickname || '有人')} ${t} 餵了`;
    action = `<button class="undo-btn" data-act="dose" data-s="pending" ${key}>復原</button>`;
  } else if (it.status === 'skipped') {
    cls = 'skipped';
    meta = `已略過（${esc(it.nickname || '')}）`;
    action = `<button class="undo-btn" data-act="dose" data-s="pending" ${key}>復原</button>`;
  } else {
    const late = now && it.slot < now;
    if (late) {
      cls = 'late';
      const mins = slotMinutes(now) - slotMinutes(it.slot);
      meta = mins >= 60 ? `已經過了 ${Math.floor(mins / 60)} 小時 ${mins % 60} 分` : `已經過了 ${mins} 分鐘`;
    } else {
      meta = med.notes ? esc(med.notes) : `${it.time} 要餵`;
    }
    action = `<button class="feed-btn" data-act="dose" data-s="given" ${key}>已餵</button>
              <button class="more-btn" data-act="dose-more" ${key} aria-label="更多">⋯</button>`;
  }
  if (grouped) action = action.replace('>已餵<', '>餵好了<');
  return `<div class="dose ${cls}${grouped ? ' row' : ''}" id="d-${it.med_id}-${it.slot.replace(':', '')}">
    ${grouped ? `<div class="tpill">${it.time}</div>` : avatar(pet)}
    <div class="info">
      ${grouped ? '' : `<div class="pet">${esc(pet?.name)}</div>`}
      <div class="med">${form.emoji} ${esc(med.name)}・${num(med.dose)} ${esc(form.unit)}</div>
      <div class="meta">${meta}</div>
    </div>
    ${action}
  </div>`;
}

function schedText(m) {
  const t = m.times.join('、');
  let s = '';
  if (m.schedule_type === 'daily') s = `每天 ${t}`;
  if (m.schedule_type === 'weekly') s = `每週${m.weekdays.slice().sort().map((d) => WEEK[d]).join('、')} ${t}`;
  if (m.schedule_type === 'monthly') s = `每月 ${m.monthdays.slice().sort((a, b) => a - b).join('、')} 號 ${t}`;
  return s;
}
function courseText(m) {
  if (!m.end_date) return '';
  const today = state.data.today;
  if (today > m.end_date) return '療程已結束';
  const left = Math.round((Date.parse(m.end_date) - Date.parse(today < m.start_date ? m.start_date : today)) / 86400000) + 1;
  const [, mm, dd] = m.end_date.split('-');
  return `療程到 ${+mm}/${+dd}（剩 ${left} 天）`;
}

// ---------- 毛孩 ----------
function viewPets() {
  const pets = state.data.pets;
  return `
    <div class="top"><h1>我的毛孩</h1></div>
    <div class="pet-grid">
      ${pets.map((p) => {
        const n = state.data.meds.filter((m) => m.pet_id === p.id).length;
        return `<button class="pet-card" data-act="pet" data-id="${p.id}">${avatar(p)}<div class="name">${esc(p.name)}</div><div class="count">${n ? `${n} 種藥` : '還沒有藥'}</div></button>`;
      }).join('')}
      <button class="pet-card add" data-act="pet-new"><div class="plus">＋</div>新增毛孩</button>
    </div>`;
}

async function openPet(id, tab) {
  $('#sheet-root').innerHTML = '';
  if (state.petId !== id) { state.health = null; state.life = null; state.petTab = 'meds'; }
  state.view = 'pet';
  state.petId = id;
  if (tab) state.petTab = tab;
  render();
  scrollTo(0, 0);
  await (state.petTab === 'life' ? loadLife() : loadHealth());
  if (state.view === 'pet') render();
}
function medItem(m) {
  const f = formById(m.form_id);
  const low = m.days_left != null && m.days_left <= state.data.household.low_stock_days;
  const stock = m.stock != null
    ? `<span class="stock-pill ${low ? 'low' : ''}">剩 ${num(m.stock)} ${esc(f.unit)}${m.days_left != null ? `・約 ${Math.floor(m.days_left)} 天` : ''}</span>` : '';
  const course = courseText(m);
  return `<div class="med-item">
    <div class="row1"><span>${f.emoji}</span><span class="title">${esc(m.name)}</span>${stock}</div>
    <div class="sched">每次 ${num(m.dose)} ${esc(f.unit)}（${esc(f.name)}）・${schedText(m)}</div>
    ${course ? `<div class="sched"><span class="stock-pill course">${course}</span></div>` : ''}
    ${m.notes ? `<div class="sched">📝 ${esc(m.notes)}</div>` : ''}
    <div class="actions">
      <button class="btn sm plain" data-act="med-edit" data-id="${m.id}">編輯</button>
      <button class="btn sm ghost" data-act="refill" data-id="${m.id}">${m.stock != null ? '補貨' : '記錄庫存'}</button>
    </div>
  </div>`;
}

function petForm(pet) {
  let photo = pet?.photo || null;
  let species = pet?.species || '狗狗';
  const paint = () => {
    $('#pf-avatar').outerHTML = photo
      ? `<img id="pf-avatar" class="avatar lg" src="${photo}" alt="">`
      : `<div id="pf-avatar" class="avatar lg">${speciesEmoji(species)}</div>`;
    $('#pf-avatar').onclick = () => $('#pf-file').click();
    $('#pf-rm').hidden = !photo;
  };
  sheet(`
    <div class="sheet-top"><h2>${pet ? '編輯毛孩' : '新增毛孩'}</h2></div>
    <div class="photo-pick">
      <div id="pf-avatar" class="avatar lg"></div>
      <div class="row" style="gap:8px">
        <button type="button" class="btn sm ghost" id="pf-pick">📷 選照片</button>
        <button type="button" class="btn sm plain" id="pf-rm">移除</button>
      </div>
      <input type="file" id="pf-file" accept="image/*" hidden>
    </div>
    <div class="field"><label>名字</label><input class="input" id="pf-name" value="${esc(pet?.name || '')}" maxlength="20" placeholder="例：豆豆"></div>
    <div class="field"><div class="label">種類</div><div class="species">${SPECIES.map(([n, e]) =>
      `<button type="button" data-sp="${n}" class="${species === n ? 'on' : ''}">${e} ${n}</button>`).join('')}</div></div>
    <div class="row"><div class="field"><label>生日（大概就好）</label><input class="input" type="date" id="pf-birth" value="${pet?.birth || ''}"></div>
      <div class="field"><label>體重（公斤）</label><input class="input" type="number" inputmode="decimal" step="0.01" min="0" id="pf-kg" value="${pet?.kg ?? ''}" placeholder="選填"></div></div>
    <div class="row"><div class="field"><label>白天獨處（小時）</label><input class="input" type="number" inputmode="decimal" step="0.5" min="0" max="24" id="pf-alone" value="${pet?.alone_hours ?? ''}" placeholder="選填"></div>
      <div class="field"><label>每週散步目標（公里）</label><input class="input" type="number" inputmode="decimal" step="0.5" min="0" id="pf-goal" value="${pet?.walk_goal_km ?? ''}" placeholder="選填"></div></div>
    <p class="hint-line" style="margin-top:-4px">這些會用來算年齡、照護建議和散步進度；改體重會自動記一筆體重紀錄</p>
    <button class="btn block" id="pf-save">儲存</button>
    ${pet ? `<button class="btn block danger" style="margin-top:10px" id="pf-del">移除這隻毛孩</button>` : ''}
  `);
  paint();
  $('#pf-pick').onclick = () => $('#pf-file').click();
  $('#pf-rm').onclick = () => { photo = null; paint(); };
  $('#pf-file').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try { photo = await resizePhoto(file); paint(); } catch { toast('這張照片讀不出來，換一張試試'); }
  };
  $$('.species button').forEach((b) => b.onclick = () => {
    species = b.dataset.sp;
    $$('.species button').forEach((x) => x.classList.toggle('on', x === b));
    if (!photo) paint();
  });
  $('#pf-save').onclick = async () => {
    const body = { name: $('#pf-name').value, species, photo, birth: $('#pf-birth').value, kg: $('#pf-kg').value, alone_hours: $('#pf-alone').value, walk_goal_km: $('#pf-goal').value };
    try {
      if (pet) await api('/pets/' + pet.id, { method: 'PATCH', body });
      else {
        const r = await api('/pets', { method: 'POST', body });
        pet = { id: r.id, isNew: true };
      }
      await refresh();
      toast('已儲存 🐾');
      openPet(pet.id);
    } catch (err) { toast(err.message); }
  };
  if (pet) $('#pf-del').onclick = async () => {
    if (!confirm(`確定要移除「${pet.name}」嗎？牠的藥物提醒也會一起停止。`)) return;
    await api('/pets/' + pet.id, { method: 'DELETE' });
    closeSheet();
    await refresh();
    toast('已移除');
  };
}

/** 照片裁成正方形並壓縮成 360px JPEG */
function resizePhoto(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const S = 360;
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      const cv = document.createElement('canvas');
      cv.width = cv.height = S;
      cv.getContext('2d').drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, S, S);
      URL.revokeObjectURL(url);
      resolve(cv.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = reject;
    img.src = url;
  });
}

// ---------- 藥物表單 ----------
function medForm(petId, med) {
  const today = state.data.today;
  const m = med ? structuredClone(med) : {
    name: '', form_id: state.data.forms[0]?.id, dose: 1, notes: '', schedule_type: 'daily',
    times: ['08:00'], weekdays: [], monthdays: [], start_date: today, end_date: null, stock: null,
  };
  let course = !!m.end_date;
  let courseDays = m.end_date ? Math.round((Date.parse(m.end_date) - Date.parse(m.start_date)) / 86400000) + 1 : 7;
  let track = m.stock != null;
  const pet = petById(petId);

  const draw = () => {
    const f = formById(m.form_id);
    $('#mf-body').innerHTML = `
      <div class="field"><label>藥名</label><input class="input" id="mf-name" value="${esc(m.name)}" maxlength="40" placeholder="例：心臟藥、抗生素"></div>
      <div class="field"><div class="label">劑型</div>
        <div class="row"><select class="input" id="mf-form">${state.data.forms.map((x) =>
          `<option value="${x.id}" ${x.id === m.form_id ? 'selected' : ''}>${x.emoji} ${esc(x.name)}（${esc(x.unit)}）</option>`).join('')}</select>
          <button type="button" class="btn sm ghost" style="flex:none" id="mf-newform">＋ 劑型</button></div>
      </div>
      <div class="field"><label>每次劑量</label>
        <div class="row"><input class="input" id="mf-dose" type="number" inputmode="decimal" step="0.25" min="0" value="${m.dose}">
        <span style="flex:none;font-weight:700">${esc(f.unit)}</span></div>
        <div class="hint">半顆請輸入 0.5</div></div>
      <div class="field"><div class="label">多久一次</div>
        <div class="seg">${[['daily', '每天'], ['weekly', '每週'], ['monthly', '每月']].map(([k, l]) =>
          `<button type="button" data-st="${k}" class="${m.schedule_type === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      ${m.schedule_type === 'weekly' ? `<div class="field"><div class="label">星期幾</div><div class="daychips">${WEEK.map((w, i) =>
        `<button type="button" data-wd="${i}" class="${m.weekdays.includes(i) ? 'on' : ''}">${w}</button>`).join('')}</div></div>` : ''}
      ${m.schedule_type === 'monthly' ? `<div class="field"><div class="label">每月幾號</div><div class="daychips month">${Array.from({ length: 31 }, (_, i) => i + 1).map((d) =>
        `<button type="button" data-md="${d}" class="${m.monthdays.includes(d) ? 'on' : ''}">${d}</button>`).join('')}</div>
        <div class="hint">選 29–31 號時，遇到較短的月份會在月底提醒</div></div>` : ''}
      <div class="field"><div class="label">給藥時間</div>
        <div class="times">${m.times.map((t, i) =>
          `<div class="time-chip"><input type="time" value="${t}" data-ti="${i}">${m.times.length > 1 ? `<button type="button" data-rmt="${i}" aria-label="刪除">×</button>` : ''}</div>`).join('')}
          <button type="button" class="btn sm plain" id="mf-addtime">＋ 時間</button></div></div>
      <div class="field section" style="padding:4px 14px">
        <div class="setting"><div class="k">有療程天數<small>例：抗生素吃 7 天，時間到自動停止</small></div>
          <label class="switch"><input type="checkbox" id="mf-course" ${course ? 'checked' : ''}><span></span></label></div>
        ${course ? `<div class="row" style="padding-bottom:12px">
          <div><div class="hint">開始日期</div><input class="input" type="date" id="mf-start" value="${m.start_date}"></div>
          <div><div class="hint">共幾天</div><input class="input" type="number" inputmode="numeric" min="1" id="mf-days" value="${courseDays}"></div></div>` : ''}
        <div class="setting"><div class="k">追蹤庫存<small>每次餵藥自動扣除，快吃完會提醒</small></div>
          <label class="switch"><input type="checkbox" id="mf-track" ${track ? 'checked' : ''}><span></span></label></div>
        ${track ? `<div class="row" style="padding-bottom:12px"><div><div class="hint">目前還剩</div><input class="input" type="number" inputmode="decimal" step="0.25" min="0" id="mf-stock" value="${m.stock ?? ''}" placeholder="例：30"></div><span style="flex:none;font-weight:700;margin-top:18px">${esc(f.unit)}</span></div>` : ''}
      </div>
      <div class="field"><label>備註（選填）</label><input class="input" id="mf-notes" value="${esc(m.notes)}" maxlength="200" placeholder="例：混在罐頭裡、飯後餵"></div>
    `;
    bind();
  };
  const read = () => {
    m.name = $('#mf-name').value;
    m.form_id = $('#mf-form').value;
    m.dose = $('#mf-dose').value;
    m.notes = $('#mf-notes').value;
    m.times = $$('[data-ti]').map((i) => i.value).filter(Boolean);
    if ($('#mf-start')) m.start_date = $('#mf-start').value;
    if ($('#mf-days')) courseDays = $('#mf-days').value;
    if ($('#mf-stock')) m.stock = $('#mf-stock').value;
  };
  const bind = () => {
    $$('[data-st]').forEach((b) => b.onclick = () => { read(); m.schedule_type = b.dataset.st; draw(); });
    $$('[data-wd]').forEach((b) => b.onclick = () => {
      const d = +b.dataset.wd; m.weekdays = m.weekdays.includes(d) ? m.weekdays.filter((x) => x !== d) : [...m.weekdays, d];
      b.classList.toggle('on');
    });
    $$('[data-md]').forEach((b) => b.onclick = () => {
      const d = +b.dataset.md; m.monthdays = m.monthdays.includes(d) ? m.monthdays.filter((x) => x !== d) : [...m.monthdays, d];
      b.classList.toggle('on');
    });
    $$('[data-rmt]').forEach((b) => b.onclick = () => { read(); m.times.splice(+b.dataset.rmt, 1); draw(); });
    $('#mf-addtime').onclick = () => { read(); m.times.push(m.times.length ? '20:00' : '08:00'); draw(); };
    $('#mf-course').onchange = (e) => { read(); course = e.target.checked; draw(); };
    $('#mf-track').onchange = (e) => { read(); track = e.target.checked; draw(); };
    $('#mf-form').onchange = () => { read(); draw(); };
    $('#mf-newform').onclick = () => { read(); formEditor(null, (id) => { m.form_id = id; medForm._reopen(); }); };
  };
  medForm._reopen = () => openMedSheet();
  const openMedSheet = () => {
    sheet(`
      <div class="sheet-top">${avatar(pet, 'sm')}<h2>${med ? '編輯藥物' : `幫 ${esc(pet?.name)} 新增藥物`}</h2></div>
      <div id="mf-body"></div>
      <button class="btn block" id="mf-save">儲存</button>
      ${med ? `<button class="btn block danger" style="margin-top:10px" id="mf-del">停用這個藥</button>` : ''}
    `);
    draw();
    $('#mf-save').onclick = async () => {
      read();
      const body = {
        ...m, pet_id: petId,
        course_days: course ? Number(courseDays) : 0,
        end_date: course ? null : '',
        start_date: course ? m.start_date : (med?.start_date && med.start_date <= today ? med.start_date : today),
        stock: track ? m.stock : null,
      };
      try {
        if (med) await api('/meds/' + med.id, { method: 'PATCH', body });
        else await api('/meds', { method: 'POST', body });
        await refresh();
        toast('已儲存 💊');
        openPet(petId);
      } catch (err) { toast(err.message); }
    };
    if (med) $('#mf-del').onclick = async () => {
      if (!confirm(`停用「${med.name}」後就不會再提醒了，確定嗎？`)) return;
      await api('/meds/' + med.id, { method: 'DELETE' });
      await refresh();
      toast('已停用');
      openPet(petId);
    };
  };
  openMedSheet();
}

function refillSheet(id) {
  const m = medById(id);
  const f = formById(m.form_id);
  sheet(`
    <div class="sheet-top"><h2>${f.emoji} ${esc(m.name)} 庫存</h2></div>
    <p style="margin-top:0">目前剩 <b>${m.stock != null ? num(m.stock) : '—'} ${esc(f.unit)}</b>${m.days_left != null ? `，大${m.stock < 0 ? '庫存需盤點' : `約 ${Math.floor(m.days_left)} 天份`}` : ''}</p>
    <div class="field"><label>買了多少？</label>
      <div class="row"><input class="input" type="number" inputmode="decimal" step="0.25" min="0" id="rf-amt" placeholder="例：30"><span style="flex:none;font-weight:700">${esc(f.unit)}</span></div></div>
    <div class="row" style="margin-bottom:10px">
      <button class="btn ghost" id="rf-add">＋ 加到庫存</button>
      <button class="btn plain" id="rf-set">設成這個數量</button>
    </div>
  `);
  const go = async (mode) => {
    const amount = $('#rf-amt').value;
    if (amount === '') return toast('請輸入數量');
    try {
      await api(`/meds/${id}/refill`, { method: 'POST', body: { amount: Number(amount), mode } });
      await refresh();
      closeSheet();
      toast('庫存已更新 📦');
    } catch (err) { toast(err.message); }
  };
  $('#rf-add').onclick = () => go('add');
  $('#rf-set').onclick = () => go('set');
}

// ---------- 劑型管理 ----------
function formsSheet() {
  sheet(`
    <div class="sheet-top"><h2>劑型管理</h2><button class="btn sm" data-act="form-new">＋ 新增</button></div>
    <p class="hint" style="margin-top:0;color:var(--ink-soft);font-size:14px">可以自己新增，例如「耳朵清潔液」、「營養膏」</p>
    <div class="section">${state.data.forms.map((f) =>
      `<div class="setting"><div class="k">${f.emoji} ${esc(f.name)}<small>單位：${esc(f.unit)}</small></div>
       <button class="btn sm plain" data-act="form-edit" data-id="${f.id}">編輯</button></div>`).join('')}</div>
  `);
}
function formEditor(form, onDone) {
  const EMO = ['💊', '🧪', '💧', '🧴', '🥄', '💉', '👁️', '👂', '🦷', '🍖', '🩹', '🌿'];
  let emoji = form?.emoji || '💊';
  sheet(`
    <div class="sheet-top"><h2>${form ? '編輯劑型' : '新增劑型'}</h2></div>
    <div class="field"><div class="label">圖示</div><div class="species">${EMO.map((e) => `<button type="button" data-emo="${e}" class="${e === emoji ? 'on' : ''}">${e}</button>`).join('')}</div></div>
    <div class="row">
      <div class="field"><label>名稱</label><input class="input" id="fe-name" value="${esc(form?.name || '')}" maxlength="12" placeholder="例：眼藥水"></div>
      <div class="field"><label>單位</label><input class="input" id="fe-unit" value="${esc(form?.unit || '')}" maxlength="6" placeholder="例：滴"></div>
    </div>
    <button class="btn block" id="fe-save">儲存</button>
    ${form ? `<button class="btn block danger" style="margin-top:10px" id="fe-del">刪除</button>` : ''}
  `);
  $$('[data-emo]').forEach((b) => b.onclick = () => { emoji = b.dataset.emo; $$('[data-emo]').forEach((x) => x.classList.toggle('on', x === b)); });
  $('#fe-save').onclick = async () => {
    const body = { name: $('#fe-name').value, unit: $('#fe-unit').value, emoji };
    if (!body.name.trim() || !body.unit.trim()) return toast('請輸入名稱和單位');
    try {
      let id = form?.id;
      if (form) await api('/forms/' + id, { method: 'PATCH', body });
      else id = (await api('/forms', { method: 'POST', body })).id;
      await refresh();
      toast('已儲存');
      onDone ? onDone(id) : formsSheet();
    } catch (err) { toast(err.message); }
  };
  if (form) $('#fe-del').onclick = async () => {
    try { await api('/forms/' + form.id, { method: 'DELETE' }); await refresh(); formsSheet(); toast('已刪除'); }
    catch (err) { toast(err.message); }
  };
}

// ---------- 紀錄 ----------
async function loadHistory() {
  const q = state.histPet !== 'all' ? '?pet=' + state.histPet : '';
  state.history = (await api('/history' + q)).items;
}
function viewHistory() {
  const items = state.history;
  let body = '';
  if (!items) body = `<div class="empty"><div class="big">⏳</div></div>`;
  else if (!items.length) body = `<div class="empty"><div class="big">📖</div><p>還沒有紀錄</p></div>`;
  else {
    let last = '';
    for (const it of items) {
      const d = it.slot.slice(0, 10);
      if (d !== last) { const { rel, md } = dayLabel(d); body += `<div class="hist-day">${rel ? rel + '・' : ''}${md}</div>`; last = d; }
      const pet = petById(it.pet_id);
      const tag = { given: '已餵', skipped: '略過', missed: '漏餵' }[it.status];
      body += `<div class="hist-row"><div class="t">${it.slot.slice(11)}</div>${avatar(pet, 'sm')}
        <div class="what"><b>${esc(pet?.name || '已移除')}</b> ${it.emoji} ${esc(it.med_name)}
        <div class="who">${it.status === 'given' ? `${esc(it.nickname || '有人')} 餵了 ${num(it.amount || 0)} ${esc(it.unit)}` : it.status === 'skipped' ? `${esc(it.nickname || '')} 略過` : '沒有人記錄'}</div></div>
        <span class="tag ${it.status}">${tag}</span></div>`;
    }
  }
  return `
    <div class="top"><h1>餵藥紀錄</h1></div>
    <div class="chips">
      <button class="chip ${state.histPet === 'all' ? 'on' : ''}" data-act="hist-pet" data-id="all">全部</button>
      ${state.data.pets.map((p) => `<button class="chip ${state.histPet === p.id ? 'on' : ''}" data-act="hist-pet" data-id="${p.id}">${speciesEmoji(p.species)} ${esc(p.name)}</button>`).join('')}
    </div>
    ${body}`;
}

// ---------- 設定 ----------
const shareLink = () => `${location.origin}/?join=${encodeURIComponent(state.token)}`;
function viewSettings() {
  const d = state.data;
  let pushRow;
  if (isIOS() && !isStandalone()) {
    pushRow = `<div class="setting"><div class="k">餵藥通知<small>iPhone 需要先加到主畫面</small></div><button class="btn sm" data-act="install">教我</button></div>`;
  } else if (!pushSupported()) {
    pushRow = `<div class="setting"><div class="k">餵藥通知<small>這個瀏覽器不支援通知</small></div></div>`;
  } else if (Notification.permission === 'denied') {
    pushRow = `<div class="setting"><div class="k">餵藥通知<small>通知被封鎖了，請到手機「設定 → 通知」打開</small></div></div>`;
  } else {
    pushRow = `<div class="setting"><div class="k">這支手機收通知<small>${state.pushOn ? '已開啟 ✓' : '關閉中'}</small></div>
      <label class="switch"><input type="checkbox" data-act="push-toggle" ${state.pushOn ? 'checked' : ''}><span></span></label></div>`;
  }
  return `
    <div class="top"><h1>設定</h1></div>
    <div class="section">
      <h3>🏠 我們家</h3>
      <div class="setting"><div class="k">家的名字</div><input class="input" style="width:55%" id="st-name" value="${esc(d.household.name)}" maxlength="30"></div>
      <div class="setting"><div class="k">我的暱稱</div><input class="input" style="width:55%" id="st-nick" value="${esc(d.me.nickname)}" maxlength="20"></div>
      <div class="setting"><div class="k">家人（${d.members.length}）<small>${d.members.map((m) => esc(m.nickname)).join('、')}</small></div></div>
    </div>
    <div class="section">
      <h3>👨‍👩‍👧 邀請家人</h3>
      <div class="linkbox">${esc(shareLink())}</div>
      <div style="padding-bottom:8px">
        <button class="btn block" data-act="share">${navigator.share ? '分享邀請連結給家人' : '複製邀請連結'}</button>
      </div>
      <p style="margin:0 0 12px;font-size:13px;color:var(--ink-soft)">連結外流時才需要
        <button class="link-btn" style="color:var(--late)" data-act="rotate">重設連結</button>（全家都要重新加入）</p>
    </div>
    <div class="section">
      <h3>🔔 通知</h3>
      ${pushRow}
      ${state.pushOn ? `<div class="setting"><div class="k">測試一下<small>全家開了通知的手機都會收到</small></div><button class="btn sm ghost" data-act="push-test">送出測試</button></div>` : ''}
      <div class="setting"><div class="k">漏餵提醒<small>沒人按「已餵」時，每 15 分鐘再提醒，最多 3 次</small></div></div>
      ${isIOS() ? `<div class="setting"><div class="k">加到主畫面教學</div><button class="btn sm plain" data-act="install">查看</button></div>` : ''}
    </div>
    ${themeSection()}
    <div class="section">
      <h3>💊 藥物</h3>
      <div class="setting"><div class="k">庫存剩幾天時提醒</div><input class="input" style="width:90px" type="number" inputmode="numeric" min="1" max="60" id="st-low" value="${d.household.low_stock_days}"></div>
      <div class="setting"><div class="k">常見症狀清單<small>${d.symptomTags.slice(0, 5).map(esc).join('、')}…</small></div><button class="btn sm plain" data-act="symptom-tags">管理</button></div>
      <div class="setting"><div class="k">劑型管理<small>${d.forms.map((f) => f.emoji).join(' ')}</small></div><button class="btn sm plain" data-act="forms">管理</button></div>
    </div>
    ${d.dev ? `<div class="section"><h3>🛠 開發工具</h3><div class="setting"><div class="k">立刻跑一次排程<small>不用等下一分鐘</small></div><button class="btn sm plain" data-act="dev-tick">執行</button></div></div>` : ''}
    <p style="text-align:center;color:var(--ink-soft);font-size:13px">毛孩照護網 🐾</p>
  `;
}

function themeSection() {
  const T = window.PetTheme;
  if (!T) return '';
  const t = T.load();
  const [h, sat] = T.hueSat(t) || [17, 85];
  const sw = (id, label) => {
    const c = T.swatch(id);
    return `<span class="dot2" style="background:${c.bg};--sw-primary:${c.primary}"></span>${label}`;
  };
  return `
    <div class="section">
      <h3>🎨 我的配色（只套用在這支手機，家人可以各自選）</h3>
      <div class="swatches">
        ${T.PRESETS.map(([id, name]) => `<button class="swatch ${t.preset === id ? 'on' : ''}" data-act="theme" data-p="${id}">${sw(id, name)}</button>`).join('')}
        <button class="swatch ${t.preset === 'custom' ? 'on' : ''}" data-act="theme-ring" aria-label="用顏色環自己調"><span class="dot2 rainbow"></span>自己調</button>
      </div>
      <div class="hue-box">
        <div class="hue-ring" id="hue-ring" style="--h:${h};--hc:${T.color(h, sat)}" role="slider" aria-label="顏色環，拖動小圓點換顏色" aria-valuemin="0" aria-valuemax="359" aria-valuenow="${h}" tabindex="0">
          <div class="hue-knob"></div>
          <div class="hue-center"><span>🐾</span><small>${t.preset === 'custom' ? '自己調的' : esc((T.PRESETS.find((p) => p[0] === t.preset) || [, '奶茶蜜桃'])[1])}</small></div>
        </div>
        <p class="hue-hint">手指按住小圓點轉一圈，畫面會跟著變色</p>
        <div class="sat-row"><span>淡</span><input type="range" id="theme-sat" min="20" max="85" value="${sat}" aria-label="鮮豔程度"><span>濃</span></div>
        ${t.preset !== 'peach' ? `<button class="btn sm plain" data-act="theme" data-p="peach">↺ 還原預設（奶茶蜜桃）</button>` : ''}
      </div>
      <div class="setting"><div class="k">淺色／深色</div>
        <div class="seg" style="width:62%">${[['auto', '自動'], ['light', '淺色'], ['dark', '深色']].map(([m, l]) =>
          `<button data-act="theme-mode" data-m="${m}" class="${t.mode === m ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      <div class="setting"><div class="k">大字模式<small>字和按鈕都放大一點，長輩比較好看</small></div>
        <label class="switch"><input type="checkbox" data-act="theme-big" ${t.big ? 'checked' : ''}><span></span></label></div>
    </div>`;
}

function installSheet() {
  const shareIc = `<svg class="share-ic" width="18" height="20" viewBox="0 0 18 22" fill="none" stroke="#0a84ff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14V2M4.5 6.5 9 2l4.5 4.5"/><path d="M5 9H3a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V10a1 1 0 0 0-1-1h-2"/></svg>`;
  sheet(`
    <div class="sheet-top"><h2>📲 加到 iPhone 主畫面</h2></div>
    <p style="margin-top:0;color:var(--ink-soft)">iPhone 規定網頁要先加到主畫面，才收得到推播通知（需要 iOS 16.4 以上）。</p>
    <ol class="steps">
      <li><div>用 <b>Safari</b> 打開這個頁面（LINE 裡的瀏覽器不行，要點右下角用 Safari 開啟）</div></li>
      <li><div>點下方工具列的「分享」按鈕 ${shareIc}</div></li>
      <li><div>往下滑，點「<b>加入主畫面</b>」，再點右上角「新增」</div></li>
      <li><div>從主畫面的 🐾 圖示打開 App，到「設定」打開通知</div></li>
    </ol>
    <button class="btn block" data-act="close">知道了</button>
  `);
}

async function notifSheet() {
  sheet(`<div class="sheet-top"><h2>🔔 通知紀錄</h2></div><div class="section" id="nf-list"><div class="empty">⏳</div></div>`);
  await loadNotifs();
  const items = state.notifs;
  if (items[0]) store.set('pm.seen', items[0].created_at);
  state.hasUnread = false;
  const el = $('#nf-list');
  if (!el) return;
  el.innerHTML = items.length ? items.map((n) => `<div class="notif"><div class="nt">${esc(n.title)}</div><div class="nb">${esc(n.body)}</div>
    <div class="nd">${new Date(n.created_at).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}</div></div>`).join('')
    : `<div class="empty"><p>還沒有通知</p></div>`;
}
async function loadNotifs() {
  try {
    state.notifs = (await api('/notifications')).items;
    const seen = store.get('pm.seen') || '';
    const unread = !!state.notifs[0] && state.notifs[0].created_at > seen;
    if (unread !== state.hasUnread) { state.hasUnread = unread; if (state.view === 'today' && !$('.sheet')) render(); }
  } catch {}
}

// ---------- 推播 ----------
async function checkPush() {
  state.pushOn = false;
  if (!pushSupported() || Notification.permission !== 'granted') return;
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      state.pushOn = true;
      api('/push/subscribe', { method: 'POST', body: { subscription: sub.toJSON() } }).catch(() => {});
    }
  } catch {}
}
function b64ToBytes(s) {
  const pad = '='.repeat((4 - (s.length % 4)) % 4);
  const raw = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
async function enablePush() {
  if (isIOS() && !isStandalone()) return installSheet();
  if (!pushSupported()) return toast('這個瀏覽器不支援通知');
  if (!state.data.vapidPublicKey) return toast('伺服器還沒設定推播金鑰');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') { toast('沒有允許通知，之後可以到手機設定打開'); return render(); }
  try {
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(state.data.vapidPublicKey) });
    await api('/push/subscribe', { method: 'POST', body: { subscription: sub.toJSON() } });
    state.pushOn = true;
    toast('通知已開啟 🔔');
  } catch (e) {
    toast('開啟通知失敗：' + e.message);
  }
  render();
}
async function disablePush() {
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      await api('/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } });
      await sub.unsubscribe();
    }
  } catch {}
  state.pushOn = false;
  toast('這支手機不會再收到通知');
  render();
}

// ---------- 彈出視窗 ----------
function sheet(html) {
  $('#sheet-root').innerHTML = `<div class="sheet-bg"><div class="sheet" role="dialog" aria-modal="true"><div class="grab"></div>${html}</div></div>`;
  $('.sheet-bg').addEventListener('click', (e) => { if (e.target.classList.contains('sheet-bg')) closeSheet(); });
}
function closeSheet() { $('#sheet-root').innerHTML = ''; render(); }

function doseMenu(med_id, slot) {
  const med = medById(med_id);
  const pet = petById(med.pet_id);
  sheet(`
    <div class="sheet-top">${avatar(pet, 'sm')}<h2>${esc(pet?.name)}・${esc(med.name)}</h2></div>
    <p style="margin-top:0;color:var(--ink-soft)">${slot.slice(5, 10).replace('-', '/')} ${slot.slice(11)} 這一次</p>
    <button class="btn block" data-act="dose" data-s="given" data-med="${med_id}" data-slot="${slot}">✓ 已經餵了</button>
    <label class="care-meta" for="dose-note">略過原因（選填）</label><input id="dose-note" class="input" maxlength="500" placeholder="記在回診摘要">
    <button class="btn block plain" style="margin-top:10px" data-act="dose" data-s="skipped" data-med="${med_id}" data-slot="${slot}">略過這次（不扣庫存）</button>
  `);
}

async function setDose(med_id, slot, status) {
  const note = status === 'skipped' ? $('#dose-note')?.value || '' : '';
  const it = state.day?.items.find((i) => i.med_id === med_id && i.slot === slot);
  const prev = it && { ...it };
  const pendingBefore = pendingCount();
  if (it) { it.status = status; it.nickname = state.data.me.nickname; it.done_at = new Date().toISOString(); }
  $('#sheet-root').innerHTML = '';
  render();
  if (status === 'given') {
    navigator.vibrate?.(30);
    const el = document.getElementById(`d-${med_id}-${slot.replace(':', '')}`);
    el?.classList.add('pop');
  }
  try {
    const result = await api('/doses', { method: 'POST', body: { med_id, slot, status, note } });
    const med = medById(med_id);
    const day = state.date;
    await refresh();
    // 以伺服器最新資料判斷：這一按讓今天全部完成才慶祝
    if (result.unchanged) return toast('這劑已更新，請查看最新紀錄');
    const allDone = status !== 'pending' && pendingBefore > 0 && day === state.data.today
      && state.date === day && pendingCount() === 0;
    if (allDone) celebrate();
    else toast(status === 'given' ? `記錄好了！${petById(med.pet_id)?.name} 好乖 🐾` : status === 'skipped' ? '已略過這次' : '已復原');
  } catch (e) {
    if (it) Object.assign(it, prev);
    render();
    toast(e.message);
  }
}

// ---------- 事件 ----------
const actions = {
  ...tripActions,
  async tab({ v }) {
    if (v === 'care') { try { await loadTrips(); } catch (e) { return toast(e.message); } }
    state.view = v;
    if (v === 'today') { state.date = state.data.today; await loadDay(); }
    if (v === 'history') { state.history = null; render(); await loadHistory(); }
    if (v === 'walks') { render(); await Promise.all([loadWalks(), state.places ? null : loadPlaces()]); }
    if (v === 'places') { render(); await loadPlaces(); }
    render();
    scrollTo(0, 0);
  },
  async day({ d }) { state.date = addDays(state.date, +d); await loadDay(); render(); },
  dose({ med, slot, s }) { setDose(med, slot, s); },
  'dose-more'({ med, slot }) { doseMenu(med, slot); },
  pet({ id, tab }) { openPet(id, tab); },
  'todo-new'() { todoForm(null); },
  'todo-edit'({ id }) {
    const t = state.todos?.defs.find((x) => x.id === id);
    if (t) todoForm(t);
  },
  'todo-check'({ id, slot, done }) { setTodo(id, slot, done === '1'); },
  ...healthActions,
  ...lifeActions,
  'pet-new'() { petForm(null); },
  'pet-edit'({ id }) { petForm(petById(id)); },
  'med-new'({ pet }) { medForm(pet, null); },
  'med-edit'({ id }) { const m = medById(id); medForm(m.pet_id, m); },
  refill({ id }) { refillSheet(id); },
  forms() { formsSheet(); },
  'form-new'() { formEditor(null); },
  'form-edit'({ id }) { formEditor(formById(id)); },
  async 'hist-pet'({ id }) { state.histPet = id; state.history = null; render(); await loadHistory(); render(); },
  install() { installSheet(); },
  close() { closeSheet(); },
  notifs() { notifSheet(); },
  theme({ p }) { window.PetTheme?.set({ preset: p }); render(); },
  'theme-ring'() {
    const T = window.PetTheme, cur = T.hueSat(T.load()) || [17, 85];
    T.set({ preset: 'custom', hue: cur[0], sat: cur[1] }); render();
    $('#hue-ring')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  },
  'group-toggle'({ id }) {
    state.openGroups ??= new Set();
    if (state.openGroups.has(id)) state.openGroups.delete(id); else state.openGroups.add(id);
    render();
  },
  'theme-big'(_, el) { window.PetTheme?.set({ big: el.checked }); render(); },
  'theme-mode'({ m }) { window.PetTheme?.set({ mode: m }); render(); },
  'push-on'() { enablePush(); },
  'push-toggle'(_, el) { el.checked ? enablePush() : disablePush(); },
  async 'push-test'() {
    try {
      const r = await api('/push/test', { method: 'POST' });
      toast(`已送出到 ${r.sent ?? 0} 支手機`);
    } catch (e) { toast(e.message); }
  },
  async share() {
    const url = shareLink();
    if (navigator.share) {
      try { await navigator.share({ title: '一起照顧毛孩', text: `加入「${state.data.household.name}」的毛孩照護網：`, url }); } catch {}
    } else {
      try { await navigator.clipboard.writeText(url); toast('已複製連結 📋'); } catch { prompt('複製這個連結：', url); }
    }
  },
  async rotate() {
    if (!confirm('重設後，舊的分享連結和其他家人手機上的 App 都會失效，需要重新分享給家人。確定嗎？')) return;
    const r = await api('/household/rotate', { method: 'POST' });
    state.token = r.token;
    persistIdentity();
    render();
    toast('連結已重設，記得重新分享給家人');
  },
  async 'dev-tick'() {
    const r = await api('/dev/tick', { method: 'POST' });
    toast(r.reminded ? `已送出 ${r.reminded} 筆提醒 🔔` : '目前沒有需要提醒的藥');
    await refresh();
  },
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || el.type === 'checkbox') return;
  const fn = actions[el.dataset.act];
  if (fn) { e.preventDefault(); fn(el.dataset, el); }
});
// 顏色環：拖動時只改顏色（不重畫畫面），放開才重畫，手指才不會被打斷
function ringSet(hue, sat) {
  const T = window.PetTheme, t = T.load();
  const cur = T.hueSat(t) || [17, 85];
  hue = hue ?? cur[0]; sat = sat ?? cur[1];
  T.set({ preset: 'custom', hue: Math.round((hue + 360) % 360), sat: Math.round(sat) });
  const ring = $('#hue-ring');
  if (ring) { ring.style.setProperty('--h', Math.round(hue)); ring.style.setProperty('--hc', T.color(hue, sat)); ring.setAttribute('aria-valuenow', Math.round(hue)); }
}
let ringDrag = null;
document.addEventListener('pointerdown', (e) => {
  const ring = e.target.closest?.('#hue-ring');
  if (!ring) return;
  ringDrag = ring; ring.setPointerCapture?.(e.pointerId); ringMove(e);
});
function ringMove(e) {
  if (!ringDrag) return;
  const r = ringDrag.getBoundingClientRect();
  const deg = Math.atan2(e.clientX - (r.left + r.width / 2), -(e.clientY - (r.top + r.height / 2))) * 180 / Math.PI;
  ringSet(deg, null);
}
document.addEventListener('pointermove', ringMove);
const ringEnd = () => { if (ringDrag) { ringDrag = null; render(); } };
document.addEventListener('pointerup', ringEnd);
document.addEventListener('pointercancel', ringEnd);
document.addEventListener('keydown', (e) => {
  if (e.target.id !== 'hue-ring' || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
  e.preventDefault();
  const cur = window.PetTheme.hueSat(window.PetTheme.load()) || [17, 85];
  ringSet(cur[0] + (['ArrowRight', 'ArrowUp'].includes(e.key) ? 10 : -10), null);
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'theme-sat') ringSet(null, +e.target.value);
});
document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.dataset.changeAct === 'care-select') {
    actions['care-select']({ id: el.value });
    return;
  }
  if (el.id === 'theme-sat') { render(); return; }
  if (el.matches('input[type=checkbox][data-act]')) actions[el.dataset.act]?.(el.dataset, el);
  if (el.id === 'st-name' || el.id === 'st-low') {
    api('/household', { method: 'PATCH', body: { name: $('#st-name').value, low_stock_days: $('#st-low').value } })
      .then(() => { toast('已儲存'); refresh(); }).catch((err) => toast(err.message));
  }
  if (el.id === 'st-nick') {
    api('/members/' + state.memberId, { method: 'PATCH', body: { nickname: el.value } })
      .then(() => { toast('已儲存'); refresh(); }).catch((err) => toast(err.message));
  }
});
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(); });
setInterval(() => { if (document.visibilityState === 'visible' && !$('.sheet') && ['today', 'care'].includes(state.view)) refresh(); }, 30000);

const ctx = { $, $$, esc, num, api, toast, state, sheet, closeSheet, render, avatar, petById, formById, medItem, speciesEmoji, refresh, WEEK, lifeTab, loadLife, ageText };
installHealth(ctx);
installLife(ctx);
installHome(ctx);
installTrips(ctx);
boot();
