const D = require('./data.js');

const canvas = wx.createCanvas();
const ctx = canvas.getContext('2d');
const sys = wx.getSystemInfoSync();
const W = sys.windowWidth, H = sys.windowHeight;
const PR = sys.pixelRatio || 1;
canvas.width = W * PR;
canvas.height = H * PR;
ctx.scale(PR, PR);

const DW = 750, DH = 1334;
let S = 1, OX = 0, OY = 0;
function fit() {
  S = Math.min(W / DW, H / DH);
  OX = (W - DW * S) / 2;
  OY = (H - DH * S) / 2;
}
fit();

const EMOJI = D.emojis;
const SLOT_N = 6;
const CARD = 90;
const DAILY_SEED = Date.UTC(4579965, 11, 8);

const state = {
  level: 'lv1',
  cards: [], slot: [], side: [], history: [],
  tools: { out: 1, shuffle: 1, undo: 1 },
  revived: false, busy: false, t0: 0,
  toast: '', toastUntil: 0,
  dialog: null, rankTab: 'daily'
};

/* ---------------- 关卡数据 ---------------- */
function dailyIndex() {
  const now = new Date();
  const mid = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.floor((mid - DAILY_SEED) / 86400000);
  const n = D.daily.length;
  return ((days % n) + n) % n;
}
function todayLabel() {
  const d = new Date();
  const mm = (d.getMonth() + 1 < 10 ? '0' : '') + (d.getMonth() + 1);
  const dd = (d.getDate() < 10 ? '0' : '') + d.getDate();
  return mm + '-' + dd;
}
const LABEL = { lv1: '第 1 关 · 教学', lv2: '第 2 关 · 困难', lv3: '第 3 关 · 炼狱', daily: '每日挑战 · ' };

function loadLevel(key) {
  let raw;
  if (key === 'lv3') raw = D.lv3;
  else if (key === 'lv2') raw = D.lv2;
  else if (key === 'daily') raw = D.daily[dailyIndex()];
  else raw = D.lv11;

  state.level = key;
  state.cards = raw.map(function (r, i) {
    return { i: i, x: r[0], y: r[1], layer: r[2], type: r[3], state: 'stack' };
  });
  state.slot = []; state.side = []; state.history = [];
  state.tools = { out: 1, shuffle: 1, undo: 1 };
  state.revived = false; state.busy = false; state.dialog = null;
  state.t0 = Date.now();
  draw();
}

/* ---------------- 规则 ---------------- */
function overlap(a, b) {
  const w = Math.min(a.x + CARD, b.x + CARD) - Math.max(a.x, b.x);
  const h = Math.min(a.y + CARD, b.y + CARD) - Math.max(a.y, b.y);
  return w > 0 && h > 0;
}
function clickable(c) {
  if (c.state !== 'stack') return false;
  for (let i = 0; i < state.cards.length; i++) {
    const o = state.cards[i];
    if (o === c || o.state !== 'stack' || o.layer <= c.layer) continue;
    if (overlap(o, c)) return false;
  }
  return true;
}
function refreshPickable() {
  for (let i = 0; i < state.cards.length; i--) {
    const c = state.cards[i];
    c.pickable = c.state === 'stack' ? clickable(c) : false;
  }
}
function pickCard(px, py) {
  let best = null;
  for (let i = 0; i < state.cards.length; i++) {
    const c = state.cards[i];
    if (!c.pickable) continue;
    if (px < c.x || px > c.x + CARD || py < c.y || py > c.y + CARD) continue;
    if (!best || c.layer > best.layer || (c.layer === best.layer && i > best.i)) best = c;
  }
  return best;
}

/* ---------------- 成绩 ---------------- */
function recKey(kind) {
  if (kind === 'lv2') return 'rec_lv2';
  if (kind === 'lv3') return 'rec_lv3';
  const d = new Date();
  return 'rec_daily_' + d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
}
function loadRec(kind) {
  try { return wx.getStorageSync(recKey(kind)) || null; } catch (e) { return null; }
}
function saveRec(kind, sec) {
  const prev = loadRec(kind);
  if (!prev || sec < prev.sec) {
    try { wx.setStorageSync(recKey(kind), { sec: sec, ts: Date.now() }); } catch (e) {}
  }
  return loadRec(kind);
}

/* ---------------- 交互 ---------------- */
function pick(c) {
  if (state.busy) return;
  if (state.slot.length >= SLOT_N) return;
  c.state = 'slot';
  state.slot.push(c);
  state.history.push(c);
  const cleared = resolveClear();
  draw();
  if (cleared) {
    toast('三消！');
    if (checkWin()) return;
  } else if (state.slot.length >= SLOT_N) {
    setTimeout(doFail, 260);
    return;
  }
  checkWin();
}
function resolveClear() {
  const cnt = {};
  state.slot.forEach(function (c) { cnt[c.type] = (cnt[c.type] || 0) + 1; });
  const t = Object.keys(cnt).filter(function (k) { return cnt[k] >= 3; })[0];
  if (t === undefined) return false;
  let n = 0;
  state.slot = state.slot.filter(function (c) {
    if (String(c.type) === t && n < 3) { c.state = 'removed'; n++; return false; }
    return true;
  });
  return true;
}
function checkWin() {
  const done = state.cards.every(function (c) { return c.state === 'removed'; });
  if (done) { state.busy = true; setTimeout(doWin, 320); }
  return done;
}
function doFail() {
  if (state.dialog) return;
  state.busy = true;
  state.dialog = { type: 'fail' };
  draw();
}
function doWin() {
  const sec = Math.round((Date.now() - state.t0) / 1000);
  const kind = state.level === 'lv3' ? 'lv3' : (state.level === 'lv2' ? 'lv2' : 'daily');
  const before = loadRec(kind);
  const best = saveRec(kind, sec);
  state.dialog = {
    type: 'win', sec: sec, kind: kind,
    better: before && sec < before.sec,
    best: best.sec
  };
  draw();
}
function revive() {
  state.slot.forEach(function (c) { c.state = 'stack'; });
  state.slot = []; state.history = [];
  state.revived = true; state.busy = false; state.dialog = null;
  draw();
  toast('复活成功 · 卡槽已清空');
}
function moveOut() {
  if (state.tools.out <= 0 || state.slot.length === 0) return;
  const take = state.slot.slice(0, 3);
  state.slot = state.slot.slice(take.length);
  take.forEach(function (c) { c.state = 'side'; });
  state.side = state.side.concat(take);
  state.tools.out--;
  draw();
  toast('已移出 ' + take.length + ' 张');
}
function takeBack(c) {
  if (state.slot.length >= SLOT_N) return;
  state.side = state.side.filter(function (x) { return x !== c; });
  c.state = 'slot';
  state.slot.push(c);
  state.history.push(c);
  const cleared = resolveClear();
  draw();
  if (cleared) {
    toast('三消！');
    if (checkWin()) return;
  } else if (state.slot.length >= SLOT_N) {
    setTimeout(doFail, 260);
    return;
  }
  checkWin();
}
function shuffleBoard() {
  if (state.tools.shuffle <= 0) return;
  const layers = {};
  state.cards.forEach(function (c) {
    if (c.state !== 'stack') return;
    (layers[c.layer] = layers[c.layer] || []).push(c);
  });
  Object.keys(layers).forEach(function (k) {
    const arr = layers[k];
    const pos = arr.map(function (c) { return { x: c.x, y: c.y }; });
    for (let i = pos.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = pos[i]; pos[i] = pos[j]; pos[j] = tmp;
    }
    arr.forEach(function (c, i) { c.x = pos[i].x; c.y = pos[i].y; });
  });
  state.tools.shuffle--;
  draw();
  toast('已洗牌 · 层结构不变');
}
function undo() {
  if (state.tools.undo <= 0) return;
  let c = null;
  while (state.history.length) {
    const cand = state.history.pop();
    if (cand.state === 'slot') { c = cand; break; }
  }
  if (!c) return;
  state.slot = state.slot.filter(function (x) { return x !== c; });
  c.state = 'stack';
  state.tools.undo--;
  draw();
  toast('已撤回一步');
}
function toast(msg) {
  state.toast = msg;
  state.toastUntil = Date.now() + 1500;
  draw();
}

/* ---------------- 绘制工具 ---------------- */
function rr(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}
function txt(str, x, y, size, color, align) {
  ctx.font = size + 'px sans-serif';
  ctx.fillStyle = color;
  ctx.textAlign = align || 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(str, x, y);
}

let hits = [];
let hitOn = false;
function cbtn(x, y, w, h, label, fn, pal, size) {
  const s = size || 24;
  ctx.fillStyle = pal ? pal.bg : '#fffdf7';
  rr(x, y, w, h, Math.min(h / 2, 30)); ctx.fill();
  ctx.strokeStyle = pal ? pal.border : '#4a3728';
  ctx.lineWidth = 3;
  rr(x, y, w, h, Math.min(h / 2, 30)); ctx.stroke();
  txt(label, x + w / 2, y + h / 2 + 1, s, pal ? pal.color : '#4a3728');
  if (hitOn) hits.push({ x: x, y: y, w: w, h: h, fn: fn });
}

/* ---------------- 绘制 ---------------- */
function drawCard(c) {
  const back = !c.pickable;
  if (back) {
    ctx.fillStyle = '#7a64a8';
    rr(c.x, c.y, CARD, CARD, 16); ctx.fill();
    ctx.strokeStyle = '#3d2c5c'; ctx.lineWidth = 3;
    rr(c.x, c.y, CARD, CARD, 16); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,.34)'; ctx.lineWidth = 2;
    rr(c.x + 14, c.y + 14, CARD - 28, CARD - 28, 8); ctx.stroke();
  } else {
    const g = ctx.createLinearGradient(0, c.y, 0, c.y + CARD);
    g.addColorStop(0, '#fffdf6');
    g.addColorStop(1, '#ffe9c8');
    ctx.fillStyle = g;
    rr(c.x, c.y, CARD, CARD, 16); ctx.fill();
    ctx.strokeStyle = '#4a3728'; ctx.lineWidth = 3;
    rr(c.x, c.y, CARD, CARD, 16); ctx.stroke();
    txt(EMOJI[c.type] || '?', c.x + CARD / 2, c.y + CARD / 2 + 2, 50, '#3a2a1c');
  }
}

function drawGame() {
  ctx.fillStyle = '#2b2440';
  ctx.fillRect(0, 0, DW, DH);

  /* 顶部按钮 */
  const hb = [
    { label: '每日', key: 'daily' },
    { label: '1关', key: 'lv1' },
    { label: '2关', key: 'lv2' },
    { label: '3关', key: 'lv3' }
  ];
  let bx = 22;
  hb.forEach(function (b) {
    const w = 84;
    const pal = b.key === 'lv3' ? { bg: '#fff2ec', border: '#7a2b1e', color: '#7a2b1e' } : null;
    cbtn(bx, 44, w, 58, b.label, function () { loadLevel(b.key); }, pal, 23);
    bx += w + 9;
  });
  cbtn(bx, 44, 80, 58, '重试', function () { loadLevel(state.level); }, null, 23);
  bx += 89;
  cbtn(bx, 44, 102, 58, '好友榜', function () { state.dialog = { type: 'rank' }; draw(); }, null, 23);

  const label = state.level === 'daily' ? LABEL.daily + todayLabel() : LABEL[state.level];
  const types = {};
  let maxLayer = 0;
  state.cards.forEach(function (c) { types[c.type] = 1; if (c.layer > maxLayer) maxLayer = c.layer; });
  txt(label, DW / 2, 148, 24, '#c9bda8');
  txt('牌数 ' + state.cards.length + ' · ' + Object.keys(types).length + ' 种图案 · ' + maxLayer + ' 层',
      DW / 2, 186, 30, '#fff3dd');

  /* 牌堆底 */
  const bg = ctx.createLinearGradient(0, 226, 0, 940);
  bg.addColorStop(0, '#e9d3b3');
  bg.addColorStop(1, '#dcbf9a');
  ctx.fillStyle = bg;
  rr(14, 226, 722, 714, 18); ctx.fill();

  const list = state.cards.filter(function (c) { return c.state === 'stack'; })
    .sort(function (a, b) { return (a.layer - b.layer) || (a.i - b.i); });
  list.forEach(drawCard);
  txt('紫色背面 = 被上层压住，不可点；同层牌互不遮挡', DW / 2, 906, 20, 'rgba(120,90,60,.8)');

  /* 卡槽 */
  const slotW = SLOT_N * 95 + (SLOT_N - 1) * 7;
  const sx = (DW - slotW) / 2;
  for (let i = 0; i < SLOT_N; i++) {
    const x = sx + i * 102;
    const c = state.slot[i];
    ctx.fillStyle = 'rgba(255,255,255,.5)';
    rr(x, 952, 95, 95, 16); ctx.fill();
    ctx.strokeStyle = 'rgba(120,90,60,.42)'; ctx.lineWidth = 3;
    rr(x, 952, 95, 95, 16); ctx.stroke();
    if (c) {
      ctx.fillStyle = '#ffe9c8';
      rr(x, 952, 95, 95, 16); ctx.fill();
      ctx.strokeStyle = '#4a3728'; ctx.lineWidth = 3;
      rr(x, 952, 95, 95, 16); ctx.stroke();
      txt(EMOJI[c.type], x + 47, 1000, 48, '#3a2a1c');
    }
  }

  /* 侧栏 */
  state.side.forEach(function (c, i) {
    const x = 42 + i * 82;
    ctx.fillStyle = '#fff6e4';
    rr(x, 1058, 74, 74, 14); ctx.fill();
    ctx.strokeStyle = '#b99468'; ctx.lineWidth = 2;
    rr(x, 1058, 74, 74, 14); ctx.stroke();
    txt(EMOJI[c.type], x + 37, 1095, 36, '#3a2a1c');
    if (hitOn) hits.push({ x: x, y: 1058, w: 74, h: 74, fn: function () { takeBack(c); } });
  });

  /* 道具 */
  const tools = [
    { k: 'out', a: '移出', b: '3 张', fn: moveOut },
    { k: 'shuffle', a: '洗牌', b: '同层', fn: shuffleBoard },
    { k: 'undo', a: '撤回', b: '一步', fn: undo }
  ];
  const tw = 200, tg = 20;
  const tx0 = (DW - (tw * 3 + tg * 2)) / 2;
  tools.forEach(function (t, i) {
    const x = tx0 + i * (tw + tg);
    const used = state.tools[t.k] <= 0;
    ctx.globalAlpha = used ? 0.45 : 1;
    ctx.fillStyle = '#fffdf7';
    rr(x, 1112, tw, 92, 22); ctx.fill();
    ctx.strokeStyle = '#4a3728'; ctx.lineWidth = 3;
    rr(x, 1112, tw, 92, 22); ctx.stroke();
    txt(t.a, x + 62, 1140, 26, '#4a3728');
    txt(t.b, x + 62, 1174, 20, '#8b6b4f');
    ctx.globalAlpha = 1;
    if (hitOn && !used) hits.push({ x: x, y: 1112, w: tw, h: 92, fn: t.fn });
  });

  /* toast */
  if (state.toast && Date.now() < state.toastUntil) {
    const w = state.toast.length * 22 + 48;
    ctx.fillStyle = 'rgba(40,30,20,.75)';
    rr((DW - w) / 2, 640, w, 62, 31); ctx.fill();
    txt(state.toast, DW / 2, 671, 24, '#fff');
  }
}

function drawDialog() {
  ctx.fillStyle = 'rgba(18,12,8,.74)';
  ctx.fillRect(0, 0, DW, DH);

  const d = state.dialog;
  const pw = 548;
  const ph = d.type === 'rank' ? 736 : 470;
  const px = (DW - pw) / 2, py = (DH - ph) / 2;

  ctx.fillStyle = '#fffaf0';
  rr(px, py, pw, ph, 30); ctx.fill();
  ctx.strokeStyle = '#4a3728'; ctx.lineWidth = 3;
  rr(px, py, pw, ph, 30); ctx.stroke();

  if (d.type === 'win') {
    txt('🎉', DW / 2, py + 86, 62, '#000');
    txt('通关！', DW / 2, py + 156, 38, '#4a3728');
    txt('用时 ' + d.sec + ' 秒 · 剩余道具 ' +
      (state.tools.out + state.tools.shuffle + state.tools.undo) + ' 个',
      DW / 2, py + 208, 24, '#8b6b4f');
    if (d.kind !== 'daily') {
      txt((d.kind === 'lv3' ? '第 3 关' : '第 2 关') + '最好成绩 ' + d.best + ' 秒' +
        (d.better ? ' · 刷新纪录' : ''), DW / 2, py + 246, 24, '#8b6b4f');
    }
    const next = state.level === 'lv1' ? 'lv2' : (state.level === 'lv2' ? 'lv3' : null);
    if (next) {
      cbtn(px + 40, py + 288, pw - 80, 86,
        next === 'lv2' ? '挑战第 2 关' : '挑战第 3 关 · 炼狱',
        function () { loadLevel(next); },
        { bg: '#ffd873', border: '#e0a53f', color: '#5a3a10' }, 30);
    } else {
      cbtn(px + 40, py + 288, pw - 80, 86, '再来一局',
        function () { loadLevel(state.level); },
        { bg: '#ffd873', border: '#e0a53f', color: '#5a3a10' }, 30);
    }
    cbtn(px + 40, py + 388, pw - 80, 62, '关闭',
      function () { state.dialog = null; draw(); }, null, 26);
  } else if (d.type === 'fail') {
    txt('😿', DW / 2, py + 84, 60, '#000');
    txt('卡槽满了', DW / 2, py + 150, 38, '#4a3728');
    txt(SLOT_N + ' 个格子占满，且没有凑成三张', DW / 2, py + 198, 22, '#8b6b4f');
    let y = py + 236;
    if (!state.revived) {
      cbtn(px + 40, y, pw - 80, 84, '看广告复活 · 清空卡槽',
        function () { revive(); }, { bg: '#ffd873', border: '#e0a53f', color: '#5a3a10' }, 28);
      y += 100;
    }
    cbtn(px + 40, y, pw - 80, 72, '重新开始',
      function () { loadLevel(state.level); }, null, 26);
    cbtn(px + 40, y + 86, pw - 80, 62, '回到第 1 关',
      function () { loadLevel('lv1'); }, null, 24);
  } else {
    drawRank(px, py, pw, ph);
  }
}

const FRIENDS = [
  { name: '熊猫不加班', daily: 138, lv2: 96, lv3: null },
  { name: '狐狸尾巴', daily: 214, lv2: 151, lv3: null },
  { name: '兔子不跳', daily: 402, lv2: null, lv3: null },
  { name: '蛙儿子', daily: null, lv2: 203, lv3: null },
  { name: '企鹅冰冰', daily: null, lv2: null, lv3: 611 }
];

function drawRank(px, py, pw, ph) {
  txt('🏆', DW / 2, py + 58, 50, '#000');
  const title = state.rankTab === 'lv2' ? '第 2 关 · 困难'
    : state.rankTab === 'lv3' ? '第 3 关 · 炼狱' : '每日挑战 · ' + todayLabel();
  txt(title, DW / 2, py + 110, 30, '#4a3728');

  const tabs = [{ k: 'daily', t: '今日挑战' }, { k: 'lv2', t: '第 2 关' }, { k: 'lv3', t: '第 3 关' }];
  const tw = (pw - 80 - 20) / 3;
  tabs.forEach(function (t, i) {
    const x = px + 40 + i * (tw + 10);
    const on = state.rankTab === t.k;
    ctx.fillStyle = on ? '#ffd873' : 'rgba(255,255,255,.6)';
    rr(x, py + 138, tw, 56, 14); ctx.fill();
    ctx.strokeStyle = on ? '#e0a53f' : 'rgba(74,55,40,.28)'; ctx.lineWidth = 2;
    rr(x, py + 138, tw, 56, 14); ctx.stroke();
    txt(t.t, x + tw / 2, py + 166, 21, '#4a3728');
    if (hitOn) hits.push({ x: x, y: py + 138, w: tw, h: 56, fn: function () { state.rankTab = t.k; draw(); } });
  });

  const kind = state.rankTab;
  const mine = loadRec(kind);
  const rows = FRIENDS.map(function (f) { return { name: f.name, sec: f[kind] }; });
  rows.push({ name: '我', sec: mine ? mine.sec : null, me: true });
  rows.sort(function (a, b) {
    if (a.sec === null && b.sec === null) return a.me ? 1 : -1;
    if (a.sec === null) return 1;
    if (b.sec === null) return -1;
    return a.sec - b.sec;
  });

  rows.forEach(function (r, i) {
    const y = py + 212 + i * 60;
    ctx.fillStyle = r.me ? '#ffe8a8' : 'rgba(255,255,255,.72)';
    rr(px + 36, y, pw - 72, 52, 12); ctx.fill();
    ctx.strokeStyle = 'rgba(74,55,40,.22)'; ctx.lineWidth = 2;
    rr(px + 36, y, pw - 72, 52, 12); ctx.stroke();
    txt((i + 1) + '. ' + r.name, px + 56, y + 26, 22, '#4a3728', 'left');
    txt(r.sec === null ? '未通关' : r.sec + ' 秒', px + pw - 56, y + 26, 22, '#e0533f', 'right');
  });

  txt('示例数据 · 正式版需接入微信开放数据域', DW / 2, py + ph - 108, 18, '#a09480');
  cbtn(px + 40, py + ph - 78, pw - 80, 58, '关闭',
    function () { state.dialog = null; draw(); }, null, 24);
}

/* ---------------- 主绘制入口 ---------------- */
function draw() {
  hits = [];
  refreshPickable();
  hitOn = !state.dialog;
  ctx.fillStyle = '#2b2440';
  ctx.fillRect(0, 0, W, H);
  ctx.save();
  ctx.translate(OX, OY);
  ctx.scale(S, S);
  drawGame();
  if (state.dialog) {
    hitOn = true;
    drawDialog();
  }
  ctx.restore();
}

/* ---------------- 触摸 ---------------- */
wx.onTouchStart(function (e) {
  const t = e.touches && e.touches[0];
  if (!t) return;
  const lx = (t.clientX - OX) / S;
  const ly = (t.clientY - OY) / S;
  for (let i = hits.length - 1; i >= 0; i--) {
    const b = hits[i];
    if (lx >= b.x && lx <= b.x + b.w && ly >= b.y && ly <= b.y + b.h) {
      b.fn();
      return;
    }
  }
  if (state.dialog) return;
  const c = pickCard(lx, ly);
  if (c) pick(c);
});

setInterval(function () {
  if (state.toast && Date.now() > state.toastUntil) {
    state.toast = '';
    draw();
  }
}, 400);

loadLevel('lv1');
