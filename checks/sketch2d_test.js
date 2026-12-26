/* Napkin Sketch - Node check of the 2D drafting geometry (js/sketch2d.js) and of Undo / Redo / history for every kind of change (js/room.js).
   No page, no internet.   Run from the repo:  node checks/sketch2d_test.js */
'use strict';
const N = require('../js/logic.js'); require('../js/fakedb.js'); require('../js/room.js');
let pass = 0; const bad = [];
const check = (ok, m) => { console.log((ok ? '  PASS ' : '  FAIL ') + m); if (ok) pass++; else bad.push(m); };
const near = (a, b, t) => Math.abs(a - b) <= (t || 0.01), pn = (p, q, t) => near(p[0], q[0], t) && near(p[1], q[1], t);
const ok = s => N.shapeOk(s), d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]), add2 = (a, b, k) => [a[0] + b[0] * k, a[1] + b[1] * k];
const L = (x1, y1, x2, y2, o) => ok(Object.assign({ k: 'l', p: [[x1, y1], [x2, y2]] }, o || {}));

console.log('1. records: every kind goes to the database and comes back');
const samples = {
  l: { p: [[0, 0], [40, 0]] }, r: { p: [[0, 0], [80, 40]] }, c: { p: [[0, 0], [40, 0]] }, C: { p: [[0, 0], [0, 90]], f: 'c' }, x: { p: [[0, 0], [50, 50]], f: 'h' },
  a: { p: [[0, 0], [20, -20], [40, 0]] }, e: { p: [[0, 0], [80, 0], [0, 40]] }, q: { p: [[0, 0], [30, 40], [-10, 70]] }, g: { p: [[0, 0], [40, 0]], n: 8 }, o: { p: [[0, 0], [80, 0], [0, 12]] },
  s: { p: [[0, 0], [30, 40], [60, 0], [90, 40]] }, P: { p: [[0, 0], [40, 0], [40, 40], [0, 60]], z: 1 }, p: { p: [[7, 9]] }, n: { p: [[0, 0], [40, -40]], tx: 'Break edges, 0.5 max; 2=typ', sz: 18 },
  N: { p: [[0, 0]], tx: 'NOTES:\n1. Deburr | all edges\n2. 50% fill', sz: 16 }, R: { p: [], r: 't', a: '-Kabc', b: '-Kdef' }, Y: { p: [], L: 3, nm: 'Walls', c: 'b', lk: 1 }
};
for (const k in samples) {
  const s = ok(Object.assign({ k, c: 'b', L: 2 }, samples[k])), r = s && N.shapeRec(s), b = r && ok(r.rec);
  check(!!b && JSON.stringify(Object.assign({}, b, { t: 0 })) === JSON.stringify(Object.assign({}, s, { t: 0 })) && (r.path === 's' || (r.rec.p.length <= 100 && r.rec.k.length === 1)) && !('c' in r.rec),
    `${k}: ${r ? r.path + '/ ' + r.rec.p.slice(0, 70).replace(/\n/g, '\\n') : 'refused'}`);
}
const RULE = { sh: ['k', 'p', 'c', 't'], s: ['p', 't', 'c'] };
check(Object.keys(samples).every(k => { const r = N.shapeRec(ok(Object.assign({ k }, samples[k], { c: 'r' }))); return Object.keys(r.rec).every(f => RULE[r.path].includes(f)) && r.rec.c === 'r'; }), 'only fields the live database rules allow; red is stored as before');
const long = ok({ k: 'P', p: Array.from({ length: 40 }, (_, i) => [i * 10.123, i % 2 * 30]), c: 'g' }), lr = N.shapeRec(long);
check(lr.path === 's' && !('k' in lr.rec) && ok(lr.rec).p.length === 40 && ok(lr.rec).c === 'g', 'a 40 point polyline goes to s/ with its letter in the tail');
check(N.unpackPts('0,0,40,0,|c=b;f=h').length === 2, 'an older page reads the same 2 points and skips the tail');
check(['Z', '', 'constructor'].every(k => ok({ k, p: [[0, 0], [9, 9]] }) === null) && !ok({ k: 'a', p: [[0, 0], [10, 0], [20, 0]] }) && !ok({ k: 'n', p: [[0, 0], [9, 9]], tx: ' ' }), 'unknown kinds, a flat arc and an empty note are refused');
const fr = N.fracPack(24, 5, 'm'); check(N.fracRead(fr).n === 24 && N.fracRead(fr).L === 5 && N.fracRead(fr).c === 'm' && Math.round(fr) === 24 && N.fracRead(24).L === 0 && N.fracPack(24, 0, 'k') === 24, 'text and holes: layer and color in the thousandths, whole number unchanged');

console.log('2. arcs, slots, splines');
const A = N.arc3([[0, 0], [20, -20], [40, 0]]); check(pn(A.c, [20, 0]) && near(A.r, 20) && near(Math.abs(A.sw), Math.PI), '3 point arc: center and radius');
const at = N.arcTangent([0, 0], [1, 0], [40, 40]), AT = N.arc3(at); check(near(AT.c[0], 0) && near(AT.r, 40), 'tangent arc leaves square to its radius');
check(N.arcTangent([0, 0], [1, 0], [40, 0]) === null, 'tangent arc straight ahead: refused, not a huge circle');
const slot = ok({ k: 'o', p: [[0, 0], [80, 0], [0, 12]] }), sp = N.shapePts(slot); check(near(Math.max(...sp.map(p => p[0])), 92, 0.1) && near(Math.min(...sp.map(p => p[0])), -12, 0.1) && near(Math.max(...sp.map(p => p[1])), 12, 0.1), 'slot: 2 half circles, right way round');
const spl = N.shapePts(ok({ k: 's', p: [[0, 0], [30, 40], [60, 0]] })); check([[0, 0], [30, 40], [60, 0]].every(q => spl.some(p => pn(p, q))), 'a spline goes through its points');

console.log('3. trim, extend, break, join');
const cr = [L(30, -20, 30, 20), L(60, -20, 60, 20)], base = L(0, 0, 100, 0, { c: 'r', f: 'h' });
let t = N.trimShape(base, [45, 0], cr); check(t.length === 2 && pn(t[0].p[1], [30, 0]) && pn(t[1].p[0], [60, 0]) && t.every(s => s.k === 'l' && s.c === 'r' && s.f === 'h'), 'trim the middle of a line: 2 lines left, same color and font');
t = N.trimShape(base, [90, 0], cr); check(t.length === 1 && pn(t[0].p[1], [60, 0]), 'trim an end');
check(N.trimShape(base, [50, 0], []).length === 0, 'nothing crosses: the whole line goes');
const circ = ok({ k: 'c', p: [[0, 0], [40, 0]] }); t = N.trimShape(circ, [40, 0], [L(0, -90, 0, 90)]);
check(t.length === 1 && t[0].k === 'a' && near(N.arc3(t[0].p).r, 40) && N.shapePts(t[0]).every(p => p[0] < 0.01), 'trim a circle: an exact arc is left');
const rect = ok({ k: 'r', p: [[0, 0], [80, 40]] }); t = N.trimShape(rect, [40, 0], []);
check(t.length === 1 && t[0].k === 'P' && t[0].p.length === 4 && !t[0].z, 'trim one side of a rectangle: 3 sides left');
t = N.trimShape(rect, [40, 0], [L(20, -10, 20, 10), L(60, -10, 60, 10)]); check(t.length === 1 && t[0].p.length === 6 && pn(t[0].p[0], [60, 0]) && pn(t[0].p[5], [20, 0]), 'trim between 2 crossings on a rectangle side');
t = N.trimShape(slot, [40, -12], []); check(t.length === 3 && t.filter(s => s.k === 'a').length === 2, 'trim a slot side: 1 line and 2 arcs left');
t = N.trimShape({ pts: [[0, 0], [50, 1], [100, 0]] }, [90, 0], [L(50, -20, 50, 20)]); check(t.length === 1 && t[0].pts, 'a freehand line trims too, and stays freehand');
let e = N.extendShape(L(0, 0, 20, 0), [18, 0], [L(50, -20, 50, 20), L(90, -20, 90, 20)]); check(e && pn(e.p[1], [50, 0]), 'extend a line to the first thing in its way');
check(N.extendShape(L(0, 0, 20, 0), [2, 0], [L(50, -20, 50, 20)]) === null, 'extend: nothing that way');
e = N.extendShape(ok({ k: 'a', p: [[40, 0], [28.284, 28.284], [0, 40]] }), [0, 40], [L(-90, 0, 0, 0)]); check(e && pn(e.p[2], [-40, 0], 0.05) && near(N.arc3(e.p).r, 40, 0.01), 'extend an arc round its circle');
let b = N.breakShape(L(0, 0, 100, 0), [40, 3]); check(b.length === 2 && pn(b[0].p[1], [40, 0]), 'break a line in 2'); check(N.breakShape(circ, [40, 0]).length === 2, 'break a circle: 2 half arcs');
let j = N.joinShapes(b[0], b[1]); check(j.k === 'l' && near(d(j.p[0], j.p[1]), 100), 'join puts it back as one line');
j = N.joinShapes(L(0, 0, 50, 0), L(50, 0, 50, 50)); check(j.k === 'P' && j.p.length === 3, 'join at a corner: a polyline'); check(N.joinShapes(L(0, 0, 50, 0), L(80, 20, 50, 50)) === null, 'lines that do not touch do not join');
const arcs = N.breakShape(circ, [40, 0]); check(N.joinShapes(arcs[0], arcs[1]).k === 'c', 'join 2 half arcs: the circle again');

console.log('4. fillet, chamfer, offset');
const c1 = N.cornerAt([rect], [79, 1], 10); let f = N.filletCorner(c1, 8); const fa = f.put.find(s => s.k === 'a');
check(fa && near(N.arc3(fa.p).r, 8) && pn(N.arc3(fa.p).c, [72, 8]) && f.put.some(s => s.k === 'P' && s.p.length === 5), 'fillet a rectangle corner: R exact, center right');
const two = [L(0, 0, 50, 0, { c: 'b' }), L(50, 0, 50, 60)]; two[0].id = 'A'; two[1].id = 'B'; f = N.filletCorner(N.cornerAt(two, [50, 0], 10), 10);
check(f.put.length === 3 && pn(f.put[0].p[1], [40, 0]) && pn(f.put[1].p[0], [50, 10]) && f.put[0].id === 'A' && f.put[2].k === 'a' && !f.put[2].id, 'fillet 2 lines: both cut back, an arc between');
f = N.filletLines(L(0, 0, 30, 0), [10, 0], L(50, 20, 50, 60), [50, 50], 5); check(f.put && pn(f.put[0].p[1], [45, 0]) && pn(f.put[1].p[0], [50, 5]), 'fillet 2 lines that do not meet: carried on to the corner');
check(N.filletCorner(N.cornerAt([rect], [0, 0], 5), 400) === 'too big', 'a radius that does not fit is refused');
f = N.filletCorner(N.cornerAt([rect], [0, 0], 5), 10, true); check(f.put.length === 1 && f.put[0].z && f.put[0].p.length === 5, 'chamfer a rectangle corner: a closed 5 corner outline');
f = N.offsetShape(rect, 8, [-20, 20]); check(f.k === 'r' && pn(f.p[0], [-8, -8]) && pn(f.p[1], [88, 48]), 'offset a rectangle outside'); f = N.offsetShape(rect, 8, [40, 20]); check(pn(f.p[0], [8, 8]) && pn(f.p[1], [72, 32]), 'and inside'); check(N.offsetShape(rect, 30, [40, 20]) === null, 'an offset that eats the shape is refused');
f = N.offsetShape(L(0, 0, 100, 0), 12, [50, 40]); check(f.p.every(p => near(p[1], 12)), 'offset a line to the side you tapped'); f = N.offsetShape(circ, 10, [0, 0]); check(near(d(f.p[0], f.p[1]), 30), 'offset a circle inside');
f = N.offsetShape(ok({ k: 'P', p: [[0, 0], [50, 0], [50, 50]] }), 10, [25, -20]); check(f.p.length === 3 && pn(f.p[1], [60, -10]), 'offset a polyline: the corner is mitred');

console.log('5. mirror, rotate, scale');
let m = N.mapShape(L(10, 0, 30, 20), N.xfMirror([0, 0], [0, 50])); check(pn(m.p[0], [-10, 0]) && pn(m.p[1], [-30, 20]), 'mirror across a vertical centerline is exact');
m = N.mapShape(rect, N.xfRotate([0, 0], Math.PI / 2)); check(m.k === 'r' && pn(m.p[1], [-40, 80]), 'a rectangle turned 90 stays a rectangle'); m = N.mapShape(rect, N.xfRotate([0, 0], Math.PI / 6)); check(m.k === 'q' && near(d(m.p[0], m.p[1]), 80), 'turned 30: a turned rectangle, same size');
m = N.mapShape(ok({ k: 'a', p: at }), N.xfMirror([0, 0], [1, 0])); check(near(N.arc3(m.p).r, 40) && N.arc3(m.p).c[1] < 0, 'a mirrored arc bulges the other way'); check(near(N.slotR(N.mapShape(slot, N.xfScale([0, 0], 2))), 24), 'scale x2 doubles a slot');
check(N.mapDim({ k: 'h', p: [[0, 0], [10, 0]], q: [5, 5] }, N.xfRotate([0, 0], Math.PI / 2)).k === 'v', 'a horizontal size turned 90 is vertical');

console.log('6. snaps');
const on = { end: 1, mid: 1, center: 1, quad: 1, int: 1, perp: 1, tan: 1, near: 0, grid: 1, infer: 1 }, sh = [L(0, 0, 100, 0), L(50, -50, 50, 50), circ];
const o = (x, fr) => Object.assign({ targets: [].concat(...sh.map(N.snapTargets)), prims: [].concat(...sh.map(N.prims)), rad: 8, from: fr, on, grid: p => [Math.round(p[0] / 20) * 20, Math.round(p[1] / 20) * 20] }, x || {});
const sn = (p, x, fr) => N.findSnap(p, o(x, fr));
check(sn([98, 3]).k === 'end' && pn(sn([98, 3]).p, [100, 0]), 'endpoint'); check(['mid', 'int'].includes(sn([51, 2]).k) && pn(sn([51, 2]).p, [50, 0]), 'midpoint / crossing'); check(sn([2, 38]).k === 'quad', 'quadrant');
check(sn([20, 34], { on: Object.assign({}, on, { near: 1 }) }).k === 'near', 'nearest, only when it is on'); check(sn([71, 2], null, [70, 60]).k === 'perp' && pn(sn([71, 2], null, [70, 60]).p, [70, 0]), 'perpendicular from the last point');
const tg = sn([-6, -41], null, [100, -50]); check(tg.k === 'tan' && near((tg.p[0]) * (100 - tg.p[0]) + (tg.p[1]) * (-50 - tg.p[1]), 0, 0.5), 'tangent from the last point');
check(sn([133, 71]).k === 'grid' && pn(sn([133, 71]).p, [140, 80]), 'grid'); const os = sn([150, 93], { on: Object.assign({}, on, { ortho: 1, grid: 0 }) }, [140, 200]); check(os.k === 'ortho' && near(os.p[0], 140), 'ortho locks straight up');
const ps = sn([239, 101], { on: Object.assign({}, on, { polar: 45, grid: 0 }) }, [140, 200]); check(ps.k === 'polar' && near(ps.p[0] - 140, 200 - ps.p[1]), 'polar 45'); check(sn([102, 170], { on: Object.assign({}, on, { grid: 0 }) }).guides.length === 1, 'a guide line when you are in line with an end');

console.log('7. light relations');
const S = { a: Object.assign(L(0, 0, 100, 0), { id: 'a' }), b: Object.assign(L(100, 0, 103, 60), { id: 'b' }), c: Object.assign(ok({ k: 'c', p: [[50, 90], [70, 90]] }), { id: 'c' }) }, get = id => S[id];
let r = N.relApply({ r: 't' }, S.a, S.b); check(near(r.p[0][0], r.p[1][0]), 'perpendicular'); r = N.relApply({ r: 'g' }, S.a, S.c); check(near(r.p[0][1], 20), 'tangent: the circle touches the line'); r = N.relApply({ r: 'e' }, S.a, S.b); check(near(d(r.p[0], r.p[1]), 100), 'equal'); r = N.relApply({ r: 'h' }, null, S.b); check(near(r.p[0][1], r.p[1][1]), 'horizontal');
let M = N.relax(get, [{ r: 't', a: 'a', b: 'b' }, { r: 'g', a: 'a', b: 'c' }], { a: Object.assign({}, S.a, { p: [[0, 0], [100, 100]] }) });
const v1 = [M.a.p[1][0] - M.a.p[0][0], M.a.p[1][1] - M.a.p[0][1]], v2 = [M.b.p[1][0] - M.b.p[0][0], M.b.p[1][1] - M.b.p[0][1]]; check(near(v1[0] * v2[0] + v1[1] * v2[1], 0, 0.1) && N.segDist(M.c.p[0], [-900, -900], [900, 900]) - 20 < 0.01, 'turn a line: its perpendicular and its tangent circle follow');
check(N.relax(get, [{ r: 'f', a: 'a' }], { a: Object.assign({}, S.a, { p: [[0, 0], [90, 0]] }) }) === null, 'a fixed line does not move'); M = N.relax(get, [{ r: 'l', a: 'a', b: 'b' }, { r: 'f', a: 'a' }], { b: Object.assign({}, S.b, { p: [[0, 50], [80, 90]] }) }); check(M && near(M.b.p[0][1], M.b.p[1][1], 0.01), 'a line held by a fixed one gives way');
check(N.relCheck('l', S.a, S.c) !== '' && N.relCheck('o', S.c, S.c) !== '' && N.relCheck('e', S.a) === 'two', 'a relation that makes no sense is refused in words');

console.log('8. the request to the home PC');
const pay = N.shapesPayload(Object.keys(samples).map((k, i) => Object.assign(ok(Object.assign({ k }, samples[k])), { id: 'i' + i, t: i })), 'mm', n => 'L' + n);
check(pay.length === 16 && !pay.some(x => x.k === 'Y') && pay.every(x => x.type), 'every kind but the layers goes along, each with a type');
const P = k => pay.find(x => x.k === k); check(JSON.stringify(Object.keys(pay[0])) === JSON.stringify(['type', 'color', 'x1_mm', 'y1_mm', 'x2_mm', 'y2_mm', 'length_mm', 'p1', 'p2', 'shown_unit']), 'a plain line reads exactly as before');
check(P('a').r_mm === 5 && P('o').width_mm === 6 && P('g').sides === 8 && P('x').construction && P('C').construction && P('C').font === 'center' && P('n').text.includes('0.5 max; 2=typ') && P('N').text.includes('| all') && P('e').rx_mm === 20, 'arc R 5, slot 6 wide, 8 sides, construction marked, notes whole');
check(!N.loopOf(ok(Object.assign({ k: 'g', cn: 1 }, samples.g))) && N.loopOf(ok(Object.assign({ k: 'g' }, samples.g))).length === 9, 'construction shapes are not part outlines');

(async () => {
  console.log('9. a room: Undo, Redo and Restore for every kind of change');
  const st = new N.FakeStore(), CA = st.client(), CB = st.client(), ops = [];
  const a = await N.openRoom(CA, { mode: 'start', me: { id: 'dA', name: 'Ann' }, TS: N.FAKE_TS, onChange: (k, o) => { if (k === 'op') ops.push(o.label); } }), bb = await N.openRoom(CB, { mode: 'join', code: a.code, me: { id: 'dB', name: 'Ben' }, TS: N.FAKE_TS });
  const root = 'napkin/rooms/' + a.code + '/', snap = () => JSON.stringify(['s', 'l', 'dm', 'ho', 'sh'].map(p => { const o = st.get(root + p) || {}; return Object.keys(o).sort().map(k => [k, Object.keys(o[k]).sort().map(f => [f, o[k][f]])]); }));
  const id = {}; for (const k of 'lrcCxaeqgosPpnN') id[k] = a.addShape(Object.assign({ k, c: 'g', L: 1 }, samples[k])); id.P40 = a.addShape(long);
  check(Object.keys(bb.shapes).length === 16 && bb.shapes[id.P40].p.length === 40 && bb.strokeList().length === 0, 'all kinds reach the other device; a long one is a shape there, not a freehand line');
  id.st = a.addStroke([[0, 0], [30, 5], [60, 0]], 'p', 's', { f: 'c', L: 2 }); id.lb = a.addLabel('hi', 5, 5, 24, 'o', 's', { L: 2 }); id.h = a.addHole({ k: 't', s: 'M5', x: 50, y: 60, g: 'g1', L: 2 }); id.d = a.addDim({ k: 'h', p: [[0, 0], [40, 0]], q: [20, -20], z: 20, L: 2 });
  check(bb.strokes[id.st].c === 'p' && bb.strokes[id.st].f === 'c' && bb.strokes[id.st].L === 2 && bb.labels[id.lb].c === 'o' && bb.labels[id.lb].L === 2 && bb.labels[id.lb].size === 24 && bb.holes[id.h].L === 2 && bb.holes[id.h].x === 50 && bb.dims[id.d].L === 2, 'color, font and layer reach the other device for lines, text, holes and sizes');
  a.moveHole(id.h, 90, 91); a.moveDim(id.d, [20, -44]); a.moveStroke(id.st, [[1, 1], [31, 6], [61, 1]]); check(bb.holes[id.h].L === 2 && bb.holes[id.h].x === 90 && bb.dims[id.d].L === 2 && bb.strokes[id.st].f === 'c' && bb.strokes[id.st].c === 'p', 'a move keeps them');
  const rel = a.addShape({ k: 'R', p: [], r: 'l', a: id.l, b: id.x });
  const acts = {
    'move a shape': () => a.moveShape(id.r, [[5, 5], [85, 45]]), 'grow past the short field': () => a.putShapes([Object.assign({}, a.shapes[id.s], { id: id.s, p: Array.from({ length: 30 }, (_, i) => [i * 7.5, i * i / 9]) })]),
    trim: () => a.putShapes(N.trimShape(a.shapes[id.c], [40, 0], [a.shapes[id.C]]), [id.c], 'Trim'), 'erase (with its relation)': () => a.erase([], [], 's', [], [], [id.l]), 'rub out': () => a.cut({ s: { [id.st]: [[[1, 1], [20, 4]]] }, sh: { [id.a]: [[[0, 0], [10, -14]]] } }, 's'),
    'change text': () => a.setLabelText(id.lb, 'bye'), 'hole group': () => a.setHoleGroup('g1', { k: 'c', s: 'M4' }), 'several in one step': () => a.group('Pattern', () => { a.addShape({ k: 'l', p: [[0, 0], [9, 9]] }); a.addShape({ k: 'l', p: [[0, 9], [9, 0]] }); a.erase([id.st], [id.lb]); }),
    layer: () => a.addShape({ k: 'Y', p: [], L: 2, nm: 'Hidden', h: 1 }), clear: () => a.clear('s'), 'start over': () => a.startOver()
  };
  for (const k in acts) { const s0 = snap(); await acts[k](); const s1 = snap(), n = s1 !== s0; a.undo('s'); const back = snap() === s0; a.redo('s'); const fw = snap() === s1; a.undo('s'); check(n && back && fw && snap() === s0, k + ': one Undo puts it back exactly, Redo does it again'); }
  a.erase([], [], 's', [], [], [id.l]); check(!bb.shapes[rel], 'erasing a line takes its relation mark'); a.undo('s'); check(bb.shapes[rel] && bb.shapes[id.l], 'and Undo brings both back');
  const keep = a.dataNow(), k0 = snap(); await a.clear('s'); check(!bb.shapeList().length && a.readData(keep).SH.length === 17, 'a saved copy reads back whole'); a.restore(keep); check(snap() === k0, 'Restore puts the whole sketch back'); a.undo('s'); check(!bb.shapeList().length, 'Restore is a step too: Undo goes back to the cleared sheet'); a.redo('s');
  a.setBg({ src: 'data:image/png;base64,QQ', x: 1, y: 2, s: 1, w: 9, h: 9 }); a.clearBg(); a.undo('s'); check(bb.bg && bb.bg.w === 9, 'a removed background comes back');
  a.passPen('dB'); bb.moveShape(id.r, [[100, 100], [180, 140]]); bb.passPen('dA'); const before = snap(); a.undo('s'); check(st.get(root + (a.shapePath(id.r) || 'x')) && JSON.stringify(bb.shapes[id.r].p) === '[[100,100],[180,140]]', 'Undo never overwrites what someone else changed since'); void before;
  let er = null; try { bb.undo('s'); } catch (x) { er = x.message; } check(er === 'nopen', 'no Undo without the pen'); check(ops.includes('Trim') && ops.includes('Clear') && ops.includes('Undo: Clear') && ops.includes('Pattern'), 'the page hears every step, for the history list');
  await a.leave(); await bb.leave();
  console.log('10. the toolbox lists');
  const all = N.LAYOUTS.mm.tools.concat(['offset', 'notes', 'pline', 'arcC', 'roomTool', 'extend']); let q = N.readBox('garbage', all, 'in'); check(q.cur === 'in' && q.lists.my.length && q.lists.ft.includes('pline'), 'bad text: the presets, on the unit the device uses');
  q = N.readBox(JSON.stringify({ cur: 'ft', lists: { ft: ['dim', 'dim', 'nope', 'offset'] } }), all); check(q.cur === 'ft' && q.lists.ft.join() === 'dim,offset' && q.lists.mm.length === N.LAYOUTS.mm.tools.length, 'a saved list: repeats and unknown tools go; the others keep their presets'); check(N.moveTool(['a', 'b', 'c'], 'c', 0).join() === 'c,a,b' && N.edgeOf({ x: 4, y: 90, w: 50, h: 50 }, 400, 300) === 'l' && N.edgeOf({ x: 100, y: 90, w: 50, h: 50 }, 400, 300) === '', 'reorder; edges');
  console.log('11. push handles (Drag ends): side dots and center dots');
  { const PH = x => N.pushHandles(ok(x)), side = (H, i) => H.filter(h => h.mid === 'side')[i], ctr = H => H.find(h => h.mid === 'center');
    let H = PH({ k: 'l', p: [[0, 0], [100, 0]] }); check(H.length === 1 && pn(H[0].p, [50, 0]) && !ctr(H), 'a straight line: one dot in its middle, no center dot');
    let m = H[0].set([80, 40]); check(pn(m.p[0], [0, 40]) && pn(m.p[1], [100, 40]), 'a level line moves only up or down (a sideways pull does nothing), length kept');
    H = PH({ k: 'l', p: [[0, 0], [0, 100]] }); m = H[0].set([-30, 90]); check(pn(m.p[0], [-30, 0]) && pn(m.p[1], [-30, 100]), 'an upright line moves only left or right');
    H = PH({ k: 'l', p: [[0, 0], [60, 80]] }); m = H[0].set([30 + 80, 40 - 60]); const sh = H[0].shift([30 + 80, 40 - 60]);
    check(near(d(m.p[0], m.p[1]), 100) && near(sh[0] * 60 + sh[1] * 80, 0) && near(Math.hypot(sh[0], sh[1]), 100), 'an angled line moves along its normal only, length kept');
    H = PH({ k: 'C', p: [[0, 0], [0, 90]], f: 'c' }); check(H.length === 1, 'a construction line has its middle dot too');
    H = PH({ k: 'r', p: [[0, 0], [100, 60]] }); check(H.filter(h => h.mid === 'side').length === 4 && ctr(H) && pn(ctr(H).p, [50, 30]), 'a rectangle: 4 side dots and a center dot');
    m = ok(side(H, 1).set([140, 10])); check(m && m.k === 'r' && near(Math.max(m.p[0][0], m.p[1][0]), 140) && near(Math.min(m.p[0][0], m.p[1][0]), 0) && near(Math.abs(m.p[1][1] - m.p[0][1]), 60), 'push the right side out: the rectangle gets wider, height kept');
    m = ok(side(H, 0).set([50, 20])); check(m && near(Math.min(m.p[0][1], m.p[1][1]), 20) && near(Math.max(m.p[0][1], m.p[1][1]), 60), 'push the top side in: the rectangle gets shorter');
    m = ok(ctr(H).set([70, 45])); check(m && m.k === 'r' && pn(N.corners4(m)[0], [20, 15]) && near(Math.abs(m.p[1][0] - m.p[0][0]), 100), 'the center dot moves the whole rectangle freely');
    const q = ok({ k: 'q', p: [[0, 0], [60, 80], [-40, 110]] }), Cq = N.corners4(q); H = N.pushHandles(q); const sq = side(H, 0), mq = ok(sq.set(add2(sq.p, sq.n, 25)));
    check(mq && mq.k === 'q' && pn(N.corners4(mq)[0], add2(Cq[0], sq.n, 25)) && pn(N.corners4(mq)[1], add2(Cq[1], sq.n, 25)) && pn(N.corners4(mq)[2], Cq[2]) && pn(N.corners4(mq)[3], Cq[3]), 'a turned rectangle: one side moves along its normal, the other 2 corners stay');
    for (const k of [1, 2, 3]) { const sk = side(H, k), mk = ok(sk.set(add2(sk.p, sk.n, -15))), C2 = mk && N.corners4(mk);
      check(mk && mk.k === 'q' && [0, 1, 2, 3].every(j => pn(C2[j], j === k || j === (k + 1) % 4 ? add2(Cq[j], sk.n, -15) : Cq[j])), 'turned rectangle side ' + k + ': only its 2 corners move, along the normal'); }
    const tri = ok({ k: 'P', p: [[0, 0], [100, 0], [50, 80]], z: 1 }); H = N.pushHandles(tri); m = ok(side(H, 0).set([50, -20]));
    check(H.filter(h => h.mid === 'side').length === 3 && m && pn(m.p[0], [0, -20]) && pn(m.p[1], [100, -20]) && pn(m.p[2], [50, 80]) && m.z, 'a closed triangle: push its base out, the 2 sides next to it stretch');
    check(ctr(H) && pn(ctr(H).p, [50, 80 / 3]), 'a closed shape has a center dot in its middle');
    const g = ok({ k: 'g', p: [[0, 0], [50, 0]], n: 6 }); H = N.pushHandles(g); m = ok(side(H, 0).set(add2(side(H, 0).p, side(H, 0).n, 10)));
    check(H.filter(h => h.mid === 'side').length === 6 && !ctr(H) && m && m.k === 'P' && m.z && m.p.length === 6, 'a polygon: 6 side dots (its center handle already moves it); a pushed side makes a closed polyline');
    check(!ctr(N.pushHandles(ok({ k: 'P', p: [[0, 0], [100, 0], [100, 60], [0, 60]] }))), 'an open polyline (a trimmed rectangle) has no center dot');
    const ex = N.explodeShape(ok({ k: 'r', p: [[0, 0], [100, 60]] })); check(Array.isArray(ex) && ex.length === 4 && ex.every(x => { const h = N.pushHandles(ok(x)); return h.length === 1 && h[0].mid === 'side'; }), 'an exploded rectangle: 4 plain lines, each with its own middle dot, no center');
    check(N.pushHandles(ok({ k: 'c', p: [[0, 0], [40, 0]] })).length === 0 && N.handles(ok({ k: 'c', p: [[0, 0], [40, 0]] })).length === 5, 'a circle keeps its own center handle (no extra dots)'); }
  console.log(`${pass} PASS, ${bad.length} FAIL`); console.log(bad.length ? 'FAILED ' + bad.length : 'ALL PASSED'); console.log('DONE'); process.exit(bad.length ? 1 : 0);
})();
