// 與寶貝互動：摸摸、零食、丟球、回憶相簿、寫給寶貝的話；寶貝離開後的「小天使」紀念模式
let C;
export function install(ctx) { C = ctx; }

const md = (d) => `${d.slice(0, 4)}/${+d.slice(5, 7)}/${+d.slice(8, 10)}`;
const dayDiff = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 86400000);
const pick = (list) => list[Math.floor(Math.random() * list.length)];
export const isAngel = (p) => !!p?.passed_on;

export async function loadMemories() {
  const id = C.state.petId;
  try {
    const d = await C.api(`/pets/${id}/memories`);
    if (C.state.petId === id) C.state.mem = d;
  } catch (e) { C.toast(e.message); }
}

// ---------- 互動台詞 ----------
const LINES = {
  pat: ['{n}瞇起眼睛，蹭了蹭你的手', '{n}翻肚肚，要你再摸一下', '{n}舒服到發出呼嚕呼嚕的聲音', '{n}把頭靠過來，好喜歡你'],
  treat: ['{n}開心地咔滋咔滋', '{n}一口吃掉，眼睛發亮看著你', '{n}坐得好端正，再一個好不好？'],
  ball: ['{n}衝出去把球叼回來了！', '{n}追著球跑了一圈，尾巴搖不停', '{n}接到了！好厲害'],
  angelPat: ['{n}一定感覺得到你的想念', '摸摸{n}，牠在那邊也很好', '{n}還是最喜歡你摸牠的頭'],
  candle: ['你為{n}點了一盞燈，願牠在那邊也溫暖', '燭光亮著，{n}找得到回家的路'],
  flower: ['送一朵花給{n}，謝謝你來到我們家', '{n}最漂亮了，這朵花給你'],
};
const line = (k, p) => pick(LINES[k]).replaceAll('{n}', p.name);

// ---------- 分頁畫面 ----------
export function loveTab(p) {
  const { esc, state } = C;
  const M = state.mem;
  if (!M) return `<div class="empty"><div class="big">⏳</div></div>`;
  const angel = isAngel(p);
  const L = M.love;
  const photo = p.photo ? `<img src="${esc(p.photo)}" alt="${esc(p.name)}">` : `<span>${C.speciesEmoji(p.species)}</span>`;
  let head;
  if (angel) {
    const from = p.home_date || p.birth;
    const days = from ? dayDiff(p.passed_on, from) : null;
    const who = M.tributes.map((t) => `${esc(t.nickname || '家人')}${t.kind === 'candle' ? '點了燈' : '獻了花'}`).join('、');
    head = `
      <div class="stage angel" id="stage">
        <div class="halo"></div><i class="star s1">✦</i><i class="star s2">✧</i><i class="star s3">✦</i>
        <button class="stage-photo" data-act="love" data-k="pat" aria-label="摸摸${esc(p.name)}">${photo}</button>
        <div class="stage-say" id="stage-say">點照片摸摸${esc(p.name)}</div>
      </div>
      <div class="angel-title">🕊️ 小天使 ${esc(p.name)}</div>
      <div class="angel-sub">${days != null && days > 0 ? `陪伴我們 ${days.toLocaleString()} 天・` : ''}${md(p.passed_on)} 去當小天使了</div>
      <div class="love-btns">
        <button class="love-btn" data-act="love" data-k="candle">🕯️<span>點一盞燈</span></button>
        <button class="love-btn" data-act="love" data-k="flower">🌷<span>獻一朵花</span></button>
        <button class="love-btn" data-act="love" data-k="pat">🤚<span>摸摸頭</span></button>
      </div>
      <div class="love-count">${who ? `今天 ${who}` : '今天還沒有人點燈'}・累積 ${L.candle.total} 盞燈、${L.flower.total} 朵花</div>
      <button class="btn block ar-cta" data-act="ar-open">✨ AR：讓${esc(p.name)}出現在眼前</button>`;
  } else {
    const todayN = L.pat.today + L.treat.today + L.ball.today;
    const total = L.pat.total + L.treat.total + L.ball.total;
    head = `
      <div class="stage" id="stage">
        <button class="stage-photo" data-act="love" data-k="pat" aria-label="摸摸${esc(p.name)}">${photo}</button>
        <div class="stage-say" id="stage-say">點照片摸摸${esc(p.name)}</div>
      </div>
      <div class="love-btns">
        <button class="love-btn" data-act="love" data-k="pat">🤚<span>摸摸頭</span></button>
        <button class="love-btn" data-act="love" data-k="treat">🦴<span>給零食</span></button>
        <button class="love-btn" data-act="love" data-k="ball">🎾<span>丟球</span></button>
      </div>
      <div class="love-count" id="love-count">今天全家互動 ${todayN} 次・累積 ${total.toLocaleString()} 次愛 💕</div>
      <button class="btn block ar-cta" data-act="ar-open">✨ AR：讓${esc(p.name)}出現在眼前</button>`;
  }

  const photos = M.photos;
  const letters = M.letters;
  return `${head}
    <h3 class="sub-h">📷 回憶相簿</h3>
    <div class="album">
      <label class="album-add">＋<span>加照片</span><input type="file" accept="image/*" multiple id="album-file" hidden></label>
      ${photos.map((ph) => `<button class="album-item" data-act="photo-open" data-id="${ph.id}"><img src="${esc(ph.thumb)}" alt="${esc(ph.caption || ph.date)}"></button>`).join('')}
    </div>
    ${photos.length ? '' : `<p class="hint-line">把和${esc(p.name)}的照片放進來，全家都看得到</p>`}

    <h3 class="sub-h">💌 寫給${esc(p.name)}的話</h3>
    <div class="section letter-box">
      <textarea class="input" id="letter-q" rows="2" maxlength="1000" placeholder="${angel ? `想對${esc(p.name)}說的話…` : `今天想跟${esc(p.name)}說什麼？`}"></textarea>
      <button class="btn sm" data-act="letter-send" style="margin-top:8px">寫下來</button>
    </div>
    ${letters.map((l) => `<div class="letter">
      <div class="letter-body">${esc(l.body).replace(/\n/g, '<br>')}</div>
      <div class="letter-meta">— ${esc(l.nickname || '家人')}・${md(l.created_at.slice(0, 10))}
        ${l.member_id === state.memberId ? `<button class="x" data-act="letter-del" data-id="${l.id}" aria-label="刪除">×</button>` : ''}</div>
    </div>`).join('')}

    <div class="angel-switch">
      ${angel ? `<button class="link-btn" data-act="angel-off">取消紀念模式</button>`
        : `<button class="link-btn quiet" data-act="angel-on">${esc(p.name)}離開了嗎？</button>`}
    </div>`;
}

// ---------- 互動動畫 ----------
const pending = {}; // kind → 還沒送出的次數
let flushTimer = null;
function queue(kind) {
  pending[kind] = (pending[kind] || 0) + 1;
  clearTimeout(flushTimer);
  flushTimer = setTimeout(flush, 1200);
}
async function flush() {
  const id = C.state.petId;
  const kinds = Object.keys(pending);
  for (const k of kinds) {
    const n = pending[k];
    delete pending[k];
    try { await C.api(`/pets/${id}/love`, { method: 'POST', body: { kind: k, n } }); } catch {}
  }
}
function float(stage, emoji, cls) {
  const el = document.createElement('i');
  el.className = 'fx ' + (cls || 'heart');
  el.textContent = emoji;
  el.style.left = 30 + Math.random() * 40 + '%';
  el.style.setProperty('--dx', (Math.random() * 60 - 30).toFixed(0) + 'px');
  stage.appendChild(el);
  setTimeout(() => el.remove(), 1600);
}
function say(text) {
  const s = C.$('#stage-say');
  if (!s) return;
  s.textContent = text;
  s.classList.remove('show'); void s.offsetWidth; s.classList.add('show');
}
function animate(kind, p) {
  const stage = C.$('#stage');
  const ph = stage?.querySelector('.stage-photo');
  if (!stage || !ph) return;
  const cls = { pat: 'wiggle', treat: 'nom', ball: 'hop', candle: 'glow', flower: 'glow' }[kind];
  ph.classList.remove('wiggle', 'nom', 'hop', 'glow'); void ph.offsetWidth; ph.classList.add(cls);
  if (kind === 'pat') for (let i = 0; i < 3; i++) setTimeout(() => float(stage, isAngel(p) ? '🤍' : pick(['💕', '💗', '💖'])), i * 120);
  if (kind === 'treat') float(stage, '🦴', 'toss');
  if (kind === 'ball') float(stage, '🎾', 'bounce');
  if (kind === 'candle') { float(stage, '🕯️', 'rise'); for (let i = 0; i < 4; i++) setTimeout(() => float(stage, '✨', 'heart'), i * 150); }
  if (kind === 'flower') for (let i = 0; i < 5; i++) setTimeout(() => float(stage, pick(['🌷', '🌸', '🌼']), 'fall'), i * 140);
  say(line(isAngel(p) && kind === 'pat' ? 'angelPat' : kind, p));
  navigator.vibrate?.(15);
}

// ---------- 相簿 ----------
function resize(file, max, quality) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const sc = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const cv = document.createElement('canvas');
      cv.width = Math.round(img.naturalWidth * sc); cv.height = Math.round(img.naturalHeight * sc);
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      URL.revokeObjectURL(url);
      let q = quality, out = cv.toDataURL('image/jpeg', q);
      while (out.length > (max > 400 ? 590000 : 58000) && q > 0.35) { q -= 0.1; out = cv.toDataURL('image/jpeg', q); }
      resolve(out);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('這張照片讀不出來，換一張試試')); };
    img.src = url;
  });
}
function square(file, S) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      const cv = document.createElement('canvas');
      cv.width = cv.height = S;
      cv.getContext('2d').drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, S, S);
      URL.revokeObjectURL(url);
      resolve(cv.toDataURL('image/jpeg', 0.75));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('這張照片讀不出來，換一張試試')); };
    img.src = url;
  });
}
const fileDay = (f) => new Date((f.lastModified || Date.now()) + 8 * 3600e3).toISOString().slice(0, 10);

async function addPhotos(files) {
  const id = C.state.petId;
  if (files.length === 1) return photoForm(files[0]);
  C.toast(`上傳 ${files.length} 張照片中…`);
  let ok = 0;
  for (const f of files) {
    try {
      const [thumb, data] = await Promise.all([square(f, 240), resize(f, 1100, 0.8)]);
      await C.api(`/pets/${id}/photos`, { method: 'POST', body: { thumb, data, date: fileDay(f), caption: '' } });
      ok++;
    } catch (e) { C.toast(e.message); }
  }
  await loadMemories(); C.render();
  C.toast(`加了 ${ok} 張照片 📷`);
}
function photoForm(file) {
  const { esc } = C;
  const p = C.petById(C.state.petId);
  const preview = URL.createObjectURL(file);
  C.sheet(`
    <div class="sheet-top"><h2>加到${esc(p.name)}的相簿</h2></div>
    <img class="photo-preview" src="${preview}" alt="">
    <div class="field"><label>想寫一句話嗎？</label><input class="input" id="ph-cap" maxlength="120" placeholder="例：第一次去海邊"></div>
    <div class="field"><label>日期</label><input class="input" type="date" id="ph-date" value="${fileDay(file)}"></div>
    <button class="btn block" id="ph-save">放進相簿</button>`);
  C.$('#ph-save').onclick = async (e) => {
    e.target.disabled = true; e.target.textContent = '上傳中…';
    try {
      const [thumb, data] = await Promise.all([square(file, 240), resize(file, 1100, 0.8)]);
      await C.api(`/pets/${p.id}/photos`, { method: 'POST', body: { thumb, data, caption: C.$('#ph-cap').value, date: C.$('#ph-date').value } });
      URL.revokeObjectURL(preview);
      C.closeSheet(); await loadMemories(); C.render(); C.toast('放進相簿了 📷');
    } catch (err) { C.toast(err.message); e.target.disabled = false; e.target.textContent = '放進相簿'; }
  };
}
async function photoOpen(id) {
  const { esc } = C;
  const ph = C.state.mem.photos.find((x) => x.id === id);
  if (!ph) return;
  C.sheet(`
    <div class="photo-full"><img id="ph-big" src="${esc(ph.thumb)}" alt=""></div>
    ${ph.caption ? `<p class="photo-cap">${esc(ph.caption)}</p>` : ''}
    <p class="hint-line" style="text-align:center">${md(ph.date)}・${esc(ph.nickname || '家人')} 放的</p>
    <button class="btn block plain danger-text" id="ph-del">刪除這張照片</button>`);
  try { const r = await C.api('/photos/' + id); const el = C.$('#ph-big'); if (el) el.src = r.data; } catch {}
  C.$('#ph-del')?.addEventListener('click', async () => {
    if (!await askConfirm('確定刪除這張照片嗎？刪除後找不回來。')) return;
    await C.api('/photos/' + id, { method: 'DELETE' });
    C.closeSheet(); await loadMemories(); C.render(); C.toast('已刪除');
  });
}
document.addEventListener('change', (e) => {
  if (e.target.id === 'album-file' && e.target.files?.length) { const fs = [...e.target.files]; e.target.value = ''; addPhotos(fs); }
});

// ---------- 小天使 ----------
function angelForm(p) {
  const { esc } = C;
  C.sheet(`
    <div class="sheet-top"><h2>🕊️ 讓${esc(p.name)}成為小天使</h2></div>
    <p class="angel-note">很遺憾${esc(p.name)}離開了。謝謝你們這麼用心照顧牠。<br><br>
      設定之後：<br>・${esc(p.name)}的用藥、待辦、疫苗提醒都會停止，不會再跳出來<br>・所有照片、紀錄、寫給牠的話都會保留<br>・家人可以為牠點燈、獻花，在生日和紀念日看看牠<br>・之後隨時可以取消</p>
    <div class="field"><label>離開的日子</label><input class="input" type="date" id="ag-date" value="${C.state.data.today}" max="${C.state.data.today}"></div>
    <button class="btn block" id="ag-save">確定</button>
    <button class="btn block plain" style="margin-top:8px" data-act="sheet-close">再想想</button>`);
  C.$('#ag-save').onclick = async () => {
    try {
      await C.api(`/pets/${p.id}/passed`, { method: 'POST', body: { date: C.$('#ag-date').value } });
      C.closeSheet(); await C.refresh(); await loadMemories(); C.render();
    } catch (e) { C.toast(e.message); }
  };
}

export const loveActions = {
  love({ k }) {
    const p = C.petById(C.state.petId);
    if (!p) return;
    const M = C.state.mem;
    if ((k === 'candle' || k === 'flower') && M) {
      const me = C.state.data.me?.nickname;
      if (M.tributes.some((t) => t.kind === k && t.nickname === me)) { animate(k, p); return C.toast(k === 'candle' ? '今天已經為牠點過燈了，牠知道的 🤍' : '今天已經獻過花了 🤍'); }
      M.tributes.push({ kind: k, nickname: me });
      M.love[k].total++; M.love[k].today++;
      animate(k, p);
      queue(k);
      setTimeout(() => C.render(), 1600);
      return;
    }
    if (M?.love[k]) { M.love[k].total++; M.love[k].today++; }
    animate(k, p);
    queue(k);
    const cnt = C.$('#love-count');
    if (cnt && M) {
      const L = M.love;
      cnt.textContent = `今天全家互動 ${L.pat.today + L.treat.today + L.ball.today} 次・累積 ${(L.pat.total + L.treat.total + L.ball.total).toLocaleString()} 次愛 💕`;
    }
  },
  'photo-open'({ id }) { photoOpen(id); },
  async 'letter-send'() {
    const el = C.$('#letter-q');
    const body = el.value.trim();
    if (!body) return el.focus();
    try {
      await C.api(`/pets/${C.state.petId}/letters`, { method: 'POST', body: { body } });
      await loadMemories(); C.render(); C.toast('寫下來了 💌');
    } catch (e) { C.toast(e.message); }
  },
  async 'letter-del'({ id }) {
    if (!await askConfirm('刪除這段話嗎？')) return;
    await C.api('/letters/' + id, { method: 'DELETE' });
    await loadMemories(); C.render();
  },
  'angel-on'() { angelForm(C.petById(C.state.petId)); },
  async 'angel-off'() {
    const p = C.petById(C.state.petId);
    if (!await askConfirm(`取消${p.name}的紀念模式？用藥和待辦提醒會恢復。`, { ok: "取消紀念模式", cancel: "先不要" })) return;
    await C.api(`/pets/${p.id}/passed`, { method: 'POST', body: { date: null } });
    await C.refresh(); await loadMemories(); C.render();
  },
  'sheet-close'() { C.closeSheet(); },
};

// ---------- 首頁：紀念日溫柔提醒 ----------
export function anniversaryCards() {
  const { esc, state } = C;
  const today = state.data.today, mmdd = today.slice(5);
  const out = [];
  for (const p of state.data.pets) {
    const yrs = (d) => Number(today.slice(0, 4)) - Number(d.slice(0, 4));
    if (p.passed_on && p.passed_on.slice(5) === mmdd && yrs(p.passed_on) > 0) out.push([p, `${p.name}去當小天使 ${yrs(p.passed_on)} 年了，我們一直想念你`, '🕊️']);
    else if (p.birth && p.birth.slice(5) === mmdd && yrs(p.birth) > 0) out.push([p, isAngel(p) ? `今天是${p.name}的生日，在那邊也要快樂` : `今天是${p.name}的 ${yrs(p.birth)} 歲生日！`, '🎂']);
    else if (p.home_date && p.home_date.slice(5) === mmdd && yrs(p.home_date) > 0) out.push([p, `${p.name}來到我們家 ${yrs(p.home_date)} 週年了`, '🏡']);
  }
  return out.map(([p, text, ic]) => `<button class="anniv ${isAngel(p) ? 'angel' : ''}" data-act="pet" data-id="${p.id}" data-tab="love">
    ${C.avatar(p)}<div><b>${ic} ${esc(text)}</b><span>去看看${esc(p.name)}・${isAngel(p) ? '點一盞燈' : '摸摸牠'}</span></div></button>`).join('');
}
