/* Napkin Sketch - draft.js
   The 2D drafting tools at work: taps and drags on the sketch become exact shapes (sketch2d.js), with snaps, guide lines and a preview.
   N.makeDraft(A): A is what app.js lends (the room, the view, the look of new lines, the options...). app.js sends it the pointer while one of
   its tools is on, and calls paint() after the sheet is drawn. Every change is one Undo step (room.js). */
(function (G) {
  'use strict';
  const N = G.NAPKIN, PX = N.PX_PER_MM, MARK = '#e0119d', PICK = '#ff8a00';
  const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]), add = (a, b, k) => [a[0] + b[0] * (k === undefined ? 1 : k), a[1] + b[1] * (k === undefined ? 1 : k)], sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
  const unit = (a, b) => { const d = dist(a, b) || 1; return [(b[0] - a[0]) / d, (b[1] - a[1]) / d]; }, ang = (c, p) => Math.atan2(p[1] - c[1], p[0] - c[0]);

  N.makeDraft = function (A) {
    const O = A.opts, mm = x => (+x > 0 ? +x * PX : 0);
    let tool = null, pts = [], cand = null, snap = null, press = null, sel = new Set(), box = null, held = null, last = null;
    const S = () => A.shapes(), byId = id => A.room().shapes[id] ? Object.assign({ id }, A.room().shapes[id]) : null;
    const draw = list => A.room().putShapes([].concat(list).filter(Boolean).map(s => Object.assign({}, A.look(), s)), null, N.GEO_NAME[[].concat(list)[0].k]);
    const say = t => A.status(t);

    // ---------- what each drawing tool needs: n points (0 = as many as you like), and the shape they make ----------
    const exact = (a, b, L) => L ? add(a, unit(a, b), L) : b;
    const SHAPES = {
      shLine: { n: 2, k: 'l', make: p => ({ k: 'l', p: [p[0], exact(p[0], p[1], mm(O.len))] }) },
      shRect: { n: 2, k: 'r', make: p => ({ k: 'r', p: [p[0], [p[0][0] + (mm(O.w) ? Math.sign(p[1][0] - p[0][0] || 1) * mm(O.w) : p[1][0] - p[0][0]), p[0][1] + (mm(O.h) ? Math.sign(p[1][1] - p[0][1] || 1) * mm(O.h) : p[1][1] - p[0][1])]] }) },
      shCircle: { n: 2, k: 'c', make: p => ({ k: 'c', p: [p[0], exact(p[0], p[1], mm(O.dia) / 2)] }) },
      pline: { n: 0, k: 'P', make: (p, z) => ({ k: 'P', p: p.slice(), z }) }, spline: { n: 0, k: 's', make: (p, z) => ({ k: 's', p: p.slice(), z }) },
      conline: { n: 2, k: 'x', make: p => ({ k: 'x', p: [p[0], exact(p[0], p[1], mm(O.len))], f: 'h' }) }, cline: { n: 2, k: 'C', make: p => ({ k: 'C', p: p.slice(0, 2), f: 'c' }) },
      arc3: { n: 3, k: 'a', make: p => p.length < 3 ? { k: 'l', p } : { k: 'a', p: [p[0], p[2], p[1]] } },
      arcC: { n: 3, k: 'a', make: p => { if (p.length < 3) return { k: 'l', p }; const s = exact(p[0], p[1], mm(O.rad)), a = N.arcFrom(p[0], s, p[2], ((s[0] - p[0][0]) * (p[2][1] - p[0][1]) - (s[1] - p[0][1]) * (p[2][0] - p[0][0]) < 0) !== !!O.arcBig); return a && { k: 'a', p: a }; } },
      arcT: { n: 2, k: 'a', make: p => { const d = leave(p[0]), a = d && N.arcTangent(p[0], d, p[1]); return a ? { k: 'a', p: a } : { k: 'l', p }; } },
      circ2: { n: 2, k: 'c', make: p => ({ k: 'c', p: [[(p[0][0] + p[1][0]) / 2, (p[0][1] + p[1][1]) / 2], p[1]] }) },
      circ3: { n: 3, k: 'c', make: p => { if (p.length < 3) return { k: 'l', p }; const c = N.circ3(p[0], p[1], p[2]); return c && c.r < 2e5 && { k: 'c', p: [c.c, p[2]] }; } },
      ellipse: { n: 3, k: 'e', make: p => p.length < 3 ? { k: 'l', p } : { k: 'e', p } },
      rectC: { n: 2, k: 'r', make: p => { const w = mm(O.w) / 2 || Math.abs(p[1][0] - p[0][0]), h = mm(O.h) / 2 || Math.abs(p[1][1] - p[0][1]); return { k: 'r', p: [add(p[0], [-w, -h]), add(p[0], [w, h])] }; } },
      rect3: { n: 3, k: 'q', make: p => { if (p.length < 3) return { k: 'l', p }; const u = unit(p[0], p[1]), n = [-u[1], u[0]], h = (p[2][0] - p[1][0]) * n[0] + (p[2][1] - p[1][1]) * n[1]; return { k: 'q', p: [p[0], p[1], add(p[1], n, h)] }; } },
      polygon: { n: 2, k: 'g', make: p => { const n = Math.max(3, Math.min(60, Math.round(O.sides) || 6)), c = Math.cos(Math.PI / n), r0 = mm(O.across) / 2 || dist(p[0], p[1]), a = ang(p[0], p[1]) + (O.flats ? Math.PI / n : 0), r = O.flats ? r0 / c : r0; return { k: 'g', n, p: [p[0], [p[0][0] + r * Math.cos(a), p[0][1] + r * Math.sin(a)]] }; } },
      slot: { n: () => mm(O.slotW) ? 2 : 3, k: 'o', make: p => { const w = mm(O.slotW) / 2; if (!w && p.length < 3) return { k: 'l', p }; const u = unit(p[0], p[1]); return { k: 'o', p: [p[0], p[1], w ? add(p[0], [-u[1], u[0]], w) : p[2]] }; } },
      point: { n: 1, k: 'p', make: p => ({ k: 'p', p: [p[0]] }) },
      leader: { n: 2, k: 'n', make: p => ({ k: 'n', p, tx: 'Note', sz: textSize() }), text: 1 }, notes: { n: 1, k: 'N', make: p => ({ k: 'N', p: [p[0]], tx: 'NOTES:', sz: textSize() }), text: 1 }
    };
    const textSize = () => Math.max(4, Math.round((+O.textMM || 5) * PX));
    // the way a line or arc leaves its end at q (for the tangent arc)
    function leave(q) {
      let best = null, bd = 3;
      for (const s of S()) if (N.isLinear(s) || s.k === 'a' || (s.k === 'P' && !s.z)) {
        const Q = N.prims(s), e = s.p[s.p.length - 1], a = dist(s.p[0], q), b = dist(e, q);
        if (Math.min(a, b) >= bd) continue; bd = Math.min(a, b);
        const w = b <= a ? Q[Q.length - 1] : Q[0], g = b <= a ? 1 : -1;
        if (!w.c) best = [(w.b[0] - w.a[0]) * g, (w.b[1] - w.a[1]) * g];
        else { const t = b <= a ? w.a0 + w.sw : w.a0, d = (w.sw < 0 ? -1 : 1) * g; best = [-Math.sin(t) * d, Math.cos(t) * d]; }
      }
      return best;
    }
    const need = T => typeof T.n === 'function' ? T.n() : T.n;
    const HINT = {
      shLine: 'Line: drag from one end to the other.', shRect: 'Rectangle: drag from one corner to the opposite corner.', shCircle: 'Circle: drag from the center out.',
      pline: 'Polyline: tap each corner. Tap the last one again (or Done) to finish; tap the first one to close it.', spline: 'Spline: tap the points it goes through, then Done.', conline: 'Construction line: drag, or tap 2 points. It guides you and is not part of the shape.', cline: 'Centerline: drag, or tap 2 points.',
      arc3: 'Arc: drag from one end to the other, then tap where it bulges.', arcC: 'Arc from the center: tap the center, then the start, then the end.', arcT: 'Tangent arc: start on the end of a line, drag to where it stops.', circ2: 'Circle: drag straight across it, edge to edge.', circ3: 'Circle: tap 3 points on it.',
      ellipse: 'Ellipse: drag from the center to its long end, then tap how wide.', rectC: 'Rectangle: drag from the center to a corner.', rect3: 'Turned rectangle: drag one side, then tap how deep.', polygon: 'Polygon: drag from the center out.', slot: 'Slot: drag between the 2 end centers, then tap how wide.', point: 'Point: tap where it goes.',
      leader: 'Leader: drag from what it points at to where the words go.', notes: 'Notes: tap where the block goes. Tap a block to change it.',
      select: 'Select: tap things, or drag a box. Drag what is picked to move it.', copy: 'Copy: drag a thing (or what you picked) to where the copy goes.', rotate: 'Rotate: tap a thing, tap the center, then drag round.', scale: 'Scale: tap a thing, tap the fixed point, then drag.', mirror: 'Mirror: tap a thing, then tap the line to mirror across (or drag one).',
      patL: 'Pattern in a row: tap a thing, then drag to where the next one goes.', patC: 'Pattern round a center: tap a thing, then tap the center.', offset: 'Offset: tap a line or shape, then tap the side.', trim: 'Trim: tap a piece, or drag across several. It goes back to the nearest line that crosses it.', extend: 'Extend: tap near the end of a line. It runs on to the next line.',
      brk: 'Break: tap a line where it should split.', join: 'Join: tap 2 lines that touch or run in line.', explode: 'Explode: tap a rectangle, polygon, slot or polyline to get single lines.', fillet: 'Fillet: tap a corner, or 2 lines.', chamfer: 'Chamfer: tap a corner, or 2 lines.', grab: 'Drag ends: grab the end of a line (or a corner, or a circle) and drag. It snaps to other ends. The square in the middle of a side pushes that side; the diamond moves the whole shape.',
      rel: 'Relations: tap the shapes that belong together. Tap a mark to remove it.', del: 'Delete: tap a thing to remove it.'
    };
    const NEXT = { arc3: ['', 'Arc: now the other end.', 'Arc: tap where it bulges.'], arcC: ['', 'Arc: now where it starts.', 'Arc: now where it ends.'], circ3: ['', 'Circle: the second point.', 'Circle: the third point.'], ellipse: ['', 'Ellipse: now the long end.', 'Ellipse: tap how wide.'], rect3: ['', 'Rectangle: the end of that side.', 'Rectangle: tap how deep.'], slot: ['', 'Slot: the other end center.', 'Slot: tap how wide.'] };

    // ---------- things on the sheet: 'sh:id', 's:id' (freehand), 'l:id' (text), 'dm:id', 'ho:id' ----------
    function hit(p) {
      const z = A.v.s, R = 14 / z; let b = null, bd = R;
      for (const s of S()) if (A.free(s) && N.isDrawn(s)) { const d = N.shapeDist(s, p); if (d < bd) { bd = d; b = 'sh:' + s.id; } }
      const L = A.labels().filter(A.free).find(x => N.labelHit(x, p)); if (L && bd > 4 / z) return 'l:' + L.id;
      const h = A.holes().filter(A.free).find(x => N.holeHit(x, p, z)); if (h && bd > 4 / z) return 'ho:' + h.id;
      for (const s of A.strokes()) if (A.free(s)) for (let i = 1; i < s.pts.length; i++) { const d = N.segDist(p, s.pts[i - 1], s.pts[i]); if (d < bd) { bd = d; b = 's:' + s.id; } }
      if (b) return b;
      const d = A.dims().filter(A.free).find(x => N.dimHit(x, p, z)); return d ? 'dm:' + d.id : null;
    }
    const kindOf = key => key.slice(0, key.indexOf(':')), idOf = key => key.slice(key.indexOf(':') + 1);
    function thing(key) { const id = idOf(key), k = kindOf(key), L = { sh: S, s: A.strokes, l: A.labels, dm: A.dims, ho: A.holes }[k]().find(x => x.id === id); return L || null; }
    const hitShape = p => { const h = hit(p); return h && kindOf(h) === 'sh' ? thing(h) : null; };
    const hitLine = p => { const h = hit(p); return h && (kindOf(h) === 'sh' || kindOf(h) === 's') ? thing(h) : null; };
    const all = () => [].concat(S().filter(s => A.free(s) && N.isDrawn(s)).map(s => 'sh:' + s.id), A.strokes().filter(A.free).map(s => 's:' + s.id), A.labels().filter(A.free).map(s => 'l:' + s.id), A.holes().filter(A.free).map(s => 'ho:' + s.id), A.dims().filter(A.free).map(s => 'dm:' + s.id));
    const ptsOf = key => { const x = thing(key), k = kindOf(key); return !x ? [] : k === 'sh' ? N.shapeExtent(x) : k === 's' ? x.pts : k === 'l' ? [[x.x, x.y], [x.x + x.size * 0.6 * x.text.length, x.y]] : k === 'ho' ? [[x.x, x.y]] : x.p; };
    const others = id => A.strokes().filter(s => s.id !== id).concat(S().filter(s => s.id !== id && N.isDrawn(s)));
    function prune() { for (const k of [...sel]) if (!thing(k)) sel.delete(k); }

    // move, turn, scale or flip things. copies: how many times (0 = the things themselves); T(i) = the change for copy i
    function apply(keys, label, T, copies) {
      const R = A.room(), rel = S().filter(s => s.k === 'R');
      const map = {}, moved = {};
      const one = (key, t, copy) => {
        const x = thing(key), k = kindOf(key); if (!x) return;
        const id = copy ? null : x.id, tm = copy ? Date.now() : x.t;
        if (k === 'sh') { const s = N.mapShape(x, t); if (copy) { delete s.id; s.t = tm; const r = N.shapeRec(N.shapeOk(s) || x); map[r.path + '/' + R.newKey(r.path)] = r.rec; } else moved[id] = s; return; }
        const o = k === 's' ? Object.assign({}, x, { pts: x.pts.map(t.fn) }) : k === 'dm' ? N.mapDim(x, t) : (() => { const q = t.fn([x.x, x.y]); return Object.assign({}, x, { x: q[0], y: q[1], size: x.size ? x.size * t.k : undefined }); })();
        o.t = tm; map[k + '/' + (id || R.newKey(k))] = R.recOf[k](o);
      };
      if (copies) for (let i = 1; i <= copies; i++) keys.forEach(k => one(k, T(i), true)); else keys.forEach(k => one(k, T(0), false));
      let list = [];
      if (Object.keys(moved).length) { const M = N.relax(byId, rel, moved); if (!M) { say('That is fixed. Remove its Fix mark first (Relations).'); return false; } list = Object.keys(M).map(id => Object.assign({}, M[id], { id })); }
      R.group(label, () => { if (list.length) R.putShapes(list, null, label); if (Object.keys(map).length) R.commit(label, map); });
      return true;
    }
    // some shapes replaced by others (trim, fillet...): the first piece keeps the id, so its relations stay
    function swap(s, pieces, label) {
      const R = A.room();
      if (s.pts) { R.cut({ s: { [s.id]: pieces.map(x => x.pts) } }, 's', label); return; }
      pieces = pieces.slice(); if (pieces.length) pieces[0] = Object.assign({}, pieces[0], { id: s.id });
      R.putShapes(pieces, pieces.length ? [] : [s.id], label);
    }
    const relax = (moved, label) => { const M = N.relax(byId, S().filter(s => s.k === 'R'), moved); if (!M) { say('That is fixed. Remove its Fix mark first (Relations).'); return false; } A.room().putShapes(Object.keys(M).map(id => Object.assign({}, M[id], { id })), null, label); return true; };

    // ---------- snapping ----------
    function find(p, from, skip) {
      const D = A.snapData(skip), on = Object.assign({}, O.snaps);
      if (!A.snapOn()) return { p, k: null, guides: [] };
      const mine = pts.map(q => ({ p: q, t: 'end' }));
      return N.findSnap(p, { targets: D.targets.concat(from ? mine.slice(0, -1) : []), prims: D.prims, from, on, rad: 16 / A.v.s, grid: A.gridSnap });
    }
    const flat = p => ({ p, k: null, guides: [] });

    // ---------- finishing a shape ----------
    function commit(z) {
      const T = SHAPES[tool], p = pts; pts = []; cand = null;
      const s = p.length && T.make(p, z ? 1 : 0), ok = s && N.shapeOk(Object.assign({}, A.look(), s));
      if (!ok || (ok.k !== T.k)) { say(HINT[tool]); return A.redraw(); }
      if (T.text) { askNote(ok); return A.redraw(); }
      const ids = draw(s); if (!ids.length) return;
      last = ids[0]; say(N.shapeText(ok, A.unit()) + '. Undo takes it back.');
      if (tool === 'arcT') pts = []; A.redraw();
    }
    function askNote(s, id) {
      A.askText({ title: s.k === 'n' ? 'Leader note' : 'Notes', value: id ? s.tx : s.k === 'N' ? 'NOTES:\n1. ' : '', multi: true, ok: t => {
        if (!A.room() || !A.room().canDraw()) return;
        if (!t.trim()) { if (id) A.room().erase([], [], 's', [], [], [id], 'Remove note'); return; }
        const o = Object.assign({}, s, { tx: t.replace(/\s+$/, '') }); if (id) o.id = id;
        A.room().putShapes([o], null, id ? 'Change note' : N.GEO_NAME[s.k]); say(id ? 'Note changed.' : 'Note added. Tap it with this tool to change it.');
      } });
    }

    // ---------- the pointer ----------
    // p = sketch px; e = the event. down: a finger or button goes down; move: dragged; up: lifted (moved = it was a drag, not a tap)
    const DRAW = () => !!SHAPES[tool];
    function down(p, e) {
      press = { p, x: e.clientX, y: e.clientY, moved: false, cont: pts.length > 0 };
      if (DRAW()) {
        const T = SHAPES[tool], from = pts[pts.length - 1];
        if (T.text) { const h = hitShape(p); if (h && h.k === T.k && !pts.length) { press.note = h; return; } }
        snap = find(p, from); if (tool === 'arcT' && !pts.length) { const q = endNear(p); if (q) snap = { p: q, k: 'end', guides: [] }; }
        if (!pts.length) pts = [snap.p]; else cand = snap.p;
        A.redraw(); return;
      }
      const E = EDIT[tool]; if (E && E.down) E.down(p, e); A.redraw();
    }
    const endNear = p => { let b = null, d = 24 / A.v.s; for (const s of S()) if (N.isLinear(s) || s.k === 'a' || (s.k === 'P' && !s.z)) for (const q of [s.p[0], s.p[s.p.length - 1]]) if (dist(p, q) < d) { d = dist(p, q); b = q; } return b; };
    function move(p, e) {
      if (!press) return hover(p);
      if (!press.moved && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 8) press.moved = true;
      if (DRAW()) {
        if (press.note) return;
        if (!press.moved && !press.cont) return;
        snap = find(p, pts[pts.length - 1]); cand = snap.p; showSize(); A.redraw(); return;
      }
      const E = EDIT[tool]; if (E && E.move) E.move(p, e, press); A.redraw();
    }
    function hover(p) {   // a mouse with no button down: preview and guides
      if (DRAW()) { snap = find(p, pts[pts.length - 1]); if (pts.length) { cand = snap.p; showSize(); } A.redraw(); return; }
      const E = EDIT[tool]; if (E && E.hover) { E.hover(p); A.redraw(); }
    }
    function showSize() { const T = SHAPES[tool], s = cand && T.make(pts.concat([cand])), k = s && N.shapeOk(s); if (k && !T.text) say(N.shapeText(k, A.unit()) + (A.snapOn() ? '' : ' (freeform)')); }
    function up(p, e, ok) {
      const pr = press; press = null; if (!pr) return;
      if (!ok) { cand = null; if (!pr.cont) pts = []; box = null; held = null; A.redraw(); return; }
      if (DRAW()) {
        const T = SHAPES[tool];
        if (pr.note) { askNote(pr.note, pr.note.id); return; }
        const n = need(T);
        if (n === 1) return commit();
        if (!pr.cont && !pr.moved) { say(NEXT[tool] ? NEXT[tool][1] : n ? 'Now tap the other point (or drag next time).' : 'Tap the next point.'); A.redraw(); return; }   // the first tap
        const q = find(p, pts[pts.length - 1]).p, near_ = 14 / A.v.s;
        if (!n && pts.length > 1 && dist(q, pts[pts.length - 1]) < near_ && !pr.moved) return finish();
        if (!n && pts.length > 2 && dist(q, pts[0]) < near_) return commit(true);
        if (dist(q, pts[pts.length - 1]) < 1) { cand = null; say(HINT[tool]); if (!pr.cont) pts = []; A.redraw(); return; }
        pts.push(q); cand = null;
        if (n && pts.length >= n) return commit();
        say(NEXT[tool] ? NEXT[tool][pts.length] : 'Tap the next point. Done finishes.'); A.options(); A.redraw(); return;
      }
      const E = EDIT[tool]; if (E && E.up) E.up(p, pr, e); prune(); A.redraw();
    }
    function finish() { if (DRAW() && !need(SHAPES[tool]) && pts.length > 1) commit(false); else if (EDIT[tool] && EDIT[tool].done) EDIT[tool].done(); else cancel(); A.options(); }
    function cancel() { const was = pts.length || held || sel.size; pts = []; cand = null; held = null; box = null; snap = null; press = null; if (!was) return false; sel.clear(); A.options(); A.redraw(); return true; }

    // ---------- the changing tools ----------
    const pickOne = p => { const h = hit(p); if (h) { sel.clear(); sel.add(h); say('Picked. ' + HINT[tool].replace(/^[^:]*: tap a thing, (then )?/, 'Now ')); } else say('Nothing there. ' + HINT[tool]); return h; };
    const base = p => find(p, null).p;
    const dragCopy = (label, copies, T) => ({
      down: p => { if (!sel.size) { const h = hit(p); if (h) { sel.clear(); sel.add(h); press.solo = true; } } if (sel.size) held = { a: base(p), b: null }; },
      move: (p, e, pr) => { if (held && pr.moved) { snap = find(p, held.a, idsOf(sel)); held.b = snap.p; } },
      up: (p, pr) => { const h = held; held = null; if (!sel.size) return say('Nothing there. ' + HINT[tool]); if (!pr.moved || !h || !h.b) return say(HINT[tool]); if (apply([...sel], label, i => T(sub(h.b, h.a), i), copies())) { say(label + ' done. Undo takes it back.'); if (pr.solo) sel.clear(); } },
      ghost: () => held && held.b ? Array.from({ length: Math.min(12, copies() || 1) }, (_, i) => T(sub(held.b, held.a), i + 1)) : []
    });
    const idsOf = set => { const o = {}; set.forEach(k => { o[idOf(k)] = 1; }); return o; };
    const stepVec = d => mm(O.space) ? add([0, 0], unit([0, 0], d), mm(O.space)) : d;
    const count = () => Math.max(2, Math.min(60, Math.round(O.count) || 3)) - 1;
    // pick a thing, tap a fixed point, then drag (or the exact number goes at once)
    const about = (label, val, T, neutral) => ({
      up: (p, pr) => {
        if (!sel.size) return void pickOne(p);
        if (!held) { held = { c: base(p) }; const x = val(); if (x) { const c = held.c; held = null; if (apply([...sel], label, () => T(c, x))) say(label + ' done. Undo takes it back.'); return; } return say(label + ': now drag, or type the number in Tool options first.'); }
        const h = held; if (h.x === undefined || h.x === neutral) return say(label + ': drag farther.');
        held = null; if (apply([...sel], label, () => T(h.c, h.x))) say(label + ' done. Undo takes it back.'); void pr;
      },
      move: (p, e, pr) => { if (held && held.c) { if (!held.s) held.s = pr.p; held.x = held.by(p); say(held.text()); } },
      down: p => { if (held && held.c) { held.s = p; held.x = neutral; } }, ghost: () => held && held.c && held.x !== undefined && held.x !== neutral ? [T(held.c, held.x)] : []
    });
    const rot = about('Rotate', () => +O.angle ? -O.angle * Math.PI / 180 : 0, (c, a) => N.xfRotate(c, a), 0), scl = about('Scale', () => +O.factor > 0 ? +O.factor : 0, (c, k) => N.xfScale(c, k), 1);
    const rm = rot.move, sm = scl.move;
    rot.move = (p, e, pr) => { if (held) { held.by = q => { let a = ang(held.c, q) - ang(held.c, held.s); while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; const st = (O.snaps.polar || 5) * Math.PI / 180; return A.snapOn() ? Math.round(a / st) * st : a; }; held.text = () => 'Rotate ' + N.fmtNum(-held.x * 180 / Math.PI) + '\u00b0'; } rm(p, e, pr); };
    scl.move = (p, e, pr) => { if (held) { held.by = q => { const k = dist(held.c, q) / Math.max(4, dist(held.c, held.s)); return Math.max(0.05, A.snapOn() ? Math.round(k * 20) / 20 : k); }; held.text = () => 'Scale x' + N.fmtNum(held.x * 100) + '%'; } sm(p, e, pr); };
    const corner = cham => ({ up: p => {
      const r = mm(cham ? O.cham : O.fillet), lab = cham ? 'Chamfer' : 'Fillet'; if (!r) return say('Type the ' + (cham ? 'size' : 'radius') + ' in Tool options first.');
      const c = !held && N.cornerAt(S().filter(A.free), p, 20 / A.v.s); let x = null;
      if (c) x = N.filletCorner(c, r, cham);
      else { const h = hitShape(p); if (!h) { held = null; return say('Tap a corner, or 2 lines.'); } if (!held) { held = { s: h, p }; return say(lab + ': now tap the other line.'); } const a = held; held = null; x = h.id === a.s.id ? 'Tap 2 different lines.' : N.filletLines(a.s, a.p, h, p, r, cham); }
      if (x === 'too big') return say('That ' + (cham ? 'size' : 'radius') + ' does not fit there. Type a smaller one.'); if (typeof x === 'string') return say(x);
      A.room().putShapes(x.put, x.del, lab); say(lab + ' ' + N.fmtLen(r / PX, A.unit()) + ' ' + N.unitName(A.unit()) + ' done. Undo takes it back.');
    } });
    function trimAt(p) { const s = hitLine(p); if (!s) return false; swap(s, N.trimShape(s, p, others(s.id)), 'Trim'); return true; }
    let grabbed = null;
    // where a joined end goes: with an end grab, where the finger is; with a side or center dot, its corner moved the same way
    const follow = (g, w) => g.h.mid ? add(w.q, g.h.shift(g.to)) : g.to;
    const EDIT = {
      select: {
        down: p => { const h = hit(p); press.hit = h; if (h && sel.has(h)) held = { a: base(p), b: null }; else if (h) press.fresh = true; else box = [p, p, [p]]; },
        move: (p, e, pr) => { if (!pr.moved) return; if (pr.fresh) { if (!e.shiftKey) sel.clear(); sel.add(pr.hit); pr.fresh = false; held = { a: base(pr.p), b: null }; } if (held) { snap = find(p, held.a, idsOf(sel)); held.b = snap.p; } else if (box) { box[1] = p; box[2].push(p); } },
        up: (p, pr, e) => {
          if (held && held.b) { const h = held; held = null; apply([...sel], 'Move', () => N.xfMove(h.b[0] - h.a[0], h.b[1] - h.a[1])); return; }
          held = null;
          if (box && pr.moved) { const L = O.lasso ? box[2] : [[Math.min(box[0][0], p[0]), Math.min(box[0][1], p[1])], [Math.max(box[0][0], p[0]), Math.max(box[0][1], p[1])]]; box = null;
            if (!e.shiftKey && !O.addSel) sel.clear();
            for (const k of all()) { const P = ptsOf(k); if (P.length && P.every(q => O.lasso ? N.inside(q, L) : q[0] >= L[0][0] && q[0] <= L[1][0] && q[1] >= L[0][1] && q[1] <= L[1][1])) sel.add(k); } }
          else { box = null; if (pr.hit) { if (sel.has(pr.hit)) sel.delete(pr.hit); else { sel.add(pr.hit); } } else if (!e.shiftKey) sel.clear(); }
          say(sel.size ? sel.size + ' picked. Drag to move, or use another tool on them.' : HINT.select); A.options();
        }, ghost: () => held && held.b ? [N.xfMove(held.b[0] - held.a[0], held.b[1] - held.a[1])] : []
      },
      copy: dragCopy('Copy', () => 1, d => N.xfMove(d[0], d[1])), patL: dragCopy('Pattern', count, (d, i) => { const s = stepVec(d); return N.xfMove(s[0] * i, s[1] * i); }),
      rotate: rot, scale: scl,
      patC: { up: p => { if (!sel.size) return void pickOne(p); const c = base(p), n = count() + 1, tot = (+O.total || 360) * Math.PI / 180, st = Math.abs(Math.abs(tot) - 2 * Math.PI) < 1e-6 ? tot / n : tot / (n - 1); if (apply([...sel], 'Pattern', i => N.xfRotate(c, -st * i), n - 1)) { say(n + ' round the center. Undo takes it back.'); sel.clear(); } } },
      mirror: {
        down: p => { if (sel.size) held = { a: base(p), b: null }; }, move: (p, e, pr) => { if (held && pr.moved) { snap = find(p, held.a); held.b = snap.p; } },
        up: (p, pr) => {
          const h = held; held = null; if (!sel.size) return void pickOne(p);
          let a, b; if (pr.moved && h && h.b && dist(h.a, h.b) > 2) { a = h.a; b = h.b; } else { const s = hitLine(p); if (!s) return say('Tap the line to mirror across, or drag one.'); let best = null, bd = 1e9; for (const q of N.prims(s)) if (!q.c) { const n = N.pathNear(q, p); if (n.d < bd) { bd = n.d; best = q; } } if (!best) return say('Mirror across a straight line.'); a = best.a; b = best.b; if (sel.has('sh:' + s.id)) { sel.delete('sh:' + s.id); if (!sel.size) return say('Pick something else to mirror across that line.'); } }
          const T = N.xfMirror(a, b); if (O.mirrorMove ? apply([...sel], 'Mirror', () => T) : apply([...sel], 'Mirror', () => T, 1)) { say('Mirrored. Undo takes it back.'); sel.clear(); }
        }, ghost: () => held && held.b && dist(held.a, held.b) > 2 ? [N.xfMirror(held.a, held.b)] : []
      },
      offset: {
        down: p => { if (!held) { const s = hitLine(p); if (s) held = { s }; } }, move: (p, e, pr) => { if (held && pr.moved) held.q = p; }, hover: p => { if (held) held.q = p; },
        up: (p, pr) => { if (!held) return say('Nothing there. ' + HINT.offset); if (!pr.moved && !held.ready) { held.ready = true; return say('Offset: now tap the side.'); }
          const h = held, d = mm(O.offset); held = null; if (!d) return say('Type the distance in Tool options first.'); const s = N.offsetShape(h.s, d, p); if (!s) return say('That distance does not fit there. Type a smaller one.'); delete s.id; delete s.t; if (h.s.pts) Object.assign(s, { c: h.s.c }); if (A.room().putShapes([s], null, 'Offset').length) say('Offset ' + N.fmtLen(d / PX, A.unit()) + ' ' + N.unitName(A.unit()) + '. Undo takes it back.'); }
      },
      trim: { down: p => { press.last = p; }, move: (p, e, pr) => { if (!pr.moved) return; const a = pr.last; pr.last = p; if (dist(a, p) < 0.5) return; const w = [{ a, b: p }]; for (const s of S().concat(A.strokes())) { if (!A.free(s) || !N.isDrawn(s)) continue; const m = [].concat(...N.prims(s).map(q => N.meet(w[0], q)))[0]; if (m) { swap(s, N.trimShape(s, m.p, others(s.id)), 'Trim'); pr.cut = (pr.cut || 0) + 1; return; } } },
        up: (p, pr) => { if (pr.moved) return say(pr.cut ? 'Trimmed ' + pr.cut + '. Undo takes them back one at a time.' : HINT.trim); say(trimAt(p) ? 'Trimmed. Undo takes it back.' : 'Nothing there. ' + HINT.trim); } },
      extend: { up: p => { const s = hitShape(p); if (!s) return say('Tap near the end of a line or an arc.'); const x = N.extendShape(s, p, others(s.id)); if (!x) return say('Nothing in its way on that end.'); relax({ [s.id]: x }, 'Extend'); say('Extended. Undo takes it back.'); } },
      brk: { up: p => { const s = hitLine(p); if (!s) return say('Nothing there. ' + HINT.brk); const x = N.breakShape(s, s.pts ? p : find(p, null).p); if (!x || !x.length) return say('Tap away from the end of the line.'); swap(s, x, 'Break'); say('Split. Undo takes it back.'); } },
      join: { up: p => { const s = hitShape(p); if (!s) return say('Nothing there. ' + HINT.join); if (!held) { held = { s }; return say('Join: now tap the other one.'); } const a = held.s; held = null; if (a.id === s.id) return say('Tap 2 different lines.'); const x = N.joinShapes(a, s, 3); if (!x) return say('Those do not touch, or do not run in line. Drag the ends together first.'); A.room().putShapes([Object.assign({}, x, { id: a.id })], [s.id], 'Join'); say('Joined. Undo takes it back.'); } },
      explode: { up: p => { const s = hitShape(p), x = s && N.explodeShape(s); if (!x) return say(s ? 'That is one piece already.' : 'Nothing there. ' + HINT.explode); swap(s, x, 'Explode'); say(x.length + ' single lines now. Undo takes it back.'); } },
      fillet: corner(false), chamfer: corner(true),
      grab: {
        // R = how near, in screen px (22 here); pointsOnly = Move's dots (N.cornerHandles: real ends and corners only; no side, center, width or control dots, no freehand ends)
        // pointsOnly (Move): a small shape's dots reach less, at most 0.3 of its size on screen (never under 6 px), so a press on a
        // small circle, box or short line still moves all of it and does not land on a dot every time
        near: (p, R, pointsOnly) => { let b = null, d = (R || 22) / A.v.s; for (const s of S()) if (A.free(s) && N.isDrawn(s)) { const cap = pointsOnly ? dotReach(s, d) : d; for (const h of pointsOnly ? N.cornerHandles(s) : N.handles(s).concat(N.pushHandles(s))) { const x = dist(h.p, p) * (h.end ? 0.8 : 1); if (x < d && x < cap) { d = x; b = { s, h }; } } }
          if (!pointsOnly) for (const s of A.strokes()) if (A.free(s)) for (const l of [0, 1]) { const q = l ? s.pts[s.pts.length - 1] : s.pts[0]; if (dist(q, p) < d) { d = dist(q, p); b = { s, h: { p: q, end: true }, pull: l }; } } return b; },
        hover: p => { const g = EDIT.grab.near(p); snap = g ? { p: g.h.p, k: 'end', guides: [] } : null; },
        down: (p, e, R, pointsOnly) => { grabbed = EDIT.grab.near(p, R, pointsOnly); if (!grabbed) { const h = hitShape(p); if (h) say('Grab one of its ends or corners.'); return; } const g = grabbed; g.with = []; const at = g.h.mid ? g.h.moves : g.h.end ? [g.h.p] : []; if (O.together !== false) for (const q of at) for (const s of S()) if (s.id !== g.s.id && A.free(s)) for (const h of N.handles(s)) if (h.end && dist(h.p, q) < 0.6) g.with.push({ s, i: h.i, q }); },
        move: (p, e, pr) => { const g = grabbed; if (!g || !pr.moved) return; const sk = { [g.s.id]: 1 }; g.with.forEach(w => { sk[w.s.id] = 1; }); const H = N.isLinear(g.s) && !g.h.mid ? g.s.p[g.h.i === 0 ? 1 : 0] : null; snap = find(p, H, sk); g.to = snap.p; if (!g.s.pts) { const o = N.shapeOk(g.h.set(g.to)); if (o) say(N.shapeText(o, A.unit())); } },
        up: (p, pr) => { const g = grabbed; grabbed = null; if (!g || !pr.moved || !g.to) return say(HINT.grab); if (g.s.pts) { A.room().moveStroke(g.s.id, N.pullStroke(g.s.pts, g.pull, g.to), 's'); return say('Moved the end. Undo takes it back.'); }
          const M = { [g.s.id]: g.h.set(g.to) }; if (!N.shapeOk(M[g.s.id])) return say('Too small. Drag farther out.'); g.with.forEach(w => { const s = M[w.s.id] || w.s; M[w.s.id] = N.handles(s)[w.i].set(follow(g, w)); }); if (relax(M, g.h.mid ? (g.h.mid === 'side' ? 'Push side' : 'Move shape') : 'Drag end')) say('Moved. Undo takes it back.'); },
        shown: () => { const g = grabbed; if (!g || !g.to) return []; if (g.s.pts) return [{ pts: N.pullStroke(g.s.pts, g.pull, g.to), c: g.s.c }]; const M = { [g.s.id]: g.h.set(g.to) }; g.with.forEach(w => { const s = M[w.s.id] || w.s; M[w.s.id] = N.handles(s)[w.i].set(follow(g, w)); }); return Object.values(M).map(s => N.shapeOk(s)).filter(Boolean); }
      },
      rel: { up: p => {
        const m = marks().find(x => dist(x.at, p) < 14 / A.v.s); if (m) { A.room().erase([], [], 's', [], [], [m.id], 'Remove relation'); held = null; return say(N.REL[m.r] + ' removed. The lines stay as they are. Undo brings it back.'); }
        const s = hitShape(p), r = O.rel || 'h'; if (!s) { held = null; return say('Nothing there. ' + HINT.rel); }
        const a = held && held.s, why = N.relCheck(r, a || s, a ? s : null); if (why === 'two') { held = { s, p }; return say(N.REL[r] + ': now tap the other one. The first one stays put.'); } if (why) { held = null; return say(why); }
        const R = { k: 'R', p: [], r, a: a ? a.id : s.id, b: a ? s.id : '' };
        if (r === 'c') { const hn = (q, at) => { const H = N.handles(q); let b = 0; H.forEach((h, i) => { if (dist(h.p, at) < dist(H[b].p, at)) b = i; }); return b; }; R.i = hn(a, held.p); R.j = hn(s, p); }
        held = null; if (S().some(x => x.k === 'R' && x.r === r && ((x.a === R.a && x.b === R.b) || (x.a === R.b && x.b === R.a)))) return say('They have that already.');
        const t = r === 'f' ? null : N.relApply(R, a || null, s);
        if (t) { const M = N.relax(byId, S().filter(x => x.k === 'R'), { [s.id]: t }); if (!M) return say('One of those is fixed. Tap the fixed one first.'); A.room().group(N.REL[r], () => { A.room().putShapes(Object.keys(M).map(id => Object.assign({}, M[id], { id }))); A.room().addShape(R); }); } else A.room().addShape(R);
        say(N.REL[r] + ' set. Tap its mark to remove it.');
      } },
      del: { up: p => { const h = sel.size ? null : hit(p); if (sel.size) return removeSel(); if (!h) return say('Nothing there. ' + HINT.del); sel.add(h); removeSel(); } }
    };
    function removeSel() { prune(); const by = k => [...sel].filter(x => kindOf(x) === k).map(idOf), n = sel.size; if (!n) return say('Nothing is picked.'); A.room().erase(by('s'), by('l'), 's', by('dm'), by('ho'), by('sh'), 'Delete'); sel.clear(); say(n + ' removed. Undo brings ' + (n > 1 ? 'them' : 'it') + ' back.'); A.options(); A.redraw(); }
    // look, layer or construction for everything picked
    function restyle(ch, label) {
      const R = A.room(), map = {}, sh = [];
      for (const key of sel) { const x = thing(key), k = kindOf(key); if (!x) continue; const o = Object.assign({}, x, ch); if (k === 'dm') delete o.du; if (k === 'sh') { if (ch.cn !== undefined && x.k === 'x' && !ch.cn) { o.k = 'l'; delete o.f; } sh.push(o); } else map[k + '/' + x.id] = R.recOf[k](o); }
      R.group(label, () => { if (sh.length) R.putShapes(sh, null, label); if (Object.keys(map).length) R.commit(label, map); }); A.redraw();
    }

    // ---------- Move (N-97, N-100). app.js owns the Move tool and asks here first ----------
    // While Move is on, every shape shows its end points and corners as dots. A press on a dot drags just that point, through the
    // Drag ends code itself (same snaps, joined ends follow), so Ends is no longer needed for it. The closed shape Move last took
    // shows a round turn handle above it: drag it round and the shape turns about its own middle (every 15 degrees with Snap on),
    // one Undo step. A press anywhere else stays with app.js (the whole thing moves, as before).
    let moveOn = false, mv = null, turnId = null;          // mv: 'grab' (a dot) or {turn, c, a0, x} while a press is Move's here
    const MOVE_HINT = 'Move: drag a shape from inside or by its line, or any line or text. A dot moves just that point; the round handle turns the shape.';
    const reach = e => (e && e.pointerType === 'mouse' ? 10 : 16);
    function dotReach(s, R) {   // world units: R, or less for a small shape (see EDIT.grab.near)
      const P = N.shapeExtent(s); if (!P || !P.length) return R;
      const xs = P.map(q => q[0]), ys = P.map(q => q[1]), w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
      return Math.min(R, Math.max(6 / A.v.s, 0.3 * (N.isClosed(s) ? Math.min(w, h) : Math.max(w, h))));
    }   // screen px round a dot: a pen or a finger lands less exactly than a mouse
    const turnShape = () => { const s = turnId && S().find(x => x.id === turnId); return s && A.free(s) && N.canTurn(s) ? s : null; };
    function turnSpot(s) {   // the turn handle: a fixed screen distance above the top of the shape, on a stem from its middle
      const P = N.shapeExtent(s), c = N.shapeCenter(s), top = Math.min(...P.map(q => q[1]));
      return { c, at: [c[0], top - 34 / A.v.s], top: [c[0], top] };
    }
    const turnText = a => { const d = -a * 180 / Math.PI; return N.fmtNum(Math.abs(d) < 1e-9 ? 0 : d) + '\u00b0'; };
    // what = 'turn' (only the turn handle) or 'point' (a shape's dot). true = this press is ours: send its moves and lift here
    function moveDown(p, e, what) {
      if (!moveOn || mv || !A.room() || !A.room().canDraw()) return false;
      if (what === 'turn') {
        const s = turnShape(); if (!s) return false; const T = turnSpot(s);
        if (dist(T.at, p) * A.v.s > reach(e) + 4) return false;
        press = { p, x: e.clientX, y: e.clientY, moved: false }; mv = { turn: s, c: T.c, a0: ang(T.c, p), x: 0 }; say('Turn: drag round. ' + (A.snapOn() ? 'It snaps every 15\u00b0.' : 'Freeform.')); return true;
      }
      if (!EDIT.grab.near(p, reach(e), true)) return false;
      press = { p, x: e.clientX, y: e.clientY, moved: false }; EDIT.grab.down(p, e, reach(e), true);
      if (!grabbed) { press = null; return false; }
      mv = 'grab'; turnId = N.canTurn(grabbed.s) ? grabbed.s.id : null; return true;
    }
    function moveMove(p, e) {
      if (!mv || !press) return;
      if (!press.moved && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 8) press.moved = true;
      if (mv === 'grab') EDIT.grab.move(p, e, press);
      else if (press.moved) {
        let a = ang(mv.c, p) - mv.a0; while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI;
        const st = Math.PI / 12; mv.x = A.snapOn() ? Math.round(a / st) * st : a; say('Turn ' + turnText(mv.x) + (A.snapOn() ? '' : ' (freeform)'));
      }
      A.redraw();
    }
    function moveUp(p, e, ok) {
      const m = mv, pr = press; mv = null; press = null; if (!m) return;
      if (m === 'grab') { if (ok && pr && pr.moved) EDIT.grab.up(p, pr); else if (ok) say(MOVE_HINT); grabbed = null; snap = null; A.redraw(); return; }
      if (ok && pr && pr.moved && Math.abs(m.x) > 1e-9) { const c = m.c, a = m.x; if (apply(['sh:' + m.turn.id], 'Rotate', () => N.xfRotate(c, a))) say('Turned ' + turnText(a) + '. Undo takes it back.'); }
      else if (ok) say('Turn: drag the round handle around the shape.');
      A.redraw();
    }
    // a mouse with no button down: '' over nothing of ours, 'point' over a dot, 'turn' over the turn handle (app.js sets the cursor)
    function moveHover(p) {
      if (!moveOn || mv) return '';
      const s = turnShape(), T = s && turnSpot(s), g = EDIT.grab.near(p, 10, true), was = snap;
      snap = g ? { p: g.h.p, k: 'end', guides: [] } : null; if (snap !== was && (snap || was)) A.redraw();
      return T && dist(T.at, p) * A.v.s <= 14 ? 'turn' : g ? 'point' : '';
    }
    function paintMove(c, w) {
      c.fillStyle = '#fff'; c.strokeStyle = PICK; c.lineWidth = 1.5 * w;
      for (const s of S()) if (A.free(s) && N.isDrawn(s) && !(grabbed && grabbed.s.id === s.id)) for (const h of N.cornerHandles(s)) { c.beginPath(); c.arc(h.p[0], h.p[1], 4.5 * w, 0, 7); c.fill(); c.stroke(); }
      if (mv === 'grab') for (const s of EDIT.grab.shown()) if (s.pts) A.drawLine(c, s.pts, s, 0.6); else A.drawShape(c, s, 0.6);
      const s = turnShape(); if (!s || mv === 'grab') return;
      if (mv && mv.turn && mv.x) A.drawShape(c, N.mapShape(mv.turn, N.xfRotate(mv.c, mv.x)), 0.55);
      const T = turnSpot(s), r = 9 * w, q = mv && mv.turn ? T.c : null;
      c.strokeStyle = PICK; c.lineWidth = 1.5 * w; c.beginPath(); c.moveTo(T.top[0], T.top[1]); c.lineTo(T.at[0], T.at[1] + r); c.stroke();
      c.fillStyle = '#fff'; c.lineWidth = 2 * w; c.beginPath(); c.arc(T.at[0], T.at[1], r, 0, 7); c.fill(); c.stroke();
      c.beginPath(); c.arc(T.at[0], T.at[1], r * 0.52, -Math.PI * 0.95, Math.PI * 0.45); c.stroke();   // the turning arrow inside
      const e = [T.at[0] + r * 0.52 * Math.cos(Math.PI * 0.45), T.at[1] + r * 0.52 * Math.sin(Math.PI * 0.45)];
      c.fillStyle = PICK; c.beginPath(); c.moveTo(e[0] - 3.2 * w, e[1] - 1.5 * w); c.lineTo(e[0] + 2.2 * w, e[1] + 3 * w); c.lineTo(e[0] - 2.6 * w, e[1] + 3.6 * w); c.closePath(); c.fill();
      if (q) { c.strokeStyle = MARK; c.lineWidth = 2 * w; c.beginPath(); c.moveTo(q[0] - 9 * w, q[1]); c.lineTo(q[0] + 9 * w, q[1]); c.moveTo(q[0], q[1] - 9 * w); c.lineTo(q[0], q[1] + 9 * w); c.stroke(); }
    }

    // ---------- relation marks ----------
    function marks() { const n = {}, o = []; for (const R of S()) if (R.k === 'R') for (const id of [R.a, R.b]) { const s = id && S().find(x => x.id === id); if (!s) continue; const k = n[id] = (n[id] || 0) + 1; o.push({ id: R.id, r: R.r, at: N.relSpot(id === R.b ? Object.assign({}, R, { i: R.j }) : R, s, k - 1, A.v.s) }); } return o; }

    // ---------- preview, picked things, guides, snap mark, relation marks ----------
    function paint(c) {
      const z = A.v.s, w = 1 / z;
      c.save(); c.lineJoin = c.lineCap = 'round';
      if (O.relMarks !== false) { c.font = `700 ${11 * w}px system-ui, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle'; for (const m of marks()) { c.fillStyle = tool === 'rel' ? '#1a8f3c' : 'rgba(26,143,60,.75)'; c.beginPath(); c.rect(m.at[0] - 9 * w, m.at[1] - 8 * w, 18 * w, 16 * w); c.fill(); c.fillStyle = '#fff'; c.fillText(N.REL_ICON[m.r], m.at[0], m.at[1]); } }
      if ((!tool && !moveOn) || !A.room() || !A.room().canDraw()) return c.restore();
      if (moveOn) paintMove(c, w);
      prune();
      const glow = (x, k, col, lw) => { c.strokeStyle = col; c.lineWidth = lw * w; c.beginPath(); const P = k === 'sh' ? N.shapePts(x) : k === 's' ? x.pts : null; if (P && P.length > 1) P.forEach((q, i) => i ? c.lineTo(q[0], q[1]) : c.moveTo(q[0], q[1])); else { const q = ptsOf(k + ':' + x.id)[0] || [0, 0]; c.arc(q[0], q[1], 12 * w, 0, 7); } c.stroke(); if (k === 'sh' && (x.k === 'n' || x.k === 'N')) { const b = N.noteBox(x); c.strokeRect(b.x, b.y, b.w, b.h); } };
      for (const key of sel) { const x = thing(key); if (x) glow(x, kindOf(key), 'rgba(255,138,0,.55)', 8); }
      if (held && held.s) glow(held.s, held.s.pts ? 's' : 'sh', 'rgba(255,138,0,.55)', 8);
      const E = EDIT[tool];
      if (E && E.ghost) for (const T of E.ghost()) for (const key of sel) { const x = thing(key), k = kindOf(key); if (!x) continue; if (k === 'sh') A.drawShape(c, N.mapShape(x, T), 0.55); else if (k === 's') A.drawLine(c, x.pts.map(T.fn), x, 0.55); else { const q = T.fn(ptsOf(key)[0]); c.strokeStyle = PICK; c.lineWidth = 2 * w; c.beginPath(); c.arc(q[0], q[1], 12 * w, 0, 7); c.stroke(); } }
      if (E && E.shown) for (const s of E.shown()) if (s.pts) A.drawLine(c, s.pts, s, 0.6); else A.drawShape(c, s, 0.6);
      if (tool === 'offset' && held && held.q && mm(O.offset)) { const s = N.offsetShape(held.s, mm(O.offset), held.q); if (s) A.drawShape(c, s, 0.55); }
      if (tool === 'grab') { c.fillStyle = '#fff'; c.strokeStyle = PICK; c.lineWidth = 1.5 * w; for (const s of S()) if (A.free(s) && N.isDrawn(s) && !(grabbed && grabbed.s.id === s.id)) { for (const h of N.handles(s)) { c.beginPath(); c.arc(h.p[0], h.p[1], 4.5 * w, 0, 7); c.fill(); c.stroke(); }
        c.fillStyle = PICK; for (const h of N.pushHandles(s)) { const r = (h.mid === 'center' ? 5.5 : 3.5) * w; c.beginPath(); if (h.mid === 'center') { c.moveTo(h.p[0], h.p[1] - r); c.lineTo(h.p[0] + r, h.p[1]); c.lineTo(h.p[0], h.p[1] + r); c.lineTo(h.p[0] - r, h.p[1]); c.closePath(); } else c.rect(h.p[0] - r, h.p[1] - r, 2 * r, 2 * r); c.fill(); } c.fillStyle = '#fff'; } }
      if (box && press && press.moved) { c.strokeStyle = '#2f7de1'; c.fillStyle = 'rgba(47,125,225,.10)'; c.lineWidth = 1.5 * w; c.beginPath(); if (O.lasso) box[2].forEach((q, i) => i ? c.lineTo(q[0], q[1]) : c.moveTo(q[0], q[1])); else c.rect(box[0][0], box[0][1], box[1][0] - box[0][0], box[1][1] - box[0][1]); c.fill(); c.stroke(); }
      if (DRAW() && pts.length) {
        const s = cand && SHAPES[tool].make(pts.concat([cand]), 0), k = s && N.shapeOk(Object.assign({}, A.look(), s)); if (k) A.drawShape(c, k, 0.55);
        c.fillStyle = MARK; for (const q of pts) { c.beginPath(); c.arc(q[0], q[1], 4 * w, 0, 7); c.fill(); }
      }
      if (held && held.c) { c.strokeStyle = MARK; c.lineWidth = 2 * w; c.beginPath(); c.arc(held.c[0], held.c[1], 7 * w, 0, 7); c.moveTo(held.c[0] - 11 * w, held.c[1]); c.lineTo(held.c[0] + 11 * w, held.c[1]); c.moveTo(held.c[0], held.c[1] - 11 * w); c.lineTo(held.c[0], held.c[1] + 11 * w); c.stroke(); }
      if (held && held.a && held.b && tool === 'mirror') { c.strokeStyle = MARK; c.setLineDash([8 * w, 5 * w]); c.lineWidth = 2 * w; c.beginPath(); c.moveTo(held.a[0], held.a[1]); c.lineTo(held.b[0], held.b[1]); c.stroke(); c.setLineDash([]); }
      if (snap && (press || cand || (DRAW() && snap.k && snap.k !== 'grid') || tool === 'grab' || moveOn)) {
        c.strokeStyle = '#12a150'; c.lineWidth = 1.2 * w; c.setLineDash([6 * w, 5 * w]); for (const g of snap.guides) { c.beginPath(); c.moveTo(g[0][0], g[0][1]); c.lineTo(g[1][0], g[1][1]); c.stroke(); } c.setLineDash([]);
        const q = snap.p, r = 7 * w; c.strokeStyle = MARK; c.lineWidth = 2 * w; c.beginPath();
        if (snap.k === 'end') c.rect(q[0] - r, q[1] - r, 2 * r, 2 * r); else if (snap.k === 'mid') { c.moveTo(q[0], q[1] - r); c.lineTo(q[0] + r, q[1] + r); c.lineTo(q[0] - r, q[1] + r); c.closePath(); } else if (snap.k === 'center' || snap.k === 'tan') c.arc(q[0], q[1], r, 0, 7); else if (snap.k === 'quad') { c.moveTo(q[0], q[1] - r); c.lineTo(q[0] + r, q[1]); c.lineTo(q[0], q[1] + r); c.lineTo(q[0] - r, q[1]); c.closePath(); }
        else if (snap.k === 'int' || snap.k === 'near') { c.moveTo(q[0] - r, q[1] - r); c.lineTo(q[0] + r, q[1] + r); c.moveTo(q[0] + r, q[1] - r); c.lineTo(q[0] - r, q[1] + r); } else if (snap.k === 'perp') { c.moveTo(q[0], q[1] - r); c.lineTo(q[0], q[1] + r); c.moveTo(q[0] - r, q[1] + r); c.lineTo(q[0] + r, q[1] + r); }
        c.stroke();
      }
      c.restore();
    }
    const D = {
      has: id => !!SHAPES[id] || !!EDIT[id], hint: id => HINT[id], tool: () => tool, busy: () => pts.length > 0 || !!held, points: () => pts.length, picked: () => [...sel],
      set: id => { const keep = id && EDIT[id] && ['select', 'copy', 'rotate', 'scale', 'mirror', 'patL', 'patC', 'del'].includes(id); tool = id || null; pts = []; cand = null; snap = null; press = null; held = null; box = null; grabbed = null; mv = null; if (!keep) sel.clear(); if (id === 'del' && sel.size) removeSel(); },
      down, move, up, hover, finish, cancel, paint, removeSel, restyle, trimAt, hit, marks, multi: () => DRAW() && !need(SHAPES[tool]),
      // Move (app.js): on / off; a press, its moves and its lift; hover; the shape whose turn handle shows (took: a whole-shape grab)
      setMove: on => { moveOn = !!on; mv = null; grabbed = null; snap = null; if (!moveOn) turnId = null; }, moveOn: () => moveOn, moveDown, moveMove, moveUp, moveHover,
      took: id => { const s = id && S().find(x => x.id === id); turnId = s && N.canTurn(s) ? id : null; }, turning: () => turnId, moveHint: () => MOVE_HINT,
      turnAt: () => { const s = turnShape(); return s ? turnSpot(s).at : null; },
      pickAll: () => { all().forEach(k => sel.add(k)); say(sel.size + ' picked.'); A.options(); A.redraw(); }, pickNone: () => { sel.clear(); A.options(); A.redraw(); }, pickLast: () => { if (last && byId(last)) sel.add('sh:' + last); }
    };
    return D;
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
