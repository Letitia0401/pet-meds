// 外觀主題（只存在這支手機）：在 <head> 先載入，避免畫面閃一下預設色
(function () {
  var KEY = 'pm.theme';
  // [id, 名稱, 色相, 飽和度]
  var PRESETS = [
    ['peach', '奶茶蜜桃', 17, 100],
    ['milktea', '奶茶', 28, 38],
    ['lemon', '檸檬', 46, 90],
    ['mint', '薄荷', 158, 55],
    ['sky', '天空', 205, 75],
    ['lavender', '薰衣草', 262, 55],
    ['sakura', '櫻花', 340, 75],
  ];
  var DEFAULT = { preset: 'peach', custom: '#7fb8e6', hue: null, sat: 60, mode: 'auto', big: false };

  function load() {
    try {
      var t = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (t && typeof t === 'object') return Object.assign({}, DEFAULT, t);
    } catch (e) {}
    return Object.assign({}, DEFAULT);
  }
  function save(t) { try { localStorage.setItem(KEY, JSON.stringify(t)); } catch (e) {} }

  function hexToHs(hex) {
    var m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return [17, 100];
    var n = parseInt(m[1], 16), r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
    var max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, h = 0, l = (max + min) / 2;
    var s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
    if (d) {
      if (max === r) h = ((g - b) / d) % 6;
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60; if (h < 0) h += 360;
    }
    return [Math.round(h), Math.round(s * 100)];
  }
  var hsl = function (h, s, l) { return 'hsl(' + h + ' ' + s + '% ' + l + '%)'; };
  var clamp = function (v, a, b) { return Math.max(a, Math.min(b, v)); };

  /** 由色相＋飽和度算出整組柔和配色：按鈕用粉嫩色＋同色系深色字，長輩也看得清楚 */
  function palette(h, s, dark) {
    var sp = clamp(s, 20, 85);
    var greenish = h >= 45 && h <= 200;          // 黃綠青色本身很亮，要壓低一點
    var pl = greenish ? 62 : 72;
    if (!dark) {
      return {
        '--bg': hsl(h, clamp(s, 25, 70), 96), '--card': '#ffffff', '--ink': hsl(h, 22, 26), '--ink-soft': hsl(h, 10, 50),
        '--line': hsl(h, clamp(s, 20, 50), 89), '--primary': hsl(h, sp, pl), '--primary-ink': hsl(h, 45, 16),
        '--primary-soft': hsl(h, clamp(s, 25, 80), 92), '--accent': hsl(h, clamp(sp, 35, 70), greenish ? 30 : 45),
        '--grad-a': hsl(h, sp, pl + 10), '--grad-b': hsl(h, sp, pl),
        '--shadow': '0 6px 20px hsl(' + h + ' 40% 35% / .12)',
      };
    }
    return {
      '--bg': hsl(h, 16, 10), '--card': hsl(h, 15, 15), '--ink': hsl(h, 30, 93), '--ink-soft': hsl(h, 12, 68),
      '--line': hsl(h, 13, 24), '--primary': hsl(h, sp, greenish ? 58 : 70), '--primary-ink': hsl(h, 45, 12),
      '--primary-soft': hsl(h, clamp(s, 20, 40), 22), '--accent': hsl(h, sp, 76),
      '--grad-a': hsl(h, sp, greenish ? 64 : 76), '--grad-b': hsl(h, sp, greenish ? 52 : 64),
      '--shadow': '0 6px 20px rgba(0,0,0,.35)',
    };
  }
  /** 目前選的色相／飽和度（null = 預設奶茶蜜桃，用 CSS 裡調好的顏色） */
  function hueSat(t) {
    if (t.preset === 'peach') return null;
    if (t.preset === 'custom') return t.hue != null ? [t.hue, t.sat] : hexToHs(t.custom);
    return (PRESETS.filter(function (p) { return p[0] === t.preset; })[0] || PRESETS[0]).slice(2);
  }
  var VARS = ['--bg', '--card', '--ink', '--ink-soft', '--line', '--primary', '--primary-ink', '--primary-soft', '--accent', '--grad-a', '--grad-b', '--shadow'];

  var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function isDark(t) { return t.mode === 'dark' || (t.mode === 'auto' && mq && mq.matches); }

  function apply(t) {
    t = t || load();
    var root = document.documentElement;
    var dark = isDark(t);
    root.setAttribute('data-theme', dark ? 'dark' : 'light');
    VARS.forEach(function (v) { root.style.removeProperty(v); });
    if (t.big) root.setAttribute('data-big', '1'); else root.removeAttribute('data-big');
    var hs = hueSat(t);
    if (hs) {
      var p = palette(hs[0], hs[1], dark);
      Object.keys(p).forEach(function (k) { root.style.setProperty(k, p[k]); });
    }
    var bg = getComputedStyle(root).getPropertyValue('--bg').trim();
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta && bg) meta.setAttribute('content', bg);
  }

  if (mq && mq.addEventListener) mq.addEventListener('change', function () { if (load().mode === 'auto') apply(); });

  window.PetTheme = {
    PRESETS: PRESETS,
    load: load,
    set: function (patch) { var t = Object.assign(load(), patch); save(t); apply(t); return t; },
    apply: apply,
    hueSat: hueSat,
    swatch: function (id) {
      if (id === 'peach') return { bg: '#fff8f0', primary: '#ff9f7a' };
      var hs = (PRESETS.filter(function (p) { return p[0] === id; })[0] || PRESETS[0]).slice(2);
      var p = palette(hs[0], hs[1], false);
      return { bg: p['--bg'], primary: p['--primary'] };
    },
    color: function (h, s) { return palette(h, s, false)['--primary']; },
  };
  apply();
})();
