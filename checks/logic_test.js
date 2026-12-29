/* Napkin Sketch - pure logic and shared-room checks in Node (no browser, no internet).
   Two or three fake devices share one in-memory database.   Run from v2:  node checks/logic_test.js */
'use strict';
const path = require('path');
const N = require(path.join(__dirname, '..', 'js', 'logic.js'));
require(path.join(__dirname, '..', 'js', 'room.js'));
require(path.join(__dirname, '..', 'js', 'fakedb.js'));
require(path.join(__dirname, '..', 'js', 'users.js'));
const fs = require('fs');
const NEXT = path.join(__dirname, '..', '_next', 'drawing.js');

let pass = 0, fail = 0;
function check(ok, msg) { console.log((ok ? '  PASS ' : '  FAIL ') + msg); ok ? pass++ : fail++; }
function near(a, b, e) { return Math.abs(a - b) <= (e || 1e-6); }
const tick = () => new Promise(r => setTimeout(r, 0));

(async () => {
  console.log('1. codes and names');
  let ok = true;
  for (let i = 0; i < 500; i++) { const c = N.makeCode(); if (!N.validCode(c) || /[ILO]/.test(c)) ok = false; }
  check(ok, '500 new codes are 4 capitals without I, L or O');
  check(N.cleanCode(' ab-cd ') === 'ABCD', 'typed code is cleaned to capitals');
  check(N.validCode('TESTA1') && !N.validCode('ABC') && !N.validCode('ABCDE') && !N.validCode('AB1D'), 'code pattern: 4 capitals or TEST + 2-12');
  check(N.cleanName('   ') === '' && N.cleanName('  Pat   Lee ') === 'Pat Lee' && N.cleanName('x'.repeat(40)).length === 20, 'names trimmed, max 20, blank = empty');
  check(N.cleanName('<b>Al</b>') === 'bAl/b', 'angle brackets dropped from names');

  console.log('2. points packing');
  const pts = [[0.4, 1.6], [10.2, -3.7], [10.4, -3.6], [55, 80]];
  const packed = N.packPts(N.thin(pts));
  check(packed === '0,2,10,-4,55,80', 'rounded and thinned: ' + packed);
  check(JSON.stringify(N.unpackPts(packed)) === '[[0,2],[10,-4],[55,80]]', 'unpacks back');
  check(N.unpackPts('1,2,x,4,5').length === 1 && N.unpackPts(null).length === 0, 'bad text does not crash');

  console.log('3. sketch -> raw spec (same rules as v1)');
  const sq = (x, y, s) => { const o = []; for (let i = 0; i <= 40; i++) o.push([x + s * i / 40, y]); for (let i = 0; i <= 40; i++) o.push([x + s, y + s * i / 40]);
    for (let i = 0; i <= 40; i++) o.push([x + s - s * i / 40, y + s]); for (let i = 0; i <= 40; i++) o.push([x, y + s - s * i / 40]); return o; };
  const spec = N.sketchToSpec([sq(0, 0, 200), sq(80, 80, 40), sq(400, 0, 80)], 12);
  check(spec.parts.length === 2, 'two plates (big square with a hole, small square): ' + spec.parts.length);
  check(spec.parts[0].holes.length === 1 && spec.parts[1].holes.length === 0, 'the inner square became a hole');
  check(near(Math.abs(N.area(spec.parts[0].outline)), 2500, 1), '200 px square = 50 x 50 mm (area ' + Math.abs(N.area(spec.parts[0].outline)).toFixed(0) + ')');
  check(spec.parts[0].depth === 12, 'thickness carried');
  const ns = N.normalizeSpec({ parts: [{ circle: { cx: 0, cy: 0, r: 5 }, depth: 3 }, { outline: { 0: [0, 0], 1: [1, 0], 2: [0, 1] } }] });
  check(ns.parts.length === 2 && Array.isArray(ns.parts[0].holes) && Array.isArray(ns.parts[1].outline), 'spec from the database: missing holes and object-arrays fixed');
  check(N.normalizeSpec('not json') === null && N.normalizeSpec('{"parts":[]}').parts.length === 0, 'bad spec text returns nothing, no crash');

  console.log('4. shared room: start, join, names required');
  const store = new N.FakeStore();
  const A = store.client(), B = store.client(), C = store.client();
  const seen = { a: [], b: [] };
  let err = null;
  try { await N.openRoom(A, { mode: 'start', me: { id: 'dA', name: '   ' }, TS: N.FAKE_TS }); } catch (e) { err = e.message; }
  check(err === 'noname', 'a blank name cannot start a room');
  const ra = await N.openRoom(A, { mode: 'start', me: { id: 'dA', name: 'Ann' }, TS: N.FAKE_TS, onChange: k => seen.a.push(k) });
  check(N.validCode(ra.code) && ra.canDraw(), 'starter got a code (' + ra.code + ') and holds the pen');
  err = null;
  try { await N.openRoom(B, { mode: 'join', code: 'ZZZZ', me: { id: 'dB', name: 'Ben' }, TS: N.FAKE_TS }); } catch (e) { err = e.message; }
  check(err === 'noroom', 'joining a code with no room says so');
  const rb = await N.openRoom(B, { mode: 'join', code: ra.code.toLowerCase(), me: { id: 'dB', name: 'Ben' }, TS: N.FAKE_TS, onChange: k => seen.b.push(k) });
  check(rb.code === ra.code && !rb.canDraw(), 'second device joined (typed in small letters) without the pen');
  check(ra.people.dB && ra.people.dB.n === 'Ben' && rb.people.dA.n === 'Ann', 'each sees the other by name');
  check(rb.penName() === 'Ann', 'joiner sees who has the pen');
  err = null;
  try { await N.openRoom(C, { mode: 'start', code: ra.code, me: { id: 'dC', name: 'Cy' }, TS: N.FAKE_TS }); } catch (e) { err = e.message; }
  check(err === 'taken', 'a code in use cannot be started again');

  console.log('5. live sync of strokes, labels, moves, erases');
  const s1 = ra.addStroke(sq(0, 0, 200), 'k');
  const s2 = ra.addStroke(sq(300, 0, 40), 'r');
  check(Object.keys(rb.strokes).length === 2, 'both strokes reach the other device');
  check(rb.strokes[s2].c === 'r' && rb.strokes[s1].c === 'k', 'redline color carried');
  const l1 = ra.addLabel('Ø6.4', 40, 50, 24, 'r');
  check(rb.labels[l1] && rb.labels[l1].text === 'Ø6.4' && rb.labels[l1].c === 'r', 'typed red label arrives');
  const moved = rb.strokes[s1].pts.map(p => [p[0] + 20, p[1] + 10]);
  ra.moveStroke(s1, moved);
  check(rb.strokes[s1].pts[0][0] === 20 && rb.strokes[s1].pts[0][1] === 10, 'moved stroke arrives');
  ra.moveLabel(l1, 100.4, 70.6);
  check(rb.labels[l1].x === 100 && rb.labels[l1].y === 71, 'moved label arrives (rounded)');
  const bytesBefore = store.bytes; ra.addStroke(sq(0, 300, 120));
  const strokeBytes = store.bytes - bytesBefore;
  check(strokeBytes < 1200, 'a 160-point stroke is small on the wire (' + strokeBytes + ' bytes)');
  ra.erase([s2], []);
  check(!rb.strokes[s2] && Object.keys(rb.strokes).length === 2, 'erase reaches the other device');
  ra.undo();
  check(rb.strokes[s2] && Object.keys(rb.strokes).length === 3, 'undo after an erase brings the erased line back everywhere');
  ra.undo();
  check(Object.keys(rb.strokes).length === 2 && rb.strokes[s2], 'undo next takes the last line drawn');
  ra.undo(); ra.undo();
  check(rb.labels[l1].x === 40 && rb.strokes[s1].pts[0][0] === 0, 'then the two moves, one step each');
  ra.undo(); ra.undo();
  check(!rb.labels[l1] && Object.keys(rb.strokes).length === 1, 'then the label and the second line');
  ra.setDepth(7.5);
  check(rb.depth === 7.5, 'thickness syncs');

  console.log('6. pass the pen');
  err = null; try { rb.addStroke(sq(0, 0, 50)); } catch (e) { err = e.message; }
  check(err === 'nopen', 'without the pen a device cannot draw');
  err = null; try { rb.erase([s1]); } catch (e) { err = e.message; }
  check(err === 'nopen' && ra.strokes[s1], 'without the pen a device cannot erase');
  check(rb.canTakePen() === false, 'pen holder is here: no "Take the pen"');
  ra.passPen('dB');
  check(rb.canDraw() && !ra.canDraw() && ra.penName() === 'Ben', 'pen passed by name to Ben');
  rb.addStroke(sq(500, 500, 60));
  check(Object.keys(ra.strokes).length === 2, 'Ben draws, Ann sees it');
  err = null; try { rb.passPen('nobody'); } catch (e) { err = e.message; }
  check(err === 'nobody', 'cannot pass the pen to someone not in the room');

  console.log('7. Make it 3D, background, model');
  const rawSpec = N.sketchToSpec(rb.strokeList().map(s => s.pts), rb.depth);
  const n = await rb.makeIt3D({ png: 'data:image/png;base64,AAAA', px_per_mm: 4, depth: rb.depth, strokes: rb.strokeList(), labels: rb.labelList(), raw_spec: rawSpec });
  check(n === 1, 'first request is number 1');
  check(ra.raw === null && !store.get('napkin/rooms/' + ra.code + '/raw'), 'no instant gray raw shape is written any more');
  check(ra.wait && ra.wait.n === 1 && ra.wait.by === 'Ben' && rb.wait && rb.wait.n === 1, '"Claude is building" marker (wait) reaches everyone');
  check(JSON.parse(store.get('napkin/rooms/' + ra.code + '/req/1').j).raw_spec.parts.length === rawSpec.parts.length, 'the raw spec still goes to the home PC inside the request');
  const room = store.get('napkin/rooms/' + ra.code);
  check(room.req[1].png.startsWith('data:image/png') && JSON.parse(room.req[1].j).strokes.length === 2, 'picture and strokes saved under the room');
  check(store.get('napkin/req/' + ra.code).n === 1, 'index napkin/req/<CODE> says request 1');
  const n2 = await rb.makeIt3D({ png: 'data:image/png;base64,BBBB', px_per_mm: 4, depth: 3, strokes: [], labels: [], raw_spec: { parts: [] } });
  check(n2 === 2 && store.get('napkin/req/' + ra.code).n === 2, 'second request is number 2');
  rb.setBg({ src: 'data:image/png;base64,CCCC', x: -40, y: -40, s: 2 });
  check(ra.bg && ra.bg.s === 2 && ra.bg.x === -40, 'background layer syncs');
  rb.placeBg(0, 0, 3.25);
  check(ra.bg.s === 3.25 && ra.bg.x === 0, 'background rescale syncs');
  rb.erase(Object.keys(rb.strokes), []);
  check(ra.bg && store.get('napkin/rooms/' + ra.code + '/bg'), 'eraser never touches the background');
  rb.clearBg();
  check(ra.bg === null, 'Remove background syncs');
  // the helper script writes the model straight into the database
  B.ref('napkin/rooms/' + ra.code + '/model').set({ name: 'spacer', note: 'read as 20 mm', parts: [{ type: 'extrude', circle: { cx: 0, cy: 0, r: 10 }, holes: [{ cx: 0, cy: 0, r: 3.2 }], depth: 30 }] });
  check(ra.model && ra.model.note === 'read as 20 mm' && rb.model.parts[0].holes[0].r === 3.2, 'posted model (with note) reaches everyone');
  // a mesh model (post_model.py --mesh), posted the same way post_model.py does: model + wait cleared in one update
  B.ref('napkin/rooms/' + ra.code).update({ model: { name: 'post', note: 'GLB from cad_kit', units: 'mm', mesh: { format: 'GLB', data: 'Z2xURg==' } }, wait: null });
  check(ra.model && ra.model.mesh && ra.model.mesh.format === 'glb' && ra.model.note === 'GLB from cad_kit' && N.hasModel(rb.model), 'a mesh model (GLB) reaches everyone');
  check(ra.wait === null && rb.wait === null, 'posting the model clears "Claude is building" everywhere');
  check(N.normalizeModel({ mesh: { format: 'obj', data: 'AA' } }) === null && N.normalizeModel({ mesh: { format: 'stl', data: '' } }) === null, 'a bad mesh (format or no data) is ignored');
  check(N.normalizeModel({ mesh: { format: 'stl', data: 'x'.repeat(N.MESH_MAX_CHARS + 1) } }) === null, 'a mesh over the size limit is ignored');
  check(!N.hasModel(N.normalizeModel({ parts: [] })) && N.hasModel(N.normalizeModel({ parts: [{ circle: { cx: 0, cy: 0, r: 1 } }] })), 'hasModel: an empty spec is nothing, a part is something');
  const fx = N.modelFeatures(N.normalizeModel({ parts: [{ circle: { cx: 0, cy: 0, r: 10 }, holes: [{ cx: 0, cy: 0, r: 3 }], depth: 30 }, { outline: [[0, 0], [1, 0], [1, 1]], depth: 2 }] }));
  check(fx.length === 2 && fx[0].name === 'Extrude1' && fx[0].detail === 'circle \u00d820, 30 mm, 1 hole' && fx[1].name === 'Extrude2', 'old parts model: feature tree Extrude1..n from the parts');
  const fy = N.modelFeatures(N.normalizeModel({ mesh: { format: 'glb', data: 'AA' }, features: [{ type: 'revolve', name: 'Revolve1', detail: 'profile, 360\u00b0' }, { type: 'bogus', detail: 'x' }, 7] }));
  check(fy.length === 2 && fy[0].name === 'Revolve1' && fy[1].type === 'other' && fy[1].name === 'Other1' && !N.modelFeatures(null).length, 'mesh model features kept in order; unknown type -> other; junk dropped');
  check(N.waitState(null, 5) === null && N.waitState({ n: 1, at: 1000 }, 13500).state === 'building' && N.waitState({ n: 1, at: 1000 }, 13500).secs === 12, 'waitState: building with elapsed seconds');
  check(N.waitState({ n: 1, at: 0 }, N.WAIT_MS + 1).state === 'late' && N.waitState({ n: 1, at: 0 }, 7 * N.WAIT_MS) === null, 'waitState: late after 5 min; forgotten when very old');

  console.log('7b. Freeze and draw (marks on a still of the 3D view)');
  rb.addStroke(sq(0, 0, 100));
  const sketchBefore = JSON.stringify(rb.strokeList());
  await rb.freeze('data:image/jpeg;base64,FFFF', 800, 600);
  check(ra.frozen && ra.frozen.w === 800 && ra.frozen.by === 'Ben', 'frozen still reaches everyone');
  const f1 = rb.addStroke([[10, 10], [200, 10], [200, 150]], 'r', 'f');
  const fl1 = rb.addLabel('make this 5 mm', 100, 100, 24, 'r', 'f');
  check(ra.fStrokes[f1] && ra.fStrokes[f1].c === 'r' && ra.fLabels[fl1].text === 'make this 5 mm', 'red marks on the still reach everyone');
  check(JSON.stringify(ra.strokeList()) === sketchBefore, 'the hand sketch is untouched by marks on the still');
  rb.moveStroke(f1, [[20, 20], [210, 20], [210, 160]], 'f');
  check(ra.fStrokes[f1].pts[0][0] === 20, 'move works on the still');
  rb.undo('f');
  check(ra.fStrokes[f1].pts[0][0] === 10 && ra.fLabels[fl1], 'undo on the still puts the move back');
  rb.undo('f');
  check(!ra.fLabels[fl1] && ra.fStrokes[f1], 'and then takes only the newest mark there');
  rb.erase([f1], [], 'f');
  check(!ra.fStrokes[f1] && JSON.stringify(ra.strokeList()) === sketchBefore, 'eraser on the still leaves the sketch alone');
  rb.addStroke([[0, 0], [50, 50], [90, 10]], 'k', 'f');
  const rawBefore = JSON.stringify(ra.raw);
  const nm = await rb.makeIt3D({ type: 'markup', png: 'data:image/png;base64,MMMM', image_w: 800, image_h: 600, strokes: rb.strokeList('f'), labels: rb.labelList('f'), model: { note: 'x' } });
  const mreq = store.get('napkin/rooms/' + ra.code + '/req/' + nm);
  check(mreq.type === 'markup' && JSON.parse(mreq.j).type === 'markup' && JSON.parse(mreq.j).strokes.length === 1, 'Send makes a request of type "markup" with the marks');
  check(JSON.stringify(ra.raw) === rawBefore && store.get('napkin/req/' + ra.code).n === nm, 'markup does not change the gray shape; index updated');
  check(ra.wait && ra.wait.n === nm, 'Send (markup) also shows "Claude is building" for everyone');
  await rb.unfreeze();
  check(ra.frozen === null && !Object.keys(ra.fStrokes).length && !store.get('napkin/rooms/' + ra.code + '/fs'), 'Close removes the still and its marks everywhere');
  check(JSON.stringify(ra.strokeList()) === sketchBefore, 'after Close the sketch is exactly as it was');

  console.log('7c. Start over (whole room back to blank)');
  rb.addStroke(sq(0, 0, 80)); rb.addLabel('10', 5, 5, 24);
  await rb.freeze('data:image/jpeg;base64,GGGG', 400, 300); rb.addStroke([[1, 1], [50, 1], [50, 40]], 'r', 'f');
  rb.setBg({ src: 'data:image/jpeg;base64,HHHH', x: 0, y: 0, s: 1, w: 10, h: 10 });
  B.ref('napkin/rooms/' + ra.code + '/raw').set({ j: JSON.stringify({ parts: [{ circle: { cx: 0, cy: 0, r: 5 }, depth: 2 }] }), by: 'Ben', at: 1 });
  const reqnBefore = store.get('napkin/rooms/' + ra.code + '/reqn');
  err = null; try { ra.startOver(); } catch (e) { err = e.message; }
  check(err === 'nopen' && ra.model, 'only the pen holder can start over');
  const snapSO = rb.wipeSnap('startover');                    // N-109: what Start over is about to wipe (taken just before)
  await rb.startOver();
  const blank = store.get('napkin/rooms/' + ra.code);
  check(!Object.keys(ra.strokes).length && !Object.keys(ra.labels).length && !ra.frozen && !Object.keys(ra.fStrokes).length, 'Start over: sketch, labels, still and its marks gone for everyone');
  check(ra.raw === null && ra.model === null && !blank.model && !blank.raw, 'Start over: gray shape and model gone (3D pane empty)');
  check(ra.wait === null && !blank.wait, 'Start over: "Claude is building" cleared too');
  check(ra.bg === null && rb.bg === null && !blank.bg, 'Start over: the background drawing is gone too');
  check(Object.keys(ra.people).length === 2 && rb.canDraw() && blank.reqn === reqnBefore && blank.req, 'same people, pen stays put, request history kept');
  // N-109 Undo in the notice: everything wiped comes back for everyone (sketch, labels, background, the still and its
  // marks), as one step; a line drawn since stays; the chat and the model do not come back from a page
  const nS = Object.keys(snapSO.rec).filter(k => /^s\//.test(k)).length;
  check(nS >= 1 && Object.keys(snapSO.rec).filter(k => /^l\//.test(k)).length === 1 && Object.keys(snapSO.rec).filter(k => /^fs\//.test(k)).length === 1 && snapSO.bg && snapSO.fz && snapSO.fz.w === 400,
    'wipeSnap(startover): the sketch, the still\'s marks, the background and the still');
  const sinceId = rb.addStroke([[200, 200], [260, 210], [300, 260]]);
  err = null; try { ra.unwipe(snapSO); } catch (e) { err = e.message; }
  check(err === 'nopen', 'only the pen holder can undo it');
  await rb.unwipe(snapSO);
  check(Object.keys(ra.strokes).length === nS + 1 && ra.strokes[sinceId] && Object.keys(ra.labels).length === 1 && ra.bg && ra.bg.src === 'data:image/jpeg;base64,HHHH', 'unwipe: the sketch, label and background are back for everyone; the line drawn since stays');
  check(ra.frozen && ra.frozen.w === 400 && Object.keys(ra.fStrokes).length === 1, 'unwipe: the still and its marks are back');
  check(!ra.model && !store.get('napkin/rooms/' + ra.code + '/model'), 'unwipe does not (cannot) write the model: that is a request to Claude\'s PC');
  rb.undo('s');
  check(Object.keys(ra.strokes).length === 1 && ra.strokes[sinceId] && ra.bg === null, 'Undo after it takes the undo back off in one step (the line drawn since stays)');
  await rb.unfreeze();
  // Clear: its own notice; Undo there puts the lines back, layers were never taken
  rb.addStroke(sq(0, 0, 40));
  const snapC = rb.wipeSnap('clear', 's'); await rb.clear('s');
  check(!Object.keys(ra.strokes).length && Object.keys(snapC.rec).length === 2, 'Clear: gone; its snapshot holds the 2 lines');
  await rb.unwipe(snapC);
  check(Object.keys(ra.strokes).length === 2, 'Undo in the Clear notice: both lines back');
  await rb.unwipe(snapC);
  check(Object.keys(ra.strokes).length === 2, 'a second Undo changes nothing (nothing is gone)');
  // review fixes: the notice offers only what really went; marks come back only onto the still they were on
  check(Object.keys(rb.wipeTrim(rb.wipeSnap('clear', 's')).rec).length === 0, 'wipeTrim: nothing went yet, so nothing is offered back');
  await rb.freeze('data:image/jpeg;base64,KKKK', 400, 300); rb.addStroke([[2, 2], [60, 2], [60, 40]], 'r', 'f');
  const snapF = rb.wipeSnap('clear', 'f'); await rb.clear('f');
  await rb.unfreeze(); await new Promise(r => setTimeout(r, 15)); await rb.freeze('data:image/jpeg;base64,LLLL', 400, 300);
  err = null; try { await rb.unwipe(snapF); } catch (e) { err = e.message; }
  check(err === 'nostill' && !Object.keys(ra.fStrokes).length, 'Undo of a Clear on a still: not onto a different still (nostill), no marks written');
  await rb.unfreeze();
  // the side kinds: restore needs the pen; watch does not
  let rerr = null; try { await ra.sideRequest('restore', { restore: { name: 'x' } }, { text: 'Bring back' }); } catch (e) { rerr = e.message; }
  check(rerr === 'nopen', 'Bring back: the pen holder only');
  const nw = await ra.sideRequest('watch', { watch: { v: 1, names: ['#viewBtn'], ev: [0, 0, 0, 0] } }, { text: 'Watch-me log: 1 step' });
  const rw = store.get('napkin/rooms/' + ra.code + '/req/' + nw), jw = JSON.parse(rw.j);
  check(rw.type === 'ask' && jw.sub === 'watch' && jw.watch.names[0] === '#viewBtn' && !ra.wait && jw.model === null, 'a watch-me log: anyone in the room may send it; an ask with sub watch, no "Claude is building", no model name or note');
  { const os = new N.FakeStore(), oa = await N.openRoom(os.client(), { mode: 'start', me: { id: 'dO', name: 'Olga', uid: 'uidOwner' }, TS: N.FAKE_TS });
    const ob = await N.openRoom(os.client(), { mode: 'join', code: oa.code, me: { id: 'dP', name: 'Pat', uid: 'uidPat' }, TS: N.FAKE_TS });
    check(oa.owner === 'uidOwner' && ob.owner === 'uidOwner', 'every device knows who made the room (owner uid), for Record my taps'); }

  console.log('7d. Background drawing: size, fit, Set scale, markup over drawing');
  let fz = N.fitSize(4000, 3000, 1600);
  check(fz.w === 1600 && fz.h === 1200, 'a 4000 x 3000 picture is stored at 1600 x 1200');
  fz = N.fitSize(800, 600, 1600);
  check(fz.w === 800 && fz.h === 600, 'a small picture is never enlarged');
  fz = N.fitSize(1000, 5000, 1600);
  check(fz.w === 320 && fz.h === 1600, 'tall picture: the long side is 1600');
  // pane 600 x 400 screen px, view zoomed 2x and panned: visible world is x -50..250, y -20..180
  const vw = { s: 2, x: 100, y: 40 }, fit = N.bgFit(1600, 1200, vw, 600, 400, 1);
  check(near(fit.s, 1 / 6) && near(fit.x, -50 + (300 - 1600 / 6) / 2) && near(fit.y, -20), 'no scale yet: the picture fits the visible sketch area (s ' + fit.s.toFixed(4) + ')');
  const fit95 = N.bgFit(1600, 1200, vw, 600, 400);
  check(fit95.x > -50 && fit95.y > -20 && fit95.x + 1600 * fit95.s < 250 && fit95.y + 1200 * fit95.s < 180, 'default fit leaves a small margin inside the view');
  // Set scale: 2 points 100 sketch px apart are really 50 mm (= 200 sketch px): the picture doubles about point 1
  const bg0 = { x: 10, y: 20, s: 0.5 }, r1 = N.bgRescale(bg0, [60, 20], [160, 20], 50);
  check(near(r1.s, 1) && near(r1.x, 10 - 50) && near(r1.y, 20), 'Set scale: 100 px marked as 50 mm -> scale x2 about the first point');
  const P1 = [60, 20], u1 = [(P1[0] - bg0.x) / bg0.s, (P1[1] - bg0.y) / bg0.s];
  check(near(r1.x + u1[0] * r1.s, P1[0]) && near(r1.y + u1[1] * r1.s, P1[1]), 'the first tapped point stays on the same spot of the drawing');
  const r2 = N.bgRescale({ x: 0, y: 0, s: 2 }, [0, 0], [30, 40], 25);
  check(near(r2.s, 2 * 100 / 50) && near(Math.hypot(30, 40) * r2.s / 2, 25 * N.PX_PER_MM), 'diagonal: 50 px marked as 25 mm -> those points end up 100 sketch px (25 mm) apart');
  check(N.bgRescale(bg0, [1, 1], [1.5, 1], 10) === null && N.bgRescale(bg0, [0, 0], [100, 0], 0) === null && N.bgRescale(null, [0, 0], [100, 0], 5) === null, 'Set scale refuses: points too close, 0 mm, no background');
  check(N.parseMM('25.4MM') === 25.4 && N.parseMM('Ø12') === 12 && N.parseMM('.5') === 0.5 && N.parseMM('3,5') === 3.5 && isNaN(N.parseMM('MM')), 'typed distance read from keypad text (25.4MM, Ø12, .5, 3,5)');
  const cb = N.compositeBox({ x: -100, y: -60, s: 0.5, w: 800, h: 400 }, [[[0, 0], [500, 300]]], []);
  check(cb.x0 <= -100 && cb.y0 <= -60 && cb.x0 + cb.w >= 540 && cb.y0 + cb.h >= 340 && cb.x0 % 40 === 0, 'composite frame covers the drawing and every mark, snapped to the grid');
  rb.setBg({ src: 'data:image/jpeg;base64,IIII', x: -100, y: -60, s: 0.5, w: 800, h: 400 });
  check(ra.bg && ra.bg.w === 800 && ra.bg.h === 400 && !ra.bg.sc, 'background with its picture size reaches the other device');
  rb.placeBg(-140, -60, 1.0, true);
  check(ra.bg.s === 1 && ra.bg.x === -140 && ra.bg.sc && ra.bg.src.endsWith('IIII'), 'Set scale moves and resizes it everywhere without re-sending the picture');
  err = null; try { rb.setBg({ src: 'x'.repeat(N.BG_MAX_CHARS), x: 0, y: 0, s: 1 }); } catch (e) { err = e.message; }
  check(err === 'toobig' && ra.bg.src.endsWith('IIII'), 'a background over the size cap is refused before it is sent');
  err = null; try { ra.setBg({ src: 'data:,', s: 1 }); } catch (e) { err = e.message; }
  check(err === 'nopen', 'without the pen nobody can change the background');
  B.ref('napkin/rooms/' + ra.code + '/raw').set({ j: JSON.stringify({ parts: [{ circle: { cx: 0, cy: 0, r: 7 }, depth: 2 }] }), by: 'Ben', at: 2 });
  const rawB = JSON.stringify(store.get('napkin/rooms/' + ra.code + '/raw'));
  const nd = await rb.makeIt3D({ type: 'markup', over: 'drawing', png: 'data:image/png;base64,JJJJ', image_w: 1000, image_h: 600, px_per_mm: 4, png_px_per_mm: 4,
    origin_px: [-160, -80], depth: 10, strokes: [{ c: 'r', pts: [[0, 0], [50, 50]] }], labels: [{ text: 'R5', x: 5, y: 5, size: 24, c: 'r' }],
    background: { x: -140, y: -60, s: 1, w: 800, h: 400, scale_set: true }, model: null });
  const dr = store.get('napkin/rooms/' + ra.code + '/req/' + nd), dj = JSON.parse(dr.j);
  check(dr.type === 'markup' && dj.over === 'drawing' && dj.px_per_mm === 4 && dj.origin_px[0] === -160 && dj.background.scale_set === true, 'markup over drawing: type markup, flag over = drawing, scale and frame stored');
  check(!/IIII/.test(dr.j) && dr.png.endsWith('JJJJ') && dj.strokes[0].c === 'r' && dj.labels[0].text === 'R5', 'the request carries the composite picture and the marks, not the background picture again');
  check(rawB.includes('"r\\":7') && JSON.stringify(store.get('napkin/rooms/' + ra.code + '/raw')) === rawB, 'redlines on a drawing do not make a gray 3D shape');
  await rb.startOver();
  check(ra.bg === null, 'Start over clears the background (again, after Set scale)');

  console.log('8. leaving, dropping out, taking the pen');
  const rc = await N.openRoom(C, { mode: 'join', code: ra.code, me: { id: 'dC', name: 'Cy' }, TS: N.FAKE_TS });
  check(Object.keys(ra.people).length === 3, 'third person joins: 3 names listed');
  B.disconnect();   // the pen holder's phone loses signal
  check(!ra.people.dB && store.get('napkin/rooms/' + ra.code + '/s') !== undefined, 'dropped device leaves the list; the room (sketch) stays');
  check(ra.canTakePen() && rc.canTakePen(), 'pen holder gone: others get "Take the pen"');
  const took = await rc.takePen();
  check(took && rc.canDraw() && ra.penName() === 'Cy', 'Cy took the pen');
  check(!ra.canTakePen(), 'once someone here has it, no one else can take it');
  B.reconnect();
  check(ra.people.dB && ra.people.dB.n === 'Ben', 'Ben is back in the list after the signal returns');
  await rc.leave();
  check(!ra.people.dC && ra.canTakePen(), 'Cy left: pen free again');
  await ra.leave(); await rb.leave();
  check(!store.get('napkin/rooms/' + ra.code + '/p'), 'everyone left: no one listed; the sketch stays for the watcher');
  check(store.subs.length === 0, 'all listeners removed (' + store.subs.length + ')');
  // a code that has a room is never taken over, however old the room is: its sketch stays
  store._put('napkin/rooms/' + ra.code + '/h/at', Date.now() - 13 * 3600 * 1000);
  const keep = JSON.stringify(store.get('napkin/rooms/' + ra.code));
  err = null; try { await N.openRoom(store.client(), { mode: 'start', code: ra.code, me: { id: 'dD', name: 'Dee' }, TS: N.FAKE_TS }); } catch (e) { err = e.message; }
  check(err === 'taken' && JSON.stringify(store.get('napkin/rooms/' + ra.code)) === keep, 'an old room is never replaced by a new one with the same code');

  console.log('8b. Request pen: ask, queue, pass, not now, leaving');
  const q = new N.FakeStore(), QA = q.client(), QB = q.client(), QC = q.client();
  const qa = await N.openRoom(QA, { mode: 'start', me: { id: 'dA', name: 'Ann' }, TS: N.FAKE_TS });
  const qb = await N.openRoom(QB, { mode: 'join', code: qa.code, me: { id: 'dB', name: 'Ben' }, TS: N.FAKE_TS });
  const qc = await N.openRoom(QC, { mode: 'join', code: qa.code, me: { id: 'dC', name: 'Cy' }, TS: N.FAKE_TS });
  check(await qa.requestPen() === false && !qa.myRequest(), 'the pen holder cannot request the pen');
  await qb.requestPen();
  const rqB = q.get('napkin/rooms/' + qa.code + '/rq/dB');
  check(rqB && rqB.n === 'Ben' && typeof rqB.at === 'number' && Object.keys(rqB).length === 2, 'a request is just name + time: ' + JSON.stringify(rqB));
  check(qa.penRequests().map(x => x.n).join() === 'Ben' && qb.myRequest() && !qb.myRequest().no, 'the holder sees "Ben wants the pen"; Ben sees it waiting');
  await qc.requestPen();
  check(qa.penRequests().map(x => x.n).join() === 'Ben,Cy', 'two requests: a queue, oldest first');
  let qerr = null; try { qb.answerRequest('dC', true); } catch (e) { qerr = e.message; }
  check(qerr === 'nopen', 'only the pen holder can answer a request');
  await qa.answerRequest('dB', false);
  check(qb.myRequest() && qb.myRequest().no === true, 'Not now: Ben sees "Not now"');
  check(qa.penRequests().map(x => x.n).join() === 'Cy', 'Not now takes Ben out of the queue; Cy still waits');
  await qb.dropRequest();
  check(!qb.myRequest() && !q.get('napkin/rooms/' + qa.code + '/rq/dB'), 'after "Not now" Ben\'s entry is cleared; he can ask again');
  await qb.requestPen();
  check(qa.penRequests().length === 2, 'Ben asks again: back in the queue');
  await qa.answerRequest('dC', true);
  check(qc.canDraw() && !qa.canDraw() && qa.penName() === 'Cy', 'Pass pen from the notice gives Cy the pen');
  check(!q.get('napkin/rooms/' + qa.code + '/rq') && !qc.penRequests().length && !qb.myRequest(), 'requests clear when the pen changes hands');
  await qb.requestPen();
  check(qc.penRequests().length === 1, 'new holder gets new requests');
  QB.disconnect();
  check(!q.get('napkin/rooms/' + qa.code + '/rq/dB') && !qc.penRequests().length, 'a requester who drops out: request cleared');
  QB.reconnect();
  await qa.requestPen();
  check(qc.penRequests().length === 1, 'Ann asks');
  await qa.leave();
  check(!q.get('napkin/rooms/' + qa.code + '/rq/dA') && !qc.penRequests().length, 'a requester who leaves: request cleared');
  await qb.requestPen();
  QC.disconnect();   // the holder drops out; someone takes the pen
  const tookQ = await qb.takePen();
  check(tookQ && qb.canDraw() && !q.get('napkin/rooms/' + qa.code + '/rq'), 'Take the pen also clears the requests');
  await qb.leave(); await qc.leave();
  check(q.subs.length === 0, 'request listeners removed too (' + q.subs.length + ')');

  console.log('8c. feature property panel: ids, params, edit and ask requests, chat');
  const fq = N.modelFeatures(N.normalizeModel({ mesh: { format: 'glb', data: 'AA' }, features: [
    { id: 'f1', type: 'revolve', name: 'Revolve1', params: { angle_deg: 360, axis: 'Z', pts: [1, 2] } },
    { id: 'f1', type: 'fillet', name: 'Fillet1', params: { radius: 2, where: 'corner', parent: 'f1' } }, { type: 'boolean', params: { op: 'union' } }] }));
  check(fq[0].id === 'f1' && fq[1].id === 'f2' && fq[2].id === 'f3' && fq[2].type === 'boolean', 'ids kept; a repeated or missing id becomes f<n>; boolean is a known type');
  check(fq[0].params.angle_deg === 360 && fq[0].params.axis === 'Z' && !('pts' in fq[0].params) && fq[1].params.radius === 2, 'flat params kept, lists dropped');
  const fp = N.modelFeatures(N.normalizeModel({ parts: [{ circle: { cx: 0, cy: 0, r: 10 }, depth: 6 }] }));
  check(fp[0].id === 'f1' && fp[0].params.depth === 6 && fp[0].params.end === 'blind' && fp[0].params.direction === '+Z' && fp[0].params.dia === 20, 'a parts model: Extrude1 gets id f1 and depth/direction/end params');
  check(N.FEATURE_FIELDS.fillet.map(x => x[1]).join() === 'Radius,Location' && N.FEATURE_FIELDS.extrude.map(x => x[1]).join() === 'Depth,Direction,End condition' &&
    N.FEATURE_FIELDS.hole.map(x => x[1]).join() === 'Diameter,Depth,X,Y' && N.FEATURE_FIELDS.revolve.map(x => x[1]).join() === 'Angle,Axis', 'panel fields per type (Fillet, Extrude, Hole, Revolve)');
  const chg = N.paramChanges({ radius: 2, where: 'corner' }, { radius: 3, where: 'corner' });
  check(JSON.stringify(chg) === '{"radius":{"old":2,"new":3}}' && N.paramChanges({ radius: 2 }, { radius: 2 }) === null, 'paramChanges: only what changed, old and new');
  const e = new N.FakeStore(), EA = e.client(), EB = e.client(), EC = e.client();
  const ea = await N.openRoom(EA, { mode: 'start', me: { id: 'dA', name: 'Ann' }, TS: N.FAKE_TS });
  const eb = await N.openRoom(EB, { mode: 'join', code: ea.code, me: { id: 'dB', name: 'Ben' }, TS: N.FAKE_TS });
  const ec = await N.openRoom(EC, { mode: 'join', code: ea.code, me: { id: 'dC', name: 'Cy' }, TS: N.FAKE_TS });
  await e.client().ref('napkin/rooms/' + ea.code + '/model').set({ name: 'post', note: 'n', parts: [{ circle: { cx: 0, cy: 0, r: 5 }, depth: 4 }] });
  const feat = { id: 'f1', name: 'Extrude1', type: 'extrude', params: { depth: 4 } };
  let eerr = null; try { await eb.featureRequest('edit', { feature: feat, changes: { depth: { old: 4, new: 6 } } }); } catch (x) { eerr = x.message; }
  check(eerr === 'nopen', 'a viewer cannot send an edit (pen holder only)');
  const ne = await ea.featureRequest('edit', { feature: feat, changes: { depth: { old: 4, new: 6 } }, summary: 'Change Extrude1: Depth 4 -> 6 mm' });
  const re = e.get('napkin/rooms/' + ea.code + '/req/' + ne), je = JSON.parse(re.j);
  check(re.type === 'edit' && !re.png && re.by === 'Ann' && je.feature.id === 'f1' && je.changes.depth.new === 6 && je.model.name === 'post', 'edit request: no picture; feature, changes, who, model name');
  check(eb.wait && eb.wait.n === ne && eb.wait.k === 'edit' && ec.wait.k === 'edit', 'everyone gets the building marker (k = edit)');
  check(JSON.stringify(Object.keys(e.get('napkin/req/' + ea.code)).sort()) === '["at","n"]' && e.get('napkin/req/' + ea.code).n === ne, 'index napkin/req/<CODE> = {n, at} only');
  const na = await eb.featureRequest('ask', { feature: feat, text: 'Can it be 3 mm?' });
  check(na === ne + 1 && JSON.parse(e.get('napkin/rooms/' + ea.code + '/req/' + na).j).text === 'Can it be 3 mm?' && ea.wait.k === 'ask', 'a viewer can ask; wait k = ask ("Claude is thinking...")');
  let aerr = null; try { await eb.featureRequest('ask', { feature: feat, text: '  ' }); } catch (x) { aerr = x.message; }
  check(aerr === 'notext', 'an empty question is not sent');
  await e.client().ref('napkin/rooms/' + ea.code).update({ ['chat/c' + Date.now() + 'ab']: { who: 'Claude', text: 'Yes, 3 mm is fine.', at: Date.now() + 5, feature: 'f1' }, wait: null });
  const cl = ec.chatList();
  check(cl.length === 3 && cl[0].who === 'Ann' && cl[0].k === 'edit' && /Depth 4 -> 6/.test(cl[0].text) && cl[1].who === 'Ben' && cl[2].who === 'Claude' && cl[2].feature === 'f1', 'chat on every device, oldest first: Ann edit, Ben ask, Claude reply');
  check(!ea.wait && !ec.wait, 'the reply clears the wait');
  // N-106: moves from the 3D view ride as an ask with sub 'move' (no rule changes): pen holder only, a chat line, "Claude is building"
  const mvs = { parts: [{ index: 1, name: 'Brush', dx: 12, dy: 0, dz: 0, turns: [{ axis: 'z', deg: 15 }], angle_deg: 15, about: 'z', pivot_mm: [1, 2, 3] }], units: 'mm' };
  let merr = null; try { await eb.sideRequest('move', { move: mvs }, { text: 'Move Brush', chat: 'Move Brush', wait: 'build' }); } catch (x) { merr = x.message; }
  check(merr === 'nopen', 'a viewer cannot send moves (pen holder only)');
  let kerr = null; try { await ea.sideRequest('sketch', {}, { text: 'x' }); } catch (x) { kerr = x.message; }
  check(kerr === 'badkind', 'only the known sub-kinds');
  const nmv = await ea.sideRequest('move', { move: mvs, type: 'edit', sub: 'other' }, { text: 'Move Brush: X +12 mm', chat: 'Move Brush: X +12 mm', wait: 'build', unit: 'in' });
  const rmv = e.get('napkin/rooms/' + ea.code + '/req/' + nmv), jmv = JSON.parse(rmv.j);
  check(rmv.type === 'ask' && !rmv.png && jmv.type === 'ask' && jmv.sub === 'move' && jmv.move.parts[0].dx === 12 && jmv.unit === 'in' && jmv.model.name === 'post', 'move request: rules-type ask, sub move (not overridable), the moves, unit, model name');
  check(ec.wait && ec.wait.n === nmv && ec.wait.k === 'build' && ec.chatList().some(c => c.text === 'Move Brush: X +12 mm' && c.k === 'ask'), 'everyone sees "Claude is building..." and the sender\'s chat line');
  await e.client().ref('napkin/rooms/' + ea.code).update({ wait: null });
  // N-54 / N-55: a plain reply from the chat box (no feature), answering one of Claude's messages; answer buttons
  let ferr = null; try { await ea.featureRequest('edit', { feature: null, changes: { a: 1 } }); } catch (x) { ferr = x.message; }
  check(ferr === 'nofeature', 'an edit always needs a feature');
  const qKey = 'c' + (Date.now() + 10) + 'qq';
  await e.client().ref('napkin/rooms/' + ea.code + '/chat/' + qKey).set({ who: 'Claude', text: 'Which way?', at: Date.now() + 10, options: ['Thicker wall', '', 'Bigger fillet', 7, 'x'.repeat(300)] });
  const qm = ec.chat[qKey];
  check(qm && qm.options.length === 3 && qm.options[0] === 'Thicker wall' && qm.options[1] === 'Bigger fillet' && qm.options[2].length === 200, 'Claude\'s options arrive as a list (empty and non-text dropped, 200 characters max)');
  check(N.cleanOptions({ 0: 'A', 1: 'B', x: 'no' }).join() === 'A,B' && N.cleanOptions(Array(12).fill('o')).length === N.MAX_OPTIONS && N.cleanOptions(null).length === 0, 'options stored as an object with keys 0, 1 also read back; at most ' + N.MAX_OPTIONS);
  check(!ec.answerTo(qKey), 'not answered yet');
  const nr = await ea.featureRequest('ask', { feature: null, text: 'Bigger fillet', answers: qKey });
  const rr = e.get('napkin/rooms/' + ea.code + '/req/' + nr), jr2 = JSON.parse(rr.j);
  check(rr.type === 'ask' && !('feature' in jr2) && jr2.text === 'Bigger fillet' && jr2.answers === qKey && ea.wait.k === 'ask', 'reply box: an ask request with no feature, the text and answers = the chat key');
  const ans = ec.answerTo(qKey);
  check(ans && ans.who === 'Ann' && ans.text === 'Bigger fillet' && ans.feature === null && ans.answers === qKey, 'the answer line in the chat says which message it answers (every device)');
  const nr2 = await ea.featureRequest('ask', { feature: null, text: 'Also round the top edge' });
  check(!('answers' in JSON.parse(e.get('napkin/rooms/' + ea.code + '/req/' + nr2).j)) && ec.chatList().slice(-1)[0].feature === null, 'a plain reply: no answers, no feature tag');
  await ea.startOver();
  check(!ec.chatList().length, 'Start over clears the chat too');
  await ea.leave(); await eb.leave(); await ec.leave();

  console.log('8c2. Rejoin pen: the same name gets the pen back only from a gone or stale session');
  const j = new N.FakeStore(), JP = 'napkin/rooms/';
  const JA = j.client(), JB = j.client();
  const ja = await N.openRoom(JA, { mode: 'start', me: { id: 'dA', name: 'Ann' }, TS: N.FAKE_TS });
  const jb = await N.openRoom(JB, { mode: 'join', code: ja.code, me: { id: 'dB', name: 'Ben' }, TS: N.FAKE_TS });
  check(j.get(JP + ja.code + '/pn') === 'Ann' && jb.penHolderName === 'Ann', 'the room keeps the pen holder\'s name (pn)');
  JA.disconnect();   // Ann's tab dies: her presence goes, the pen stays on the dead id
  check(j.get(JP + ja.code + '/pen') === 'dA' && !jb.people.dA, 'Ann gone: the pen still points at her old session');
  const JA2 = j.client();
  const ja2 = await N.openRoom(JA2, { mode: 'join', code: ja.code, me: { id: 'dA2', name: 'ann' }, TS: N.FAKE_TS });
  await tick(); await tick();
  check(ja2.canDraw() && jb.pen === 'dA2' && j.get(JP + ja.code + '/pn') === 'ann', 'Ann rejoins (same name, any case): the pen comes back to her');
  const JA3 = j.client();
  const ja3 = await N.openRoom(JA3, { mode: 'join', code: ja.code, me: { id: 'dA3', name: 'Ann' }, TS: N.FAKE_TS });
  await tick(); await tick();
  check(!ja3.canDraw() && ja2.canDraw(), 'a second live tab named Ann does not take the pen');
  await j.client().ref(JP + ja.code + '/p/dA2/at').set(Date.now() - (N.PRESENCE_STALE - 20000));
  await tick(); await tick();
  check(!ja3.canDraw() && ja2.canDraw(), 'a holder seen ' + Math.round((N.PRESENCE_STALE - 20000) / 1000) + ' s ago is still live: no take-over');
  await j.client().ref(JP + ja.code + '/p/dA2/at').set(Date.now() - N.PRESENCE_STALE - 5000);
  await tick(); await tick();
  check(ja3.canDraw() && jb.pen === 'dA3' && !jb.people.dA2, 'the holder\'s entry goes stale: the same-name tab gets the pen; the stale entry leaves the list');
  await j.client().ref(JP + ja.code + '/p/dA3/at').set(Date.now() - N.PRESENCE_STALE - 5000);
  await tick(); await tick();
  check(!jb.canDraw() && jb.pen === 'dA3' && !jb.reclaimable(), 'someone with a different name never gets it this way (Take the pen rules stay)');
  await j.client().ref(JP + ja.code).update({ pn: null, 'p/dA3/at': Date.now() - N.PRESENCE_STALE - 5000 });
  const JA4 = j.client();
  const ja4 = await N.openRoom(JA4, { mode: 'join', code: ja.code, me: { id: 'dA4', name: 'Ann' }, TS: N.FAKE_TS });
  await tick(); await tick();
  check(ja4.canDraw(), 'an older room without pn: the name comes from the stale entry');
  await ja4.passPen('dB');
  check(jb.canDraw() && j.get(JP + ja.code + '/pn') === 'Ben', 'passing the pen records the new holder\'s name');
  JB.disconnect();
  const tk = await ja4.takePen();
  check(tk && j.get(JP + ja.code + '/pn') === 'Ann', 'taking the pen records the name too');
  await ja.leave(); await ja2.leave(); await ja3.leave(); await ja4.leave(); await jb.leave();
  check(j.subs.length === 0, 'rejoin listeners removed too (' + j.subs.length + ')');

  console.log('8c3. view cube: standard views, smooth swing about Z');
  const VD = N.VIEW_DIRS, vang = d => N.dirToAngles(d), back = a => N.anglesToDir(a);
  check(VD.front[1] < 0 && VD.right[0] > 0 && VD.top[2] > 0.99 && VD.bottom[2] < -0.99 && VD.back[1] > 0 && VD.left[0] < 0, 'Front from -Y, Right from +X, Top from +Z, Bottom from -Z, Back +Y, Left -X (Z up)');
  check(near(vang(VD.top).azim, vang(VD.front).azim) && vang(VD.top).polar > 0 && vang(VD.top).polar < 0.01, 'Top sits just off the pole, turned like Front (X right, Y up on screen)');
  check(['front', 'right', 'iso', 'back'].every(k => { const d = back(vang(VD[k])), n = Math.hypot(...VD[k]); return VD[k].every((x, i) => near(x / n, d[i])); }), 'angles and direction convert back and forth');
  const fr = vang(VD.front), bk = vang(VD.back), mid = N.viewTween(fr, bk, 0.5);
  check(near(mid.polar, Math.PI / 2) && near(Math.abs(Math.cos(mid.azim)), 1), 'Front to Back swings round the side (never through the target)');
  const a1 = { polar: 1, azim: 3.0 }, a2 = { polar: 1, azim: -3.0 }, m2 = N.viewTween(a1, a2, 0.5);
  check(Math.abs(Math.cos(m2.azim) + 1) < 0.01, 'the swing takes the short way round');
  check(near(N.viewTween(fr, bk, 0).azim, fr.azim) && near(Math.abs(N.viewTween(fr, bk, 1).azim - fr.azim), Math.PI), 'starts at the old view, ends at the new one');

  console.log('8d. dimensions: measure, snap, smart pick, circle fit, angle, drawing, payload');
  check(N.dimSmartKind([0, 0], [100, 10]) === 'h' && N.dimSmartKind([0, 0], [10, -100]) === 'v' && N.dimSmartKind([0, 0], [80, 70]) === 'a', 'Smart: across = horizontal, up/down = vertical, slanted = aligned');
  const dH = { k: 'h', p: [[0, 0], [100, 30]], q: [50, -40], z: 20, v: '' };
  check(near(N.dimMeasure(dH), 25) && near(N.dimMeasure({ k: 'v', p: [[0, 0], [100, 30]] }), 7.5) && near(N.dimMeasure({ k: 'a', p: [[0, 0], [120, 160]] }), 50), 'measured mm: horizontal 25, vertical 7.5, aligned 50 (4 px = 1 mm)');
  check(near(N.dimMeasure({ k: 'r', p: [[0, 0], [40, 0]] }), 10) && near(N.dimMeasure({ k: 'd', p: [[0, 0], [0, 40]] }), 20), 'radius 10 mm, diameter 20 mm from center to edge');
  check(near(N.dimMeasure({ k: 'g', p: [[0, 0], [100, 0], [0, -100]] }), 90) && near(N.dimMeasure({ k: 'g', p: [[0, 0], [100, 0], [-100, 100]] }), 135), 'angle 90 and 135 degrees (the smaller side)');
  check(N.dimText(dH).text === '25' && !N.dimText(dH).typed, 'no typed value: shows the measured size, grey');
  check(N.dimText(Object.assign({}, dH, { v: '3' })).text === '3' && N.dimText(Object.assign({}, dH, { v: '3' })).typed, 'typed 3: shows 3, typed');
  check(N.dimText({ k: 'd', p: [[0, 0], [40, 0]], v: '12' }).text === '\u00d812' && N.dimText({ k: 'd', p: [[0, 0], [40, 0]], v: '\u00d812' }).text === '\u00d812'
    && N.dimText({ k: 'r', p: [[0, 0], [40, 0]], v: '' }).text === 'R10' && N.dimText({ k: 'g', p: [[0, 0], [100, 0], [0, -100]], v: '45' }).text === '45\u00b0', 'prefixes: \u00d8 for diameter (not doubled), R for radius, \u00b0 for angle');
  const gH = N.dimGeom(dH);
  check(gH.lines.length === 3 && gH.arrows.length === 2 && near(gH.text.y, -40) && near(gH.text.x, 50), 'horizontal dim: 2 extension lines + dimension line, 2 arrows, value on the line');
  check(near(gH.lines[2][0][1], -40) && near(gH.lines[2][0][0], 0) && near(gH.lines[2][1][0], 100), 'dimension line runs x 0..100 at the placement height');
  check(gH.arrows[0].dir[0] < 0 && gH.arrows[1].dir[0] > 0, 'arrows point outward to the extension lines');
  const gA = N.dimGeom({ k: 'a', p: [[0, 0], [120, 160]], q: N.dimDefaultQ('a', [[0, 0], [120, 160]]), z: 20 });
  check(near(Math.hypot(gA.lines[2][1][0] - gA.lines[2][0][0], gA.lines[2][1][1] - gA.lines[2][0][1]), 200, 0.01), 'aligned dim line is as long as the points are apart');
  const gR = N.dimGeom({ k: 'r', p: [[0, 0], [40, 0]], q: [80, 0], z: 20 }), gD = N.dimGeom({ k: 'd', p: [[0, 0], [40, 0]], q: [80, 0], z: 20 });
  check(gR.arrows.length === 1 && near(gR.arrows[0].tip[0], 40) && gR.mark && gD.arrows.length === 2 && near(gD.arrows[0].tip[0], -40), 'radius: one arrow on the circle and a center mark; diameter: arrows on both sides');
  const gG = N.dimGeom({ k: 'g', p: [[0, 0], [100, 0], [0, -100]], q: [50, -50], z: 20 });
  check(gG.arc && near(gG.arc.r, Math.hypot(50, 50)) && near(Math.abs(gG.arc.a1 - gG.arc.a0), Math.PI / 2), 'angle: an arc of 90 degrees at the placement radius');
  check(N.dimHit(dH, [50, -40], 1) === 'text' && N.dimHit(dH, [5, -40], 1) === 'line' && N.dimHit(dH, [0, -20], 1) === 'line' && N.dimHit(dH, [300, 300], 1) === null, 'hits: value box = text, lines = line, far away = none');
  check(N.dimHit(dH, [-20, -10], 1) === null && N.dimHit(dH, [-20, -10], 0.2) === 'line', 'hit tolerance grows when zoomed out');
  // snapping
  const lineS = [[0, 0], [50, 0], [100, 0], [100, 50], [100, 100]];   // an L: ends and a corner
  const circ = []; for (let i = 0; i <= 64; i++) circ.push([300 + 60 * Math.cos(i / 64 * 2 * Math.PI), 300 + 60 * Math.sin(i / 64 * 2 * Math.PI)]);
  const T = N.snapPoints([lineS, circ]);
  check(T.some(t => t.k === 'end' && t.p[0] === 0) && T.some(t => t.k === 'corner' && t.p[0] === 100 && t.p[1] === 0) && T.some(t => t.k === 'center' && near(t.p[0], 300, 0.5) && near(t.p[1], 300, 0.5)),
    'snap targets: line ends, the corner, the circle center');
  let sn = N.snapTo([8, 7], T, 24);
  check(sn.k === 'end' && sn.p[0] === 0 && sn.p[1] === 0, 'a point 11 px from a line end snaps onto it');
  sn = N.snapTo([95, -6], T, 24);
  check(sn.k === 'corner' && sn.p[0] === 100, 'near the corner: snaps to the corner');
  sn = N.snapTo([203, 197], T, 24);
  check(sn.k === 'grid' && sn.p[0] === 200 && sn.p[1] === 200, 'nothing near: snaps to a 10 mm grid crossing within half the radius');
  sn = N.snapTo([220, 180], T, 24);
  check(sn.k === null && sn.p[0] === 220, 'far from everything: stays where it is');
  // circles
  const cf = N.circleOf(circ);
  check(cf && near(cf.r, 60, 0.5) && cf.full, 'circle fit: r 60 px, goes all round (diameter on Smart)');
  const arc = circ.slice(0, 20), af = N.circleOf(arc);
  check(af && near(af.r, 60, 0.5) && !af.full, 'an arc fits too (not all round: radius on Smart)');
  check(N.circleOf([[0, 0], [20, 1], [40, 0], [60, 1], [80, 0], [100, 1]]) === null && N.circleOf(lineS) === null, 'a straight line or an L is not a circle');
  // angle from two lines
  const ang = N.angleFromLines([[0, 0], [100, 0]], [80, 2], [[0, 0], [0, -100]], [1, -70]);
  check(ang && near(ang.p[0][0], 0) && near(ang.p[0][1], 0) && near(N.dimMeasure({ k: 'g', p: ang.p }), 90), 'two lines meeting: vertex at the corner, 90 degrees');
  const ang2 = N.angleFromLines([[10, 10], [110, 10]], [60, 10], [[200, 200], [300, 100]], [250, 150]);
  check(ang2 && near(N.dimMeasure({ k: 'g', p: ang2.p }), 45, 0.01), 'lines that do not touch: extended to meet, 45 degrees');
  check(N.angleFromLines([[0, 0], [100, 0]], [50, 0], [[0, 50], [100, 50]], [50, 50]) === null, 'parallel lines: no angle');
  check(JSON.stringify(N.segmentAt(lineS, [100, 70])) === '[[100,0],[100,100]]', 'the straight piece of an L nearest a tap');
  // payload
  const pl = N.dimsPayload([Object.assign({}, dH, { v: '3' }), { k: 'd', p: [[0, 0], [40, 0]], q: [80, 0], z: 20, v: '' }, { k: 'g', p: [[0, 0], [100, 0], [0, -100]], q: [50, -50], z: 20, v: '45' }]);
  check(pl[0].type === 'horizontal' && pl[0].value_typed === '3' && pl[0].value === 3 && pl[0].measured_mm === 25 && JSON.stringify(pl[0].p1) === '[0,0]' && JSON.stringify(pl[0].p2) === '[100,30]', 'payload: horizontal, typed 3, measured 25 mm, p1/p2');
  check(pl[1].type === 'diameter' && pl[1].value_typed === null && pl[1].value === null && pl[1].measured_mm === 20 && JSON.stringify(pl[1].center) === '[0,0]', 'payload: diameter without typed value, center');
  check(pl[2].type === 'angle' && pl[2].measured_deg === 90 && pl[2].measured_mm === null && JSON.stringify(pl[2].vertex) === '[0,0]' && pl[2].value === 45, 'payload: angle with vertex and measured degrees');
  const ex = N.dimExtent(dH), ys = ex.map(p => p[1]);
  check(Math.min(...ys) < -40 - 5, 'the dimension (with its value) is inside the 1:1 picture frame');

  console.log('8f. floating keyboard: stays on screen, usable size');
  let kc = N.kbClamp({ x: -50, y: 900, w: 100, h: 50 }, 390, 844);
  check(kc.x === 0 && kc.w === N.KB_MIN_W && kc.h === N.KB_MIN_H && kc.y === 844 - N.KB_MIN_H, 'dragged off the edge and too small: pulled back on screen at the minimum size');
  kc = N.kbClamp({ x: 100, y: 100, w: 2000, h: 2000 }, 1280, 800);
  check(kc.w === 1280 && kc.h === 800 && kc.x === 0 && kc.y === 0, 'bigger than the screen: fits the screen');
  kc = N.kbClamp({ x: 300, y: 200, w: 400, h: 300 }, 1280, 800);
  check(kc.x === 300 && kc.y === 200 && kc.w === 400 && kc.h === 300, 'a sensible place and size is kept');
  kc = N.kbClamp({}, 1280, 800);
  check(kc.w === N.KB_MIN_W && kc.x === 0, 'missing values (old saved data): safe defaults');

  console.log('8g. floating picture in picture: inside the work area, sensible size and shape');
  let pc = N.pipClamp({ x: 50, y: 40, w: 400, h: 260 }, 1280, 700);
  check(pc.x === 50 && pc.y === 40 && pc.w === 400 && pc.h === 260, 'a sensible place and size is kept');
  pc = N.pipClamp({ x: -80, y: 900, w: 20, h: 10 }, 1280, 700);
  check(pc.w === N.PIP_MIN_W && pc.h === N.PIP_MIN_H && pc.x === 0 && pc.y === 700 - N.PIP_MIN_H, 'dragged off the edge and too small: back inside at the minimum size');
  pc = N.pipClamp({ x: 0, y: 0, w: 5000, h: 5000 }, 1280, 700);
  check(pc.w === 1152 && pc.h === 630, 'bigger than the area: at most 90% of it (%s x %s)'.replace('%s', pc.w).replace('%s', pc.h));
  pc = N.pipClamp({ x: 1200, y: 650, w: 300, h: 200 }, 1280, 700);
  check(pc.x === 980 && pc.y === 500, 'past the right and bottom edges: pulled back so the whole window shows');
  pc = N.pipClamp({ x: 0, y: 0, w: 900, h: 120 }, 1280, 700);
  check(pc.w === 360 && pc.h === 120, 'too wide a sliver: width held to 3 x the height');
  pc = N.pipClamp({ x: 0, y: 0, w: 160, h: 600 }, 1280, 700);
  check(pc.w === 160 && pc.h === 400, 'too tall a sliver: height held to 2.5 x the width');
  pc = N.pipClamp({ x: 300, y: 300, w: 400, h: 300 }, 390, 300);
  check(pc.x + pc.w <= 390 && pc.y + pc.h <= 300 && pc.x >= 0 && pc.y >= 0, 'after a rotation to a small area: still fully inside');
  pc = N.pipClamp({}, 1280, 700);
  check(pc.w === N.PIP_MIN_W && pc.h === N.PIP_MIN_H && pc.x === 0 && pc.y === 0, 'missing values (old saved data): safe defaults');
  const ps = N.pipSize(100, 80, 120, 90);
  check(ps.w === N.PIP_MIN_W && ps.h === N.PIP_MIN_H, 'a tiny work area: the minimum size still wins');

  console.log('8h. holes (N-64): sizes, callouts, the request list');
  const h_hT = N.holeOk({ k: 't', s: 'M5', x: 10.4, y: 20, g: 'a', t: 1 });
  check(h_hT && N.holeDia(h_hT) === 4.2 && N.holeName(h_hT) === 'M5x0.8' && N.holeDepthText(h_hT) === 'THRU', 'tapped M5: 4.2 tap drill, M5x0.8, THRU by default');
  const h_hC = N.holeOk({ k: 'c', s: 'M6', d: '12', x: 0, y: 0 });
  check(N.holeDia(h_hC) === 6.6 && N.holeName(h_hC) === 'Ø6.6 CLEARANCE M6' && N.holeDepthText(h_hC) === 'x 12 DEEP', 'clearance M6: 6.6 normal fit, typed depth 12');
  const h_hW = N.holeOk({ k: 'w', s: '8', f: 's', x: 0, y: 0 }), h_hW2 = N.holeOk({ k: 'w', s: '8', x: 0, y: 0 });
  check(N.holeDia(h_hW) === 8 && /SLIP FIT/.test(N.holeName(h_hW)) && /PRESS FIT H7 REAMED/.test(N.holeName(h_hW2)), 'dowel 8: slip fit, or press fit H7 reamed by default');
  check(N.holeOk({ k: 't', s: 'M7', x: 0, y: 0 }) === null && N.holeOk({ k: 'w', s: 'M5', x: 0, y: 0 }) === null && N.holeOk({ k: 'q', s: 'M5', x: 0, y: 0 }) === null, 'unknown size or kind: refused');
  check(N.holeOk({ k: 't', s: 'M5', d: 'thru', x: 0, y: 0 }).d === '', 'typed "thru" = THRU');
  check(['M3', 'M4', 'M5', 'M6', 'M8', 'M10'].every(m => N.HOLE_TAP[m] && N.HOLE_CLEAR[m]) && N.HOLE_TAP.M10[0] === 1.5 && N.HOLE_TAP.M8[0] === 1.25, 'coarse pitches M3-M10');
  const h_grp = [0, 1, 2, 3].map(i => Object.assign(N.holeOk({ k: 't', s: 'M5', x: i * 40, y: 0, g: 'g1', t: i + 1 }), { id: 'h' + i }));
  h_grp.push(Object.assign(N.holeOk({ k: 'c', s: 'M4', x: 0, y: 80, g: 'h_g2', t: 9 }), { id: 'h9' }));
  let h_co = N.holeCallouts(h_grp);
  check(h_co.length === 2 && h_co[0].text === '4X M5x0.8 THRU' && h_co[1].text === 'Ø4.5 CLEARANCE M4 THRU', 'identical holes in one go: one callout with a count (' + h_co.map(c => c.text).join(' | ') + ')');
  const h_g2 = h_grp.slice(); h_g2[2] = Object.assign({}, h_g2[2], { s: 'M6' });
  check(N.holeCallouts(h_g2).map(c => c.text).join('|') === '3X M5x0.8 THRU|M6x1 THRU|Ø4.5 CLEARANCE M4 THRU', 'a group with one odd hole splits by what they are');
  const hpl = N.holesPayload(h_grp.concat([Object.assign(N.holeOk({ k: 'w', s: '6', f: 'p', d: '10', x: 400, y: 200, g: 'g3', t: 20 }), { id: 'hw' })]));
  check(hpl.length === 6 && hpl[0].type === 'tapped' && hpl[0].thread === 'M5x0.8' && hpl[0].depth === 'THRU' && hpl[0].fit === null && hpl[0].group === 'g1' && hpl[1].x_mm === 10, 'request list: tapped thread, THRU, group, x_mm = px / 4');
  check(hpl[5].type === 'dowel' && hpl[5].size === 'Ø6' && hpl[5].fit === 'press_h7_reamed' && hpl[5].depth === 10 && hpl[5].x_mm === 100 && hpl[5].y_mm === 50 && hpl[4].fit === 'normal', 'dowel: size, press fit, depth 10 as a number; clearance fit normal');
  check(N.holeHit(h_grp[1], [42, 3], 1) && !N.holeHit(h_grp[1], [70, 0], 1), 'tap near a hole hits it; elsewhere not');
  const h_ext = N.holeExtent(h_grp, 18);
  check(h_ext.length >= 10 && Math.max(...h_ext.map(p => p[0])) > 120, 'the 1:1 picture frame takes in the holes and the callouts');

  console.log('8h2. shapes (N-66), units (in | mm), hole depth in mm');
  const SR = N.shapeOk({ k: 'r', p: '100,100,280,180' }), SC = N.shapeOk({ k: 'c', p: [[400, 300], [440, 300]], c: 'r' }), SL = N.shapeOk({ k: 'l', p: [[0, 0], [30, 40]] });
  check(SR && SR.c === 'k' && SC.c === 'r' && near(N.shapeRadius(SC), 40) && N.shapeOk({ k: 'r', p: [[0, 0], [50, 0.5]] }) === null && N.shapeOk(null) === null, 'shapes read back; a flat rectangle is refused');
  check(JSON.stringify(N.shapePts(SR)) === '[[100,100],[280,100],[280,180],[100,180],[100,100]]' && N.shapePts(SC).length === 65, 'outline points: a closed rectangle, a 64-step circle');
  const ssp = N.shapeSnapPoints(SR).map(t => t.p.join(','));
  check(['100,100', '280,180', '190,100', '190,140'].every(x => ssp.includes(x)) && N.shapeSnapPoints(SC).some(t => t.k === 'center' && t.p[0] === 400) && N.shapeSnapPoints(SL).some(t => t.p.join() === '15,20'),
    'snap points: rectangle corners, edge middles and center; circle center; line middle');
  check(N.shapeHit(SR, [190, 103], 1) && !N.shapeHit(SR, [190, 140], 1) && N.shapeHit(SC, [400, 341], 1) && !N.shapeHit(SC, [400, 300], 1), 'a shape is touched on its outline, not inside');
  check(N.shapeText(SR, 'mm') === 'Rectangle 45 x 20 mm' && N.shapeText(SC, 'mm') === 'Circle \u00D820 mm' && N.shapeText(SL, 'mm') === 'Line 12.5 mm' && N.shapeText(SR, 'in') === 'Rectangle 1.772 x 0.787 in',
    'sizes for the status line, in mm or inches');
  check(JSON.stringify(N.gridSnap([101, 109], 20)) === '[100,100]' && N.shapeGridStep(1) === 20 && N.shapeGridStep(4) === 4, 'grid snap: 5 mm, 1 mm when zoomed past 3x');
  check(near(N.shapeGridStep(1, 'in'), 12.7) && near(N.shapeGridStep(4, 'in'), 6.35) && N.shapeGridStep(1, 'mm') === 20 && N.shapeGridStep(4, 'mm') === 4,
    'inch mode: shapes snap to 1/8 in (12.7 px), 1/16 in zoomed in; mm mode unchanged');
  { const g = N.gridSpec('in'), m = N.gridSpec('mm');
    check(near(g.sq, 6.35) && g.major === 4 && g.name === '1/4 in' && m.sq === 10 && m.major === 5 && m.name === '10 mm', 'grid: 1/4 in squares, heavy every 1 in; mm: 10 mm squares, heavy every 5'); }
  { const q = N.gridSnap([140, 37], N.shapeGridStep(1, 'in'));
    check(near(q[0] / 12.7, Math.round(q[0] / 12.7)) && near(q[1] / 12.7, Math.round(q[1] / 12.7)) && near(q[0], 139.7), 'inch snap lands on 1/8 in: ' + JSON.stringify(q)); }
  check(N.packFine([[139.7, 38.1], [12, 6.35]]) === '139.7,38.1,12,6.35' && N.packFine([[100, 200]]) === N.packPts([[100, 200]]),
    'shape/dim points keep 0.01 px (whole px pack the same as before)');
  check(JSON.stringify(N.snapTo([14, 1], [], 20, 12.7).p) === '[12.7,0]' && JSON.stringify(N.snapTo([38, 2], [], 20).p) === '[40,0]', 'snapTo: grid step argument (default 10 mm)');
  const SP = N.shapesPayload([Object.assign({}, SC, { id: 'a', t: 2 }), Object.assign(N.shapeOk({ k: 'r', p: [[280, 180], [100, 100]] }), { id: 'b', t: 1 }), Object.assign({}, SL, { id: 'c', t: 3 })], 'in');
  check(SP[0].type === 'rect' && SP[0].x_mm === 25 && SP[0].y_mm === 25 && SP[0].w_mm === 45 && SP[0].h_mm === 20 && JSON.stringify(SP[0].p1) === '[100,100]' && SP[0].shown_unit === 'in',
    'payload: a rectangle drawn either way round is x, y (top left), w, h in mm');
  check(SP[1].type === 'circle' && SP[1].cx_mm === 100 && SP[1].d_mm === 20 && SP[1].color === 'red' && SP[2].type === 'line' && SP[2].length_mm === 12.5 && SP[2].x2_mm === 7.5, 'payload: circle center and diameter, line ends and length (mm)');
  check(N.parseLength('2', 'in').mm === 50.8 && N.parseLength('25.4mm', 'in').mm === 25.4 && N.parseLength('1"', 'mm').unit === 'in' && N.parseLength('3 in', 'mm').mm === 76.2 && isNaN(N.parseLength('abc', 'mm').mm),
    'typed lengths: no unit = the toggle\'s unit; a typed mm or " wins');
  check(N.toUnit(25.4, 'in') === 1 && N.fromUnit(0.25, 'in') === 6.35 && N.fmtLen(45, 'in') === '1.772' && N.fmtLen(45, 'mm') === '45' && N.cleanUnit('x') === 'mm', 'conversions and short text');
  const dmm = { k: 'h', p: [[0, 0], [180, 0]], q: [90, -40], v: '' }, din = Object.assign({}, dmm, { v: '2', u: 'in' });
  check(N.dimText(dmm).text === '45' && N.dimText(dmm, 'in').text === '1.772"' && N.dimText(din, 'in').text === '2"' && N.dimText(din, 'mm').text === '50.8'
    && N.dimText({ k: 'd', p: [[0, 0], [40, 0]], q: [80, 0], v: '0.5', u: 'in' }, 'mm').text === '\u00D812.7' && N.dimText({ k: 'g', p: [[0, 0], [40, 0], [0, 40]], q: [20, 20], v: '' }, 'in').text === '90\u00b0',
    'dims show in the toggle\'s unit (typed ones converted); angles stay degrees');
  check(N.dimText({ k: 'h', p: [[0, 0], [180, 0]], q: [90, -40], v: '25 \u00b10.1' }, 'in').text === '25 \u00b10.1' && N.dimText({ k: 'h', p: [[0, 0], [180, 0]], q: [90, -40], v: '2X 5' }, 'in').text === '2X 5'
    && N.dimText({ k: 'd', p: [[0, 0], [40, 0]], q: [80, 0], v: 'M6' }, 'in').text === '\u00D8M6' && N.dimText({ k: 'r', p: [[0, 0], [40, 0]], q: [80, 0], v: 'R5' }, 'in').text === 'R0.197"'
    && N.plainLength('12.5 mm') && N.plainLength('R5') && !N.plainLength('25 \u00b10.1') && !N.plainLength('2X 5'),
    'typed notes ("25 \u00b10.1", "2X 5", "M6") are shown as typed in either unit; only a plain length (R5 too) converts');
  const dpl = N.dimsPayload([Object.assign({ id: 'x', t: 1 }, din), Object.assign({ id: 'y', t: 2 }, dmm, { v: '45' })]);
  check(dpl[0].value === 2 && dpl[0].unit === 'in' && dpl[0].value_mm === 50.8 && dpl[1].unit === 'mm' && dpl[1].value_mm === 45, 'dims payload: value + unit + value_mm');
  check(N.holeDepthMM('12') === 12 && N.holeDepthMM('12mm') === 12 && N.holeDepthMM('0.5"') === 12.7 && N.holeDepthMM('deep') === null, 'hole depth: a bare number is mm; 0.5" is 12.7 mm');
  check(N.holeDepthClean('12 mm') === '12' && N.holeDepthClean('THRU') === '' && N.holeDepthClean('0.5"') === '0.5"', 'hole depth kept: "12 mm" -> "12" (same callout as 12), THRU -> empty');
  const hdp = N.holesPayload([Object.assign(N.holeOk({ k: 'w', s: '6', d: '0.5"', x: 0, y: 0, g: 'a' }), { id: 'h' })]);
  check(hdp[0].depth === 12.7 && hdp[0].depth_mm === 12.7 && hdp[0].depth_typed === '0.5"' && hdp[0].dia_mm === 6, 'hole payload: depth in mm (from inches too), sizes metric');

  check(N.backLabel('PNCV - block 2 x 2 x 1', 'PNCV') === 'Back to PNCV - block 2 x 2 x 1' && N.backLabel('Spacer', 'ABCD') === 'Back to Spacer (ABCD)' && N.backLabel('', 'ABCD') === 'Back to room ABCD',
    'Back to: no second code when the name starts with it');
  console.log('8i. remember my view (N-63): small prefs the database accepts');
  const vwp = N.viewPrefs({ room: 'ABCD', cam: { p: [12.345, -60.06, 80], t: [1, 2, 3.04] }, split: 42.26, pip: { on: true, big: 'right', box: { x: 10.4, y: 20, w: 300, h: 200 } },
    kb: { float: true, x: 5, y: 6, w: 420, h: 360 }, chat: false, ftree: true });
  check(vwp.room === 'ABCD' && vwp.cam === '12.3,-60.1,80,1,2,3' && vwp.split === 42.3 && vwp.pip === '1,R,10,20,300,200' && vwp.kb === '1,5,6,420,360' && vwp.chat === false && vwp.ftree === true, 'packed: ' + JSON.stringify(vwp));
  check(N.prefsOk(vwp) && Object.keys(vwp).every(k => N.PREF_KEY_RE.test(k)), 'every key and value fits the rule (keys A-Z 0-9 _, text <= 200)');
  const p_big = N.viewPrefs({ cam: { p: [123456.78, -123456.78, 123456.78], t: [123456.78, -123456.78, 123456.78] }, pip: { on: true, big: 'left', box: { x: 99999, y: 99999, w: 99999, h: 99999 } } });
  check(N.prefsOk(p_big) && p_big.cam.length <= 200, 'even huge numbers stay under 200 characters');
  check(!N.prefsOk({ 'bad-key': 1 }) && !N.prefsOk({ x: 'y'.repeat(201) }) && !N.prefsOk({ x: { a: 1 } }), 'prefsOk refuses a bad key, long text, an object');
  const p_rp = N.readPrefs(vwp);
  check(p_rp.room === 'ABCD' && p_rp.cam.p[0] === 12.3 && p_rp.cam.t[2] === 3 && p_rp.split === 42.3 && p_rp.pip.on && p_rp.pip.big === 'right' && p_rp.pip.box.w === 300 && p_rp.kb.float && p_rp.kb.w === 420 && p_rp.chat === false && p_rp.ftree === true, 'read back the same view');
  const rdk = N.readPrefs({ pip: '0,L' });
  check(rdk.pip && !rdk.pip.on && rdk.pip.box === null && rdk.room === null && rdk.cam === null, 'docked PiP, nothing else saved: the rest stays null');
  const p_junk = N.readPrefs({ room: 'abc', cam: '1,2,x,4,5,6', split: 99, pip: '2,Q', kb: '1,2', chat: 'yes' });
  check(Object.keys(p_junk).every(k => p_junk[k] === null), 'odd saved values are ignored');
  check(Object.keys(N.readPrefs(null)).every(k => N.readPrefs(null)[k] === null), 'no prefs at all: nothing restored');
  const pu = N.viewPrefs({ unit: 'in', snap: false });
  check(pu.unit === 'in' && pu.snap === false && N.prefsOk(pu) && N.readPrefs(pu).unit === 'in' && N.readPrefs(pu).snap === false && N.readPrefs({ unit: 'cm', snap: 'x' }).unit === null,
    'the in | mm toggle and Snap / Freeform are saved as prefs (unit "in" | "mm", snap true/false); odd values ignored');
  const pe = N.viewPrefs({ edges: false });
  check(pe.edges === false && N.prefsOk(pe) && N.readPrefs(pe).edges === false && N.readPrefs({ edges: true }).edges === true && N.readPrefs({ edges: 'off' }).edges === null && N.readPrefs(null).edges === null,
    'View > Edge lines is saved as a pref (edges true/false); odd values ignored');

  console.log('8e. dimensions in the shared room');
  const f = new N.FakeStore();
  const fa = await N.openRoom(f.client(), { mode: 'start', me: { id: 'dA', name: 'Ann' }, TS: N.FAKE_TS });
  const fb = await N.openRoom(f.client(), { mode: 'join', code: fa.code, me: { id: 'dB', name: 'Ben' }, TS: N.FAKE_TS });
  fa.addStroke([[0, 0], [100, 0], [100, 100]], 'k');
  const did = fa.addDim({ k: 'h', p: [[0, 0], [100.004, 0]], q: [50, -40], z: 22.6 });
  check(did && fb.dimList().length === 1 && fb.dimList()[0].k === 'h' && fb.dimList()[0].p[1][0] === 100 && fb.dimList()[0].z === 23, 'a new dim reaches the other device (kept to 0.01 px)');
  const raw = f.get('napkin/rooms/' + fa.code + '/dm/' + did);
  check(raw.p === '0,0,100,0' && raw.q === '50,-40' && !('v' in raw), 'stored small: k, p and q as text, no value until typed');
  let derr = null; try { fb.addDim({ k: 'v', p: [[0, 0], [0, 50]], q: [10, 25] }); } catch (x) { derr = x.message; }
  check(derr === 'nopen', 'without the pen no dims can be added');
  derr = null; try { fb.setDimValue(did, '9'); } catch (x) { derr = x.message; }
  check(derr === 'nopen', 'without the pen a value cannot be typed');
  fa.setDimValue(did, ' 3 ');
  check(fb.dims[did].v === '3' && N.dimText(fb.dims[did]).text === '3', 'typed value 3 reaches the other device');
  fa.moveDim(did, [50, -80]);
  check(fb.dims[did].q[1] === -80 && fb.dims[did].p[0][0] === 0, 'moving a dim moves where it sits; its points stay');
  fa.setDimValue(did, '');
  check(fb.dims[did].v === '' && !('v' in f.get('napkin/rooms/' + fa.code + '/dm/' + did)), 'clearing the value goes back to the measured size');
  check(fa.addDim({ k: 'g', p: [[0, 0], [1, 1]], q: [0, 0] }) === null, 'an angle needs 3 points');
  f.client().ref('napkin/rooms/' + fa.code + '/dm/junk').set({ k: 'zz', p: '1,2', q: '3,4' });
  check(!fb.dims.junk, 'a bad dim record is ignored');
  const g2 = fa.addDim({ k: 'g', p: [[0, 0], [100, 0], [0, -100]], q: [40, -40], z: 20, v: '90' });
  check(fb.dims[g2] && fb.dims[g2].v === '90' && fb.dims[g2].p.length === 3, 'an angle dim with a value syncs');
  fa.erase([], [], 's', [g2]);
  check(!fb.dims[g2] && fb.dims[did], 'the eraser removes a whole dim (just that one)');
  check(fa.erase([], [], 'f', [did]) === 0 && fb.dims[did], 'erasing on the frozen still does not touch the sketch dims');
  await tick();
  const d3 = fa.addDim({ k: 'v', p: [[100, 0], [100, 100]], q: [140, 50], z: 20 });
  fa.undo('s');
  check(!fb.dims[d3] && fb.dims[did] && fb.strokeList().length === 1, 'Undo removes the newest dim first');
  const nreq = await fa.makeIt3D({ png: 'data:image/png;base64,xx', px_per_mm: 4, depth: 5, strokes: [[[0, 0], [100, 0]]], labels: [], raw_spec: {}, dims: N.dimsPayload(fa.dimList()) });
  const jr = JSON.parse(f.get('napkin/rooms/' + fa.code + '/req/' + nreq).j);
  check(Array.isArray(jr.dims) && jr.dims.length === 1 && jr.dims[0].type === 'horizontal' && jr.dims[0].measured_mm === 25, 'Make it 3D request carries the dims');
  const nreq2 = await fa.makeIt3D({ type: 'markup', png: 'data:image/png;base64,xx', image_w: 10, image_h: 10, strokes: [], labels: [], dims: [{ type: 'x' }] });
  check(!('dims' in JSON.parse(f.get('napkin/rooms/' + fa.code + '/req/' + nreq2).j)), 'marks on a frozen still: no dims in the request');
  const nreq3 = await fa.makeIt3D({ type: 'markup', over: 'drawing', png: 'data:image/png;base64,xx', image_w: 10, image_h: 10, strokes: [], labels: [], dims: N.dimsPayload(fa.dimList()) });
  check(JSON.parse(f.get('napkin/rooms/' + fa.code + '/req/' + nreq3).j).dims.length === 1, 'marks over a drawing: dims in the request');
  fa.clear('f');
  check(fb.dims[did], 'clearing the still keeps the sketch dims');
  fa.clear('s');
  check(!fb.dimList().length && !fb.strokeList().length, 'Clear (sketch) removes the dims too');
  fa.addDim({ k: 'h', p: [[0, 0], [40, 0]], q: [20, -40] });
  await fa.startOver();
  check(!fb.dimList().length && !f.get('napkin/rooms/' + fa.code + '/dm'), 'Start over removes every dim for everyone');
  console.log('8j. holes and label edits in the shared room');
  const hid = fa.addHole({ k: 't', s: 'M5', f: 'p', d: '', x: 40.004, y: 80, g: 'G1' });
  fa.addHole({ k: 't', s: 'M5', d: '', x: 80, y: 80, g: 'G1' });
  check(hid && fb.holeList().length === 2 && fb.holes[hid].x === 40 && fb.holes[hid].s === 'M5', 'new holes reach the other device (kept to 0.01 px)');
  const hraw = f.get('napkin/rooms/' + fa.code + '/ho/' + hid);
  check(hraw.k === 't' && hraw.g === 'G1' && !('d' in hraw) && !('f' in hraw), 'stored small: no depth (THRU) and no fit for a tapped hole');
  check(N.holeCallouts(fb.holeList())[0].text === '2X M5x0.8 THRU', 'the other device shows one callout: 2X');
  let herr = null; try { fb.addHole({ k: 't', s: 'M5', x: 0, y: 0, g: 'x' }); } catch (x) { herr = x.message; }
  check(herr === 'nopen', 'without the pen no holes can be added');
  check(fa.addHole({ k: 't', s: 'M9', x: 0, y: 0 }) === null, 'a size that is not offered is refused');
  fa.setHoleGroup('G1', { k: 'w', s: '6', f: 's', d: '8' });
  check(fb.holeList().every(h => h.k === 'w' && h.s === '6' && h.f === 's' && h.d === '8') && N.holeCallouts(fb.holeList())[0].text === '2X Ø6 DOWEL SLIP FIT x 8 DEEP', 'changing the group changes every hole in it');
  fa.moveHole(hid, 44, 90);
  check(fb.holes[hid].x === 44 && fb.holes[hid].y === 90, 'a moved hole moves for everyone');
  const nhq = await fa.makeIt3D({ png: 'data:image/png;base64,xx', px_per_mm: 4, depth: 5, strokes: [], labels: [], raw_spec: {}, holes: N.holesPayload(fa.holeList()) });
  const jh = JSON.parse(f.get('napkin/rooms/' + fa.code + '/req/' + nhq).j);
  check(jh.holes.length === 2 && jh.holes[0].type === 'dowel' && jh.holes[0].depth === 8 && jh.holes[0].group === 'G1', 'Make it 3D request carries the holes');
  const nhq2 = await fa.makeIt3D({ type: 'markup', over: 'drawing', png: 'data:image/png;base64,xx', image_w: 10, image_h: 10, strokes: [], labels: [], holes: N.holesPayload(fa.holeList()) });
  const nhq3 = await fa.makeIt3D({ type: 'markup', png: 'data:image/png;base64,xx', image_w: 10, image_h: 10, strokes: [], labels: [], holes: N.holesPayload(fa.holeList()) });
  check(JSON.parse(f.get('napkin/rooms/' + fa.code + '/req/' + nhq2).j).holes.length === 2 && !('holes' in JSON.parse(f.get('napkin/rooms/' + fa.code + '/req/' + nhq3).j)), 'marks over a drawing carry holes; marks on a frozen still do not');
  fa.erase([], [], 's', [], [hid]);
  check(fb.holeList().length === 1, 'the eraser removes one hole');
  fa.undo('s');
  check(fb.holeList().length === 2, 'Undo brings the erased hole back');
  fa.addHole({ k: 'c', s: 'M3', x: 0, y: 0, g: 'G2' });
  fa.clear('s');
  check(fb.holeList().length === 0, 'Clear removes the holes too');
  fa.addHole({ k: 'c', s: 'M3', x: 0, y: 0, g: 'G2' });
  await fa.startOver();
  check(fb.holeList().length === 0, 'Start over removes the holes too');
  const lid = fa.addLabel('BOLT', 10, 10, 24, 'k', 's');
  fa.setLabelText(lid, 'BOLT M6', 's');
  check(fb.labels[lid].text === 'BOLT M6', 'a label changed in place reaches the other device');
  herr = null; try { fb.setLabelText(lid, 'X', 's'); } catch (x) { herr = x.message; }
  check(herr === 'nopen' && fb.labels[lid].text === 'BOLT M6', 'without the pen a label cannot be changed');
  fa.setLabelText(lid, '   ', 's');
  check(!fb.labels[lid], 'emptied: the label is removed');

  console.log('8k. basic shapes (N-66) in the shared room');
  const shr = fa.addShape({ k: 'r', p: [[100.4, 100], [280, 180]], c: 'k' });
  const shc = fa.addShape({ k: 'c', p: [[400, 300], [440, 300]], c: 'r' });
  const shl = fa.addShape({ k: 'l', p: [[280, 180], [400, 260]] });
  check(shr && shc && shl && fb.shapeList().length === 3 && fb.shapes[shr].k === 'r' && fb.shapes[shr].p[0][0] === 100.4, 'shapes reach the other device (to a thousandth of a px, so tangent arcs stay tangent)');
  fa.moveShape(shr, [[100, 100], [280, 180]]);
  const shraw = f.get('napkin/rooms/' + fa.code + '/sh/' + shc);
  check(shraw.k === 'c' && shraw.p === '400,300,440,300' && shraw.c === 'r' && !('c' in f.get('napkin/rooms/' + fa.code + '/sh/' + shr)), 'stored small: kind, 2 points as text, red only when red');
  herr = null; try { fb.addShape({ k: 'l', p: [[0, 0], [40, 0]] }); } catch (x) { herr = x.message; }
  check(herr === 'nopen', 'without the pen no shapes can be added');
  check(fa.addShape({ k: 'r', p: [[0, 0], [40, 0]] }) === null && fa.addShape({ k: 'Z', p: [[0, 0], [40, 40]] }) === null && fa.addShape({ k: 'l', p: [[5, 5], [5, 5]] }) === null,
    'a flat rectangle, an unknown kind or a zero-length line is refused');
  fa.moveShape(shr, N.shapeMove(fb.shapes[shr], 20, 0));
  check(JSON.stringify(fb.shapes[shr].p) === '[[120,100],[300,180]]', 'a moved shape moves for everyone');
  const nsq = await fa.makeIt3D({ png: 'data:image/png;base64,xx', px_per_mm: 4, depth: 5, strokes: [], labels: [], raw_spec: {}, shapes: N.shapesPayload(fa.shapeList(), 'in'), unit: 'in' });
  const js = JSON.parse(f.get('napkin/rooms/' + fa.code + '/req/' + nsq).j);
  check(js.shapes.length === 3 && js.shapes[0].type === 'rect' && js.shapes[0].w_mm === 45 && js.unit === 'in', 'Make it 3D request carries the shapes and the sender\'s unit');
  const nsq2 = await fa.makeIt3D({ type: 'markup', over: 'drawing', png: 'data:image/png;base64,xx', image_w: 10, image_h: 10, strokes: [], labels: [], shapes: N.shapesPayload(fa.shapeList()) });
  const nsq3 = await fa.makeIt3D({ type: 'markup', png: 'data:image/png;base64,xx', image_w: 10, image_h: 10, strokes: [], labels: [], shapes: N.shapesPayload(fa.shapeList()) });
  check(JSON.parse(f.get('napkin/rooms/' + fa.code + '/req/' + nsq2).j).shapes.length === 3 && !('shapes' in JSON.parse(f.get('napkin/rooms/' + fa.code + '/req/' + nsq3).j)), 'marks over a drawing carry shapes; marks on a frozen still do not');
  fa.erase([], [], 's', [], [], [shl]);
  check(fb.shapeList().length === 2, 'the eraser removes a shape');
  fa.undo('s');
  check(fb.shapeList().length === 3 && fb.shapes[shl], 'Undo brings the erased shape back');
  fa.clear('s');
  check(fb.shapeList().length === 0, 'Clear removes the shapes too');
  fa.addShape({ k: 'c', p: [[0, 0], [40, 0]] });
  await fa.startOver();
  check(fb.shapeList().length === 0, 'Start over removes the shapes too');
  // dims typed in inches keep their unit
  const duid = fa.addDim({ k: 'h', p: [[0, 0], [200, 0]], q: [100, -40], z: 20 });
  fa.setDimValue(duid, '2', 'in');
  check(fb.dims[duid].v === '2' && fb.dims[duid].u === 'in' && f.get('napkin/rooms/' + fa.code + '/dm/' + duid).u === 'in', 'a dim typed in inches is kept with u = in');
  fa.setDimValue(duid, '50', 'mm');
  check(fb.dims[duid].u === 'mm' && !('u' in f.get('napkin/rooms/' + fa.code + '/dm/' + duid)), 'typed again in mm: u goes (mm is the default)');
  const nfr = await fa.featureRequest('edit', { feature: { id: 'f4', name: 'Fillet1', type: 'fillet', params: { radius: 2 } }, changes: { radius: { old: 2, new: 2.54, entered: { value: 0.1, unit: 'in' } } }, text: '', unit: 'in' });
  const jf = JSON.parse(f.get('napkin/rooms/' + fa.code + '/req/' + nfr).j);
  check(jf.unit === 'in' && jf.changes.radius.new === 2.54 && jf.changes.radius.entered.unit === 'in', 'a feature edit carries mm values plus what was entered (value + unit)');
  fa.setDepth(6.35);
  check(fb.depth === 6.35, 'thickness keeps 0.01 mm (0.25 in = 6.35 mm)');
  await fa.leave(); await fb.leave();

  console.log('8l. Redo: puts back what Undo took, in order, for every kind; a new change or losing the pen empties it');
  {
    const rs = new N.FakeStore(), RA = rs.client(), RB = rs.client(), RP = 'napkin/rooms/';
    const ev = [];
    const xa = await N.openRoom(RA, { mode: 'start', me: { id: 'rA', name: 'Ann' }, TS: N.FAKE_TS, onChange: k => ev.push(k) });
    const xb = await N.openRoom(RB, { mode: 'join', code: xa.code, me: { id: 'rB', name: 'Ben' }, TS: N.FAKE_TS });
    const G = (p, id) => rs.get(RP + xa.code + '/' + p + '/' + id);
    check(!xa.canRedo('s') && xa.redo('s') === false, 'nothing undone: nothing to redo');
    const ids = {};
    ids.s = xa.addStroke(sq(0, 0, 80), 'r'); await tick();
    ids.l = xa.addLabel('Ø6', 10, 20, 24, 'r'); await tick();
    ids.dm = xa.addDim({ k: 'h', p: [[0, 0], [80, 0]], q: [40, -30], z: 20 }); await tick();
    ids.ho = xa.addHole({ k: 'w', s: '6', f: 's', d: '12', x: 40, y: 40, g: 'g1' }); await tick();
    ids.sh = xa.addShape({ k: 'c', p: [[200, 200], [240, 200]], c: 'r' }); await tick();
    // the typed value is a step of its own: Undo takes it first
    xa.setDimValue(ids.dm, '1', 'in'); xa.undo('s');
    check(xb.dims[ids.dm] && xb.dims[ids.dm].v === '' && xa.canRedo('s'), 'Undo of a typed value leaves the dimension'); xa.redo('s');
    check(xb.dims[ids.dm].v === '1' && xb.dims[ids.dm].u === 'in', 'Redo types it again');
    const order = ['s', 'l', 'dm', 'ho', 'sh'];
    const before = {}; order.forEach(k => { before[k] = JSON.stringify(G(k, ids[k])); });
    for (let i = 0; i < 6; i++) xa.undo('s');
    check(order.every(k => G(k, ids[k]) === null || G(k, ids[k]) === undefined) && !xb.strokeList().length && !xb.shapeList().length, 'Undo x6 takes a stroke, label, dim, hole and shape away for everyone');
    check(xa.canRedo('s') && ev.includes('redo'), 'Redo is now possible (the page heard "redo")');
    let rerr = null; try { xb.redo('s'); } catch (x) { rerr = x.message; }
    check(rerr === 'nopen' && !xb.canRedo('s'), 'without the pen there is no Redo');
    xa.redo('s');
    check(G('s', ids.s) && !G('l', ids.l) && xb.strokes[ids.s], 'Redo puts back the oldest undone first (the stroke), for everyone');
    for (let i = 0; i < 5; i++) xa.redo('s');
    check(order.every(k => JSON.stringify(G(k, ids[k])) === before[k]), 'Redo x6 puts back every kind exactly as stored (same id, t, color, typed inch value, fit, depth, group)');
    check(xb.labels[ids.l].c === 'r' && xb.dims[ids.dm].u === 'in' && xb.holes[ids.ho].d === '12' && xb.holes[ids.ho].g === 'g1' && xb.shapes[ids.sh].c === 'r', 'the other device reads them back the same');
    check(!xa.canRedo('s') && xa.redo('s') === false, 'all redone: Redo is empty again');
    xa.undo('s'); xa.undo('s');
    check(!G('sh', ids.sh) && G('ho', ids.ho), 'Undo after Redo takes the same newest item (the shape) again');
    xa.undo('s'); xa.redo('s');
    check(G('ho', ids.ho) && !G('sh', ids.sh) && xa.canRedo('s'), 'undo 2, redo 1: the hole is back, the shape still waits');
    xa.addStroke(sq(300, 0, 40));
    check(!xa.canRedo('s') && xa.redo('s') === false && !G('sh', ids.sh), 'a new line empties Redo (the shape stays gone)');
    xa.undo('s'); check(xa.canRedo('s'), 'undo the new line: Redo has it');
    xa.moveStroke(ids.s, sq(10, 10, 80));
    check(!xa.canRedo('s'), 'a move empties Redo too');
    xa.undo('s'); xa.setDepth(7);
    check(xa.canRedo('s'), 'the thickness is not a drawing change: Redo stays');
    xa.addStroke([[5, 5]]); xa.addLabel('   ', 0, 0, 24); xa.erase([], [], 's'); xa.setDimValue('gone', '5'); xa.moveStroke('gone', [[0, 0], [9, 9]]);
    xa.addShape({ k: 'l', p: [[5, 5], [5, 5]] }); xa.addHole({ k: 'x' }); xa.setHoleGroup('nogroup', { k: 't', s: 'M5' });
    check(xa.canRedo('s'), 'a stray tap, an empty erase or an edit of something gone writes nothing: Redo stays');
    xa.erase([], [ids.l], 's');
    check(!xa.canRedo('s'), 'an erase empties Redo');
    xa.undo('s'); xa.passPen('rB');
    check(!xa.canRedo('s') && !xb.canRedo('s'), 'passing the pen empties Redo (nobody can redo it)');
    xb.passPen('rA');
    check(xa.canDraw() && !xa.canRedo('s'), 'the pen back: still nothing to redo');
    await xa.freeze('data:image/jpeg;base64,FFFF', 800, 600);
    const fsid = xa.addStroke([[10, 10], [200, 10], [200, 150]], 'r', 'f'); await tick();
    const flid = xa.addLabel('5 mm', 100, 100, 24, 'r', 'f');
    const fbefore = JSON.stringify(G('fl', flid));
    xa.undo('f');
    check(!G('fl', flid) && xa.canRedo('f') && !xa.canRedo('s'), 'on the still: Undo takes the label; Redo is for the still only');
    xa.redo('f');
    check(JSON.stringify(G('fl', flid)) === fbefore && G('fs', fsid) && xb.fLabels[flid], 'Redo on the still puts the label back for everyone');
    xa.undo('f'); await xa.unfreeze();
    check(!xa.canRedo('f') && !xa.canRedo('s'), 'closing the still empties Redo');
    xa.addStroke(sq(0, 0, 40)); xa.undo('s'); xa.clear('s');
    check(!xa.canRedo('s'), 'Clear empties Redo');
    xa.addStroke(sq(0, 0, 40)); xa.undo('s'); await xa.startOver();
    check(!xa.canRedo('s'), 'Start over empties Redo');
    await xa.leave(); await xb.leave();
  }

  { console.log('10. my record and history (after Google sign-in)');
  check(N.personName('  Pat   Lee ') === 'Pat Lee' && N.personName('') === 'Guest' && N.personName('The CLAUDE bot') === 'Guest' && N.personName('x'.repeat(40)).length === 20, 'shown name: the Google name, max 20; blank or "Claude" = Guest');
  check(!N.signIn && !N.hashPin && !N.validPin, 'the name + PIN sign-in is gone');
  const us = new N.FakeStore(), ua = us.client(), ub = us.client();
  const gp = { uid: 'uPat', email: 'Pat.Lee@Example.com', name: 'Pat Lee' };
  const s1 = await N.openPerson(ua, gp), rec1 = us.get('napkin/people/uPat');
  check(s1.created && s1.key === 'uPat' && rec1.name === 'Pat Lee' && rec1.em === 'pat.lee@example.com' && Object.keys(rec1).sort().join() === 'created,em,name', 'first time: a record under the uid with email (lower case), name, created; no PIN, no hash');
  const s2 = await N.openPerson(ub, Object.assign({}, gp, { name: 'Pat L' }));
  check(!s2.created && us.get('napkin/people/uPat/name') === 'Pat L' && us.get('napkin/people/uPat/created') === rec1.created, 'next time (other device, new Google name): the same record, the name follows');
  await N.openPerson(ub, gp);
  let err = null;
  // shared history: two signed-in people in one room
  const pat = { key: 'uPat', name: 'Pat Lee' };
  const s3 = await N.openPerson(ub, { uid: 'uSam', email: 'sam@example.com', name: 'Sam Ray' });
  const sam = { key: s3.key, name: s3.name };
  const ra = await N.openRoom(ua, { mode: 'start', me: { id: 'u1', name: 'Pat Lee', uid: 'uPat' }, TS: N.FAKE_TS });
  check(us.get('napkin/rooms/' + ra.code + '/owner') === 'uPat' && us.get('napkin/rooms/' + ra.code + '/p/u1/u') === 'uPat', 'the room records who made it, and the uid of who is here');
  await N.noteRoom(ua, pat, ra.code, '', N.FAKE_TS);
  const rb = await N.openRoom(ub, { mode: 'join', code: ra.code, me: { id: 'u2', name: 'Sam Ray', uid: 'uSam' }, TS: N.FAKE_TS });
  await N.noteRoom(ub, sam, rb.code, '', N.FAKE_TS);
  check(us.get('napkin/people/uPat/rooms/' + ra.code + '/last') > 0 && us.get('napkin/people/uSam/rooms/' + ra.code + '/last') > 0, 'each person gets the room in their own history');
  const mb = us.get('napkin/rooms/' + ra.code + '/mb') || {};
  check(mb.uPat && mb.uPat.n === 'Pat Lee' && mb.uSam && mb.uSam.n === 'Sam Ray', 'the room keeps a member list of both');
  const qn = await rb.featureRequest('ask', { feature: null, text: 'Thicker?' }), qr = us.get('napkin/rooms/' + ra.code + '/req/' + qn), st = us.get('napkin/last/uSam');
  check(qr.uid === 'uSam' && st.r === ra.code + '/' + qn && us.get('napkin/rooms/' + ra.code + '/chat/' + st.c).uid === 'uSam', 'a request carries the uid, and the sender\'s stamp names that request and chat line');
  err = null; try { await ra.makeIt3D({ png: 'x', px_per_mm: 4, depth: 1, strokes: ['y'.repeat(N.REQ_JSON_MAX)], labels: [] }); } catch (e) { err = e.message; }
  check(err === 'toobig', 'a request over the rules\' limit is stopped in the page');
  await ua.ref('napkin/rooms/' + ra.code + '/model').set({ name: 'hinge bracket', note: '', parts: [{ circle: { cx: 0, cy: 0, r: 5 }, depth: 2 }] });
  await N.notePartName(ua, pat, ra.code, 'hinge bracket');
  check(us.get('napkin/people/uPat/rooms/' + ra.code + '/name') === 'hinge bracket', 'a named model updates the part name in history');
  await rb.leave(); await ra.leave();
  check(us.get('napkin/rooms/' + ra.code + '/mb/uSam'), 'leaving keeps the member list');
  await N.noteRoom(ua, pat, 'TESTOLD1', 'old part', 1000);
  const recP = (await N.loadUser(ua, 'uPat'));
  const hist = await N.loadHistory(ub, recP.rooms);
  const hr = hist.find(r => r.code === ra.code);
  check(hist.length === 2 && hist[0].code === ra.code && hr.name === 'hinge bracket' && hr.people.join(',') === 'Pat Lee,Sam Ray', 'history: newest first, model name, people from the member list');
  const samHist = await N.loadHistory(ub, (await N.loadUser(ub, 'uSam')).rooms);
  check(samHist.length === 1 && samHist[0].name === 'hinge bracket', 'the other person sees the same part (and its name) in their history');
  check(N.searchHistory(hist, 'hinge').length === 1 && N.searchHistory(hist, ra.code.toLowerCase()).length === 1 && N.searchHistory(hist, 'sam').length === 1
    && N.searchHistory(hist, '1970-01-01').length === N.searchHistory(hist, '1970').length && N.searchHistory(hist, 'old part').length === 1 && N.searchHistory(hist, 'zzz').length === 0 && N.searchHistory(hist, '').length === 2,
    'search by part name, code, people, date; every word must match');
  check(N.searchHistory([{ code: 'ABCD', name: '', last: new Date(2026, 11, 17, 9).getTime(), people: [] }], 'dec 17').length === 1, 'search by "Dec 17" style date');
  const many = {}; for (let i = 0; i < 8; i++) many['TESTR' + i] = { last: 1000 + i, name: 'p' + i };
  const rec6 = N.recentRooms(many);
  check(rec6.length === 6 && rec6[0].code === 'TESTR7' && rec6[5].code === 'TESTR2', 'Recent: the 6 newest');
  check(N.extraRooms(many, 5).join(',') === 'TESTR2,TESTR1,TESTR0', 'past the cap, the oldest are dropped');
  check(N.roomList({ bad: { last: 5 }, ABCD: { last: 1 } }).length === 1, 'odd keys in the record are ignored');
  // not on the list: the rules refuse everything
  const ds = new N.FakeStore(); ds.deny = ['napkin']; const dc = ds.client();
  err = null; try { await N.openPerson(dc, gp); } catch (e) { err = e; }
  check(err && N.isDenied(err), 'not on the list: opening my record rejects with a permission error');
  err = null; try { await N.openRoom(dc, { mode: 'start', me: { id: 'g1', name: 'Pat Lee', uid: 'uPat' }, TS: N.FAKE_TS }); } catch (e) { err = e; }
  check(err && N.isDenied(err) && !ds.data, 'and no room can be made'); }

  if (process.argv.includes('--next') && fs.existsSync(NEXT)) {
    require(NEXT);
  console.log('9. engineering 3-view drawing (pure math)');
    const D = N.drawing3View(N.normalizeSpec({ name: 'spacer', parts: [{ type: 'extrude', circle: { cx: 0, cy: 0, r: 10 }, holes: [{ cx: 0, cy: 0, r: 3.2 }], depth: 30 }] }));
    check(D && near(D.size.w, 20) && near(D.size.h, 20) && near(D.size.d, 30), 'overall size 20 x 20 x 30 mm');
    check(D.holes.length === 1 && D.holes[0].label === 'Ø6.4 THRU', 'hole callout: ' + (D.holes[0] && D.holes[0].label));
    check(D.views.front && D.views.top && D.views.right, 'front, top and right views made');
    check(D.views.front.hidden.length >= 2 && D.views.right.hidden.length >= 2 && D.views.top.hidden.length === 0, 'hole hidden (dashed) in front and right views, visible in top');
    check(D.layout.top.y < D.layout.front.y && D.layout.right.x > D.layout.front.x, 'third-angle layout: top above front, right view to the right');
    const D2 = N.drawing3View(N.normalizeSpec({ parts: [{ outline: [[0, 0], [60, 0], [60, 40], [0, 40]], holes: [[[10, 10], [20, 10], [20, 20], [10, 20]]], depth: 5 }] }));
    check(near(D2.size.w, 60) && near(D2.size.h, 40) && near(D2.size.d, 5), 'plate 60 x 40 x 5 mm');
    check(D2.holes.length === 1 && /THRU/.test(D2.holes[0].label), 'square cut-out labelled THRU: ' + D2.holes[0].label);
    check(N.drawing3View(N.normalizeSpec({ parts: [] })) === null, 'empty model: no drawing, no crash');

  }

  // eraser pieces (12/19)
  { const ln = [[0, 0], [100, 0]];
    check(N.strokeRub(ln, [50, 40], 10) === null, 'rub: a miss changes nothing');
    check(JSON.stringify(N.strokeRub(ln, [50, 0], 10)) === '[[[0,0],[40,0]],[[60,0],[100,0]]]', 'rub: a hole of the eraser size');
    check(N.strokeRub(ln, [50, 0], 80).length === 0, 'rub: all of a short line can go');
    check(JSON.stringify(N.strokeRub([[0, 0], [50, 0], [100, 0]], [50, 0], 10)) === '[[[0,0],[40,0]],[[60,0],[100,0]]]', 'rub: over a corner point');
    const X = [[[30, -9], [30, 9]], [[70, -9], [70, 9]]];
    check(JSON.stringify(N.strokeTrim(ln, [50, 2], X)) === '[[[0,0],[30,0]],[[70,0],[100,0]]]', 'trim: between 2 crossings');
    check(JSON.stringify(N.strokeTrim(ln, [90, 2], X)) === '[[[0,0],[70,0]]]', 'trim: the tail goes');
    check(N.strokeTrim(ln, [50, 2], []).length === 0, 'trim: nothing crosses it, so the whole line goes');
    const sq = [[0, 0], [100, 0], [100, 100], [0, 100], [0, 0]], cut = N.strokeTrim(sq, [5, 0], [[[50, -9], [50, 109]]]);
    check(cut.length === 1 && cut[0][0][0] === 50 && cut[0][cut[0].length - 1][0] === 50 && cut[0].every(q => q[0] >= 50), 'trim: a loop loses one half, over its start point: ' + JSON.stringify(cut)); }
  console.log('N-107 panes (pure layout rules)');
  { const W = (L, k) => N.paneWhere(L, k), J = L => [L.one, L.a, L.b, L.sw].map(x => x === null ? 'null' : x).concat([Object.keys(L.fl).sort().join('+') || '-', L.full || '-']).join(' ');
    const land = N.paneStart(false), port = N.paneStart(true);
    check(J(land) === 'null 2d 3d b - -' && W(land, 'chat') === 'd', 'wide start: 2D left, 3D right with the switch, Chat in the dock: ' + J(land));
    check(J(port) === '2d null null null - -' && W(port, '3d') === 'd' && W(port, 'chat') === 'd', 'tall start: 2D fills, 3D and Chat in the dock: ' + J(port));
    check(N.paneChoices(land, 'b').join(',') === '3d,chat', 'the right half switches between 3D and Chat (not the 2D on the left)');
    let L = N.paneSnap(port, '2d', 'a');
    check(L.a === '2d' && L.b === 'pick' && L.sw === 'b', 'the pane that fills dragged to the left edge: it takes that half, the other half shows the picker');
    L = N.paneSet(L, 'b', 'chat');
    check(L.a === '2d' && L.b === 'chat' && W(L, '3d') === 'd', 'picker: Chat fills that half; 3D stays in the dock');
    L = N.paneNext(L, 'b', 1);
    check(L.b === '3d' && W(L, 'chat') === 'd' && L.was.chat === 'b', 'switch / swipe on the right half: 3D comes in, Chat waits in the dock and comes back there');
    L = N.paneSnap(L, '3d', 'a');
    check(L.a === '3d' && L.b === '2d', 'a half dragged to the other edge: the halves swap');
    L = N.paneDock(L, '2d');
    check(J(L) === '3d null null null - -' && L.was['2d'] === 'b', 'minimize a half: the other half fills it all; 2D remembers the right half');
    L = N.paneOpen(L, '2d', false);
    check(L.a === '3d' && L.b === '2d', 'its tab tapped: back in the right half, 3D keeps the left');
    L = N.paneFloat(L, '2d');
    check(J(L) === '3d null null null 2d -', 'drag a half away from the edges: it floats; 3D fills');
    L = N.paneDock(L, '3d');
    check(L.one === 'chat' && L.fl['2d'] === true, 'minimize the last pane on screen: the next one (from the dock) comes up');
    L = N.paneDock(N.paneClean({ one: '2d', fl: { '3d': true, chat: true } }), '2d');
    check(L.one === 'chat' && L.fl['3d'] && !L.fl.chat, 'only floating panes left: the next one (after 2D: Chat) stops floating and fills');
    const F0 = N.paneClean({ a: '2d', b: 'chat', sw: 'b', fl: { '3d': true }, split: 30 });
    let F = N.paneFull(F0, 'chat');
    check(J(F) === 'chat null null null - chat' && W(F, '2d') === 'd' && W(F, '3d') === 'd', 'Full screen: Chat fills, the other two in the dock');
    F = N.paneNext(F, 'one', 1);
    check(F.full === '3d' && F.one === '3d', 'swipe in Full screen: the next pane takes Full screen');
    F = N.paneFull(F, '3d');
    check(J(F) === J(F0) && F.split === 30, 'Full screen again: the layout from before, split and all: ' + J(F));
    F = N.paneOpen(N.paneFull(F0, '2d'), '3d', false);
    check(J(F) === J(F0), 'a dock tab in Full screen: Full screen ends, 3D floats where it was');
    L = N.paneOpen(port, '3d', true);
    check(L.one === '3d' && W(L, '2d') === 'd', 'phone portrait: a tab fills the screen; the pane there waits in the dock');
    check(N.paneNext(port, 'one', 1).one === 'chat' && N.paneNext(port, 'one', -1).one === '3d', 'Q / Shift+Q on one pane: 2D -> Chat, 2D -> 3D');
    const T1 = N.paneTurn(null, false, 'chat'); check(T1.a === 'chat' && T1.b === 'pick', 'first turn to wide: the pane in use takes the left half, the right half shows the picker');
    const T2 = N.paneTurn(null, true, '3d'); check(T2.one === '3d', 'first turn to tall: the pane in use fills');
    const T3 = N.paneTurn({ a: '2d', b: '3d', sw: 'b' }, false, 'chat'); check(T3.a === '2d' && T3.b === 'chat', 'turned back: the saved layout, with the pane in use brought to the front: ' + J(T3));
    const bad = N.paneClean({ one: 'zz', a: '2d', b: '2d', fl: { '2d': true, x: true }, split: 99, sw: 'q', full: 'nope' });
    check(bad.one === '2d' && !bad.a && !bad.fl['2d'] && bad.split === 85 && !bad.full && !bad.sw, 'a broken saved layout is made sound: ' + J(bad));
    check(J(N.paneClean({ a: 'pick', b: 'pick' })) === '2d null null null - -', 'two pickers: 2D fills');
    check(N.paneClean({}).one === '2d' && N.paneClean(null).one === '2d' && N.paneClean({ split: 'x' }).split === 50, 'an empty or missing layout: 2D fills, split 50');
    check(N.paneSide(10, 300, 1000, 600, false) === 'a' && N.paneSide(990, 300, 1000, 600, false) === 'b' && N.paneSide(500, 5, 1000, 600, false) === '', 'wide: left / right edge snap, top edge floats');
    check(N.paneSide(200, 10, 390, 700, true) === 'a' && N.paneSide(200, 690, 390, 700, true) === 'b' && N.paneSide(5, 300, 390, 700, true) === '', 'tall: top / bottom edge snap, a side edge floats');
    let ok = true; const ops = [(x, k) => N.paneSnap(x, k, 'a'), (x, k) => N.paneSnap(x, k, 'b'), N.paneFloat, N.paneDock, (x, k) => N.paneOpen(x, k, false), (x, k) => N.paneOpen(x, k, true), N.paneFull, (x, k) => N.paneNext(x, 'b', 1), (x, k) => N.paneSet(x, 'a', k)];
    let X = N.paneStart(false), rnd = 7;
    for (let i = 0; i < 3000; i++) { rnd = (rnd * 1103515245 + 12345) % 2147483648; const op = ops[rnd % ops.length], k = N.PANES[(rnd >> 8) % 3]; X = op(X, k);
      const shown = N.PANES.filter(p => ['one', 'a', 'b'].includes(W(X, p))); if (!shown.length || (X.a && X.one) || (X.a && !X.b) || N.PANES.some(p => [X.one, X.a, X.b].filter(v => v === p).length > 1 || (X.fl[p] && [X.one, X.a, X.b].includes(p)))) { ok = false; console.log('    bad after op ' + i + ': ' + J(X)); break; } }
    check(ok, '3000 random pane moves: one pane always fills, no pane in two places, halves come in pairs');
  }
  console.log('N-108 most-used strip');
  { let c = {}; for (let i = 0; i < 5; i++) c = N.useBump(c, 'trim'); c = N.useBump(c, 'dim'); c = N.useBump(c, 'dim'); c = N.useBump(c, 'hole');
    check(N.mostUsed(c, ['dim', 'trim', 'hole', 'type']).join(',') === 'trim,dim', 'used 5 and 2 times show, most used first; used once does not: ' + N.mostUsed(c, ['dim', 'trim', 'hole', 'type']));
    check(N.mostUsed(c, ['dim', 'hole']).join(',') === 'dim', 'only tools this pane allows');
    let d = {}; for (const t of ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8']) for (let i = 0; i < 4; i++) d = N.useBump(d, t);
    check(N.mostUsed(d, ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8']).length === 6, 'never more than 6');
    let e = {}; for (let i = 0; i < 4; i++) e = N.useBump(e, 'old'); for (let i = 0; i < 200; i++) e = N.useBump(e, 'new');
    check(N.mostUsed(e, ['old', 'new']).join(',') === 'new', 'a tool not used for a long while fades out of the strip');
    check(Object.keys(N.useBump({ '<b>': 3, ok: 'x', fine: 2 }, 'bad key!')).join(',') === 'fine', 'odd saved names and values are dropped');
  }
  console.log(pass + ' PASS, ' + fail + ' FAIL');
  console.log(fail ? 'FAILED ' + fail : 'ALL PASSED');
  console.log('DONE');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log('  FAIL crashed: ' + (e && e.stack || e)); console.log('DONE'); process.exit(1); });
