/* Napkin Sketch - toolbox.js
   The toolbox: one set of tools you choose, shown three ways.
     1. The dock (#tbx), the 2D pane's toolbar: floats, snaps to any edge of the sketch, or folds to one button. N-108: fixed
        slots first (Undo, Redo, Reset view) and last (Hand, Snap, Tools); between them the most-used strip (up to 6 copies of
        the tools this person uses most here, read only when the 2D pane opens: strip()) and then your tools in your order.
     2. The pop-up (#sbox): the same tools in a small grid at the pointer. S on a keyboard, press and hold on a touch screen, or the Tools button.
     3. The editor (in #sheet): add, remove, put in order, pick a layout.
   Plus the Tool options panel (#topt: what the tool in hand can change; docks the same way), the Snaps and History lists, and the
   Layers list in its own floating window (#lwin, N-99: app.js moves it; drawing goes on while it is open).
   A tool that is not in your toolbox shows a + in All tools and in the editor's list: one tap puts it on your toolbox (N-98).
   N.makeToolbox(A): A is what app.js lends. What is in the box and where things sit is kept on this device only. */
(function (G) {
  'use strict';
  const N = G.NAPKIN, $ = id => document.getElementById(id);
  const svg = d => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const dot = (x, y) => `<circle cx="${x}" cy="${y}" r="1.9" fill="currentColor" stroke="none"/>`;
  // id: [name, group, key, icon, what it does]
  const T = {
    black: ['Pen', 'Draw', 'p', '<path d="M4 20l1.2-5L15.500 4.700l3.800 3.800L9 18.800z" fill="currentColor"/><path d="M17 3.200l3.800 3.800"/>', 'Draw freehand. Tool options has the colors'],
    red: ['Red pen', 'Draw', '', '<path d="M4 20l1.2-5L15.500 4.700l3.800 3.800L9 18.800z" fill="currentColor"/><path d="M17 3.200l3.800 3.800"/>', 'Redline what should change'],
    shLine: ['Line', 'Draw', 'l', '<path d="M4 20L20 4"/>' + dot(4, 20) + dot(20, 4)], pline: ['Polyline', 'Draw', 'n', '<path d="M3 19l6-11 5 7 7-11"/>' + dot(3, 19) + dot(9, 8) + dot(14, 15) + dot(21, 4)],
    cline: ['Centerline', 'Draw', 'i', '<path d="M12 1.500v8M12 12v1M12 15.500v7"/><path d="M5 7H3v10h2M19 7h2v10h-2" stroke-width="1.500"/>'], conline: ['Construction', 'Draw', '', '<path d="M3 21L21 3" stroke-dasharray="3.500 3.500"/>'],
    arc3: ['Arc, 3 points', 'Draw', 'a', '<path d="M3 18A10 10 0 0 1 21 18"/>' + dot(3, 18) + dot(12, 8.5) + dot(21, 18)], arcC: ['Arc, center', 'Draw', '', '<path d="M21 17A15 15 0 0 0 7 4"/>' + dot(7, 18) + '<path d="M7 18h14M7 18V4" stroke-width="1" stroke-dasharray="2 2"/>'], arcT: ['Arc, tangent', 'Draw', '', '<path d="M3 19h7a9 9 0 0 0 9-9V4"/>' + dot(10, 19) + dot(19, 9)],
    shCircle: ['Circle', 'Draw', 'c', '<circle cx="12" cy="12" r="9"/>' + dot(12, 12)], circ2: ['Circle, 2 points', 'Draw', '', '<circle cx="12" cy="12" r="9"/>' + dot(3, 12) + dot(21, 12)], circ3: ['Circle, 3 points', 'Draw', '', '<circle cx="12" cy="12" r="9"/>' + dot(12, 3) + dot(4.2, 16.5) + dot(19.8, 16.5)], ellipse: ['Ellipse', 'Draw', '', '<ellipse cx="12" cy="12" rx="10" ry="6"/>'],
    shRect: ['Rectangle', 'Draw', 'r', '<rect x="2.500" y="5" width="19" height="14" stroke-linejoin="miter"/>'], rectC: ['Rectangle, center', 'Draw', '', '<rect x="2.500" y="5" width="19" height="14"/>' + dot(12, 12)], rect3: ['Rectangle, turned', 'Draw', '', '<path d="M2 13L13 3l9 8-11 10z"/>'],
    polygon: ['Polygon', 'Draw', '', '<path d="M7 3.500h10l5 8.500-5 8.500H7L2 12z"/>'], slot: ['Slot', 'Draw', '', '<rect x="1.500" y="7" width="21" height="10" rx="5"/>' + dot(6.5, 12) + dot(17.5, 12)], spline: ['Spline', 'Draw', '', '<path d="M2 17C7 1 11 23 15 12s5-7 7-6"/>'], point: ['Point', 'Draw', '', '<path d="M12 6v12M6 12h12"/>' + dot(12, 12)],
    select: ['Select', 'Change', 'v', '<path d="M5 3l14 8-6.500 1.500L9.500 19z" fill="currentColor"/>'], move: ['Move', 'Change', 'm', '<path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/>', 'Drag a line, shape, text, dimension or hole'],
    grab: ['Drag ends', 'Change', 'g', '<path d="M3 20L16 7"/><rect x="15" y="2" width="7" height="7"/>'], copy: ['Copy', 'Change', '', '<rect x="3" y="7" width="13" height="13" rx="1"/><path d="M8 3h13v13"/>'], rotate: ['Rotate', 'Change', '', '<path d="M20 12a8 8 0 1 1-3-6.200"/><path d="M20 2v5h-5"/>'], scale: ['Scale', 'Change', '', '<rect x="3" y="13" width="8" height="8"/><path d="M9 3h12v12M21 3L13 11"/>'],
    mirror: ['Mirror', 'Change', '', '<path d="M12 2v20" stroke-dasharray="4 2.500"/><path d="M9 6v12H2zM15 6v12h7z"/>'], offset: ['Offset', 'Change', 'o', '<path d="M3 21V9a6 6 0 0 1 6-6h12"/><path d="M9 21v-9a3 3 0 0 1 3-3h9"/>'],
    trim: ['Trim', 'Change', 't', '<path d="M12 2v20"/><path d="M12 12h9"/><path d="M2 12h7" stroke-dasharray="2 2.500"/>'], extend: ['Extend', 'Change', 'x', '<path d="M20 2v20"/><path d="M2 12h8"/><path d="M12 12h7M16 9l3 3-3 3" stroke-width="1.700"/>'], brk: ['Break', 'Change', '', '<path d="M2 12h7M15 12h7M10 7l-2 10M16 7l-2 10"/>'], join: ['Join', 'Change', 'j', '<path d="M2 12h8M14 12h8"/><circle cx="12" cy="12" r="2.500"/>'],
    explode: ['Explode', 'Change', '', '<path d="M7 5h10M19 7v10M17 19H7M5 17V7"/><path d="M2 2l2 2M22 2l-2 2M22 22l-2-2M2 22l2-2"/>'], fillet: ['Fillet', 'Change', 'f', '<path d="M4 21V13A9 9 0 0 1 13 4h8"/>' + dot(4, 13) + dot(13, 4)], chamfer: ['Chamfer', 'Change', '', '<path d="M4 21v-9l8-8h9"/>' + dot(4, 12) + dot(12, 4)],
    patL: ['Pattern, row', 'Change', '', '<rect x="1.500" y="9" width="5" height="6"/><rect x="9.500" y="9" width="5" height="6"/><rect x="17.500" y="9" width="5" height="6"/>'], patC: ['Pattern, circle', 'Change', '', '<circle cx="12" cy="4" r="2.300"/><circle cx="19" cy="9.500" r="2.300"/><circle cx="16.300" cy="18" r="2.300"/><circle cx="7.700" cy="18" r="2.300"/><circle cx="5" cy="9.500" r="2.300"/>'],
    erase: ['Eraser', 'Change', 'e', '<path d="M8.500 19.500l-5-5 10-10 6.500 6.500-8.500 8.500z"/><path d="M8.500 9.500l6.500 6.500M8.500 19.500H20"/>', 'Rub out, trim, or take a whole line'], del: ['Delete', 'Change', '', '<path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7"/>'],
    dim: ['Dimension', 'Label', 'd', '<path d="M3 5v14M21 5v14M6 12h12M9 9l-3 3 3 3M15 9l3 3-3 3"/>', 'Drag between 2 points, then type the size'], dimAng: ['Angle size', 'Label', '', '<path d="M21 20H3L15 4"/><path d="M14 20a10 10 0 0 0-3.500-8"/>'], dimRad: ['Radius size', 'Label', '', '<circle cx="12" cy="12" r="9"/><path d="M12 12l6-6M18 9.500V6h-3.500"/>'], dimDia: ['Diameter size', 'Label', '', '<circle cx="12" cy="12" r="9"/><path d="M5.600 18.400L18.400 5.600"/>'],
    hole: ['Hole', 'Label', 'k', '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.500" fill="currentColor"/><path d="M12 1.500v3M12 19.500v3M1.500 12h3M19.500 12h3"/>', 'Tapped, clearance or dowel; tap where each goes'], type: ['Text', 'Label', 'w', '<path d="M5 8V5h14v3M12 5v14M9 19h6"/>', 'Type text, then tap where it goes'],
    leader: ['Leader note', 'Label', '', '<path d="M4 20l7-9h4M4 20l1-5M4 20l4.500-2.500"/><path d="M17 8h5M17 11h5M17 14h3" stroke-width="1.600"/>'], notes: ['Notes block', 'Label', '', '<rect x="4" y="3" width="16" height="18" rx="1.500"/><path d="M8 8h8M8 12h8M8 16h5"/>'], rel: ['Relations', 'Label', '', '<path d="M5 21V9M5 21h14"/><path d="M5 16h5v5"/><path d="M14 4l6 6M18 2l4 4" stroke-width="1.700"/>'],
    roomTool: ['Room', 'Label', '', '<path d="M3 21V8l9-5 9 5v13zM9 21v-7h6v7"/>', 'A photo sphere of a room becomes a floor plan on the napkin'],
    hand: ['Hand', 'View', 'h', '<path d="M8 13V5.500a1.500 1.500 0 0 1 3 0V11V3.500a1.500 1.500 0 0 1 3 0V11V5a1.500 1.500 0 0 1 3 0v9.500A6.500 6.500 0 0 1 10.500 21C7 21 5.500 18 3.500 14a1.600 1.600 0 0 1 2.700-1.600z"/>', 'Look around: one finger pans, no ink']
  };
  // N-107: Layers, Snap settings and History moved to the 2D menu and the Room menu; Fit the drawing is the fixed Reset view
  // slot. Hand has a fixed slot of its own, so it is not one of "your tools" (an old saved toolbox may still list it).
  const FIXED_TOOLS = ['hand'];
  // kid mode (rooms opened from Cutesy Town): only these, always, in this order; no editor, no full list
  N.KID_TOOLS = ['black', 'shLine', 'shRect', 'shCircle', 'polygon', 'erase'];
  N.TOOL_INFO = T;

  N.makeToolbox = function (A) {
    const ALL = Object.keys(T), host = A.host, O = A.opts;
    const load = (k, d) => { try { return Object.assign(d, JSON.parse(A.store.getItem(k) || '{}')); } catch (e) { return d; } }, save = (k, v) => { try { A.store.setItem(k, typeof v === 'string' ? v : JSON.stringify(v)); } catch (e) { /* ignore */ } };
    const BOX = 'napkin_box', DOCK = 'napkin_docks', text = (() => { try { return A.store.getItem(BOX); } catch (e) { return null; } })();
    let box = N.readBox(text, ALL, A.unit()), touched = (() => { try { return Object.keys((JSON.parse(text) || {}).lists || {}); } catch (e) { return []; } })();
    const list = () => { if (A.kid) return N.KID_TOOLS.slice(); const L = box.lists[box.cur].filter(id => (id !== 'roomTool' || A.hasRoom()) && !FIXED_TOOLS.includes(id)); if (A.hasRoom() && !touched.includes(box.cur) && !L.includes('roomTool')) L.splice(Math.max(0, L.indexOf('hole') + 1), 0, 'roomTool'); return L; };
    // the most-used strip (N-108 T-3, T-4): taken when the 2D pane opens (strip()), never while it is in use; each is a copy,
    // the tool keeps its own slot too. Kid rooms have none (T-10).
    let most = [];
    const mostNow = () => A.kid || !A.used ? [] : N.mostUsed(A.used(), ALL.filter(id => !FIXED_TOOLS.includes(id) && (id !== 'roomTool' || A.hasRoom())), 6);
    const keepBox = () => { const o = {}; touched.forEach(k => { o[k] = box.lists[k]; }); save(BOX, { cur: box.cur, lists: o }); };
    const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; if (tag === 'button') e.type = 'button'; return e; };
    const tip = id => T[id][0] + (T[id][4] ? ': ' + T[id][4] : A.draft.hint(id) ? ': ' + A.draft.hint(id).replace(/^[^:]*: /, '') : '') + (T[id][2] ? ' (' + T[id][2].toUpperCase() + ')' : '');
    const run = id => { closeBox(); A.run(id); refresh(); };
    // a tap that always lands (N-98): on a touch screen the click after a finger drag elsewhere sometimes never comes (the checks saw
    // pointerdown and pointerup reach Done, then no click, so the sheet stayed open). So a finger or pen lifting on the button does it
    // at once, and the click that tap may still make (same spot, just after) is swallowed: the sheet is gone by then, and it must not
    // land on what was under it (Make it 3D sits there). A mouse and the keyboard keep the plain click.
    let ghost = null;                     // where a finger or pen just lifted on one of these buttons: {x, y, t}
    addEventListener('click', e => {
      const g = ghost; if (!g) return;
      if (performance.now() - g.t > 700) { ghost = null; return; }
      if (Math.hypot(e.clientX - g.x, e.clientY - g.y) > 14) return;
      ghost = null; e.stopPropagation(); e.preventDefault();
    }, true);
    function sureTap(b, fn) {
      let down = null;
      b.addEventListener('pointerdown', e => { down = e.pointerType === 'mouse' ? null : e.pointerId; });
      b.addEventListener('pointercancel', () => { down = null; });
      b.addEventListener('pointerup', e => {
        if (down === null || e.pointerId !== down) return; down = null;
        const r = b.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return;
        ghost = { x: e.clientX, y: e.clientY, t: performance.now() }; fn();
      });
      b.addEventListener('click', () => fn());
    }
    // the same for every button (and name box) in a window used right after dragging it: the floating Layers window. A finger
    // or pen lift on the button it went down on presses it (or puts the cursor in the box); the click that may follow is swallowed.
    function liftTaps(box) {
      let down = null;
      box.addEventListener('pointerdown', e => { const t = e.target.closest('button, input'); down = e.pointerType !== 'mouse' && t && box.contains(t) ? { t, id: e.pointerId } : null; });
      box.addEventListener('pointercancel', () => { down = null; });
      box.addEventListener('pointerup', e => {
        const d = down; down = null; if (!d || d.id !== e.pointerId || d.t.disabled || !d.t.isConnected) return;
        const r = d.t.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return;
        const f = document.activeElement;      // a name box tapped before still has focus here: let it go first (saves its rename), or the window will not refresh
        if (f && f !== d.t && f.tagName === 'INPUT' && box.contains(f)) f.blur();
        if (d.t.tagName === 'INPUT') { if (document.activeElement !== d.t) d.t.focus(); } else d.t.click();
        ghost = { x: e.clientX, y: e.clientY, t: performance.now() };
      });
    }

    // ---------- the buttons in the dock ----------
    const grid = $('pens'), WORDS = { erase: 'Erase', type: 'Text', move: 'Move', dim: 'Dim', hole: 'Hole', trim: 'Trim', extend: 'Extend', fillet: 'Fillet', mirror: 'Mirror', grab: 'Ends', select: 'Select', offset: 'Offset', roomTool: 'Room', notes: 'Notes', rotate: 'Rotate', copy: 'Copy', scale: 'Scale', cline: 'Center', join: 'Join', brk: 'Break', del: 'Delete', layers: 'Layers', snaps: 'Snaps', hist: 'History', rel: 'Relate', patL: 'Row', patC: 'Ring', chamfer: 'Chamf', explode: 'Explode', fitAll: 'Fit', leader: 'Leader', dimAng: 'Angle', dimRad: 'Radius', dimDia: 'Dia', conline: 'Constr', slot: 'Slot', point: 'Point', spline: 'Spline', pline: 'Poly', ellipse: 'Ellipse', polygon: 'Polygon' };
    function toolButton(id, inDock) {
      const b = el('button', 'pen tool' + (id === 'red' ? ' red' : '') + (['shLine', 'shRect', 'shCircle'].includes(id) ? ' shape' : ''), svg(T[id][3]) + (WORDS[id] ? `<span class="word">${WORDS[id]}</span>` : ''));
      b.dataset.t = id; b.title = tip(id); b.setAttribute('aria-label', T[id][0]);
      if (inDock) b.id = ['black', 'red', 'shLine', 'shRect', 'shCircle', 'erase', 'type', 'move', 'dim', 'hole', 'hand', 'roomTool'].includes(id) ? id : 't_' + id;
      return b;
    }
    // the dock's order: Undo, Redo, Reset view | the most-used strip | your tools | Hand, Snap, Tools (kid rooms: their 6, Undo, Redo, Clear)
    function fill() {
      for (const b of [...grid.querySelectorAll('[data-t], [data-mu]')]) b.remove();
      if (A.kid) { const f = $('undo'); list().forEach(id => { const b = toolButton(id, true); b.onclick = () => run(id); grid.insertBefore(b, f); }); }
      else {
        const end = $('snap');
        most.filter(id => T[id]).forEach((id, i) => { const b = toolButton(id); b.removeAttribute('data-t'); b.dataset.mu = id; b.classList.add('mu'); if (i === most.length - 1) b.classList.add('mulast'); b.title = 'Most used: ' + tip(id); b.onclick = () => run(id); grid.insertBefore(b, end); });
        list().forEach(id => { const b = toolButton(id, true); b.onclick = () => run(id); grid.insertBefore(b, end); });
        FIXED_TOOLS.forEach(id => { const b = toolButton(id, true); b.classList.add('fixed'); b.onclick = () => run(id); grid.insertBefore(b, end); });
      }
      A.access(); refresh(); layout();
    }
    function strip() { const m = mostNow(); if (m.join() !== most.join()) { most = m; fill(); } }
    function refresh() {
      const on = A.on();
      for (const b of document.querySelectorAll('#pens [data-t], #pens [data-mu], #sbox [data-t]')) { const id = b.dataset.t || b.dataset.mu, go = id === on; b.classList.toggle('go', go); if (id === 'black') b.style.color = N.INKS[A.penInk()].hex; b.setAttribute('aria-pressed', go); }
      options();
    }

    // ---------- floating, docking, folding: the same for the toolbox and the options panel ----------
    // state: e = the edge it is docked to ('' = floating), at = how far along that edge (0..1), x, y = where it floats (0..1 of the free room), shut
    const small = () => host.clientHeight < 460 || host.clientWidth < 460;
    const dock = load(DOCK, {}); dock.tbx = Object.assign({ e: 'r', at: 0, x: 0.5, y: 0.3, shut: false }, dock.tbx); dock.opt = Object.assign({ e: 'b', at: 0.5, x: 0.4, y: 0.8, shut: null }, dock.opt);
    const keepDock = () => save(DOCK, dock), panels = { tbx: $('tbx'), opt: $('topt') }, minis = { tbx: $('tbxMini'), opt: $('toptMini') };
    let mustOpen = false, dragging = null;
    const optShut = () => mustOpen ? false : dock.opt.shut === null ? small() : dock.opt.shut;
    const CELL = () => small() ? 45 : 52;
    function layout() {
      const W = host.clientWidth, H = host.clientHeight; if (!W || !H || host.classList.contains('small')) return;
      const s = small(), cell = CELL(), top = 0, I = A.insets ? A.insets() : { t: 0, b: 0, l: 0, r: 0 }, ins = I.t, free = Object.assign({}, I);   // N-107: clear of the pane's strip and the dock tabs
      host.classList.toggle('tight', s);
      // the options panel first, so the toolbox can stay clear of it
      const op = panels.opt, od = dock.opt, shut = optShut(), has = A.canDraw() && !!$('toptBody').querySelector('.osec:not([hidden]), #erasebar:not([hidden]), #dimbar:not([hidden]), #holebar:not([hidden])');
      op.hidden = !has || shut; minis.opt.hidden = !has || !shut || !A.canDraw();
      if (!op.hidden) {
        op.dataset.e = od.e; const side = od.e === 'l' || od.e === 'r';
        op.style.width = side ? Math.min(210, W * 0.45) + 'px' : od.e ? 'auto' : Math.min(330, W - 8) + 'px'; op.style.maxWidth = side || !od.e ? '' : W + 'px'; op.style.maxHeight = Math.max(90, side || !od.e ? H - ins - (od.e ? 0 : 8) : H * 0.5) + 'px';
        const w = op.offsetWidth, h = op.offsetHeight; put(op, od, w, h, W, H, 0, I);
        if (od.e && !dragging) free[od.e] += side ? w : h;
      } else if (!minis.opt.hidden) put(minis.opt, od, 46, 46, W, H, 0, I);
      const tb = panels.tbx, td = dock.tbx; tb.hidden = td.shut && A.canDraw(); minis.tbx.hidden = !td.shut || !A.canDraw();
      if (!tb.hidden) {
        tb.dataset.e = td.e; const side = td.e === 'l' || td.e === 'r', n = [...grid.children].filter(b => getComputedStyle(b).display !== 'none'), units = n.reduce((a, b) => a + (b.classList.contains('pill') && !(s && b.classList.contains('big')) ? 2 : 1), 0), bar = A.canDraw() ? 26 : 0;
        let cols;
        if (side) { const room_ = H - free.b - free.t - bar - (td.e === 'r' ? 0 : 0) - 10, rows = Math.max(2, Math.floor(room_ / cell)); cols = Math.max(2, Math.ceil(units / rows)); if (cols % 2 && cols > 2) cols++; if (cols * cell > W * 0.62) cols = Math.max(2, Math.floor(W * 0.62 / cell)); }
        else if (td.e) cols = Math.min(units, Math.max(4, Math.floor((W - 60) / cell))); else cols = s ? 6 : 5;
        grid.style.gridTemplateColumns = `repeat(${cols}, ${cell - 6}px)`;
        tb.style.maxHeight = Math.max(110, H - free.b - free.t - 4) + 'px';
        const w = tb.offsetWidth, h = tb.offsetHeight; put(tb, td, w, h, W, H, top, free);
      } else if (!minis.tbx.hidden) put(minis.tbx, td, 50, 50, W, H, top, free);
    }
    function put(e, d, w, h, W, H, top, free) {
      if (dragging && dragging.el === e) return;
      const f = free || { t: 0, b: 0, l: 0, r: 0 }, clamp = (x, a, b) => Math.max(a, Math.min(Math.max(a, b), x)), y0 = f.t, y1 = H - h - f.b; let x, y;
      if (d.e === 'l' || d.e === 'r') { x = d.e === 'l' ? f.l : W - w - f.r; y = clamp(y0 + d.at * (y1 - y0), y0, y1); }
      else if (d.e) { x = clamp(d.at * (W - w), 0, W - w); y = d.e === 't' ? f.t + (top || 0) : H - h - f.b; }
      else { x = clamp(d.x * (W - w), 0, W - w); y = clamp(f.t + d.y * (H - h - f.t), f.t, H - h); }
      e.style.left = Math.round(x) + 'px'; e.style.top = Math.round(y) + 'px'; e._free = { t: f.t, b: f.b };   // the drop measures from the same insets (a copy: layout() keeps adding to free)
    }
    function drag(handle, name, e0) {
      let st = null;
      handle.addEventListener('pointerdown', e => { const el_ = e0 || panels[name]; e.preventDefault(); e.stopPropagation(); try { handle.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ } st = { id: e.pointerId, x: e.clientX, y: e.clientY, l: el_.offsetLeft, t: el_.offsetTop, el: el_, moved: false }; });
      handle.addEventListener('pointermove', e => {
        if (!st || st.id !== e.pointerId) return; const dx = e.clientX - st.x, dy = e.clientY - st.y; if (!st.moved && Math.hypot(dx, dy) < 6) return;
        st.moved = true; dragging = st; const W = host.clientWidth, H = host.clientHeight, w = st.el.offsetWidth, h = st.el.offsetHeight, x = Math.max(0, Math.min(W - w, st.l + dx)), y = Math.max(0, Math.min(H - h, st.t + dy));
        st.el.style.left = x + 'px'; st.el.style.top = y + 'px';
        // the edge the finger is near, not the panel's own corner: a wide strip can still be pulled to a side
        const r = host.getBoundingClientRect(); st.e = N.edgeOf({ x: e.clientX - r.left, y: e.clientY - r.top, w: 0, h: 0 }, W, H, 36) || N.edgeOf({ x, y, w, h }, W, H, w > W * 0.7 || h > H * 0.7 ? -1 : 14); host.dataset.drop = st.e;
      });
      const end = e => {
        if (!st || st.id !== e.pointerId) return; const s = st; st = null; dragging = null; delete host.dataset.drop;
        if (!s.moved) {    // a tap on the folded button opens it on the lift; the click that finger tap may still make is swallowed, or it
          // would land on what just opened under it (the fold button folds it again; a tool gets picked and counted as used)
          if (e.type === 'pointerup' && e0) { if (e.pointerType !== 'mouse') ghost = { x: e.clientX, y: e.clientY, t: performance.now() }; open(name); }
          return;
        }
        const W = host.clientWidth, H = host.clientHeight, w = s.el.offsetWidth, h = s.el.offsetHeight, d = dock[name], fx = W > w ? s.el.offsetLeft / (W - w) : 0, f = s.el._free || { t: 0, b: 0 },
          fy = H - h - f.t > 0 ? Math.max(0, s.el.offsetTop - f.t) / (H - h - f.t) : 0, fa = H - h - f.t - f.b > 0 ? Math.max(0, s.el.offsetTop - f.t) / (H - h - f.t - f.b) : 0;
        d.e = s.e || ''; d.x = fx; d.y = fy; d.at = d.e === 'l' || d.e === 'r' ? Math.min(1, fa) : fx; keepDock(); layout(); layout();   // put() places it from the insets (the strip on top): no jump on drop
      };
      handle.addEventListener('pointerup', end); handle.addEventListener('pointercancel', end);
    }
    function open(name) { dock[name].shut = false; keepDock(); layout(); layout(); }
    function shut(name) { dock[name].shut = true; if (name === 'opt') mustOpen = false; keepDock(); layout(); layout(); }
    drag($('tbxGrip'), 'tbx'); drag($('toptGrip'), 'opt'); drag(minis.tbx, 'tbx', minis.tbx); drag(minis.opt, 'opt', minis.opt);
    minis.tbx.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open('tbx'); } }); minis.opt.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open('opt'); } });
    $('tbxMin').onclick = () => shut('tbx'); $('toptMin').onclick = () => shut('opt');
    new ResizeObserver(() => { layout(); layout(); }).observe(host);

    // ---------- the pop-up at the pointer ----------
    const sbox = $('sbox'); let full = false, spot = null;
    // opened by press and hold: lifting that finger must not tap the tool under it
    let held = false, lift = null; addEventListener('pointerup', e => { if (held) { held = false; lift = { x: e.clientX, y: e.clientY, t: performance.now() }; } }, true); addEventListener('pointercancel', () => { held = false; }, true);
    sbox.addEventListener('click', e => { if (held || (lift && performance.now() - lift.t < 400 && Math.hypot(e.clientX - lift.x, e.clientY - lift.y) < 12)) { e.stopPropagation(); e.preventDefault(); } }, true);
    function openBox(x, y, whole, hold) {
      if (A.kid) whole = false;
      if (!A.canDraw()) return; if (hold) held = true; full = !!whole; spot = { x, y }; sbox.innerHTML = '';
      const g = el('div', 'sgrid');
      if (!full) list().filter(A.allowed).forEach(id => g.append(pick(id)));
      else { const mine = list(); for (const grp of ['Draw', 'Change', 'Label', 'View']) { g.append(el('div', 'shead', grp)); ALL.filter(id => T[id][1] === grp && A.allowed(id) && (id !== 'roomTool' || A.hasRoom())).forEach(id => g.append(mine.includes(id) ? pick(id) : withAdd(id))); } }
      const foot = el('div', 'sfoot'), b1 = el('button', '', full ? 'My tools' : 'All tools'), b2 = el('button', '', 'Edit'), u = el('button', 'sundo', 'Undo'); b1.id = 'sAll'; b2.id = 'sEdit';
      b1.onclick = () => openBox(spot.x, spot.y, !full); b2.onclick = () => { closeBox(); editor(); }; u.onclick = () => { closeBox(); $('undo').click(); }; foot.append(u, b1, b2); sbox.append(g, foot);
      sbox.classList.toggle('full', full); sbox.hidden = false; const n = list().length, c = full ? Math.min(6, Math.floor((innerWidth - 24) / 52)) : Math.min(innerHeight < 460 ? 8 : 5, Math.ceil(Math.sqrt(n * 1.3))); g.style.gridTemplateColumns = `repeat(${c}, 46px)`;
      const w = sbox.offsetWidth, h = sbox.offsetHeight; sbox.style.left = Math.max(4, Math.min(innerWidth - w - 4, x - w / 2)) + 'px'; sbox.style.top = Math.max(4, Math.min(innerHeight - h - 4, y - h / 2)) + 'px'; refresh();
    }
    function pick(id) { const b = toolButton(id); b.onclick = () => run(id); return b; }
    // N-98: a tool of All tools that is not in your toolbox: the tool itself (tap = use it now) and a + that puts it on your toolbox
    function withAdd(id) {
      const c = el('div', 'scell'), a = el('button', 'sadd', '+'); a.dataset.addt = id; a.title = 'Put ' + T[id][0] + ' on your toolbox'; a.setAttribute('aria-label', a.title);
      a.onclick = () => { addTool(id); openBox(spot.x, spot.y, true); }; c.append(pick(id), a); return c;
    }
    // at the end of the toolbox in use (Your toolbox > Edit puts it in order); it shows on the dock at once
    function addTool(id) { const L = list(); if (L.includes(id)) return; box.lists[box.cur] = L.concat(id); if (!touched.includes(box.cur)) touched.push(box.cur); keepBox(); fill(); A.status(T[id][0] + ' is on your toolbox now, at the end. Your toolbox > Edit puts it in order.'); }
    function closeBox() { if (sbox.hidden) return false; sbox.hidden = true; return true; }
    document.addEventListener('pointerdown', e => { if (!sbox.hidden && !e.target.closest('#sbox')) { closeBox(); if (e.target.id === 'pad') { e.stopPropagation(); e.preventDefault(); } } }, true);   // a tap beside the box only closes it
    $('boxBtn').onclick = () => { const r = $('boxBtn').getBoundingClientRect(); if (!sbox.hidden) closeBox(); else openBox(r.left, r.top); };

    // ---------- the side sheet: editor, layers, snaps, history, a text to type ----------
    const sheet = $('sheet'), body = $('sheetBody'); let sheetKind = '';
    function openSheet(kind, title) { closeBox(); sheetKind = kind; $('sheetTitle').textContent = title; body.innerHTML = ''; body.dataset.kind = kind; sheet.hidden = false; return body; }
    const closeSheet = () => { if (sheet.hidden) return false; sheet.hidden = true; sheetKind = ''; return true; };
    sureTap($('sheetClose'), closeSheet); sheet.addEventListener('pointerdown', e => { if (e.target === sheet && sheetKind !== 'text') closeSheet(); });
    let chosen = null;
    function setList(L) { box.lists[box.cur] = L; if (!touched.includes(box.cur)) touched.push(box.cur); keepBox(); fill(); editor(true); }
    function editor(again) {
      if (A.kid) return;
      const at = again ? body.scrollTop : 0, B = openSheet('edit', 'Your toolbox'), L = list();
      const tabs = el('div', 'etabs'); Object.keys(N.LAYOUTS).forEach(k => { const b = el('button', k === box.cur ? 'go' : '', N.LAYOUTS[k].name); b.dataset.lay = k; b.onclick = () => { chosen = null; setLayout(k); editor(); }; tabs.append(b); }); B.append(tabs);
      B.append(el('p', 'ehelp', 'Your toolbox is the row below: tap a tool there, then move or remove it (dragging works too). Every other tool is further down: tap one with a + to put it on your toolbox.'));
      const mine = el('div', 'emine'); mine.id = 'eMine';
      L.forEach((id, i) => { const b = toolButton(id); b.classList.toggle('chosen', id === chosen); b.dataset.i = i; mine.append(b); reorder(b, id, mine); }); B.append(mine);
      const row = el('div', 'erow'), i = L.indexOf(chosen), mk = (id, t, f, off) => { const b = el('button', '', t); b.id = id; b.disabled = off; b.onclick = f; row.append(b); };
      mk('eLeft', '\u25C0 Earlier', () => setList(N.moveTool(L, chosen, i - 1)), i < 1); mk('eRight', 'Later \u25B6', () => setList(N.moveTool(L, chosen, i + 1)), i < 0 || i === L.length - 1); mk('eRemove', 'Remove', () => { const c = chosen; chosen = null; setList(L.filter(x => x !== c)); }, i < 0 || L.length < 2);
      mk('eReset', 'Default tools', () => { chosen = null; touched = touched.filter(k => k !== box.cur); box.lists[box.cur] = N.readBox(null, ALL).lists[box.cur]; keepBox(); fill(); editor(); }, false); B.append(row);
      for (const grp of ['Draw', 'Change', 'Label']) { B.append(el('div', 'shead', grp)); const g = el('div', 'eall'); ALL.filter(id => T[id][1] === grp && (id !== 'roomTool' || A.hasRoom())).forEach(id => { const on = L.includes(id), b = el('button', 'eadd' + (on ? ' in' : ''), svg(T[id][3]) + `<span>${T[id][0]}</span><i class="ebadge" aria-hidden="true">${on ? '\u2713' : '+'}</i>`); b.dataset.add = id; b.title = (on ? T[id][0] + ' is in your toolbox (tap to take it out). ' : 'Tap to put it on your toolbox. ') + tip(id); b.setAttribute('aria-pressed', on); b.onclick = () => { if (on) { if (L.length > 1) { if (chosen === id) chosen = null; setList(L.filter(x => x !== id)); } } else { chosen = id; setList(L.concat(id)); A.status(T[id][0] + ' is on your toolbox now, at the end. Move it with Earlier or by dragging it.'); } }; g.append(b); }); B.append(g); }
      if (again) body.scrollTop = at;
    }
    function reorder(b, id, mine) {
      let st = null;
      b.addEventListener('pointerdown', e => { st = { x: e.clientX, y: e.clientY, id: e.pointerId, go: false }; try { b.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ } });
      b.addEventListener('pointermove', e => { if (!st || e.pointerId !== st.id) return; if (!st.go && Math.hypot(e.clientX - st.x, e.clientY - st.y) < 8) return; st.go = true; b.style.transform = `translate(${e.clientX - st.x}px, ${e.clientY - st.y}px)`; b.style.zIndex = 3; });
      b.addEventListener('pointerup', e => { const s = st; st = null; if (!s) return; b.style.transform = ''; b.style.zIndex = ''; if (!s.go) { chosen = chosen === id ? null : id; return editor(true); }
        let to = 0, bd = 1e9; [...mine.children].forEach((c, i) => { const r = c.getBoundingClientRect(), d = Math.hypot(e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2); if (d < bd) { bd = d; to = i; } }); chosen = id; setList(N.moveTool(list(), id, to)); });
      b.addEventListener('pointercancel', () => { st = null; b.style.transform = ''; });
    }
    function setLayout(k, quiet) { box.cur = k; keepBox(); const u = N.LAYOUTS[k].unit; if (u && u !== A.unit()) A.setUnit(u); fill(); if (!quiet) A.status(N.LAYOUTS[k].name + ': ' + list().length + ' tools' + (u ? ', lengths in ' + (u === 'in' ? 'inches' : 'mm') : '') + '.'); }
    const check = (label, on, fn) => { const l = el('label', 'chk'), i = el('input'); i.type = 'checkbox'; i.checked = !!on; i.onchange = () => fn(i.checked); l.append(i, document.createTextNode(' ' + label)); return l; };
    function snapSheet() {
      const B = openSheet('snaps', 'Snap settings'); B.append(check('Snap is on', A.snapOn(), v => { if (v !== A.snapOn()) $('snap').click(); }));
      B.append(el('div', 'shead', 'Catch these points')); for (const k in N.SNAPS) { const c = check(N.SNAPS[k], O.snaps[k], v => { O.snaps[k] = v; A.saveOpts(); }); c.dataset.snap = k; B.append(c); }
      B.append(el('div', 'shead', 'Directions')); const o = check('Ortho: only straight across or up and down', O.snaps.ortho, v => { O.snaps.ortho = v; A.saveOpts(); }); o.dataset.snap = 'ortho'; B.append(o, check('Guide lines from other shapes', O.snaps.infer, v => { O.snaps.infer = v; A.saveOpts(); }));
      const r = el('div', 'erow'); [[0, 'No angles'], [15, '15\u00b0'], [30, '30\u00b0'], [45, '45\u00b0']].forEach(([a, t]) => { const b = el('button', (O.snaps.polar || 0) === a ? 'go' : '', t); b.dataset.polar = a; b.onclick = () => { O.snaps.polar = a; A.saveOpts(); snapSheet(); }; r.append(b); }); B.append(r);
    }
    // N-99: Layers floats (app.js places it and moves it by its grip): no dimmed page behind it, so drawing goes on while it is open
    const lwin = $('lwin'), lbody = $('lwinBody');
    const closeLayers = () => { if (lwin.hidden) return false; lwin.hidden = true; return true; };
    sureTap($('lwinClose'), closeLayers); liftTaps(lbody);
    // quiet = a change in the room while it is open (tick): rebuilt only if the layers, the lit one or the pen changed, the list
    // keeps its scroll, and the toolbox pop-up stays open
    let lkey = '';
    function layerSheet(quiet) {
      if (!lwin.hidden && lbody.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;
      const mine = A.canDraw(), key = JSON.stringify([mine, A.curLayer(), A.layers()]);
      if (quiet === true && !lwin.hidden && key === lkey) return;
      if (quiet !== true) closeBox();
      const was = lwin.hidden, B = lbody, top = B.scrollTop; lkey = key; B.innerHTML = ''; lwin.hidden = false;
      B.append(el('p', 'ehelp', 'New lines go on the lit layer. A hidden layer is not sent with Make it 3D. A layer color colors everything on it. Drag the grip to move this window; drawing goes on while it is open.'));
      A.layers().forEach(y => {
        const r = el('div', 'lrow' + (y.L === A.curLayer() ? ' cur' : '')); r.dataset.l = y.L;
        const use = el('button', 'luse' + (y.L === A.curLayer() ? ' go' : ''), y.L === A.curLayer() ? 'In use' : 'Use'); use.disabled = !mine || !!y.h || !!y.lk; use.onclick = () => { A.useLayer(y.L); layerSheet(); };
        const nm = el('input'); nm.value = y.nm; nm.maxLength = 24; nm.disabled = !mine || !y.L; nm.setAttribute('aria-label', 'Layer name'); nm.onchange = () => { nm.blur(); A.setLayer(y.L, { nm: nm.value.trim() || 'Layer ' + y.L }); };
        const co = el('button', 'lcol', y.c && y.c !== 'k' ? '' : 'Own'); if (y.c && y.c !== 'k') co.style.background = N.INKS[y.c].hex; co.title = 'Layer color'; co.disabled = !mine || !y.L; co.onclick = () => { const k = Object.keys(N.INKS); A.setLayer(y.L, { c: k[(k.indexOf(y.c || 'k') + 1) % k.length] }); };
        const eye = el('button', 'leye' + (y.h ? ' off' : ''), y.h ? 'Hidden' : 'Shown'); eye.disabled = !mine || !y.L; eye.onclick = () => A.setLayer(y.L, { h: y.h ? 0 : 1 }); const lk = el('button', 'llock' + (y.lk ? ' off' : ''), y.lk ? 'Locked' : 'Open'); lk.disabled = !mine || !y.L; lk.onclick = () => A.setLayer(y.L, { lk: y.lk ? 0 : 1 });
        r.append(use, nm, co, eye, lk); B.append(r);
      });
      const add = el('button', 'go', 'Add a layer'); add.id = 'layerAdd'; add.disabled = !mine || A.layers().length > N.LAYER_MAX; add.onclick = () => { A.addLayer(); layerSheet(); }; B.append(add);
      if (!was) B.scrollTop = top;
      A.placeLayers();                                   // with its rows in: kept on screen whole
    }
    function histSheet() {
      const B = openSheet('hist', 'History of this room'); B.append(el('p', 'ehelp', 'Every change on this device, newest first. Restore puts the whole sketch back as it was then; Undo takes a Restore back.')); const box_ = el('div'); B.append(box_); box_.textContent = 'Loading...';
      A.history().then(H => { if (sheetKind !== 'hist' || !box_.isConnected) return; box_.textContent = H.length ? '' : 'Nothing yet.';
        H.forEach((h, i) => { const r = el('div', 'hrowx'), c = el('canvas'); c.width = 144; c.height = 96; const t = el('div', 'ht'), n = el('b'); n.textContent = h.label; const s = el('span'); s.textContent = new Date(h.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' }) + ' \u00b7 ' + h.n + (h.n === 1 ? ' thing' : ' things'); t.append(n, s); const b = el('button', 'go', i ? 'Restore' : 'Now'); b.disabled = !i || !A.canDraw(); b.dataset.h = i; b.onclick = () => { A.restore(h); setTimeout(() => { if (sheetKind === 'hist') histSheet(); }, 150); }; r.append(c, t, b); box_.append(r); if (i < 25) A.thumb(c, h.data); }); });
    }
    function askText(o) {
      const B = openSheet('text', o.title), t = el('textarea'); t.value = o.value || ''; t.maxLength = 2000; t.id = 'sheetText'; t.rows = 7; const r = el('div', 'erow'), ok = el('button', 'go', 'OK'), no = el('button', '', 'Cancel'); ok.id = 'sheetOk'; const go = () => { if (sheetKind !== 'text' || body !== B || !B.contains(t)) return; const v = t.value; closeSheet(); o.ok(v); }; sureTap(ok, go); sureTap(no, closeSheet); r.append(ok, no); B.append(t, r); t.focus(); t.setSelectionRange(t.value.length, t.value.length);
      t.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) go(); e.stopPropagation(); });
    }

    // ---------- Tool options: what the tool in hand can change ----------
    // len = a length (typed in the in | mm unit, kept in mm); num = a plain number; tog = on / off; empty = drag it
    const LEN = (k, label, must) => ({ t: 'len', k, label, must }), NUM = (k, label) => ({ t: 'num', k, label }), TOG = (k, label) => ({ t: 'tog', k, label }), COPY = { patL: [NUM('count', 'How many'), LEN('space', 'Spacing')], patC: [NUM('count', 'How many'), NUM('total', 'Total \u00b0')], rotate: [NUM('angle', 'Angle \u00b0')], scale: [NUM('factor', 'Times')], mirror: [TOG('mirrorMove', 'Move, no copy')] };
    const OPT = Object.assign({ shLine: [LEN('len', 'Length')], conline: [LEN('len', 'Length')], shRect: [LEN('w', 'Width'), LEN('h', 'Height')], rectC: [LEN('w', 'Width'), LEN('h', 'Height')], shCircle: [LEN('dia', '\u00d8')], arcC: [LEN('rad', 'R'), TOG('arcBig', 'Long way round')], polygon: [NUM('sides', 'Sides'), LEN('across', 'Across'), TOG('flats', 'Across flats')], slot: [LEN('slotW', 'Width')],
      leader: [{ t: 'len', k: 'textMM', label: 'Text height' }], notes: [{ t: 'len', k: 'textMM', label: 'Text height' }], offset: [LEN('offset', 'Distance', 1)], fillet: [LEN('fillet', 'Radius', 1)], chamfer: [LEN('cham', 'Size', 1)], select: [TOG('lasso', 'Lasso'), TOG('addSel', 'Add to picked')], grab: [TOG('together', 'Keep ends together')], rel: [{ t: 'rel' }, TOG('relMarks', 'Show marks')] }, COPY);
    const LOOK = ['black', 'red', 'shLine', 'pline', 'spline', 'cline', 'conline', 'arc3', 'arcC', 'arcT', 'shCircle', 'circ2', 'circ3', 'ellipse', 'shRect', 'rectC', 'rect3', 'polygon', 'slot', 'point', 'leader', 'notes', 'type'], MUST = ['erase', 'dim', 'dimAng', 'dimRad', 'dimDia', 'hole', 'offset', 'fillet', 'chamfer', 'polygon', 'patL', 'patC', 'rel', 'rotate', 'scale', 'pline', 'spline'];
    let shown = '';
    function options(force) {
      const on = A.on(), D = A.draft, picked = D.picked().length, key = [on, A.unit(), A.color(), O.font, O.cons, picked, D.points() > 1, A.curLayer(), A.layers().length, A.frozen(), O.rel].join('|');
      if (key === shown && !force) return; const toolChanged = shown.split('|')[0] !== on; shown = key;
      const sec = $('toptGen'); if (!toolChanged && sec.contains(document.activeElement) && document.activeElement.tagName === 'INPUT' && !force) return;
      if (toolChanged) mustOpen = MUST.includes(on);
      if (A.numPadDone) A.numPadDone();   // the strip is rebuilt (other tool, unit, picks ...): the keypad keeps what it typed and closes, never typing into an old box
      sec.innerHTML = ''; $('toptName').textContent = T[on] ? T[on][0] : 'Options';
      for (const f of OPT[on] || []) {
        if (f.t === 'rel') { for (const r in N.REL) { const b = el('button', (O.rel || 'h') === r ? 'go' : '', `<b>${N.REL_ICON[r]}</b> ${N.REL[r]}`); b.dataset.rel = r; b.onclick = () => { O.rel = r; A.saveOpts(); D.cancel(); options(true); A.status(N.REL[r] + ': tap ' + ('hvf'.includes(r) ? 'a line' + (r === 'f' ? ' or shape' : '') + '.' : '2 shapes. The first one stays put.')); }; sec.append(b); } continue; }
        if (f.t === 'tog') { const v = f.k === 'together' || f.k === 'relMarks' ? O[f.k] !== false : !!O[f.k], b = el('button', 'otog' + (v ? ' go' : ''), f.label); b.dataset.o = f.k; b.setAttribute('aria-pressed', v); b.onclick = () => { O[f.k] = !v; A.saveOpts(); options(true); A.redraw(); }; sec.append(b); continue; }
        const l = el('label', 'onum'), i = el('input'), len = f.t === 'len'; i.type = 'text'; i.inputMode = A.numPad ? 'none' : 'decimal'; i.autocomplete = 'off'; i.dataset.o = f.k; i.placeholder = f.must || !len ? '' : 'drag'; const v = O[f.k]; i.value = v === '' || v === undefined ? '' : len ? N.toUnit(v, A.unit()) : v;
        const set = () => { const x = len ? N.parseLength(i.value, A.unit()).mm : parseFloat(String(i.value).replace(',', '.')); O[f.k] = isFinite(x) && (x > 0 || f.k === 'angle' || f.k === 'total') ? x : ''; A.saveOpts(); A.redraw(); }; i.oninput = set; i.onkeydown = e => { if (e.key === 'Enter' || e.key === 'Escape') { i.blur(); e.preventDefault(); } e.stopPropagation(); }; i.onfocus = () => i.select();
        // N-93: inputmode none = never the device's own keyboard over the drawing. A finger or pen opens Napkin's own keypad
        // (same as dimensions and holes); a mouse types in the box as before.
        // The keypad opens on the click, after the finger lifts: opened on the press, the same tap would land on the key under it.
        if (A.numPad) { i.addEventListener('pointerdown', e => { i.readOnly = e.pointerType !== 'mouse'; if (i.readOnly) e.preventDefault(); }); i.addEventListener('blur', () => { i.readOnly = false; });
          i.addEventListener('click', () => { if (!i.readOnly) return; i.blur(); const old = i.value; A.numPad({ label: f.label, len, value: i.value, type: v => { i.value = v; set(); }, cancel: () => { i.value = old; set(); } }); }); }
        l.append(document.createTextNode(f.label + ' '), i); if (len) l.append(document.createTextNode(' ' + N.unitName(A.unit()))); sec.append(l);
      }
      const btn = (id, t, fn, cls) => { const b = el('button', cls || '', t); b.id = id; b.onclick = fn; sec.append(b); return b; };
      if (D.multi() && D.points() > 1) { btn('oDone', 'Done', () => D.finish(), 'go'); }
      if (D.points() > 0 || (picked && on !== 'select')) btn('oCancel', 'Cancel', () => D.cancel());
      if (on === 'select') { btn('oAll', 'All', D.pickAll); if (picked) { btn('oNone', 'None', D.pickNone); btn('oDel', 'Delete', D.removeSel); [['copy', 'Copy'], ['rotate', 'Rotate'], ['mirror', 'Mirror'], ['scale', 'Scale']].forEach(([id, t]) => btn('o_' + id, t, () => run(id))); btn('oCons', 'Construction', () => D.restyle({ cn: 1 }, 'Construction')); btn('oPart', 'Part line', () => D.restyle({ cn: 0 }, 'Part line')); btn('oLayer', 'To layer: ' + (A.layers().find(y => y.L === A.curLayer()) || { nm: 'Main' }).nm, () => D.restyle({ L: A.curLayer() }, 'Change layer')); } }
      if (LOOK.includes(on) || (on === 'select' && picked)) {
        const c = el('div', 'inks'); for (const k in N.INKS) { const b = el('button', 'ink' + (k === A.color() ? ' on' : '')); b.style.background = N.INKS[k].hex; b.dataset.c = k; b.title = N.INKS[k].name + (k === 'r' ? ': redline what should change' : ''); b.setAttribute('aria-label', N.INKS[k].name); b.onclick = () => { if (on === 'select') D.restyle({ c: k }, 'Color'); A.setColor(k); }; c.append(b); } sec.append(c);
        if (!['type', 'leader', 'notes', 'point'].includes(on)) { const f = el('div', 'fonts'); [['', 'Solid']].concat(Object.keys(N.FONTS).map(k => [k, N.FONTS[k].label])).forEach(([k, t]) => { const b = el('button', (O.font || '') === k ? 'go' : '', `<svg viewBox="0 0 44 10" width="44" height="10" aria-hidden="true"><path d="M1 5h42" stroke="currentColor" stroke-width="2" ${k ? `stroke-dasharray="${N.FONTS[k].dash.map(x => x / 2.4).join(' ')}"` : ''}/></svg><span>${t}</span>`); b.dataset.f = k; b.title = 'Line font: ' + t; b.onclick = () => { if (on === 'select') D.restyle({ f: k }, 'Line font'); O.font = k; A.saveOpts(); options(true); A.redraw(); }; f.append(b); }); sec.append(f); }
      }
      sec.hidden = !sec.children.length || A.frozen(); layout(); layout();
    }

    // ---------- Clear: press and hold, so a stray tap does nothing; Undo brings it all back ----------
    if (A.holdButton) A.holdButton($('clearHold'), A.clear);

    fill();
    return { refresh, options, layout: () => { layout(); layout(); }, fill, strip, most: () => most.slice(), openBox, closeBox, editor, snapSheet, layerSheet, closeLayers, layersOpen: () => !lwin.hidden, histSheet, closeSheet, askText, setLayout, sheet: () => sheet.hidden ? '' : sheetKind, isOpen: () => !sbox.hidden, list, cur: () => box.cur, dock: () => JSON.parse(JSON.stringify(dock)), byKey: k => (A.kid ? N.KID_TOOLS : ALL).find(id => T[id][2] === k && (id !== 'roomTool' || A.hasRoom())) || null,
      state: () => ({ tbx: { shut: dock.tbx.shut, e: dock.tbx.e }, opt: { shown: !$('topt').hidden, e: dock.opt.e } }), tick: () => { if (!lwin.hidden) layerSheet(true); } };
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
