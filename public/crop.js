// 頭像裁切：拖曳移動、雙指/滑桿縮放，可以縮小到整張照片都放進圓框
const OUT = 360;

export function cropPhoto(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => open(img, url, resolve);
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('bad image')); };
    img.src = url;
  });
}

function open(img, url, resolve) {
  document.getElementById('crop-root')?.remove();
  const root = document.createElement('div');
  root.id = 'crop-root';
  root.innerHTML = `<div class="crop-card" role="dialog" aria-modal="true" aria-label="調整頭像">
    <h3>調整頭像</h3>
    <p class="crop-hint">拖曳移動照片，用兩指或下方滑桿放大縮小</p>
    <div class="crop-stage"><canvas></canvas><div class="crop-ring"></div></div>
    <div class="crop-zoom"><span>－</span><input type="range" min="0" max="1000" value="0" aria-label="縮放"><span>＋</span></div>
    <div class="crop-btns">
      <button class="btn plain" data-c="0">取消</button>
      <button class="btn" data-c="1">使用這張</button>
    </div></div>`;
  document.body.appendChild(root);

  const stage = root.querySelector('.crop-stage');
  const cv = root.querySelector('canvas');
  const slider = root.querySelector('input');
  const g = cv.getContext('2d');
  const W = img.naturalWidth, H = img.naturalHeight;
  let size = 0, dpr = 1;
  // s = 每個原圖像素在預覽框裡的大小
  let minS, maxS, s, cx, cy; // cx, cy = 框中心對應的原圖座標

  const layout = () => {
    size = stage.clientWidth;
    dpr = window.devicePixelRatio || 1;
    cv.width = cv.height = Math.round(size * dpr);
    minS = size / Math.hypot(W, H); // 最小時整張照片都在圓圈裡
    maxS = (size / Math.min(W, H)) * 4;
    if (s === undefined) { s = size / Math.min(W, H); cx = W / 2; cy = H / 2; }
    clamp(); draw();
  };
  const clamp = () => {
    s = Math.min(maxS, Math.max(minS, s));
    const half = size / 2 / s;
    // 圖比框大時不能拉出空白；比框小時置中
    cx = W * s >= size ? Math.min(W - half, Math.max(half, cx)) : W / 2;
    cy = H * s >= size ? Math.min(H - half, Math.max(half, cy)) : H / 2;
    slider.value = Math.round(1000 * Math.log(s / minS) / Math.log(maxS / minS));
  };
  const paint = (ctx, px) => {
    const k = px / size;
    ctx.fillStyle = getComputedStyle(document.body).getPropertyValue('--primary-soft').trim() || '#f6e6da';
    ctx.fillRect(0, 0, px, px);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, (size / 2 - cx * s) * k, (size / 2 - cy * s) * k, W * s * k, H * s * k);
  };
  const draw = () => paint(g, cv.width);

  // 拖曳＋雙指縮放
  const pts = new Map();
  let last = null;
  const snap = () => {
    const a = [...pts.values()];
    if (a.length === 1) return { x: a[0].x, y: a[0].y, d: 0 };
    return { x: (a[0].x + a[1].x) / 2, y: (a[0].y + a[1].y) / 2, d: Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y) };
  };
  stage.addEventListener('pointerdown', (e) => { stage.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); last = snap(); });
  stage.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const now = snap();
    if (last && pts.size >= 2 && last.d && now.d) s *= now.d / last.d;
    if (last) { cx -= (now.x - last.x) / s; cy -= (now.y - last.y) / s; }
    last = now; clamp(); draw();
  });
  const up = (e) => { pts.delete(e.pointerId); last = pts.size ? snap() : null; };
  stage.addEventListener('pointerup', up);
  stage.addEventListener('pointercancel', up);
  stage.addEventListener('wheel', (e) => { e.preventDefault(); s *= Math.exp(-e.deltaY / 400); clamp(); draw(); }, { passive: false });
  slider.addEventListener('input', () => { s = minS * Math.pow(maxS / minS, slider.value / 1000); clamp(); draw(); });

  const done = (ok) => {
    let out = null;
    if (ok) {
      const c = document.createElement('canvas');
      c.width = c.height = OUT;
      paint(c.getContext('2d'), OUT);
      out = c.toDataURL('image/jpeg', 0.85);
    }
    URL.revokeObjectURL(url);
    window.removeEventListener('resize', layout);
    root.remove();
    resolve(out);
  };
  root.querySelector('[data-c="1"]').onclick = () => done(true);
  root.querySelector('[data-c="0"]').onclick = () => done(false);
  window.addEventListener('resize', layout);
  requestAnimationFrame(layout);
}
