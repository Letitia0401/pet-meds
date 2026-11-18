let C, token, guestData, guestError;
let list = [], open = null;
const links = new Map();
export const installTrips = (ctx) => { C = ctx; };
const labels = { dose: '💊 用藥', meal: '🍚 餵食', todo: '📝 例行照護' };
const status = { pending: '待回報', given: '已完成', skipped: '已略過' };
const local = (s) => s?.replace('T', ' ') || '';
const time = (iso) => new Intl.DateTimeFormat('zh-TW', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Taipei', hourCycle: 'h23' }).format(new Date(iso));
const now = () => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 16);
const button = (label, action, extra = '', cls = 'btn sm') => `<button class="${cls}" data-act="${action}" ${extra}>${label}</button>`;
const title = (tag, headline, subtitle, action = '') => `<div class="care-hero"><small>${tag}</small><h1>${headline}</h1><p>${subtitle}</p>${action}</div>`;

export async function loadTrips() {
  list = (await C.api('/care-trips')).trips;
  if (C.state.data.dev) {
    const demo = JSON.parse(sessionStorage.getItem('pm.demoTrip') || 'null');
    if (demo && list.some((trip) => trip.id === demo.id)) {
      links.set(demo.id, guestLink(demo.token));
      sessionStorage.removeItem('pm.demoTrip');
    }
  }
  const current = now();
  const preferred = list.find((trip) => trip.id === open?.trip.id)
    || list.find((trip) => trip.begins <= current && current <= trip.ends)
    || list.filter((trip) => trip.begins > current).sort((a, b) => a.begins.localeCompare(b.begins))[0]
    || list[0];
  open = preferred ? await C.api('/care-trips/' + preferred.id) : null;
}

function report(data, guest) {
  const { esc } = C;
  const { trip, tasks, symptoms = [], mode } = data;
  const done = tasks.filter((t) => t.status !== 'pending').length;
  const groups = Object.groupBy(tasks, (t) => t.slot.slice(0, 10));
  const canReport = mode === 'active';
  const link = links.get(trip.id);
  return (guest
    ? title('保姆照護清單', esc(trip.pet_name) + '的外出照護',
        `${esc(trip.caregiver)} 照顧・台灣時間<br>${local(trip.begins)} ～ ${local(trip.ends)}`)
    : '') +
    `<section class="care-card">
      <div class="care-section"><h2>照護進度</h2><strong>${done} / ${tasks.length} 項已處理</strong></div>
      <progress max="${tasks.length || 1}" value="${done}" aria-label="照護進度"></progress>
      ${mode === 'upcoming' ? '<p>照護尚未開始，可以先預覽清單。</p>' : ''}
      ${!guest && now() <= trip.ends ? `<div class="care-actions care-share">${!link ? button('取得保姆連結', 'care-link') :
        `<a class="btn sm" href="${esc(link)}" rel="noopener" target="_blank">開啟保姆頁</a>
        ${button('複製連結', 'care-copy', '', 'btn sm ghost')}`}</div>` : ''}
      ${trip.instructions ? `<details class="care-instructions" ${guest ? 'open' : ''}><summary>交接說明</summary><p class="care-notes">${esc(trip.instructions)}</p></details>` : ''}
    </section>
    ${Object.entries(groups).map(([date, items]) => `<section class="care-card">
      <h2>${date} <small>${date === now().slice(0,10) ? '今天' : ''}</small></h2>
      ${items.map((t) => `<div class="care-task"><div class="care-task-body">
        <div class="care-eyebrow">${t.slot.slice(11) || '整天'} · ${labels[t.kind]}</div>
        <strong>${esc(t.title)}</strong>
        <div class="care-meta">${status[t.status]}${t.done_at ? ' · ' + esc(t.nickname || '家人') + ' · ' + time(t.done_at) : ''}</div>
        ${t.note ? `<div class="care-meta">${esc(t.note)}</div>` : ''}
        </div>${canReport && t.status === 'pending' && date <= now().slice(0,10) ?
          `<div class="care-actions">${button(t.kind === 'dose' ? '已給藥' : t.kind === 'meal' ? '已餵食' : '完成', 'guest-task', `data-id="${t.id}"`)}
            ${t.kind === 'dose' ? button('略過', 'guest-task', `data-id="${t.id}" data-skip="1"`, 'btn sm ghost') : ''}</div>` : ''}</div>`).join('')}
    </section>`).join('') || '<p class="care-card">這段時間沒有排程。</p>'}
    <section class="care-card"><h2>異常回報</h2>
      ${symptoms.length ? symptoms.map((s) => `<p><small>${local(s.at)}</small><br>${esc(s.note)}</p>`).join('') : '<p class="care-meta">目前沒有異常回報。</p>'}
      ${canReport ? `<form id="guest-symptom"><label>毛孩狀況<textarea class="input" name="note" maxlength="500" required placeholder="例如：晚餐後吐了一次"></textarea></label><button class="btn sm">送出回報</button></form>` : ''}
    </section>`;
}

export function viewTrips() {
  const { esc } = C;
  const header = `<div class="top care-page-top"><h1>外出照護</h1>${button('＋ 新增', 'trip-new')}</div>`;
  if (!open) return header + '<div class="care-card"><p>還沒有外出照護。新增後會帶入毛孩的用藥和例行待辦。</p></div>';
  const { trip } = open;
  const current = now();
  const options = list.map((item) => {
    const state = current < item.begins ? '即將開始' : current > item.ends ? '已結束' : '照護中';
    return `<option value="${item.id}" ${item.id === trip.id ? 'selected' : ''}>
      ${esc(item.pet_name)}・${esc(item.caregiver)}・${item.begins.slice(5, 10).replace('-', '/')}（${state}）
    </option>`;
  }).join('');
  return header + `<section class="care-card care-picker">
    <label for="care-trip-select">照護期間</label>
    <select class="input" id="care-trip-select" data-change-act="care-select">${options}</select>
    <p class="care-meta">${local(trip.begins)} ～ ${local(trip.ends)}（台灣時間）</p>
  </section>` + report(open, false);
}

function tripForm() {
  const { state, esc, $ } = C;
  if (!state.data.pets.length) return C.toast('請先新增毛孩');
  const today = state.data.today;
  C.sheet(`<div class="sheet-top"><h2>建立外出照護</h2></div>
    <form class="care-form" id="care-form">
      <p class="care-meta">選擇毛孩與期間，帶入用藥和指定給牠的待辦。</p>
      <label>毛孩<select class="input" name="pet">${state.data.pets.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></label>
      <label>照顧者<input class="input" name="caregiver" maxlength="30" required placeholder="例如：小安"></label>
      <div class="care-fields">
        <label>開始（台灣時間）<input class="input" type="datetime-local" name="begins" value="${today}T00:00" required></label>
        <label>結束（台灣時間）<input class="input" type="datetime-local" name="ends" value="${today}T23:59" required></label>
      </div>
      <details class="care-instructions"><summary>每日餵食與交接說明（選填）</summary>
      ${[1, 2].map((i) => `<div class="care-fields"><label>第 ${i} 餐時間<input class="input" type="time" name="time${i}"></label><label>內容或份量<input class="input" name="meal${i}" maxlength="80" placeholder="例如：乾糧 40 克"></label></div>`).join('')}
      <label>交接說明<textarea class="input" name="instructions" maxlength="1500" placeholder="用品位置、餵藥方式、緊急聯絡方式"></textarea></label></details>
      <button class="btn block">建立清單</button>
    </form>`);
  $('#care-form').onsubmit = async (e) => {
    e.preventDefault();
    const submit = e.submitter;
    submit.disabled = true;
    const body = Object.fromEntries(new FormData(e.currentTarget));
    body.meals = [1, 2].map((i) => ({ time: body['time' + i], title: body['meal' + i] }));
    try {
      if (body.meals.some((m) => Boolean(m.time) !== Boolean(m.title.trim()))) throw new Error('餵食時間和內容請一起填寫');
      const created = await C.api('/care-trips', { method: 'POST', body });
      list = (await C.api('/care-trips')).trips;
      await openTrip(created.id, created.token);
      C.closeSheet();
      C.toast('已建立照護清單');
    } catch (err) { C.toast(err.message); } finally { submit.disabled = false; }
  };
}

const guestLink = (secret) => `${location.origin}/?care=${encodeURIComponent(secret)}`;
async function openTrip(id, secret, view = C.state.view) {
  open = await C.api('/care-trips/' + id);
  if (secret) links.set(id, guestLink(secret));
  C.state.view = view;
  C.render();
  scrollTo(0, 0);
}
export const tripActions = {
  'trip-new': tripForm,
  async 'care-home-open'({ id }) {
    try {
      await loadTrips();
      await openTrip(id, undefined, 'care');
    } catch (e) { C.toast(e.message); }
  },
  async 'care-select'({ id }) {
    try { await openTrip(id); } catch (e) { C.render(); C.toast(e.message); }
  },
  async 'care-link'() {
    if (!confirm('取得新連結後，先前的保姆連結會失效。要繼續嗎？')) return;
    const id = open.trip.id;
    try {
      const result = await C.api('/care-trips/' + id + '/link', { method: 'POST' });
      links.set(id, guestLink(result.token));
      C.render();
    } catch (e) { C.toast(e.message); }
  },
  async 'care-copy'() {
    const url = links.get(open.trip.id);
    try { await navigator.clipboard.writeText(url); C.toast('已複製保姆連結'); }
    catch {
      C.sheet(`<label for="care-url">保姆連結</label><input class="input" id="care-url" value="${C.esc(url)}" readonly>`);
      C.$('#care-url').select();
    }
  },
  'guest-task'({ id, skip }) {
    const task = guestData?.tasks.find((t) => t.id === id);
    if (!task) return;
    C.sheet(`<div class="sheet-top"><h2>${skip ? '略過用藥' : '回報完成'}</h2></div>
      <form id="guest-task-form" class="care-form"><strong>${C.esc(task.title)}</strong>
      <label>${skip ? '略過原因' : '備註'}（選填）<textarea class="input" name="note" maxlength="500"></textarea></label>
      <button class="btn block">儲存回報</button></form>`);
    C.$('#guest-task-form').onsubmit = async (e) => {
      e.preventDefault(); e.submitter.disabled = true;
      if (await updateGuest('task', { id, skip: skip === '1', note: new FormData(e.currentTarget).get('note') })) C.closeSheet();
      else e.submitter.disabled = false;
    };
  },
};

async function guestApi(path, body) {
  const res = await fetch('/api/care-guest/' + path, { method: body ? 'POST' : 'GET',
    headers: { 'x-care-token': token, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const result = await res.json();
  if (!res.ok) throw new Error(result.error || '讀取失敗');
  return result;
}
async function updateGuest(path, body) {
  try { guestData = await guestApi(path, body); renderGuest(); C.toast('回報已儲存'); return true; }
  catch (e) { C.toast(e.message); return false; }
}
export async function startGuest(secret) {
  token = secret;
  try { guestData = await guestApi('view'); } catch (e) { guestError = e.message; }
  renderGuest();
}
export function renderGuest() {
  if (!token) return false;
  C.$('#app').innerHTML = guestData ? report(guestData, true) : `<div class="care-card"><h1>保姆照護清單</h1><p>${C.esc(guestError || '讀取中…')}</p></div>`;
  const form = C.$('#guest-symptom');
  if (form) form.onsubmit = async (e) => {
    e.preventDefault(); e.submitter.disabled = true;
    if (!await updateGuest('symptom', { note: new FormData(form).get('note') })) e.submitter.disabled = false;
  };
  return true;
}
