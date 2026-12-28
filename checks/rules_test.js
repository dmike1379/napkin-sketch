/* Napkin Sketch - tests of rules_full.json against the Firebase database EMULATOR on this PC. Never the live project.
   Needs: the emulator running (see README "Rules tests") and, for part 6, the firebase npm package in some folder.
     RTDB_EMULATOR=127.0.0.1:9123  FIREBASE_MODULES=<folder>/node_modules  node checks/rules_test.js
   Optional: LIVE_RULES=<a saved copy of the live rules> compares Emberlight Hollow before and after. */
'use strict';
const fs = require('fs'), path = require('path'), ROOT = path.join(__dirname, '..');
const HOST = process.env.RTDB_EMULATOR || '127.0.0.1:9123';
if (!/^(127\.0\.0\.1|localhost):\d+$/.test(HOST)) { console.log('Only a local emulator is allowed.'); process.exit(2); }
const NS = 'demo-napkin';
let pass = 0; const fails = [];
function check(ok, msg) { console.log((ok ? '  PASS ' : '  FAIL ') + msg); if (ok) pass++; else fails.push(msg); }
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
function token(uid, email, more) {
  const t = Math.floor(Date.now() / 1000);
  return b64({ alg: 'none', typ: 'JWT' }) + '.' + b64(Object.assign({ iss: 'https://securetoken.google.com/' + NS, aud: NS, iat: t, exp: t + 3600, auth_time: t,
    sub: uid, user_id: uid, email, email_verified: true, firebase: { sign_in_provider: 'google.com', identities: {} } }, more || {})) + '.';
}
const ADMIN = 'ADMIN';
async function call(method, p, who, body, ns) {
  const u = `http://${HOST}/${p}.json?ns=${ns || NS}` + (who && who !== ADMIN ? '&auth=' + who : '');
  const r = await fetch(u, { method, headers: who === ADMIN ? { Authorization: 'Bearer owner' } : {}, body: body === undefined ? undefined : JSON.stringify(body) });
  const txt = await r.text();
  return { ok: r.ok, status: r.status, txt, val: r.ok ? JSON.parse(txt) : null };
}
const TS = { '.sv': 'timestamp' };
const yes = async (m, p, who, body, msg) => { const r = await call(m, p, who, body); check(r.ok, 'allowed: ' + msg + (r.ok ? '' : ' -> ' + r.status + ' ' + r.txt.slice(0, 160))); return r; };
const no = async (m, p, who, body, msg) => { const r = await call(m, p, who, body); check(r.status === 401 || r.status === 403, 'denied: ' + msg + (r.ok ? ' -> WAS ALLOWED' : r.status === 401 || r.status === 403 ? '' : ' -> ' + r.status + ' ' + r.txt.slice(0, 120))); return r; };
const setRules = async (txt, ns) => { const r = await fetch(`http://${HOST}/.settings/rules.json?ns=${ns}`, { method: 'PUT', headers: { Authorization: 'Bearer owner' }, body: txt }); const t = await r.text(); if (!r.ok) throw new Error('rules refused: ' + t); };
const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  console.log('1. the rules file loads');
  await setRules(fs.readFileSync(path.join(ROOT, 'rules_full.json'), 'utf8'), NS);
  await call('PUT', '', ADMIN, null);
  check(true, 'the emulator accepts rules_full.json');
  const A = token('uidA', 'Ann.Lee.X@example.com'), B = token('uidB', 'ben@example.com'), X = token('uidX', 'stranger@example.com');
  await call('PUT', 'napkin/allow', ADMIN, { 'ann,lee,x@example,com': { on: true, owner: true }, 'ben@example,com': { on: true }, 'off@example,com': { on: false } });
  const person = (em, name) => ({ em, name, created: 1 });
  await yes('PUT', 'napkin/people/uidA', A, person('ann.lee.x@example.com', 'Ann'), 'an approved person makes their own record (address with several dots, capitals)');
  await yes('PUT', 'napkin/people/uidB', B, person('ben@example.com', 'Ben'), 'a second approved person');
  const room = (uid, o) => Object.assign({ owner: uid, h: { at: TS, v: 1 }, pen: 'dA', pn: 'Ann', d: 10 }, o || {});
  await yes('PUT', 'napkin/rooms/ABCD', A, room('uidA'), 'an approved person makes a room');
  await yes('GET', 'napkin/rooms/ABCD', B, undefined, 'another approved person reads it by code');

  console.log('2. signed out, or signed in but not approved: nothing');
  const bad = [['signed out', null], ['signed in, not on the list', X], ['on the list but switched off', token('uidO', 'off@example.com')],
    ['email not verified', token('uidV', 'ben@example.com', { email_verified: false })],
    ['an approved address through another sign-in kind', token('uidP', 'ben@example.com', { firebase: { sign_in_provider: 'password', identities: {} } })],
    ['anonymous sign-in', token('uidN', undefined, { email_verified: undefined, firebase: { sign_in_provider: 'anonymous', identities: {} } })],
    ['an address with a / in it', token('uidS', 'ben@example,com/on/x@example.com')]];
  for (const [who, t] of bad) {
    const uid = t ? JSON.parse(Buffer.from(t.split('.')[1], 'base64url')).sub : 'uidA';
    for (const p of ['', 'napkin', 'napkin/rooms', 'napkin/rooms/ABCD', 'napkin/rooms/ABCD/model', 'napkin/people/' + uid, 'napkin/people/uidA', 'napkin/allow', 'napkin/req', 'napkin/req/ABCD', 'napkin/users', 'napkin/users/ann', 'napkin/last/' + uid])
      await no('GET', p, t, undefined, who + ': read /' + p);
    await no('PUT', 'napkin/rooms/WXYZ', t, room(uid), who + ': make a room');
    await no('PUT', 'napkin/rooms/ABCD/s/k1', t, { p: '0,0,5,5', t: 1 }, who + ': draw');
    await no('DELETE', 'napkin/rooms/ABCD', t, undefined, who + ': delete a room');
    await no('PUT', 'napkin/people/' + uid, t, person('ben@example.com', 'Me'), who + ': make a record');
    await no('PUT', 'napkin/allow/stranger@example,com', t, { on: true }, who + ': add to the list');
    await no('PUT', 'napkin/req/ABCD', t, { n: 1, at: TS }, who + ': write the watcher index');
    await no('PUT', 'napkin/users/ann', t, { name: 'a', salt: 'b', pinHash: 'c'.repeat(64) }, who + ': write an old PIN record');
  }

  console.log('3. approved people: only their own identity');
  for (const p of ['', 'napkin', 'napkin/rooms', 'napkin/people', 'napkin/people/uidA', 'napkin/allow', 'napkin/allow/ben@example,com', 'napkin/req', 'napkin/req/ABCD', 'napkin/users', 'napkin/last/uidA'])
    await no('GET', p, B, undefined, 'approved Ben reads /' + p);
  await no('PUT', 'napkin/allow/stranger@example,com', B, { on: true }, 'Ben adds someone to the list');
  await no('PUT', 'napkin/allow/stranger@example,com', A, { on: true }, 'even the owner account cannot change the list from the page (only the secret)');
  await no('PATCH', 'napkin/people/uidA', B, { name: 'Ben' }, 'Ben changes Ann\'s record');
  await no('PATCH', 'napkin/people/uidB', B, { em: 'ann.lee.x@example.com' }, 'Ben claims Ann\'s email');
  await no('PATCH', 'napkin/people/uidB', B, { name: 'CLAUDE' }, 'Ben calls himself Claude');
  await no('PATCH', 'napkin/people/uidB', B, { extra: 1 }, 'unknown field in a record');
  await no('DELETE', 'napkin/people/uidB', B, undefined, 'Ben deletes his record');
  await no('PUT', 'napkin/rooms/WXYZ', B, room('uidA'), 'Ben makes a room in Ann\'s name');
  await no('PUT', 'napkin/rooms/ABCD', B, room('uidB'), 'Ben takes over an existing room');
  await no('PUT', 'napkin/rooms/ABCD/owner', B, 'uidB', 'Ben changes the owner');
  await no('DELETE', 'napkin/rooms/ABCD/owner', A, undefined, 'the owner field is deleted');
  await no('DELETE', 'napkin/rooms/ABCD', A, undefined, 'a whole room is deleted from the page');
  await no('DELETE', 'napkin/rooms/ABCD/h', A, undefined, 'the room marker is deleted');
  await no('PUT', 'napkin/rooms/abcd', B, room('uidB'), 'a room with a bad code');
  for (const [k, v] of [['req', { 1: { n: 1, type: 'ask', j: '{}', by: 'Ann', at: TS, uid: 'uidA' } }], ['reqn', 5], ['model', { name: 'x' }], ['chat', { a: { who: 'Claude', text: 'hi' } }], ['raw', { j: 'x' }], ['wait', { n: 1, at: TS, by: 'Ben' }], ['junk', 1]])
    await no('PUT', 'napkin/rooms/WXYZ', B, room('uidB', { [k]: v }), 'a new room with "' + k + '" smuggled in');
  await no('PUT', 'napkin/rooms/QQQQ/s/k1', B, { p: '0,0,5,5' }, 'drawing in a room that does not exist');
  await no('PUT', 'napkin/rooms/ABCD/model', A, { name: 'x', parts: [] }, 'a model from the page (only the home PC posts models)');
  await no('PUT', 'napkin/rooms/ABCD/p/d9', B, { n: 'Ben', at: TS, u: 'uidA' }, 'presence with someone else\'s uid');
  await no('PUT', 'napkin/rooms/ABCD/mb/uidA', B, { n: 'Ben', at: TS }, 'the member entry of someone else');

  console.log('3a. feature switches (napkin/people/<uid>/fx): only the secret sets them; the person reads their own');
  await call('PUT', 'napkin/people/uidA/fx', ADMIN, { room: true });
  const fxA = await call('GET', 'napkin/people/uidA', A);
  check(fxA.ok && fxA.val && fxA.val.fx && fxA.val.fx.room === true, 'Ann reads her own record with fx.room switched on (set with the secret)');
  await no('GET', 'napkin/people/uidA/fx', B, undefined, 'Ben reads Ann\'s switches');
  await no('PATCH', 'napkin/people/uidB', B, { fx: { room: true } }, 'Ben switches a feature on for himself (PATCH record)');
  await no('PUT', 'napkin/people/uidB/fx/room', B, true, 'Ben switches a feature on for himself (PUT fx/room)');
  await no('PUT', 'napkin/people/uidB/fx', B, { room: true }, 'Ben switches a feature on for himself (PUT fx)');
  await no('PUT', 'napkin/people/uidB/prefs/fx', B, { room: true }, 'a switch smuggled into prefs as an object');
  await no('PUT', 'napkin/people/uidA/fx/room', A, false, 'Ann changes her own switch');
  await yes('PATCH', 'napkin/people/uidA', A, { em: 'ann.lee.x@example.com', name: 'Ann' }, 'with fx present: Ann updates her name and address (sign-in)');
  await yes('PATCH', 'napkin/people/uidA/prefs', A, { unit: 'in', room: 'ABCD' }, 'with fx present: Ann saves her prefs');
  await yes('PATCH', 'napkin/people/uidA/rooms/ABCD', A, { last: 5, name: 'part' }, 'with fx present: Ann notes a room in her history');
  await yes('PUT', 'napkin/people/uidA/rooms/ABCD/last', A, 6, 'with fx present: Ann sets a room\'s last time');
  await yes('PATCH', 'napkin/people/uidA/rooms', A, { ABCD: null }, 'with fx present: Ann drops a room from her history');
  const fxA2 = await call('GET', 'napkin/people/uidA/fx', A);
  check(fxA2.ok && fxA2.val && fxA2.val.room === true, 'fx.room is still on after all of Ann\'s own writes');
  // a delete is the one thing a person can do to their own switches (the rules' .validate does not run on deletes):
  // they can only switch their own features OFF, never on, so this is harmless
  const off = await call('DELETE', 'napkin/people/uidA/fx/room', A);
  await no('PUT', 'napkin/people/uidA/fx/room', A, true, 'after that, Ann switches it back on herself');
  check(off.ok, 'known and harmless: Ann can switch her own feature off (delete only)');
  await call('DELETE', 'napkin/people/uidA/fx', ADMIN);

  console.log('4. requests');
  const bump = who => call('GET', 'napkin/rooms/ABCD/reqn', who).then(r => call('PUT', 'napkin/rooms/ABCD/reqn', who, (r.val || 0) + 1).then(w => { if (!w.ok) throw new Error('reqn ' + w.txt); return (r.val || 0) + 1; }));
  const ask = (n, uid, by, o, extra, code) => { code = code || 'ABCD'; const c = 'c' + n + uid; return Object.assign({
    [`rooms/${code}/req/${n}`]: Object.assign({ n, type: 'ask', j: '{"text":"hi"}', by, at: TS, uid }, o || {}),
    [`rooms/${code}/chat/${c}`]: { who: by, text: 'hi', at: TS, k: 'ask', uid }, [`rooms/${code}/wait`]: { n, at: TS, by, k: 'ask' },
    [`req/${code}`]: { n, at: TS }, ['last/' + uid]: { at: TS, r: code + '/' + n, c } }, extra || {}); };
  let n = await bump(B);
  const strip = (o, k) => { o = Object.assign({}, o); delete o[k]; return o; };
  await no('PATCH', 'napkin', B, ask(n, 'uidA', 'Ann'), 'Ben sends a request as Ann (uid spoofed, stamp spoofed)');
  await no('PATCH', 'napkin', B, Object.assign(strip(ask(n, 'uidA', 'Ann'), 'last/uidA'), { 'last/uidB': { at: TS, r: 'ABCD/' + n, c: 'c' + n + 'uidA' } }), 'Ben sends a request with Ann\'s uid and his own stamp');
  await no('PATCH', 'napkin', B, ask(n, 'uidB', 'Ann'), 'Ben\'s request with Ann\'s name');
  await no('PATCH', 'napkin', B, ask(n, 'uidB', 'Ben', { uid: null }), 'a request with no uid');
  await no('PATCH', 'napkin', B, strip(ask(n, 'uidB', 'Ben'), 'last/uidB'), 'a request with no stamp');
  await no('PATCH', 'napkin', B, ask(n, 'uidB', 'Ben', { type: 'run' }), 'an unknown request type');
  await no('PATCH', 'napkin', B, ask(n, 'uidB', 'Ben', { cmd: 'x' }), 'an unknown field in a request');
  await no('PATCH', 'napkin', B, ask(n, 'uidB', 'Ben', { j: 'x'.repeat(20001) }), 'a question over 20,000 characters');
  await no('PATCH', 'napkin', B, ask(n, 'uidB', 'Ben', { type: 'sketch', j: 'x'.repeat(1000001), png: PNG }), 'sketch data over 1,000,000 characters');
  await no('PATCH', 'napkin', B, ask(n, 'uidB', 'Ben', { type: 'sketch', png: PNG + 'A'.repeat(5000000) }), 'a picture over 5,000,000 characters');
  await no('PATCH', 'napkin', B, ask(n, 'uidB', 'Ben', { type: 'sketch', png: 'data:text/html,<b>' }), 'a picture that is not a PNG');
  await no('PATCH', 'napkin', B, ask(n, 'uidB', 'Ben', { type: 'sketch' }), 'a sketch with no picture');
  await no('PATCH', 'napkin', B, ask(n, 'uidB', 'Ben', { at: 5 }), 'a request with a made-up time');
  await no('PATCH', 'napkin', B, ask(n, 'uidB', 'Ben', null, { [`rooms/ABCD/chat/c${n}uidB`]: { who: 'Claude', text: 'hi', at: TS, k: 'ask', uid: 'uidB' } }), 'a chat line signed "Claude"');
  await no('PATCH', 'napkin', B, ask(n, 'uidB', 'Ben', null, { [`rooms/ABCD/chat/c${n}uidB`]: { who: 'Ben', text: 'x'.repeat(1001), at: TS, k: 'ask', uid: 'uidB' } }), 'a chat line over 1,000 characters');
  await no('PATCH', 'napkin', B, ask(n + 5, 'uidB', 'Ben'), 'a request number ahead of the counter');
  await no('PUT', 'napkin/rooms/ABCD/reqn', B, 1e9, 'the request counter jumps');
  await no('PUT', 'napkin/req/ABCD', B, { n: 1e9, at: TS }, 'the watcher index jumps');
  await yes('PATCH', 'napkin', B, ask(n, 'uidB', 'Ben'), 'Ben\'s own question (request, chat, wait, index, stamp in one write)');
  const n2 = await bump(B), n3 = await bump(B);
  await no('PATCH', 'napkin', B, ask(n2, 'uidB', 'Ben'), 'a second request within 3 seconds');
  await no('PATCH', `napkin/rooms/ABCD/req/${n}`, B, { j: '{}' }, 'a sent request is changed');
  await no('DELETE', `napkin/rooms/ABCD/req/${n}`, B, undefined, 'a sent request is deleted');
  await no('PATCH', `napkin/rooms/ABCD/chat/c${n}uidB`, A, { text: 'changed' }, 'a chat line is changed');
  await sleep(3200);
  await no('PATCH', 'napkin', B, Object.assign(ask(n2, 'uidB', 'Ben'), ask(n3, 'uidB', 'Ben')), 'two requests on one stamp');
  await yes('PATCH', 'napkin', B, ask(n2, 'uidB', 'Ben', { type: 'sketch', png: PNG, j: 'x'.repeat(900000) }), 'a sketch 3 seconds later (900,000 characters of lines)');
  await no('PUT', 'napkin/rooms/ABCD/bg', A, { src: 'data:image/jpeg;base64,' + 'A'.repeat(4500000), s: 1, x: 0, y: 0 }, 'a background over the limit');
  await no('PUT', 'napkin/rooms/ABCD/l/k1', A, { x: 1, y: 1, z: 24, w: 'x'.repeat(161), t: 1 }, 'a label over the limit');
  await no('PUT', 'napkin/rooms/ABCD/s/k1', A, { p: '1,'.repeat(200001), t: 1 }, 'a line over the limit');

  console.log('5. taken off the list: shut out at once');
  await call('DELETE', 'napkin/allow/ben@example,com', ADMIN);
  await no('GET', 'napkin/rooms/ABCD', B, undefined, 'Ben reads after being removed');
  await no('PUT', 'napkin/rooms/ABCD/s/k2', B, { p: '0,0,5,5', t: 1 }, 'Ben draws after being removed');
  await call('PUT', 'napkin/allow/ben@example,com', ADMIN, { on: true });

  console.log('6. the page\'s own code (room.js, users.js) with the real Firebase library');
  let fb = null;
  try { const M = process.env.FIREBASE_MODULES; fb = require(path.join(M, 'firebase/compat/app')); fb = fb.default || fb; require(path.join(M, 'firebase/compat/database')); } catch (e) { fb = null; }
  if (!fb) check(false, 'NOT RUN: set FIREBASE_MODULES to a folder with the firebase package');
  else {
    const N = require(path.join(ROOT, 'js', 'logic.js')); require(path.join(ROOT, 'js', 'room.js')); require(path.join(ROOT, 'js', 'users.js'));
    const refused = []; process.on('unhandledRejection', e => refused.push(String(e && e.message || e)));
    fb.database.enableLogging(m => { if (/permission_denied|PERMISSION_DENIED/.test(m)) refused.push(m.slice(0, 200)); });
    const dev = (tag, uid, email, name) => { const app = fb.initializeApp({ databaseURL: `http://${HOST}?ns=${NS}`, projectId: NS }, tag); const db = app.database();
      const [h, p] = HOST.split(':'); db.useEmulator(h, +p, { mockUserToken: { sub: uid, email, email_verified: true, firebase: { sign_in_provider: 'google.com', identities: {} } } }); return { app, db, g: { uid, email, name } }; };
    const T = fb.database.ServerValue.TIMESTAMP;
    const a = dev('a', 'uidA', 'Ann.Lee.X@example.com', 'Ann Lee'), b = dev('b', 'uidB', 'ben@example.com', 'Ben Claude Ray'), x = dev('x', 'uidX', 'stranger@example.com', 'Stranger');
    const until = async (f, ms) => { const t = Date.now(); while (Date.now() - t < (ms || 4000)) { if (f()) return true; await sleep(30); } return false; };
    let err = null; try { await N.openPerson(x.db, x.g); } catch (e) { err = e; }
    check(err && N.isDenied(err), 'a stranger: openPerson says "permission denied" (the page shows Ask Mike)');
    refused.length = 0;
    await call('PUT', 'napkin/people/uidA/fx', ADMIN, { room: true });   // Room switched on for Ann only (as napkin_admin.py feature does)
    const pa = await N.openPerson(a.db, a.g), pb = await N.openPerson(b.db, b.g);
    check(N.features(pa.rec).room === true && !N.features(pb.rec).room, 'feature switches: openPerson hands the page Ann\'s fx (Room on), Ben has none');
    check(pa.name === 'Ann Lee' && pb.name === 'Guest', 'records opened; the new Google name is kept, a name with "Claude" becomes Guest');
    const ua = { key: 'uidA', name: pa.name }, ub = { key: 'uidB', name: pb.name }; let denied = 0;
    const ra = await N.openRoom(a.db, { mode: 'start', me: { id: 'devA', name: ua.name, uid: 'uidA' }, TS: T, onChange: k => { if (k === 'denied') denied++; } });
    await N.noteRoom(a.db, ua, ra.code, '', T);
    const rb = await N.openRoom(b.db, { mode: 'join', code: ra.code, me: { id: 'devB', name: ub.name, uid: 'uidB' }, TS: T, onChange: k => { if (k === 'denied') denied++; } });
    await N.noteRoom(b.db, ub, ra.code, '', T);
    const RP = 'napkin/rooms/' + ra.code;
    check((await call('GET', RP + '/owner', ADMIN)).val === 'uidA', 'the room records who made it');
    const pts = [[0, 0], [200, 0], [200, 100], [0, 100], [0, 0]];
    const k1 = ra.addStroke(pts, 'k'), k2 = ra.addStroke(pts, 'r'), l1 = ra.addLabel('R5 TYP', 10, 10, 24, 'r');
    const d1 = ra.addDim({ k: 'h', p: [[0, 0], [200, 0]], q: [100, -20], z: 20 }), h1 = ra.addHole({ k: 'w', s: '5', f: 'p', d: '12', x: 40, y: 40, g: 'g1' }), s1 = ra.addShape({ k: 'c', p: [[50, 50], [70, 50]], c: 'r' });
    ra.setDimValue(d1, '2.5', 'in'); ra.moveStroke(k1, pts.map(q => [q[0] + 5, q[1]])); ra.moveLabel(l1, 20, 20); ra.setLabelText(l1, 'R6'); ra.moveHole(h1, 44, 44);
    ra.setHoleGroup('g1', { k: 't', s: 'M5', f: '', d: '' }); ra.moveShape(s1, [[51, 50], [71, 50]]); ra.moveDim(d1, [100, -30]);
    ra.setDepth(12.5); ra.undo('s'); ra.redo('s'); ra.erase([k2], [], 's');
    check(await until(() => Object.keys(rb.strokes).length === 1 && rb.labels[l1] && rb.labels[l1].text === 'R6' && rb.dims[d1] && rb.dims[d1].v === '2.5' && rb.holes[h1] && rb.holes[h1].s === 'M5' && rb.shapes[s1] && rb.depth === 12.5), 'draw, label, dim, hole, shape, move, undo, redo, erase all reach the other device');
    const r1 = await ra.makeIt3D({ png: PNG, px_per_mm: 4, depth: 12, strokes: [pts], labels: [], raw_spec: { parts: [] }, unit: 'in' });
    check(r1 === 1 && await until(() => rb.wait && rb.wait.n === 1), 'Make it 3D: request 1, everyone sees "Claude is building..."');
    let e2 = null; try { await ra.makeIt3D({ png: PNG, px_per_mm: 4, depth: 12, strokes: [], labels: [], raw_spec: {} }); } catch (e) { e2 = e; }
    check(e2 && N.isDenied(e2), 'a second one right away is refused (3 s)');
    refused.length = 0; await sleep(3200);
    await call('PATCH', RP, ADMIN, { model: { name: 'block', note: '', parts: [{ circle: { cx: 0, cy: 0, r: 5 }, depth: 4 }] }, wait: null, 'chat/c0a': { who: 'Claude', text: 'Thicker?', at: Date.now(), options: ['Yes', 'No'] } });
    await until(() => ra.model && rb.model && ra.chat.c0a);
    const f = { id: 'f1', name: 'Extrude1', type: 'extrude', params: { depth: 4 } };
    const r3 = await ra.featureRequest('edit', { feature: f, changes: { depth: { old: 4, new: 6 } }, summary: 'Depth 4 -> 6', unit: 'mm' });
    const r4 = await rb.featureRequest('ask', { feature: null, text: 'Yes', answers: 'c0a' });
    check(r3 === 3 && r4 === 4 && await until(() => rb.chatList().length === 3 && ra.answerTo('c0a')), 'edit and reply (two people at once) arrive, with the chat lines');
    // N-106: moves ride as an ask with sub 'move' (a chat line, "Claude is building"); the rules know nothing new
    await sleep(3200);
    const r5 = await ra.sideRequest('move', { move: { parts: [{ name: 'block', index: 0, dx: 5, dy: 0, dz: 0, turns: [], pivot_mm: [0, 0, 2] }], units: 'mm' } }, { text: 'Move block: X +5 mm', chat: 'Move block: X +5 mm', wait: 'build', unit: 'mm' });
    const q5 = (await call('GET', RP + '/req/' + r5, ADMIN)).val, w5 = (await call('GET', RP + '/wait', ADMIN)).val;
    check(r5 === 5 && q5 && q5.type === 'ask' && JSON.parse(q5.j).sub === 'move' && w5 && w5.n === 5 && await until(() => rb.chatList().length === 4), 'a move request (ask, sub move) with its chat line and "Claude is building"');
    await N.notePartName(a.db, ua, ra.code, 'block'); await N.savePrefs(a.db, ua, { room: ra.code, cam: '', split: 50, chat: true, pip: '0,L' });
    await ra.setBg({ src: 'data:image/jpeg;base64,AAAA', x: 0, y: 0, s: 1, w: 10, h: 10 }); await until(() => ra.bg); await ra.placeBg(5, 5, 0.5, true); await ra.clearBg();
    await ra.freeze('data:image/jpeg;base64,AAAA', 100, 80); await until(() => rb.frozen); ra.addStroke(pts, 'r', 'f'); ra.addLabel('here', 5, 5, 20, 'r', 'f'); await ra.unfreeze();
    await rb.requestPen(); await until(() => ra.penRequests().length === 1); await ra.answerRequest('devB', false); await until(() => rb.myRequest() && rb.myRequest().no);
    await ra.passPen('devB'); check(await until(() => rb.canDraw() && !ra.canDraw()), 'Request pen, Not now, pass the pen');
    await rb.clear('s'); await rb.startOver(); check(await until(() => !ra.model && !ra.chatList().length && !Object.keys(ra.strokes).length), 'Clear and Start over');
    const hist = await N.loadHistory(b.db, (await N.loadUser(b.db, 'uidB')).rooms);
    check(hist.length === 1 && hist[0].people.join() === 'Ann Lee,Guest', 'History: the room and who was in it');
    await N.dropRooms(b.db, ub, [ra.code]);
    b.db.goOffline(); check(await until(() => !ra.people.devB, 8000), 'a dropped device leaves the list by itself'); await until(() => ra.canTakePen());
    check(await ra.takePen() && await until(() => ra.canDraw()), 'Take the pen');
    await ra.leave(); await sleep(300);
    check(!refused.length && !denied, 'the rules refused nothing the page normally does: ' + JSON.stringify(refused.slice(0, 4)));
    await Promise.all([a, b, x].map(d => d.app.delete()));
  }

  console.log('7. Emberlight Hollow behaves as before');
  const steps = [['PUT', 'emberlight/rooms/ABCD', { a: 1 }], ['GET', 'emberlight/rooms/ABCD'], ['PUT', 'emberlight/rooms/TESTAB1/x/y', 'z'], ['PATCH', 'emberlight/rooms/ABCD', { b: { c: [1, 2] }, d: 'x'.repeat(50000) }],
    ['PUT', 'emberlight/rooms/abcd', 1], ['PUT', 'emberlight/rooms/ABCDE/x', 1], ['PUT', 'emberlight/rooms/AB1D', 1], ['GET', 'emberlight/rooms/abcd'], ['GET', 'emberlight'], ['GET', 'emberlight/rooms'], ['PUT', 'emberlight/other', 1],
    ['PUT', 'emberlight/rooms', { ABCD: 1 }], ['DELETE', 'emberlight/rooms/ABCD/b'], ['DELETE', 'emberlight/rooms/ABCD'], ['GET', 'emberlight/rooms/ABCD'], ['GET', ''], ['PUT', 'other', 1]];
  const runAll = async ns => { await call('PUT', 'emberlight', ADMIN, null, ns); const o = []; for (const who of [null, X]) for (const [m, p, v] of steps) { const r = await call(m, p, who, v, ns); o.push(r.status + ' ' + (r.ok ? JSON.stringify(r.val) : '')); } return o; };
  const now = await runAll(NS);
  check(now[0].startsWith('200') && now[1] === '200 {"a":1}' && now[4].startsWith('401') && now[9].startsWith('401'), 'a game room opens with its code and no sign-in; bad codes and lists refused');
  const live = process.env.LIVE_RULES;
  if (live) { await setRules(fs.readFileSync(live, 'utf8'), 'demo-live'); const was = await runAll('demo-live');
    check(JSON.stringify(was) === JSON.stringify(now), now.length + ' game reads and writes: same answers as under the saved live rules');
    check(JSON.stringify(JSON.parse(fs.readFileSync(live, 'utf8')).rules.emberlight) === JSON.stringify(JSON.parse(fs.readFileSync(path.join(ROOT, 'rules_full.json'), 'utf8')).rules.emberlight), 'the emberlight block is identical to the live one'); }
  else console.log('  (no LIVE_RULES given: before/after comparison skipped)');

  console.log(pass + ' PASS, ' + fails.length + ' FAIL'); fails.forEach(f => console.log('  - ' + f));
  console.log(fails.length ? 'FAILED ' + fails.length : 'ALL PASSED'); console.log('DONE'); process.exit(fails.length ? 1 : 0);
})().catch(e => { console.log('CRASH ' + (e && e.stack || e)); console.log('DONE'); process.exit(1); });
