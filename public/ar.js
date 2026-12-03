// AR：打開手機鏡頭，讓寶貝（去背貼紙）出現在眼前；可以拖、縮放、點牠互動，和牠拍合照
// 去背在手機上進行（Google MediaPipe 互動式分割模型），照片不會傳到外部服務
let C;
export function install(ctx) { C = ctx; }

const MP = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
const MODEL = 'https://storage.googleapis.com/mediapipe-models/interactive_segmenter/magic_touch/float32/1/magic_touch.tflite';
let segmenterP = null;
function getSegmenter() {
  segmenterP ??= (async () => {
    const { FilesetResolver, InteractiveSegmenter } = await import(`${MP}/vision_bundle.mjs`);
    const vision = await FilesetResolver.forVisionTasks(`${MP}/wasm`);
    return InteractiveSegmenter.createFromOptions(vision, {
      baseOptions: { modelAssetPath: MODEL, delegate: 'CPU' },
      outputConfidenceMasks: true, outputCategoryMask: false,
    });
  })().catch((e) => { segmenterP = null; throw e; });
  return segmenterP;
}

const loadImg = (src) => new Promise((resolve, reject) => {
  const im = new Image();
  im.onload = () => resolve(im);
  im.onerror = () => reject(new Error('照片讀不出來，換一張試試'));
  im.src = src;
});
/** 把照片縮到最長邊 max，畫到 canvas */
function toCanvas(im, max) {
  const sc = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight));
  const cv = document.createElement('canvas');
  cv.width = Math.round(im.naturalWidth * sc); cv.height = Math.round(im.naturalHeight * sc);
  cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height);
  return cv;
}

/** 用點的位置做去背，回傳透明背景、裁好邊的 PNG canvas */
async function cutOut(src, x, y) {
  const seg = await getSegmenter();
  const res = seg.segment(src, { keypoint: { x, y } });
  const masks = res.confidenceMasks || [];
  // 有的模型輸出「背景、前景」兩張；選點的位置分數最高的那張當成寶貝
  let best = null, bestV = -1;
  for (const mk of masks) {
    const arr = mk.getAsFloat32Array();
    const v = arr[Math.min(arr.length - 1, Math.floor(y * mk.height) * mk.width + Math.floor(x * mk.width))];
    if (v > bestV) { bestV = v; best = { arr: Float32Array.from(arr), w: mk.width, h: mk.height }; }
  }
  res.close?.();
  if (!best || bestV < 0.3) throw new Error('沒有找到寶貝，請點在寶貝身上再試一次');
  // 遮罩畫成小 canvas，再放大到原圖大小（瀏覽器的平滑放大＝柔和的邊緣）
  const mc = document.createElement('canvas');
  mc.width = best.w; mc.height = best.h;
  const md = mc.getContext('2d').createImageData(best.w, best.h);
  for (let i = 0; i < best.arr.length; i++) {
    const a = Math.max(0, Math.min(1, (best.arr[i] - 0.35) / 0.3)); // 0.35～0.65 之間漸變
    md.data[i * 4 + 3] = Math.round(a * 255);
  }
  mc.getContext('2d').putImageData(md, 0, 0);
  const out = document.createElement('canvas');
  out.width = src.width; out.height = src.height;
  const g = out.getContext('2d');
  g.drawImage(src, 0, 0);
  g.globalCompositeOperation = 'destination-in';
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  g.drawImage(mc, 0, 0, out.width, out.height);
  // 裁掉透明的邊
  const px = g.getImageData(0, 0, out.width, out.height).data;
  let x0 = out.width, y0 = out.height, x1 = 0, y1 = 0;
  for (let yy = 0; yy < out.height; yy += 2) for (let xx = 0; xx < out.width; xx += 2) {
    if (px[(yy * out.width + xx) * 4 + 3] > 40) { if (xx < x0) x0 = xx; if (xx > x1) x1 = xx; if (yy < y0) y0 = yy; if (yy > y1) y1 = yy; }
  }
  if (x1 <= x0 || y1 <= y0) throw new Error('沒有找到寶貝，請點在寶貝身上再試一次');
  const pad = 6, cw = Math.min(out.width, x1 - x0 + pad * 2), ch = Math.min(out.height, y1 - y0 + pad * 2);
  const sc = Math.min(1, 640 / Math.max(cw, ch));
  const fin = document.createElement('canvas');
  fin.width = Math.round(cw * sc); fin.height = Math.round(ch * sc);
  fin.getContext('2d').drawImage(out, Math.max(0, x0 - pad), Math.max(0, y0 - pad), cw, ch, 0, 0, fin.width, fin.height);
  return fin;
}

// ---------- 做貼紙 ----------
async function makerSheet(p) {
  const { esc } = C;
  const photos = (C.state.mem?.photos || []).slice(0, 9);
  C.sheet(`
    <div class="sheet-top"><h2>✨ 做${esc(p.name)}的 AR 貼紙</h2></div>
    <p class="hint-line" style="margin-top:0">選一張${esc(p.name)}全身、背景單純的照片，效果最好</p>
    <div class="album" style="margin-bottom:10px">
      <label class="album-add">＋<span>選照片</span><input type="file" accept="image/*" id="ar-file" hidden></label>
      ${p.photo ? `<button class="album-item" data-src="avatar"><img src="${esc(p.photo)}" alt="大頭貼"></button>` : ''}
      ${photos.map((ph) => `<button class="album-item" data-pid="${ph.id}"><img src="${esc(ph.thumb)}" alt=""></button>`).join('')}
    </div>`);
  const go = async (src) => { try { await tapStep(p, await loadImg(src)); } catch (e) { C.toast(e.message); } };
  C.$('#ar-file').onchange = (e) => { const f = e.target.files?.[0]; if (f) go(URL.createObjectURL(f)); };
  C.$$('[data-src="avatar"]').forEach((b) => b.onclick = () => go(p.photo));
  C.$$('[data-pid]').forEach((b) => b.onclick = async () => {
    try { const r = await C.api('/photos/' + b.dataset.pid); go(r.data); } catch (e) { C.toast(e.message); }
  });
}
async function tapStep(p, im) {
  const { esc } = C;
  const src = toCanvas(im, 768);
  C.sheet(`
    <div class="sheet-top"><h2>點一下${esc(p.name)}</h2></div>
    <p class="hint-line" style="margin-top:0" id="ar-msg">手指點在${esc(p.name)}身上，就會自動把牠圈出來</p>
    <div class="cut-wrap"><canvas id="ar-src"></canvas><canvas id="ar-out" class="cut-out" hidden></canvas><i class="cut-dot" id="ar-dot" hidden></i></div>
    <div class="row" style="margin-top:10px"><button class="btn plain" id="ar-back">換一張</button><button class="btn" id="ar-ok" disabled>用這張</button></div>`);
  const cv = C.$('#ar-src');
  cv.width = src.width; cv.height = src.height;
  cv.getContext('2d').drawImage(src, 0, 0);
  const msg = C.$('#ar-msg');
  let result = null;
  msg.textContent = '準備去背工具中（第一次約需下載 15MB）…';
  getSegmenter().then(() => { msg.textContent = `手指點在${p.name}身上，就會自動把牠圈出來`; }).catch(() => { msg.textContent = '去背工具載入失敗，請檢查網路後再試'; });
  cv.onclick = async (e) => {
    const r = cv.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    const dot = C.$('#ar-dot');
    dot.hidden = false; dot.style.left = x * 100 + '%'; dot.style.top = y * 100 + '%';
    msg.textContent = '去背中…';
    try {
      result = await cutOut(src, x, y);
      const out = C.$('#ar-out');
      out.width = result.width; out.height = result.height;
      out.getContext('2d').drawImage(result, 0, 0);
      out.hidden = false; cv.classList.add('dim');
      msg.textContent = '這樣可以嗎？不滿意就點別的地方重來';
      C.$('#ar-ok').disabled = false;
    } catch (err) { msg.textContent = err.message; }
  };
  C.$('#ar-back').onclick = () => makerSheet(p);
  C.$('#ar-ok').onclick = async (e) => {
    e.target.disabled = true;
    let data = result.toDataURL('image/png');
    if (data.length > 880000) { // 太大就縮小
      const s = document.createElement('canvas'); const k = Math.sqrt(860000 / data.length);
      s.width = Math.round(result.width * k); s.height = Math.round(result.height * k);
      s.getContext('2d').drawImage(result, 0, 0, s.width, s.height); data = s.toDataURL('image/png');
    }
    try {
      await C.api(`/pets/${p.id}/cutout`, { method: 'POST', body: { data } });
      C.closeSheet();
      openAR(p, data);
    } catch (err) { C.toast(err.message); e.target.disabled = false; }
  };
}

// ---------- AR 鏡頭 ----------
let stream = null;
const LINES = ['{n}開心地跳了一下！', '{n}歪頭看著你', '{n}搖搖尾巴，好想你', '{n}靠過來蹭蹭你'];
const ANGEL = ['{n}在你身邊，一直都在', '{n}對你笑了笑 🤍', '想你的時候，{n}就在這裡'];
async function startCamera(facing) {
  stream?.getTracks().forEach((t) => t.stop());
  stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 1280 } }, audio: false });
  const v = C.$('#ar-video');
  v.srcObject = stream;
  v.classList.toggle('mirror', facing === 'user');
  await v.play().catch(() => {});
}
function closeAR() {
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  C.$('#ar-root')?.remove();
  document.body.classList.remove('ar-open');
}

export async function openAR(p, data) {
  const { esc } = C;
  if (!navigator.mediaDevices?.getUserMedia) return C.toast('這支手機的瀏覽器不能開鏡頭，請用 Safari 打開');
  closeAR();
  const angel = !!p.passed_on;
  const root = document.createElement('div');
  root.id = 'ar-root';
  root.innerHTML = `
    <video id="ar-video" playsinline muted autoplay></video>
    <div class="ar-pet ${angel ? 'angel' : ''}" id="ar-pet"><img src="${data}" alt="${esc(p.name)}" draggable="false">${angel ? '<i class="ar-halo"></i>' : ''}</div>
    <div class="ar-say" id="ar-say">拖動移動${esc(p.name)}，兩指縮放，點牠互動</div>
    <div class="ar-top"><button class="ar-btn" id="ar-close" aria-label="關閉">✕</button><button class="ar-btn" id="ar-remake">換貼紙</button></div>
    <div class="ar-bottom"><button class="ar-btn" id="ar-flip" aria-label="切換鏡頭">🔄</button><button class="ar-shot" id="ar-shot" aria-label="拍合照"></button><span class="ar-btn ghost"></span></div>`;
  document.body.appendChild(root);
  document.body.classList.add('ar-open');
  let facing = 'environment';
  try { await startCamera(facing); } catch {
    closeAR();
    return C.toast('沒有鏡頭權限：請到 iPhone「設定 → Safari → 相機」允許');
  }

  // 拖曳、雙指縮放、點一下互動
  const pet = C.$('#ar-pet');
  const st = { x: innerWidth / 2, y: innerHeight * 0.58, s: 1 };
  const place = () => { pet.style.transform = `translate(${st.x}px, ${st.y}px) translate(-50%, -50%) scale(${st.s})`; };
  place();
  const pts = new Map();
  let start = null, moved = false;
  pet.addEventListener('pointerdown', (e) => {
    pet.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved = false;
    start = { ...st, pts: new Map(pts) };
  });
  pet.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const a = [...pts.values()], b = [...start.pts.values()];
    if (a.length >= 2 && b.length >= 2) {
      const d = (p1, p2) => Math.hypot(p1.x - p2.x, p1.y - p2.y);
      st.s = Math.max(0.3, Math.min(3, start.s * d(a[0], a[1]) / Math.max(1, d(b[0], b[1]))));
      moved = true;
    } else if (a.length === 1 && b.length === 1) {
      const dx = a[0].x - b[0].x, dy = a[0].y - b[0].y;
      if (Math.hypot(dx, dy) > 6) moved = true;
      st.x = start.x + dx; st.y = start.y + dy;
    }
    place();
  });
  const up = (e) => {
    pts.delete(e.pointerId);
    start = { ...st, pts: new Map(pts) };
    if (!moved && pts.size === 0) react();
  };
  pet.addEventListener('pointerup', up);
  pet.addEventListener('pointercancel', up);

  const react = () => {
    const img = pet.querySelector('img');
    img.classList.remove('ar-hop'); void img.offsetWidth; img.classList.add('ar-hop');
    for (let i = 0; i < 4; i++) setTimeout(() => {
      const h = document.createElement('i');
      h.className = 'ar-heart';
      h.textContent = angel ? '🤍' : ['💕', '💗', '💖'][i % 3];
      h.style.left = st.x + (Math.random() * 120 - 60) + 'px';
      h.style.top = st.y - 60 * st.s + 'px';
      root.appendChild(h);
      setTimeout(() => h.remove(), 1500);
    }, i * 110);
    const s = C.$('#ar-say');
    const list = angel ? ANGEL : LINES;
    s.textContent = list[Math.floor(Math.random() * list.length)].replaceAll('{n}', p.name);
    navigator.vibrate?.(15);
    C.api(`/pets/${p.id}/love`, { method: 'POST', body: { kind: 'pat', n: 1 } }).catch(() => {});
  };

  C.$('#ar-close').onclick = closeAR;
  C.$('#ar-remake').onclick = () => { closeAR(); makerSheet(p); };
  C.$('#ar-flip').onclick = async () => { facing = facing === 'environment' ? 'user' : 'environment'; try { await startCamera(facing); } catch { C.toast('切換鏡頭失敗'); } };
  C.$('#ar-shot').onclick = () => snapshot(p, root, st, facing);
}

/** 拍合照：把鏡頭畫面＋寶貝畫進同一張圖 */
async function snapshot(p, root, st, facing) {
  const v = C.$('#ar-video');
  const img = C.$('#ar-pet img');
  if (!v.videoWidth) return C.toast('鏡頭還沒準備好');
  root.classList.add('flash'); setTimeout(() => root.classList.remove('flash'), 300);
  // 畫面用 object-fit: cover 顯示，算出螢幕座標對應到影片的位置
  const W = innerWidth, H = innerHeight, vw = v.videoWidth, vh = v.videoHeight;
  const k = Math.max(W / vw, H / vh), ox = (W - vw * k) / 2, oy = (H - vh * k) / 2;
  const cv = document.createElement('canvas');
  cv.width = Math.round(W * 2); cv.height = Math.round(H * 2); // 以螢幕比例輸出，2 倍解析度
  const g = cv.getContext('2d');
  g.save();
  if (facing === 'user') { g.translate(cv.width, 0); g.scale(-1, 1); }
  g.drawImage(v, ox * 2, oy * 2, vw * k * 2, vh * k * 2);
  g.restore();
  const r = img.getBoundingClientRect();
  if (p.passed_on) { g.shadowColor = 'rgba(255,212,121,.9)'; g.shadowBlur = 40; }
  g.drawImage(img, r.left * 2, r.top * 2, r.width * 2, r.height * 2);
  if (p.passed_on) { // 小天使的光環也拍進去
    const hr = C.$('#ar-pet .ar-halo')?.getBoundingClientRect();
    if (hr) {
      g.shadowColor = '#ffd479'; g.shadowBlur = 30; g.strokeStyle = '#ffd479'; g.lineWidth = 10;
      g.beginPath(); g.ellipse((hr.left + hr.width / 2) * 2, (hr.top + hr.height / 2) * 2, hr.width, hr.height, 0, 0, Math.PI * 2); g.stroke();
    }
  }
  g.shadowBlur = 0;
  g.font = 'bold 34px -apple-system, "PingFang TC", sans-serif';
  g.fillStyle = 'rgba(255,255,255,.92)';
  g.textAlign = 'right';
  g.fillText(`和${p.name}的合照・${C.state.data.today.replaceAll('-', '/')}`, cv.width - 30, cv.height - 40);
  const shot = cv.toDataURL('image/jpeg', 0.88);
  shotSheet(p, shot);
}

function shotSheet(p, shot) {
  const { esc } = C;
  const wrap = document.createElement('div');
  wrap.className = 'ar-result';
  wrap.innerHTML = `<img src="${shot}" alt="">
    <div class="ar-result-btns">
      <button class="btn" id="ar-keep">放進${esc(p.name)}的相簿</button>
      <button class="btn plain" id="ar-share">${navigator.canShare ? '分享／儲存' : '下載'}</button>
      <button class="btn plain" id="ar-again">再拍一張</button>
    </div>`;
  C.$('#ar-root').appendChild(wrap);
  C.$('#ar-again').onclick = () => wrap.remove();
  C.$('#ar-keep').onclick = async (e) => {
    e.target.disabled = true;
    try {
      const im = await loadImg(shot);
      const big = toCanvas(im, 1100).toDataURL('image/jpeg', 0.8);
      const side = Math.min(im.naturalWidth, im.naturalHeight);
      const t = document.createElement('canvas'); t.width = t.height = 240;
      t.getContext('2d').drawImage(im, (im.naturalWidth - side) / 2, (im.naturalHeight - side) / 2, side, side, 0, 0, 240, 240);
      await C.api(`/pets/${p.id}/photos`, { method: 'POST', body: { thumb: t.toDataURL('image/jpeg', 0.75), data: big, caption: `和${p.name}的 AR 合照`, date: C.state.data.today } });
      C.toast('放進相簿了 📷');
      wrap.remove();
    } catch (err) { C.toast(err.message); e.target.disabled = false; }
  };
  C.$('#ar-share').onclick = async () => {
    const blob = await (await fetch(shot)).blob();
    const file = new File([blob], `${p.name}-合照.jpg`, { type: 'image/jpeg' });
    if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], title: `和${p.name}的合照` }); } catch {} return; }
    const a = document.createElement('a'); a.href = shot; a.download = file.name; a.click();
  };
}

export const arActions = {
  async 'ar-open'() {
    const p = C.petById(C.state.petId);
    if (!p) return;
    C.toast('打開 AR 中…');
    try {
      const r = await C.api(`/pets/${p.id}/cutout`);
      if (r.data) openAR(p, r.data); else makerSheet(p);
    } catch (e) { C.toast(e.message); }
  },
};
