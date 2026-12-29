/* Napkin Sketch - watch-me sessions (N-109).
   With a yes from the room's owner (or Mike), for one session: a list of what was pressed (button ids and a few data values
   that name things, like a tool or a pane), which tool was picked, which pane became the big one, and which menus and
   sheets opened and were closed with or without a choice, each with its time. Never the sketch, never where on the sheet,
   never chat or typed text, never what a box says. Stop, then Send to Claude (or Throw away).
   Made by js/app.js (makeWatch, which also decides who may record: never in kids' rooms); sent with
   room.sideRequest('watch', ...) in js/room.js; watch_rooms.py saves it and prints WATCH <CODE> <n> <readable .txt>. */

const MAX_MS = 30 * 60 * 1000;           // a session stops by itself after 30 minutes
const MAX_CHARS = 17000;                 // and when the record would pass this (a request holds at most 20,000 characters)
const KINDS = ['tap', 'drag', 'open', 'back', 'close', 'pane', 'tool', 'focus'];
// data-* values that name a thing on the page, never content: tool, most-used tool, pane, axis, view, menu, dock side, unit
const NAMED_DATA = ['t', 'mu', 'pane', 'st', 'mvaxis', 'view', 'menu', 'dk', 'axis', 'u'];
// menus, sheets and boxes whose opening and closing are noted (closing with no press inside = "back")
const OVERLAY_IDS = ['confirm', 'people', 'history', 'pages', 'lwin', 'sbox', 'sheet', 'keys', 'statusPop', 'asks', 'wipe'];
const PANES = [['.menu', 'menu'], ['#confirm', 'confirm'], ['#sbox', 'toolbox'], ['#tbx', 'toolbox'], ['#sheet', 'sheet'], ['#keys', 'keypad'],
  ['.pipbar', 'strip'], ['#tb3d', '3d tools'], ['#panePick', 'picker'], ['.wtab', 'dock'], ['#bar', 'bar'], ['#chatpane', 'chat'], ['#left', '2d'], ['#right', '3d'], ['#lwin', 'layers'], ['#people', 'people']];

export function makeWatch(A) {
  const W = { state: 'off' };            // off | on | done (stopped, waiting for Send or Throw away)
  let t0 = 0, last = 0, names = [], nameAt = new Map(), panes = [], paneAt = new Map(), ev = [], chars = 0, timer = 0, tick = 0;
  let down = null, open = new Map(), lastPane = '', lastTool = '', secs = 0;

  // ---------- the badge: Recording m:ss and Stop; then Send to Claude / Throw away. It sits in the top bar, before the
  // status line (it takes room there instead of covering buttons that are being recorded) ----------
  const badge = document.createElement('div');
  badge.id = 'watchBadge'; badge.hidden = true; badge.setAttribute('role', 'status');
  badge.innerHTML = '<span id="watchDot" aria-hidden="true">&#9679;</span><span id="watchText"></span>'
    + '<button type="button" id="watchStop">Stop</button><button type="button" id="watchSend" class="go">Send to Claude</button>'
    + '<button type="button" id="watchDrop">Throw away</button>';
  const st = document.getElementById('status');
  if (st) st.before(badge); else document.body.appendChild(badge);
  const q = s => badge.querySelector(s);
  q('#watchStop').onclick = () => stop('Stopped.');
  q('#watchSend').onclick = () => send();
  q('#watchDrop').onclick = () => { reset(); A.status('Thrown away: nothing was sent.'); };
  const clock = s => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
  function paint() {
    badge.hidden = W.state === 'off';
    badge.classList.toggle('done', W.state === 'done');
    const n = ev.length / 4;
    const txt = q('#watchText');
    txt.replaceChildren();
    const word = document.createElement('span'); word.className = 'wlong';
    word.textContent = W.state === 'on' ? 'Recording ' : 'Recorded ';
    txt.append(word, W.state === 'on' ? clock((performance.now() - t0) / 1000) : clock(secs) + ', ' + n + (n === 1 ? ' step' : ' steps'));
    txt.setAttribute('aria-label', txt.textContent);          // the whole words, also on a phone (where Recording is not shown)
    q('#watchStop').hidden = W.state !== 'on';
    q('#watchSend').hidden = q('#watchDrop').hidden = W.state !== 'done';
  }

  // ---------- what is noted ----------
  function idx(map, list, v) {
    let i = map.get(v);
    if (i === undefined) { i = list.length; list.push(v); map.set(v, i); chars += v.length + 3; }
    return i;
  }
  function note(kind, name, pane, at) {
    if (W.state !== 'on') return;
    const t = Math.round(((at || performance.now()) - t0) / 10);          // hundredths of a second since the start
    const row = [Math.max(0, t - last), KINDS.indexOf(kind), idx(nameAt, names, String(name).slice(0, 60)), idx(paneAt, panes, pane)];
    last = Math.max(last, t);
    ev.push(...row); chars += row.join(',').length + 1;
    if (chars > MAX_CHARS) stop('The recording is full, so it stopped.');
  }
  function paneOf(el) {
    for (const [sel, name] of PANES) if (el.closest(sel)) return name;
    return 'page';
  }
  // a name for what was pressed: its id, or a named data value; never its text or value
  function nameOf(t) {
    if (t.closest('#keys')) return 'keypad';
    if (t.closest('#clist')) return 'chat:line';
    const li = t.closest('#pvlist > li');
    if (li) return 'parts:row' + [...li.parentNode.children].indexOf(li) + (t.closest('.pveye') ? ':eye' : '');
    const el = t.closest('button, input, select, textarea, a, canvas, [role="button"], [id]') || t;
    if (el.id) return '#' + el.id;
    for (let e = el; e && e !== document.body; e = e.parentElement) {
      for (const k of NAMED_DATA) if (e.dataset && e.dataset[k] !== undefined && /^[\w-]{1,24}$/.test(e.dataset[k])) return '[' + k + '=' + e.dataset[k] + ']';
      if (e.id) return el.tagName.toLowerCase() + ' in #' + e.id;
    }
    return el.tagName.toLowerCase();
  }
  const mine = t => !!t.closest('#watchBadge');
  addEventListener('pointerdown', e => {
    if (W.state !== 'on' || !e.isPrimary || !(e.target instanceof Element) || mine(e.target)) return;
    down = { t: performance.now(), x: e.clientX, y: e.clientY, name: nameOf(e.target), pane: paneOf(e.target), moved: 0 };
    for (const [id, o] of open) { const box = document.getElementById(id); if (box && box.contains(e.target)) o.chose = true; }
  }, true);
  addEventListener('pointermove', e => { if (down && e.isPrimary) down.moved = Math.max(down.moved, Math.hypot(e.clientX - down.x, e.clientY - down.y)); }, true);
  const up = e => {
    if (!down || !e.isPrimary) return;
    const d = down; down = null;
    note(d.moved > 12 ? 'drag' : 'tap', d.name, d.pane, d.t);            // only the kind of press, never where it went
  };
  addEventListener('pointerup', up, true); addEventListener('pointercancel', up, true);
  addEventListener('focusin', e => {
    const t = e.target;
    if (W.state === 'on' && t instanceof Element && t.matches('input, textarea, select') && !mine(t)) note('focus', nameOf(t), paneOf(t));
  }, true);
  // menus and sheets: shown / hidden (or added / taken away)
  const isOverlay = el => el instanceof Element && el.id && (OVERLAY_IDS.includes(el.id) || el.classList.contains('menu'));
  function seen(el) {
    const shown = el.isConnected && !el.hidden;
    if (shown && !open.has(el.id)) { open.set(el.id, { chose: false }); note('open', el.id, paneOf(el)); }
    else if (!shown && open.has(el.id)) { const o = open.get(el.id); open.delete(el.id); note(o.chose ? 'close' : 'back', el.id, 'page'); }
  }
  new MutationObserver(list => {
    if (W.state !== 'on') return;
    for (const m of list) {
      if (m.type === 'attributes') { if (isOverlay(m.target)) seen(m.target); continue; }
      for (const n of [...m.addedNodes, ...m.removedNodes]) if (isOverlay(n)) seen(n);
    }
  }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden'] });
  // the big pane and the tool: looked at twice a second
  function look() {
    const p = A.bigPane(), tl = A.tool();
    if (p && p !== lastPane) { lastPane = p; note('pane', p, p); }
    if (tl && tl !== lastTool) { lastTool = tl; note('tool', tl, 'toolbox'); }
    if (performance.now() - t0 > MAX_MS) stop('30 minutes: the recording stopped by itself.');
    paint();
  }

  // ---------- start, stop, send ----------
  function reset() {
    clearInterval(timer); timer = 0; W.state = 'off';
    t0 = last = chars = secs = 0; names = []; nameAt = new Map(); panes = []; paneAt = new Map(); ev = []; open = new Map(); down = null;
    paint();
  }
  function start() {
    if (!A.allowed()) { A.status('Recording is not on for this room.'); return false; }
    reset();
    W.state = 'on'; t0 = performance.now(); lastPane = ''; lastTool = '';
    for (const el of document.querySelectorAll('.menu, ' + OVERLAY_IDS.map(i => '#' + i).join(', '))) if (el.id && el.isConnected && !el.hidden) open.set(el.id, { chose: false });
    look();
    timer = setInterval(look, 500);
    A.status('Recording your taps for Claude (not the sketch, not the chat). Stop when you are done.');
    return true;
  }
  function stop(why) {
    if (W.state !== 'on') return;
    secs = Math.round((performance.now() - t0) / 1000);
    clearInterval(timer); timer = 0; W.state = 'done'; down = null;
    paint();
    A.status((why ? why + ' ' : '') + 'Send it to Claude, or throw it away.');
  }
  function record() {
    return { v: 1, kinds: KINDS, names, panes, ev, secs, touch: matchMedia('(pointer: coarse)').matches, screen: [innerWidth, innerHeight] };
  }
  async function send() {
    if (W.state !== 'done') return;
    const n = ev.length / 4;
    q('#watchSend').disabled = true;
    try {
      const k = await A.send(record(), 'Watch-me log: ' + n + ' steps over ' + clock(secs) + ' (taps, tools, panes and menus only).');
      reset();
      A.status('Sent to Claude\'s PC as request ' + k + '. It checks the room first, then Claude looks at how it went.');
    } catch (e) { A.status(A.sendError(e)); }
    q('#watchSend').disabled = false;
  }

  W.start = start;
  W.stop = stop;
  W.reset = reset;                      // leaving the room, or the room stops allowing it: nothing is kept or sent
  W.debug = () => ({ state: W.state, steps: ev.length / 4, chars, names: names.slice(), panes: panes.slice(), record: record() });
  return W;
}
