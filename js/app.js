/* Napkin Sketch v2 - the page.
   Sketch pad (grid paper, 4 px = 1 mm) on the left/top, 3D view on the right/bottom, shared live through a room code.
   Only the pen holder draws, erases, types, moves; everyone zooms their own sketch and turns their own 3D view. */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';

const N = window.NAPKIN;
const PX_PER_MM = N.PX_PER_MM;
const $ = id => document.getElementById(id);
const status = t => { $('status').textContent = t; };
const params = new URLSearchParams(location.search);
const FAKE = params.get('fake') === '1';          // tests only: an in-memory database instead of Firebase
const store = (() => { try { return localStorage; } catch (e) { return null; } })();
// who this is: one id per browser tab (kept across reloads of that tab), so two tabs are two people
const tabStore = (() => { try { return sessionStorage; } catch (e) { return null; } })();
const NAME_KEY = 'napkin_name';

let room = null;                                   // the shared room once joined

// =====================================================================
// start screen: a name is required; Start makes a code, Join takes one
// =====================================================================
const nameIn = $('name'), codeIn = $('code');
try { nameIn.value = (store && store.getItem(NAME_KEY)) || ''; } catch (e) { /* ignore */ }
if (params.get('room')) codeIn.value = N.cleanCode(params.get('room'));
function refreshStart() {
  const ok = !!N.cleanName(nameIn.value);
  $('startBtn').disabled = !ok;
  $('joinBtn').disabled = !ok || !N.validCode(N.cleanCode(codeIn.value));
  if (!ok) $('startMsg').textContent = 'Type your name first.';
  else if ($('startMsg').textContent === 'Type your name first.') $('startMsg').textContent = '';
}
nameIn.addEventListener('input', refreshStart);
codeIn.addEventListener('input', () => { codeIn.value = N.cleanCode(codeIn.value).slice(0, 16); refreshStart(); });
codeIn.addEventListener('keydown', e => { if (e.key === 'Enter' && !$('joinBtn').disabled) $('joinBtn').click(); });
nameIn.addEventListener('keydown', e => { if (e.key === 'Enter' && !$('startBtn').disabled) (N.validCode(N.cleanCode(codeIn.value)) ? $('joinBtn') : $('startBtn')).click(); });
refreshStart();

// the database: real Firebase (loaded only when needed) or the test fake
const SDK = 'https://www.gstatic.com/firebasejs/10.12.2/';
let dbPromise = null;
function addScript(src) {
  return new Promise((ok, bad) => { const s = document.createElement('script'); s.src = src; s.async = false;
    s.onload = () => ok(); s.onerror = () => bad(new Error('load ' + src)); document.head.appendChild(s); });
}
function getDb() {
  if (dbPromise) return dbPromise;
  if (FAKE) {
    dbPromise = (N.FakeStore ? Promise.resolve() : addScript('js/fakedb.js')).then(() => {
      window.__napkinFakeStore = window.__napkinFakeStore || new N.FakeStore();
      return { db: window.__napkinFakeStore.client(), TS: N.FAKE_TS };
    });
  } else {
    dbPromise = (window.firebase && window.firebase.database ? Promise.resolve() :
      addScript(SDK + 'firebase-app-compat.js').then(() => addScript(SDK + 'firebase-database-compat.js')))
      .then(() => {
        const cfg = window.FAMILY_GAMES_FIREBASE;
        if (!cfg) throw new Error('no config');
        let app; try { app = firebase.app('napkin'); } catch (e) { app = firebase.initializeApp(cfg, 'napkin'); }
        return { db: app.database(), TS: firebase.database.ServerValue.TIMESTAMP };
      });
  }
  dbPromise.catch(() => { dbPromise = null; });
  return dbPromise;
}
function withTimeout(p, ms) { return Promise.race([p, new Promise((_, bad) => setTimeout(() => bad(new Error('timeout')), ms))]); }

async function enter(mode) {
  const name = N.cleanName(nameIn.value);
  if (!name) { refreshStart(); nameIn.focus(); return; }
  try { if (store) store.setItem(NAME_KEY, name); } catch (e) { /* ignore */ }
  $('startBtn').disabled = $('joinBtn').disabled = true;
  $('startMsg').textContent = mode === 'start' ? 'Making a room...' : 'Joining...';
  try {
    const { db, TS } = await withTimeout(getDb(), 20000);
    const me = { id: N.deviceId(tabStore), name };
    room = await withTimeout(N.openRoom(db, { mode, code: mode === 'join' ? codeIn.value : null, me, TS, onChange }), 20000);
    window.__napkinRoom = room;
    try { const u = new URL(location.href); u.searchParams.set('room', room.code); history.replaceState(null, '', u); } catch (e) { /* ignore */ }
    $('start').hidden = true; $('app').hidden = false;
    $('roomCode').textContent = room.code;
    sizePad(); sizeView(); refreshAll();
    status(room.canDraw() ? `Room ${room.code} is ready. Share the code. You have the pen: draw a shape (grid = 10 mm).`
      : `Joined room ${room.code}. ${room.penName() || 'Someone'} has the pen. Pinch or wheel to zoom; drag to look around.`);
  } catch (e) {
    const m = String(e && e.message || e);
    $('startMsg').textContent =
      m === 'noroom' ? 'No room with that code. Check the letters.' :
      m === 'taken' ? 'Could not get a free code. Try again.' :
      m === 'badcode' ? 'A code is 4 letters.' :
      /permission/i.test(m) ? 'The room server said no (database rules do not allow Napkin rooms yet).' :
      'Could not reach the room server. Check the internet and try again.';
    room = null;
    refreshStart();
  }
}
$('startBtn').onclick = () => enter('start');
$('joinBtn').onclick = () => enter('join');
$('leave').onclick = async () => {
  if (!room) return;
  const r = room; room = null;
  try { await r.leave(); } catch (e) { /* ignore */ }
  setMode('draw');
  shownInitial = false; lastPen = null; declinedSeen = false; clearTimeout(declineTimer); $('asks').hidden = true; wasFrozen = false; sketchView = null; stillSrc = null; v.s = 1; v.x = 0; v.y = 0; show({ parts: [] }, '#9aa3ad', '3D', null);
  $('app').hidden = true; $('start').hidden = false; $('startMsg').textContent = 'You left the room. Its sketch stays.';
  codeIn.value = r.code; refreshStart();
};
addEventListener('pagehide', () => { if (room) room.leave(); });

// =====================================================================
// room changes -> screen
// =====================================================================
let lastPen = null, shownInitial = false;
function onChange(kind, extra) {
  if (!room && kind !== 'joined') return;
  const r = room || window.__napkinRoom;
  if (!r) return;
  if (kind === 'strokes' || kind === 'labels') redraw();
  else if (kind === 'frozen') frozenChanged();
  else if (kind === 'people' || kind === 'pen' || kind === 'requests') refreshPen();
  else if (kind === 'depth') { if (document.activeElement !== $('depth')) $('depth').value = r.depth; }
  else if (kind === 'raw') {
    if (extra) return showInitial(r);
    if (!r.raw && !r.model) return clearedView(r);
    if (r.raw && r.raw.spec) { show(r.raw.spec, '#9aa3ad', 'Raw sketch (gray)', null);
      status(r.raw.by === r.me.name ? 'Raw shape shown. Sent for clean-up...' : `${r.raw.by} sent the sketch for clean-up. Raw shape shown (gray).`); }
  } else if (kind === 'model') {
    if (extra) return showInitial(r);
    if (r.model && r.model.parts.length) { show(r.model, '#3d8ef0', 'Cleaned-up model (blue)', r.model.note); status(r.model.note || 'The cleaned-up model is up.'); }
    else if (!r.model) clearedView(r);
  } else if (kind === 'status') status(r.online ? 'Back online.' : 'Offline: changes will send when the connection is back.');
}
function clearedView(r) {
  if (r.raw && r.raw.spec && r.raw.spec.parts.length) { show(r.raw.spec, '#9aa3ad', 'Raw sketch (gray)', null); return; }
  shownInitial = false; show({ parts: [] }, '#9aa3ad', '3D', null);
}
function showInitial(r) {
  if (shownInitial && model.children.length) return;
  if (r.model && r.model.parts.length) { show(r.model, '#3d8ef0', 'Cleaned-up model (blue)', r.model.note); shownInitial = true; }
  else if (r.raw && r.raw.spec && r.raw.spec.parts.length) { show(r.raw.spec, '#9aa3ad', 'Raw sketch (gray)', null); shownInitial = true; }
}
let wasFrozen = false, sketchView = null;
function frozenChanged() {
  const f = !!(room && room.frozen);
  if (f && !wasFrozen) {          // show the still, fitted to the pane; remember the sketch view
    sketchView = { s: v.s, x: v.x, y: v.y };
    const W = pad.clientWidth || 1, H = pad.clientHeight || 1, k = Math.min(W / room.frozen.w, H / room.frozen.h) * 0.95;
    v.s = k; v.x = (W - room.frozen.w * k) / 2; v.y = (H - room.frozen.h * k) / 2;
    if (!room.canDraw()) status((room.frozen.by || 'Someone') + ' froze the 3D view to mark it up.');
  } else if (!f && wasFrozen) {   // back to the hand sketch, same zoom as before
    if (sketchView) Object.assign(v, sketchView);
    cur = null; drag = null;
  }
  wasFrozen = f;
  $('lefttag').textContent = f ? '3D still: mark it up, then Send' : 'Sketch';
  refreshPen(); redraw();
}
function refreshAll() { frozenChanged(); refreshPen(); redraw(); if (room) { $('depth').value = room.depth; showInitial(room); } }
function refreshPen() {
  if (!room) return;
  const mine = room.canDraw(), who = room.penName();
  const here = Object.keys(room.people).length;
  $('penChip').textContent = (mine ? 'Pen: you' : 'Pen: ' + (who || 'nobody')) + ' \u00b7 ' + here + ' here';
  $('takePen').hidden = !room.canTakePen();
  for (const el of document.querySelectorAll('.tool')) el.disabled = !mine;
  // without the pen the bar shows only what a viewer can use; the full toolbar comes back with the pen
  $('bar').classList.toggle('viewer', !mine);
  refreshRequests(mine);
  const fr = !!room.frozen;
  $('go').hidden = fr; $('freeze').hidden = fr; $('send').hidden = !fr; $('unfreeze').hidden = !fr;
  if (lastPen !== null && lastPen !== room.pen) {
    if (mine) status('You have the pen now. Draw, type, move or erase.');
    else status((who || 'Nobody') + ' has the pen.');
  }
  if (!mine && (erasing || typing || moving)) setMode('draw', true);
  if (!mine) { cur = null; drag = null; $('confirm').hidden = true; }
  lastPen = room.pen;
  if (!$('people').hidden) fillPeople();
  pad.style.cursor = !mine ? 'grab' : erasing ? 'cell' : typing ? 'text' : moving ? 'move' : 'crosshair';
}

// people list: everyone by name; the pen holder taps a name to pass the pen
function fillPeople() {
  if (!room) return;
  const mine = room.canDraw(), ids = Object.keys(room.people).sort((a, b) => room.people[a].n.localeCompare(room.people[b].n));
  $('plist').innerHTML = '';
  for (const id of ids) {
    const b = document.createElement('button');
    const tags = [id === room.me.id ? 'you' : '', id === room.pen ? 'has the pen' : ''].filter(Boolean).join(', ');
    b.textContent = room.people[id].n + (tags ? ` (${tags})` : '');
    b.dataset.id = id;
    b.disabled = !mine || id === room.me.id;
    if (mine && id !== room.me.id) { b.className = 'go'; b.onclick = () => { try { room.passPen(id); $('people').hidden = true; status('You passed the pen to ' + room.people[id].n + '.'); } catch (e) { status('They left the room.'); fillPeople(); } }; }
    $('plist').appendChild(b);
  }
  $('phint').textContent = mine ? 'Tap a name to pass the pen.' : room.canTakePen() ? 'The pen holder left. Tap "Take the pen" on the bar.' : 'Only the pen holder can pass the pen.';
}
// "Request pen": a viewer asks; the holder gets a small notice (a queue if several ask) with Pass pen / Not now
let declinedSeen = false, declineTimer = 0;
function refreshRequests(mine) {
  const mineReq = room.myRequest();
  $('reqPen').hidden = mine || room.canTakePen();
  if (mineReq && mineReq.no) {
    $('reqPen').textContent = 'Not now'; $('reqPen').disabled = true;
    if (!declinedSeen) {
      declinedSeen = true;
      status((room.penName() || 'The pen holder') + ' said "Not now".');
      clearTimeout(declineTimer);
      declineTimer = setTimeout(() => { declinedSeen = false; if (room) room.dropRequest(); }, 4000);
    }
  } else {
    if (!mineReq) { declinedSeen = false; clearTimeout(declineTimer); }
    $('reqPen').textContent = mineReq ? 'Pen requested' : 'Request pen';
    $('reqPen').disabled = !!mineReq;
  }
  const asks = mine ? room.penRequests() : [], box = $('asks');
  box.hidden = !asks.length;
  box.innerHTML = '';
  for (const q of asks.slice(0, 3)) {
    const row = document.createElement('div'); row.className = 'ask'; row.dataset.id = q.id;
    const t = document.createElement('span'); t.textContent = q.n + ' wants the pen';
    const yes = document.createElement('button'); yes.className = 'go pass'; yes.textContent = 'Pass pen';
    yes.onclick = () => { try { room.answerRequest(q.id, true); status('You passed the pen to ' + q.n + '.'); } catch (e) { status('They left the room.'); refreshPen(); } };
    const no = document.createElement('button'); no.className = 'notnow'; no.textContent = 'Not now';
    no.onclick = () => { try { room.answerRequest(q.id, false); } catch (e) { /* lost the pen */ } };
    row.append(t, yes, no); box.appendChild(row);
  }
  if (asks.length > 3) { const m = document.createElement('div'); m.className = 'more'; m.textContent = '+' + (asks.length - 3) + ' more waiting'; box.appendChild(m); }
}
$('reqPen').onclick = async () => {
  if (!room || room.canDraw()) return;
  if (await room.requestPen()) status('Asked ' + (room.penName() || 'the pen holder') + ' for the pen.');
};
$('penChip').onclick = () => { fillPeople(); $('people').hidden = false; };
$('pclose').onclick = () => { $('people').hidden = true; };
$('people').addEventListener('click', e => { if (e.target === $('people')) $('people').hidden = true; });
$('takePen').onclick = async () => { if (room && await room.takePen()) status('You took the pen.'); };
$('roomChip').onclick = async () => {
  if (!room) return;
  const u = new URL(location.href); u.search = ''; u.searchParams.set('room', room.code);
  try { await navigator.clipboard.writeText(u.toString()); status('Link copied: ' + u); } catch (e) { status('Room code ' + room.code + '  Link: ' + u); }
};

// =====================================================================
// sketch pad (v1, with strokes and labels kept in the room)
// =====================================================================
const pad = $('pad'), ctx = pad.getContext('2d');
let drag = null, moving = false, cur = null, erasing = false, typing = false, typed = '';
let penColor = 'k';                                // 'k' black, 'r' red (redline: "change this")
const v = { s: 1, x: 0, y: 0 };                    // screen = world * s + (x, y). World px: 4 px = 1 mm
// which layer the left pane shows: 's' the hand sketch, or 'f' marks on a frozen still of the 3D view
const layer = () => (room && room.frozen ? 'f' : 's');
const INK = { k: '#111', r: '#d0021b' }, TEXT = { k: '#0a3d91', r: '#d0021b' };
function strokes() {
  if (!room) return [];
  return room.strokeList(layer()).map(s => (drag && drag.kind === 's' && drag.id === s.id) ? Object.assign({}, s, { pts: drag.pts }) : s);
}
function labels() {
  if (!room) return [];
  return room.labelList(layer()).map(L => (drag && drag.kind === 'l' && drag.id === L.id) ? Object.assign({}, L, { x: drag.x, y: drag.y }) : L);
}
// the frozen still as a picture (loaded once per still)
let stillImg = null, stillSrc = null;
function still() {
  const f = room && room.frozen;
  if (!f) return null;
  if (stillSrc !== f.src) { stillSrc = f.src; stillImg = new Image(); stillImg.onload = () => redraw(); stillImg.src = f.src; }
  return stillImg.complete && stillImg.naturalWidth ? { img: stillImg, w: f.w, h: f.h } : { img: null, w: f.w, h: f.h };
}
function sizePad() {
  const r = pad.getBoundingClientRect(), d = devicePixelRatio || 1;
  pad.width = Math.max(1, r.width * d); pad.height = Math.max(1, r.height * d); redraw();
}
function paint(c, view, w, h, dpr, S, L, pic) {
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.fillStyle = pic ? '#e9edf2' : '#fff'; c.fillRect(0, 0, w, h);
  c.setTransform(dpr * view.s, 0, 0, dpr * view.s, dpr * view.x, dpr * view.y);
  if (pic) {   // the frozen 3D still instead of grid paper
    if (pic.img) c.drawImage(pic.img, 0, 0, pic.w, pic.h); else { c.fillStyle = '#1d2126'; c.fillRect(0, 0, pic.w, pic.h); }
    paintMarks(c, view, S, L); return;
  }
  const step = 10 * PX_PER_MM, x0 = -view.x / view.s, y0 = -view.y / view.s, x1 = x0 + w / view.s, y1 = y0 + h / view.s;
  c.lineWidth = 1 / view.s;
  const minor = view.s > 3 ? 1 * PX_PER_MM : 0;   // 1 mm lines when zoomed way in
  if (minor) { c.strokeStyle = '#f3f6fa';
    for (let x = Math.floor(x0 / minor) * minor; x < x1; x += minor) { c.beginPath(); c.moveTo(x, y0); c.lineTo(x, y1); c.stroke(); }
    for (let y = Math.floor(y0 / minor) * minor; y < y1; y += minor) { c.beginPath(); c.moveTo(x0, y); c.lineTo(x1, y); c.stroke(); } }
  for (let x = Math.floor(x0 / step) * step; x < x1; x += step) { c.strokeStyle = Math.round(x / step) % 5 ? '#e8eef5' : '#c9d6e6'; c.beginPath(); c.moveTo(x, y0); c.lineTo(x, y1); c.stroke(); }
  for (let y = Math.floor(y0 / step) * step; y < y1; y += step) { c.strokeStyle = Math.round(y / step) % 5 ? '#e8eef5' : '#c9d6e6'; c.beginPath(); c.moveTo(x0, y); c.lineTo(x1, y); c.stroke(); }
  paintMarks(c, view, S, L);
}
// S: [{pts, c}], L: labels with c. Black or red.
function paintMarks(c, view, S, L) {
  c.lineWidth = 3 / Math.max(1, view.s); c.lineCap = c.lineJoin = 'round';
  for (const st of S) { c.strokeStyle = INK[st.c] || INK.k; c.beginPath(); st.pts.forEach((p, i) => i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])); c.stroke(); }
  c.textBaseline = 'middle';
  for (const lb of L) { c.fillStyle = TEXT[lb.c] || TEXT.k; c.font = `600 ${lb.size}px Consolas, monospace`; c.fillText(lb.text, lb.x, lb.y); }
}
function redraw() {
  const S = strokes().map(s => ({ pts: s.pts, c: s.c })); if (cur) S.push({ pts: cur, c: penColor });
  paint(ctx, v, pad.clientWidth, pad.clientHeight, devicePixelRatio || 1, S, labels(), still());
}
// whole drawing at 1:1 scale, for the clean-up request (same scale whatever the zoom)
function snapshot() {
  const S = strokes().map(s => ({ pts: s.pts, c: s.c })), L = labels(), box = N.snapBox(S.map(s => s.pts), L);
  if (!box) return { png: pad.toDataURL('image/png'), px_per_mm: PX_PER_MM };
  let k = 1;
  const big = Math.max(box.w, box.h); if (big > 4000) k = 4000 / big;   // very large drawings: shrink, and say so
  const off = document.createElement('canvas'); off.width = Math.ceil(box.w * k); off.height = Math.ceil(box.h * k);
  paint(off.getContext('2d'), { s: k, x: -box.x0 * k, y: -box.y0 * k }, off.width, off.height, 1, S, L);
  return { png: off.toDataURL('image/png'), px_per_mm: PX_PER_MM * k, origin_px: [box.x0, box.y0] };
}
const toWorld = e => { const r = pad.getBoundingClientRect(); return [(e.clientX - r.left - v.x) / v.s, (e.clientY - r.top - v.y) / v.s]; };
function zoomAt(sx, sy, f) { const ns = Math.min(20, Math.max(0.2, v.s * f)); f = ns / v.s;
  v.x = sx - (sx - v.x) * f; v.y = sy - (sy - v.y) * f; v.s = ns; redraw(); }
const hitLabel = p => labels().slice().reverse().find(L => N.labelHit(L, p));
const hitStroke = p => strokes().slice().reverse().find(s => N.strokeHit(s.pts, p, v.s));
function eraseAt(p) {
  if (!room || !room.canDraw()) return;
  const sIds = strokes().filter(s => N.strokeHit(s.pts, p, v.s)).map(s => s.id);
  const lIds = labels().filter(L => N.labelHit(L, p)).map(L => L.id);
  if (sIds.length || lIds.length) room.erase(sIds, lIds, layer());
}
// one finger / pen / mouse = draw or erase (pen holder) or look around (others); two fingers = pinch zoom + pan; wheel = zoom
const ptrs = new Map(); let pinch = null, pan = null;
function pinchState() { const [a, b] = [...ptrs.values()]; const r = pad.getBoundingClientRect();
  return { d: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2 - r.left, cy: (a.y + b.y) / 2 - r.top }; }
pad.addEventListener('pointerdown', e => {
  if (!room) return;
  pad.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (ptrs.size === 2) { cur = null; drag = null; pan = null; pinch = pinchState(); redraw(); return; }
  if (ptrs.size > 2 || e.button === 2) return;
  if (!room.canDraw() || e.button === 1) { pan = { x: e.clientX, y: e.clientY }; return; }
  { const p = toWorld(e), L = (typing || moving) && hitLabel(p), S = moving && !L && hitStroke(p);
    if (L) { drag = { kind: 'l', id: L.id, x: L.x, y: L.y, last: p, layer: layer() }; return; }
    if (S) { drag = { kind: 's', id: S.id, pts: S.pts.map(q => [q[0], q[1]]), last: p, layer: layer() }; return; } }
  if (moving) return;
  if (typing) {
    if (typed.trim()) { const [x, y] = toWorld(e); room.addLabel(typed, x, y, 24 / v.s, penColor, layer()); typed = ''; showTyped(); }
    return;
  }
  if (erasing) eraseAt(toWorld(e)); else cur = [toWorld(e)];
});
pad.addEventListener('pointermove', e => {
  if (!ptrs.has(e.pointerId)) return;
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (ptrs.size === 2 && pinch) { const n = pinchState();
    v.x += n.cx - pinch.cx; v.y += n.cy - pinch.cy; zoomAt(n.cx, n.cy, n.d / (pinch.d || 1)); pinch = n; return; }
  if (ptrs.size === 1 && pan) { v.x += e.clientX - pan.x; v.y += e.clientY - pan.y; pan = { x: e.clientX, y: e.clientY }; redraw(); return; }
  if (ptrs.size === 1 && drag) { const p = toWorld(e), dx = p[0] - drag.last[0], dy = p[1] - drag.last[1]; drag.last = p;
    if (drag.kind === 'l') { drag.x += dx; drag.y += dy; } else for (const q of drag.pts) { q[0] += dx; q[1] += dy; }
    redraw(); return; }
  if (ptrs.size !== 1 || typing || moving) return;
  if (erasing) { eraseAt(toWorld(e)); return; }
  if (cur) { cur.push(toWorld(e)); redraw(); }
});
const end = e => {
  ptrs.delete(e.pointerId); if (ptrs.size < 2) pinch = null; pan = null;
  if (drag && room && room.canDraw()) {
    const d = drag; drag = null;
    try { if (d.kind === 'l') room.moveLabel(d.id, d.x, d.y, d.layer); else room.moveStroke(d.id, d.pts, d.layer); } catch (err) { /* lost the pen mid-drag */ }
  }
  drag = null;
  if (cur && cur.length > 2 && room && room.canDraw()) { try { room.addStroke(cur, penColor, layer()); } catch (err) { /* lost the pen */ } }
  cur = null; redraw();
};
pad.addEventListener('pointerup', end); pad.addEventListener('pointercancel', end);
pad.addEventListener('wheel', e => { e.preventDefault(); const r = pad.getBoundingClientRect();
  zoomAt(e.clientX - r.left, e.clientY - r.top, e.deltaY < 0 ? 1.15 : 1 / 1.15); }, { passive: false });
pad.addEventListener('contextmenu', e => e.preventDefault());

function setMode(m, quiet) {
  erasing = m === 'erase'; typing = m === 'type'; moving = m === 'move';
  for (const k of ['draw', 'erase', 'type', 'move']) $(k).classList.toggle('go', k === m);
  $('keys').hidden = !typing;
  pad.style.cursor = room && !room.canDraw() ? 'grab' : erasing ? 'cell' : typing ? 'text' : moving ? 'move' : 'crosshair';
  if (!quiet) status(erasing ? 'Eraser: touch any line or text to remove it.' : typing ? 'Type: enter text, tap the sketch to place it. Drag any text to move it.' : moving ? 'Move: drag any line or text.' : 'Draw mode.');
}
$('draw').onclick = () => setMode('draw');
$('erase').onclick = () => setMode('erase');
$('move').onclick = () => setMode('move');
$('type').onclick = () => setMode(typing ? 'draw' : 'type');

// on-screen keypad (numbers first, ABC for letters); a physical keyboard also works
const NUM = ['7','8','9','Ø','4','5','6','R','1','2','3','M','.','0','-','x','±','°','"','mm','ABC:wide','space:wide','⌫:wide'];
const ABC = 'QWERTYUIOP ASDFGHJKL ZXCVBNM'.split(' ').flatMap(r => r.split('')).concat(['/','123:wide','space:wide','⌫:wide']);
let keyset = NUM;
function buildKeys() {
  $('kpad').style.gridTemplateColumns = keyset === NUM ? 'repeat(4, 1fr)' : 'repeat(10, 1fr)';
  $('kpad').innerHTML = keyset.map(k => { const [t, w] = k.split(':'); return `<button data-k="${t}" class="${w || ''}">${t}</button>`; }).join('');
}
function showTyped() { $('kshow').textContent = typed || ' '; }
function key(k) {
  if (k === 'close') return setMode('draw');
  if (k === 'ABC') { keyset = ABC; return buildKeys(); }
  if (k === '123') { keyset = NUM; return buildKeys(); }
  if (k === '⌫') typed = typed.slice(0, -1); else if (typed.length < 40) typed += k === 'space' ? ' ' : k;
  showTyped();
}
$('keys').addEventListener('click', e => { const b = e.target.closest('button'); if (b) key(b.dataset.k); });
addEventListener('keydown', e => { if (!typing || document.activeElement === $('depth')) return;
  if (e.key === 'Backspace') { key('⌫'); e.preventDefault(); }
  else if (e.key === 'Escape') setMode('draw');
  else if (e.key.length === 1) key(e.key === ' ' ? 'space' : e.key.toUpperCase()); });
buildKeys(); showTyped();
$('fit').onclick = () => { v.s = 1; v.x = 0; v.y = 0; redraw(); };
// "Start over": an in-page confirm (no browser pop-up), then the whole room goes blank for everyone
$('startOver').onclick = () => { if (room && room.canDraw()) $('confirm').hidden = false; };
$('cno').onclick = () => { $('confirm').hidden = true; };
$('confirm').addEventListener('click', e => { if (e.target === $('confirm')) $('confirm').hidden = true; });
$('cyes').onclick = async () => {
  $('confirm').hidden = true;
  if (!room || !room.canDraw()) return;
  try { await room.startOver(); setMode('draw', true); status('Started over: a blank sheet for everyone.'); }
  catch (e) { status('Could not start over. Check the internet and try again.'); }
};
$('undo').onclick = () => { if (room && room.canDraw()) room.undo(layer()); };
$('clear').onclick = () => { if (room && room.canDraw() && confirm(layer() === 'f' ? 'Clear the marks on the still for everyone?' : 'Clear the sketch for everyone in the room?')) room.clear(layer()); };
function setColor(c) { penColor = c; $('black').classList.toggle('go', c === 'k'); $('red').classList.toggle('go', c === 'r');
  status(c === 'r' ? 'Red pen: redline what should change.' : 'Black pen.'); }
$('black').onclick = () => setColor('k');
$('red').onclick = () => setColor('r');
$('depth').addEventListener('change', () => { if (room && room.canDraw()) room.setDepth(+$('depth').value || 10); });

// =====================================================================
// 3D view (v1)
// =====================================================================
const right = $('right');
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: false });
right.appendChild(renderer.domElement);
const scene = new THREE.Scene(); scene.background = new THREE.Color('#1d2126');
const cam = new THREE.PerspectiveCamera(40, 1, 0.1, 5000);
cam.position.set(80, -120, 120); cam.up.set(0, 0, 1);
const controls = new OrbitControls(cam, renderer.domElement);
scene.add(new THREE.HemisphereLight('#ffffff', '#445', 1.2));
const sun = new THREE.DirectionalLight('#fff', 1.6); sun.position.set(1, 2, 3); scene.add(sun);
const grid = new THREE.GridHelper(400, 40, '#556', '#333a44'); grid.rotation.x = Math.PI / 2; scene.add(grid);
let model = new THREE.Group(); scene.add(model);

function sizeView() {
  const r = right.getBoundingClientRect();
  if (!r.width || !r.height) return;
  renderer.setPixelRatio(devicePixelRatio); renderer.setSize(r.width, r.height);
  cam.aspect = r.width / r.height; cam.updateProjectionMatrix();
}
function shapeFrom(outline, holes) {
  const vv = pts => pts.map(p => new THREE.Vector2(p[0], p[1]));
  const sh = new THREE.Shape(vv(N.area(outline) < 0 ? outline.slice().reverse() : outline));
  for (const h of holes) sh.holes.push(new THREE.Path(vv(N.area(h) > 0 ? h.slice().reverse() : h)));
  return sh;
}
function show(spec, color, label, note) {
  scene.remove(model); model = new THREE.Group();
  for (const p of (spec && spec.parts) || []) {
    try {
      const outline = p.outline || N.circle(p.circle);
      const holes = (p.holes || []).map(h => Array.isArray(h) ? h : N.circle(h));
      const geo = new THREE.ExtrudeGeometry(shapeFrom(outline, holes), { depth: p.depth || 10, bevelEnabled: false, curveSegments: 48 });
      const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: p.color || color, roughness: .55, metalness: .1 }));
      if (p.z) m.position.z = p.z;
      model.add(m);
    } catch (e) { /* skip a bad part */ }
  }
  scene.add(model);
  $('viewtag').textContent = label;
  $('note').hidden = !note; $('note').textContent = note || '';
  const box = new THREE.Box3().setFromObject(model);
  if (box.isEmpty()) return;
  const c = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3()).length();
  controls.target.copy(c); cam.position.set(c.x + s * .6, c.y - s * .9, c.z + s * .9); cam.up.set(0, 0, 1); controls.update();
}
renderer.setAnimationLoop(() => { controls.update(); renderer.render(scene, cam); });

// =====================================================================
// buttons
// =====================================================================
$('go').onclick = async () => {
  if (!room || !room.canDraw()) return;
  const S = strokes();
  if (!S.length) { status('Draw something first.'); return; }
  const depth = +$('depth').value || 10;
  const spec = N.sketchToSpec(S.map(s => s.pts), depth);
  show(spec, '#9aa3ad', 'Raw sketch (gray)', null);
  status('Raw shape shown. Sending for clean-up...');
  try {
    const shot = snapshot();
    const n = await room.makeIt3D({ png: shot.png, px_per_mm: PX_PER_MM, png_px_per_mm: shot.px_per_mm, depth,
      strokes: S.map(s => s.pts.map(p => [Math.round(p[0]), Math.round(p[1])])), stroke_colors: S.map(s => s.c),
      labels: labels().map(L => ({ text: L.text, x: L.x, y: L.y, size: L.size, c: L.c })), raw_spec: spec });
    status(`Sent as sketch ${n}. Waiting for the cleaned-up model...`);
  } catch (e) { status('Could not send the sketch. Check the internet and try again.'); }
};
// "Freeze and draw": a still of the live 3D view becomes a temporary sheet on the left (the 3D stays live)
$('freeze').onclick = async () => {
  if (!room || !room.canDraw()) return;
  if (!model.children.length) { status('Make it 3D first, then freeze it.'); return; }
  renderer.render(scene, cam);
  const src = renderer.domElement, big = Math.max(src.width, src.height), k = Math.min(1, 1200 / big);
  const off = document.createElement('canvas'); off.width = Math.round(src.width * k); off.height = Math.round(src.height * k);
  off.getContext('2d').drawImage(src, 0, 0, off.width, off.height);
  try { await room.freeze(off.toDataURL('image/jpeg', 0.85), off.width, off.height); status('Frozen. Draw or type on the still (red pen helps), then Send.'); }
  catch (e) { status('Could not freeze. Check the internet and try again.'); }
};
$('send').onclick = async () => {
  if (!room || !room.canDraw() || !room.frozen) return;
  const pic = still();
  if (!pic || !pic.img) { status('The still is still loading. Try again in a moment.'); return; }
  const S = strokes(), L = labels();
  if (!S.length && !L.length) { status('Mark up the still first.'); return; }
  const off = document.createElement('canvas'); off.width = pic.w; off.height = pic.h;
  paint(off.getContext('2d'), { s: 1, x: 0, y: 0 }, pic.w, pic.h, 1, S.map(s => ({ pts: s.pts, c: s.c })), L, pic);
  try {
    const n = await room.makeIt3D({ type: 'markup', png: off.toDataURL('image/png'), image_w: pic.w, image_h: pic.h,
      strokes: S.map(s => ({ c: s.c, pts: s.pts.map(p => [Math.round(p[0]), Math.round(p[1])]) })),
      labels: L.map(lb => ({ text: lb.text, x: lb.x, y: lb.y, size: lb.size, c: lb.c })),
      model: room.model ? { name: room.model.name || '', note: room.model.note || '' } : null });
    status(`Markup sent as request ${n}. Waiting for the updated model...`);
  } catch (e) { status('Could not send. Check the internet and try again.'); }
};
$('unfreeze').onclick = () => { if (room && room.canDraw()) room.unfreeze(); };
$('stl').onclick = () => {
  if (!model.children.length) { status('Make it 3D first.'); return; }
  const data = new STLExporter().parse(model, { binary: true });
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data])); a.download = 'sketch_part.stl'; a.click();
};
// full screen (Android, desktop, iPad). iPhone Safari has none: Add to Home Screen opens full screen instead.
const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;
$('fs').onclick = async () => {
  const de = document.documentElement;
  try {
    if (fsEl()) await (document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen());
    else if (de.requestFullscreen) await de.requestFullscreen();
    else if (de.webkitRequestFullscreen) de.webkitRequestFullscreen();
    else status('Full screen: use Share > Add to Home Screen, then open it from the home screen.');
  } catch (e) { status('Full screen is not allowed here. Try Add to Home Screen.'); }
};
const fsChange = () => { $('fs').innerHTML = fsEl() ? '<span class="long">Exit full screen</span><span class="short">Exit full</span>' : '<span class="long">Full screen</span><span class="short">Full</span>'; setTimeout(() => { sizePad(); sizeView(); }, 100); };
document.addEventListener('fullscreenchange', fsChange); document.addEventListener('webkitfullscreenchange', fsChange);

// =====================================================================
// layout: drag the divider to resize; or picture in picture (one pane big, the other small, look-only) with Swap
// =====================================================================
const mainEl = $('main'), divider = $('divider');
const LAYOUT_KEY = 'napkin_layout';
let lay = { split: 50, pip: false, big: 'left' };
try { lay = Object.assign(lay, JSON.parse((store && store.getItem(LAYOUT_KEY)) || '{}')); } catch (e) { /* ignore */ }
function applyLayout() {
  lay.split = Math.min(85, Math.max(15, +lay.split || 50));
  mainEl.style.setProperty('--split', lay.split + '%');
  mainEl.classList.toggle('pip', !!lay.pip);
  $('left').classList.toggle('small', !!lay.pip && lay.big !== 'left');
  $('right').classList.toggle('small', !!lay.pip && lay.big === 'left');
  // long labels on wide screens, short ones on narrow screens (style.css)
  $('layout').innerHTML = lay.pip ? '<span class="long">Split view</span><span class="short">Split</span>' : '<span class="long">Picture in picture</span><span class="short">PiP</span>';
  $('swap').hidden = !lay.pip;
  try { if (store) store.setItem(LAYOUT_KEY, JSON.stringify(lay)); } catch (e) { /* ignore */ }
  sizePad(); sizeView();
}
const portrait = () => matchMedia('(orientation: portrait)').matches;
let divDrag = null;
divider.addEventListener('pointerdown', e => { divider.setPointerCapture(e.pointerId); divDrag = e.pointerId; e.preventDefault(); });
divider.addEventListener('pointermove', e => {
  if (divDrag !== e.pointerId) return;
  const r = mainEl.getBoundingClientRect();
  lay.split = portrait() ? (e.clientY - r.top) / r.height * 100 : (e.clientX - r.left) / r.width * 100;
  applyLayout();
});
const divEnd = e => { if (divDrag === e.pointerId) divDrag = null; };
divider.addEventListener('pointerup', divEnd); divider.addEventListener('pointercancel', divEnd);
divider.addEventListener('dblclick', () => { lay.split = 50; applyLayout(); });
$('layout').onclick = () => { lay.pip = !lay.pip; applyLayout(); };
$('swap').onclick = () => { lay.big = lay.big === 'left' ? 'right' : 'left'; applyLayout(); };
applyLayout();

addEventListener('resize', () => { sizePad(); sizeView(); });
new ResizeObserver(() => { sizePad(); sizeView(); }).observe($('main'));

// offline copy of the page (not in test mode)
if ('serviceWorker' in navigator && !FAKE && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').catch(() => { /* fine without it */ });
}

// for the checks: read-only peeks
window.NAPKIN_DEBUG = {
  room: () => room, view: () => ({ s: v.s, x: v.x, y: v.y }),
  modelParts: () => model.children.length, viewTag: () => $('viewtag').textContent, note: () => $('note').textContent,
  status: () => $('status').textContent, layout: () => Object.assign({}, lay), mode: () => (erasing ? 'erase' : typing ? 'type' : moving ? 'move' : 'draw'), layer: () => layer(), color: () => penColor
};
