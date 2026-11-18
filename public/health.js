// 毛孩頁（用藥／看診／疫苗驅蟲／症狀）與獸醫摘要
// 由 app.js 呼叫 install(ctx) 注入共用工具
let C; // { $, $$, esc, num, api, toast, state, sheet, closeSheet, render, avatar, petById, formById, medItem, speciesEmoji, refresh, WEEK }

export function install(ctx) { C = ctx; }

const KINDS = { vaccine: ['💉', '疫苗'], deworm: ['🐛', '驅蟲'], other: ['📌', '其他'] };
const CARE_SUGGEST = {
  vaccine: ['狂犬病疫苗', '犬五合一', '犬八合一', '貓三合一', '貓五合一', '貓白血病疫苗', '萊姆病疫苗'],
  deworm: ['心絲蟲預防', '體內驅蟲', '體外驅蟲（除蚤）', '全效驅蟲滴劑'],
  other: ['健康檢查', '洗牙', '血檢'],
};
const INTERVALS = [['1m', '1 個月'], ['3m', '3 個月'], ['6m', '半年'], ['12m', '1 年'], ['custom', '指定日期'], ['none', '不用提醒']];
const REMIND = [[0, '只在當天'], [1, '前 1 天'], [3, '前 3 天'], [7, '前 7 天'], [14, '前 14 天'], [30, '前 30 天']];
const SEV = [[1, '輕微', '#f5b942'], [2, '中等', '#f08a4b'], [3, '嚴重', '#e8604c']];
const PET_TABS = [['meds', '💊', '用藥'], ['visits', '🏥', '看診'], ['care', '💉', '疫苗驅蟲'], ['symptoms', '📝', '症狀'], ['life', '🌱', '照護']];

const today = () => C.state.data.today;
const md = (d) => `${+d.slice(5, 7)}/${+d.slice(8, 10)}`;
const ymdText = (d) => `${d.slice(0, 4)}/${+d.slice(5, 7)}/${+d.slice(8, 10)}`;
const dayDiff = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 86400000);
function addMonths(date, n) {
  const d = new Date(date + 'T00:00:00Z');
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString().slice(0, 10);
}
function nowLocal() {
  const t = new Date(Date.now() + 8 * 3600e3).toISOString();
  return { date: t.slice(0, 10), time: t.slice(11, 16) };
}
const money = (n) => 'NT$ ' + Number(n).toLocaleString('zh-TW');
function dueText(days) {
  if (days < 0) return `已過期 ${-days} 天`;
  if (days === 0) return '今天到期';
  if (days === 1) return '明天到期';
  return `${days} 天後到期`;
}
const dueCls = (days, remind) => (days < 0 ? 'low' : days <= Math.max(remind, 0) ? 'warn' : '');

// ---------- 首頁提醒條 ----------
export function alertBanners() {
  const { esc, state } = C;
  return (state.data.alerts || []).map((a) => {
    const pet = C.petById(a.pet_id);
    if (!pet) return '';
    if (a.type === 'visit') {
      const when = a.days === 0 ? '今天' : a.days === 1 ? '明天' : `${md(a.due)}（${a.days} 天後）`;
      return `<div class="banner info">🏥 <div><b>${esc(pet.name)}</b> ${when}要回診・${esc(a.name)}</div>
        <button class="btn sm" data-act="pet" data-id="${pet.id}" data-tab="visits">查看</button></div>`;
    }
    const [ic] = KINDS[a.kind] || KINDS.other;
    return `<div class="banner ${a.days < 0 ? 'late' : ''}">${ic} <div><b>${esc(pet.name)}</b> 的「${esc(a.name)}」${dueText(a.days)}（${md(a.due)}）</div>
      <button class="btn sm" data-act="pet" data-id="${pet.id}" data-tab="care">處理</button></div>`;
  }).join('');
}

// ---------- 毛孩頁 ----------
export async function loadHealth() {
  const id = C.state.petId;
  try {
    const d = await C.api(`/pets/${id}/health`);
    if (C.state.petId === id) C.state.health = d;
  } catch (e) { C.toast(e.message); }
}

export function viewPet() {
  const { esc, state } = C;
  const p = C.petById(state.petId);
  if (!p) { state.view = 'pets'; return ''; }
  const tab = state.petTab || 'meds';
  const hd = state.health;
  let body = '';
  if (tab === 'meds') {
    const meds = state.data.meds.filter((m) => m.pet_id === p.id);
    body = (meds.length ? meds.map(C.medItem).join('') : empty('💊', '還沒有藥物'))
      + `<button class="btn block" data-act="med-new" data-pet="${p.id}">＋ 新增藥物</button>`;
  } else if (tab === 'life') {
    body = C.lifeTab(p);
  } else if (!hd) {
    body = `<div class="empty"><div class="big">⏳</div></div>`;
  } else if (tab === 'visits') {
    body = `<button class="btn block" data-act="visit-new">＋ 新增看診紀錄</button>`
      + (hd.visits.length ? visitsSummary(hd.visits) + hd.visits.map(visitCard).join('') : empty('🏥', '還沒有看診紀錄'));
  } else if (tab === 'care') {
    body = `<button class="btn block" data-act="care-new">＋ 新增疫苗／驅蟲紀錄</button>` + careList(hd.care);
  } else if (tab === 'symptoms') {
    body = `<button class="btn block" data-act="sym-new">＋ 記錄症狀</button>`
      + (hd.symptoms.length ? symptomList(hd.symptoms) : empty('📝', '還沒有症狀紀錄，希望一直都不用記 🍀'));
  }
  return `
    <div class="top">
      <button class="icon-btn" data-act="tab" data-v="pets" aria-label="返回">‹</button>
      <div style="flex:1"></div>
      <button class="btn sm plain" data-act="pet-edit" data-id="${p.id}">編輯</button>
    </div>
    <div class="pet-hero">${C.avatar(p, 'lg')}<h2>${esc(p.name)}</h2>
      <div class="sub" style="color:var(--ink-soft)">${C.speciesEmoji(p.species)} ${esc(p.species)}${p.birth ? `・${C.ageText(p.birth, today())}` : ''}${p.kg ? `・${p.kg} kg` : ''}</div>
      <button class="btn sm ghost" style="margin-top:8px" data-act="summary">📄 給獸醫的摘要</button>
    </div>
    <div class="seg pet-tabs">${PET_TABS.map(([k, ic, l]) =>
      `<button data-act="pet-tab" data-t="${k}" class="${tab === k ? 'on' : ''}"><span>${ic}</span>${l}</button>`).join('')}</div>
    <div class="pet-body">${body}</div>`;
}
const empty = (ic, msg) => `<div class="empty" style="padding:24px 16px"><div class="big">${ic}</div><p>${msg}</p></div>`;

function visitsSummary(visits) {
  const year = today().slice(0, 4);
  const thisYear = visits.filter((v) => v.date.startsWith(year));
  const cost = thisYear.reduce((s, v) => s + (v.cost || 0), 0);
  return `<div class="mini-stats"><div><b>${thisYear.length}</b><span>${year} 年看診次數</span></div>
    <div><b>${cost ? money(cost) : '—'}</b><span>${year} 年醫療費用</span></div></div>`;
}
function visitCard(v) {
  const { esc } = C;
  const next = v.next_visit && v.next_visit >= today()
    ? `<span class="stock-pill course">下次回診 ${md(v.next_visit)}</span>` : '';
  return `<button class="rec-card" data-act="visit-open" data-id="${v.id}">
    <div class="rec-date"><b>${+v.date.slice(8, 10)}</b><span>${v.date.slice(0, 4)}/${+v.date.slice(5, 7)}</span></div>
    <div class="rec-main">
      <div class="rec-title">${esc(v.hospital || '看診')}${v.reason ? `・${esc(v.reason)}` : ''}</div>
      ${v.diagnosis ? `<div class="rec-sub clamp">${esc(v.diagnosis)}</div>` : ''}
      <div class="rec-meta">${v.cost != null ? money(v.cost) + '　' : ''}${v.photo_count ? `📎 ${v.photo_count}　` : ''}✍️ ${esc(v.nickname || '')} ${next}</div>
    </div></button>`;
}

function careList(care) {
  const { esc } = C;
  if (!care.length) return empty('💉', '還沒有疫苗或驅蟲紀錄');
  const latest = care.filter((c) => c.latest).sort((a, b) => (a.next_due || '9999').localeCompare(b.next_due || '9999'));
  return latest.map((c) => {
    const [ic, label] = KINDS[c.kind] || KINDS.other;
    const older = care.filter((x) => x.name === c.name && x.id !== c.id);
    let status = '';
    if (c.next_due) {
      const days = dayDiff(c.next_due, today());
      status = days > 30
        ? `<span class="stock-pill">下次 ${ymdText(c.next_due)}</span>`
        : `<span class="stock-pill ${dueCls(days, c.remind_days)}">${dueText(days)}・${md(c.next_due)}</span>`;
    }
    return `<div class="med-item">
      <div class="row1"><span>${ic}</span><span class="title">${esc(c.name)}</span>${status}</div>
      <div class="sched">${label}・上次 ${ymdText(c.date_given)}（${esc(c.nickname || '')} 記錄）${c.next_due ? `・${c.remind_days ? `到期前 ${c.remind_days} 天提醒` : '當天提醒'}` : ''}</div>
      ${c.notes ? `<div class="sched">📝 ${esc(c.notes)}</div>` : ''}
      ${older.length ? `<div class="sched">之前：${older.map((o) => ymdText(o.date_given)).join('、')}</div>` : ''}
      <div class="actions">
        <button class="btn sm" data-act="care-again" data-id="${c.id}">✓ 這次完成了</button>
        <button class="btn sm plain" data-act="care-edit" data-id="${c.id}">編輯</button>
      </div></div>`;
  }).join('');
}

function symptomList(list) {
  const { esc } = C;
  let out = '', last = '';
  const since = (() => { const d = new Date(today() + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - 29); return d.toISOString().slice(0, 10); })();
  const recent = list.filter((s) => s.at.slice(0, 10) >= since);
  const counts = {};
  recent.forEach((s) => s.tags.forEach((t) => { counts[t] = (counts[t] || 0) + 1; }));
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 4);
  if (top.length) out += `<div class="mini-stats"><div style="flex:1"><span>最近 30 天</span><b style="font-size:15px">${top.map(([t, n]) => `${esc(t)} ×${n}`).join('　')}</b></div></div>`;
  for (const s of list) {
    const d = s.at.slice(0, 10);
    if (d !== last) { out += `<div class="hist-day">${ymdText(d)}</div>`; last = d; }
    const [, sl, color] = SEV.find((x) => x[0] === s.severity) || SEV[0];
    out += `<button class="rec-card" data-act="sym-open" data-id="${s.id}">
      <div class="rec-time">${s.at.slice(11)}</div>
      <div class="rec-main">
        <div class="tagrow">${s.tags.map((t) => `<span class="mini-tag">${esc(t)}</span>`).join('')}<span class="sev" style="--c:${color}">${sl}</span></div>
        ${s.note ? `<div class="rec-sub clamp">${esc(s.note)}</div>` : ''}
        <div class="rec-meta">${s.photo_count ? `📎 ${s.photo_count}　` : ''}✍️ ${esc(s.nickname || '')}</div>
      </div></button>`;
  }
  return out;
}

// ---------- 照片附件 ----------
function resizeDoc(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const MAX = 1400;
      const k = Math.min(1, MAX / Math.max(img.naturalWidth, img.naturalHeight));
      const cv = document.createElement('canvas');
      cv.width = Math.round(img.naturalWidth * k);
      cv.height = Math.round(img.naturalHeight * k);
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      URL.revokeObjectURL(url);
      resolve(cv.toDataURL('image/jpeg', 0.72));
    };
    img.onerror = reject;
    img.src = url;
  });
}
/** 照片欄位：photos = [{id?, data}]，回傳 { get() } */
function photoField(el, photos) {
  const draw = () => {
    el.innerHTML = `<div class="thumbs">${photos.map((p, i) =>
      `<div class="thumb"><img src="${p.data}" data-view="${i}" alt="附件 ${i + 1}"><button type="button" data-rm="${i}" aria-label="移除">×</button></div>`).join('')}
      ${photos.length < 4 ? `<button type="button" class="thumb add" data-addph>📷<span>加照片</span></button>` : ''}</div>
      <input type="file" accept="image/*" multiple hidden>`;
    el.querySelectorAll('[data-rm]').forEach((b) => b.onclick = () => { photos.splice(+b.dataset.rm, 1); draw(); });
    el.querySelectorAll('[data-view]').forEach((b) => b.onclick = () => viewPhoto(photos[+b.dataset.view].data));
    const input = el.querySelector('input');
    el.querySelector('[data-addph]')?.addEventListener('click', () => input.click());
    input.onchange = async () => {
      for (const f of [...input.files].slice(0, 4 - photos.length)) {
        try { photos.push({ data: await resizeDoc(f) }); } catch { C.toast('有張照片讀不出來'); }
      }
      draw();
    };
  };
  draw();
  return { get: () => photos.map((p) => (p.id ? { id: p.id } : { data: p.data })) };
}
export function viewPhoto(src) {
  const ov = document.createElement('div');
  ov.className = 'photo-view';
  ov.innerHTML = `<img src="${src}" alt=""><div class="hint">點一下關閉</div>`;
  ov.onclick = () => ov.remove();
  document.body.appendChild(ov);
}
const photoStrip = (photos) => photos.length
  ? `<div class="thumbs">${photos.map((p, i) => `<div class="thumb"><img src="${p.data}" data-pv="${i}" alt="附件 ${i + 1}"></div>`).join('')}</div>` : '';
function bindStrip(photos) { C.$$('[data-pv]').forEach((i) => i.onclick = () => viewPhoto(photos[+i.dataset.pv].data)); }

// ---------- 看診 ----------
async function visitOpen(id) {
  const { esc } = C;
  let v;
  try { v = await C.api('/visits/' + id); } catch (e) { return C.toast(e.message); }
  C.sheet(`
    <div class="sheet-top"><h2>🏥 ${esc(v.hospital || '看診紀錄')}</h2><button class="btn sm plain" id="vo-edit">編輯</button></div>
    <div class="section detail">
      <div class="setting"><div class="k">日期</div><b>${ymdText(v.date)}</b></div>
      ${v.reason ? `<div class="setting"><div class="k">看診原因</div><b>${esc(v.reason)}</b></div>` : ''}
      ${v.cost != null ? `<div class="setting"><div class="k">費用</div><b>${money(v.cost)}</b></div>` : ''}
      ${v.next_visit ? `<div class="setting"><div class="k">下次回診</div><b>${ymdText(v.next_visit)}</b></div>` : ''}
      <div class="setting"><div class="k">記錄者</div><b>${esc(v.nickname || '')}</b></div>
    </div>
    ${v.diagnosis ? `<h3 class="sub-h">診斷／醫囑</h3><div class="section prose">${esc(v.diagnosis)}</div>` : ''}
    ${v.photos.length ? `<h3 class="sub-h">附件</h3>${photoStrip(v.photos)}` : ''}
  `);
  bindStrip(v.photos);
  C.$('#vo-edit').onclick = () => visitForm(v);
}

function visitForm(v) {
  const { esc, state } = C;
  const hospitals = [...new Set((state.health?.visits || []).map((x) => x.hospital).filter(Boolean))];
  C.sheet(`
    <div class="sheet-top"><h2>${v ? '編輯看診紀錄' : '新增看診紀錄'}</h2></div>
    <div class="row"><div class="field"><label>看診日期</label><input class="input" type="date" id="vf-date" value="${v?.date || today()}"></div>
      <div class="field"><label>費用（NT$）</label><input class="input" type="number" inputmode="numeric" min="0" id="vf-cost" value="${v?.cost ?? ''}" placeholder="選填"></div></div>
    <div class="field"><label>醫院</label><input class="input" id="vf-hosp" list="vf-hosps" value="${esc(v?.hospital || '')}" maxlength="40" placeholder="例：幸福動物醫院">
      <datalist id="vf-hosps">${hospitals.map((h) => `<option value="${esc(h)}">`).join('')}</datalist></div>
    <div class="field"><label>看診原因</label><input class="input" id="vf-reason" value="${esc(v?.reason || '')}" maxlength="100" placeholder="例：嘔吐、年度健檢"></div>
    <div class="field"><label>診斷／醫囑</label><textarea class="input" id="vf-diag" rows="4" maxlength="2000" placeholder="醫生說了什麼、要注意什麼">${esc(v?.diagnosis || '')}</textarea></div>
    <div class="field"><label>下次回診日（選填）</label>
      <div class="row"><input class="input" type="date" id="vf-next" value="${v?.next_visit || ''}"><button type="button" class="btn sm plain" style="flex:none" id="vf-nextclr">清除</button></div>
      <div class="hint">填了會在前一天提醒全家</div></div>
    <div class="field"><div class="label">附件照片（藥單、收據、檢驗報告，最多 4 張）</div><div id="vf-photos"></div></div>
    <button class="btn block" id="vf-save">儲存</button>
    ${v ? `<button class="btn block danger" style="margin-top:10px" id="vf-del">刪除這筆紀錄</button>` : ''}
  `);
  const ph = photoField(C.$('#vf-photos'), (v?.photos || []).map((p) => ({ ...p })));
  C.$('#vf-nextclr').onclick = () => { C.$('#vf-next').value = ''; };
  C.$('#vf-save').onclick = async (e) => {
    e.target.disabled = true;
    const body = {
      pet_id: state.petId, date: C.$('#vf-date').value, cost: C.$('#vf-cost').value, hospital: C.$('#vf-hosp').value,
      reason: C.$('#vf-reason').value, diagnosis: C.$('#vf-diag').value, next_visit: C.$('#vf-next').value, photos: ph.get(),
    };
    try {
      if (v) await C.api('/visits/' + v.id, { method: 'PATCH', body });
      else await C.api('/visits', { method: 'POST', body });
      await afterSave('已儲存看診紀錄 🏥');
    } catch (err) { C.toast(err.message); e.target.disabled = false; }
  };
  if (v) C.$('#vf-del').onclick = async () => {
    if (!confirm('確定刪除這筆看診紀錄和附件照片嗎？')) return;
    await C.api('/visits/' + v.id, { method: 'DELETE' });
    await afterSave('已刪除');
  };
}

async function afterSave(msg) {
  await loadHealth();
  await C.refresh();
  C.closeSheet();
  C.toast(msg);
}

// ---------- 疫苗／驅蟲 ----------
function careForm(c, again) {
  const { esc, state } = C;
  const base = c || { kind: 'vaccine', name: '', date_given: today(), next_due: null, remind_days: 7, notes: '' };
  const f = { ...base };
  let interval = '12m';
  if (c?.next_due) {
    const months = Math.round(dayDiff(c.next_due, c.date_given) / 30.4);
    const hit = INTERVALS.find(([k]) => k === months + 'm');
    interval = hit ? hit[0] : 'custom';
  } else if (c) interval = 'none';
  if (again) { f.date_given = today(); f.notes = ''; }
  const KIND_DEFAULT = { vaccine: '12m', deworm: '1m', other: '12m' };
  let ivTouched = !!c;
  let customDate = !again && c?.next_due ? c.next_due : '';

  const calcNext = () => {
    if (interval === 'none') return null;
    if (interval === 'custom') return customDate || null;
    return addMonths(f.date_given, parseInt(interval, 10));
  };
  const draw = () => {
    const next = calcNext();
    C.$('#cf-body').innerHTML = `
      <div class="field"><div class="label">類型</div><div class="seg">${Object.entries(KINDS).map(([k, [ic, l]]) =>
        `<button type="button" data-kind="${k}" class="${f.kind === k ? 'on' : ''}">${ic} ${l}</button>`).join('')}</div></div>
      <div class="field"><label>名稱</label><input class="input" id="cf-name" list="cf-sug" value="${esc(f.name)}" maxlength="40" placeholder="例：${CARE_SUGGEST[f.kind][0]}">
        <datalist id="cf-sug">${CARE_SUGGEST[f.kind].map((s) => `<option value="${s}">`).join('')}</datalist></div>
      <div class="field"><label>這次施打／給藥日期</label><input class="input" type="date" id="cf-date" value="${f.date_given}"></div>
      <div class="field"><div class="label">多久要再一次</div><div class="species">${INTERVALS.map(([k, l]) =>
        `<button type="button" data-iv="${k}" class="${interval === k ? 'on' : ''}">${l}</button>`).join('')}</div>
        ${interval === 'custom' ? `<input class="input" style="margin-top:8px" type="date" id="cf-custom" value="${customDate}">` : ''}
        ${next ? `<div class="hint">下次到期日：<b>${ymdText(next)}</b></div>` : ''}</div>
      ${interval !== 'none' ? `<div class="field"><div class="label">什麼時候提醒</div><div class="species">${REMIND.map(([d, l]) =>
        `<button type="button" data-rd="${d}" class="${f.remind_days === d ? 'on' : ''}">${l}</button>`).join('')}</div>
        <div class="hint">${f.remind_days ? '到期前提醒一次，到期當天再提醒一次' : '到期當天提醒'}</div></div>` : ''}
      <div class="field"><label>備註（選填）</label><input class="input" id="cf-notes" value="${esc(f.notes)}" maxlength="300" placeholder="例：在幸福動物醫院打的、品牌"></div>`;
    C.$$('[data-kind]').forEach((b) => b.onclick = () => {
      read(); f.kind = b.dataset.kind;
      if (!ivTouched) interval = KIND_DEFAULT[f.kind];
      draw();
    });
    C.$$('[data-iv]').forEach((b) => b.onclick = () => { read(); interval = b.dataset.iv; ivTouched = true; draw(); });
    C.$$('[data-rd]').forEach((b) => b.onclick = () => { read(); f.remind_days = +b.dataset.rd; draw(); });
    C.$('#cf-date').onchange = () => { read(); draw(); };
    C.$('#cf-custom')?.addEventListener('change', () => { read(); draw(); });
  };
  const read = () => {
    f.name = C.$('#cf-name').value;
    f.date_given = C.$('#cf-date').value;
    f.notes = C.$('#cf-notes').value;
    if (C.$('#cf-custom')) customDate = C.$('#cf-custom').value;
  };
  C.sheet(`
    <div class="sheet-top"><h2>${again ? `再記一次「${esc(c.name)}」` : c ? '編輯紀錄' : '新增疫苗／驅蟲'}</h2></div>
    <div id="cf-body"></div>
    <button class="btn block" id="cf-save">儲存</button>
    ${c && !again ? `<button class="btn block danger" style="margin-top:10px" id="cf-del">刪除這筆紀錄</button>` : ''}
  `);
  draw();
  C.$('#cf-save').onclick = async (e) => {
    read();
    e.target.disabled = true;
    const body = { ...f, pet_id: state.petId, next_due: calcNext() };
    try {
      if (c && !again) await C.api('/care/' + c.id, { method: 'PATCH', body });
      else await C.api('/care', { method: 'POST', body });
      await afterSave(again ? '記錄好了，下次到期會再提醒 💉' : '已儲存');
    } catch (err) { C.toast(err.message); e.target.disabled = false; }
  };
  C.$('#cf-del')?.addEventListener('click', async () => {
    if (!confirm(`確定刪除 ${ymdText(c.date_given)} 的「${c.name}」紀錄嗎？`)) return;
    await C.api('/care/' + c.id, { method: 'DELETE' });
    await afterSave('已刪除');
  });
}

// ---------- 症狀 ----------
async function symptomOpen(id) {
  const { esc } = C;
  let s;
  try { s = await C.api('/symptoms/' + id); } catch (e) { return C.toast(e.message); }
  const [, sl, color] = SEV.find((x) => x[0] === s.severity) || SEV[0];
  C.sheet(`
    <div class="sheet-top"><h2>📝 ${ymdText(s.at.slice(0, 10))} ${s.at.slice(11)}</h2><button class="btn sm plain" id="so-edit">編輯</button></div>
    <div class="tagrow" style="margin-bottom:12px">${s.tags.map((t) => `<span class="mini-tag lg">${esc(t)}</span>`).join('')}<span class="sev lg" style="--c:${color}">${sl}</span></div>
    ${s.note ? `<div class="section prose">${esc(s.note)}</div>` : ''}
    ${s.photos.length ? photoStrip(s.photos) : ''}
    <p style="color:var(--ink-soft);font-size:14px">✍️ ${esc(s.nickname || '')} 記錄</p>
  `);
  bindStrip(s.photos);
  C.$('#so-edit').onclick = () => symptomForm(s);
}

function symptomForm(s) {
  const { esc, state } = C;
  const n = nowLocal();
  const f = s ? { ...s, date: s.at.slice(0, 10), time: s.at.slice(11) } : { tags: [], severity: 1, note: '', date: n.date, time: n.time };
  const extra = f.tags.filter((t) => !state.data.symptomTags.includes(t));
  const allTags = () => [...state.data.symptomTags, ...extra];
  C.sheet(`
    <div class="sheet-top"><h2>${s ? '編輯症狀' : `記錄 ${esc(C.petById(state.petId)?.name)} 的症狀`}</h2></div>
    <div class="row"><div class="field"><label>日期</label><input class="input" type="date" id="sf-date" value="${f.date}"></div>
      <div class="field"><label>時間</label><input class="input" type="time" id="sf-time" value="${f.time}"></div></div>
    <div class="field"><div class="label">症狀（可複選）</div><div class="species" id="sf-tags"></div>
      <div class="row" style="margin-top:8px"><input class="input" id="sf-newtag" maxlength="12" placeholder="其他症狀…"><button type="button" class="btn sm ghost" style="flex:none" id="sf-addtag">加入</button></div></div>
    <div class="field"><div class="label">嚴重程度</div><div class="seg" id="sf-sev"></div></div>
    <div class="field"><label>描述（選填）</label><textarea class="input" id="sf-note" rows="3" maxlength="1000" placeholder="例：早上吐了兩次，吐出未消化的飼料">${esc(f.note)}</textarea></div>
    <div class="field"><div class="label">照片（選填，最多 4 張）</div><div id="sf-photos"></div></div>
    <button class="btn block" id="sf-save">儲存</button>
    ${s ? `<button class="btn block danger" style="margin-top:10px" id="sf-del">刪除</button>` : ''}
  `);
  const drawTags = () => {
    C.$('#sf-tags').innerHTML = allTags().map((t) => `<button type="button" class="${f.tags.includes(t) ? 'on' : ''}" data-tg="${esc(t)}">${esc(t)}</button>`).join('');
    C.$$('[data-tg]').forEach((b) => b.onclick = () => {
      const t = b.dataset.tg;
      f.tags = f.tags.includes(t) ? f.tags.filter((x) => x !== t) : [...f.tags, t];
      b.classList.toggle('on');
    });
  };
  const drawSev = () => {
    C.$('#sf-sev').innerHTML = SEV.map(([k, l, c]) => `<button type="button" data-sv="${k}" class="${f.severity === k ? 'on' : ''}" style="${f.severity === k ? `color:${c}` : ''}">${l}</button>`).join('');
    C.$$('[data-sv]').forEach((b) => b.onclick = () => { f.severity = +b.dataset.sv; drawSev(); });
  };
  drawTags();
  drawSev();
  C.$('#sf-addtag').onclick = () => {
    const t = C.$('#sf-newtag').value.trim().slice(0, 12);
    if (!t) return;
    if (!allTags().includes(t)) extra.push(t);
    if (!f.tags.includes(t)) f.tags.push(t);
    C.$('#sf-newtag').value = '';
    drawTags();
  };
  const ph = photoField(C.$('#sf-photos'), (s?.photos || []).map((p) => ({ ...p })));
  C.$('#sf-save').onclick = async (e) => {
    e.target.disabled = true;
    const body = { pet_id: state.petId, at: `${C.$('#sf-date').value}T${C.$('#sf-time').value}`, tags: f.tags, severity: f.severity, note: C.$('#sf-note').value, photos: ph.get() };
    try {
      if (s) await C.api('/symptoms/' + s.id, { method: 'PATCH', body });
      else await C.api('/symptoms', { method: 'POST', body });
      await afterSave('已記錄 📝');
    } catch (err) { C.toast(err.message); e.target.disabled = false; }
  };
  C.$('#sf-del')?.addEventListener('click', async () => {
    if (!confirm('確定刪除這筆症狀紀錄嗎？')) return;
    await C.api('/symptoms/' + s.id, { method: 'DELETE' });
    await afterSave('已刪除');
  });
}

export function symptomTagsSheet() {
  const { esc, state } = C;
  let tags = [...state.data.symptomTags];
  const draw = () => {
    C.$('#st-list').innerHTML = tags.map((t, i) => `<span class="chip">${esc(t)}<button type="button" data-rmtag="${i}" aria-label="移除">×</button></span>`).join('');
    C.$$('[data-rmtag]').forEach((b) => b.onclick = () => { tags.splice(+b.dataset.rmtag, 1); draw(); });
  };
  C.sheet(`
    <div class="sheet-top"><h2>常見症狀清單</h2></div>
    <p style="margin-top:0;color:var(--ink-soft);font-size:14px">記錄症狀時會出現這些選項，可以依你家毛孩的狀況調整</p>
    <div class="chips wrap" id="st-list"></div>
    <div class="row" style="margin:12px 0"><input class="input" id="st-new" maxlength="12" placeholder="新增症狀"><button type="button" class="btn sm ghost" style="flex:none" id="st-add">加入</button></div>
    <button class="btn block" id="st-save">儲存</button>
    <button class="btn block plain" style="margin-top:10px" id="st-reset">恢復預設清單</button>
  `);
  draw();
  C.$('#st-add').onclick = () => { const t = C.$('#st-new').value.trim(); if (t && !tags.includes(t)) tags.push(t); C.$('#st-new').value = ''; draw(); };
  const save = async (list) => {
    await C.api('/symptom-tags', { method: 'PATCH', body: { tags: list } });
    await C.refresh();
    C.closeSheet();
    C.toast('已儲存');
  };
  C.$('#st-save').onclick = () => save(tags);
  C.$('#st-reset').onclick = () => save([]);
}

// ---------- 獸醫摘要 ----------
export async function loadSummary() {
  C.state.summary = null;
  try { C.state.summary = await C.api(`/pets/${C.state.petId}/summary?days=${C.state.summaryDays || 30}`); }
  catch (e) { C.toast(e.message); }
}
export function viewSummary() {
  const { esc, state, num } = C;
  const s = state.summary;
  const head = `<div class="top no-print">
      <button class="icon-btn" data-act="pet" data-id="${state.petId}" aria-label="返回">‹</button>
      <div style="flex:1"></div>
      <button class="btn sm" data-act="print">🖨 列印／存 PDF</button></div>
    <div class="seg no-print" style="margin-bottom:14px">${[30, 90, 180].map((d) =>
      `<button data-act="summary-days" data-d="${d}" class="${(state.summaryDays || 30) === d ? 'on' : ''}">最近 ${d} 天</button>`).join('')}</div>`;
  if (!s) return head + `<div class="empty"><div class="big">⏳</div></div>`;

  const schedText = (m) => {
    const t = m.times.join('、');
    if (m.schedule_type === 'weekly') return `每週${m.weekdays.slice().sort().map((d) => C.WEEK[d]).join('、')} ${t}`;
    if (m.schedule_type === 'monthly') return `每月 ${m.monthdays.slice().sort((a, b) => a - b).join('、')} 號 ${t}`;
    return `每天 ${t}`;
  };
  const meds = s.meds.length ? `<table class="sum-table"><thead><tr><th>藥名</th><th>劑量／頻率</th><th>期間</th><th>餵藥達成</th></tr></thead><tbody>
    ${s.meds.map((m) => {
      const pct = m.stats.total ? Math.round((m.stats.given / m.stats.total) * 100) : null;
      return `<tr><td><b>${esc(m.name)}</b><br><small>${esc(m.form)}${m.notes ? '・' + esc(m.notes) : ''}</small></td>
        <td>${num(m.dose)} ${esc(m.unit)}<br><small>${schedText(m)}</small></td>
        <td><small>${ymdText(m.start_date)} 起${m.end_date ? `<br>至 ${ymdText(m.end_date)}` : '<br>長期'}${m.active ? '' : '<br>（已停用）'}</small></td>
        <td>${pct == null ? '—' : `<b>${pct}%</b><br><small>${m.stats.given}/${m.stats.total} 次${m.stats.missed ? `・漏 ${m.stats.missed}` : ''}${m.stats.skipped ? `・略過 ${m.stats.skipped}` : ''}</small>`}</td></tr>`;
    }).join('')}</tbody></table>` : `<p class="sum-none">目前沒有用藥</p>`;

  const doseLog = s.doseLog?.length ? `<table class="sum-table"><thead><tr><th>預定</th><th>用藥</th><th>實際回報</th></tr></thead><tbody>
    ${s.doseLog.map((d) => `<tr><td>${esc(d.slot.replace('T', ' '))}</td><td>${esc(d.name)}<br>
      <small>${d.status === 'given' ? `已給 ${num(d.amount)} ${esc(d.unit)}` : '已略過'}</small></td>
      <td>${d.done_at ? new Date(d.done_at).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }) : '—'}
      <br><small>${esc(d.nickname || '家人')}${d.note ? '・' + esc(d.note) : ''}</small></td></tr>`).join('')}</tbody></table>`
    : '<p class="sum-none">這段期間沒有給藥回報</p>';

  const care = s.care.length ? `<table class="sum-table"><thead><tr><th>項目</th><th>上次</th><th>下次到期</th></tr></thead><tbody>
    ${s.care.map((c) => {
      const days = c.next_due ? dayDiff(c.next_due, s.generated) : null;
      return `<tr><td>${(KINDS[c.kind] || KINDS.other)[0]} ${esc(c.name)}</td><td>${ymdText(c.date_given)}</td>
        <td>${c.next_due ? `${ymdText(c.next_due)}${days < 0 ? ` <b class="red">（已過期）</b>` : ''}` : '—'}</td></tr>`;
    }).join('')}</tbody></table>` : `<p class="sum-none">沒有紀錄</p>`;

  const counts = {};
  s.symptoms.forEach((x) => x.tags.forEach((t) => { counts[t] = (counts[t] || 0) + 1; }));
  const symptoms = s.symptoms.length ? `
    <p class="sum-line">共 ${s.symptoms.length} 筆：${Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([t, n]) => `${esc(t)} ${n} 次`).join('、')}</p>
    <table class="sum-table"><thead><tr><th>時間</th><th>症狀</th><th>程度</th><th>描述</th></tr></thead><tbody>
    ${s.symptoms.map((x) => `<tr><td><small>${md(x.at.slice(0, 10))} ${x.at.slice(11)}</small></td><td>${x.tags.map(esc).join('、')}</td>
      <td>${(SEV.find((v) => v[0] === x.severity) || SEV[0])[1]}</td><td><small>${esc(x.note)}</small></td></tr>`).join('')}</tbody></table>`
    : `<p class="sum-none">這段期間沒有症狀紀錄</p>`;

  const visits = s.visits.length ? `${s.visits_in_range ? '' : `<p class="sum-line">這段期間沒有看診，以下是最近的紀錄：</p>`}
    <table class="sum-table"><thead><tr><th>日期</th><th>醫院／原因</th><th>診斷／醫囑</th></tr></thead><tbody>
    ${s.visits.map((v) => `<tr><td>${ymdText(v.date)}</td><td>${esc(v.hospital)}${v.reason ? `<br><small>${esc(v.reason)}</small>` : ''}</td><td><small>${esc(v.diagnosis)}</small></td></tr>`).join('')}</tbody></table>`
    : `<p class="sum-none">沒有看診紀錄</p>`;

  return head + `<article class="summary">
    <header class="sum-head">
      ${s.pet.photo ? `<img src="${s.pet.photo}" alt="">` : `<div class="avatar">${C.speciesEmoji(s.pet.species)}</div>`}
      <div><h1>${esc(s.pet.name)} 的健康摘要</h1>
      <div class="sum-meta">${esc(s.pet.species)}・${esc(s.household)}・資料期間 ${ymdText(s.from)} – ${ymdText(s.generated)}</div></div>
    </header>
    <section><h2>💊 目前用藥</h2>${meds}</section>
    <section><h2>實際給藥與略過紀錄</h2>${doseLog}</section>
    <section><h2>💉 疫苗／驅蟲</h2>${care}</section>
    <section><h2>📝 症狀紀錄</h2>${symptoms}</section>
    <section><h2>🏥 看診紀錄</h2>${visits}</section>
    <footer class="sum-foot">由「毛孩照護網」產生於 ${ymdText(s.generated)}</footer>
  </article>`;
}

// ---------- 事件 ----------
export const healthActions = {
  async 'pet-tab'({ t }) {
    C.state.petTab = t;
    C.render();
    if (t === 'life') { await C.loadLife(); C.render(); }
    else if (!C.state.health) { await loadHealth(); C.render(); }
  },
  'visit-new'() { visitForm(null); },
  'visit-open'({ id }) { visitOpen(id); },
  'care-new'() { careForm(null); },
  'care-edit'({ id }) { careForm(C.state.health.care.find((c) => c.id === id)); },
  'care-again'({ id }) { careForm(C.state.health.care.find((c) => c.id === id), true); },
  'sym-new'() { symptomForm(null); },
  'sym-open'({ id }) { symptomOpen(id); },
  'symptom-tags'() { symptomTagsSheet(); },
  async summary() { C.state.view = 'summary'; C.render(); scrollTo(0, 0); await loadSummary(); C.render(); },
  async 'summary-days'({ d }) { C.state.summaryDays = +d; C.render(); await loadSummary(); C.render(); },
  print() { window.print(); },
};
