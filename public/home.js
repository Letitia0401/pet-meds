// 首頁：今日待辦（餵藥＋自訂待辦）、毛孩狀態卡、快要到的事、今日小建議
import { ageText, stageOf } from '/life.js';

let C;
export function install(ctx) { C = ctx; }

const md = (d) => `${+d.slice(5, 7)}/${+d.slice(8, 10)}`;
const dayDiff = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 86400000);
const WEEK = ['日', '一', '二', '三', '四', '五', '六'];

export async function loadTodos() {
  try { C.state.todos = await C.api('/todos?date=' + C.state.date); } catch (e) { C.toast(e.message); }
}

// ---------- 毛孩狀態卡 ----------
export function petCards() {
  const { esc, state } = C;
  const pets = state.data.pets;
  if (!pets.length) return '';
  const st = state.data.petStats || {};
  return `<h3 class="home-h">🐾 毛孩狀態</h3><div class="pet-strip">${pets.map((p) => {
    if (p.passed_on) return `<button class="pet-stat angel" data-act="pet" data-id="${p.id}" data-tab="love">
      <div class="ps-top">${C.avatar(p, 'sm')}<div><b>🕊️ ${esc(p.name)}</b><small>小天使</small></div></div>
      <small>一直都在我們心裡・點一盞燈 🕯️</small></button>`;
    const s = st[p.id] || {};
    const age = p.birth ? ageText(p.birth, state.data.today) : '';
    const goal = p.walk_goal_km;
    const km = s.week_km || 0;
    const walkLine = goal ? `<div class="ps-bar"><i style="width:${Math.min(100, km / goal * 100)}%"></i></div><small>本週散步 ${km} / ${goal} 公里</small>`
      : km ? `<small>本週散步 ${km} 公里</small>` : `<small>本週還沒散步</small>`;
    const sym = s.sym14 ? `<small class="ps-warn">14 天內有 ${s.sym14} 次症狀紀錄</small>` : `<small class="ps-ok">最近沒有症狀 👍</small>`;
    return `<button class="pet-stat" data-act="pet" data-id="${p.id}">
      <div class="ps-top">${C.avatar(p, 'sm')}<div><b>${esc(p.name)}</b><small>${[age, p.kg ? p.kg + ' 公斤' : ''].filter(Boolean).join('・') || esc(p.species || '')}</small></div></div>
      ${walkLine}${sym}</button>`;
  }).join('')}</div>`;
}

// ---------- 快要到的事 ----------
export function upcoming(alertHtml, lowStockHtml) {
  const { esc, state } = C;
  const today = state.data.today;
  const ups = (state.todos?.upcoming || []).map((t) => {
    const pet = t.pet_id ? C.petById(t.pet_id) : null;
    const d = dayDiff(t.date, today);
    return `<div class="banner info">${esc(t.emoji)} <div>${pet ? `<b>${esc(pet.name)}</b> ` : ''}${esc(t.title)}・${d === 1 ? '明天' : `${md(t.date)}（${d} 天後）`}</div>
      <button class="btn sm" data-act="todo-edit" data-id="${t.todo_id}">查看</button></div>`;
  }).join('');
  const all = alertHtml + lowStockHtml + ups;
  return all ? `<h3 class="home-h">📅 快要到的事</h3>${all}` : '';
}

// ---------- 今日小建議（依毛孩種類和年齡輪流） ----------
const TIPS = {
  common: [
    '每天固定時間餵飯，腸胃比較穩定，也比較容易發現食慾變化。',
    '每個月摸摸看身體有沒有新的腫塊，早發現早處理。',
    '水碗每天換水、每週刷洗一次，細菌才不會滋生。',
    '天氣熱時避開中午出門，地面溫度可能燙傷肉球。',
    '記得每月固定點體外驅蟲，跳蚤和壁蝨會傳染疾病。',
    '刷牙可以預防牙周病，從每週 2～3 次開始慢慢習慣。',
    '量體重可以抱著一起站上體重計，再扣掉自己的重量。',
    '家裡的巧克力、葡萄、洋蔥、木糖醇都要收好，誤食很危險。',
  ],
  狗狗: [
    '散步時讓狗狗多聞聞，嗅聞是很好的腦力活動，比走得遠更累。',
    '牽繩散步時，可以帶水和便袋，炎熱天氣少走柏油路。',
    '每天 10 分鐘的小訓練（坐下、等待），能增加互動和安全感。',
    '指甲走路有喀喀聲，就該修剪了。',
  ],
  貓咪: [
    '貓咪一天至少玩 2 次、每次 10～15 分鐘的逗貓棒，可以減少壓力。',
    '貓砂盆數量最好是「貓咪數量＋1」，並保持乾淨。',
    '貓咪喝水少，可以多放幾個水碗，或用流動飲水機。',
    '注意尿團大小和次數，突然變多或變少都要留意。',
  ],
  幼年: ['幼年期要按時打完基礎疫苗，社會化練習也很重要。', '幼年毛孩長得快，記得每 2～4 週量一次體重。'],
  老年: ['老年毛孩建議每半年做一次健康檢查。', '老年毛孩關節比較弱，可以在家裡鋪止滑墊。', '老年毛孩散步可以少量多次，觀察有沒有喘或不想走。'],
};
export function dailyTip() {
  const { esc, state } = C;
  const pets = state.data.pets;
  const day = Math.floor(Date.parse(state.data.today) / 86400000);
  const alive = pets.filter((p) => !p.passed_on);
  const pet = alive.length ? alive[day % alive.length] : null;
  let pool = [...TIPS.common];
  if (pet) {
    if (TIPS[pet.species]) pool = pool.concat(TIPS[pet.species], TIPS[pet.species]);
    const stage = stageOf(pet, state.data.today);
    if (stage && TIPS[stage]) pool = pool.concat(TIPS[stage], TIPS[stage]);
  }
  const tip = pool[day % pool.length];
  return `<h3 class="home-h">💡 今日小建議</h3><div class="tip-card">${pet ? C.avatar(pet, 'sm') : '<span class="tip-ic">🐾</span>'}
    <div>${pet ? `<b>給${esc(pet.name)}：</b>` : ''}${esc(tip)}</div></div>`;
}

// ---------- 待辦表單 ----------
const EMOJIS = ['🦮', '🛒', '🥫', '🍚', '🧻', '🛁', '✂️', '💧', '🧹', '🦷', '💊', '📝'];
const IDEAS = [['🦮', '帶去散步'], ['🛒', '買乾糧'], ['🥫', '買罐罐'], ['🧻', '買貓砂'], ['💧', '換水'], ['🛁', '洗澡'], ['✂️', '剪指甲'], ['🦷', '刷牙']];
export function todoForm(todo) {
  const { esc, state } = C;
  const pets = state.data.pets;
  const t = todo ? { ...todo, times: [...todo.times], weekdays: [...todo.weekdays] }
    : { title: '', emoji: '📝', pet_id: '', repeat: 'none', times: [], weekdays: [], monthday: +state.data.today.slice(8, 10), date: state.date };
  const draw = () => {
    C.sheet(`
      <div class="sheet-top"><h2>${todo ? '編輯待辦' : '新增待辦'}</h2></div>
      ${todo ? '' : `<div class="chips" style="margin-bottom:6px">${IDEAS.map(([e, n]) => `<button type="button" class="chip" data-idea="${n}" data-e="${e}">${e} ${n}</button>`).join('')}</div>`}
      <div class="field"><label>要做什麼</label><input class="input" id="tf-title" maxlength="40" value="${esc(t.title)}" placeholder="例：買乾糧、帶豆豆散步"></div>
      <div class="field"><div class="label">圖示</div><div class="emoji-row">${EMOJIS.map((e) => `<button type="button" class="${t.emoji === e ? 'on' : ''}" data-em="${e}">${e}</button>`).join('')}</div></div>
      ${pets.length ? `<div class="field"><div class="label">給誰</div><div class="species">
        <button type="button" data-tp="" class="${!t.pet_id ? 'on' : ''}">🏠 全家</button>
        ${pets.map((p) => `<button type="button" data-tp="${p.id}" class="${t.pet_id === p.id ? 'on' : ''}">${C.speciesEmoji(p.species)} ${esc(p.name)}</button>`).join('')}</div></div>` : ''}
      <div class="field"><div class="label">多久一次</div><div class="seg">${[['none', '一次'], ['daily', '每天'], ['weekly', '每週'], ['monthly', '每月']].map(([k, l]) =>
        `<button type="button" data-rp="${k}" class="${t.repeat === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      ${t.repeat === 'none' ? `<div class="field"><label>哪一天</label><input class="input" type="date" id="tf-date" value="${t.date}"></div>` : ''}
      ${t.repeat === 'weekly' ? `<div class="field"><div class="label">星期幾</div><div class="daychips">${WEEK.map((w, i) =>
        `<button type="button" data-wd="${i}" class="${t.weekdays.includes(i) ? 'on' : ''}">${w}</button>`).join('')}</div></div>` : ''}
      ${t.repeat === 'monthly' ? `<div class="field"><label>每月幾號</label><input class="input" type="number" min="1" max="31" inputmode="numeric" id="tf-mday" value="${t.monthday || 1}"></div>` : ''}
      <div class="field"><div class="label">時間（選填，不填就是整天）</div><div class="times">
        ${t.times.map((x, i) => `<div class="time-chip"><input type="time" value="${x}" data-ti="${i}"><button type="button" data-rmt="${i}" aria-label="刪除">×</button></div>`).join('')}
        ${t.repeat === 'none' && t.times.length ? '' : `<button type="button" class="btn sm plain" id="tf-addt">＋ 加時間</button>`}</div></div>
      <button class="btn block" id="tf-save">儲存</button>
      ${todo ? `<button class="btn block danger" style="margin-top:10px" id="tf-del">刪除這個待辦</button>` : ''}
    `);
    const read = () => {
      t.title = C.$('#tf-title').value;
      if (C.$('#tf-date')) t.date = C.$('#tf-date').value;
      if (C.$('#tf-mday')) t.monthday = +C.$('#tf-mday').value;
      t.times = C.$$('[data-ti]').map((el) => el.value).filter(Boolean);
    };
    C.$$('[data-idea]').forEach((b) => b.onclick = () => { read(); t.title = b.dataset.idea; t.emoji = b.dataset.e; draw(); });
    C.$$('[data-em]').forEach((b) => b.onclick = () => { read(); t.emoji = b.dataset.em; draw(); });
    C.$$('[data-tp]').forEach((b) => b.onclick = () => { read(); t.pet_id = b.dataset.tp; draw(); });
    C.$$('[data-rp]').forEach((b) => b.onclick = () => { read(); t.repeat = b.dataset.rp; if (t.repeat === 'none') t.times = t.times.slice(0, 1); draw(); });
    C.$$('[data-wd]').forEach((b) => b.onclick = () => {
      read(); const d = +b.dataset.wd;
      t.weekdays = t.weekdays.includes(d) ? t.weekdays.filter((x) => x !== d) : [...t.weekdays, d]; draw();
    });
    C.$$('[data-rmt]').forEach((b) => b.onclick = () => { read(); t.times.splice(+b.dataset.rmt, 1); draw(); });
    C.$('#tf-addt')?.addEventListener('click', () => { read(); t.times.push(t.times.length ? '18:00' : '08:00'); draw(); });
    C.$('#tf-save').onclick = async (e) => {
      read();
      e.target.disabled = true;
      const body = { ...t, pet_id: t.pet_id || null };
      try {
        if (todo) await C.api('/todos/' + todo.id, { method: 'PATCH', body });
        else await C.api('/todos', { method: 'POST', body });
        C.closeSheet();
        await C.refresh();
        C.toast(todo ? '已儲存' : '加到待辦了 ✓');
      } catch (err) { C.toast(err.message); e.target.disabled = false; }
    };
    C.$('#tf-del')?.addEventListener('click', async () => {
      if (!await askConfirm(`確定刪除「${todo.title}」嗎？${todo.repeat !== 'none' ? '之後都不會再出現。' : ''}`)) return;
      await C.api('/todos/' + todo.id, { method: 'DELETE' });
      C.closeSheet();
      await C.refresh();
      C.toast('已刪除');
    });
  };
  draw();
}

export function repeatText(t) {
  if (t.repeat === 'daily') return '每天';
  if (t.repeat === 'weekly') return '每週' + t.weekdays.slice().sort().map((d) => WEEK[d]).join('、');
  if (t.repeat === 'monthly') return `每月 ${t.monthday} 號`;
  return '';
}
