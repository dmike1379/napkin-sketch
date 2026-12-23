/* Napkin Sketch v2 - the page.
   Sketch pad (grid paper, 4 px = 1 mm) on the left/top, 3D view on the right/bottom, shared live through a room code.
   Only the pen holder draws, erases, types, moves; everyone zooms their own sketch and turns their own 3D view. */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';

const N = window.NAPKIN;
const PX_PER_MM = N.PX_PER_MM;
const $ = id => document.getElementById(id);
// the status line sits in the bar's leftover space (one line, cut with ...); its full text is in the tooltip and in the tap-open box
const status = t => { $('status').textContent = t; $('status').title = t; if (!$('statusPop').hidden) $('statusPop').textContent = t; };
const params = new URLSearchParams(location.search);
const FAKE = params.get('fake') === '1';          // tests only: an in-memory database instead of Firebase
// tests and the LAN preview only (?fake=1&fx=room): feature packs switched on in the in-memory test database. Ignored without
// fake=1 and on the public site, so it never touches a real account.
const FAKE_FX = FAKE && !/github\.io$/i.test(location.hostname) ? String(params.get('fx') || '').split(',').filter(k => N.FEATURES && N.FEATURES[k]) : [];
const store = (() => { try { return localStorage; } catch (e) { return null; } })();
// who this is: one id per browser tab (kept across reloads of that tab), so two tabs are two people
const tabStore = (() => { try { return sessionStorage; } catch (e) { return null; } })();
const NAME_KEY = 'napkin_name';

let room = null;                                   // the shared room once joined

// =====================================================================
// Opened from Cutesy Town (?from=town&back=design): a "Back to town" button on the start card (every sign-in state) and a
// Town chip in the room's bar. It goes only to the town's own address (never one from the link); back= only names the town
// door to land at (a-z, checked again by the town). On github.io the live town, elsewhere the sibling folder ../cutesy-town/.
// =====================================================================
const FROM_TOWN = params.get('from') === 'town';
function townUrl() {
  const b = params.get('back') || '', back = /^[a-z]{1,12}$/.test(b) ? b : 'design';
  const local = /^https?:$/.test(location.protocol) && !/github\.io$/i.test(location.hostname);
  return (local ? new URL('../cutesy-town/', location.href).href : 'https://dmike1379.github.io/cutesy-town/') + '?back=' + back;
}
function backToTown() {
  const u = townUrl();
  if (FAKE && window.__napkinNoNav) { window.__napkinWent = u; return; }   // tests: record, don't leave
  location.assign(u);                                                    // the room is left by the pagehide handler
}
if (FROM_TOWN) {
  const sb = document.createElement('button');
  sb.id = 'townBack'; sb.type = 'button'; sb.textContent = '\u2190 Back to town'; sb.onclick = backToTown;
  document.querySelector('#start .card').prepend(sb);
  const cb = document.createElement('button');
  cb.id = 'townChip'; cb.className = 'chip'; cb.type = 'button'; cb.textContent = '\u{1F3E0}'; cb.title = 'Back to town'; cb.setAttribute('aria-label', 'Back to town'); cb.onclick = backToTown;
  $('roomChip').before(cb);
}

// =====================================================================
// start screen: Google sign-in is required to Start or Join a room, and the person must be on Mike's list.
// A ?room=CODE link goes to sign-in first, then straight into that room.
// =====================================================================
const codeIn = $('code');
let wantRoom = params.get('room') ? N.cleanCode(params.get('room')) : '';   // the room a link asked for (joined after sign-in)
if (!N.validCode(wantRoom)) wantRoom = '';
if (wantRoom) codeIn.value = wantRoom;
function refreshStart() {
  $('joinBtn').disabled = !user || !N.validCode(N.cleanCode(codeIn.value));
}
codeIn.addEventListener('input', () => { codeIn.value = N.cleanCode(codeIn.value).slice(0, 16); refreshStart(); });
codeIn.addEventListener('keydown', e => { if (e.key === 'Enter' && !$('joinBtn').disabled) $('joinBtn').click(); });

// the database and the sign-in: real Firebase or the test fakes. Loaded when the page opens, because the Google window may
// only open straight from the tap (a browser blocks it after a wait).
const SDK = 'https://www.gstatic.com/firebasejs/10.12.2/';
let dbPromise = null;
let auth = null;                                   // {onUser(fn), signIn(), signOut()} once loaded
function addScript(src) {
  return new Promise((ok, bad) => { const s = document.createElement('script'); s.src = src; s.async = false;
    s.onload = () => ok(); s.onerror = () => bad(new Error('load ' + src)); document.head.appendChild(s); });
}
function getDb() {
  if (dbPromise) return dbPromise;
  if (FAKE) {
    dbPromise = (N.FakeStore ? Promise.resolve() : addScript('js/fakedb.js')).then(() => {
      if (!window.__napkinFakeStore) {
        window.__napkinFakeStore = new N.FakeStore();
        // tests only (?fake=1&fakekeep=1): the fake database survives a reload of this tab
        if (params.get('fakekeep') === '1' && tabStore) {
          try { window.__napkinFakeStore.data = JSON.parse(tabStore.getItem('napkin_fake_data') || 'null'); } catch (e) { /* ignore */ }
          addEventListener('pagehide', () => { try { tabStore.setItem('napkin_fake_data', JSON.stringify(window.__napkinFakeStore.data)); } catch (e) { /* ignore */ } });
        }
      }
      auth = new N.FakeAuth(params.get('fakekeep') === '1' ? tabStore : null);
      return { db: window.__napkinFakeStore.client(), TS: N.FAKE_TS };
    });
  } else {
    dbPromise = (window.firebase && window.firebase.database && window.firebase.auth ? Promise.resolve() :
      addScript(SDK + 'firebase-app-compat.js').then(() => addScript(SDK + 'firebase-auth-compat.js')).then(() => addScript(SDK + 'firebase-database-compat.js')))
      .then(() => {
        const cfg = window.FAMILY_GAMES_FIREBASE;
        if (!cfg) throw new Error('no config');
        let app; try { app = firebase.app('napkin'); } catch (e) { app = firebase.initializeApp(cfg, 'napkin'); }
        auth = googleAuth(app.auth());
        return { db: app.database(), TS: firebase.database.ServerValue.TIMESTAMP };
      });
  }
  dbPromise.catch(() => { dbPromise = null; });
  return dbPromise;
}
// Google sign-in in a popup window, on every device. Not the redirect way: the page is on github.io and Firebase's sign-in page is
// on firebaseapp.com, and today's browsers do not let those two share storage, so a redirect comes back signed out.
// The sign-in is remembered on the device (Firebase keeps it) until Sign out.
function googleAuth(fa) {
  const google = new firebase.auth.GoogleAuthProvider();
  google.setCustomParameters({ prompt: 'select_account' });
  return {
    onUser: f => fa.onAuthStateChanged(u => f(u ? { uid: u.uid, email: u.email || '', name: u.displayName || '' } : null)),
    signIn: () => fa.signInWithPopup(google),
    signOut: () => fa.signOut()
  };
}
function withTimeout(p, ms) { return Promise.race([p, new Promise((_, bad) => setTimeout(() => bad(new Error('timeout')), ms))]); }

// =====================================================================
// Sign in with Google, recent parts, history. The page only shows the right screen; the database rules do the locking:
// someone who is not on Mike's list can read and write nothing, whatever the page does.
// =====================================================================
const APP_MODE = (() => { try { return matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches || navigator.standalone === true; } catch (e) { return false; } })();
let google = null;               // {uid, email, name} of the Google account signed in on this device (maybe not on the list)
let user = null;                 // {key: uid, name} once the database let them in
let userRec = null;              // the loaded record (rooms, prefs), or null
let features = {};               // feature packs switched on for this account (N.features: {room: true|false}); only the secret sets them
let historyOk = true;
let histList = [];
let gate = 'wait';               // wait (loading or checking) | out (signed out) | no (not on the list) | fail (no internet) | in
try { if (store) store.removeItem('napkin_user'); } catch (e) { /* the old name + PIN sign-in */ }
function siMsg(t, bad) { $('siMsg').textContent = t; $('siMsg').classList.toggle('bad', !!bad); }
function hMsg(t, bad) { $('hmsg').textContent = t; $('hmsg').classList.toggle('bad', !!bad); }
function showHome(g) {
  if (g) gate = g;
  $('start').classList.toggle('signed', !!user);
  $('home').hidden = gate !== 'in'; $('noaccess').hidden = gate !== 'no'; $('signin').hidden = gate === 'in' || gate === 'no';
  $('gBtn').hidden = gate === 'fail'; $('retryBtn').hidden = gate !== 'fail'; $('gBtn').disabled = gate !== 'out';
  if (user) $('hello').textContent = 'Signed in as ' + user.name;
  if (gate === 'no') $('naMail').textContent = google ? google.email : '';
  if (gate === 'wait') siMsg('One moment...');
  else if (gate === 'fail') siMsg('Could not reach the server. Check the internet.', true);
  else if (gate === 'out' && !$('siMsg').classList.contains('bad')) siMsg(wantRoom ? 'Sign in to join room ' + wantRoom + '.' : '');
  $('appHint').hidden = !(APP_MODE && gate === 'out');
  refreshStart();
}
// a ?room=CODE link: once signed in, straight into that room (once)
function goWanted() {
  if (!user || !wantRoom || room) return false;
  const c = wantRoom; wantRoom = '';
  codeIn.value = c; refreshStart(); enter('join');
  return true;
}
// the list said no (never added, or taken off it)
function notOnList() { user = null; userRec = null; prefsReady = false; $('history').hidden = true; showHome('no'); }
function itemButton(r, meta) {
  const li = document.createElement('li'), b = document.createElement('button'), a = document.createElement('span'), m = document.createElement('span');
  b.type = 'button'; b.dataset.code = r.code;
  a.className = 'rn'; a.textContent = r.name || 'Untitled part';
  m.className = 'rm'; m.textContent = meta;
  b.append(a, m); b.onclick = () => rejoin(r.code);
  li.append(b); return li;
}
function renderRecent() {
  const ol = $('recent'); ol.textContent = '';
  if (!userRec) return;
  N.recentRooms(userRec.rooms).forEach(r => ol.append(itemButton(r, 'Room ' + r.code + ' \u00b7 ' + N.agoText(r.last))));
}
function gotRecord(db, rec) {
  historyOk = true; userRec = rec;
  setFeatures(N.features(rec));
  applyPrefs(rec.prefs); prefsReady = true;
  if ($('hmsg').classList.contains('bad')) hMsg('');
  renderRecent();
  const extra = N.extraRooms(rec.rooms);   // keep the record small: the newest HISTORY_MAX rooms
  if (extra.length) N.dropRooms(db, user, extra).catch(() => { /* fine */ });
}
async function loadRecord() {
  if (!user) return;
  try {
    const { db } = await withTimeout(getDb(), 20000);
    const rec = await withTimeout(N.loadUser(db, user.key), 15000);
    if (user && rec) gotRecord(db, rec);
  } catch (e) {
    if (N.isDenied(e)) notOnList();
    else hMsg('Could not load your parts. Check the internet.', true);
  }
}
// signed in with Google: does the database let this person in?
async function checkAccess() {
  const g = google;
  if (!g) return;
  showHome('wait');
  try {
    const { db } = await withTimeout(getDb(), 20000);
    const p = await withTimeout(N.openPerson(db, g), 20000);
    if (google !== g) return;      // signed out or switched meanwhile
    if (FAKE_FX.length) {   // tests and the LAN preview only: switch features on in the in-memory test database
      const fx = {}; FAKE_FX.forEach(k => { fx[k] = true; }); window.__napkinFakeStore.write([['napkin/people/' + p.key + '/fx', fx]]); p.rec.fx = fx;
    }
    user = { key: p.key, name: p.name };
    showHome('in'); hMsg(p.created ? 'Welcome, ' + p.name + '.' : '');
    gotRecord(db, p.rec);
    goWanted();
  } catch (e) {
    if (google !== g) return;
    if (N.isDenied(e)) notOnList(); else showHome('fail');
  }
}
function onGoogle(g) {
  if (g && google && g.uid === google.uid && user) return;   // the same person again (a token refresh)
  if (room) $('leave').onclick();
  google = g; user = null; userRec = null; histList = []; setFeatures({});
  prefsReady = false; clearTimeout(prefsTimer); pendingCam = null; myView = {}; $('reopen').hidden = true;
  $('history').hidden = true; $('recent').textContent = ''; hMsg(''); $('startMsg').textContent = '';
  if (g) checkAccess(); else showHome('out');
}
const SIGNIN_ERR = {
  'auth/popup-closed-by-user': 'The Google window was closed. Tap to try again.',
  'auth/cancelled-popup-request': '',
  'auth/popup-blocked': 'The browser blocked the Google window. Allow pop-ups for this page, then tap again.',
  'auth/operation-not-supported-in-this-environment': 'Google sign-in does not work in this window. Open the page in Safari or Chrome.',
  'auth/unauthorized-domain': 'This web address is not switched on for sign-in yet. Tell Mike.',
  'auth/operation-not-allowed': 'Google sign-in is not switched on yet. Tell Mike.',
  'auth/configuration-not-found': 'Google sign-in is not switched on yet. Tell Mike.',
  'auth/network-request-failed': 'Could not reach Google. Check the internet and try again.'
};
// the Google window must open straight from the tap: no waiting before signIn()
$('gBtn').onclick = () => {
  if (!auth) return;
  siMsg('Choose your account in the Google window.');
  auth.signIn().catch(e => { const m = SIGNIN_ERR[e && e.code]; siMsg(m === undefined ? 'Could not sign in. Try again.' : m, true); });
};
function startSignIn() {
  showHome('wait');
  withTimeout(getDb(), 20000).then(() => { if (!auth.heard) { auth.heard = true; auth.onUser(onGoogle); } else if (google) checkAccess(); else showHome('out'); }, () => showHome('fail'));
}
function signOut(msg) { if (auth) auth.signOut().then(() => siMsg(msg || 'Signed out.'), () => siMsg('Could not sign out. Try again.', true)); }
$('retryBtn').onclick = startSignIn;
$('naRetry').onclick = checkAccess;
$('naOut').onclick = () => signOut(' ');
$('soBtn').onclick = async () => { await flushPrefs(); signOut(); };
$('newBtn').onclick = () => { if (!$('newBtn').disabled) enter('start'); };
function rejoin(code) { $('history').hidden = true; codeIn.value = code; refreshStart(); enter('join'); }
function renderHistory() {
  const ol = $('hlist'), shown = N.searchHistory(histList, $('hsearch').value);
  ol.textContent = '';
  shown.forEach(r => ol.append(itemButton(r, 'Room ' + r.code + ' \u00b7 ' + N.historyDates(r.last)[0] + (r.people.length ? ' \u00b7 ' + r.people.join(', ') : ''))));
  $('hnone').hidden = shown.length > 0 || !histList.length;
  if (!histList.length) { $('hnone').hidden = false; $('hnone').textContent = historyOk ? 'No parts yet.' : 'History unavailable.'; }
  else $('hnone').textContent = 'Nothing found.';
}
$('histBtn').onclick = async () => {
  $('history').hidden = false; $('hsearch').value = ''; $('hlist').textContent = ''; $('hnone').hidden = false; $('hnone').textContent = 'Loading...';
  try {
    const { db } = await withTimeout(getDb(), 20000);
    const rec = await withTimeout(N.loadUser(db, user.key), 15000);
    userRec = rec || userRec;
    histList = await withTimeout(N.loadHistory(db, rec && rec.rooms), 20000);
  } catch (e) { histList = []; if (N.isDenied(e)) { notOnList(); return; } }
  renderHistory();
};
$('hsearch').addEventListener('input', renderHistory);
$('hclose').onclick = () => { $('history').hidden = true; };
// in a room: my history gets it and its member list gets me (failures only turn history off)
function noteMine(r) {
  if (!user) return;
  const u = user;
  getDb().then(({ db, TS }) => withTimeout(N.noteRoom(db, u, r.code, (r.model && r.model.name) || '', TS), 15000))
    .then(() => { historyOk = true; }, e => { if (N.isDenied(e)) historyOk = false; });
}
let namedPart = '';
function notePart(r) {
  const nm = r && r.model && r.model.name;
  if (!user || !historyOk || !nm || namedPart === r.code + '/' + nm) return;
  namedPart = r.code + '/' + nm;
  const u = user;
  getDb().then(({ db }) => N.notePartName(db, u, r.code, nm)).catch(() => { /* history only */ });
}
// "Remember my view" (N-63): signed in, the last room, the 3D camera, the divider, picture in picture, the keyboard and
// the chat/feature folds go to users/<key>/prefs (small values only, see N.viewPrefs), 2 s after the last change.
// After sign-in they come back on this device, and Start offers "Back to <last room>" (the camera returns there).
// Signed out, each device keeps its own (localStorage) as before.
let prefsReady = false, prefsTimer = 0, pendingCam = null, myView = {};
function viewNow() {
  const st = N.readPrefs(myView);
  // the saved camera belongs to the saved room: a new room without a model yet has none (no stale view)
  const o = { room: room ? room.code : st.room, cam: room && room.code !== st.room ? null : st.cam, split: lay.split, pip: { on: !!lay.pip, big: lay.big, box: lay.pipBox }, kb, chat: chatOpen, ftree: ftOpen, unit, snap: snapOn };
  if (room && model.children.length) o.cam = { p: cam.position.toArray(), t: controls.target.toArray() };
  return N.viewPrefs(o);
}
function savePrefsSoon() {
  if (!user || !prefsReady || !historyOk) return;
  clearTimeout(prefsTimer); prefsTimer = setTimeout(flushPrefs, 2000);
}
function flushPrefs() {
  clearTimeout(prefsTimer);
  if (!user || !prefsReady || !historyOk) return Promise.resolve(false);
  const u = user, o = viewNow();
  if (!o.cam && myView.cam) o.cam = '';   // drop the old room's camera (an empty text = none; update would keep it otherwise)
  myView = Object.assign({}, myView, o);
  if (!myView.cam) delete myView.cam;
  return getDb().then(({ db }) => N.savePrefs(db, u, o)).then(() => true, () => false);
}
function applyPrefs(prefs) {
  const st = N.readPrefs(prefs);
  myView = N.viewPrefs(Object.assign({}, st));
  if (st.split !== null) lay.split = st.split;
  if (st.pip) { lay.pip = st.pip.on; lay.big = st.pip.big; lay.pipBox = st.pip.box; }
  if (st.split !== null || st.pip) applyLayout();
  if (st.kb) { kb = Object.assign({ float: false, x: 0, y: 0, w: 420, h: 360 }, st.kb); kbApply(); try { if (store) store.setItem(KB_KEY, JSON.stringify(kb)); } catch (e) { /* ignore */ } }
  if (st.chat !== null) { chatOpen = st.chat; try { if (store) store.setItem(CHAT_KEY, chatOpen ? 'open' : 'shut'); } catch (e) { /* ignore */ } showChat(); }
  if (st.ftree !== null) { ftOpen = st.ftree; try { if (store) store.setItem(FT_KEY, ftOpen ? 'open' : 'shut'); } catch (e) { /* ignore */ } ftApply(); }
  if (st.unit) setUnit(st.unit, true);   // the in | mm toggle follows the account
  if (st.snap !== null) { snapOn = st.snap; try { if (store) store.setItem(SNAP_KEY, snapOn ? 'snap' : 'free'); } catch (e) { /* ignore */ } refreshPens(); }
  pendingCam = st.room && st.cam ? { code: st.room, p: st.cam.p, t: st.cam.t } : null;
  const rb = $('reopen');
  rb.hidden = !st.room;
  if (st.room) {
    const r = userRec && userRec.rooms && userRec.rooms[st.room], nm = r && typeof r.name === 'string' && r.name ? r.name : '';
    rb.textContent = N.backLabel(nm, st.room); rb.title = rb.textContent;
    rb.dataset.code = st.room;
  }
}
// the saved camera, once this room's model is up (a new model frames itself first)
function camBack() {
  if (!pendingCam || !room || pendingCam.code !== room.code || !model.children.length) return false;
  cam.position.fromArray(pendingCam.p); controls.target.fromArray(pendingCam.t); cam.up.set(0, 0, 1); controls.update();
  pendingCam = null; return true;
}
$('reopen').onclick = () => { if ($('reopen').dataset.code) rejoin($('reopen').dataset.code); };
startSignIn();

// =====================================================================
// Feature packs: extra tools switched on per account (napkin/people/<uid>/fx, set only with the database secret by
// napkin_admin.py feature ...). Napkin's own tools are on for everyone. A pack's button exists only when it is on, and its
// code is loaded only then. First pack: Room (N-72): photo sphere -> floor plan on the napkin.
// =====================================================================
function setFeatures(f) {
  features = f || {};
  const btn = $('roomTool');
  if (features.room && !btn) {
    const b = document.createElement('button');
    b.id = 'roomTool'; b.className = 'tool'; b.type = 'button'; b.textContent = 'Room';
    b.title = 'Room: a photo sphere of a room becomes a floor plan on the napkin';
    b.disabled = !(room && room.canDraw()); b.hidden = !!(room && room.frozen);
    b.onclick = openRoomTool;
    $('hole').after(b);
  } else if (!features.room && btn) {
    if (window.NapkinRoomTool) window.NapkinRoomTool.close();
    btn.remove();
  }
}
let roomToolLoad = null;
function openRoomTool() {
  if (!features.room || !room || !room.canDraw()) return;
  if (room.frozen) { status('Close the still first: the room plan goes on the hand sketch.'); return; }
  closeMenus();
  if (!roomToolLoad) roomToolLoad = (N.RoomMath ? Promise.resolve() : addScript('js/roommath.js')).then(() => window.NapkinRoomTool ? null : addScript('js/roomtool.js'));
  roomToolLoad.then(() => window.NapkinRoomTool.open({ onPlace: placeRoom }), () => { roomToolLoad = null; status('Could not load Room. Check the internet and try again.'); });
}
// "Put on napkin": the plan lands on this room's sketch for everyone (lines, Napkin dimensions with the wall lengths, labels),
// at 1 foot = one 10 mm grid square, in the middle of what the sketch shows now; then the sketch frames it.
function placeRoom(R) {
  if (!room || !room.canDraw()) { status('You no longer have the pen: the room plan was not put on the napkin.'); return true; }
  if (room.frozen) { status('Close the still first: the room plan goes on the hand sketch.'); return true; }
  const W = pad.clientWidth || 400, H = pad.clientHeight || 400;
  const plan = N.RoomMath.toSketch(R, (W / 2 - v.x) / v.s, (H / 2 - v.y) / v.s);
  if (!plan) return false;
  try {
    plan.lines.forEach(l => room.addShape({ k: 'l', p: l, c: 'k' }));
    plan.dims.forEach(d => room.addDim({ k: d.k, p: d.p, q: d.q, z: d.z, v: d.v }));
    plan.labels.forEach(L => room.addLabel(L.text, L.x, L.y, L.z, 'k', 's'));
  } catch (e) { status('You no longer have the pen: the room plan was only partly put on the napkin.'); return true; }
  // frame the plan, below the pen section (upper right of the sketch) so it covers none of it
  // (either below it or left of it, whichever shows the plan bigger)
  const pr = $('pens').getBoundingClientRect(), lr = pad.getBoundingClientRect(), b = plan.box, bw = b[2] - b[0], bh = b[3] - b[1];
  const shown = !!$('pens').offsetParent && pr.width > 0;
  const fit = (x0, y0, x1, y1) => ({ x0, y0, x1, y1, s: Math.min(20, Math.max(0.2, Math.min((x1 - x0) / bw, (y1 - y0) / bh))) });
  const below = fit(0, shown ? Math.max(0, pr.bottom - lr.top + 6) : 0, W, H), left = fit(0, 0, shown ? Math.max(40, pr.left - lr.left - 6) : W, H);
  const f = below.s >= left.s ? below : left, s = f.s;
  v.s = s; v.x = (f.x0 + f.x1) / 2 - (b[0] + b[2]) / 2 * s; v.y = (f.y0 + f.y1) / 2 - (b[1] + b[3]) / 2 * s; redraw();
  setMode('draw', true);
  status('Room plan on the napkin: ' + plan.lines.length + ' walls, ' + Math.round(plan.area) + ' sq ft, 1 square = 1 ft. Undo takes it back one piece at a time; Clear removes it all.');
  return true;
}

async function enter(mode) {
  if (!user) return;   // signed in and on the list: no guest rooms
  const name = user.name;
  try { if (store) store.setItem(NAME_KEY, name); } catch (e) { /* ignore */ }
  $('joinBtn').disabled = $('newBtn').disabled = true;
  $('startMsg').textContent = mode === 'start' ? 'Making a room...' : 'Joining...';
  try {
    const { db, TS } = await withTimeout(getDb(), 20000);
    const me = { id: N.deviceId(tabStore), name, uid: user.key };
    room = await withTimeout(N.openRoom(db, { mode, code: mode === 'join' ? codeIn.value : null, me, TS, onChange }), 20000);
    window.__napkinRoom = room;
    noteMine(room);
    try { const u = new URL(location.href); u.searchParams.set('room', room.code); history.replaceState(null, '', u); } catch (e) { /* ignore */ }
    $('start').hidden = true; $('app').hidden = false;
    $('roomCode').textContent = room.code;
    setHalf(savedHalf(room.code));
    sizePad(); sizeView(); refreshAll(); camBack(); savePrefsSoon();
    status(room.canDraw() ? `Room ${room.code} is ready. Share the code. You have the pen: draw a shape (grid = ${N.gridSpec(unit).name}).`
      : `Joined room ${room.code}. ${room.penName() || 'Someone'} has the pen. Pinch or wheel to zoom; drag to look around.`);
    if (room.reclaimed) status('Welcome back: the pen is yours again.');   // the pen came back while joining
  } catch (e) {
    const m = String(e && e.message || e);
    $('startMsg').textContent =
      m === 'noroom' ? 'No room with that code. Check the letters.' :
      m === 'taken' ? 'Could not get a free code. Try again.' :
      m === 'badcode' ? 'A code is 4 letters.' :
      N.isDenied(e) ? 'The server said no. Ask Mike to check that you are on the list.' :
      'Could not reach the room server. Check the internet and try again.';
    room = null;
    refreshStart();
  }
  $('newBtn').disabled = false;
}
$('joinBtn').onclick = () => enter('join');
$('leave').onclick = async () => {
  if (!room) return;
  flushPrefs();   // signed in: the last room and its view are saved now (not 2 s later)
  const r = room; room = null; setRead(false); setHalf('3d');
  if (window.NapkinRoomTool) window.NapkinRoomTool.close();
  try { await r.leave(); } catch (e) { /* ignore */ }
  setMode('draw');
  shownInitial = false; lastPen = null; declinedSeen = false; clearTimeout(declineTimer); $('asks').hidden = true; wasFrozen = false; sketchView = null; stillSrc = null; bgSrc = null; bgImg = null; pdfDoc = null; $('pages').hidden = true; v.s = 1; v.x = 0; v.y = 0; show({ parts: [] }, '#9aa3ad', '3D', null); waitDone = 0; showBuilding(null); selId = null; showProp(); chatForce = false; $('cin').value = ''; replyAnswers = null; $('vmenu').hidden = true; showChat();
  $('app').hidden = true; $('start').hidden = false; $('startMsg').textContent = 'You left the room. Its sketch stays.';
  try { const u = new URL(location.href); u.searchParams.delete('room'); history.replaceState(null, '', u); } catch (e) { /* ignore */ }   // a reload stays out
  closeMenus();
  codeIn.value = r.code; refreshStart();
  if (user) loadRecord();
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
  if (kind === 'strokes' || kind === 'shapes') snapCache = null;      // lines moved, added or erased: snap to where they are now
  if (kind === 'redo') return refreshRedo();
  if (kind === 'denied') { status('The server no longer accepts your changes. Leave the room and sign in again, or ask Mike.'); return; }
  if (kind === 'strokes' || kind === 'labels' || kind === 'dims' || kind === 'shapes') redraw();
  else if (kind === 'frozen') frozenChanged();
  else if (kind === 'bg') { refreshPen(); redraw(); }
  else if (kind === 'people' || kind === 'pen' || kind === 'requests') { refreshPen(); if (kind === 'pen') { propAccess(); showChat(); } }
  else if (kind === 'reclaimed') status('Welcome back: the pen is yours again.');
  else if (kind === 'chat') showChat();
  else if (kind === 'depth') showDepth();
  else if (kind === 'raw') { /* old rooms only: the instant gray shape is no longer shown (see showRawFallback) */ }
  else if (kind === 'wait') refreshBuilding();
  else if (kind === 'model') {
    notePart(r);
    if (extra) return showInitial(r);
    if (N.hasModel(r.model)) {
      if (half === 'chat') $('half3d').classList.add('new');      // a dot on 3D: a new model is behind the chat
      if (r.wait) waitDone = r.wait.n;     // this model answers the request that is pending
      status(r.model.note || 'The model from Claude is up.'); showModel(r.model); refreshBuilding();
    } else if (!r.model) clearedView(r);
  } else if (kind === 'status') status(r.online ? 'Back online.' : 'Offline: changes will send when the connection is back.');
}
function clearedView(r) {
  shownInitial = false; show({ parts: [] }, '#9aa3ad', '3D', null);
}
function showInitial(r) {
  if (shownInitial && model.children.length) return;
  if (N.hasModel(r.model)) { showModel(r.model); shownInitial = true; }
  refreshBuilding();
}
// "Claude is building...": centered in the 3D pane for everyone while a request waits for its model (5 min, then a hint)
let waitDone = 0, buildTimer = null, clockSkew = 0;
function refreshBuilding() {
  const r = room;
  const w = r && r.wait && r.wait.n > waitDone ? r.wait : null;
  const st = w ? N.waitState(w, r.serverNow() + clockSkew) : null;
  if (st) st.k = w.k;
  showBuilding(st);
}
// the Make it 3D button shows progress (scrolling stripes, "Building...") and the 3D pane shimmers while Claude builds
// (a question for Claude, k = 'ask', shimmers the pane but does not turn the button to "Building...")
function showWorking(on, build) {
  const g = $('go');
  if (g.classList.contains('building') !== build) { g.classList.toggle('building', build); g.textContent = build ? 'Building...' : 'Make it 3D'; }
  right.classList.toggle('waiting', on);
}
// an instant press response (a quick pulse), even before the request is written
function pressFlash(el) { el.classList.remove('pressed'); void el.offsetWidth; el.classList.add('pressed'); clearTimeout(el._pt); el._pt = setTimeout(() => el.classList.remove('pressed'), 450); }
function showBuilding(st) {
  const el = $('building');
  el.hidden = !st;
  showWorking(!!st && st.state === 'building', !!st && st.state === 'building' && st.k !== 'ask');
  if (!st) { clearInterval(buildTimer); buildTimer = null; return; }
  el.classList.toggle('late', st.state === 'late');
  $('btext').textContent = st.state === 'late' ? "Claude didn't answer. Is the home PC running?" : st.k === 'ask' ? 'Claude is thinking...' : 'Claude is building...';
  $('btime').textContent = st.state === 'late' ? '' : (st.secs < 60 ? st.secs + ' s' : Math.floor(st.secs / 60) + ' min ' + (st.secs % 60) + ' s');
  if (!buildTimer) buildTimer = setInterval(refreshBuilding, 1000);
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
function refreshAll() { frozenChanged(); refreshPen(); redraw(); if (room) { showDepth(); showInitial(room); } showChat(); propAccess(); refreshPens(); }
function refreshPen() {
  if (!room) return;
  const mine = room.canDraw(), who = room.penName();
  const here = Object.keys(room.people).length;
  $('penChip').textContent = (mine ? 'Pen: you' : 'Pen: ' + (who || 'nobody')) + ' \u00b7 ' + here + ' here';
  $('takePen').hidden = !room.canTakePen();
  for (const el of document.querySelectorAll('.tool')) el.disabled = !mine;
  refreshRedo();
  // without the pen the bar shows only what a viewer can use; the full toolbar comes back with the pen
  $('bar').classList.toggle('viewer', !mine); $('app').classList.toggle('viewer', !mine);
  refreshRequests(mine);
  const fr = !!room.frozen;
  $('go').hidden = fr; $('freeze').hidden = fr; $('send').hidden = !fr; $('unfreeze').hidden = !fr;
  // background drawing: add one any time on the sketch; Set scale and Remove only when there is one
  for (const id of ['photo', 'open', 'paste', 'dim', 'hole', 'shLine', 'shRect', 'shCircle']) $(id).hidden = fr;   // dimensions, holes and shapes belong to the hand sketch
  if ($('roomTool')) $('roomTool').hidden = fr;
  if (window.NapkinRoomTool && window.NapkinRoomTool.isOpen() && (!mine || fr)) window.NapkinRoomTool.close();
  if (fr && (dimming || holing || shaping)) setMode('draw', true);
  $('setScale').hidden = $('removeBg').hidden = fr || !room.bg;
  if (scaling && (!mine || !room.bg || fr)) setMode('draw', true);
  if (lastPen !== null && lastPen !== room.pen) {
    if (mine) status('You have the pen now. Draw, type, move or erase.');
    else status((who || 'Nobody') + ' has the pen.');
  }
  if (!mine && (erasing || typing || moving || dimming || holing || labelEdit || shaping || handing)) setMode('draw', true);
  if (!mine) { cur = null; drag = null; $('confirm').hidden = true; $('pages').hidden = true; }
  lastPen = room.pen;
  if (!$('people').hidden) fillPeople();
  pad.style.cursor = padCursor();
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
// eraser: 'r' rub out what is under the pen, 't' trim to the nearest crossing, 'w' the whole line. rub = the touch in progress
let eraseKind = 'r', rub = null;
let drag = null, moving = false, cur = null, erasing = false, typing = false, typed = '', holeDraft = null;
let scaling = null;                                 // "Set scale": {pts: [[x, y], ...]} while picking 2 points
let penColor = 'k';                                // 'k' black, 'r' red (redline: "change this")
// "Dim": dimension mode. dimKind: 's' Smart, 'h', 'v', 'a', 'r', 'd', 'g' (see logic.js). dimDraft: the drag being made;
// dimPick: angle picks so far; dimEdit: the id of the dim whose value the keypad is typing
let dimming = false, dimKind = 's', dimDraft = null, dimPick = null, dimEdit = null, snapCache = null;
const DIM_INK = '#0a6cff', DIM_GREY = '#8a96a3';
// "Hole": holing = the Hole tool is out; holeSet = what the next tap places; holeGroup = the callout group of this go
// (identical holes placed in one go share one callout); holeEdit = the group being changed (tapped an existing hole);
// holeDepth = the keypad is typing the depth. labelEdit: {id, layer} of a typed label being changed (tap a label)
let holing = false, holeSet = { k: 't', s: 'M5', f: 'p', d: '' }, holeGroup = null, holeEdit = null, holeDepth = false, labelEdit = null;
// N-66 shapes: shaping = a shape tool is on (shapeKind l | r | c), shapeDraft = the drag being made.
// N-67 Hand: one finger looks around (pans, pinch zooms), no ink. snapOn: shapes snap to the grid (else Freeform).
let shaping = false, shapeKind = 'l', shapeDraft = null, handing = false;
const SNAP_KEY = 'napkin_snap', UNIT_KEY = 'napkin_unit';
let snapOn = (() => { try { return store ? store.getItem(SNAP_KEY) !== 'free' : true; } catch (e) { return true; } })();
// the in | mm toggle: every typed length is typed and shown in it (kept in mm); hole data stays metric
let unit = (() => { try { return N.cleanUnit(store && store.getItem(UNIT_KEY)); } catch (e) { return 'mm'; } })();
const v = { s: 1, x: 0, y: 0 };                    // screen = world * s + (x, y). World px: 4 px = 1 mm
// which layer the left pane shows: 's' the hand sketch, or 'f' marks on a frozen still of the 3D view
const layer = () => (room && room.frozen ? 'f' : 's');
const INK = { k: '#111', r: '#d0021b' }, TEXT = { k: '#0a3d91', r: '#d0021b' };
function strokes() {
  if (!room) return [];
  const S = room.strokeList(layer()).map(s => (drag && drag.kind === 's' && drag.id === s.id) ? Object.assign({}, s, { pts: drag.pts }) : s);
  if (!rub || rub.layer !== layer()) return S;
  return S.filter(s => !rub.s[s.id]).concat(...['s', 'sh'].map(k => Object.keys(rub[k]).map(id => rub[k][id].map((pts, i) => ({ id: id + '~' + i, pts, c: rub.c[id], t: 0 })))).flat());   // being rubbed out
}
function labels() {
  if (!room) return [];
  return room.labelList(layer()).map(L => (drag && drag.kind === 'l' && drag.id === L.id) ? Object.assign({}, L, { x: drag.x, y: drag.y })
    : (labelEdit && labelEdit.id === L.id && typed) ? Object.assign({}, L, { text: typed }) : L);   // a label being changed shows the new text
}
function holes() {
  if (!room || layer() !== 's') return [];
  return room.holeList().map(h => (drag && drag.kind === 'h' && drag.id === h.id) ? Object.assign({}, h, { x: drag.x, y: drag.y }) : h);
}
function dims() {
  if (!room || layer() !== 's') return [];
  return room.dimList().map(d => Object.assign({}, d, { du: unit }, (drag && drag.kind === 'd' && drag.id === d.id) ? { q: drag.q } : {}));
}
function shapes() {
  if (!room || layer() !== 's') return [];
  return room.shapeList().filter(x => !(rub && rub.sh[x.id])).map(x => (drag && drag.kind === 'sh' && drag.id === x.id) ? Object.assign({}, x, { p: drag.p }) : x);
}
// the frozen still as a picture (loaded once per still)
let stillImg = null, stillSrc = null;
function still() {
  const f = room && room.frozen;
  if (!f) return null;
  if (stillSrc !== f.src) { stillSrc = f.src; stillImg = new Image(); stillImg.onload = () => redraw(); stillImg.src = f.src; }
  return stillImg.complete && stillImg.naturalWidth ? { img: stillImg, w: f.w, h: f.h } : { img: null, w: f.w, h: f.h };
}
// the background drawing as a picture (loaded once per picture); only on the hand sketch, never on a still
let bgImg = null, bgSrc = null;
function bgPic() {
  const b = room && room.bg;
  if (!b) return null;
  if (bgSrc !== b.src) { bgSrc = b.src; bgImg = new Image(); bgImg.onload = () => redraw(); bgImg.src = b.src; }
  return bgImg.complete && bgImg.naturalWidth ? { img: bgImg, x: b.x, y: b.y, s: b.s, w: bgImg.naturalWidth, h: bgImg.naturalHeight } : null;
}
function sizePad() {
  const r = pad.getBoundingClientRect(), d = devicePixelRatio || 1;
  pad.width = Math.max(1, r.width * d); pad.height = Math.max(1, r.height * d); redraw();
}
// bgp: the background drawing (under the grid and the marks), or null; D: dimensions (hand sketch only)
// gu: the grid's unit ('in' = 1/4 in squares, heavier every 1 in; else 10 mm squares). Only the screen follows the
// in | mm toggle; the pictures sent with a request keep the 10 mm grid the build side scales from.
function paint(c, view, w, h, dpr, S, L, pic, bgp, D, H, SH, gu) {
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.fillStyle = pic ? '#e9edf2' : '#fff'; c.fillRect(0, 0, w, h);
  c.setTransform(dpr * view.s, 0, 0, dpr * view.s, dpr * view.x, dpr * view.y);
  if (pic) {   // the frozen 3D still instead of grid paper
    if (pic.img) c.drawImage(pic.img, 0, 0, pic.w, pic.h); else { c.fillStyle = '#1d2126'; c.fillRect(0, 0, pic.w, pic.h); }
    paintMarks(c, view, S, L); return;
  }
  if (bgp) { c.drawImage(bgp.img, bgp.x, bgp.y, bgp.w * bgp.s, bgp.h * bgp.s); c.globalAlpha = 0.6; }
  const G = N.gridSpec(gu), step = G.sq * PX_PER_MM, x0 = -view.x / view.s, y0 = -view.y / view.s, x1 = x0 + w / view.s, y1 = y0 + h / view.s;
  c.lineWidth = 1 / view.s;
  const minor = view.s > 3 ? G.fine * PX_PER_MM : 0;   // 1 mm (or 1/16 in) lines when zoomed way in
  // lines by whole index (i * step), so inch steps (25.4 px) never drift
  if (minor) { c.strokeStyle = '#f3f6fa';
    for (let i = Math.floor(x0 / minor); i * minor < x1; i++) { const x = i * minor; c.beginPath(); c.moveTo(x, y0); c.lineTo(x, y1); c.stroke(); }
    for (let i = Math.floor(y0 / minor); i * minor < y1; i++) { const y = i * minor; c.beginPath(); c.moveTo(x0, y); c.lineTo(x1, y); c.stroke(); } }
  for (let i = Math.floor(x0 / step); i * step < x1; i++) { const x = i * step; c.strokeStyle = i % G.major ? '#e8eef5' : '#c9d6e6'; c.beginPath(); c.moveTo(x, y0); c.lineTo(x, y1); c.stroke(); }
  for (let i = Math.floor(y0 / step); i * step < y1; i++) { const y = i * step; c.strokeStyle = i % G.major ? '#e8eef5' : '#c9d6e6'; c.beginPath(); c.moveTo(x0, y); c.lineTo(x1, y); c.stroke(); }
  c.globalAlpha = 1;
  paintMarks(c, view, S, L, D, H, SH);
}
// holes, drafting style in blue: the hole circle, center lines past it, a 3/4 thread arc for a tapped hole,
// and one callout per group ("4X M5x0.8 THRU") on a leader from its first hole
const HOLE_Z = 18;
function paintHoles(c, view, H) {
  if (!H || !H.length) return;
  const lw = Math.max(1.2 / Math.max(view.s, 0.01), 1.2);
  c.save(); c.strokeStyle = DIM_INK; c.fillStyle = DIM_INK; c.lineWidth = lw; c.lineCap = 'butt';
  for (const h of H) {
    const r = N.holeDia(h) * PX_PER_MM / 2, R = N.holeMajor(h) * PX_PER_MM / 2, e = Math.max(R, r) + 6;
    c.fillStyle = 'rgba(10,108,255,.08)'; c.beginPath(); c.arc(h.x, h.y, r, 0, 2 * Math.PI); c.fill(); c.stroke();
    if (h.k === 't') { c.beginPath(); c.arc(h.x, h.y, R, 0, 1.5 * Math.PI); c.stroke(); }
    if (h.k === 'w') { c.beginPath(); c.arc(h.x, h.y, r * 0.55, 0, 2 * Math.PI); c.stroke(); }
    c.setLineDash([6, 3, 2, 3]); c.beginPath(); c.moveTo(h.x - e, h.y); c.lineTo(h.x + e, h.y); c.moveTo(h.x, h.y - e); c.lineTo(h.x, h.y + e); c.stroke(); c.setLineDash([]);
  }
  for (const co of N.holeCallouts(H)) {
    const b = N.holeCalloutBox(co, HOLE_Z);
    c.beginPath(); c.moveTo(b.lx, b.ly); c.lineTo(b.x, b.ty); c.stroke();
    const AL = HOLE_Z * 0.55, dx = b.lx - b.x, dy = b.ly - b.ty, L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L, AW = HOLE_Z * 0.18;
    c.fillStyle = DIM_INK; c.beginPath(); c.moveTo(b.lx, b.ly); c.lineTo(b.lx - ux * AL - uy * AW, b.ly - uy * AL + ux * AW); c.lineTo(b.lx - ux * AL + uy * AW, b.ly - uy * AL - ux * AW); c.closePath(); c.fill();
    c.fillStyle = 'rgba(255,255,255,.92)'; c.fillRect(b.x, b.y, b.w, b.h);
    c.fillStyle = DIM_INK; c.font = `600 ${HOLE_Z}px Consolas, monospace`; c.textAlign = 'left'; c.textBaseline = 'middle';
    c.fillText(co.text, b.tx, b.ty);
  }
  c.restore();
}
// one dimension, engineering style: extension lines, dimension line with arrows, the value in a white box.
// Blue when a value was typed (exact); the measured size in grey when not.
function paintDim(c, view, d, alpha) {
  const g = N.dimGeom(d), z = d.z || 20, ink = DIM_INK;
  c.save(); c.globalAlpha = alpha || 1;
  c.strokeStyle = ink; c.fillStyle = ink; c.lineWidth = Math.max(1.2 / Math.max(view.s, 0.01), z * 0.06); c.lineCap = 'butt';
  c.beginPath();
  for (const [a, b] of g.lines) { c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); }
  if (g.mark) for (const [a, b] of g.mark) { c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); }
  c.stroke();
  if (g.arc) { c.beginPath(); c.arc(g.arc.c[0], g.arc.c[1], g.arc.r, g.arc.a0, g.arc.a1, g.arc.a1 < g.arc.a0); c.stroke(); }
  const AL = z * 0.6, AW = z * 0.2;
  for (const { tip, dir } of g.arrows) {
    const bx = tip[0] - dir[0] * AL, by = tip[1] - dir[1] * AL;
    c.beginPath(); c.moveTo(tip[0], tip[1]); c.lineTo(bx - dir[1] * AW, by + dir[0] * AW); c.lineTo(bx + dir[1] * AW, by - dir[0] * AW); c.closePath(); c.fill();
  }
  const T = g.text;
  if (T) {
    c.fillStyle = 'rgba(255,255,255,.92)'; c.fillRect(T.x - T.w / 2, T.y - T.h / 2, T.w, T.h);
    c.fillStyle = T.typed ? ink : DIM_GREY; c.font = `600 ${z}px Consolas, monospace`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(T.text, T.x, T.y);
  }
  c.restore();
}
// S: [{pts, c}], L: labels with c. Black or red.
function paintMarks(c, view, S, L, D, H, SH) {
  c.lineWidth = 3 / Math.max(1, view.s); c.lineCap = c.lineJoin = 'round';
  for (const st of S) { c.strokeStyle = INK[st.c] || INK.k; c.beginPath(); st.pts.forEach((p, i) => i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])); c.stroke(); }
  for (const sh of SH || []) {   // basic shapes: exact lines, rectangles and circles in the pen color
    c.save(); if (sh.draft) c.globalAlpha = 0.55;
    c.strokeStyle = INK[sh.c] || INK.k; c.beginPath();
    if (sh.k === 'c') { const r = N.shapeRadius(sh); c.moveTo(sh.p[0][0] + r, sh.p[0][1]); c.arc(sh.p[0][0], sh.p[0][1], r, 0, 2 * Math.PI); }
    else N.shapePts(sh).forEach((p, i) => i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1]));
    c.stroke(); c.restore();
  }
  for (const d of D || []) paintDim(c, view, d);
  paintHoles(c, view, H);
  c.lineWidth = 3 / Math.max(1, view.s); c.lineCap = c.lineJoin = 'round';
  c.textBaseline = 'middle';
  for (const lb of L) { c.fillStyle = TEXT[lb.c] || TEXT.k; c.font = `600 ${lb.size}px Consolas, monospace`; c.fillText(lb.text, lb.x, lb.y); }
}
function redraw() {
  const S = strokes().map(s => ({ pts: s.pts, c: s.c })); if (cur) S.push({ pts: cur, c: penColor });
  const SH = shapes();
  if (shapeDraft && shapeDraft.b) { const d = N.shapeOk({ k: shapeKind, p: [shapeDraft.a, shapeDraft.b], c: penColor }); if (d) { d.draft = true; SH.push(d); } }
  paint(ctx, v, pad.clientWidth, pad.clientHeight, devicePixelRatio || 1, S, labels(), still(), layer() === 's' ? bgPic() : null, dims(), holes(), SH, unit);
  if (dimming) paintDimDraft();
  if (scaling && scaling.pts.length) {   // the points picked for "Set scale"
    const d = devicePixelRatio || 1, r = 10 / v.s, P = scaling.pts;
    ctx.setTransform(d * v.s, 0, 0, d * v.s, d * v.x, d * v.y);
    ctx.strokeStyle = '#e0119d'; ctx.lineWidth = 2 / v.s;
    ctx.beginPath(); P.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.stroke();
    for (const p of P) { ctx.beginPath(); ctx.moveTo(p[0] - r, p[1]); ctx.lineTo(p[0] + r, p[1]); ctx.moveTo(p[0], p[1] - r); ctx.lineTo(p[0], p[1] + r); ctx.stroke(); }
  }
}
// whole drawing at 1:1 scale, for the clean-up request (same scale whatever the zoom)
function snapshot() {
  const S = strokes().map(s => ({ pts: s.pts, c: s.c })), L = labels(), D = dims(), H = holes(), SH = shapes();
  const box = N.snapBox(S.map(s => s.pts).concat(SH.map(N.shapeExtent)).concat(D.map(N.dimExtent)).concat(H.length ? [N.holeExtent(H, HOLE_Z)] : []), L);
  if (!box) return { png: pad.toDataURL('image/png'), px_per_mm: PX_PER_MM };
  let k = 1;
  const big = Math.max(box.w, box.h); if (big > 4000) k = 4000 / big;   // very large drawings: shrink, and say so
  const off = document.createElement('canvas'); off.width = Math.ceil(box.w * k); off.height = Math.ceil(box.h * k);
  paint(off.getContext('2d'), { s: k, x: -box.x0 * k, y: -box.y0 * k }, off.width, off.height, 1, S, L, null, null, D, H, SH);
  return { png: off.toDataURL('image/png'), px_per_mm: PX_PER_MM * k, origin_px: [box.x0, box.y0] };
}
const toWorld = e => { const r = pad.getBoundingClientRect(); return [(e.clientX - r.left - v.x) / v.s, (e.clientY - r.top - v.y) / v.s]; };
function zoomAt(sx, sy, f) { const ns = Math.min(20, Math.max(0.2, v.s * f)); f = ns / v.s;
  v.x = sx - (sx - v.x) * f; v.y = sy - (sy - v.y) * f; v.s = ns; redraw(); }
const hitLabel = p => labels().slice().reverse().find(L => N.labelHit(L, p));
const hitStroke = p => strokes().slice().reverse().find(s => N.strokeHit(s.pts, p, v.s));
// a dimension touched at p: only on its value box (textOnly), or anywhere on it
const hitDim = (p, textOnly) => dims().slice().reverse().find(d => { const h = N.dimHit(d, p, v.s); return textOnly ? h === 'text' : !!h; });
const hitHole = p => holes().slice().reverse().find(h => N.holeHit(h, p, v.s));
const hitShape = p => shapes().slice().reverse().find(x => N.shapeHit(x, p, v.s));
// a straight line under p for the Angle dim: a freehand stroke, or a shape's line or rectangle edge
const hitLine = p => { const S = hitStroke(p); if (S) return S; const X = hitShape(p); return X && X.k !== 'c' ? { pts: N.shapePts(X) } : null; };
function eraseAt(p) {
  if (!room || !room.canDraw()) return;
  const hIds = holes().filter(h => N.holeHit(h, p, v.s)).map(h => h.id);   // one hole at a time (its callout count drops)
  if (hIds.length) { room.erase([], [], layer(), [], hIds.slice(-1)); return; }
  const sIds = strokes().filter(s => N.strokeHit(s.pts, p, v.s)).map(s => s.id);
  const lIds = labels().filter(L => N.labelHit(L, p)).map(L => L.id);
  const dIds = dims().filter(d => N.dimHit(d, p, v.s)).map(d => d.id);   // a whole dimension goes at once
  const shIds = shapes().filter(x => N.shapeHit(x, p, v.s)).map(x => x.id);
  if (sIds.length || lIds.length || dIds.length || shIds.length) room.erase(sIds, lIds, layer(), dIds, [], shIds);
}
const RUB_R = 11;   // rub-out radius on the screen, so zooming in makes it finer
function rubAt(p) {
  const r = RUB_R / v.s, take = (k, o, pts) => {
    let any = false; const left = (rub[k][o.id] || [pts]).flatMap(q => { const x = N.strokeRub(q, p, r); if (x) any = true; return x || [q]; });
    if (any) { rub[k][o.id] = left; rub.c[o.id] = o.c; } };
  room.strokeList(rub.layer).forEach(s => take('s', s, s.pts));
  if (rub.layer === 's') room.shapeList().forEach(x => take('sh', x, N.shapePts(x)));
}
function trimAt(p) {
  const S = hitStroke(p), X = !S && hitShape(p), o = S || X;
  if (!o) return;
  const others = strokes().filter(s => s !== S).map(s => s.pts).concat(shapes().filter(x => x.id !== o.id).map(x => N.shapePts(x)));
  room.cut({ [S ? 's' : 'sh']: { [o.id]: N.strokeTrim(S ? S.pts : N.shapePts(X), p, others) } }, layer());
}
function rubStart(e) { const p = toWorld(e); rub = { id: e.pointerId, p0: p, last: p, sx: e.clientX, sy: e.clientY, going: false, layer: layer(), s: {}, sh: {}, c: {} }; }
// nothing happens until the pen moves or lifts, so the first finger of a two-finger zoom erases nothing
function rubMove(e) {
  const p = toWorld(e);
  if (!rub.going && Math.hypot(e.clientX - rub.sx, e.clientY - rub.sy) < 4) return;
  rub.going = true;
  if (eraseKind === 'w') eraseAt(p);
  else if (eraseKind === 'r' && room.canDraw() && rub.layer === layer()) {
    const n = Math.max(1, Math.ceil(Math.hypot(p[0] - rub.last[0], p[1] - rub.last[1]) * v.s / (RUB_R / 2)));
    for (let i = 0; i <= n; i++) rubAt([rub.last[0] + (p[0] - rub.last[0]) * i / n, rub.last[1] + (p[1] - rub.last[1]) * i / n]);
    redraw();
  }
  rub.last = p;
}
function rubEnd(e) {
  const r = rub;
  try {
    if (e.type === 'pointerup' && room && room.canDraw() && r.layer === layer()) {
      const p = r.p0, one = hitHole(p) || hitLabel(p) || hitDim(p, true);
      if (r.going) { if (eraseKind === 'r') room.cut({ s: r.s, sh: r.sh }, r.layer); else if (eraseKind === 't') trimAt(toWorld(e)); }
      else if (eraseKind === 'w' || one) eraseOne(p, eraseKind !== 'w');   // a tap on text, a hole or a size takes it away in every mode
      else if (eraseKind === 't') trimAt(p);
      else { rubAt(p); room.cut({ s: r.s, sh: r.sh }, r.layer); }
    }
  } catch (err) { /* lost the pen */ }
  rub = null; redraw();
}
function eraseOne(p, single) {
  if (!single) { eraseAt(p); return; }
  const h = hitHole(p), L = !h && hitLabel(p), d = !h && !L && hitDim(p, true);
  room.erase([], L ? [L.id] : [], layer(), d ? [d.id] : [], h ? [h.id] : []);
}
// one finger / pen / mouse = draw or erase (pen holder) or look around (others); two fingers = pinch zoom + pan; wheel = zoom
const ptrs = new Map(); let pinch = null, pan = null;
function pinchState() { const [a, b] = [...ptrs.values()]; const r = pad.getBoundingClientRect();
  return { d: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2 - r.left, cy: (a.y + b.y) / 2 - r.top }; }
pad.addEventListener('pointerdown', e => {
  if (!room) return;
  try { pad.setPointerCapture(e.pointerId); } catch (err) { /* pointer already gone */ }
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (ptrs.size === 2) { cur = null; drag = null; pan = null; dimDraft = null; holeDraft = null; shapeDraft = null; rub = null; if (scaling) scaling.down = null; pinch = pinchState(); redraw(); return; }
  if (ptrs.size > 2 || e.button === 2) return;
  // Hand, a viewer, or the sketch is the small picture-in-picture window: look around only (pan; two fingers / wheel zoom), no ink, no tools
  if (!room.canDraw() || e.button === 1 || handing || $('left').classList.contains('small')) { pan = { x: e.clientX, y: e.clientY }; return; }
  // "Set scale": 2 taps on the drawing, then the keypad for the real distance.
  // A tap counts when the finger lifts, so a two-finger pinch to zoom in first does not leave a point.
  if (scaling) { if (scaling.pts.length < 2) scaling.down = { id: e.pointerId, p: toWorld(e) }; return; }
  if (holing) { holeDraft = { id: e.pointerId, p0: toWorld(e), sx: e.clientX, sy: e.clientY }; return; }
  if (shaping) { shapeDraft = { id: e.pointerId, a: shapeSnap(toWorld(e)), b: null }; return; }
  if (dimming) { const p = toWorld(e); dimDraft = { id: e.pointerId, p0: p, sx: e.clientX, sy: e.clientY, moved: false, a: snapAt(p), b: null, hit: hitDim(p, true) }; redraw(); return; }
  { const p = toWorld(e), HH = moving && hitHole(p);
    if (HH) { drag = { kind: 'h', id: HH.id, x: HH.x, y: HH.y, last: p, layer: layer() }; return; }
    const DT = moving && hitDim(p, true), L = !DT && (typing || moving) && hitLabel(p), S = moving && !DT && !L && hitStroke(p);
    const DL = moving && !DT && !L && !S && hitDim(p);
    if (DT || DL) { const d = DT || DL; drag = { kind: 'd', id: d.id, q: d.q.slice(), last: p, sx: e.clientX, sy: e.clientY, moved: false, text: !!DT, layer: layer() }; return; }
    if (L) { drag = { kind: 'l', id: L.id, x: L.x, y: L.y, last: p, sx: e.clientX, sy: e.clientY, moved: false, layer: layer() }; return; }
    if (S) { drag = { kind: 's', id: S.id, pts: S.pts.map(q => [q[0], q[1]]), last: p, layer: layer() }; return; }
    const X = moving && !DT && !L && !DL && hitShape(p);
    if (X) { drag = { kind: 'sh', id: X.id, p: X.p.map(q => [q[0], q[1]]), last: p, layer: layer() }; return; } }
  if (moving) return;
  if (typing) {
    if (labelEdit) { applyLabelEdit(); return; }   // a tap off the label being changed: keep the change
    if (typed.trim()) { const [x, y] = toWorld(e); room.addLabel(typed, x, y, 24 / v.s, penColor, layer()); typed = ''; showTyped(); }
    return;
  }
  if (erasing) rubStart(e); else cur = [toWorld(e)];
  if (cur) cur.sx = e.clientX, cur.sy = e.clientY;
});
pad.addEventListener('pointermove', e => {
  if (!ptrs.has(e.pointerId)) return;
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (ptrs.size === 2 && pinch) { const n = pinchState();
    v.x += n.cx - pinch.cx; v.y += n.cy - pinch.cy; zoomAt(n.cx, n.cy, n.d / (pinch.d || 1)); pinch = n; return; }
  if (ptrs.size === 1 && pan) { v.x += e.clientX - pan.x; v.y += e.clientY - pan.y; pan = { x: e.clientX, y: e.clientY }; redraw(); return; }
  if (ptrs.size === 1 && dimDraft && dimDraft.id === e.pointerId) { dimMove(e); return; }
  if (ptrs.size === 1 && shapeDraft && shapeDraft.id === e.pointerId) {
    shapeDraft.b = shapeSnap(toWorld(e));
    const d = N.shapeOk({ k: shapeKind, p: [shapeDraft.a, shapeDraft.b] });
    if (d) status(N.shapeText(d, unit) + (snapOn ? '' : ' (freeform)'));
    redraw(); return;
  }
  if (ptrs.size === 1 && drag) { const p = toWorld(e), dx = p[0] - drag.last[0], dy = p[1] - drag.last[1]; drag.last = p;
    if (drag.kind === 'l' || drag.kind === 'h') { drag.x += dx; drag.y += dy; if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 6) drag.moved = true; }
    else if (drag.kind === 'd') { drag.q[0] += dx; drag.q[1] += dy; if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 6) drag.moved = true; }
    else if (drag.kind === 'sh') drag.p = N.shapeMove(drag, dx, dy);
    else for (const q of drag.pts) { q[0] += dx; q[1] += dy; }
    redraw(); return; }
  if (ptrs.size !== 1 || typing || moving) return;
  if (erasing) { if (rub && rub.id === e.pointerId) rubMove(e); return; }
  if (cur) { cur.push(toWorld(e)); redraw(); }
});
function scaleTap(p) {
  scaling.pts.push(p);
  if (scaling.pts.length === 1) status('Set scale: now tap the second point.');
  else { typed = ''; showTyped(); keyset = NUM; buildKeys(); $('keys').hidden = false;
    status(scaleHint()); }
  redraw();
}
const end = e => {
  if (scaling && scaling.down && scaling.down.id === e.pointerId) { const d = scaling.down; scaling.down = null; if (e.type === 'pointerup' && scaling.pts.length < 2) scaleTap(d.p); }
  ptrs.delete(e.pointerId); if (ptrs.size < 2) pinch = null; pan = null;
  if (rub && rub.id === e.pointerId) rubEnd(e);
  if (holeDraft && holeDraft.id === e.pointerId) { const hd = holeDraft; holeDraft = null;
    if (e.type === 'pointerup' && room && room.canDraw() && Math.hypot(e.clientX - hd.sx, e.clientY - hd.sy) < 12) holeTap(hd.p0); }
  if (dimDraft && dimDraft.id === e.pointerId) { const dd = dimDraft; dimDraft = null; if (e.type === 'pointerup' && room && room.canDraw()) dimUp(dd, toWorld(e)); }
  if (shapeDraft && shapeDraft.id === e.pointerId) { const sd = shapeDraft; shapeDraft = null;
    if (e.type === 'pointerup' && room && room.canDraw()) {
      const b = sd.b || shapeSnap(toWorld(e)), d = N.shapeOk({ k: shapeKind, p: [sd.a, b], c: penColor });
      if (d) { try { room.addShape(d); status(N.shapeText(d, unit) + '. Undo takes it back.'); } catch (err) { /* lost the pen */ } }
      else status(SHAPE_HINT[shapeKind]);
    } }
  if (drag && room && room.canDraw()) {
    const d = drag; drag = null;
    try {
      if (d.kind === 'l') { if (d.moved || !typing) room.moveLabel(d.id, d.x, d.y, d.layer); else if (e.type === 'pointerup') openLabelEdit(d.id); }
      else if (d.kind === 'h') room.moveHole(d.id, d.x, d.y);
      else if (d.kind === 'sh') room.moveShape(d.id, d.p);
      else if (d.kind === 'd') { if (d.moved) room.moveDim(d.id, d.q); else if (d.text && e.type === 'pointerup') openDimEdit(d.id); }
      else room.moveStroke(d.id, d.pts, d.layer);
    } catch (err) { /* lost the pen mid-drag */ }
  }
  drag = null;
  if (cur && cur.length > 2 && room && room.canDraw()) { try { room.addStroke(cur, penColor, layer()); } catch (err) { /* lost the pen */ } }
  else if (cur && e.type === 'pointerup' && !erasing && room && room.canDraw() && Math.hypot(e.clientX - cur.sx, e.clientY - cur.sy) < 8) {
    const L = hitLabel(toWorld(e)); if (L) { cur = null; openLabelEdit(L.id); }   // a tap on typed text: change it
  }
  cur = null; redraw();
};
pad.addEventListener('pointerup', end); pad.addEventListener('pointercancel', end);
pad.addEventListener('wheel', e => { e.preventDefault(); const r = pad.getBoundingClientRect();
  zoomAt(e.clientX - r.left, e.clientY - r.top, e.deltaY < 0 ? 1.15 : 1 / 1.15); }, { passive: false });
pad.addEventListener('contextmenu', e => e.preventDefault());

function setMode(m, quiet) {
  erasing = m === 'erase'; rub = null; $('erasebar').hidden = !erasing; typing = m === 'type'; moving = m === 'move';
  shaping = m === 'shape'; handing = m === 'hand'; shapeDraft = null;
  dimming = m === 'dim'; dimDraft = null; dimPick = null; dimEdit = null;
  $('dimbar').hidden = !dimming; $('dim').classList.toggle('go', dimming);
  if (labelEdit || holeDepth) { typed = ''; showTyped(); }   // an abandoned text or depth edit leaves nothing to place
  holing = m === 'hole'; holeDraft = null; holeEdit = null; holeDepth = false; labelEdit = null; $('kdel').hidden = true;
  if (holing) { holeGroup = newGroup(); refreshHoleBar(); }
  $('holebar').hidden = !holing; $('hole').classList.toggle('go', holing);
  const wasScaling = !!scaling;
  scaling = m === 'scale' ? { pts: [] } : null;
  for (const k of ['erase', 'type', 'move']) $(k).classList.toggle('go', k === m);
  $('setScale').classList.toggle('go', m === 'scale');
  $('keys').hidden = !typing;
  $('kok').hidden = !scaling;
  $('khint').textContent = scaling ? scaleHint() : 'Type, then tap the sketch where it goes.';
  if (scaling || wasScaling) { typed = ''; showTyped(); redraw(); }
  pad.style.cursor = padCursor();
  refreshPens();
  if (shaping) { if (!quiet) status(SHAPE_HINT[shapeKind] + (snapOn ? ' Snaps to the grid.' : ' Freeform.')); return; }
  if (handing) { if (!quiet) status('Hand: one finger moves the sketch, two fingers zoom. No ink. Tap a pencil or a shape to draw again.'); return; }
  if (dimming) { refreshDimBar(); if (!quiet) status(DIM_HINT[dimKind]); return; }
  if (holing) { if (!quiet) status(holeHint()); return; }
  if (!quiet) status(scaling ? 'Set scale: tap 2 points on the drawing whose real distance you know.' : erasing ? ERASE_HINT[eraseKind] : typing ? 'Type: enter text, tap the sketch to place it. Drag any text to move it.' : moving ? 'Move: drag any line, shape or text.' : 'Draw mode.');
}
const ERASE_HINT = { r: 'Rub out: only what is under the pen goes. Zoom in for a finer eraser.', t: 'Trim: tap a piece of a line. It goes back to the nearest line that crosses it.', w: 'Whole line: touch a line and all of it goes.' };
const SHAPE_HINT = { l: 'Line: drag from one end to the other.', r: 'Rectangle: drag from one corner to the opposite corner.', c: 'Circle: drag from the center out.' };
const padCursor = () => room && !room.canDraw() ? 'grab' : handing ? 'grab' : erasing ? 'cell' : typing ? 'text' : moving ? 'move' : 'crosshair';
// the pen section: which pencil, shape or Hand is on; Snap / Freeform; in | mm
function refreshPens() {
  const drawing = !erasing && !typing && !moving && !dimming && !holing && !scaling && !shaping && !handing;
  $('black').classList.toggle('go', drawing && penColor === 'k'); $('red').classList.toggle('go', drawing && penColor === 'r');
  for (const b of document.querySelectorAll('#pens .shape')) b.classList.toggle('go', shaping && b.dataset.sk === shapeKind);
  $('hand').classList.toggle('go', handing);
  $('snap').textContent = snapOn ? 'Snap' : 'Freeform'; $('snap').classList.toggle('free', !snapOn);
  $('snap').title = snapOn ? 'Shapes snap to the grid (tap for Freeform)' : 'Freeform: shapes go exactly where you drag (tap for Snap)';
  for (const sp of $('unit').querySelectorAll('span')) sp.classList.toggle('on', sp.dataset.u === unit);
}
for (const b of document.querySelectorAll('#pens .shape')) b.onclick = () => { shapeKind = b.dataset.sk; setMode('shape'); };
$('hand').onclick = () => setMode(handing ? 'draw' : 'hand');
$('snap').onclick = () => {
  snapOn = !snapOn; try { if (store) store.setItem(SNAP_KEY, snapOn ? 'snap' : 'free'); } catch (e) { /* ignore */ }
  refreshPens(); savePrefsSoon(); status(snapOn ? 'Snap: shapes snap to the grid and to points.' : 'Freeform: shapes go exactly where you drag.');
};
// shapes snap (Snap on) to line ends, corners, centers and shape points, else to the grid (5 mm, 1 mm zoomed in;
// inch mode 1/8 in, 1/16 in zoomed in)
function shapeSnap(p) {
  if (!snapOn) return p;
  const r = N.snapTo(p, allSnapPoints(), 16 / v.s);
  return r.k && r.k !== 'grid' ? r.p : N.gridSnap(p, N.shapeGridStep(v.s, unit));
}
// the grid crossing dims and holes fall back to: 10 mm (mm mode, as before); 1/8 in, 1/16 in zoomed in (inch mode)
function pointGrid() { return unit === 'in' ? N.shapeGridStep(v.s, unit) : 10 * PX_PER_MM; }
function allSnapPoints() {
  if (!snapCache) { snapCache = N.snapPoints(strokes().map(s => s.pts)); for (const x of shapes()) snapCache.push(...N.shapeSnapPoints(x)); }
  return snapCache;
}
// the in | mm toggle: lengths are typed and shown in it (kept in mm); sticks on this device and in the account
function setUnit(u, quiet) {
  const pend = !$('fprop').hidden ? propValues() : null;
  unit = N.cleanUnit(u);
  try { if (store) store.setItem(UNIT_KEY, unit); } catch (e) { /* ignore */ }
  refreshPens(); showDepth(); redraw();
  if (pend) { showProp(); propRestore(pend); }
  if (dimEdit) $('khint').textContent = dimHint();
  if (scaling) $('khint').textContent = scaleHint();
  if (!quiet) { status(unit === 'in' ? 'Inches: lengths are typed and shown in inches (holes stay metric). Grid = 1/4 in, snap 1/8 in.' : 'mm: lengths are typed and shown in mm. Grid = 10 mm.'); savePrefsSoon(); }
}
$('unit').onclick = () => setUnit(unit === 'in' ? 'mm' : 'in');
function scaleHint() { return 'Type the real distance between the 2 points in ' + N.unitName(unit) + ', then OK.'; }
function dimHint() { return 'Type the size in ' + N.unitName(unit) + ' (e.g. 3), then OK. Close keeps it as it is.'; }
// thickness: shown in the unit, kept in mm
function showDepth() { if (room && document.activeElement !== $('depth')) $('depth').value = N.toUnit(room.depth, unit); $('depthUnit').textContent = N.unitName(unit); }
function depthMM() {
  const x = +$('depth').value;
  if (room && x === N.toUnit(room.depth, unit)) return room.depth;   // untouched: the exact mm value
  return N.fromUnit(x || 0, unit) || (room ? room.depth : 10);
}
$('erase').onclick = () => setMode('erase');
$('move').onclick = () => setMode('move');
$('type').onclick = () => setMode(typing ? 'draw' : 'type');
$('dim').onclick = () => setMode(dimming ? 'draw' : 'dim');
$('hole').onclick = () => setMode(holing ? 'draw' : 'hole');

// =====================================================================
// "Dim": dimensions on the hand sketch. Drag between 2 points (snaps to line ends, corners, circle centers, then the
// grid: 10 mm, or 1/8 in in inch mode); Radius/Diameter: tap a round line or drag center to edge; Angle: tap 2 lines, or 3 points (vertex first).
// Then the keypad asks for the size: typed = exact (blue), none = the measured size (grey). Tap a value to change it.
// =====================================================================
const DIM_HINT = {
  s: 'Dim (Smart): drag from one point to another; the direction picks horizontal, vertical or aligned. Tap a circle for its size.',
  h: 'Dim (Horizontal): drag between 2 points.', v: 'Dim (Vertical): drag between 2 points.', a: 'Dim (Aligned): drag between 2 points.',
  r: 'Dim (Radius): tap a circle or arc, or drag from the center to the edge.', d: 'Dim (Diameter): tap a circle, or drag from the center to the edge.',
  g: 'Dim (Angle): tap 2 lines, or tap 3 points (the corner first).'
};
function refreshDimBar() { for (const b of $('dimbar').querySelectorAll('button[data-dk]')) b.classList.toggle('go', b.dataset.dk === dimKind); }
$('erasebar').addEventListener('click', e => {
  const b = e.target.closest('button[data-ek]'); if (!b) return;
  eraseKind = b.dataset.ek;
  for (const x of $('erasebar').querySelectorAll('button')) x.classList.toggle('go', x === b);
  status(ERASE_HINT[eraseKind]);
});
$('dimbar').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.dk) { dimKind = b.dataset.dk; dimPick = null; refreshDimBar(); status(DIM_HINT[dimKind]); redraw(); }
  else if (b.id === 'dimclose') setMode('draw');
});
function snapAt(p) { return N.snapTo(p, allSnapPoints(), N.DIM_SNAP_PX / v.s, pointGrid()); }
function draftKind(a, b) { return dimKind === 's' ? N.dimSmartKind(a, b) : dimKind; }
function dimMove(e) {
  const dd = dimDraft;
  if (!dd.moved && Math.hypot(e.clientX - dd.sx, e.clientY - dd.sy) > 8) dd.moved = true;
  if (dd.moved && dimKind !== 'g') dd.b = snapAt(toWorld(e));
  redraw();
}
function newDim(k, p) {
  const z = Math.min(120, Math.max(6, 22 / v.s)), q = N.dimDefaultQ(k, p);
  let id = null;
  try { id = room.addDim({ k, p, q, z }); } catch (err) { return; }
  dimPick = null;
  if (id) openDimEdit(id);
}
function dimUp(dd, pUp) {
  if (dd.moved && dimKind !== 'g' && dd.b) {
    const a = dd.a.p, b = dd.b.p;
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 2) { status('Those 2 points are the same. Drag farther.'); redraw(); return; }
    return newDim(draftKind(a, b), [a, b]);
  }
  // a tap
  if (dd.hit && !dimPick) return openDimEdit(dd.hit.id);
  const p = dd.p0;
  if (dimKind === 'g') return angleTap(p);
  if (dimKind === 'r' || dimKind === 'd' || dimKind === 's') {
    const X = hitShape(p), S = !X && hitStroke(p);   // a circle shape gives its exact center and radius
    const c = X ? (X.k === 'c' ? { cx: X.p[0][0], cy: X.p[0][1], r: N.shapeRadius(X), full: true } : null) : S && N.circleOf(S.pts);
    if (c) {
      const k = dimKind === 's' ? (c.full ? 'd' : 'r') : dimKind, dx = p[0] - c.cx, dy = p[1] - c.cy, L = Math.hypot(dx, dy) || 1;
      return newDim(k, [[c.cx, c.cy], [c.cx + dx / L * c.r, c.cy + dy / L * c.r]]);
    }
    status(dimKind === 's' ? 'Drag from one point to another (or tap a circle).' : 'That is not a round line. Tap a circle or arc, or drag from the center to the edge.');
  } else status('Drag from one point to the other.');
  redraw();
}
function angleTap(p) {
  if (!dimPick) {
    const S = hitLine(p), sn = snapAt(p);
    if (S && sn.k !== 'end' && sn.k !== 'corner') { dimPick = { mode: 'lines', segs: [N.segmentAt(S.pts, p)], taps: [p] }; status('Angle: now tap the second line.'); }
    else { dimPick = { mode: 'pts', pts: [sn.p] }; status('Angle: corner picked. Tap a point on the first arm.'); }
  } else if (dimPick.mode === 'lines') {
    const S = hitLine(p);
    if (!S) { status('Angle: tap the second line.'); return redraw(); }
    const r = N.angleFromLines(dimPick.segs[0], dimPick.taps[0], N.segmentAt(S.pts, p), p);
    if (!r) { dimPick = null; status('Those lines are parallel: no angle. Tap 2 lines that meet.'); return redraw(); }
    return newDim('g', r.p);
  } else {
    dimPick.pts.push(snapAt(p).p);
    if (dimPick.pts.length === 3) return newDim('g', dimPick.pts);
    status('Angle: tap a point on the second arm.');
  }
  redraw();
}
// the dimension being dragged (lighter), snap rings, and angle picks
function paintDimDraft() {
  const d = devicePixelRatio || 1, ring = 9 / v.s;
  ctx.save(); ctx.setTransform(d * v.s, 0, 0, d * v.s, d * v.x, d * v.y);
  const dd = dimDraft;
  if (dd && dd.b) {
    const k = draftKind(dd.a.p, dd.b.p), p = [dd.a.p, dd.b.p];
    if (Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]) >= 2) paintDim(ctx, v, { k, p, q: N.dimDefaultQ(k, p), z: Math.min(120, Math.max(6, 22 / v.s)), v: '' }, 0.55);
  }
  ctx.strokeStyle = '#e0119d'; ctx.lineWidth = 2 / v.s;
  const rings = [];
  if (dd && dd.a.k) rings.push(dd.a.p);
  if (dd && dd.b && dd.b.k) rings.push(dd.b.p);
  if (dimPick && dimPick.mode === 'pts') rings.push(...dimPick.pts);
  for (const r of rings) { ctx.beginPath(); ctx.arc(r[0], r[1], ring, 0, 2 * Math.PI); ctx.stroke(); }
  if (dimPick && dimPick.mode === 'lines') for (const [a, b] of dimPick.segs) { ctx.lineWidth = 5 / v.s; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); }
  ctx.restore();
}
// the keypad types the size of one dimension (OK saves it; Close leaves it as it is)
function openDimEdit(id) {
  if (!room || !room.canDraw() || !room.dims[id]) return;
  if (dimEdit && dimEdit !== id && typed.trim() && room.dims[dimEdit]) { try { room.setDimValue(dimEdit, typed, unit); } catch (err) { /* lost the pen */ } }   // keep a value typed but not yet OK'd
  dimEdit = id; typed = room.dims[id].v || '';
  { const d = room.dims[id], L = N.parseLength(typed, d.u);   // typed in the other unit: shown converted
    if (typed && d.k !== 'g' && N.plainLength(typed) && !/^\s*[RrØ⌀]/.test(typed) && isFinite(L.mm) && L.unit !== unit) typed = N.fmtLen(L.mm, unit); }
  showTyped(); keyset = NUM; buildKeys();
  $('keys').hidden = false; $('kok').hidden = false;
  $('khint').textContent = dimHint();
  status('Type the size for this dimension, then OK. Without a number it shows the measured size in grey.');
  redraw();
}
function closeDimEdit() {
  dimEdit = null;
  if (!typing) $('keys').hidden = true;
  $('kok').hidden = !scaling;
  $('khint').textContent = scaling ? scaleHint() : 'Type, then tap the sketch where it goes.';
}
function applyDimValue() {
  const id = dimEdit;
  if (!id || !room || !room.canDraw()) return closeDimEdit();
  try { room.setDimValue(id, typed, unit); } catch (err) { /* lost the pen */ }
  status(typed.trim() ? 'Dimension set to ' + typed.trim() + '. Claude takes typed sizes as exact.' : 'Dimension shows the measured size (grey).');
  typed = ''; showTyped(); closeDimEdit();
}

// =====================================================================
// "Hole": pick Tapped / Clearance / Dowel, the size, the fit (dowel) and the depth (THRU or typed), then tap where each
// hole goes (snaps to line ends, corners, circle centers, dim points, then the grid: 10 mm, or 1/8 in). Identical holes placed in one
// go share one callout with a count ("4X M5x0.8 THRU"). Tap a hole to change its whole group; Move drags a hole;
// the eraser removes one. Sent with Make it 3D as `holes` (exact sizes).
// =====================================================================
const newGroup = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
function holeHint() {
  const h = holeSet, t = N.holeName(h) + ' ' + N.holeDepthText(h);
  return holeEdit ? 'Hole: changing this group to ' + t + '. Tap empty paper to place new holes.' : 'Hole: tap where each ' + t + ' goes. Same holes in one go share one callout.';
}
function refreshHoleBar() {
  for (const b of $('holebar').querySelectorAll('button[data-hk]')) b.classList.toggle('go', b.dataset.hk === holeSet.k);
  const sizes = N.holeSizes(holeSet.k);
  if (sizes.indexOf(holeSet.s) < 0) holeSet.s = holeSet.k === 'w' ? '5' : 'M5';
  $('hsize').innerHTML = sizes.map(x => `<option value="${x}">${holeSet.k === 'w' ? '\u00D8' + x : x}</option>`).join('');
  $('hsize').value = holeSet.s;
  $('hfit').hidden = holeSet.k !== 'w'; $('hfit').value = holeSet.f || 'p';
  $('hdepth').textContent = holeSet.d ? holeSet.d + (/^\d*\.?\d+$/.test(holeSet.d) ? ' mm' : '') + ' deep' : 'THRU';   // a bare number is mm
  $('hdepth').classList.toggle('go', holeDepth);
}
// a setting changed: while changing a group, every hole in it follows; otherwise the next holes start a new callout
function holeChanged() {
  if (holeEdit && room && room.canDraw()) { try { room.setHoleGroup(holeEdit, holeSet); } catch (err) { /* lost the pen */ } }
  else holeGroup = newGroup();
  refreshHoleBar(); status(holeHint()); redraw();
}
$('holebar').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.hk) { holeSet.k = b.dataset.hk; holeChanged(); }
  else if (b.id === 'hdepth') openHoleDepth();
  else if (b.id === 'holeclose') setMode('draw');
});
$('hsize').addEventListener('change', () => { holeSet.s = $('hsize').value; holeChanged(); });
$('hfit').addEventListener('change', () => { holeSet.f = $('hfit').value; holeChanged(); });
function holeSnap(p) {
  const T = allSnapPoints().slice();
  for (const d of dims()) for (const q of d.p) T.push({ p: q, k: 'end' });
  return N.snapTo(p, T, N.DIM_SNAP_PX / v.s, pointGrid()).p;
}
function holeTap(p) {
  const hit = hitHole(p);
  if (hit) {   // change this hole's group: the bar shows what it is
    holeEdit = hit.g; holeSet = { k: hit.k, s: hit.s, f: hit.f || 'p', d: hit.d || '' };
    refreshHoleBar(); status(holeHint()); return;
  }
  if (holeEdit) { holeEdit = null; holeGroup = newGroup(); }
  const q = holeSnap(p);
  try { room.addHole(Object.assign({}, holeSet, { x: q[0], y: q[1], g: holeGroup })); } catch (err) { return; }
  status(holeHint());
}
// depth: the keypad types it (empty = THRU)
function openHoleDepth() {
  if (!room || !room.canDraw()) return;
  holeDepth = true; typed = holeSet.d || ''; showTyped(); keyset = NUM; buildKeys();
  $('keys').hidden = false; $('kok').hidden = false;
  $('khint').textContent = 'Type the hole depth in mm, then OK. Empty = THRU.';
  status('Type the hole depth in mm (holes are metric), then OK. Leave it empty for THRU.'); refreshHoleBar();
}
function closeKeysFor() {
  if (!typing) $('keys').hidden = true;
  $('kok').hidden = !scaling; $('kdel').hidden = true;
  $('khint').textContent = scaling ? scaleHint() : 'Type, then tap the sketch where it goes.';
}
function closeHoleDepth(save) {
  if (save) holeSet.d = N.holeDepthClean(typed);
  holeDepth = false; typed = ''; showTyped(); closeKeysFor();
  if (save) holeChanged(); else refreshHoleBar();
}
// tap a typed label to change it: the keyboard opens with its text; OK saves, Delete removes it, Close keeps it
function openLabelEdit(id) {
  if (!room || !room.canDraw()) return;
  const L = room.labelList(layer()).find(x => x.id === id);
  if (!L) return;
  if (dimEdit) closeDimEdit();
  labelEdit = { id, layer: layer() }; typed = L.text; showTyped(); keyset = ABC; buildKeys();
  $('keys').hidden = false; $('kok').hidden = false; $('kdel').hidden = false;
  $('khint').textContent = 'Change the text, then OK. Delete removes it.';
  status('Change the text, then OK. Delete removes it; Close keeps it as it was.'); redraw();
}
function applyLabelEdit() {
  const le = labelEdit; labelEdit = null;
  if (le && room && room.canDraw()) { try { room.setLabelText(le.id, typed, le.layer); } catch (err) { /* lost the pen */ } }
  status(typed.trim() ? 'Text changed.' : 'Text removed.');
  typed = ''; showTyped(); closeKeysFor(); redraw();
}
function closeLabelEdit() { labelEdit = null; typed = ''; showTyped(); closeKeysFor(); redraw(); }
$('kdel').onclick = () => {
  const le = labelEdit; if (!le) return;
  labelEdit = null;
  if (room && room.canDraw()) { try { room.erase([], [le.id], le.layer); } catch (err) { /* lost the pen */ } }
  typed = ''; showTyped(); closeKeysFor(); status('Text removed.'); redraw();
};

// the floating keyboard's place on this device (see kbApply)
const KB_KEY = 'napkin_keys';
let kb = { float: false, x: 0, y: 0, w: 420, h: 360 };
try { kb = Object.assign(kb, JSON.parse((store && store.getItem(KB_KEY)) || '{}')); } catch (e) { /* ignore */ }
// on-screen keypad (numbers first, ABC for the full keyboard); a physical keyboard also works.
// Both sets are 6 rows on a 20-column grid ("key:span"), and the switch key (ABC / 123) is the last key of the last row
// with the same width in both, so it is always in the same spot: the far lower-right corner of the keyboard.
const NUM = ['7','8','9','Ø','4','5','6','R','1','2','3','M','.','0','-','x','±','°','"','mm','space:10','⌫:5','ABC:5'].map(k => k.includes(':') ? k : k + ':5');
const ABC = ['1234567890', 'QWERTYUIOP', 'ASDFGHJKL:', 'ZXCVBNM.-/', 'Ø°"±()+=#*'].flatMap(r => r.split('')).map(k => k + ':2').concat(['space:9', '⌫:6', '123:5']);
let keyset = NUM;
function buildKeys() {
  $('kpad').innerHTML = keyset.map(k => { const i = k.lastIndexOf(':'), t = k.slice(0, i), n = k.slice(i + 1);
    return `<button data-k="${t.replace(/"/g, '&quot;')}" style="grid-column: span ${n}"${t === 'ABC' || t === '123' ? ' class="kswitch"' : ''}>${t}</button>`; }).join('');
  kbFit();
}
function showTyped() { $('kshow').textContent = (typed || ' ') + (holeDepth && /^\d*\.?\d+$/.test(typed) ? ' mm' : ''); }   // hole depth: a bare number is mm
function key(k) {
  if (k === 'close') return labelEdit ? closeLabelEdit() : holeDepth ? closeHoleDepth(false) : dimEdit ? closeDimEdit() : setMode('draw');
  if (k === 'ok') return labelEdit ? applyLabelEdit() : holeDepth ? closeHoleDepth(true) : dimEdit ? applyDimValue() : applyScale();
  if (k === 'ABC') { keyset = ABC; return buildKeys(); }
  if (k === '123') { keyset = NUM; return buildKeys(); }
  if (k === '⌫') typed = typed.slice(0, -1); else if (typed.length < 40) typed += k === 'space' ? ' ' : k;
  showTyped();
  if (labelEdit) redraw();   // the label shows the new text as it is typed
}
$('keys').addEventListener('click', e => { const b = e.target.closest('button'); if (b && b.dataset.k) key(b.dataset.k); });

// the keyboard can float: drag the grip to move it anywhere (dragging it while docked pulls it out), drag the corner
// handle (upper left, so the lower-right switch key stays put) to resize it; the keys grow and shrink with it.
// Dock puts it back. Where it floats is remembered on this device.
function kbSave() { try { if (store) store.setItem(KB_KEY, JSON.stringify(kb)); } catch (e) { /* ignore */ } savePrefsSoon(); }
function kbApply() {
  const el = $('keys');
  el.classList.toggle('float', !!kb.float);
  $('kdock').hidden = !kb.float;
  if (kb.float) {
    Object.assign(kb, N.kbClamp(kb, innerWidth, innerHeight));
    Object.assign(el.style, { left: kb.x + 'px', top: kb.y + 'px', width: kb.w + 'px', height: kb.h + 'px' });
  } else Object.assign(el.style, { left: '', top: '', width: '', height: '' });
  kbFit();
}
// floating: the key font follows the keyboard size (6 rows of keys)
function kbFit() {
  const pad = $('kpad');
  if (!kb.float || $('keys').hidden) { pad.style.removeProperty('--kfs'); return; }
  const r = pad.getBoundingClientRect(), keyH = (r.height - 5 * 5) / 6, colW = r.width / (keyset === NUM ? 4 : 10);
  pad.style.setProperty('--kfs', Math.round(Math.max(10, Math.min(44, keyH * 0.5, colW * 0.5))) + 'px');
}
new ResizeObserver(() => kbFit()).observe($('keys'));
// a floating panel (the keyboard, the picture in picture): drag a grip to move it, drag the upper-left corner handle to
// resize it (the lower-right corner stays put). p.start() pulls it out if docked; p.box() is its {x, y, w, h} now;
// p.size(w, h) -> the {w, h} it may have; p.set(box) shows it; p.done() remembers it. Only the handle takes the
// pointer, so drawing, orbiting and pinching elsewhere are untouched.
function floatDrag(handle, mode, p) {
  let st = null;
  handle.addEventListener('pointerdown', e => {
    e.preventDefault(); e.stopPropagation();
    try { handle.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    if (p.start) p.start();
    st = { id: e.pointerId, x: e.clientX, y: e.clientY, b: p.box() };
  });
  handle.addEventListener('pointermove', e => {
    if (!st || st.id !== e.pointerId) return;
    const dx = e.clientX - st.x, dy = e.clientY - st.y, b = st.b;
    if (mode === 'move') p.set({ x: b.x + dx, y: b.y + dy, w: b.w, h: b.h });
    else { const z = p.size(b.w - dx, b.h - dy); p.set({ x: b.x + b.w - z.w, y: b.y + b.h - z.h, w: z.w, h: z.h }); }
  });
  const done = e => { if (st && st.id === e.pointerId) { st = null; p.done(); } };
  handle.addEventListener('pointerup', done); handle.addEventListener('pointercancel', done);
}
const kbPanel = {
  start: () => { if (!kb.float) {   // pull it out where it is now
    const r = $('keys').getBoundingClientRect();
    kb = { float: true, x: r.left, y: r.top, w: Math.min(r.width, 560), h: r.height };
    kbApply();
  } },
  box: () => ({ x: kb.x, y: kb.y, w: kb.w, h: kb.h }),
  size: (w, h) => ({ w: Math.max(N.KB_MIN_W, w), h: Math.max(N.KB_MIN_H, h) }),
  set: b => { Object.assign(kb, b); kbApply(); },
  done: () => kbSave()
};
floatDrag($('kgrip'), 'move', kbPanel); floatDrag($('kresize'), 'size', kbPanel);
$('kdock').onclick = () => { kb.float = false; kbSave(); kbApply(); };
addEventListener('resize', () => { if (kb.float) kbApply(); });
new MutationObserver(() => kbFit()).observe($('keys'), { attributes: true, attributeFilter: ['hidden'] });
kbApply();
addEventListener('keydown', e => {
  const scaleKeys = scaling && scaling.pts.length === 2;
  const ae = document.activeElement;
  if (!(typing || scaleKeys || dimEdit || labelEdit || holeDepth) || (ae && /^(INPUT|SELECT|TEXTAREA)$/.test(ae.tagName))) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;   // Ctrl+V and other shortcuts are not typing
  if (e.key === 'Enter' && (labelEdit || holeDepth)) { key('ok'); e.preventDefault(); }
  else if (e.key === 'Escape' && (labelEdit || holeDepth)) key('close');
  else if (e.key === 'Enter' && dimEdit) { applyDimValue(); e.preventDefault(); }
  else if (e.key === 'Enter' && scaleKeys) { applyScale(); e.preventDefault(); }
  else if (e.key === 'Backspace') { key('⌫'); e.preventDefault(); }
  else if (e.key === 'Escape') { if (dimEdit) closeDimEdit(); else setMode('draw'); }
  else if (e.key.length === 1) key(e.key === ' ' ? 'space' : e.key.toUpperCase()); });
buildKeys(); showTyped();
$('fit').onclick = () => { v.s = 1; v.x = 0; v.y = 0; redraw(); };
// "Start over": an in-page confirm (no browser pop-up), then the whole room goes blank for everyone
// Clear and Start over (in the room menu) ask first, in the page (no browser pop-up)
let confirmAct = null;
function askFirst(msg, yes, act) { $('cmsg').textContent = msg; $('cyes').textContent = yes; confirmAct = act; $('confirm').hidden = false; }
$('startOver').onclick = () => { if (room && room.canDraw()) askFirst('Start over for everyone? This clears the sketch and the model.', 'Start over', async () => {
  try { await room.startOver(); setMode('draw', true); status('Started over: a blank sheet for everyone.'); }
  catch (e) { status('Could not start over. Check the internet and try again.'); } }); };
$('clear').onclick = () => { if (room && room.canDraw()) askFirst(layer() === 'f' ? 'Clear the marks on the still for everyone?' : 'Clear the sketch for everyone in the room?', 'Clear',
  async () => { try { await room.clear(layer()); status('Cleared for everyone.'); } catch (e) { status('Could not clear. Check the internet and try again.'); } }); };
$('cno').onclick = () => { $('confirm').hidden = true; confirmAct = null; };
$('confirm').addEventListener('click', e => { if (e.target === $('confirm')) { $('confirm').hidden = true; confirmAct = null; } });
$('cyes').onclick = async () => {
  $('confirm').hidden = true;
  const act = confirmAct; confirmAct = null;
  if (!room || !room.canDraw() || !act) return;
  await act();
};
$('undo').onclick = () => { if (room && room.canDraw()) room.undo(layer()); };
// Redo: puts back what Undo took (in order); greyed when there is nothing to put back. A new change empties it (room.js).
function refreshRedo() { if (room) $('redo').disabled = !room.canRedo(layer()); }
$('redo').onclick = () => { if (room && room.canRedo(layer())) room.redo(layer()); };
// Ctrl+Z = Undo; Ctrl+Y or Ctrl+Shift+Z = Redo (not while typing in a field)
addEventListener('keydown', e => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || !room || !room.canDraw()) return;
  const ae = document.activeElement, k = e.key.toLowerCase();
  if (ae && (/^(INPUT|SELECT|TEXTAREA)$/.test(ae.tagName) || ae.isContentEditable)) return;
  if (k === 'z' && !e.shiftKey) { e.preventDefault(); room.undo(layer()); }
  else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); if (room.canRedo(layer())) room.redo(layer()); }
});
// the pencils: tapping one picks its color and goes back to drawing (out of Hand, a shape, Erase...)
function setColor(c) { penColor = c; refreshPens();
  status(c === 'r' ? 'Red pencil: redline what should change.' : 'Black pencil.'); }
$('black').onclick = () => { setMode('draw', true); setColor('k'); };
$('red').onclick = () => { setMode('draw', true); setColor('r'); };
$('depth').addEventListener('change', () => { if (room && room.canDraw()) room.setDepth(depthMM()); });
$('depth').addEventListener('blur', () => showDepth());
// the bar's menus: File, View and the room menu ("..."); one open at a time, under its button
function closeMenus() { for (const m of document.querySelectorAll('.menu')) m.hidden = true; for (const b of document.querySelectorAll('.mbtn')) b.classList.remove('open'); }
for (const b of document.querySelectorAll('.mbtn')) b.onclick = () => {
  const m = $(b.dataset.menu), was = !m.hidden;
  closeMenus(); if (was) return;
  m.hidden = false; b.classList.add('open');
  const r = b.getBoundingClientRect();
  m.style.top = Math.round(r.bottom + 6) + 'px';
  m.style.left = Math.round(Math.max(6, Math.min(r.left, innerWidth - m.offsetWidth - 6))) + 'px';
};
for (const m of document.querySelectorAll('.menu')) m.addEventListener('click', e => { if (e.target.closest('button')) closeMenus(); });
document.addEventListener('pointerdown', e => { if (!e.target.closest('.menu, .mbtn')) closeMenus(); }, true);
// tap the status line: the whole text in a box under the bar; a second tap or a tap anywhere else closes it
$('status').addEventListener('click', () => {
  const p = $('statusPop');
  if (!p.hidden) { p.hidden = true; return; }
  p.textContent = $('status').textContent; p.style.top = Math.round($('bar').getBoundingClientRect().bottom + 6) + 'px'; p.hidden = false;
});
document.addEventListener('pointerdown', e => { if (!e.target.closest('#status, #statusPop')) $('statusPop').hidden = true; }, true);

// =====================================================================
// background drawing: a photo, picture, PDF page or pasted screen grab under the sketch, to mark up
// (shared with everyone; not erasable; zooms and pans with the sketch; Start over and Remove take it away)
// =====================================================================
const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/';   // pinned
let pdfLib = null, pdfDoc = null;
function getPdfLib() {
  if (!pdfLib) {
    pdfLib = import(PDFJS + 'pdf.min.mjs').then(m => { m.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.mjs'; return m; });
    pdfLib.catch(() => { pdfLib = null; });
  }
  return pdfLib;
}
// any picture -> a small JPEG (long side <= 1600 px, white behind see-through parts), under the size cap
function toJpeg(src, w, h) {
  let { w: W, h: H } = N.fitSize(w, h, N.BG_MAX_PX), q = 0.8;
  for (let i = 0; i < 10; i++) {
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, W, H); x.drawImage(src, 0, 0, W, H);
    const url = c.toDataURL('image/jpeg', q);
    if (url.length < N.BG_MAX_CHARS) return { src: url, w: W, h: H };
    if (q > 0.6) q = 0.6; else { W = Math.max(1, Math.round(W * 0.75)); H = Math.max(1, Math.round(H * 0.75)); }
  }
  throw new Error('toobig');
}
async function decodeImage(blob) {
  if (window.createImageBitmap) {
    try { const b = await createImageBitmap(blob, { imageOrientation: 'from-image' }); return { src: b, w: b.width, h: b.height, done: () => b.close && b.close() }; }
    catch (e) { /* try the other way */ }
  }
  const url = URL.createObjectURL(blob), im = new Image();
  im.src = url;
  try { await im.decode(); } catch (e) { URL.revokeObjectURL(url); throw new Error('badpic'); }
  return { src: im, w: im.naturalWidth, h: im.naturalHeight, done: () => URL.revokeObjectURL(url) };
}
// one PDF page drawn with its long side at 1600 px (not drawn small and blown up)
async function renderPdfPage(doc, n) {
  const page = await doc.getPage(n);
  const v1 = page.getViewport({ scale: 1 });
  const vp = page.getViewport({ scale: N.BG_MAX_PX / Math.max(v1.width, v1.height) });
  const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: x, viewport: vp }).promise;
  return { src: c, w: c.width, h: c.height };
}
// put it under the sketch for everyone, fitted to what this screen shows (Set scale makes it true size)
async function useBackground(pic, what) {
  const j = toJpeg(pic.src, pic.w, pic.h);
  const f = N.bgFit(j.w, j.h, v, pad.clientWidth || 1, pad.clientHeight || 1);
  await room.setBg({ src: j.src, x: f.x, y: f.y, s: f.s, w: j.w, h: j.h });
  status(what + ' is under the sketch. Draw, type or redline on it. Set scale makes the ' + N.gridSpec(unit).name + ' grid true.');
}
async function loadFile(file, what) {
  if (!file || !room || !room.canDraw()) return;
  if (room.frozen) { status('Close the still first.'); return; }
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
  status(isPdf ? 'Opening the PDF...' : 'Loading the picture...');
  try {
    if (isPdf) {
      let doc;
      try { doc = await (await getPdfLib()).getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise; }
      catch (e) { throw new Error('badpdf'); }
      pdfDoc = doc;
      await useBackground(await renderPdfPage(doc, 1), doc.numPages > 1 ? 'Page 1 of ' + doc.numPages : 'The PDF');
      if (doc.numPages > 1) {
        $('pmsg').textContent = 'This PDF has ' + doc.numPages + ' pages. Page 1 is showing. Which page?';
        $('pnum').max = doc.numPages; $('pnum').value = 1; $('pages').hidden = false;
      }
    } else {
      const pic = await decodeImage(file);
      try { await useBackground(pic, what); } finally { pic.done(); }
    }
  } catch (e) {
    const m = String(e && e.message || e);
    status(m === 'toobig' ? 'That picture is too big to share. Try a smaller one.' :
      m === 'badpdf' ? 'Could not open that PDF (the PDF reader needs the internet the first time).' :
      m === 'nopen' ? 'You do not have the pen any more.' :
      m === 'badpic' || /decode|source|image/i.test(m) ? 'Could not read that picture. Use a PNG or JPG (or a PDF with Open).' :
      'Could not share the drawing. Check the internet and try again.');
  }
}
function pickFile(input, what) {
  input.onchange = () => { const f = input.files && input.files[0]; input.value = ''; loadFile(f, what); };   // same file can be picked again
  input.click();
}
$('photo').onclick = () => { if (room && room.canDraw()) pickFile($('photoIn'), 'The photo'); };
$('open').onclick = () => { if (room && room.canDraw()) pickFile($('openIn'), 'The picture'); };
// PDF with more pages: pick one (page 1 shows meanwhile)
$('pgo').onclick = async () => {
  if (!pdfDoc || !room || !room.canDraw()) { $('pages').hidden = true; return; }
  const n = Math.min(pdfDoc.numPages, Math.max(1, Math.round(+$('pnum').value || 1)));
  $('pages').hidden = true;
  status('Showing page ' + n + '...');
  try { await useBackground(await renderPdfPage(pdfDoc, n), 'Page ' + n + ' of ' + pdfDoc.numPages); }
  catch (e) { status('Could not show that page.'); }
};
$('pkeep').onclick = () => { $('pages').hidden = true; };
$('pnum').addEventListener('keydown', e => { if (e.key === 'Enter') $('pgo').click(); });
// paste: Ctrl+V of a picture (a screen grab) while the page has focus, or the Paste button where the browser allows it
document.addEventListener('paste', e => {
  if (!room || !room.canDraw() || $('app').hidden || (window.NapkinRoomTool && window.NapkinRoomTool.isOpen())) return;
  const a = document.activeElement;
  if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA')) return;
  const items = [...((e.clipboardData && e.clipboardData.items) || [])];
  const it = items.find(i => i.kind === 'file' && /^image\//.test(i.type));
  e.preventDefault();
  if (!it) { status('Nothing to paste: copy a picture first (a screen grab works).'); return; }
  loadFile(it.getAsFile(), 'The pasted picture');
});
$('paste').onclick = async () => {
  if (!room || !room.canDraw()) return;
  const blocked = 'This browser will not let the page read the clipboard. Press Ctrl+V on the sketch instead, or save the picture and use Open.';
  if (!navigator.clipboard || !navigator.clipboard.read) { status(blocked); return; }
  let items;
  try { items = await navigator.clipboard.read(); } catch (e) { status(blocked); return; }
  for (const it of items) {
    const t = it.types.find(x => /^image\//.test(x));
    if (t) { const b = await it.getType(t); return loadFile(new File([b], 'pasted', { type: t }), 'The pasted picture'); }
  }
  status('No picture on the clipboard. Copy a picture first (a screen grab works).');
};
// "Set scale": tap 2 points, type the real distance; the drawing grows or shrinks so the grid (10 mm or 1/4 in squares) is true
$('setScale').onclick = () => {
  if (!room || !room.canDraw()) return;
  if (!room.bg) { status('Add a drawing first (Photo, Open or Paste).'); return; }
  setMode(scaling ? 'draw' : 'scale');
};
function applyScale() {
  if (!scaling || scaling.pts.length < 2 || !room || !room.canDraw() || !room.bg) return;
  const L = N.parseLength(typed, unit), mm = L.mm;   // in the in | mm toggle's unit unless a unit is typed
  if (!(mm > 0)) { status('Type the distance in ' + N.unitName(unit) + ' (a number above 0), then OK.'); return; }
  const r = N.bgRescale(room.bg, scaling.pts[0], scaling.pts[1], mm);
  if (!r) { status('Those 2 points are too close. Tap 2 points farther apart.'); scaling.pts = []; $('keys').hidden = true; redraw(); return; }
  try { room.placeBg(r.x, r.y, r.s, true); } catch (e) { return; }
  setMode('draw', true);
  status('Scale set: those 2 points are ' + N.fmtLen(mm, L.unit) + ' ' + N.unitName(L.unit) + ' apart. The ' + N.gridSpec(unit).name + ' grid is now true on the drawing.');
}
$('removeBg').onclick = () => {
  if (!room || !room.canDraw() || !room.bg) return;
  room.clearBg(); setMode('draw', true); status('Background removed. Your marks stay.');
};
// "Make it 3D" with a drawing under the marks: the whole sheet (drawing + marks) in the sketch frame, at least 1:1
// (4 px = 1 mm). When the drawing is shown smaller than its own pixels, the sheet is made bigger (up to 4000 px)
// so its text stays readable; smaller only if the picture would pass the database limit. png_px_per_mm says which.
function drawingShot(b, S, L, D, HL, SH) {
  D = D || []; HL = HL || []; SH = SH || [];
  const box = N.compositeBox({ x: b.x, y: b.y, s: b.s, w: b.w, h: b.h }, S.map(s => s.pts).concat(SH.map(N.shapeExtent)).concat(D.map(N.dimExtent)).concat(HL.length ? [N.holeExtent(HL, HOLE_Z)] : []), L);
  let k = Math.min(4000 / Math.max(box.w, box.h), Math.max(1, 1 / b.s));
  for (let i = 0; i < 8; i++) {
    const W = Math.max(1, Math.ceil(box.w * k)), H = Math.max(1, Math.ceil(box.h * k));
    const off = document.createElement('canvas'); off.width = W; off.height = H;
    paint(off.getContext('2d'), { s: k, x: -box.x0 * k, y: -box.y0 * k }, W, H, 1, S.map(s => ({ pts: s.pts, c: s.c })), L, null, b, D, HL, SH);
    const png = off.toDataURL('image/png');
    if (png.length < N.REQ_MAX_CHARS) return { png, w: W, h: H, k, box };
    k *= Math.min(0.8, Math.sqrt(N.REQ_MAX_CHARS / png.length) * 0.9);
  }
  throw new Error('toobig');
}
const cantSend = (e, what) => N.isDenied(e) ? 'Not sent: wait a few seconds between requests, then try again. If it keeps happening, ask Mike.'
  : String(e && e.message) === 'toobig' ? 'Too big to send. Remove some lines or the drawing and try again.' : what + ' Check the internet and try again.';
async function sendDrawingMarkup() {
  const b = bgPic();
  if (!b) { status('The drawing is still loading. Try again in a moment.'); return; }
  const S = strokes(), L = labels(), D = dims(), H = holes(), SH = shapes();   // no marks is fine too: "make this drawing"
  try {
    const shot = drawingShot(b, S, L, D, H, SH);
    const n = await room.makeIt3D({ type: 'markup', over: 'drawing', png: shot.png, image_w: shot.w, image_h: shot.h,
      px_per_mm: PX_PER_MM, png_px_per_mm: PX_PER_MM * shot.k, origin_px: [shot.box.x0, shot.box.y0], depth: depthMM(), unit, shapes: N.shapesPayload(SH, unit),
      strokes: S.map(s => ({ c: s.c, pts: s.pts.map(p => [Math.round(p[0]), Math.round(p[1])]) })),
      labels: L.map(lb => ({ text: lb.text, x: lb.x, y: lb.y, size: lb.size, c: lb.c })), dims: N.dimsPayload(D), holes: N.holesPayload(H),
      background: { x: b.x, y: b.y, s: b.s, w: b.w, h: b.h, scale_set: !!room.bg.sc },
      model: room.model ? { name: room.model.name || '', note: room.model.note || '' } : null });
    status('Marked-up drawing sent as request ' + n + '. Waiting for the model...');
  } catch (e) { status(cantSend(e, 'Could not send.')); }
}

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
let viewAnim = null;                               // the view cube's camera swing in progress (see snapView)

function sizeView() {
  // inside the pane's border (the picture in picture window has one)
  const r = { width: right.clientWidth, height: right.clientHeight };
  if (!r.width || !r.height) return;
  right.classList.toggle('narrow', r.width < 560);   // narrow 3D pane: the property panel takes the tree's place while open
  renderer.setPixelRatio(devicePixelRatio); renderer.setSize(r.width, r.height);
  cam.aspect = r.width / r.height; cam.updateProjectionMatrix();
}
function shapeFrom(outline, holes) {
  const vv = pts => pts.map(p => new THREE.Vector2(p[0], p[1]));
  const sh = new THREE.Shape(vv(N.area(outline) < 0 ? outline.slice().reverse() : outline));
  for (const h of holes) sh.holes.push(new THREE.Path(vv(N.area(h) > 0 ? h.slice().reverse() : h)));
  return sh;
}
let showSeq = 0;
function show(spec, color, label, note) {
  showSeq++;
  const g = new THREE.Group();
  for (const p of (spec && spec.parts) || []) {
    try {
      const outline = p.outline || N.circle(p.circle);
      const holes = (p.holes || []).map(h => Array.isArray(h) ? h : N.circle(h));
      const geo = new THREE.ExtrudeGeometry(shapeFrom(outline, holes), { depth: p.depth || 10, bevelEnabled: false, curveSegments: 48 });
      const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: p.color || color, roughness: .55, metalness: .1 }));
      if (p.z) m.position.z = p.z;
      m.userData.featureId = 'f' + (g.children.length + 1);   // a parts model: part i is Extrude<i> (f<i>)
      g.add(m);
    } catch (e) { /* skip a bad part */ }
  }
  setModel(g, label, note, spec);
}
function setModel(g, label, note, m) {
  scene.remove(model); model = g; scene.add(model);
  viewAnim = null;
  showFeatures(N.hasModel(m) ? m : null);
  $('viewtag').textContent = label;
  $('note').hidden = !note; $('note').textContent = note || '';
  const box = new THREE.Box3().setFromObject(model);
  if (box.isEmpty()) return;
  const c = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3()).length();
  controls.target.copy(c); cam.position.set(c.x + s * .6, c.y - s * .9, c.z + s * .9); cam.up.set(0, 0, 1); controls.update();
  camBack();   // signed in and back in the last room: the saved view instead
}
// the posted model: a parts spec (blue) or a mesh (GLB keeps its colors; STL blue). Z is up, in mm.
function showModel(m) {
  if (!m.mesh) return show(m, '#3d8ef0', 'Cleaned-up model (blue)', m.note);
  const seq = ++showSeq;
  let buf;
  try { const b = atob(m.mesh.data), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); buf = u.buffer; }
  catch (e) { status('Could not read the model from Claude.'); return; }
  const place = obj => {
    if (seq !== showSeq) return;     // a newer model (or Start over) came first
    const box = new THREE.Box3().setFromObject(obj);
    if (!box.isEmpty()) { const c = box.getCenter(new THREE.Vector3()); obj.position.x -= c.x; obj.position.y -= c.y; obj.position.z -= box.min.z; }
    const g = new THREE.Group(); g.add(obj); g.updateMatrixWorld(true);
    setModel(g, 'Cleaned-up model', m.note, m);
  };
  const fail = () => { if (seq === showSeq) status('Could not read the model from Claude.'); };
  if (m.mesh.format === 'stl') {
    try {
      const geo = new STLLoader().parse(buf);
      if (!geo.attributes.normal) geo.computeVertexNormals();
      place(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: '#3d8ef0', roughness: .55, metalness: .1, vertexColors: !!geo.hasColors })));
    } catch (e) { fail(); }
  } else {
    try { new GLTFLoader().parse(buf, '', gl => place(gl.scene), fail); } catch (e) { fail(); }
  }
}
// hidden fallback (not used): the old instant gray extrude of the raw sketch
function showRawFallback(spec) { show(spec, '#9aa3ad', 'Raw sketch (gray)', null); }
window.__napkinRawFallback = showRawFallback;

// feature tree: read-only, upper left of the 3D pane; the header folds it (remembered on this device)
const FT_KEY = 'napkin_ftree';
const FT_ICON = { revolve: '\u27F3', extrude: '\u25AD', cut: '\u229F', hole: '\u25CE', fillet: '\u25DC', chamfer: '\u25FA', draft: '\u27CB', pattern: '\u2058', other: '\u2022' };
let ftOpen = (() => { let v = null; try { v = store && store.getItem(FT_KEY); } catch (e) { /* ignore */ } return v ? v === 'open' : innerWidth >= 600; })();
function ftApply() {
  $('ftree').classList.toggle('shut', !ftOpen);
  $('fthead').setAttribute('aria-expanded', ftOpen ? 'true' : 'false');
  $('ftarrow').textContent = ftOpen ? '\u25BE' : '\u25B8';
}
let curFeatures = [], selId = null;
function showFeatures(m) {
  const list = N.modelFeatures(m), ol = $('ftlist');
  curFeatures = list;
  ol.textContent = '';
  for (const f of list) {
    const li = document.createElement('li');
    li.dataset.id = f.id;
    const i = document.createElement('span'); i.className = 'fi'; i.textContent = FT_ICON[f.type] || FT_ICON.other;
    const d = document.createElement('span'); d.className = 'fd'; d.textContent = f.detail ? ' - ' + f.detail : '';
    li.append(i, document.createTextNode(f.name), d); li.title = f.name + (f.detail ? ' - ' + f.detail : '') + ' (tap for its properties)';
    li.onclick = () => selectFeature(f.id === selId && !$('fprop').hidden ? null : f.id);
    ol.appendChild(li);
  }
  $('ftree').hidden = !list.length;
  ftApply();
  if (selId && !list.some(f => f.id === selId)) selId = null;   // a new model without that feature
  surface = null;
  showProp();
  highlightFeature(selId);
  showChat();
}

// =====================================================================
// property panel (like a CAD PropertyManager): the picked feature's values; the pen holder edits and asks Claude
// to apply them; anyone can ask Claude about it. The page never rebuilds the model itself.
// =====================================================================
let surface = null;                              // Phase B: a picked face {feature, point, normal}
const featById = id => curFeatures.find(f => f.id === id) || null;
const FIELDS = t => N.FEATURE_FIELDS[t] || [];
function selectFeature(id, surf) {
  selId = id; surface = surf || null;
  showProp();
  highlightFeature(selId);
  if (id) { const f = featById(id); $('fpask').placeholder = 'Talk to Claude about ' + (surface ? 'this surface of ' : '') + f.name + '...'; }
}
const fmtVal = v => typeof v === 'number' ? String(Math.round(v * 10000) / 10000) : String(v);
function showProp() {
  const f = selId && featById(selId);
  for (const li of $('ftlist').children) li.classList.toggle('sel', !!f && li.dataset.id === selId);
  $('fprop').hidden = !f;
  $('fdock').classList.toggle('picked', !!f);
  right.classList.toggle('picking', !!f);
  if (!f) return;
  $('fpicon').textContent = FT_ICON[f.type] || FT_ICON.other;
  $('fpname').textContent = f.name;
  const parent = f.params.parent && featById(f.params.parent);
  $('fpdetail').textContent = (f.detail || '') + (parent ? (f.detail ? ' \u00b7 ' : '') + 'on ' + parent.name : '');
  const box = $('fpfields'); box.textContent = '';
  for (const [key, label, fu, kind] of FIELDS(f.type)) {
    const v = f.params[key], len = lenField(f, fu), unit_ = len ? N.unitName(unit) : fu;
    const row = document.createElement('label'), l = document.createElement('span'), val = document.createElement('span');
    l.className = 'fl'; l.textContent = label; val.className = 'fv';
    let el;
    if (Array.isArray(kind)) {
      el = document.createElement('select');
      const opts = kind.slice();
      if (v !== undefined && !opts.some(o => o[0] === v)) opts.push([v, String(v)]);
      if (v === undefined) opts.unshift(['', '-']);
      for (const [ov, ol] of opts) { const o = document.createElement('option'); o.value = ov; o.textContent = ol; el.appendChild(o); }
      el.value = v === undefined ? '' : v;
    } else {
      el = document.createElement('input');
      el.type = kind === 'text' ? 'text' : 'number';
      if (el.type === 'number') el.step = 'any';
      el.value = v === undefined || v === 'THRU' ? '' : len && typeof v === 'number' ? fmtVal(N.toUnit(v, unit)) : fmtVal(v);
      if (len) { el.dataset.len = '1'; el.dataset.shown = el.value; }   // a length in the in | mm unit (kept in mm)
    }
    el.dataset.key = key; el.dataset.kind = Array.isArray(kind) ? 'choice' : kind;
    val.appendChild(el);
    if (unit_) { const u = document.createElement('span'); u.className = 'fu'; u.textContent = unit_; val.appendChild(u); }
    if (kind === 'thru') {           // hole depth: a number, or "Thru all"
      const t = document.createElement('label'), cb = document.createElement('input');
      t.className = 'thru'; cb.type = 'checkbox'; cb.dataset.thru = key; cb.checked = v === 'THRU';
      t.append(cb, document.createTextNode('Thru all'));
      val.appendChild(t);
    }
    row.append(l, val); box.appendChild(row);
  }
  if (!FIELDS(f.type).length) { const p = document.createElement('div'); p.className = 'fl'; p.textContent = 'No values to change. Ask Claude about it below.'; box.appendChild(p); }
  $('fpsurf').hidden = !surface;
  if (surface) $('fpsurf').textContent = 'This surface: (' + surface.point.map(x => x.toFixed(1)).join(', ') + ') mm';
  propAccess();
}
// pen holder edits; everyone else sees the same values read-only
function propAccess() {
  if ($('fprop').hidden) return;
  const mine = !!(room && room.canDraw());
  for (const el of $('fpfields').querySelectorAll('input, select')) el.disabled = !mine;
  for (const cb of $('fpfields').querySelectorAll('input[data-thru]')) {
    const num = $('fpfields').querySelector('input[data-key="' + cb.dataset.thru + '"]');
    if (num) num.disabled = !mine || cb.checked;
  }
  $('fpro').hidden = mine; $('fpapply').hidden = !mine;
  propDirty();
}
// the values now in the fields (only the keys the panel shows)
function propValues() {
  const out = {};
  for (const el of $('fpfields').querySelectorAll('[data-key]')) {
    const k = el.dataset.key, kind = el.dataset.kind;
    const cb = $('fpfields').querySelector('input[data-thru="' + k + '"]');
    if (cb && cb.checked) { out[k] = 'THRU'; continue; }
    if (kind === 'text' || kind === 'choice') { if (el.value !== '') out[k] = el.value; continue; }
    if (el.value.trim() === '') continue;
    const f = selId && featById(selId);
    if (el.dataset.len && el.value === el.dataset.shown && f && typeof f.params[k] === 'number') { out[k] = f.params[k]; continue; }   // untouched: the exact mm value
    const n = +el.value;
    out[k] = isFinite(n) ? (el.dataset.len ? N.fromUnit(n, unit) : n) : el.value;
  }
  return out;
}
// lengths (mm fields) follow the in | mm toggle, except a hole's (holes stay metric)
function lenField(f, fu) { return fu === 'mm' && f.type !== 'hole'; }
// after the unit changed with the panel open: put back values that were being changed (converted)
function propRestore(vals) {
  const f = selId && featById(selId); if (!f) return;
  const ch = N.paramChanges(f.params, vals) || {};
  for (const el of $('fpfields').querySelectorAll('[data-key]')) {
    const k = el.dataset.key; if (!(k in ch) || !el.dataset.len || typeof ch[k].new !== 'number') continue;
    el.value = fmtVal(N.toUnit(ch[k].new, unit));
  }
  propAccess();
}
function propChanges() { const f = selId && featById(selId); return f ? N.paramChanges(f.params, propValues()) : null; }
function propDirty() {
  const ch = propChanges() || {};
  for (const el of $('fpfields').querySelectorAll('[data-key]')) el.classList.toggle('changed', el.dataset.key in ch);
  $('fpapply').disabled = !Object.keys(ch).length;
}
$('fpfields').addEventListener('input', () => { propAccess(); });
$('fpfields').addEventListener('change', () => { propAccess(); });
$('fpclose').onclick = () => selectFeature(null);
function changeSummary(f, ch) {
  const lab = {};
  for (const [key, label, fu] of FIELDS(f.type)) lab[key] = [label, fu, lenField(f, fu)];
  return 'Change ' + f.name + ': ' + Object.keys(ch).map(k => {
    const [label, fu, len] = lab[k] || [k, '', false], un = len ? N.unitName(unit) : fu, u = un && un !== '\u00b0' ? ' ' + un : un || '';
    const show = v => v === null || v === undefined ? '-' : v === 'THRU' ? 'Thru all' : fmtVal(len && typeof v === 'number' ? N.toUnit(v, unit) : v) + (typeof v === 'number' ? u : '');
    return label + ' ' + show(ch[k].old) + ' \u2192 ' + show(ch[k].new);
  }).join(', ');
}
const featureOut = f => ({ id: f.id, name: f.name, type: f.type, params: f.params });
$('fpapply').onclick = async () => {
  const f = selId && featById(selId), ch = propChanges();
  if (!room || !f || !ch) return;
  if (!room.canDraw()) { status('Only the pen holder can change values.'); return; }
  const note = $('fpask').value.trim(), summary = changeSummary(f, ch);
  // changes are in mm; each length also carries what was entered (value + unit of the in | mm toggle)
  for (const [key, , fu] of FIELDS(f.type)) if (ch[key] && lenField(f, fu) && typeof ch[key].new === 'number') ch[key].entered = { value: N.toUnit(ch[key].new, unit), unit };
  try {
    const n = await room.featureRequest('edit', { feature: featureOut(f), changes: ch, summary: summary + (note ? '. ' + note : ''), text: note, surface: surfaceOut(), unit });
    $('fpask').value = '';
    status('Sent to Claude as request ' + n + ': ' + summary);
  } catch (e) { status(cantSend(e, 'Could not send the change.')); }
};
function surfaceOut() { return surface ? { feature: surface.feature, point: surface.point, normal: surface.normal } : null; }
async function sendAsk() {
  const f = selId && featById(selId), text = $('fpask').value.trim();
  if (!room || !f) return;
  if (!text) { status('Type a question for Claude first.'); return; }
  try {
    const n = await room.featureRequest('ask', { feature: featureOut(f), text, surface: surfaceOut() });
    $('fpask').value = '';
    status('Asked Claude (request ' + n + ').');
  } catch (e) { status(cantSend(e, 'Could not send the question.')); }
}
$('fpsend').onclick = sendAsk;
$('fpask').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); sendAsk(); } });

// chat with Claude: bottom of the 3D pane, above the note; everyone sees it; the header folds it (remembered)
// read aloud: the device's own voice (speechSynthesis; no service, no cost). A speaker on each Claude message, and "Read to me" reads
// new ones as they come. The switch starts off on every visit: browsers allow sound only after a tap. Nothing is sent anywhere by us.
const synth = window.speechSynthesis && window.SpeechSynthesisUtterance ? window.speechSynthesis : null;
let readOn = false, heard = new Set(), sayId = null, sayKeep = [];    // sayKeep: Chrome drops an utterance nobody holds, and its "end" with it
const ACK_RE = /^Got it - /;                       // the watcher's instant "Got it - thinking..." is not read by the switch
function sayText(c) {
  const t = c.text + (c.options && c.options.length ? '\n' + c.options.join(', or ') + '?' : '');
  return String(t).replace(/https?:\/\/\S+/g, 'a link').replace(/[\p{Extended_Pictographic}\u200d\ufe0f]/gu, ' ');
}
function markSay() {
  for (const b of $('clist').querySelectorAll('.csay')) { const on = b.dataset.id === sayId; b.classList.toggle('now', on); b.setAttribute('aria-label', on ? 'Stop reading' : 'Read this aloud'); }
}
function stopSay() { sayId = null; sayKeep = []; if (synth && (synth.speaking || synth.pending)) synth.cancel(); markSay(); }
function say(c) {                                  // one sentence at a time: some Android voices cut off a long text
  const parts = (sayText(c).match(/[^.!?\n]+(?:[.!?]+(?=\s|$)|[.!?]+|\n|$)/g) || []).map(s => s.trim()).filter(s => /[\p{L}\p{N}]/u.test(s));
  parts.forEach((p, i) => {
    const u = new SpeechSynthesisUtterance(p); u.lang = 'en-US'; u.rate = 0.95; sayKeep.push(u);
    u.onstart = () => { sayId = c.id; markSay(); };
    u.onend = u.onerror = () => { sayKeep = sayKeep.filter(x => x !== u); if (i === parts.length - 1 && sayId === c.id) { sayId = null; markSay(); } };
    synth.speak(u);
  });
}
function sayButton(c) {
  const b = document.createElement('button'); b.type = 'button'; b.className = 'csay'; b.dataset.id = c.id;
  b.onclick = () => { const was = sayId === c.id; stopSay(); if (!was) { sayId = c.id; markSay(); say(c); } };
  return b;
}
function setRead(on) {
  readOn = !!(on && synth && room); stopSay();
  $('cread').classList.toggle('on', readOn); $('cread').setAttribute('aria-pressed', readOn ? 'true' : 'false');
  if (!readOn) return;
  const list = room.chatList(), last = list.filter(c => c.who === 'Claude' && !ACK_RE.test(c.text)).pop();
  heard = new Set(list.map(c => c.id));            // old lines stay quiet; the newest one is read now, inside the tap
  if (last) say(last);
}
function readNew(list) {
  if (!readOn) return;
  for (const c of list) if (!heard.has(c.id)) { heard.add(c.id); if (c.who === 'Claude' && !ACK_RE.test(c.text)) say(c); }
}
$('cread').hidden = !synth;
$('cread').onclick = () => setRead(!readOn);
window.addEventListener('pagehide', stopSay);
const CHAT_KEY = 'napkin_chat';
let chatOpen = (() => { let v = null; try { v = store && store.getItem(CHAT_KEY); } catch (e) { /* ignore */ } return v ? v === 'open' : true; })();
let chatForce = false, replyAnswers = null;    // chatForce: the note was tapped (show the chat even with no lines yet)
function showChat() {
  const r = room, list = r ? r.chatList() : [], ol = $('clist'), mine = !!(r && r.canDraw());
  const big = $('right').classList.contains('chatbig');      // the chat fills this half: always there, never folded
  $('chat').hidden = !list.length && !((chatForce || big) && r);
  $('creply').hidden = !mine; $('chint').hidden = mine || !r;
  $('chat').classList.toggle('shut', !chatOpen && !big);
  $('chead').setAttribute('aria-expanded', chatOpen || big ? 'true' : 'false');
  $('carrow').textContent = chatOpen ? '\u25BE' : '\u25B8';
  $('ccount').textContent = list.length ? '(' + list.length + ')' : '';
  const atEnd = ol.scrollTop + ol.clientHeight >= ol.scrollHeight - 4;
  ol.textContent = '';
  for (const c of list.slice(-60)) {
    const li = document.createElement('li'), w = document.createElement('span');
    li.className = c.who === 'Claude' ? 'claude' : 'user';
    w.className = 'cw'; w.textContent = c.who + ': ';
    li.append(w, document.createTextNode(c.text));
    const f = c.feature && featById(c.feature);
    if (c.feature) { const t = document.createElement('span'); t.className = 'cf'; t.textContent = ' \u00b7 ' + (f ? f.name : c.feature); li.appendChild(t); }
    if (c.who === 'Claude' && synth) li.appendChild(sayButton(c));
    if (c.who === 'Claude' && c.options && c.options.length) li.appendChild(answerButtons(c, mine));
    ol.appendChild(li);
  }
  if (atEnd || !ol.dataset.seen) ol.scrollTop = ol.scrollHeight;   // stay at the newest line unless someone scrolled up
  ol.dataset.seen = list.length ? '1' : '';
  markSay(); readNew(list);
}
// answer buttons under a Claude message: each option sends itself as the reply; "Type your own" goes to the box.
// Pen holder only; once someone answered, they stay greyed with the chosen one lit.
function answerButtons(c, mine) {
  const box = document.createElement('div'), done = room && room.answerTo(c.id);
  box.className = 'copts'; box.dataset.key = c.id;
  for (const o of c.options) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'copt'; b.textContent = o;
    b.disabled = !mine || !!done;
    if (done && done.text === o) b.classList.add('chosen');
    if (!mine) b.title = 'Request the pen to reply';
    b.onclick = () => sendReply(o, c.id);
    box.appendChild(b);
  }
  const own = document.createElement('button'); own.type = 'button'; own.className = 'cown'; own.textContent = 'Type your own';
  own.disabled = !mine || !!done;
  if (!mine) own.title = 'Request the pen to reply';
  own.onclick = () => { replyAnswers = c.id; $('cin').placeholder = 'Your own answer...'; $('cin').focus(); };
  box.appendChild(own);
  return box;
}
// the chat reply box: a plain question or answer for Claude (an "ask" request with no feature), pen holder only
async function sendReply(text, answers, fromBox) {
  if (!room) return;
  if (!room.canDraw()) { status('Request the pen to reply.'); return; }
  text = String(text || '').trim();
  if (!text) { status('Type a reply for Claude first.'); $('cin').focus(); return; }
  try {
    const n = await room.featureRequest('ask', { feature: null, text, answers: answers || undefined });
    if (fromBox) { $('cin').value = ''; replyAnswers = null; $('cin').placeholder = 'Reply to Claude...'; }
    status('Sent to Claude (request ' + n + ').');
  } catch (e) { status(cantSend(e, 'Could not send the reply.')); }
}
$('csend').onclick = () => sendReply($('cin').value, replyAnswers, true);
$('cin').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); sendReply($('cin').value, replyAnswers, true); } });
// tapping Claude's blue note opens the chat and its reply box
$('note').onclick = () => {
  if (!room) return;
  chatForce = true;
  if (!chatOpen) { chatOpen = true; try { if (store) store.setItem(CHAT_KEY, 'open'); } catch (e) { /* ignore */ } }
  showChat();
  if (room.canDraw()) $('cin').focus(); else status('Request the pen to reply.');
};
// =====================================================================
// pick a surface on the 3D model (click; long-press on touch): the triangle's feature (cad_kit tags every GLB
// triangle: mesh extras napkin_faces = uint16 per triangle, 1 = f1) opens in the property panel, with the face
// point (x, y, z mm, the part's own coordinates) and normal as "this surface" context for Claude.
// =====================================================================
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
let hlMeshes = [];
function tagsOf(o) {
  if (o.userData.__tags !== undefined) return o.userData.__tags;
  let b64 = null;
  for (let p = o; p && !b64; p = p.parent) b64 = p.userData && p.userData.napkin_faces;
  let t = null;
  if (typeof b64 === 'string') {
    try { const s = atob(b64); t = new Uint16Array(s.length >> 1); for (let i = 0; i < t.length; i++) t[i] = s.charCodeAt(2 * i) | (s.charCodeAt(2 * i + 1) << 8); }
    catch (e) { t = null; }
  }
  o.userData.__tags = t;
  return t;
}
function featureOfFace(o, faceIndex) {
  const t = tagsOf(o);
  if (t && faceIndex != null && faceIndex < t.length) return t[faceIndex] ? 'f' + t[faceIndex] : null;
  return o.userData.featureId || null;
}
function clearHighlight() { for (const h of hlMeshes) { if (h.parent) h.parent.remove(h); h.geometry.dispose(); } hlMeshes = []; }
const HL_MAT = new THREE.MeshBasicMaterial({ color: '#ffa630', transparent: true, opacity: 0.6, side: THREE.DoubleSide,
  polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, depthWrite: false });
// the picked feature's faces glow orange on the model (all triangles that feature made)
function highlightFeature(fid) {
  clearHighlight();
  if (!fid) return;
  const meshes = [];
  model.traverse(o => { if (o.isMesh && !o.userData.isHighlight) meshes.push(o); });
  for (const o of meshes) {
    const g = o.geometry, pos = g.attributes.position, idx = g.index, ntri = idx ? idx.count / 3 : pos.count / 3;
    const t = tagsOf(o), out = [];
    if (!t && o.userData.featureId !== fid) continue;
    for (let i = 0; i < ntri; i++) {
      if (t && 'f' + t[i] !== fid) continue;
      for (let k = 0; k < 3; k++) { const v = idx ? idx.getX(3 * i + k) : 3 * i + k; out.push(pos.getX(v), pos.getY(v), pos.getZ(v)); }
    }
    if (!out.length) continue;
    const hg = new THREE.BufferGeometry(); hg.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
    const h = new THREE.Mesh(hg, HL_MAT); h.userData.isHighlight = true; h.raycast = () => {};
    o.add(h); hlMeshes.push(h);
  }
}
function pickAt(cx, cy) {
  const r = renderer.domElement.getBoundingClientRect();
  ndc.set((cx - r.left) / r.width * 2 - 1, -(cy - r.top) / r.height * 2 + 1);
  ray.setFromCamera(ndc, cam);
  model.updateMatrixWorld(true);
  const h = ray.intersectObject(model, true).find(x => x.object.isMesh && !x.object.userData.isHighlight);
  if (!h) return null;
  const o = h.object, p = o.worldToLocal(h.point.clone()), n = h.face ? h.face.normal : null;
  const r2 = v => Math.round(v * 100) / 100, r3 = v => Math.round(v * 1000) / 1000;
  return { feature: featureOfFace(o, h.faceIndex), face: h.faceIndex, point: [r2(p.x), r2(p.y), r2(p.z)], normal: n ? [r3(n.x), r3(n.y), r3(n.z)] : null };
}
function pickSurface(cx, cy) {
  const hit = pickAt(cx, cy);
  if (!hit) return;
  if (!hit.feature || !featById(hit.feature)) { status('This model does not say which feature made that surface.'); return; }
  selectFeature(hit.feature, { feature: hit.feature, point: hit.point, normal: hit.normal });
  status('Picked a surface of ' + featById(hit.feature).name + '. Ask Claude about it in the panel.');
}
{
  const cv = renderer.domElement;
  let press = null, lpTimer = null;
  const stop = () => { press = null; clearTimeout(lpTimer); };
  cv.addEventListener('pointerdown', e => {
    if (!e.isPrimary) return stop();          // a second finger: pinch or turn, not a pick
    if (right.classList.contains('small')) return stop();   // the small picture-in-picture window only turns and zooms; Swap to pick
    press = { x: e.clientX, y: e.clientY, t: performance.now(), type: e.pointerType };
    clearTimeout(lpTimer);
    if (e.pointerType !== 'mouse') lpTimer = setTimeout(() => { if (press) { const p = press; press = null; pickSurface(p.x, p.y); } }, 550);   // long-press
  });
  cv.addEventListener('pointermove', e => { if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 8) stop(); });
  cv.addEventListener('pointerup', e => {
    const p = press; stop();
    if (p && p.type === 'mouse' && e.button === 0 && performance.now() - p.t < 600) pickSurface(p.x, p.y);   // a click, not a drag
  });
  cv.addEventListener('pointercancel', stop);
}
// the tree and the panel stop above the chat and the note, so the chat never covers Apply or the chat box
const dockBottom = () => { $('fdock').style.bottom = (Math.max($('bdock').offsetHeight, $('vbtn').offsetHeight) + 18) + 'px'; };
new ResizeObserver(dockBottom).observe($('bdock'));
dockBottom();
$('chead').onclick = () => { if ($('right').classList.contains('chatbig')) return; chatOpen = !chatOpen; try { if (store) store.setItem(CHAT_KEY, chatOpen ? 'open' : 'shut'); } catch (e) { /* ignore */ } showChat(); savePrefsSoon(); };
$('fthead').onclick = () => { ftOpen = !ftOpen; try { if (store) store.setItem(FT_KEY, ftOpen ? 'open' : 'shut'); } catch (e) { /* ignore */ } ftApply(); savePrefsSoon(); };
ftApply();

// =====================================================================
// view cube: bottom-left of the 3D pane. The X/Y/Z triad turns with the view; tap it for Front, Top, Right, Left,
// Bottom, Back, ISO. The camera swings there smoothly around the same target, at the same distance (Z up).
// =====================================================================
const reduceMotion = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } };
function snapView(name) {
  const d = N.VIEW_DIRS[name];
  if (!d) return;
  const off = cam.position.clone().sub(controls.target);
  viewAnim = { from: N.dirToAngles([off.x, off.y, off.z]), to: N.dirToAngles(d), dist: off.length() || 100, t0: performance.now(), ms: reduceMotion() ? 0 : 420 };
  stepView(performance.now());
  savePrefsSoon();
}
function stepView(now) {
  const a = viewAnim;
  if (!a) return;
  const k = a.ms ? (now - a.t0) / a.ms : 1, dir = N.anglesToDir(N.viewTween(a.from, a.to, k)), t = controls.target;
  cam.up.set(0, 0, 1);
  cam.position.set(t.x + dir[0] * a.dist, t.y + dir[1] * a.dist, t.z + dir[2] * a.dist);
  cam.lookAt(t);
  if (k >= 1) viewAnim = null;
}
controls.addEventListener('start', () => { viewAnim = null; });
controls.addEventListener('end', () => savePrefsSoon());   // a hand on the view stops the swing
const triad = $('vtriad'), tctx = triad.getContext('2d');
const AXES = [['X', new THREE.Vector3(1, 0, 0), '#ff6b6b'], ['Y', new THREE.Vector3(0, 1, 0), '#5fd37a'], ['Z', new THREE.Vector3(0, 0, 1), '#6aa8ff']];
let triadKey = '', triadNow = [];
function drawTriad() {
  const dpr = devicePixelRatio || 1, W = 54;
  const key = cam.quaternion.toArray().map(x => x.toFixed(4)).join() + dpr;
  if (key === triadKey) return;
  triadKey = key;
  if (triad.width !== Math.round(W * dpr)) { triad.width = triad.height = Math.round(W * dpr); }
  const qi = cam.quaternion.clone().invert(), c = W / 2, L = 17;
  triadNow = AXES.map(([n, v, col]) => { const p = v.clone().applyQuaternion(qi); return { n, col, x: p.x, y: p.y, z: p.z }; });
  tctx.setTransform(dpr, 0, 0, dpr, 0, 0); tctx.clearRect(0, 0, W, W);
  tctx.lineCap = 'round'; tctx.font = 'bold 10px system-ui, sans-serif'; tctx.textAlign = 'center'; tctx.textBaseline = 'middle';
  for (const a of triadNow.slice().sort((p, q) => p.z - q.z)) {     // farthest first
    const x = c + a.x * L, y = c - a.y * L;
    tctx.globalAlpha = a.z < -0.2 ? 0.55 : 1;
    tctx.strokeStyle = a.col; tctx.lineWidth = 2.5;
    tctx.beginPath(); tctx.moveTo(c, c); tctx.lineTo(x, y); tctx.stroke();
    tctx.fillStyle = a.col; tctx.fillText(a.n, c + a.x * (L + 7), c - a.y * (L + 7));
  }
  tctx.globalAlpha = 1;
}
$('vbtn').onclick = () => { const m = $('vmenu'); m.hidden = !m.hidden; $('vbtn').setAttribute('aria-expanded', m.hidden ? 'false' : 'true');
  // a short 3D pane (phone, divider low): open the menu beside the cube instead of above it, so it is not cut off
  if (!m.hidden) { m.classList.remove('side'); if (m.getBoundingClientRect().top < right.getBoundingClientRect().top + 4) m.classList.add('side'); } };
for (const b of $('vmenu').querySelectorAll('button[data-view]')) b.onclick = () => { snapView(b.dataset.view); $('vmenu').hidden = true; $('vbtn').setAttribute('aria-expanded', 'false'); };

renderer.setAnimationLoop(() => { stepView(performance.now()); controls.update(); drawTriad(); renderer.render(scene, cam); });

// =====================================================================
// buttons
// =====================================================================
$('go').onclick = async () => {
  pressFlash($('go'));
  if (!room || !room.canDraw()) return;
  if (room.bg) return sendDrawingMarkup();   // marks over a drawing: no gray shape from redlines
  const S = strokes(), SH = shapes(), H = holes(), D = dims(), L = labels();
  if (!S.length && !SH.length && !H.length && !D.length && !L.length) { status('Draw something first.'); return; }   // shapes or holes alone are fine
  const depth = depthMM();
  // goes along in the request; not shown (Claude builds the model). Closed shapes count as loops.
  const spec = N.sketchToSpec(S.map(s => s.pts).concat(SH.filter(x => x.k !== 'l').map(x => N.shapePts(x))), depth);
  status('Sending the sketch to Claude...');
  try {
    const shot = snapshot();
    const n = await room.makeIt3D({ png: shot.png, px_per_mm: PX_PER_MM, png_px_per_mm: shot.px_per_mm, depth,
      strokes: S.map(s => s.pts.map(p => [Math.round(p[0]), Math.round(p[1])])), stroke_colors: S.map(s => s.c),
      labels: L.map(lb => ({ text: lb.text, x: lb.x, y: lb.y, size: lb.size, c: lb.c })), dims: N.dimsPayload(D), holes: N.holesPayload(H),
      shapes: N.shapesPayload(SH, unit), unit, raw_spec: spec });
    status(`Sent as sketch ${n}. Claude is building the model...`);
  } catch (e) { status(cantSend(e, 'Could not send the sketch.')); }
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
  } catch (e) { status(cantSend(e, 'Could not send.')); }
};
$('unfreeze').onclick = () => { if (room && room.canDraw()) room.unfreeze(); };
$('stl').onclick = () => {
  if (!model.children.length) { status('Make it 3D first.'); return; }
  clearHighlight();                 // the orange pick overlay is not part of the model
  model.updateMatrixWorld(true);
  const data = new STLExporter().parse(model, { binary: true });   // whatever is shown: parts spec or mesh
  highlightFeature(selId);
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
// layout: drag the divider to resize; or picture in picture (one pane big, the other small, look-only) with Swap;
// the small window floats: drag its top strip to move it, its upper-left corner to resize it, Dock to put it back
// =====================================================================
const mainEl = $('main'), divider = $('divider');
const LAYOUT_KEY = 'napkin_layout';
// pipBox: where the small window floats ({x, y, w, h} in #main px, one for both panes so Swap keeps it), or null = docked
let lay = { split: 50, pip: false, big: 'left', pipBox: null };
try { lay = Object.assign(lay, JSON.parse((store && store.getItem(LAYOUT_KEY)) || '{}')); } catch (e) { /* ignore */ }
const pipPane = () => lay.pip ? $(lay.big === 'left' ? 'right' : 'left') : null;
// place the small window: docked = the corner from style.css; floating = kept inside #main (after a rotation too)
function pipApply() {
  const small = pipPane(), fl = !!(small && lay.pipBox);
  mainEl.classList.toggle('pipfloat', fl);
  for (const el of [$('left'), $('right')]) {
    if (fl && el === small) {
      const m = mainEl.getBoundingClientRect(), b = N.pipClamp(lay.pipBox, m.width, m.height);
      Object.assign(el.style, { left: b.x + 'px', top: b.y + 'px', width: b.w + 'px', height: b.h + 'px' });
    } else Object.assign(el.style, { left: '', top: '', width: '', height: '' });
  }
  for (const d of document.querySelectorAll('.pipdock')) d.hidden = !lay.pipBox;
}
function saveLayout() { try { if (store) store.setItem(LAYOUT_KEY, JSON.stringify(lay)); } catch (e) { /* ignore */ } savePrefsSoon(); }
const pipPanel = {
  start: () => { if (!lay.pipBox) {   // pull it out where it is now
    const r = pipPane().getBoundingClientRect(), m = mainEl.getBoundingClientRect();
    lay.pipBox = { x: r.left - m.left, y: r.top - m.top, w: r.width, h: r.height }; pipApply();
  } },
  box: () => { const m = mainEl.getBoundingClientRect(); return N.pipClamp(lay.pipBox, m.width, m.height); },
  size: (w, h) => { const m = mainEl.getBoundingClientRect(); return N.pipSize(w, h, m.width, m.height); },
  set: b => { const m = mainEl.getBoundingClientRect(); lay.pipBox = N.pipClamp(b, m.width, m.height); pipApply(); sizePad(); sizeView(); },
  done: () => saveLayout()
};
for (const el of document.querySelectorAll('.pipgrip')) floatDrag(el, 'move', pipPanel);
for (const el of document.querySelectorAll('.pipsize')) floatDrag(el, 'size', pipPanel);
// (on pointerup too: a tap right after a finger drag on the strip may not make a click on some phones)
const pipDock = () => { if (lay.pipBox) { lay.pipBox = null; applyLayout(); } };
for (const el of document.querySelectorAll('.pipdock')) { el.onclick = pipDock; el.addEventListener('pointerup', pipDock); }
// 3D | Chat: what the right (lower) half shows. Remembered per room, on this device only. In the small picture it is always the 3D view.
let half = '3d';
const halfKey = code => 'napkin_half_' + code;
function savedHalf(code) { try { return store && store.getItem(halfKey(code)) === 'chat' ? 'chat' : '3d'; } catch (e) { return '3d'; } }
function applyHalf() {
  const el = $('right'), on = half === 'chat' && !el.classList.contains('small'), was = el.classList.contains('chatbig');
  el.classList.toggle('chatbig', on);
  for (const [id, me] of [['half3d', half !== 'chat'], ['halfChat', half === 'chat']]) { $(id).classList.toggle('on', me); $(id).setAttribute('aria-pressed', me ? 'true' : 'false'); }
  if (on !== was) { showChat(); $('clist').scrollTop = $('clist').scrollHeight; }
}
function setHalf(to, save) {
  half = to === 'chat' ? 'chat' : '3d';
  if (half === '3d') $('half3d').classList.remove('new');
  if (save && room) { try { if (store) { if (half === 'chat') store.setItem(halfKey(room.code), 'chat'); else store.removeItem(halfKey(room.code)); } } catch (e) { /* ignore */ } }
  applyHalf();
}
$('half3d').onclick = () => setHalf('3d', true);
$('halfChat').onclick = () => setHalf('chat', true);
let chatTall = 0;      // the list got shorter or taller (divider, keyboard, rotation): stay at the newest line if it was there
new ResizeObserver(() => { const l = $('clist'), h = l.clientHeight; if (l.scrollTop + chatTall >= l.scrollHeight - 8) l.scrollTop = l.scrollHeight; chatTall = h; }).observe($('clist'));
function applyLayout() {
  lay.split = Math.min(85, Math.max(15, +lay.split || 50));
  mainEl.style.setProperty('--split', lay.split + '%');
  mainEl.classList.toggle('pip', !!lay.pip);
  $('left').classList.toggle('small', !!lay.pip && lay.big !== 'left');
  $('right').classList.toggle('small', !!lay.pip && lay.big === 'left');
  pipApply(); applyHalf();
  // long labels on wide screens, short ones on narrow screens (style.css)
  $('layout').innerHTML = lay.pip ? '<span class="long">Split view</span><span class="short">Split</span>' : '<span class="long">Picture in picture</span><span class="short">PiP</span>';
  $('swap').hidden = !lay.pip;
  saveLayout();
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

addEventListener('resize', () => { pipApply(); sizePad(); sizeView(); });
new ResizeObserver(() => { pipApply(); sizePad(); sizeView(); }).observe($('main'));

// offline copy of the page (not in test mode)
if ('serviceWorker' in navigator && !FAKE && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').catch(() => { /* fine without it */ });
}

// for the checks: read-only peeks
window.NAPKIN_DEBUG = {
  packs: () => Object.assign({}, features), roomBtn: () => !!$('roomTool'),
  room: () => room, view: () => ({ s: v.s, x: v.x, y: v.y }),
  modelParts: () => model.children.length,
  working: () => ({ go: $('go').classList.contains('building'), text: $('go').textContent, pressed: $('go').classList.contains('pressed'), pane: right.classList.contains('waiting'),
    anim: getComputedStyle($('go')).animationName, paneAnim: getComputedStyle(right, '::after').animationName }),
  building: () => $('building').hidden ? null : { text: $('btext').textContent, time: $('btime').textContent },
  skew: ms => { clockSkew = +ms || 0; refreshBuilding(); },
  features: () => $('ftree').hidden ? null : { open: !$('ftree').classList.contains('shut'), items: [...$('ftlist').children].map(li => li.textContent) },
  selected: () => { const li = $('ftlist').querySelector('li.sel'); return li ? li.dataset.id : null; },
  prop: () => $('fprop').hidden ? null : { name: $('fpname').textContent, detail: $('fpdetail').textContent, readOnly: !$('fpro').hidden,
    apply: !$('fpapply').hidden && !$('fpapply').disabled, surface: $('fpsurf').hidden ? null : $('fpsurf').textContent, placeholder: $('fpask').placeholder,
    fields: [...$('fpfields').querySelectorAll('label:not(.thru)')].map(l => { const el = l.querySelector('[data-key]'), u = l.querySelector('.fu'), cb = l.querySelector('input[data-thru]');
      return { label: l.querySelector('.fl').textContent, key: el.dataset.key, value: el.value, unit: u ? u.textContent : '', disabled: el.disabled, thru: cb ? cb.checked : null }; }) },
  highlight: () => hlMeshes.reduce((a, h) => a + h.geometry.attributes.position.count / 3, 0),
  faceCount: fid => { let n = 0; model.traverse(o => { if (o.isMesh && !o.userData.isHighlight) { const t = tagsOf(o); if (t) for (const x of t) if ('f' + x === fid) n++; } }); return n; },
  pickAt: (x, y) => pickAt(x, y),
  // a screen point (page px) where a click lands on a face made by fid (for the checks)
  screenOf: fid => {
    model.updateMatrixWorld(true);
    const r = renderer.domElement.getBoundingClientRect(), found = [];
    model.traverse(o => { if (o.isMesh && !o.userData.isHighlight) found.push(o); });
    for (const o of found) {
      const t = tagsOf(o), g = o.geometry, pos = g.attributes.position, idx = g.index;
      if (!t) continue;
      for (let i = 0; i < t.length; i += 7) {
        if ('f' + t[i] !== fid) continue;
        const c = new THREE.Vector3();
        for (let k = 0; k < 3; k++) { const v = idx.getX(3 * i + k); c.add(new THREE.Vector3(pos.getX(v), pos.getY(v), pos.getZ(v))); }
        c.multiplyScalar(1 / 3); o.localToWorld(c); c.project(cam);
        const x = r.left + (c.x + 1) / 2 * r.width, y = r.top + (1 - c.y) / 2 * r.height;
        if (x < r.left + 5 || x > r.right - 5 || y < r.top + 5 || y > r.bottom - 5) continue;
        // clear of buttons by a finger's width too (phones move a touch onto a nearby button)
        if ([[0, 0], [-18, 0], [18, 0], [0, -18], [0, 18]].some(([a, b]) => document.elementFromPoint(x + a, y + b) !== renderer.domElement)) continue;
        const hit = pickAt(x, y);
        if (hit && hit.feature === fid) return { x, y };
      }
    }
    return null;
  },
  chat: () => $('chat').hidden ? null : { open: !$('chat').classList.contains('shut'),
    items: [...$('clist').children].map(li => { const x = li.cloneNode(true), o = x.querySelector('.copts'); if (o) o.remove(); return x.textContent; }) },
  reply: () => ({ box: !$('chat').hidden && !$('creply').hidden && !$('chat').classList.contains('shut'), hint: !$('chat').hidden && !$('chint').hidden,
    focused: document.activeElement === $('cin'), placeholder: $('cin').placeholder }),
  options: () => [...$('clist').querySelectorAll('.copts')].map(b => ({ key: b.dataset.key,
    buttons: [...b.children].map(x => ({ text: x.textContent, disabled: x.disabled, chosen: x.classList.contains('chosen'), own: x.classList.contains('cown') })) })),
  camView: () => { const off = cam.position.clone().sub(controls.target); const d = off.length();
    return { dir: off.clone().normalize().toArray(), dist: d, target: controls.target.toArray(), moving: !!viewAnim }; },
  triad: () => triadNow.map(a => ({ n: a.n, x: a.x, y: a.y, z: a.z })),
  meshInfo: () => { model.updateMatrixWorld(true); let tris = 0, meshes = 0, colors = [];
    model.traverse(o => { if (o.isMesh) { meshes++; const g = o.geometry; tris += (g.index ? g.index.count : g.attributes.position.count) / 3;
      const mat = Array.isArray(o.material) ? o.material[0] : o.material; colors.push(mat && mat.color ? '#' + mat.color.getHexString() : null); } });
    const b = new THREE.Box3().setFromObject(model); return { meshes, tris, colors, min: b.min.toArray(), max: b.max.toArray() }; }, viewTag: () => $('viewtag').textContent, note: () => $('note').textContent,
  keyboard: () => ({ float: kb.float, x: kb.x, y: kb.y, w: kb.w, h: kb.h, fs: $('kpad').style.getPropertyValue('--kfs') }),
  status: () => $('status').textContent, setStatus: t => status(t), layout: () => Object.assign({}, lay),
  prefs: () => viewNow(), flushPrefs: () => flushPrefs(), pendingCam: () => pendingCam,
  pip: () => ({ box: lay.pipBox && Object.assign({}, lay.pipBox), pad: [pad.width, pad.height], dpr: devicePixelRatio || 1,
    view: [renderer.domElement.clientWidth, renderer.domElement.clientHeight], aspect: cam.aspect }), mode: () => (erasing ? 'erase' : typing ? 'type' : moving ? 'move' : dimming ? 'dim' : holing ? 'hole' : shaping ? 'shape' : handing ? 'hand' : 'draw'),
  shapes: () => shapes().map(x => ({ id: x.id, k: x.k, p: x.p.map(q => q.slice()), c: x.c })), shapeKind: () => shapeKind, snap: () => snapOn, unit: () => unit,
  shapesPayload: () => N.shapesPayload(shapes(), unit), pens: () => [...document.querySelectorAll('#pens button')].filter(b => b.classList.contains('go')).map(b => b.id),
  holes: () => holes().map(h => ({ id: h.id, k: h.k, s: h.s, f: h.f, d: h.d, x: h.x, y: h.y, g: h.g })), callouts: () => N.holeCallouts(holes()).map(c => c.text),
  holeSet: () => Object.assign({ edit: holeEdit, depthKeys: holeDepth }, holeSet), labelEdit: () => labelEdit && Object.assign({ text: typed }, labelEdit),
  labels: () => labels().map(L => ({ id: L.id, text: L.text, x: L.x, y: L.y })),
  dimKind: () => dimKind, dimEdit: () => dimEdit, dims: () => dims().map(d => ({ id: d.id, k: d.k, p: d.p, q: d.q, v: d.v, text: N.dimText(d).text, typed: N.dimText(d).typed })),
  // a world (sketch px) point -> page px, for the checks
  toScreen: (x, y) => { const r = pad.getBoundingClientRect(); return { x: r.left + x * v.s + v.x, y: r.top + y * v.s + v.y }; }, layer: () => layer(), color: () => penColor,
  bg: () => { const b = bgPic(); return b ? { x: b.x, y: b.y, s: b.s, w: b.w, h: b.h } : null; }, scaling: () => scaling && scaling.pts.map(p => p.slice())
};
