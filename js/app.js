/* Napkin Sketch v2 - the page.
   Sketch pad (grid paper, 4 px = 1 mm) on the left/top, 3D view on the right/bottom, shared live through a room code.
   Only the pen holder draws, erases, types, moves; everyone zooms their own sketch and turns their own 3D view. */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { readModel, OpenError, LIMITS as OPEN_LIMITS } from './openmodel.js';
import { makeMover } from './moveparts.js';
import { makeWatch } from './watchme.js';

const N = window.NAPKIN;
const PX_PER_MM = N.PX_PER_MM;
const $ = id => document.getElementById(id);

// =====================================================================
// One release at a time. The page (index.html) and this code must come from the same release. For a few minutes around an
// update a phone can get this code inside the older page, because the site's files do not all change at the same moment; on
// 12/27 (v37) that stopped the app and left the 3D view black. So when the page's napkin-release mark is missing or
// different, reload once to fetch the matching page. Never a loop: one try per code release in this tab, whatever page
// comes back (a weak signal can bring an old copy, then another), written to sessionStorage before reloading, and no
// reload at all without sessionStorage. While the reload is on its way the rest of this file waits (so a dying page does
// not join a room); if the reload never comes, it starts after 4 s. A page still old after the try starts anyway (the
// lookups for newer buttons allow them to be missing).
// RELEASE = the page's <meta name="napkin-release"> = sw.js VERSION; checks/update_check.py checks that all three agree.
// =====================================================================
const RELEASE = 'v41';
const PAGE_RELEASE = (document.querySelector('meta[name="napkin-release"]') || {}).content || 'none';
const RELOADING = (() => {
  if (PAGE_RELEASE === RELEASE) return false;
  try {
    const key = 'napkin_release_reload_' + RELEASE;
    if (sessionStorage.getItem(key) !== null) return false;   // already tried once for this code: start as it is
    sessionStorage.setItem(key, PAGE_RELEASE);
    location.reload();
    return true;
  } catch (e) { return false; }
})();
if (RELOADING) await new Promise(r => setTimeout(r, 4000));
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
  try { if (tabStore) tabStore.removeItem('napkin_town_visit'); } catch (e) { /* ignore */ }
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
// Kid mode (7ba, Mike 12/25): every room opened from the town is a kid's own Design Room. One private room per account
// (napkin/people/<uid>/prefs/town_room, made with the normal Start path on the first visit), the first name only, a simple page
// (the 2D sketch with pen, colors, eraser, Line, Rectangle, Circle, Polygon, Undo/Redo/Clear, and the chat; no 3D, no engineering
// tools), and every visit LOOKS fresh: chat and sketch from before this visit are hidden, never deleted ("My older ideas" shows them).
const KID = FROM_TOWN;
const KID_VISIT_KEY = 'napkin_town_visit';
// she asks for something from before this visit ("where's my bakery?", "my old idea", "show my older ideas"): show them again
const KID_ASKS_OLD = /\bwhere(?:'|\u2019)?s? (?:is |are |did )?my\b|\bwhere(?:'|\u2019)?re my\b|\b(?:my )?old(?:er)? (?:ideas?|drawings?|chats?|stuff)\b/i;
let kidCut = null, kidOld = false, kidErr = '';
if (KID) {
  document.body.classList.add('kid');
  const ob = document.createElement('button');
  ob.id = 'kidOld'; ob.className = 'chip'; ob.type = 'button'; ob.hidden = true; ob.textContent = '\u{1F552} My older ideas';
  ob.onclick = () => kidShowOld(!kidOld);
  $('roomChip').before(ob);
  const kg = document.createElement('button');
  kg.id = 'kidGo'; kg.className = 'go big'; kg.type = 'button'; kg.textContent = 'Open my Design Room';
  kg.onclick = () => goKidRoom();
  $('newBtn').before(kg);
  $('cin').placeholder = 'Tell Claude your idea...';
}

// =====================================================================
// start screen: Google sign-in is required to Start or Join a room, and the person must be on Mike's list.
// A ?room=CODE link goes to sign-in first, then straight into that room.
// =====================================================================
const codeIn = $('code');
let wantRoom = params.get('room') ? N.cleanCode(params.get('room')) : '';   // the room a link asked for (joined after sign-in)
if (!N.validCode(wantRoom) || KID) wantRoom = '';   // kid mode: only her own room, whatever the link says
if (wantRoom) codeIn.value = wantRoom;
function refreshStart() {
  $('joinBtn').disabled = !user || !N.validCode(N.cleanCode(codeIn.value));
}
codeIn.addEventListener('input', () => { codeIn.value = N.cleanCode(codeIn.value).slice(0, 16); refreshStart(); });
codeIn.addEventListener('keydown', e => { if (e.key === 'Enter' && !$('joinBtn').disabled) $('joinBtn').click(); });

// the database and the sign-in: real Firebase or the test fakes. Loaded when the page opens, because the Google window may
// only open straight from the tap (a browser blocks it after a wait).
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
    // the shared sign-in (shared/core/signin.js, from family-shared): our own checked Firebase copy and the town's 'cutesytown'
    // app, so one Google sign-in works for every game on this site. A popup, never a redirect (see signin.js for why).
    dbPromise = window.FamilySignin.load().then(r => { auth = r.auth; return { db: r.db, TS: r.TS }; });
  }
  dbPromise.catch(() => { dbPromise = null; });
  return dbPromise;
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
    const p = await withTimeout(N.openPerson(db, KID ? Object.assign({}, g, { name: await kidName(db, g) }) : g), 20000);
    if (google !== g) return;      // signed out or switched meanwhile
    if (FAKE_FX.length) {   // tests and the LAN preview only: switch features on in the in-memory test database
      const fx = {}; FAKE_FX.forEach(k => { fx[k] = true; }); window.__napkinFakeStore.write([['napkin/people/' + p.key + '/fx', fx]]); p.rec.fx = fx;
    }
    user = { key: p.key, name: p.name };
    showHome('in'); hMsg(p.created ? 'Welcome, ' + p.name + '.' : '');
    gotRecord(db, p.rec);
    if (KID) goKidRoom(); else goWanted();
  } catch (e) {
    if (google !== g) return;
    if (N.isDenied(e)) notOnList(); else showHome('fail');
  }
}
// kid mode: the first name only. The town's own name for her (cutesy/names/<uid>, set by Mike) wins, else the first word of
// the Google name. It becomes her Napkin name (the rules tie every chat line to it), so Claude sees only the first name too.
async function kidName(db, g) {
  let n = '';
  try { const sn = await withTimeout(db.ref('cutesy/names/' + g.uid + '/n').once('value'), 6000); n = typeof sn.val() === 'string' ? sn.val() : ''; } catch (e) { /* not readable: the Google name */ }
  return N.firstName(n) || N.firstName(g.name) || '';
}
// kid mode: her own room (the code saved in her record), made the first time or when it is gone
async function goKidRoom() {
  if (!user || room) return;
  const code = userRec && userRec.prefs && userRec.prefs.town_room;
  if (typeof code === 'string' && N.validCode(code)) {
    codeIn.value = code; refreshStart();
    if (await enter('join')) return;
    if (kidErr !== 'noroom') return;
  }
  codeIn.value = '';
  await enter('start');
}
function onGoogle(g) {
  if (g && google && g.uid === google.uid && user) return;   // the same person again (a token refresh)
  if (room) $('leave').onclick();
  google = g; user = null; userRec = null; histList = []; setFeatures({});
  prefsReady = false; clearTimeout(prefsTimer); pendingCam = null; myView = {}; $('reopen').hidden = true;
  $('history').hidden = true; $('recent').textContent = ''; hMsg(''); $('startMsg').textContent = '';
  // signed out with no internet: "Could not reach" and Try again, as before (the sign-in files now open offline from the saved copy)
  if (g) checkAccess(); else showHome(navigator.onLine === false ? 'fail' : 'out');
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
  withTimeout(getDb(), 20000).then(() => { if (!auth.heard) { auth.heard = true; auth.onUser(onGoogle); } else if (google) checkAccess(); else showHome(navigator.onLine === false ? 'fail' : 'out'); }, () => showHome('fail'));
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
  const o = { room: room ? room.code : st.room, cam: room && room.code !== st.room ? null : st.cam, split: lay.three ? undefined : lay.split, pip: { on: false, big: 'left', box: null }, kb, chat: chatOpen, ftree: ftOpen, unit, snap: snapOn, edges: edgesOn };
  if (room && model.children.length) o.cam = { p: cam.position.toArray(), t: controls.target.toArray() };
  return N.viewPrefs(o);
}
function savePrefsSoon() {
  if (KID) return;      // kid mode: her view settings are not saved (the grown-up page keeps its own)
  if (!user || !prefsReady || !historyOk) return;
  clearTimeout(prefsTimer); prefsTimer = setTimeout(flushPrefs, 2000);
}
function flushPrefs() {
  clearTimeout(prefsTimer);
  if (KID || !user || !prefsReady || !historyOk) return Promise.resolve(false);
  const u = user, o = viewNow();
  if (!o.cam && myView.cam) o.cam = '';   // drop the old room's camera (an empty text = none; update would keep it otherwise)
  myView = Object.assign({}, myView, o);
  if (!myView.cam) delete myView.cam;
  return getDb().then(({ db }) => N.savePrefs(db, u, o)).then(() => true, () => false);
}
function applyPrefs(prefs) {
  const st = N.readPrefs(prefs);
  myView = N.viewPrefs(Object.assign({}, st));
  if (st.split !== null && !KID && !lay.three) { lay.split = st.split; applyLayout(); }   // N-107 panes: the split stays on this device (P-11)
  if (st.kb) { kb = Object.assign({ float: false, x: 0, y: 0, w: 420, h: 360 }, st.kb); kbApply(); try { if (store) store.setItem(KB_KEY, JSON.stringify(kb)); } catch (e) { /* ignore */ } }
  if (st.chat !== null) { chatOpen = st.chat; try { if (store) store.setItem(CHAT_KEY, chatOpen ? 'open' : 'shut'); } catch (e) { /* ignore */ } showChat(); }
  if (st.ftree !== null) { ftOpen = st.ftree; try { if (store) store.setItem(FT_KEY, ftOpen ? 'open' : 'shut'); } catch (e) { /* ignore */ } ftApply(); }
  if (st.unit) setUnit(st.unit, true);   // the in | mm toggle follows the account
  if (st.snap !== null) { snapOn = st.snap; try { if (store) store.setItem(SNAP_KEY, snapOn ? 'snap' : 'free'); } catch (e) { /* ignore */ } refreshPens(); }
  if (st.edges !== null) setEdges(st.edges);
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
var tb = null, draft = null;      // the toolbox and the 2D drafting tools (made below, once the sketch is there)
function setFeatures(f) {
  features = f || {};
  if (!features.room && window.NapkinRoomTool) window.NapkinRoomTool.close();
  if (tb) tb.fill();      // the Room button is in the toolbox only when the pack is on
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
    plan.lines.forEach(l => room.addShape({ k: 'l', p: l, c: 'k', L: curLayer }));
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
    if (KID) kidSetup(room);
    window.__napkinRoom = room;
    if (KID && mode === 'start') {
      const u = user; userRec = userRec || {}; userRec.prefs = Object.assign({}, userRec.prefs, { town_room: room.code });
      N.savePrefs(db, u, { town_room: room.code }).catch(() => { /* next visit makes another */ });
    }
    noteMine(room);
    try { const u = new URL(location.href); u.searchParams.set('room', room.code); history.replaceState(null, '', u); } catch (e) { /* ignore */ }
    $('start').hidden = true; $('app').hidden = false;
    $('roomCode').textContent = room.code;
    setHalf(KID ? 'chat' : '3d'); curLayer = 0; histOpen(room);
    sizePad(); sizeView(); refreshAll(); camBack(); savePrefsSoon();
    newsReady = false; { const r0 = room; setTimeout(() => { if (room === r0) newsReady = true; }, 1500); }   // what arrives in the first moments was already there
    status(room.canDraw() ? `Room ${room.code} is ready. Share the code. You have the pen: draw a shape (grid = ${N.gridSpec(unit).name}).`
      : `Joined room ${room.code}. ${room.penName() || 'Someone'} has the pen. Pinch or wheel to zoom; drag to look around.`);
    if (room.reclaimed) status('Welcome back: the pen is yours again.');   // the pen came back while joining
    if (KID) status('Your Design Room! Draw your idea, or tell Claude about it in the chat.');
    $('newBtn').disabled = false;
    return true;
  } catch (e) {
    const m = String(e && e.message || e);
    kidErr = m;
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
  return false;
}
// ---------- kid mode: this visit's start, and the room seen through it ----------
// A visit starts when she comes through the town's door (the town adds visit=<token>); a reload in the same visit keeps it.
// Sketch times (t) are this device's clock; chat times (at) are the server's, so each has its own cut.
function kidSetup(r) {
  const v = String(params.get('visit') || '').slice(0, 24);
  let c = null;
  try { c = JSON.parse((tabStore && tabStore.getItem(KID_VISIT_KEY)) || 'null'); } catch (e) { c = null; }
  if (!(c && v && c.v === v && c.room === r.code && c.uid === r.me.uid)) c = { v, room: r.code, uid: r.me.uid, t: Date.now(), s: r.serverNow() };
  try { if (tabStore) tabStore.setItem(KID_VISIT_KEY, JSON.stringify(c)); } catch (e) { /* ignore */ }
  kidCut = c; kidOld = false;
  const isNew = x => kidOld || (+x.t || 0) >= kidCut.t;
  const raw = {};
  for (const f of ['strokeList', 'labelList', 'dimList', 'holeList', 'shapeList']) {
    raw[f] = r[f];
    r[f] = function () { return raw[f].apply(r, arguments).filter(x => x.k === 'Y' || isNew(x)); };   // layers stay
  }
  raw.chatList = r.chatList;
  r.chatList = () => raw.chatList.call(r).filter(m => kidOld || (+m.at || 0) >= kidCut.s);
  r.kidHidden = () => !kidOld && (raw.chatList.call(r).length > r.chatList().length ||
    ['strokeList', 'labelList', 'shapeList'].some(f => raw[f].call(r).filter(x => x.k !== 'Y').length > r[f]().filter(x => x.k !== 'Y').length));
  // Clear takes only what she sees (older ideas stay hidden, not deleted). Undo's "newest line" also sees only these lists.
  r.clear = function () {
    const d = r.dataNow(), m = {};
    for (const p of ['s', 'l', 'dm', 'ho', 'sh']) for (const id in d[p] || {}) { const x = d[p][id]; if (x && x.k !== 'Y' && isNew(x)) m[p + '/' + id] = null; }
    return r.commit('Clear', m, 's') ? r.sent : Promise.resolve();
  };
}
function kidShowOld(on) {
  kidOld = !!on;
  if (!room) return;
  snapCache = null; layersSeen = null; redraw(); showChat(); if (tb) tb.tick();
  status(kidOld ? 'Here are your older ideas too. Tap "Hide older ideas" for a clean page again.' : 'A clean page again. Your older ideas are kept.');
}
function kidChip() {
  const b = $('kidOld'); if (!b) return;
  b.hidden = !room || !(kidOld || (room.kidHidden && room.kidHidden()));
  b.textContent = kidOld ? '\u2728 Hide older ideas' : '\u{1F552} My older ideas';
  b.setAttribute('aria-pressed', kidOld ? 'true' : 'false');
}
$('joinBtn').onclick = () => enter('join');
$('leave').onclick = async () => {
  if (!room) return;
  flushPrefs();   // signed in: the last room and its view are saved now (not 2 s later)
  const r = room; room = null; setRead(false); setHalf('3d'); wipeHide(); watch.reset();
  if (window.NapkinRoomTool) window.NapkinRoomTool.close();
  tb.closeSheet(); tb.closeBox(); tb.closeLayers(); setSection(false);
  try { await r.leave(); } catch (e) { /* ignore */ }
  setMode('draw');
  shownInitial = false; newsReady = false; lastPen = null; declinedSeen = false; clearTimeout(declineTimer); $('asks').hidden = true; wasFrozen = false; sketchView = null; stillSrc = null; bgSrc = null; bgImg = null; pdfDoc = null; $('pages').hidden = true; v.s = 1; v.x = 0; v.y = 0; show({ parts: [] }, '#9aa3ad', '3D', null); waitDone = 0; showBuilding(null); selId = null; showProp(); chatForce = false; $('cin').value = ''; replyAnswers = null; $('vmenu').hidden = true; showChat();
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
  if (kind === 'op') { laterChange(); histAdd(r, extra.label); refreshRedo(); if (draft) tb.options(); return; }   // N-109: a later change ends the wipe's Undo
  if (!r.canDraw() && /^(strokes|labels|dims|shapes|holes|bg|frozen)$/.test(kind)) laterChange();   // someone else's change, too
  if (kind === 'shapes') { layersSeen = null; if (tb) tb.tick(); }
  if (shownInitial !== null && !r.canDraw() && /^(strokes|labels|dims|shapes|holes)$/.test(kind)) histLater(r);
  if (kind === 'denied') { status('The server no longer accepts your changes. Leave the room and sign in again, or ask Mike.'); return; }
  if (kind === 'strokes' || kind === 'labels' || kind === 'dims' || kind === 'shapes' || kind === 'holes') redraw();
  else if (kind === 'frozen') frozenChanged();
  else if (kind === 'bg') { refreshPen(); redraw(); }
  else if (kind === 'people' || kind === 'pen' || kind === 'requests') { refreshPen(); if (kind === 'pen') { propAccess(); showChat(); if (tb) tb.tick(); } }
  else if (kind === 'reclaimed') status('Welcome back: the pen is yours again.');
  else if (kind === 'chat') { showChat(); markNew('chat'); }
  else if (kind === 'depth') showDepth();
  else if (kind === 'raw') { /* old rooms only: the instant gray shape is no longer shown (see showRawFallback) */ }
  else if (kind === 'wait') refreshBuilding();
  else if (kind === 'model') {
    notePart(r);
    if (extra) return showInitial(r);
    if (N.hasModel(r.model)) {
      markNew('3d');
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
let wasFrozen = false, sketchView = null, stillFit = null;
function fitStill() {           // the still, fitted to the 2D pane (95%, centered); remembered so a resize can fit it again
  const W = pad.clientWidth || 1, H = pad.clientHeight || 1, k = Math.min(W / room.frozen.w, H / room.frozen.h) * 0.95;
  v.s = k; v.x = (W - room.frozen.w * k) / 2; v.y = (H - room.frozen.h * k) / 2; stillFit = { s: v.s, x: v.x, y: v.y, W, H };
}
function frozenChanged() {
  const f = !!(room && room.frozen);
  if (f && !wasFrozen) {          // show the still, fitted to the pane; remember the sketch view
    sketchView = { s: v.s, x: v.x, y: v.y };
    // a floating 2D window is for looking only: the still needs 2D in a real space to be marked up
    if (lay.three && N.paneWhere(PL(), '2d') === 'f') setL(N.paneOpen(N.paneDock(PL(), '2d'), '2d', true));
    paneShow('2d');               // first: a 2D pane waiting in the dock measures 0 px, and the still would fit a 1 px box
    stillFit = null; fitStill();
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
  for (const id of ['photo', 'paste']) $(id).hidden = fr;
  toolAccess();
  if (window.NapkinRoomTool && window.NapkinRoomTool.isOpen() && (!mine || fr)) window.NapkinRoomTool.close();
  if (fr && (dimming || holing || drafting)) setMode('draw', true);
  $('setScale').hidden = $('removeBg').hidden = fr || !room.bg;
  if (scaling && (!mine || !room.bg || fr)) setMode('draw', true);
  if (lastPen !== null && lastPen !== room.pen) {
    if (mine) status('You have the pen now. Draw, type, move or erase.');
    else status((who || 'Nobody') + ' has the pen.');
  }
  if (!mine && (erasing || typing || moving || dimming || holing || labelEdit || drafting || handing)) setMode('draw', true);
  if (!mine) { if (tb) { tb.closeBox(); if (tb.sheet() === 'text' || tb.sheet() === 'edit') tb.closeSheet(); } cur = null; drag = null; $('confirm').hidden = true; $('pages').hidden = true; }
  lastPen = room.pen;
  if (!$('people').hidden) fillPeople();
  pad.style.cursor = padCursor();
}


// people list: everyone by name; the pen holder taps a name to pass the pen
// which tools work now: all of them for the pen holder, on a frozen still only the ones that mark it
const ON_STILL = ['black', 'red', 'erase', 'type', 'move', 'hand'];
const toolAllowed = id => !(room && room.frozen) || ON_STILL.includes(id);
function toolAccess() { refreshPenButtons(); if (tb) tb.options(true); }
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
let penColor = 'k', penInk = 'k';                  // a code of N.INKS; 'r' red = redline: "change this". penInk = the Pen's color when it is not the red one
// "Dim": dimension mode. dimKind: 's' Smart, 'h', 'v', 'a', 'r', 'd', 'g' (see logic.js). dimDraft: the drag being made;
// dimPick: angle picks so far; dimEdit: the id of the dim whose value the keypad is typing
let dimming = false, dimKind = 's', dimDraft = null, dimPick = null, dimEdit = null, snapCache = null;
const DIM_INK = '#0a6cff', DIM_GREY = '#8a96a3';
// "Hole": holing = the Hole tool is out; holeSet = what the next tap places; holeGroup = the callout group of this go
// (identical holes placed in one go share one callout); holeEdit = the group being changed (tapped an existing hole);
// holeDepth = the keypad is typing the depth. labelEdit: {id, layer} of a typed label being changed (tap a label)
let holing = false, holeSet = { k: 't', s: 'M5', f: 'p', d: '' }, holeGroup = null, holeEdit = null, holeDepth = false, labelEdit = null;
// drafting = the 2D drafting tool in hand (a tool id of draft.js: shLine, arc3, trim...), or null.
// N-67 Hand: one finger looks around (pans, pinch zooms), no ink. snapOn: shapes snap to the grid (else Freeform).
let drafting = null, handing = false, dimTool = 'dim';
const SNAP_KEY = 'napkin_snap', UNIT_KEY = 'napkin_unit';
let snapOn = (() => { try { return store ? store.getItem(SNAP_KEY) !== 'free' : true; } catch (e) { return true; } })();
// the in | mm toggle: every typed length is typed and shown in it (kept in mm); hole data stays metric
let unit = (() => { try { return N.cleanUnit(store && store.getItem(UNIT_KEY)); } catch (e) { return 'mm'; } })();
// Tool options, kept on this device: snaps, line font, construction, sizes (mm) for the exact fields
const OPT_KEY = 'napkin_opts';
const opts = { font: '', sides: 6, offset: 5, fillet: 5, cham: 5, count: 4, total: 360, textMM: 5, factor: '', angle: '', rel: 'h', together: true, relMarks: true, snaps: {} };
try { Object.assign(opts, JSON.parse((store && store.getItem(OPT_KEY)) || '{}')); } catch (e) { /* ignore */ }
opts.snaps = Object.assign({ end: true, mid: true, center: true, int: true, quad: true, perp: true, tan: true, near: false, grid: true, ortho: false, infer: true, polar: 0 }, opts.snaps);
for (const k of ['len', 'w', 'h', 'dia', 'rad', 'across', 'slotW', 'space', 'angle', 'factor']) opts[k] = '';   // an exact size left typed yesterday would surprise
const saveOpts = () => { try { if (store) store.setItem(OPT_KEY, JSON.stringify(opts)); } catch (e) { /* ignore */ } };
// layers: shared by the room (records k = 'Y'); which one new lines go on is this device's choice
let curLayer = 0, layersSeen = null;
const layers = () => layersSeen || (layersSeen = N.layerList(room ? room.shapeList() : []));
const layerOf = L => layers().find(y => y.L === (L || 0));
const seen = o => { const y = layerOf(o.L); return !(y && y.h); };                    // not on a hidden layer
const free = o => { const y = layerOf(o.L); return !(y && (y.h || y.lk)); };          // and not on a locked one
const look = () => { const o = { c: penColor }; if (opts.font) o.f = opts.font; if (curLayer) o.L = curLayer; return o; };
const inkOf = o => { const y = layerOf(o.L); return y && y.c && y.c !== 'k' ? y.c : N.inkOk(o.c); };
const v = { s: 1, x: 0, y: 0 };                    // screen = world * s + (x, y). World px: 4 px = 1 mm
// which layer the left pane shows: 's' the hand sketch, or 'f' marks on a frozen still of the 3D view
const layer = () => (room && room.frozen ? 'f' : 's');
const inkHex = c => c === 'k' ? '#111' : N.INKS[N.inkOk(c)].hex, textHex = c => c === 'k' ? '#0a3d91' : inkHex(c);   // black text shows dark blue
function strokes() {
  if (!room) return [];
  const S = room.strokeList(layer()).filter(seen).map(s => (drag && drag.kind === 's' && drag.id === s.id) ? Object.assign({}, s, { pts: drag.pts }) : s);
  if (!rub || rub.layer !== layer()) return S;
  return S.filter(s => !rub.s[s.id]).concat(...['s', 'sh'].map(k => Object.keys(rub[k]).map(id => rub[k][id].map((pts, i) => Object.assign({}, rub.c[id], { id: id + '~' + i, pts, t: 0 })))).flat());   // being rubbed out
}
function labels() {
  if (!room) return [];
  return room.labelList(layer()).filter(seen).map(L => (drag && drag.kind === 'l' && drag.id === L.id) ? Object.assign({}, L, { x: drag.x, y: drag.y })
    : (labelEdit && labelEdit.id === L.id && typed) ? Object.assign({}, L, { text: typed }) : L);   // a label being changed shows the new text
}
function holes() {
  if (!room || layer() !== 's') return [];
  return room.holeList().filter(seen).map(h => (drag && drag.kind === 'h' && drag.id === h.id) ? Object.assign({}, h, { x: drag.x, y: drag.y }) : h);
}
function dims() {
  if (!room || layer() !== 's') return [];
  return room.dimList().filter(seen).map(d => Object.assign({}, d, { du: unit }, (drag && drag.kind === 'd' && drag.id === d.id) ? { q: drag.q } : {}));
}
function shapes() {
  if (!room || layer() !== 's') return [];
  return room.shapeList().filter(x => (x.k === 'R' || x.k === 'Y' || seen(x)) && !(rub && rub.sh[x.id])).map(x => (drag && drag.kind === 'sh' && drag.id === x.id) ? Object.assign({}, x, { p: drag.p }) : x);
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
  pad.width = Math.max(1, r.width * d); pad.height = Math.max(1, r.height * d);
  // a still that nobody has zoomed or moved is fitted again when its pane changes size (Full screen, a half, the divider)
  if (room && room.frozen && stillFit && v.s === stillFit.s && v.x === stillFit.x && v.y === stillFit.y && (pad.clientWidth !== stillFit.W || pad.clientHeight !== stillFit.H)) fitStill();
  redraw();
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
// one line in its color and line font. Dashes are measured in sketch px, so they look the same on every device.
let penWidth = 3;
function pen(c, o, thin) {
  c.strokeStyle = inkHex(inkOf(o)); c.lineWidth = penWidth * (thin ? 0.55 : 1); c.lineJoin = 'round';
  const f = o.f || (o.cn ? 'h' : ''); c.lineCap = f ? 'butt' : 'round'; c.setLineDash(f ? N.FONTS[f].dash : []);
}
function drawLine(c, pts, o, alpha) {
  c.save(); if (alpha) c.globalAlpha = alpha; pen(c, o);
  c.beginPath(); pts.forEach((p, i) => i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])); c.stroke(); c.restore();
}
// one exact shape (sketch2d.js kinds): the outline; a point is a small cross, a leader has an arrow and its words, notes are just words
function drawShape(c, sh, alpha) {
  c.save(); if (alpha) c.globalAlpha = alpha;
  pen(c, sh, sh.k === 'x' || sh.k === 'C' || sh.cn || sh.k === 'n'); c.beginPath();
  if (sh.k === 'p') { const [x, y] = sh.p[0]; c.setLineDash([]); c.moveTo(x - 7, y); c.lineTo(x + 7, y); c.moveTo(x, y - 7); c.lineTo(x, y + 7); c.stroke(); c.beginPath(); c.arc(x, y, 2.5, 0, 7); c.fillStyle = c.strokeStyle; c.fill(); }
  else if (sh.k === 'n' || sh.k === 'N') {
    const b = N.noteBox(sh), z = sh.sz; c.setLineDash([]);
    if (sh.k === 'n') {
      const [a, q] = sh.p, e = [b.left ? q[0] - z * 0.4 : q[0] + z * 0.4, q[1]], L = Math.hypot(q[0] - a[0], q[1] - a[1]) || 1, ux = (q[0] - a[0]) / L, uy = (q[1] - a[1]) / L, AL = z * 0.6, AW = z * 0.2;
      c.moveTo(a[0], a[1]); c.lineTo(q[0], q[1]); c.lineTo(e[0], e[1]); c.stroke();
      c.fillStyle = c.strokeStyle; c.beginPath(); c.moveTo(a[0], a[1]); c.lineTo(a[0] + ux * AL - uy * AW, a[1] + uy * AL + ux * AW); c.lineTo(a[0] + ux * AL + uy * AW, a[1] + uy * AL - ux * AW); c.closePath(); c.fill();
    }
    c.fillStyle = textHex(inkOf(sh)); c.font = `600 ${z}px Consolas, monospace`; c.textBaseline = 'middle'; c.textAlign = 'left';
    sh.tx.split('\n').forEach((t, i) => c.fillText(t, b.x + z * 0.2, b.y + z * 1.3 * (i + 0.5)));
  } else {
    if (sh.k === 'c') { const r = N.shapeRadius(sh); c.moveTo(sh.p[0][0] + r, sh.p[0][1]); c.arc(sh.p[0][0], sh.p[0][1], r, 0, 2 * Math.PI); }
    else { N.shapePts(sh, 128).forEach((p, i) => i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])); if (N.isClosed(sh)) c.closePath(); }
    c.stroke();
  }
  c.restore();
}
// S: [{pts, c, f, L}], L: labels, SH: shapes
function paintMarks(c, view, S, L, D, H, SH) {
  penWidth = 3 / Math.max(1, view.s);
  for (const st of S) drawLine(c, st.pts, st);
  for (const sh of SH || []) if (N.isDrawn(sh)) drawShape(c, sh, sh.draft ? 0.55 : 1);
  for (const d of D || []) paintDim(c, view, d);
  paintHoles(c, view, H);
  c.lineWidth = 3 / Math.max(1, view.s); c.lineCap = c.lineJoin = 'round';
  c.textBaseline = 'middle';
  for (const lb of L) { c.fillStyle = textHex(inkOf(lb)); c.font = `600 ${lb.size}px Consolas, monospace`; c.fillText(lb.text, lb.x, lb.y); }
}
function redraw() {
  const S = strokes(); if (cur) S.push(Object.assign({ pts: cur }, look()));
  const SH = shapes();
  paint(ctx, v, pad.clientWidth, pad.clientHeight, devicePixelRatio || 1, S, labels(), still(), layer() === 's' ? bgPic() : null, dims(), holes(), SH, unit);
  if (dimming) paintDimDraft();
  if (draft && layer() === 's' && room) { const d = devicePixelRatio || 1; ctx.setTransform(d * v.s, 0, 0, d * v.s, d * v.x, d * v.y); draft.paint(ctx); }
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
  const S = strokes(), L = labels(), D = dims(), H = holes(), SH = shapes();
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
const hitLabel = p => labels().filter(free).reverse().find(L => N.labelHit(L, p));
const hitStroke = p => strokes().filter(free).reverse().find(s => N.strokeHit(s.pts, p, v.s));
// a dimension touched at p: only on its value box (textOnly), or anywhere on it
const hitDim = (p, textOnly) => dims().filter(free).reverse().find(d => { const h = N.dimHit(d, p, v.s); return textOnly ? h === 'text' : !!h; });
const hitHole = p => holes().filter(free).reverse().find(h => N.holeHit(h, p, v.s));
const hitShape = p => shapes().filter(x => free(x) && N.shapeHit(x, p, v.s)).reverse().sort((a, b) => N.shapeDist(a, p) - N.shapeDist(b, p))[0];   // the nearest one
// N-97 Move: the whole shape a press takes: the nearest line within 14 screen px (26 with a pen or a finger, which land less exactly
// than a mouse), else the smallest closed shape (rectangle, circle, closed outline...) the press is inside
function grabShape(p, e) {
  const L = shapes().filter(x => free(x) && N.isDrawn(x)), tol = (e.pointerType === 'mouse' ? 14 : 26) / v.s;
  let best = null, bd = tol; for (const x of L) { const d = N.shapeDist(x, p); if (d < bd) { bd = d; best = x; } }
  return best || N.insideShape(L, p);
}
// a straight line under p for the Angle dim: a freehand stroke, or a shape's line or rectangle edge
const hitLine = p => { const S = hitStroke(p); if (S) return S; const X = hitShape(p); return X && 'lCxrqgP'.includes(X.k) ? { pts: N.shapePts(X) } : null; };
function eraseAt(p) {
  if (!room || !room.canDraw()) return;
  const hIds = holes().filter(h => free(h) && N.holeHit(h, p, v.s)).map(h => h.id);   // one hole at a time (its callout count drops)
  if (hIds.length) { room.erase([], [], layer(), [], hIds.slice(-1)); return; }
  const sIds = strokes().filter(s => free(s) && N.strokeHit(s.pts, p, v.s)).map(s => s.id);
  const lIds = labels().filter(L => free(L) && N.labelHit(L, p)).map(L => L.id);
  const dIds = dims().filter(d => free(d) && N.dimHit(d, p, v.s)).map(d => d.id);   // a whole dimension goes at once
  const shIds = shapes().filter(x => free(x) && N.shapeHit(x, p, v.s)).map(x => x.id);
  if (sIds.length || lIds.length || dIds.length || shIds.length) room.erase(sIds, lIds, layer(), dIds, [], shIds);
}
const RUB_R = 11;   // rub-out radius on the screen, so zooming in makes it finer
function rubAt(p) {
  const r = RUB_R / v.s, take = (k, o, pts) => {
    let any = false; const left = (rub[k][o.id] || [pts]).flatMap(q => { const x = N.strokeRub(q, p, r); if (x) any = true; return x || [q]; });
    if (any) { rub[k][o.id] = left; rub.c[o.id] = { c: o.c, f: o.f, L: o.L }; } };
  room.strokeList(rub.layer).filter(free).forEach(s => take('s', s, s.pts));
  if (rub.layer === 's') room.shapeList().filter(x => free(x) && 'pnNRY'.indexOf(x.k) < 0).forEach(x => take('sh', x, N.shapePts(x, 256)));
}
function trimAt(p) {
  if (layer() === 's') { draft.trimAt(p); return; }   // the sketch: exact shapes stay exact (a circle leaves an arc)
  const S = hitStroke(p), X = !S && hitShape(p), o = S || X;
  if (!o) return;
  const others = strokes().filter(s => s !== S).map(s => s.pts).concat(shapes().filter(x => x.id !== o.id).map(x => N.shapePts(x)));
  room.cut({ [S ? 's' : 'sh']: { [o.id]: N.strokeTrim(S ? S.pts : N.shapePts(X), p, others) } }, layer(), 'Trim');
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
const ptrs = new Map(); let pinch = null, pan = null, lpTimer = 0, lastAt = null;
// the touch in progress makes nothing (a press and hold opened the toolbox)
let untake = null;                                 // Move: the pointer whose lift puts the turn handle away (a press on empty paper)
const dropMove = () => { untake = null; if (drag && drag.kind === 'draft') draft.moveUp(null, null, false); };
function dropTouch() { dropMove(); ptrs.clear(); cur = null; drag = null; pan = null; pinch = null; dimDraft = null; holeDraft = null; rub = null; if (drafting) draft.up(null, null, false); redraw(); }
function layerBlocked() {
  const y = layerOf(curLayer); if (y && !y.h && !y.lk) return false;
  if (!y) { curLayer = 0; return false; }
  status('The layer "' + y.nm + '" is ' + (y.h ? 'hidden' : 'locked') + '. Pick another one in Layers.'); return true;
}
function pinchState() { const [a, b] = [...ptrs.values()]; const r = pad.getBoundingClientRect();
  return { d: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2 - r.left, cy: (a.y + b.y) / 2 - r.top }; }
pad.addEventListener('pointerdown', e => {
  if (!room) return;
  try { pad.setPointerCapture(e.pointerId); } catch (err) { /* pointer already gone */ }
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (ptrs.size === 2) { dropMove(); cur = null; drag = null; pan = null; dimDraft = null; holeDraft = null; if (drafting) draft.up(null, null, false); rub = null; clearTimeout(lpTimer); if (scaling) scaling.down = null; pinch = pinchState(); redraw(); return; }
  if (ptrs.size > 2 || e.button === 2) return;
  lastAt = { x: e.clientX, y: e.clientY };
  if (e.pointerType !== 'mouse' && room.canDraw() && !scaling && !$('left').classList.contains('small')) {   // press and hold: the toolbox comes to the finger
    clearTimeout(lpTimer); lpTimer = setTimeout(() => { if (ptrs.size !== 1 || !ptrs.has(e.pointerId)) return; dropTouch(); tb.openBox(e.clientX, e.clientY, false, true); }, 550);
  }
  // Hand, a viewer, or the sketch is the small picture-in-picture window: look around only (pan; two fingers / wheel zoom), no ink, no tools
  if (!room.canDraw() || e.button === 1 || handing || $('left').classList.contains('small')) {
    if (room.canDraw() && !handing && e.button !== 1 && $('left').classList.contains('small')) status('This window is for looking: drag its grip to a side, or tap its Full screen, to draw.');
    pan = { x: e.clientX, y: e.clientY }; return;
  }
  // "Set scale": 2 taps on the drawing, then the keypad for the real distance.
  // A tap counts when the finger lifts, so a two-finger pinch to zoom in first does not leave a point.
  if (scaling) { if (scaling.pts.length < 2) scaling.down = { id: e.pointerId, p: toWorld(e) }; return; }
  if (holing) { holeDraft = { id: e.pointerId, p0: toWorld(e), sx: e.clientX, sy: e.clientY }; return; }
  if (drafting) { if (layerBlocked()) return; draft.down(toWorld(e), e); return; }
  if (dimming) { const p = toWorld(e); dimDraft = { id: e.pointerId, p0: p, sx: e.clientX, sy: e.clientY, moved: false, a: snapAt(p), b: null, hit: hitDim(p, true) }; redraw(); return; }
  { const p = toWorld(e), sk = moving && layer() === 's';
    untake = null;
    const HH = moving && hitHole(p), DT = !HH && moving && hitDim(p, true), L = !HH && !DT && (typing || moving) && hitLabel(p);
    if (sk && !HH && !DT && !L && draft.moveDown(p, e, 'turn')) { drag = { kind: 'draft' }; return; }   // N-100: the turn handle of the shape Move took last
    if (sk && (HH || DT || L)) draft.took(null);
    if (HH) { drag = { kind: 'h', id: HH.id, x: HH.x, y: HH.y, last: p, layer: layer() }; return; }
    if (sk && !DT && !L && draft.moveDown(p, e, 'point')) { drag = { kind: 'draft' }; return; }   // N-97: a dot moves just that end or corner
    const S = moving && !DT && !L && hitStroke(p), DL = moving && !DT && !L && !S && hitDim(p);
    if (sk && (S || DL)) draft.took(null);
    if (DT || DL) { const d = DT || DL; drag = { kind: 'd', id: d.id, q: d.q.slice(), last: p, sx: e.clientX, sy: e.clientY, moved: false, text: !!DT, layer: layer() }; return; }
    if (L) { drag = { kind: 'l', id: L.id, x: L.x, y: L.y, last: p, sx: e.clientX, sy: e.clientY, moved: false, layer: layer() }; return; }
    if (S) { drag = { kind: 's', id: S.id, pts: S.pts.map(q => [q[0], q[1]]), last: p, layer: layer() }; return; }
    const X = moving && !DT && !L && !DL && grabShape(p, e);
    if (X) { drag = { kind: 'sh', id: X.id, p: X.p.map(q => [q[0], q[1]]), last: p, layer: layer() }; if (sk) draft.took(X.id); return; }
    if (sk) untake = e.pointerId; }                  // empty paper: the turn handle goes when this finger lifts (not if it becomes a pinch)
  if (moving) return;
  if (typing) {
    if (labelEdit) { applyLabelEdit(); return; }   // a tap off the label being changed: keep the change
    if (typed.trim()) { const [x, y] = toWorld(e); if (layerBlocked()) return; room.addLabel(typed, x, y, 24 / v.s, penColor, layer(), { L: layer() === 's' ? curLayer : 0 }); typed = ''; showTyped(); }
    return;
  }
  if (erasing) rubStart(e); else { if (layerBlocked()) return; cur = [toWorld(e)]; }
  if (cur) cur.sx = e.clientX, cur.sy = e.clientY;
});
pad.addEventListener('pointermove', e => {
  if (!ptrs.has(e.pointerId)) { if (e.pointerType === 'mouse') { lastAt = { x: e.clientX, y: e.clientY }; const live = room && room.canDraw() && !$('left').classList.contains('small');
    if (drafting && live) draft.move(toWorld(e), e); else if (moving && live && layer() === 's') pad.style.cursor = draft.moveHover(toWorld(e)) ? 'grab' : 'move'; } return; }
  if (lastAt && Math.hypot(e.clientX - lastAt.x, e.clientY - lastAt.y) > 8) clearTimeout(lpTimer);
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (ptrs.size === 2 && pinch) { const n = pinchState();
    v.x += n.cx - pinch.cx; v.y += n.cy - pinch.cy; zoomAt(n.cx, n.cy, n.d / (pinch.d || 1)); pinch = n; return; }
  if (ptrs.size === 1 && pan) { v.x += e.clientX - pan.x; v.y += e.clientY - pan.y; pan = { x: e.clientX, y: e.clientY }; redraw(); return; }
  if (ptrs.size === 1 && dimDraft && dimDraft.id === e.pointerId) { dimMove(e); return; }
  if (ptrs.size === 1 && drafting) { draft.move(toWorld(e), e); return; }
  if (ptrs.size === 1 && drag && drag.kind === 'draft') { draft.moveMove(toWorld(e), e); return; }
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
  clearTimeout(lpTimer); const mineNow = ptrs.has(e.pointerId), alone = ptrs.size === 1 && !pan; if (mineNow && e.pointerType === 'mouse') lastAt = { x: e.clientX, y: e.clientY };
  ptrs.delete(e.pointerId); if (ptrs.size < 2) pinch = null; pan = null;
  if (rub && rub.id === e.pointerId) rubEnd(e);
  if (holeDraft && holeDraft.id === e.pointerId) { const hd = holeDraft; holeDraft = null;
    if (e.type === 'pointerup' && room && room.canDraw() && Math.hypot(e.clientX - hd.sx, e.clientY - hd.sy) < 12) holeTap(hd.p0); }
  if (dimDraft && dimDraft.id === e.pointerId) { const dd = dimDraft; dimDraft = null; if (e.type === 'pointerup' && room && room.canDraw()) dimUp(dd, toWorld(e)); }
  if (drafting && mineNow && alone) { try { draft.up(toWorld(e), e, e.type === 'pointerup' && !!room && room.canDraw()); } catch (err) { if (String(err && err.message) !== 'nopen') throw err; } }
  if (untake !== null && untake === e.pointerId) { untake = null; if (e.type === 'pointerup') { draft.took(null); redraw(); } }
  if (drag && drag.kind === 'draft') { const ok = e.type === 'pointerup' && !!room && room.canDraw(); drag = null; draft.moveUp(toWorld(e), e, ok); }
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
  if (cur && cur.length > 2 && room && room.canDraw()) { try { room.addStroke(cur, penColor, layer(), layer() === 's' ? look() : { c: penColor }); } catch (err) { /* lost the pen */ } }
  else if (cur && e.type === 'pointerup' && !erasing && room && room.canDraw() && Math.hypot(e.clientX - cur.sx, e.clientY - cur.sy) < 8) {
    const L = hitLabel(toWorld(e)); if (L) { cur = null; openLabelEdit(L.id); }   // a tap on typed text: change it
  }
  cur = null; redraw();
};
pad.addEventListener('pointerup', end); pad.addEventListener('pointercancel', end);
pad.addEventListener('wheel', e => { e.preventDefault(); const r = pad.getBoundingClientRect();
  zoomAt(e.clientX - r.left, e.clientY - r.top, e.deltaY < 0 ? 1.15 : 1 / 1.15); }, { passive: false });
pad.addEventListener('contextmenu', e => { e.preventDefault(); if (e.pointerType !== 'touch' && e.button === 2 && room && room.canDraw() && !$('left').classList.contains('small')) tb.openBox(e.clientX, e.clientY); });   // right click: the toolbox

function setMode(m, quiet, id) {
  erasing = m === 'erase'; rub = null; $('erasebar').hidden = !erasing; typing = m === 'type'; moving = m === 'move';
  drafting = m === 'draft' ? id : null; handing = m === 'hand'; draft.set(drafting); const wasMoving = draft.moveOn(); draft.setMove(moving); if (wasMoving !== moving) redraw();   // Move's dots show or go at once
  dimming = m === 'dim'; dimDraft = null; dimPick = null; dimEdit = null;
  $('dimbar').hidden = !dimming;
  if (labelEdit || holeDepth) { typed = ''; showTyped(); }   // an abandoned text or depth edit leaves nothing to place
  holing = m === 'hole'; holeDraft = null; holeEdit = null; holeDepth = false; labelEdit = null; $('kdel').hidden = true;
  if (holing) { holeGroup = newGroup(); refreshHoleBar(); }
  $('holebar').hidden = !holing;
  const wasScaling = !!scaling;
  scaling = m === 'scale' ? { pts: [] } : null;
  $('setScale').classList.toggle('go', m === 'scale');
  $('keys').hidden = !typing;
  $('kok').hidden = !scaling;
  $('khint').textContent = scaling ? scaleHint() : 'Type, then tap the sketch where it goes.';
  if (scaling || wasScaling) { typed = ''; showTyped(); redraw(); }
  pad.style.cursor = padCursor();
  refreshPens();
  if (drafting) { redraw(); if (!quiet) status(draft.picked().length ? draft.picked().length + ' picked. ' + draft.hint(drafting) : draft.hint(drafting) + (/^sh/.test(drafting) ? (snapOn ? ' Snaps to the grid.' : ' Freeform.') : '')); return; }
  if (handing) { if (!quiet) status('Hand: one finger moves the sketch, two fingers zoom. No ink. Tap a pencil or a shape to draw again.'); return; }
  if (dimming) { refreshDimBar(); if (!quiet) status(DIM_HINT[dimKind]); return; }
  if (holing) { if (!quiet) status(holeHint()); return; }
  if (!quiet) status(scaling ? 'Set scale: tap 2 points on the drawing whose real distance you know.' : erasing ? ERASE_HINT[eraseKind] : typing ? 'Type: enter text, tap the sketch to place it. Drag any text to move it.' : moving ? draft.moveHint() : 'Draw mode.');
}
const ERASE_HINT = { r: 'Rub out: only what is under the pen goes. Zoom in for a finer eraser.', t: 'Trim: tap a piece of a line. It goes back to the nearest line that crosses it.', w: 'Whole line: touch a line and all of it goes.' };
const padCursor = () => room && !room.canDraw() ? 'grab' : handing ? 'grab' : erasing ? 'cell' : typing ? 'text' : moving ? 'move' : 'crosshair';
// which tool is in hand, by its toolbox id
const toolNow = () => erasing ? 'erase' : typing ? 'type' : moving ? 'move' : dimming ? dimTool : holing ? 'hole' : handing ? 'hand' : drafting ? drafting : scaling ? '' : penColor === 'r' ? 'red' : 'black';
// the toolbox: which tool is lit; Snap / Freeform; in | mm
function refreshPens() {
  if (tb) tb.refresh();
  $('snap').textContent = snapOn ? 'Snap' : 'Freeform'; $('snap').classList.toggle('free', !snapOn);
  $('snap').title = snapOn ? 'Shapes snap to the grid (tap for Freeform)' : 'Freeform: shapes go exactly where you drag (tap for Snap)';
  for (const sp of $('unit').querySelectorAll('span')) sp.classList.toggle('on', sp.dataset.u === unit);
}
$('snap').onclick = () => {
  snapOn = !snapOn; try { if (store) store.setItem(SNAP_KEY, snapOn ? 'snap' : 'free'); } catch (e) { /* ignore */ }
  refreshPens(); savePrefsSoon(); status(snapOn ? 'Snap: shapes snap to the grid and to points.' : 'Freeform: shapes go exactly where you drag.');
};
// the grid shapes snap to (5 mm, 1 mm zoomed in; inch mode 1/8 in, 1/16 in zoomed in)
const gridAt = p => N.gridSnap(p, N.shapeGridStep(v.s, unit));
// what the drafting tools can catch: points and outlines of everything shown. skip = {id: 1} of the things being dragged
function snapData(skip) {
  const H = shapes().filter(x => N.isDrawn(x) && !(skip && skip[x.id])), S = strokes().filter(s => !(skip && skip[s.id]));
  if (!skip && snapCache && snapCache.data) return snapCache.data;
  const targets = [].concat(...H.map(N.snapTargets), N.snapPoints(S.map(s => s.pts)).map(q => ({ p: q.p, t: q.k === 'center' ? 'center' : 'end', free: true })), holes().filter(h => !(skip && skip[h.id])).map(h => ({ p: [h.x, h.y], t: 'center' })), dims().filter(d => !(skip && skip[d.id])).flatMap(d => d.p.map(p => ({ p, t: 'end' }))));
  const data = { targets, prims: [].concat(...H.map(N.prims), ...S.map(s => N.prims({ pts: N.rdp(s.pts, 0.7) }))) };
  if (!skip) { allSnapPoints(); snapCache.data = data; }
  return data;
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
  refreshPens(); showDepth(); redraw(); if (mover) mover.refresh();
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
// a tool from the toolbox (the dock, the pop-up or a letter key)
// N-108: how often and how lately this person uses each 2D tool, on this device (napkin_use); the most-used strip reads it
// when the 2D pane opens (tb.strip), never while it is in use, so nothing jumps around under the finger
const USE_KEY = 'napkin_use', FIXED_2D = ['hand'];
const stripH = k => { const b = paneEl[k] && paneEl[k].querySelector('.pipbar'); return b ? b.offsetHeight : 0; };   // a pane's strip on top (N-107)
// what the 2D toolbar and options stay clear of, px from each side of the 2D pane: its strip on top, and dock tabs on its edges
function padInsets() {
  const I = { t: lay.three ? stripH('2d') : 0, r: 0, l: 0, b: 0 };
  if (!lay.three) return I;
  const P = paneEl['2d'].getBoundingClientRect();
  for (const k of STAGES) {
    const t = $('tab_' + k); if (!t || t.hidden) continue;
    const r = t.getBoundingClientRect(), e = t.dataset.e;
    if (r.bottom <= P.top || r.top >= P.bottom || r.right <= P.left || r.left >= P.right) continue;   // not on this pane
    if (e === 'l') I.l = Math.max(I.l, r.right - P.left); else if (e === 'r') I.r = Math.max(I.r, P.right - r.left);
    else if (e === 't') I.t = Math.max(I.t, r.bottom - P.top); else if (e === 'b') I.b = Math.max(I.b, P.bottom - r.top);
  }
  return I;
}
let useCounts = (() => { try { const o = JSON.parse((store && store.getItem(USE_KEY)) || '{}'); return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; } })();
const useOf = pane => (useCounts[pane] && typeof useCounts[pane] === 'object' ? useCounts[pane] : {});
function useCount(pane, id) {
  if (KID || FIXED_2D.includes(id)) return;
  useCounts = Object.assign({}, useCounts, { [pane]: N.useBump(useOf(pane), id) });
  try { if (store) store.setItem(USE_KEY, JSON.stringify(useCounts)); } catch (e) { /* ignore */ }
}
function runTool(id) {
  if (!room || !room.canDraw() || !toolAllowed(id)) return;
  useCount('2d', id);
  const kind = { dimAng: 'g', dimRad: 'r', dimDia: 'd' }[id];
  if (id === 'black' || id === 'red') { setMode('draw', true); setColor(id === 'red' ? 'r' : penInk); }
  else if (id === 'erase' || id === 'move') setMode(id);
  else if (id === 'type' || id === 'hole') setMode((id === 'type' ? typing : holing) ? 'draw' : id);
  else if (id === 'hand') setMode(handing ? 'draw' : 'hand');
  else if (id === 'dim') { const was = dimming && dimTool === 'dim'; dimTool = 'dim'; if ('grd'.includes(dimKind) && !was) dimKind = 's'; setMode(was ? 'draw' : 'dim'); }
  else if (kind) { dimTool = id; dimKind = kind; setMode('dim'); }
  else if (id === 'roomTool') openRoomTool();
  else if (draft.has(id)) setMode('draft', false, id);
}
// zoom so the whole drawing shows, clear of the toolbox and the options panel
function fitAll() {
  const P = [].concat(...strokes().map(s => s.pts), ...shapes().map(N.shapeExtent), ...dims().map(N.dimExtent), holes().length ? N.holeExtent(holes(), HOLE_Z) : [], labels().flatMap(L => [[L.x, L.y - L.size], [L.x + L.size * 0.6 * L.text.length, L.y + L.size]]));
  if (!P.length) { v.s = 1; v.x = 0; v.y = 0; redraw(); status('Reset view.'); return; }
  const x0 = Math.min(...P.map(p => p[0])), x1 = Math.max(...P.map(p => p[0])), y0 = Math.min(...P.map(p => p[1])), y1 = Math.max(...P.map(p => p[1])), lr = pad.getBoundingClientRect(), W = lr.width, H = lr.height;
  const e = tb.state(), side = id => $(id).hidden ? 0 : $(id).offsetWidth, tall = id => $(id).hidden ? 0 : $(id).offsetHeight, m = { l: 12, r: 12, t: 12 + (lay.three ? stripH('2d') : 42), b: 12 };
  if (e.tbx.e && !e.tbx.shut) m[e.tbx.e] += 'lr'.includes(e.tbx.e) ? side('tbx') : tall('tbx'); if (e.opt.shown && e.opt.e) m[e.opt.e] += 'lr'.includes(e.opt.e) ? side('topt') : tall('topt');
  const w = Math.max(80, W - m.l - m.r), h = Math.max(60, H - m.t - m.b), k = Math.min(20, Math.max(0.2, Math.min(w / Math.max(40, x1 - x0), h / Math.max(40, y1 - y0)) * 0.95));
  v.s = k; v.x = m.l + w / 2 - (x0 + x1) / 2 * k; v.y = m.t + h / 2 - (y0 + y1) / 2 * k; redraw(); status('The whole drawing shows.');
}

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
  if (layerBlocked()) return;
  try { id = room.addDim({ k, p, q, z, L: curLayer }); } catch (err) { return; }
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
    const A3 = X && X.k === 'a' ? N.arc3(X.p) : null;
    const c = X ? (X.k === 'c' ? { cx: X.p[0][0], cy: X.p[0][1], r: N.shapeRadius(X), full: true } : A3 ? { cx: A3.c[0], cy: A3.c[1], r: A3.r, full: false } : null) : S && N.circleOf(S.pts);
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
    const seg = S && N.segmentAt(S.pts, p), tip = seg && sn.k && seg.some(q => Math.hypot(q[0] - sn.p[0], q[1] - sn.p[1]) < 0.5);      // a tap near a line's middle still means the line
    if (seg && !tip && sn.k !== 'corner') { dimPick = { mode: 'lines', segs: [seg], taps: [p] }; status('Angle: now tap the second line.'); }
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
  if (optEdit) closeOptEdit(true);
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
  if (layerBlocked()) return;
  try { room.addHole(Object.assign({}, holeSet, { L: curLayer, x: q[0], y: q[1], g: holeGroup })); } catch (err) { return; }
  status(holeHint());
}
// depth: the keypad types it (empty = THRU)
function openHoleDepth() {
  if (!room || !room.canDraw()) return;
  if (optEdit) closeOptEdit(true);
  holeDepth = true; typed = holeSet.d || ''; showTyped(); keyset = NUM; buildKeys();
  $('keys').hidden = false; $('kok').hidden = false;
  $('khint').textContent = 'Type the hole depth in mm, then OK. Empty = THRU.';
  status('Type the hole depth in mm (holes are metric), then OK. Leave it empty for THRU.'); refreshHoleBar();
}
// N-93: a number in the tool options strip (Fillet radius, Offset, Text height ...), typed on this keypad, so a finger never
// opens the device's own keyboard over the drawing. Each key sets the option at once (the preview follows); OK keeps it,
// Close puts back what was there. A length is typed in the in | mm unit shown (or with its own " or mm).
let optEdit = null;   // {label, len, value, type(v), cancel(), keep: what the keypad held before} while it types a tool option
function openOptEdit(o) {   // keep: only the Text tool's words come back afterwards
  if (optEdit) closeOptEdit(true);
  if (dimEdit) closeDimEdit();
  if (holeDepth) closeHoleDepth(false);
  if (labelEdit) closeLabelEdit();
  optEdit = Object.assign({ keep: typing ? typed : '', set: keyset }, o); typed = String(o.value || ''); showTyped(); keyset = NUM; buildKeys();
  $('keys').hidden = false; $('kok').hidden = false; $('keys').classList.add('top');
  $('khint').textContent = o.label + (o.len ? ' (' + N.unitName(unit) + ')' : '') + ': type it, then OK.';
}
function closeOptEdit(save) {
  const o = optEdit; optEdit = null; $('keys').classList.remove('top');
  if (o && !save) o.cancel();
  typed = o ? o.keep : ''; keyset = o ? o.set : keyset; buildKeys(); showTyped(); closeKeysFor();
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
  if (optEdit) closeOptEdit(true);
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
function showTyped() { $('kshow').textContent = (typed || ' ') + (holeDepth && /^\d*\.?\d+$/.test(typed) ? ' mm' : optEdit && optEdit.len && /^\d*\.?\d+$/.test(typed) ? ' ' + N.unitName(unit) : ''); }   // hole depth: a bare number is mm; a tool length: the unit shown
function key(k) {
  if (k === 'close') return optEdit ? closeOptEdit(false) : labelEdit ? closeLabelEdit() : holeDepth ? closeHoleDepth(false) : dimEdit ? closeDimEdit() : setMode('draw');
  if (k === 'ok') return optEdit ? closeOptEdit(true) : labelEdit ? applyLabelEdit() : holeDepth ? closeHoleDepth(true) : dimEdit ? applyDimValue() : applyScale();
  if (k === 'ABC') { keyset = ABC; return buildKeys(); }
  if (k === '123') { keyset = NUM; return buildKeys(); }
  if (k === '⌫') typed = typed.slice(0, -1); else if (typed.length < 40) typed += k === 'space' ? ' ' : k;
  showTyped();
  if (optEdit) optEdit.type(typed);   // the tool option follows each key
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
// N-99: the Layers window floats the same way (its grip moves it; it is not resized). Drawing goes on while it is open; the X
// closes it (toolbox.js fills it). Where it sits is kept on this device; the first time it opens at the upper left of the sketch.
const LWIN_KEY = 'napkin_lwin';
let lwinAt = (() => { try { const o = JSON.parse((store && store.getItem(LWIN_KEY)) || 'null'); return o && isFinite(o.x) && isFinite(o.y) ? { x: +o.x, y: +o.y } : null; } catch (e) { return null; } })();
function lwinClamp(at) { const el = $('lwin'), w = el.offsetWidth, h = el.offsetHeight; return { x: Math.max(0, Math.min(innerWidth - w, at.x)), y: Math.max(0, Math.min(innerHeight - h, at.y)) }; }
function lwinPlace() {
  const el = $('lwin'); if (el.hidden) return;
  const L = $('left').getBoundingClientRect(), b = lwinClamp(lwinAt || { x: L.left + 10, y: L.top + 56 });
  el.style.left = Math.round(b.x) + 'px'; el.style.top = Math.round(b.y) + 'px';
}
const lwinPanel = {
  box: () => { const r = $('lwin').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; },
  set: b => { lwinAt = lwinClamp(b); lwinPlace(); },
  done: () => { if (!lwinAt) return; try { if (store) store.setItem(LWIN_KEY, JSON.stringify({ x: Math.round(lwinAt.x), y: Math.round(lwinAt.y) })); } catch (e) { /* ignore */ } }
};
floatDrag($('lgrip'), 'move', lwinPanel);
addEventListener('resize', lwinPlace);
$('kdock').onclick = () => { kb.float = false; kbSave(); kbApply(); };
addEventListener('resize', () => { if (kb.float) kbApply(); });
new MutationObserver(() => kbFit()).observe($('keys'), { attributes: true, attributeFilter: ['hidden'] });
kbApply();
addEventListener('keydown', e => {
  const scaleKeys = scaling && scaling.pts.length === 2;
  const ae = document.activeElement;
  if (!(typing || scaleKeys || dimEdit || labelEdit || holeDepth || optEdit) || (ae && /^(INPUT|SELECT|TEXTAREA)$/.test(ae.tagName))) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;   // Ctrl+V and other shortcuts are not typing
  if (e.key === 'Enter' && (optEdit || labelEdit || holeDepth)) { key('ok'); e.preventDefault(); }
  else if (e.key === 'Escape' && (optEdit || labelEdit || holeDepth)) key('close');
  else if (e.key === 'Enter' && dimEdit) { applyDimValue(); e.preventDefault(); }
  else if (e.key === 'Enter' && scaleKeys) { applyScale(); e.preventDefault(); }
  else if (e.key === 'Backspace') { key('⌫'); e.preventDefault(); }
  else if (e.key === 'Escape') { if (dimEdit) closeDimEdit(); else setMode('draw'); }
  else if (e.key.length === 1) key(e.key === ' ' ? 'space' : e.key.toUpperCase()); });
buildKeys(); showTyped();
$('fit').onclick = () => fitAll();
// "Start over": an in-page confirm (no browser pop-up), then the whole room goes blank for everyone
// Clear and Start over (in the room menu) ask first, in the page (no browser pop-up)
let confirmAct = null, confirmAny = false;
// anyone = true: a question for anyone in the room (Record my taps); otherwise only the pen holder's yes does anything
// the buttons name the outcome (D-3): yes = what happens, no = what stays ("Keep it" unless told)
function askFirst(msg, yes, act, anyone, no) { $('cmsg').textContent = msg; $('cyes').textContent = yes; $('cno').textContent = no || 'Keep it'; confirmAct = act; confirmAny = !!anyone; $('confirm').hidden = false; }
$('startOver').onclick = () => {
  if (!room || !room.canDraw()) return;
  const n = Object.keys(room.people).length, who = n > 1 ? 'all ' + n + ' people here' : 'everyone who opens this room';
  askFirst('Start over for ' + who + '? The sketch, the model and the chat go. Undo can bring back the sketch and the model, not the chat.', 'Start over', () => wipeDo('startover'));
};
// press and hold: a stray tap does nothing (it says to hold); the button fills while held, then Clear, then the Undo notice
function holdButton(b, act) {
  if (!b) return; let t = 0;
  const stop = () => { if (!t) return; clearTimeout(t); t = 0; b.classList.remove('arm'); status('Hold Clear until it fills. A tap does nothing.'); };
  b.addEventListener('pointerdown', e => { if (b.disabled) return; e.preventDefault(); try { b.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ } b.classList.add('arm'); t = setTimeout(() => { t = 0; b.classList.remove('arm'); closeMenus(); act(); }, 900); });
  b.addEventListener('pointerup', stop); b.addEventListener('pointercancel', stop);
  b.addEventListener('click', e => {     // the menu stays open on a tap, so the words "hold" stay in sight
    e.stopPropagation();
    if (e.detail === 0 && !b.disabled) { closeMenus(); act(); }   // Enter or Space (no pointer): a key press is on purpose; Undo brings it back
  });
}
holdButton($('clear'), () => { if (room && room.canDraw()) { draft.cancel(); wipeDo('clear'); } });
$('cno').onclick = () => { $('confirm').hidden = true; confirmAct = null; };
$('confirm').addEventListener('click', e => { if (e.target === $('confirm')) { $('confirm').hidden = true; confirmAct = null; } });
$('cyes').onclick = async () => {
  $('confirm').hidden = true;
  const act = confirmAct, any = confirmAny; confirmAct = null; confirmAny = false;
  if (!room || (!any && !room.canDraw()) || !act) return;
  await act();
};
// ---------- N-109: Clear and Start over wipe for everyone. The person who did it gets a notice with Undo for a minute;
// Undo puts back what was wiped (room.unwipe: what was drawn since stays), and after a Start over asks Claude's PC to post
// the model again (it cannot come back from a page: the rules let only Claude post a model). The chat cannot come back. ----------
const WIPE_S = 60;
let wipeSnap = null, wipeEnd = 0, wipeTimer = 0, chgSeq = 0;
// a change after the wipe (this device's own step, or someone else's while the pen is theirs) ends the offer; the count
// also catches one made while the Clear was still on its way, before the notice showed
function laterChange() { chgSeq++; if (wipeSnap) wipeHide(); }
// "Claude is building" as the page shows it: a request still waiting, not answered by a model, not timed out
function waitingNow() {
  const r = room, w = r && r.wait && r.wait.n > waitDone ? r.wait : null;
  return !!(w && N.waitState(w, r.serverNow() + clockSkew));
}
const wipeBox = document.createElement('div');
wipeBox.id = 'wipe'; wipeBox.hidden = true; wipeBox.setAttribute('role', 'status');
wipeBox.innerHTML = '<span id="wipeMsg"></span><button type="button" id="wipeUndo">Undo</button><button type="button" id="wipeX" aria-label="Close the notice">&#10005;</button>';
document.body.appendChild(wipeBox);
const wipeLeft = () => Math.max(0, Math.ceil((wipeEnd - Date.now()) / 1000));
function wipeHide() { clearInterval(wipeTimer); wipeTimer = 0; wipeBox.hidden = true; wipeSnap = null; }
function wipePaint() { const s = wipeLeft(); if (!s || !room) { wipeHide(); return; } $('wipeUndo').textContent = 'Undo (' + s + ' s)'; }
function wipeShow(snap, end) {
  wipeSnap = snap; wipeEnd = end || Date.now() + WIPE_S * 1000;
  $('wipeMsg').textContent = snap.kind === 'clear' ? (snap.layer === 'f' ? 'The marks on the still are cleared for everyone.' : 'The sketch is cleared for everyone.')
    : 'Started over for everyone.' + (snap.model ? ' Undo also asks Claude\'s PC for the model again.' : '') + ' The chat cannot come back.';
  wipeBox.hidden = false; clearInterval(wipeTimer); wipeTimer = setInterval(wipePaint, 1000); wipePaint();
}
$('wipeX').onclick = wipeHide;
$('wipeUndo').onclick = async () => {
  const snap = wipeSnap, end = wipeEnd, r = room;
  if (!snap || !r) { wipeHide(); return; }
  if (!r.canDraw()) { status('Take the pen first, then Undo.'); return; }
  wipeHide();
  let seq = chgSeq;
  try { const p = r.unwipe(snap); seq = chgSeq; await p; }   // its own step counted: only a later change stops a retry
  catch (e) {
    if (String(e && e.message) === 'nostill') { status('The still those marks were on is closed, so they cannot come back.'); return; }
    if (room === r && chgSeq === seq && Date.now() < end - 1000) wipeShow(snap, end);   // the copy stays: Undo again once the internet is back
    status('Could not undo. Check the internet, then press Undo again.'); return;
  }
  if (room !== r) return;                                     // left the room meanwhile
  const busy = (r.model && N.hasModel(r.model)) || waitingNow();   // a model is up again, or Claude is building one: leave it be
  if (!snap.model || busy) { status(snap.kind === 'clear' ? 'Undone: it is back for everyone.' : 'Undone: the sketch is back for everyone. The chat cannot come back.'); return; }
  try { await askBack(snap.model, r); status('The sketch is back. Claude\'s PC is posting ' + snap.model + ' again. The chat cannot come back.'); }
  catch (e) { status(cantSend(e, 'The sketch is back, but the model could not be asked for. Try Bring back Claude\'s last model in the room menu.')); }
};
async function wipeDo(kind) {
  const r = room;
  if (!r || !r.canDraw()) return;
  const snap = r.wipeSnap(kind, layer());
  snap.model = kind === 'startover' && r.model && N.hasModel(r.model) ? String(r.model.name || 'the model').slice(0, 80) : null;
  let seq = 0;                             // the count once the wipe's own step is in (it is counted as the wipe is made)
  try {
    if (kind === 'clear') { const p = r.clear(layer()); seq = chgSeq; await p; status('Cleared for everyone.'); }
    else { const p = r.startOver(); seq = chgSeq; await p; showSeq++; if (localShown) clearedView(); setMode('draw', true); status('Started over: a blank sheet for everyone.'); }   // a file opened here goes too (with no model from Claude in the room, nothing else clears it); showSeq++ drops a file still being read
  } catch (e) { status(kind === 'clear' ? 'Could not clear. Check the internet and try again.' : 'Could not start over. Check the internet and try again.'); return; }
  if (room !== r || chgSeq !== seq) return;   // left, or something changed while the wipe was on its way: no Undo over it
  r.wipeTrim(snap);                        // only what really went (a kid's Clear leaves the ideas she cannot see)
  if (Object.keys(snap.rec).length || snap.bg || snap.fz || snap.model) wipeShow(snap);
}
// Bring back Claude's last model: the model last seen in this room (its name kept on this device); Claude's PC posts it again
const LAST_MODEL_KEY = c => 'napkin_last_model_' + c;
const lastModelName = () => { try { return room ? store.getItem(LAST_MODEL_KEY(room.code)) : null; } catch (e) { return null; } };
const askBack = (name, r = room) => r.sideRequest('restore', { restore: { name } }, { text: 'Bring back Claude\'s last model (' + name + ')', chat: 'Bring back Claude\'s last model (' + name + ')', wait: 'build' });
// a page from before v40 has neither room-menu button (the code can arrive before the page does): make them here, so it starts
for (const [id, cls, text] of [['bringBack', 'tool', 'Bring back Claude\'s last model'], ['watchBtn', '', 'Record my taps for Claude...']]) if (!$(id)) {
  const b = document.createElement('button'); b.id = id; b.hidden = true; if (cls) b.className = cls; b.textContent = text;
  ($(id === 'bringBack' ? 'menu3d' : 'moreMenu') || $('moreMenu')).insertBefore(b, id === 'bringBack' ? null : $('leave'));
}
$('bringBack').onclick = async () => {
  const name = lastModelName(), r = room;
  if (!r || !r.canDraw() || !name) return;
  if (r.model && N.hasModel(r.model)) { status('A model is already showing.'); return; }
  if (waitingNow()) { status('Claude is building right now. Try again when it is done.'); return; }
  try { const n = await askBack(name, r); status('Asked Claude\'s PC to post ' + name + ' again (request ' + n + ').'); }
  catch (e) { status(cantSend(e, 'Could not ask for the model.')); }
};
// the 3D menu shows Bring back only when no model is up (D-5); the room menu shows Record my taps only where it is allowed
function menuItems() {
  const name = lastModelName(), up = !!(room && room.model && N.hasModel(room.model));
  $('bringBack').hidden = up || !name;
  $('bringBack').textContent = 'Bring back Claude\'s last model' + (name ? ' (' + name + ')' : '');
  $('watchBtn').hidden = !watchAllowed() || watch.state !== 'off';
}
for (const b of document.querySelectorAll('.mbtn')) b.addEventListener('click', menuItems);
// ---------- N-109 watch-me: the room's owner (or an account with the "watch" pack, Mike) records one session of taps for
// Claude (js/watchme.js). Never in kids' rooms: kid mode (through the town's door), room TOWN, a child's own town room. ----------
const watchAllowed = () => !!room && !!user && !KID && room.code !== 'TOWN' && room.code !== (userRec && userRec.prefs && userRec.prefs.town_room) && (room.owner === user.key || features.watch === true);
const watch = makeWatch({ status, allowed: watchAllowed, sendError: e => cantSend(e, 'Could not send the recording.'),
  send: (rec, summary) => room.sideRequest('watch', { watch: rec }, { text: summary }),
  bigPane: () => (lay.three ? paneDesc() : 'split'), tool: () => NAPKIN_DEBUG.mode() });
$('watchBtn').onclick = () => {
  if (!watchAllowed()) return;
  askFirst('Record your taps for Claude? Until you press Stop: which buttons, tools, panes and menus you use, with the times. Not the sketch, not the chat, nothing you type. Then you choose: Send to Claude or Throw away.', 'Start recording', () => { watch.start(); }, true, 'Not now');
};
$('undo').onclick = () => { if (room && room.canDraw()) room.undo(layer()); };
// Redo: puts back what Undo took (in order); greyed when there is nothing to put back. A new change empties it (room.js).
function refreshRedo() { if (room) { $('redo').disabled = !room.canRedo(layer()); $('undo').disabled = !room.canUndo(layer()); } }
$('redo').onclick = () => { if (room && room.canRedo(layer())) room.redo(layer()); };
// Ctrl+Z = Undo; Ctrl+Y or Ctrl+Shift+Z = Redo (not while typing in a field)
addEventListener('keydown', e => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || !room || !room.canDraw()) return;
  const ae = document.activeElement, k = e.key.toLowerCase();
  if (ae && (/^(INPUT|SELECT|TEXTAREA)$/.test(ae.tagName) || ae.isContentEditable)) return;
  if (k === 'z' && !e.shiftKey) { e.preventDefault(); if (drafting && draft.points()) { draft.cancel(); return; } room.undo(layer()); }
  else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); if (room.canRedo(layer())) room.redo(layer()); }
});
// the color of the pen, the shapes and typed text
function setColor(c) { penColor = N.inkOk(c); if (penColor !== 'r') penInk = penColor; if (drawingNow() || c === 'r') status(c === 'r' ? 'Red pencil: redline what should change.' : N.INKS[penColor].name[0].toUpperCase() + N.INKS[penColor].name.slice(1) + ' pencil.'); refreshPens(); redraw(); }
const drawingNow = () => !erasing && !typing && !moving && !dimming && !holing && !scaling && !drafting && !handing;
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
  m.style.maxHeight = Math.max(120, Math.round(innerHeight - r.bottom - 14)) + 'px';   // a phone on its side: the menu scrolls instead of running off the screen
  m.style.left = Math.round(Math.max(6, Math.min(r.left, innerWidth - m.offsetWidth - 6))) + 'px';
};
// a choice closes its menu. The path is the one the tap took: Picture in picture rewrites its own label as it switches, so the
// label tapped is no longer inside the button by the time the click reaches the menu (the menu used to stay open over the page)
for (const m of document.querySelectorAll('.menu')) m.addEventListener('click', e => { if (e.composedPath().some(n => n instanceof HTMLButtonElement)) closeMenus(); });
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
// the PDF reader: our own checked copy (family-shared vendor/), pinned; its folder comes from shared/config/libraries.js
const PDFJS = () => new URL('../shared/' + window.FAMILY_LIBS['pdfjs-dist'].path + 'build/', import.meta.url).href;
let pdfLib = null, pdfDoc = null;
function getPdfLib() {
  if (!pdfLib) {
    pdfLib = Promise.resolve().then(PDFJS).then(base => import(base + 'pdf.min.mjs').then(m => { m.GlobalWorkerOptions.workerSrc = base + 'pdf.worker.min.mjs'; return m; }));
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
// a picture or a PDF, by its type or its name (a model file's type is often blank or odd on phones: js/openmodel.js reads it)
const isPicture = f => /^image\//i.test(f.type || '') || /pdf$/i.test(f.type || '') || /\.(png|jpe?g|gif|webp|bmp|heic|heif|pdf)$/i.test(f.name || '');
// N-103 Open a model: an STL, 3MF or GLB from this device, shown in the 3D view of this device only (the room's rules let
// only Claude post a model). Anyone in the room may (no pen needed). It stays until Claude's next model, Start over or
// leaving; Save STL and Section view work on it. The picker takes any file: js/openmodel.js tells the kind by what is inside.
const OPEN_SAY = {
  big: 'That file is over ' + Math.round(OPEN_LIMITS.file / 1048576) + ' MB, too big to open here. Save a smaller copy and try again.',
  empty: 'That file has no shapes in it.',
  kind: 'Napkin opens STL, 3MF and GLB files, and that file is none of those.',
  corrupt: 'Could not read that file. It may be damaged or only partly downloaded.',
  bomb: 'That 3MF unpacks to more than ' + Math.round(OPEN_LIMITS.unzip / 1048576) + ' MB, too big to open here.',
  detail: 'That model is too detailed to open here (more than ' + (OPEN_LIMITS.tris / 1e6) + ' million triangles, or more than ' + OPEN_LIMITS.pieces.toLocaleString('en-US') + ' pieces).',
  large: 'That 3MF holds more than ' + Math.round(OPEN_LIMITS.xml / 1048576) + ' MB of model text, too big to open here.',
  external: 'That GLB keeps its shapes in other files. Save it as one self-contained .glb and try again.',
  packed: 'That GLB is compressed in a way Napkin cannot read (Draco or meshopt). Export it without compression.',
  no3d: 'That zip file is not a 3MF model.',
};
let opened = { n: 0, state: 'none' };            // the last Open a model, for the checks (NAPKIN_DEBUG.opened)
let openSeq = 0, localShown = false;             // the newest file picked; is a file from this device showing now
// The button and the picker can be missing: an older copy of the page running this code (see RELEASE at the top). Then the
// menu item just is not there; the rest of the app must still start.
// One Open (N-107): any file. A picture or PDF needs the pen and goes under the sketch; a model (STL, 3MF, GLB) opens in 3D, here only.
$('open').onclick = () => {
  const input = $('modelIn');
  if (!room || !input) return;
  input.onchange = () => {
    const f = input.files && input.files[0]; input.value = '';      // the same file can be picked again
    if (!f) return;
    if (!isPicture(f)) { openModel(f); return; }
    if (room.frozen) { status('Close the still first (2D menu), then open the picture.'); return; }
    if (room.canDraw()) { paneShow('2d'); loadFile(f, 'The picture'); } else status('Request the pen to put a picture or PDF on the sketch.');
  };
  input.click();
};
async function openModel(file) {
  // a model from Claude, Start over, leaving, or a newer file while this one is read wins, and this one is dropped. Nothing
  // is cancelled when the reading starts: a model from Claude still on its way shows if this file fails.
  const n = opened.n + 1, mine = ++openSeq, s0 = showSeq;
  opened = { n, state: 'busy' };
  status('Opening ' + (String(file.name || 'the file').replace(/[\u0000-\u001f]/g, '').slice(0, 60)) + '...');
  await new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));     // the line shows before the work starts
  let res;
  const t0 = performance.now();
  try { res = await readModel(file); }
  catch (e) {
    const code = e instanceof OpenError ? e.code : 'corrupt';
    if (mine === openSeq) opened = { n, state: 'fail', code };
    if (mine === openSeq && s0 === showSeq) status(OPEN_SAY[code] || OPEN_SAY.corrupt);
    return;
  }
  if (mine !== openSeq || s0 !== showSeq || !room) { if (mine === openSeq) opened = { n, state: 'dropped' }; return; }
  showSeq++;                                     // now it shows: a model from Claude picked up before the file does not land on top
  setModel(res.group, 'Your file', res.name + ': only you see this model (it came from your device).', { local: true });
  paneShow('3d');
  const mm = res.size.map(v => v >= 100 ? Math.round(v) : Math.round(v * 10) / 10).join(' x ');
  status('Opened ' + res.name + ' (' + res.kind + ', ' + (res.parts > 1 ? res.parts + ' parts, ' : '') + mm + ' mm). Only you see it.');
  opened = { n, state: 'done', kind: res.kind, parts: res.parts, tris: res.tris, size: res.size, name: res.name, readMs: Math.round(performance.now() - t0) };
}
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
    paint(off.getContext('2d'), { s: k, x: -box.x0 * k, y: -box.y0 * k }, W, H, 1, S, L, null, b, D, HL, SH);
    const png = off.toDataURL('image/png');
    if (png.length < N.REQ_MAX_CHARS) return { png, w: W, h: H, k, box };
    k *= Math.min(0.8, Math.sqrt(N.REQ_MAX_CHARS / png.length) * 0.9);
  }
  throw new Error('toobig');
}
const cantSend = (e, what) => N.isDenied(e) ? 'Not sent: wait a few seconds between requests, then try again. If it keeps happening, ask Mike.'
  : String(e && e.message) === 'toobig' ? 'Too big to send. Remove some lines or the drawing and try again.' : what + ' Check the internet and try again.';
// what is sent: everything on a layer that shows; the shapes a relation names carry their id
function payShapes() {
  const S = shapes().filter(x => x.k !== 'Y'), drawn = {}; S.forEach(x => { if (N.isDrawn(x)) drawn[x.id] = x; });
  const R = S.filter(x => x.k === 'R' && drawn[x.a] && (!x.b || drawn[x.b])); R.forEach(x => { drawn[x.a].rel = 1; if (x.b) drawn[x.b].rel = 1; });
  return Object.values(drawn).map(x => Object.assign(x, { c: inkOf(x) })).concat(R);
}
const layerName = L => (layerOf(L) || { nm: 'Layer ' + L }).nm;
async function sendDrawingMarkup() {
  const b = bgPic();
  if (!b) { status('The drawing is still loading. Try again in a moment.'); return; }
  const S = strokes(), L = labels(), D = dims(), H = holes(), SH = payShapes();   // no marks is fine too: "make this drawing"
  try {
    const shot = drawingShot(b, S, L, D, H, SH);
    const n = await room.makeIt3D({ type: 'markup', over: 'drawing', png: shot.png, image_w: shot.w, image_h: shot.h,
      px_per_mm: PX_PER_MM, png_px_per_mm: PX_PER_MM * shot.k, origin_px: [shot.box.x0, shot.box.y0], depth: depthMM(), unit, shapes: N.shapesPayload(SH, unit, layerName),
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
let mover = null;                                  // N-106 Move parts (js/moveparts.js), made after the Parts view below
let parts = [], isolated = null;                   // N-96 Parts view (see showParts): [{obj, name, color, opacity, shown}]; isolated = {i, before}
let viewAnim = null;                               // the view cube's camera swing in progress (see snapView)

function sizeView() {
  // inside the pane's border (the picture in picture window has one)
  const r = { width: right.clientWidth, height: right.clientHeight };
  if (!r.width || !r.height) return;
  right.classList.toggle('narrow', r.width < 560);   // narrow 3D pane: the property panel takes the tree's place while open
  renderer.setPixelRatio(devicePixelRatio); renderer.setSize(r.width, r.height);
  cam.aspect = r.width / r.height; viewShift();
}
// N-107: the pane's strip and the 3D toolbar sit over the top of the 3D view. The picture's middle moves down to the middle of
// what shows, so a model framed in the view is not under them (a phone on its side: they take a third of the pane).
function coverTop() {
  if (!$('main').classList.contains('three') || right.classList.contains('chatbig')) return 0;
  const bar = right.querySelector(':scope > .pipbar'), tb = $('tb3d');
  return ((bar && bar.offsetHeight) || 0) + ((tb && !tb.hidden && tb.offsetHeight) || 0);
}
// The Move parts bar covers the bottom: moveparts.js asks for the picture to go up by half of that (setLift). One offset for both.
let liftUp = 0;
function viewShift() {
  const w = right.clientWidth, h = right.clientHeight, t = Math.min(h * 0.45, coverTop()), oy = Math.round(liftUp - t / 2);
  if (w && h && oy) cam.setViewOffset(w, h, 0, oy, w, h); else cam.clearViewOffset();
  cam.updateProjectionMatrix();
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
// N-95 edge lines: dark lines where two faces meet at a sharp angle (like a CAD view). Faces that turn less than EDGE_ANGLE
// (cylinder and fillet facets) get none; 40 deg, not 25: 25 drew hatching on a coarse STL twist, and 45 deg chamfers still show.
// Made once per model, freed with it, never picked (raycast off).
// Very big meshes skip them (edgeMaxTris): the edge search takes ~5 ms per 1000 triangles on the PC, several times that on a phone. View > Edge lines turns them off.
const EDGE_KEY = 'napkin_edges', EDGE_ANGLE = 40;
let edgeMaxTris = 150000;   // (posted models stay under ~125k anyway: the 3 MB post limit; the checks lower it to test the skip)
const EDGE_MAT = new THREE.LineBasicMaterial({ color: '#0b0e12' });
let edgesOn = (() => { let v = null; try { v = store && store.getItem(EDGE_KEY); } catch (e) { /* ignore */ } return v !== 'off'; })();
function addEdges(g) {
  const meshes = [];
  g.traverse(o => { if (o.isMesh && !o.userData.isHighlight) meshes.push(o); });
  let tris = 0;
  for (const o of meshes) { const geo = o.geometry; tris += (geo.index ? geo.index.count : geo.attributes.position.count) / 3; }
  if (tris > edgeMaxTris) return;
  for (const o of meshes) {
    try {
      // the faces sit a hair behind their edges, so the lines never flicker into the surface
      for (const mat of Array.isArray(o.material) ? o.material : [o.material]) { mat.polygonOffset = true; mat.polygonOffsetFactor = 1; mat.polygonOffsetUnits = 1; }
      const ls = new THREE.LineSegments(new THREE.EdgesGeometry(o.geometry, EDGE_ANGLE), EDGE_MAT);
      ls.userData.isEdge = true; ls.raycast = () => {}; ls.visible = edgesOn;
      o.add(ls);
    } catch (e) { /* no lines on this one */ }
  }
}
function freeEdges(g) { g.traverse(o => { if (o.userData.isEdge) o.geometry.dispose(); }); }
function setEdges(on) {
  edgesOn = !!on;
  try { if (store) store.setItem(EDGE_KEY, edgesOn ? 'on' : 'off'); } catch (e) { /* ignore */ }
  model.traverse(o => { if (o.userData.isEdge) o.visible = edgesOn; });
  $('edgesBtn').textContent = 'Edge lines: ' + (edgesOn ? 'on' : 'off');
}
// N-101 section view: View > Section view cuts the model with one flat plane across X, Y or Z, so you can see inside. A bar at
// the bottom of the 3D pane picks the axis, slides the cut through the model and flips which half shows; a thin yellow frame
// marks the cut. Cut faces show in a flat neutral gray: each mesh gets a back-face twin in that gray (the inside of a closed
// part is all back faces, so through the cut it reads as a solid cap). The twins live outside the model, in their own group,
// so picking, Parts, Save STL and the feature tree never count them; each follows its part's show/hide every frame, so hidden
// parts stay hidden. Edge lines and the orange pick glow are cut too. A pick on a cut face or on the cut-away half finds
// nothing there. Save STL still saves whole parts (the cut is only a view). Off puts every material back exactly as it was.
// Each device cuts its own view (nothing goes to the room); it starts off on every load, and a new model keeps the cut (same
// axis, same place along it, the new model's own size).
renderer.localClippingEnabled = true;               // a material with no clipping planes draws exactly as before
const SECT_PLANE = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0), SECT_I = { x: 0, y: 1, z: 2 }, SECT_STEPS = 1000;
const sect = { on: false, axis: 'x', t: SECT_STEPS / 2, flip: false, min: 0, max: 0, box: null };
const capGroup = new THREE.Group(); scene.add(capGroup);
const capMats = new Map(), FRAME_MAT = new THREE.LineBasicMaterial({ color: '#ffd76b', transparent: true, opacity: 0.85 });
let caps = [], sectFrame = null;                    // caps: [{src (a model mesh), mesh (its gray back-face twin)}]
const matsOf = o => (Array.isArray(o.material) ? o.material : [o.material]).filter(Boolean);
function capMat(opacity) {                          // one gray per see-through level (a glass part's cut stays see-through)
  const k = opacity < 1 ? Math.round(opacity * 100) / 100 : 1;
  // pulled a hair toward the camera: the part's inner edge lines lie on these same back faces and would draw across the cut
  // (only a hair: more lets the gray show through thin walls when zoomed out; and only parts the plane crosses get a twin)
  if (!capMats.has(k)) capMats.set(k, new THREE.MeshBasicMaterial({ color: '#b4bcc6', side: THREE.BackSide, clippingPlanes: [SECT_PLANE], transparent: k < 1, opacity: k,
    polygonOffset: true, polygonOffsetFactor: 0, polygonOffsetUnits: -2 }));
  return capMats.get(k);
}
function sectMeshes() { const L = []; model.traverse(o => { if (o.isMesh && !o.userData.isHighlight) L.push(o); }); return L; }
const sectAt = () => sect.min + (sect.max - sect.min) * sect.t / SECT_STEPS;
function sectRange() {                              // the model's size along the cut axis (the slider spans it)
  model.updateMatrixWorld(true);
  const b = new THREE.Box3(); for (const o of sectMeshes()) b.expandByObject(o);
  sect.box = b.isEmpty() ? null : b;
  const i = SECT_I[sect.axis]; sect.min = sect.box ? b.min.getComponent(i) : 0; sect.max = sect.box ? b.max.getComponent(i) : 0;
}
function sectPlace() {                              // the plane, its frame and the bar from axis, slider and flip
  const i = SECT_I[sect.axis], at = sectAt(), n = new THREE.Vector3(); n.setComponent(i, sect.flip ? 1 : -1);
  SECT_PLANE.normal.copy(n); SECT_PLANE.constant = -n.getComponent(i) * at;     // keeps the side where normal . p + constant >= 0
  if (sectFrame) { capGroup.remove(sectFrame); sectFrame.geometry.dispose(); sectFrame = null; }
  if (sect.box) {                                   // a rectangle a little bigger than the model, in the cut
    const b = sect.box, j = (i + 1) % 3, k = (i + 2) % 3, pad = 0.06 * b.getSize(new THREE.Vector3()).length() + 0.5;
    const lo = [b.min.getComponent(j) - pad, b.min.getComponent(k) - pad], hi = [b.max.getComponent(j) + pad, b.max.getComponent(k) + pad];
    const P = [[lo[0], lo[1]], [hi[0], lo[1]], [hi[0], hi[1]], [lo[0], hi[1]]].map(([u, v]) => { const q = new THREE.Vector3(); q.setComponent(i, at); q.setComponent(j, u); q.setComponent(k, v); return q; });
    sectFrame = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(P), FRAME_MAT); sectFrame.raycast = () => {}; capGroup.add(sectFrame);
  }
  for (const c of caps) c.cut = SECT_PLANE.intersectsBox(c.box);   // a part wholly on one side has no cut face (and no gray at its rim)
  $('sectAt').value = String(sect.t);
  $('sectVal').textContent = sect.axis.toUpperCase() + ' ' + (Math.round(at * 10) / 10) + ' mm';
  for (const b of $('sect').querySelectorAll('[data-axis]')) b.setAttribute('aria-pressed', b.dataset.axis === sect.axis ? 'true' : 'false');
}
function sectDrop() {                               // the twins and frame away (the model's own materials are not touched here)
  for (const c of caps) capGroup.remove(c.mesh);
  caps = [];
  if (sectFrame) { capGroup.remove(sectFrame); sectFrame.geometry.dispose(); sectFrame = null; }
}
function sectApply() {                              // cut the model now in the view: its materials, edge lines, glow, twins
  sectDrop();
  const planes = [SECT_PLANE];
  for (const o of sectMeshes()) {
    for (const m of matsOf(o)) {
      if (!('sectSide' in m.userData)) { m.userData.sectSide = m.side; m.userData.sectClip = m.clippingPlanes; }
      m.side = THREE.FrontSide; m.clippingPlanes = planes; m.needsUpdate = true;     // the gray twin draws the inside
    }
    const m0 = matsOf(o)[0], c = new THREE.Mesh(o.geometry, capMat(m0 && m0.transparent ? m0.opacity : 1));
    c.matrixAutoUpdate = false; c.matrix.copy(o.matrixWorld); c.matrixWorldNeedsUpdate = true; c.userData.isCap = true;
    capGroup.add(c); caps.push({ src: o, mesh: c, box: new THREE.Box3().setFromObject(o), cut: true });
  }
  for (const m of [EDGE_MAT, HL_MAT]) { m.clippingPlanes = planes; m.needsUpdate = true; }
  sectPlace();
}
function sectRestore() {                            // every material back exactly as it was
  for (const o of sectMeshes()) for (const m of matsOf(o)) {
    if (!('sectSide' in m.userData)) continue;
    m.side = m.userData.sectSide; m.clippingPlanes = m.userData.sectClip; delete m.userData.sectSide; delete m.userData.sectClip; m.needsUpdate = true;
  }
  for (const m of [EDGE_MAT, HL_MAT]) { m.clippingPlanes = null; m.needsUpdate = true; }
  sectDrop();
}
function sectFacing() {                             // cut away the half nearer the camera, so the cut faces you
  sect.flip = cam.position.getComponent(SECT_I[sect.axis]) < sectAt();
}
function setSection(on) {
  if (on && !model.children.length) { status('Make it 3D first, then cut it with Section view.'); on = false; }
  if (!!on === sect.on) return;
  sect.on = !!on;
  if (sect.on) { sect.t = SECT_STEPS / 2; sectRange(); sectFacing(); sectApply(); }
  else sectRestore();
  $('sect').hidden = !sect.on;
  $('sectBtn').classList.toggle('on', sect.on);
  $('sectBtn').setAttribute('aria-pressed', sect.on ? 'true' : 'false');
}
function sectAxis(a) {
  if (!sect.on || !(a in SECT_I)) return;
  sect.axis = a; sect.t = SECT_STEPS / 2; sectRange(); sectFacing(); sectPlace();
  status('Cut across ' + a.toUpperCase() + ', through the middle. Slide to move it; Flip shows the other half.');
}
// each frame while cut: a twin shows only while its part shows (Parts view eye, show only)
function sectSync() { if (sect.on) for (const c of caps) c.mesh.visible = c.cut && isSeen(c.src); }
// N-106: a part was moved or put back: its gray cut face follows it (the twins copy a part's place when the cut is made)
function sectFollow() {
  if (!sect.on) return;
  model.updateMatrixWorld(true);
  for (const c of caps) { c.mesh.matrix.copy(c.src.matrixWorld); c.mesh.matrixWorldNeedsUpdate = true; c.box.setFromObject(c.src); }
  sectPlace();
}
// a pick ray: true when this hit is on the cut-away half
const sectGone = h => sect.on && SECT_PLANE.distanceToPoint(h.point) < -1e-6;

function setModel(g, label, note, m) {
  freeEdges(model); addEdges(g);
  if (sect.on) sectDrop();
  scene.remove(model); model = g; scene.add(model); localShown = !!(m && m.local);
  if (sect.on) { sectRange(); sectApply(); }        // a new model keeps the cut: same axis, same place along it
  viewAnim = null;
  showParts(m && (m.local || (m.mesh && m.mesh.format === 'glb')) ? partsOf(g) : []);   // a GLB (or a file opened here) lists parts; a parts spec or STL never does
  showFeatures(N.hasModel(m) ? m : null);
  if (mover) mover.modelShown(m && !m.local ? modelSig(m) : null);   // N-106: new parts, new poses (a file from this device keeps none)
  if (room && m && !m.local && N.hasModel(m)) { try { store.setItem(LAST_MODEL_KEY(room.code), String(m.name || 'the model').slice(0, 80)); } catch (e) { /* private mode */ } }   // N-109 Bring back
  $('viewtag').textContent = label;
  $('note').hidden = !note; $('note').textContent = note || '';
  if (!frameModel()) return;
  camBack();   // signed in and back in the last room: the saved view instead
  if (sect.on) { sectFacing(); sectPlace(); }       // the cut stays; the half nearer the new view is the one cut away
}
// ISO, the whole model in view: how a new model shows, and Reset view in the 3D toolbar (false: nothing to frame)
function frameModel() {
  const box = new THREE.Box3().setFromObject(model);
  if (box.isEmpty()) return false;
  const c = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3()).length();
  const H = right.clientHeight, k = H > 0 ? H / Math.max(H * 0.55, H - coverTop()) : 1;     // a little farther when the strip and toolbar cover part of it
  viewAnim = null; controls.target.copy(c); cam.position.set(c.x + s * .6 * k, c.y - s * .9 * k, c.z + s * .9 * k); cam.up.set(0, 0, 1); controls.update();
  return true;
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

// N-96 Parts view: a GLB with 2 or more parts (post_model.py --parts writes one named node per part, extras.napkin_part;
// a GLB from another tool: its top-level nodes) lists them in a see-through "Parts" panel at the right of the feature
// dock: color swatch, name, eye. Each part keeps its own color. The eye shows or hides that part (its edge lines and
// any orange highlight are its children, so they go with it); a tap on a name shows only that part, a second tap puts
// back what showed before; Show all. Hidden parts are not picked and not in Save STL. Each device turns its own view
// (nothing goes to the room); a new model shows every part. The fold is remembered on this device.
const PARTS_KEY = 'napkin_parts';
let partsOpen = (() => { let v = null; try { v = store && store.getItem(PARTS_KEY); } catch (e) { /* ignore */ } return v ? v === 'open' : innerWidth >= 600; })();
const EYE_ON = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3l18 18"/><path d="M10.6 5.1A10.7 10.7 0 0 1 12 5c6.4 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4.2M6.6 6.6C3.8 8.4 2 12 2 12s3.6 7 10 7a10.5 10.5 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
const isSeen = o => { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; };   // it and every parent shown
const hasMesh = o => { let f = false; o.traverse(c => { if (c.isMesh && !c.userData.isHighlight) f = true; }); return f; };
const MAX_PART_ROWS = 64;               // more than this: shown as one model, no list
function partsOf(g) {
  const tagged = [];
  g.traverse(o => { if (o.userData && o.userData.napkin_part && hasMesh(o)) tagged.push(o); });
  let list = tagged;
  if (!list.length) {                   // another tool's GLB: the scene's top-level nodes (as post_model.py lists them)
    const sc = g.children.length === 1 ? g.children[0] : null;   // g wraps the loaded scene (showModel's place)
    list = sc && !sc.isMesh ? sc.children.filter(hasMesh) : [];
  }
  return list.length > 1 && list.length <= MAX_PART_ROWS ? list : [];
}
function partOf(o) { return parts.find(p => { for (let q = o; q; q = q.parent) if (q === p.obj) return true; return false; }) || null; }
function showParts(list) {
  isolated = null;
  parts = list.map((o, i) => {
    let mat = null;
    o.traverse(c => { if (!mat && c.isMesh && !c.userData.isHighlight) mat = Array.isArray(c.material) ? c.material[0] : c.material; });
    const tag = o.userData.napkin_part || {};
    const name = String(tag.name || o.userData.name || o.name || ('Part ' + (i + 1))).slice(0, 40);
    o.visible = true;
    return { obj: o, name, color: mat && mat.color ? '#' + mat.color.getHexString() : '#9aa3ad', opacity: mat && mat.transparent ? mat.opacity : 1, shown: true };
  });
  const ol = $('pvlist');
  ol.textContent = '';
  parts.forEach((p, i) => {
    const li = document.createElement('li');
    const sw = document.createElement('span'); sw.className = 'pvsw'; sw.style.background = p.color;
    if (p.opacity < 1) sw.classList.add('see');      // see-through part: a lighter swatch with a dashed rim
    const nm = document.createElement('button'); nm.type = 'button'; nm.className = 'pvname'; nm.textContent = p.name;
    nm.title = 'Show only ' + p.name + ' (tap again to bring the others back)';
    nm.onclick = () => { if (!(mover && mover.pick(i))) isolatePart(i); };   // with Move parts on: pick it to move
    const eye = document.createElement('button'); eye.type = 'button'; eye.className = 'pveye';
    eye.onclick = () => togglePart(i);
    li.append(sw, nm, eye); ol.appendChild(li);
  });
  $('pvcount').textContent = parts.length ? String(parts.length) : '';
  $('pview').hidden = !parts.length;
  partsApply(); paintParts();
}
function partsApply() {
  $('pview').classList.toggle('shut', !partsOpen);
  $('pvtoggle').setAttribute('aria-expanded', partsOpen ? 'true' : 'false');
  $('pvarrow').textContent = partsOpen ? '\u25BE' : '\u25B8';
  const b = $('partsBtn'); if (b) { b.disabled = !parts.length; b.setAttribute('aria-pressed', parts.length && partsOpen ? 'true' : 'false'); }
}
function paintParts() {
  [...$('pvlist').children].forEach((li, i) => {
    const p = parts[i], eye = li.querySelector('.pveye');
    li.classList.toggle('off', !p.shown); li.classList.toggle('iso', !!isolated && isolated.i === i);
    eye.innerHTML = p.shown ? EYE_ON : EYE_OFF;        // fixed icons only; the name is text
    eye.setAttribute('aria-pressed', p.shown ? 'true' : 'false');
    eye.setAttribute('aria-label', (p.shown ? 'Hide ' : 'Show ') + p.name); eye.title = (p.shown ? 'Hide ' : 'Show ') + p.name;
  });
  $('pvall').disabled = parts.every(p => p.shown);
}
function applyParts() { for (const p of parts) p.obj.visible = p.shown; paintParts(); if (mover) mover.partsChanged(); }
function togglePart(i) {
  isolated = null; parts[i].shown = !parts[i].shown; applyParts();
  status((parts[i].shown ? 'Showing ' : 'Hid ') + parts[i].name + '.');
}
function isolatePart(i) {
  if (isolated && isolated.i === i) {
    const before = isolated.before; isolated = null;
    parts.forEach((p, k) => { p.shown = before[k]; });
    status('The other parts are back.');
  } else {
    const before = isolated ? isolated.before : parts.map(p => p.shown);   // from one isolate to another: "before" stays the first
    parts.forEach((p, k) => { p.shown = k === i; });
    isolated = { i, before };
    status('Showing only ' + parts[i].name + '. Tap it again to bring the others back.');
  }
  applyParts();
}
function showAllParts() { isolated = null; for (const p of parts) p.shown = true; applyParts(); status('Showing all parts.'); }
// N-106 Move parts: tap a part of a multi-part model and slide or turn it, on this device only (js/moveparts.js).
// Its moves are kept per room for the same model: modelSig tells one model from another without keeping the data. It hashes
// all of the mesh (2 x 32 bits): a rebuild with the same part names (one part moved) is a new model, so old moves never land
// on top of it; only the very same model posted again gets them back.
function textHash(t) {
  let a = 0x811c9dc5, b = 5381;
  for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = (Math.imul(b, 33) + c) | 0; }
  return (a >>> 0).toString(36) + '.' + (b >>> 0).toString(36);
}
const modelSig = m => m && m.mesh && typeof m.mesh.data === 'string' ? [m.name || '', m.mesh.format, m.mesh.data.length, textHash(m.mesh.data)].join('|') : null;
// Move parts in a 3D pane too short for its bar and the handles (a phone's half, under 400 px tall, like the 3D toolbar's fold, T-6):
// the 3D pane takes Full screen while moving, and Done puts the layout back (unless Full screen was ended by hand meanwhile)
let moveFulled = false;
function moveRoom(on) {
  if (!lay.three) return; const L = PL();
  if (on && !L.full && right.clientHeight && right.clientHeight < 400 && !right.classList.contains('small')) { moveFulled = true; setL(N.paneFull(L, '3d')); }
  else if (!on && moveFulled) { moveFulled = false; if (L.full === '3d') setL(N.paneFull(L, '3d')); }
}
mover = makeMover({ N, scene, cam, controls, canvas: renderer.domElement, right, kid: KID, status, onToggle: on => moveRoom(on),
  store: store || { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  parts: () => parts, unit: () => unit, snapOn: () => snapOn, small: () => right.classList.contains('small'), setLift: up => { if (up !== liftUp) { liftUp = up; viewShift(); } },
  key: () => (room ? 'napkin_moves_' + room.code : null),
  pickPart: (x, y) => { const h = pickAt(x, y), p = h && partOf(h.obj); return p ? parts.indexOf(p) : -1; },
  surfacePick: (x, y) => pickSurface(x, y), moved: () => sectFollow(),
  toModel: v => { model.updateMatrixWorld(true); const r = model.children[0]; return r ? r.worldToLocal(v.clone()) : v.clone(); },   // the GLB's own frame
  cantSend: () => (!room ? 'Join a room first.' : !room.canDraw() ? 'Take the pen (or ask for it) to send moves to Claude.'
    : localShown ? 'This is a file from this device, not Claude\'s model, so its moves cannot be sent. Claude\'s next model replaces it.' : ''),
  send: (move, summary) => room.sideRequest('move', { move }, { text: summary, chat: summary, wait: 'build', unit }),
  sendError: e => String(e && e.message) === 'toobig' ? 'Too many moves to send at once. Send a few parts, then the rest.' : cantSend(e, 'Could not send the move.') });

// feature tree: read-only, upper left of the 3D pane; the header folds it (remembered on this device)
const FT_KEY = 'napkin_ftree';
const FT_ICON = { revolve: '\u27F3', extrude: '\u25AD', cut: '\u229F', hole: '\u25CE', fillet: '\u25DC', chamfer: '\u25FA', draft: '\u27CB', pattern: '\u2058', other: '\u2022' };
let ftOpen = (() => { let v = null; try { v = store && store.getItem(FT_KEY); } catch (e) { /* ignore */ } return v ? v === 'open' : innerWidth >= 600; })();
function ftApply() {
  $('ftree').classList.toggle('shut', !ftOpen);
  $('fthead').setAttribute('aria-expanded', ftOpen ? 'true' : 'false');
  $('ftarrow').textContent = ftOpen ? '\u25BE' : '\u25B8';
  const b = $('featBtn'); if (b) { b.disabled = $('ftree').hidden; b.setAttribute('aria-pressed', !$('ftree').hidden && ftOpen ? 'true' : 'false'); }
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
  const big = chatBig();      // the chat fills this half: always there, never folded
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
  markSay(); readNew(list); kidChip();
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
  if (KID && !kidOld && KID_ASKS_OLD.test(text)) kidShowOld(true);   // "where's my ...": her older ideas come back on screen too
  try {
    const n = await room.featureRequest('ask', { feature: null, text, answers: answers || undefined, town: KID && kidCut ? { since: kidCut.s, old: kidOld } : undefined });
    if (fromBox) { $('cin').value = ''; replyAnswers = null; $('cin').placeholder = KID ? 'Tell Claude your idea...' : 'Reply to Claude...'; }
    status('Sent to Claude (request ' + n + ').');
  } catch (e) { status(cantSend(e, 'Could not send the reply.')); }
}
$('csend').onclick = () => sendReply($('cin').value, replyAnswers, true);
$('cin').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); sendReply($('cin').value, replyAnswers, true); } });
// tapping Claude's blue note opens the chat and its reply box
$('note').onclick = () => {
  if (!room) return;
  chatForce = true;
  paneShow('chat');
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
  const h = ray.intersectObject(model, true).find(x => x.object.isMesh && !x.object.userData.isHighlight && isSeen(x.object) && !sectGone(x));   // rays hit hidden parts and the cut-away half too
  if (sect.on) {                                     // N-101: a cut face (a gray twin) in front of it: nothing to pick there
    const cf = ray.intersectObjects(caps.filter(c => c.mesh.visible).map(c => c.mesh), false).find(x => !sectGone(x));
    if (cf && (!h || cf.distance < h.distance - 1e-6)) return null;
  }
  if (!h) return null;
  const o = h.object, p = o.worldToLocal(h.point.clone()), n = h.face ? h.face.normal : null;
  const r2 = v => Math.round(v * 100) / 100, r3 = v => Math.round(v * 1000) / 1000;
  return { feature: featureOfFace(o, h.faceIndex), face: h.faceIndex, point: [r2(p.x), r2(p.y), r2(p.z)], normal: n ? [r3(n.x), r3(n.y), r3(n.z)] : null,
    part: parts.length ? (partOf(o) || {}).name || null : null, obj: o };
}
function pickSurface(cx, cy) {
  const hit = pickAt(cx, cy);
  if (!hit) return;
  if (!hit.feature || !featById(hit.feature)) {
    const pt = parts.length && partOf(hit.obj);
    status(pt ? 'That surface is on ' + pt.name + ' (no feature data for it).' : 'This model does not say which feature made that surface.'); return;
  }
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
    if (mover && mover.owns(e.pointerId)) return stop();     // Move parts has this press (a handle, or the picked part: its own long press)
    press = { x: e.clientX, y: e.clientY, t: performance.now(), type: e.pointerType };
    clearTimeout(lpTimer);
    if (e.pointerType !== 'mouse') lpTimer = setTimeout(() => { if (press) { const p = press; press = null; pickSurface(p.x, p.y); } }, 550);   // long-press
  });
  cv.addEventListener('pointermove', e => { if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 8) stop(); });
  cv.addEventListener('pointerup', e => {
    const p = press; stop();
    if (p && p.type === 'mouse' && e.button === 0 && performance.now() - p.t < 600 && !mover.on) pickSurface(p.x, p.y);   // a click, not a drag (Move parts: a click picks the part)
  });
  cv.addEventListener('pointercancel', stop);
}
// the tree and the panel stop above the chat and the note, so the chat never covers Apply or the chat box
const dockBottom = () => { $('fdock').style.bottom = (Math.max($('bdock').offsetHeight, $('vbtn').offsetHeight) + 18) + 'px'; };
new ResizeObserver(dockBottom).observe($('bdock'));
dockBottom();
$('chead').onclick = () => { if (chatBig()) return; chatOpen = !chatOpen; try { if (store) store.setItem(CHAT_KEY, chatOpen ? 'open' : 'shut'); } catch (e) { /* ignore */ } showChat(); savePrefsSoon(); };
$('pvtoggle').onclick = () => { partsOpen = !partsOpen; try { if (store) store.setItem(PARTS_KEY, partsOpen ? 'open' : 'shut'); } catch (e) { /* ignore */ } partsApply(); };
$('pvall').onclick = showAllParts;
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
  if (!m.hidden) { m.classList.remove('side'); if (m.getBoundingClientRect().top < right.getBoundingClientRect().top + 4) m.classList.add('side'); }
  if (!m.hidden && m.closest('#tb3d')) {   // in the 3D toolbar it floats (position: fixed) under the button, on screen, never over it
    const r = $('vbtn').getBoundingClientRect(), mw = m.offsetWidth, mh = m.offsetHeight;
    m.style.left = Math.round(Math.max(4, Math.min(innerWidth - mw - 4, r.left))) + 'px';
    m.style.top = Math.round(r.bottom + 4 + mh <= innerHeight - 4 ? r.bottom + 4 : Math.max(4, r.top - mh - 4)) + 'px';
  } };
addEventListener('pointerdown', e => {    // a tap anywhere else closes the Views menu
  const m = $('vmenu'); if (m.hidden || m.contains(e.target) || $('vbtn').contains(e.target)) return;
  m.hidden = true; $('vbtn').setAttribute('aria-expanded', 'false');
}, true);
for (const b of $('vmenu').querySelectorAll('button[data-view]')) b.onclick = () => { snapView(b.dataset.view); $('vmenu').hidden = true; $('vbtn').setAttribute('aria-expanded', 'false'); };

renderer.setAnimationLoop(() => { stepView(performance.now()); controls.update(); drawTriad(); sectSync(); mover.frame(); renderer.render(scene, cam); });

// =====================================================================
// buttons
// =====================================================================
$('go').onclick = async () => {
  pressFlash($('go'));
  if (!room || !room.canDraw()) return;
  if (room.bg) return sendDrawingMarkup();   // marks over a drawing: no gray shape from redlines
  const S = strokes(), SH = payShapes(), H = holes(), D = dims(), L = labels();
  if (!S.length && !SH.length && !H.length && !D.length && !L.length) { status('Draw something first.'); return; }   // shapes or holes alone are fine
  const depth = depthMM();
  // goes along in the request; not shown (Claude builds the model). Closed shapes count as loops.
  const spec = N.sketchToSpec(S.map(s => s.pts).concat(SH.map(N.loopOf).filter(Boolean)), depth);
  status('Sending the sketch to Claude...');
  try {
    const shot = snapshot();
    const n = await room.makeIt3D({ png: shot.png, px_per_mm: PX_PER_MM, png_px_per_mm: shot.px_per_mm, depth,
      strokes: S.map(s => s.pts.map(p => [Math.round(p[0]), Math.round(p[1])])), stroke_colors: S.map(inkOf),
      labels: L.map(lb => ({ text: lb.text, x: lb.x, y: lb.y, size: lb.size, c: lb.c })), dims: N.dimsPayload(D), holes: N.holesPayload(H),
      shapes: N.shapesPayload(SH, unit, layerName), unit, raw_spec: spec });
    status(`Sent as sketch ${n}. Claude is building the model...`);
  } catch (e) { status(cantSend(e, 'Could not send the sketch.')); }
};
// "Freeze and draw": a still of the live 3D view becomes a temporary sheet on the left (the 3D stays live)
$('freeze').onclick = async () => {
  if (!room || !room.canDraw()) return;
  if (!model.children.length) { status('Make it 3D first, then freeze it.'); return; }
  mover.helpers(false); renderer.render(scene, cam);   // the still shows the model, not the move handles
  const src = renderer.domElement, big = Math.max(src.width, src.height), k = Math.min(1, 1200 / big);
  const off = document.createElement('canvas'); off.width = Math.round(src.width * k); off.height = Math.round(src.height * k);
  off.getContext('2d').drawImage(src, 0, 0, off.width, off.height); mover.helpers(true);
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
  paint(off.getContext('2d'), { s: 1, x: 0, y: 0 }, pic.w, pic.h, 1, S, L, pic);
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
  let shown = 0; model.traverseVisible(o => { if (o.isMesh && !o.userData.isHighlight) shown++; });
  if (!shown) { status('Every part is hidden. Show a part first.'); return; }
  clearHighlight();                 // the orange pick overlay is not part of the model
  model.updateMatrixWorld(true);
  // whatever is shown: parts spec or mesh; hidden parts (Parts view) left out (the exporter itself takes every mesh)
  const data = new STLExporter().parse({ traverse: cb => model.traverseVisible(cb) }, { binary: true });
  highlightFeature(selId);
  if (parts.some(p => !p.shown)) status('Saved the ' + parts.filter(p => p.shown).length + ' of ' + parts.length + ' parts that show.');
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
    else status('To hide the browser bars: Share > Add to Home Screen, then open it from the home screen.');
  } catch (e) { status('This browser does not let the page hide its bars. Try Add to Home Screen.'); }
};
const fsChange = () => { $('fs').textContent = fsEl() ? 'Show browser bars' : 'Hide browser bars'; setTimeout(() => { sizePad(); sizeView(); }, 100); };
document.addEventListener('fullscreenchange', fsChange); document.addEventListener('webkitfullscreenchange', fsChange);

// =====================================================================
// N-107 panes: 3D, 2D and Chat share the screen, with the same rules for each (Sketch_to_3D\N-107_layout\LAYOUT_MAP.md, section 3).
// Each pane has a strip on top: its grip, its name with its menu, minimize and Full screen. Drag the grip to a side edge and
// the pane fills that half; the other half offers the other panes by name, then keeps a 2-way switch on its strip. Drag it
// away from the edges and it floats (its corner stretches it); minimize sends it to a named tab in the dock. A swipe across a
// strip, or Q / Shift+Q, goes to the next pane in that space. One layout per orientation, kept on this device only
// (napkin_panes). The rules are pure functions in js/logic.js (N.pane*, tested in checks/logic_test.js); this only draws them.
// Kid rooms (P-13): 2D on the left and Chat on the right, fixed, with no 3D: the old split (no strips, no dock, no picker).
// =====================================================================
const mainEl = $('main'), divider = $('divider');
const LAYOUT_KEY = 'napkin_layout';      // the kid rooms' split line
const PANES_KEY = 'napkin_panes';        // {land, port: a layout each (see N.paneClean), box: {land, port: {pane: {x, y, w, h, e, at}}}}
// split: the kid rooms' line; three: the pane system is on (every room but the kid rooms)
let lay = { split: 50, three: !KID };
try { const o = JSON.parse((store && store.getItem(LAYOUT_KEY)) || '{}'); if (isFinite(+o.split) && o.split !== null) lay.split = +o.split; } catch (e) { /* ignore */ }
if (KID) lay.split = 58;
const STAGES = N.PANES, STAGE_NAME = { '3d': '3D', '2d': '2D', chat: 'Chat' }, paneEl = { '2d': $('left'), '3d': $('right'), chat: $('chatpane') };
const chatBig = () => lay.three || $('right').classList.contains('chatbig');      // the chat in its own pane, or filling the kid room's right half
const portrait = () => matchMedia('(orientation: portrait)').matches;
const ORI = () => (portrait() ? 'port' : 'land');
const PS = (() => {
  let o = null; try { o = JSON.parse((store && store.getItem(PANES_KEY)) || 'null'); } catch (e) { o = null; }
  o = o && typeof o === 'object' ? o : {};
  const boxes = b => { const r = {}; for (const k of STAGES) { const x = b && b[k]; if (x && typeof x === 'object') r[k] = { x: +x.x || 0, y: +x.y || 0, w: +x.w || 0, h: +x.h || 0, e: ['l', 'r', 't', 'b'].includes(x.e) ? x.e : '', at: Math.max(0, Math.min(1, +x.at || 0)) }; } return r; };
  return { land: o.land ? N.paneClean(o.land) : null, port: o.port ? N.paneClean(o.port) : null, box: { land: boxes(o.box && o.box.land), port: boxes(o.box && o.box.port) } };
})();
let ori = ORI(), paneUse = '2d';         // this orientation; the pane touched last ("the pane in use", P-10)
if (!PS[ori]) PS[ori] = PS[ori === 'land' ? 'port' : 'land'] ? N.paneTurn(null, ori === 'port', paneUse) : N.paneStart(ori === 'port');
const PL = () => PS[ori];
function savePanes() { if (KID) return; try { if (store) store.setItem(PANES_KEY, JSON.stringify({ land: PS.land, port: PS.port, box: PS.box })); } catch (e) { /* ignore */ } }
// where pane k floats ({x, y, w, h} in #main px) and where its dock tab sits (e = edge, at = how far along it)
const TAB_AT = { '3d': 0.3, '2d': 0.5, chat: 0.7 };
function winState(k) {
  const B = PS.box[ori], W = mainEl.clientWidth || 800, H = mainEl.clientHeight || 500;
  if (!B[k]) B[k] = { e: '', at: TAB_AT[k] };
  if (!B[k].w || !B[k].h) { const i = STAGES.indexOf(k), w = Math.round(Math.min(360, Math.max(240, W * 0.45))), h = Math.round(Math.min(k === 'chat' ? 320 : 260, Math.max(180, H * 0.45))); Object.assign(B[k], { x: Math.max(0, W - w - 12 - i * 22), y: 12 + i * 22, w, h }); }
  if (!B[k].e) B[k].e = ori === 'port' ? 'r' : 'l';      // the dock: the left edge to start (P-6), the right edge on a tall screen (P-9)
  return B[k];
}
const winSize = (k, w, h) => { const z = N.pipSize(w, h, mainEl.clientWidth, mainEl.clientHeight); return k === 'chat' ? { w: Math.max(Math.min(230, mainEl.clientWidth), z.w), h: Math.max(Math.min(170, mainEl.clientHeight), z.h) } : z; };
function winClamp(k, b) {   // a floating pane stays inside #main, so it never covers the top bar (P-5)
  const W = mainEl.clientWidth, H = mainEl.clientHeight, z = winSize(k, b.w, b.h);
  return { x: Math.round(Math.max(0, Math.min(W - z.w, b.x))), y: Math.round(Math.max(0, Math.min(H - z.h, b.y))), w: z.w, h: z.h };
}
// the window or toolbox touched last is on top; the pane touched last is the one in use
mainEl.addEventListener('pointerdown', e => {
  mainEl.classList.toggle('wintop', !!e.target.closest('.win, .wtab'));
  const k = STAGES.find(x => paneEl[x].contains(e.target)); if (k) paneUse = k;
}, true);
// ---------- drawing the layout ----------
const DIV = 14;                          // the line between the halves, px
function places(L) {                     // where each space sits: {one} or {a, b, line}
  const W = mainEl.clientWidth, H = mainEl.clientHeight;
  if (!N.paneHalves(L)) return { one: { x: 0, y: 0, w: W, h: H } };
  if (portrait()) { const ah = Math.round((H - DIV) * L.split / 100); return { a: { x: 0, y: 0, w: W, h: ah }, b: { x: 0, y: ah + DIV, w: W, h: H - ah - DIV }, line: { x: 0, y: ah, w: W, h: DIV } }; }
  const aw = Math.round((W - DIV) * L.split / 100); return { a: { x: 0, y: 0, w: aw, h: H }, b: { x: aw + DIV, y: 0, w: W - aw - DIV, h: H }, line: { x: aw, y: 0, w: DIV, h: H } };
}
const put = (el, b) => Object.assign(el.style, { left: b.x + 'px', top: b.y + 'px', width: b.w + 'px', height: b.h + 'px' });
let onScreen = {};                       // the panes shown at the last draw (2D coming back refreshes its most-used strip, N-108 T-3)
function paneApply() {
  const on = !!lay.three; mainEl.classList.toggle('three', on); paneEl.chat.hidden = !on;
  const home = on ? $('chathome') : $('bdock'), chat = $('chat'); if (chat.parentElement !== home) home.insertBefore(chat, home.firstChild);
  // Read to me: the Chat toolbar's one tool, on the Chat strip; in a kid room it stays in the chat's own header
  const cr = $('cread'), crHome = on ? paneEl.chat.querySelector('.pipbar .pfill') : chat;
  if (cr && crHome && cr.parentElement !== crHome) crHome.appendChild(cr);
  const pk = $('panePick');
  if (!on) {
    for (const k of STAGES) { paneEl[k].classList.remove('stage', 'win', 'small', 'half'); Object.assign(paneEl[k].style, { display: '', left: '', top: '', width: '', height: '' }); $('tab_' + k).hidden = true; }
    if (pk) pk.hidden = true; Object.assign(divider.style, { display: '', left: '', top: '', width: '', height: '' });
    if ($('building').parentElement !== right) right.appendChild($('building'));
    return;
  }
  const L = PL(), P = places(L), W = mainEl.clientWidth, H = mainEl.clientHeight;
  if (P.line) { put(divider, P.line); divider.style.display = 'block'; } else divider.style.display = 'none';
  divider.classList.toggle('rows', portrait());
  for (const k of STAGES) {
    const el = paneEl[k], w = N.paneWhere(L, k), b = w === 'f' ? winClamp(k, winState(k)) : P[w] || null;
    el.classList.toggle('stage', w === 'one'); el.classList.toggle('half', w === 'a' || w === 'b'); el.classList.toggle('win', w === 'f'); el.classList.toggle('small', w === 'f');
    el.dataset.place = w; el.style.display = b ? '' : 'none'; if (b) put(el, b);
    const t = $('tab_' + k); t.hidden = w !== 'd';
    if (t.hidden) { t.classList.remove('new'); for (const sb of document.querySelectorAll('.pswitch [data-pane="' + k + '"].new')) sb.classList.remove('new'); }   // on screen: no news dot anywhere
    else { const s = winState(k), a = s.at, tw = t.offsetWidth, th = t.offsetHeight; t.dataset.e = s.e; t.style.left = ('lr'.includes(s.e) ? (s.e === 'l' ? 0 : W - tw) : a * (W - tw)) + 'px'; t.style.top = ('lr'.includes(s.e) ? a * (H - th) : s.e === 't' ? 0 : H - th) + 'px'; }
    stripFill(k, w, L);
  }
  // "Claude is building...": in the 3D pane, or in the chat while the 3D waits in the dock
  const bh = N.paneWhere(L, '3d') === 'd' && N.paneWhere(L, 'chat') !== 'd' ? paneEl.chat : right; if ($('building').parentElement !== bh) bh.appendChild($('building'));
  const ps = N.paneHalves(L) ? (L.a === 'pick' ? 'a' : L.b === 'pick' ? 'b' : '') : '';
  if (pk) { pk.hidden = !ps; if (ps) { put(pk, P[ps]); fillPicker(ps, L); } }
  for (const k of STAGES) { const now = N.paneWhere(L, k) !== 'd'; if (k === '2d' && now && !onScreen[k] && tb && tb.strip) tb.strip(); onScreen[k] = now; }
}
// a pane's strip: the 2-way switch on the half that has it, Full screen pressed while it is on
function stripFill(k, w, L) {
  const bar = paneEl[k].querySelector('.pipbar'); if (!bar) return;
  const sw = bar.querySelector('.pswitch'), full = bar.querySelector('.pipbig'), two = N.paneHalves(L) && w === L.sw ? N.paneChoices(L, w) : null;
  if (sw) {
    sw.hidden = !two;
    if (two) {
      const key = w + '|' + two.join(',');
      if (sw.dataset.key !== key) { sw.dataset.key = key; sw.textContent = ''; for (const p of two) { const b = document.createElement('button'); b.type = 'button'; b.dataset.pane = p; b.textContent = STAGE_NAME[p]; b.title = 'Show ' + STAGE_NAME[p] + ' in this half (or swipe across this strip)'; b.onclick = () => { if (!swipedLately()) setL(N.paneSet(PL(), w, p)); }; sw.append(b); } }
      for (const b of sw.children) { const me = b.dataset.pane === k; b.classList.toggle('on', me); b.setAttribute('aria-pressed', me ? 'true' : 'false'); if (me) b.classList.remove('new'); }
    }
  }
  if (full) { const f = L.full === k; full.setAttribute('aria-pressed', f ? 'true' : 'false'); full.classList.toggle('on', f); full.title = f ? 'Full screen off: back to the layout from before' : 'Full screen: this pane fills the page'; }
}
// the open half: the other panes by name, big; one tap and that pane fills the half
function fillPicker(s, L) {
  const box = $('pickBtns'); if (!box) return;
  const c = N.paneChoices(L, s), key = s + '|' + c.join(',');
  if (box.dataset.key === key) return;
  box.dataset.key = key; box.textContent = '';
  for (const p of c) { const b = document.createElement('button'); b.type = 'button'; b.className = 'go'; b.dataset.pane = p; b.textContent = STAGE_NAME[p]; b.onclick = () => setL(N.paneSet(PL(), s, p)); box.append(b); }
}
// the picker's close: the pane beside it fills the page again (as before it was dragged to a side); the others stay in the dock
if ($('pickClose')) $('pickClose').onclick = () => { const L = PL(), k = L.a === 'pick' ? L.b : L.b === 'pick' ? L.a : null; if (k && k !== 'pick') setL(N.paneClean({ one: k, split: L.split, was: L.was, fl: L.fl })); };
// a new layout: drawn, kept, and what lives in a pane that just left the screen is put away
function setL(L2, turning) {
  PS[ori] = N.paneClean(L2); applyLayout();
  const L = PL();
  if (!turning && N.paneWhere(L, '2d') === 'd' && tb) { tb.closeBox(); if (drafting) draft.cancel(); }
  if (N.paneWhere(L, 'chat') !== 'd') { const l = $('clist'); l.scrollTop = l.scrollHeight; }
}
// bring pane k to the screen if it waits in the dock (a still to mark up, a tap on Claude's note, a file opened)
function paneShow(k) { if (lay.three && N.paneWhere(PL(), k) === 'd') setL(N.paneOpen(PL(), k, portrait())); }
// a tab tapped: its pane comes back where it was; the 3D pane coming back too short while Move parts is on takes Full screen again
function tabOpen(k) { setL(N.paneOpen(PL(), k, portrait())); if (k === '3d' && mover && mover.on) moveRoom(true); }
// a dot on a pane that has news and is not on screen: its tab, or its button in a 2-way switch
// news: lines and models that arrive after the room has loaded (newsReady), not the ones already there when it opens
let newsReady = false;
function markNew(k) {
  if (!lay.three || !(newsReady || shownInitial)) return;
  const L = PL(); if (N.paneWhere(L, k) !== 'd') return;
  $('tab_' + k).classList.add('new');
  if (N.paneHalves(L) && L[L.sw] && L[L.sw] !== 'pick') { const b = paneEl[L[L.sw]].querySelector('.pswitch [data-pane="' + k + '"]'); if (b) b.classList.add('new'); }
  if (k === 'chat' && room) {     // Chat is out of sight: Claude's newest words go to the status line too
    const l = room.chatList(), m = l[l.length - 1];
    if (m && m.who === 'Claude' && m.text) status('Claude in Chat: "' + (m.text.length > 70 ? m.text.slice(0, 67) + '...' : m.text) + '" Tap the Chat tab.');
  }
}
const paneDesc = () => { const L = PL(); return L.full ? 'full ' + L.full : N.paneHalves(L) ? L.a + ' | ' + L.b : L.one; };   // for the watch-me log
// ---------- the strip: grip, minimize, Full screen, a swipe across it ----------
let swipedAt = 0; const swipedLately = () => performance.now() - swipedAt < 400;
addEventListener('pointerdown', () => { swipedAt = 0; }, true);   // a new press is a new gesture: only the tap a swipe ends with is swallowed
const paneDrop = $('paneDrop');
function dropHint(side) {
  if (!paneDrop) return;
  paneDrop.hidden = !side; if (!side) return;
  const L = PL(), P = places(N.paneHalves(L) ? L : Object.assign({}, L, { a: '2d', b: '3d', split: 50 }));
  put(paneDrop, P[side]);
}
function gripDrag(k, g) {
  if (!g) return; let st = null;
  // L0: the layout when the grip was taken. A pane let go at a side snaps from that layout (the only pane on screen snapped to a
  // side keeps the picker in the other half, P-3); while it moves it floats under the finger.
  g.addEventListener('pointerdown', e => { if (e.button > 0) return; e.preventDefault(); e.stopPropagation(); try { g.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ } st = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, side: '', L0: JSON.parse(JSON.stringify(PL())) }; });
  g.addEventListener('pointermove', e => {
    if (!st || st.id !== e.pointerId) return;
    // an edge counts once the finger has been away from the edges in this drag, or when it is pushed right up to that edge (within
    // 6 px of it, 3 px or more toward it). A pane filling the screen has its grip in the 40 px edge zone, its middle 22 px from the
    // edge: a 12 px slip toward the edge ends 10 px from it and does not snap; a push to the edge does, from anywhere on the grip,
    // even a press 4 px from the edge that can't travel the 8 px a drag needs to start (P-2, P-12)
    const m = mainEl.getBoundingClientRect(), px = e.clientX - m.left, py = e.clientY - m.top, side = N.paneSide(px, py, m.width, m.height, portrait(), 40);
    const pushed = side && N.paneSide(px, py, m.width, m.height, portrait(), 6) === side
      && (portrait() ? (side === 'a' ? st.y - e.clientY : e.clientY - st.y) : (side === 'a' ? st.x - e.clientX : e.clientX - st.x)) >= 3;
    if (!st.moved && !pushed && Math.hypot(e.clientX - st.x, e.clientY - st.y) < 8) return;
    if (!st.moved) {                     // pulled out of its space: it floats under the finger, grip in hand
      st.moved = true;
      const r = paneEl[k].getBoundingClientRect();
      if (N.paneWhere(PL(), k) === 'f') { st.ox = st.x - r.left; st.oy = st.y - r.top; }   // held where the finger pressed: no lag of the 8 px start
      else { st.ox = 20; st.oy = 16; PS[ori] = N.paneFloat(PL(), k); applyLayout(); }
    }
    const s = winState(k); s.x = e.clientX - m.left - st.ox; s.y = e.clientY - m.top - st.oy;
    if (!side) st.out = true;
    st.side = st.out || pushed ? side : ''; dropHint(st.side);
    paneApply();
  });
  const end = e => {
    if (!st || st.id !== e.pointerId) return; const s = st; st = null; dropHint('');
    if (!s.moved) return;
    if (s.side && e.type === 'pointerup') setL(N.paneSnap(s.L0, k, s.side)); else { Object.assign(winState(k), winClamp(k, winState(k))); setL(PL()); }
  };
  g.addEventListener('pointerup', end); g.addEventListener('pointercancel', end);
  // a finger press near the "2D" name button beside the grip went to that button (the browser moves a finger's press to the nearest
  // thing it thinks takes taps, and pointer listeners alone don't count): a click listener makes the whole 44 px grip one of those
  g.addEventListener('click', () => {});
}
let swipe = null;                       // a swipe across a strip (away from its grip): {id, x, y, k}
addEventListener('pointerup', e => {
  const s = swipe; if (!s || s.id !== e.pointerId) return; swipe = null;
  const dx = e.clientX - s.x, w = N.paneWhere(PL(), s.k);
  if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(e.clientY - s.y) * 1.5 && w !== 'f' && w !== 'd') { swipedAt = performance.now(); closeMenus(); setL(N.paneNext(PL(), w, dx < 0 ? 1 : -1)); }
});
addEventListener('pointercancel', () => { swipe = null; });
for (const k of STAGES) {
  const el = paneEl[k], bar = el.querySelector('.pipbar');
  if (bar) {
    const mn = bar.querySelector('.pipmin'), fb = bar.querySelector('.pipbig');
    if (mn) mn.onclick = () => { if (!swipedLately()) setL(N.paneDock(PL(), k)); };
    if (fb) fb.onclick = () => { if (!swipedLately()) setL(N.paneFull(PL(), k)); };
    gripDrag(k, bar.querySelector('.pipgrip'));
    const sz = bar.querySelector('.pipsize'); if (sz) floatDrag(sz, 'size', { box: () => winClamp(k, winState(k)), size: (w, h) => winSize(k, w, h), set: b => { Object.assign(winState(k), winClamp(k, b)); paneApply(); sizePad(); sizeView(); if (tb) tb.layout(); }, done: () => savePanes() });
    bar.addEventListener('pointerdown', e => { if (!e.target.closest('.pipgrip, .pipsize')) swipe = { id: e.pointerId, x: e.clientX, y: e.clientY, k }; });
    bar.addEventListener('click', e => { if (swipedLately()) { e.stopPropagation(); e.preventDefault(); } }, true);   // the tap a swipe can end with
  }
  const t = $('tab_' + k); let st = null;      // the tab in the dock: tap = the pane comes back where it was; drag it along any edge
  t.addEventListener('pointerdown', e => { e.preventDefault(); try { t.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ } st = { x: e.clientX, y: e.clientY, moved: false }; });
  t.addEventListener('pointermove', e => { if (!st) return; if (!st.moved && Math.hypot(e.clientX - st.x, e.clientY - st.y) < 8) return; st.moved = true; const r = mainEl.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, w = winState(k); w.e = N.edgeOf({ x, y, w: 0, h: 0 }, r.width, r.height, 1e9); w.at = Math.max(0, Math.min(1, 'lr'.includes(w.e) ? y / r.height : x / r.width)); paneApply(); });
  const end = e => { const s = st; st = null; if (!s) return; if (s.moved) savePanes(); else if (e.type === 'pointerup') tabOpen(k); };
  t.addEventListener('pointerup', end); t.addEventListener('pointercancel', end);
  t.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tabOpen(k); } });
}
// the device turned: that orientation's own layout, the pane in use in front (P-10); nothing in progress is put away
function turned() {
  if (!lay.three || ORI() === ori) return false;
  savePanes(); ori = ORI(); setL(N.paneTurn(PS[ori], ori === 'port', paneUse), true); return true;
}
function saveLayout() { if (KID) return; savePanes(); savePrefsSoon(); }
// the kid rooms' right half: the chat (always; the 3D view is not shown there)
let half = '3d';
function applyHalf() {
  const el = $('right'), on = !lay.three && half === 'chat', was = el.classList.contains('chatbig');
  el.classList.toggle('chatbig', on);
  if (on !== was) { showChat(); $('clist').scrollTop = $('clist').scrollHeight; }
}
function setHalf(to) { half = to === 'chat' ? 'chat' : '3d'; applyHalf(); }
let chatTall = 0;      // the list got shorter or taller (divider, keyboard, rotation): stay at the newest line if it was there
new ResizeObserver(() => { const l = $('clist'), h = l.clientHeight; if (l.scrollTop + chatTall >= l.scrollHeight - 8) l.scrollTop = l.scrollHeight; chatTall = h; }).observe($('clist'));
function applyLayout() {
  lay.split = Math.min(85, Math.max(15, +lay.split || 50));
  mainEl.style.setProperty('--split', lay.split + '%');
  mainEl.classList.toggle('pip', !!lay.three);
  paneApply(); applyHalf(); showChat();
  if (KID) { try { if (store) store.setItem(LAYOUT_KEY, JSON.stringify({ split: lay.split })); } catch (e) { /* ignore */ } } else saveLayout();
  sizePad(); sizeView(); if (tb) tb.layout();
}
// the line between the halves: drag it (15% to 85%), double-tap it for 50/50 (P-4)
let divDrag = null, divTap = 0;
function setSplit(x) { x = Math.min(85, Math.max(15, x)); if (lay.three) PL().split = x; else lay.split = x; applyLayout(); }
divider.addEventListener('pointerdown', e => {
  divider.setPointerCapture(e.pointerId); divDrag = e.pointerId; e.preventDefault();
  const t = performance.now(); if (t - divTap < 350) { divTap = 0; divDrag = null; setSplit(50); } else divTap = t;
});
divider.addEventListener('pointermove', e => {
  if (divDrag !== e.pointerId) return;
  const r = mainEl.getBoundingClientRect();
  setSplit(portrait() ? (e.clientY - r.top) / r.height * 100 : (e.clientX - r.left) / r.width * 100);
});
const divEnd = e => { if (divDrag === e.pointerId) divDrag = null; };
divider.addEventListener('pointerup', divEnd); divider.addEventListener('pointercancel', divEnd);
// as on the pane grips: a finger press on the 14 px line went to the strip under it (upright and on a phone), because the browser moves a
// finger's press to the nearest thing it thinks takes taps and pointer listeners alone don't count; a click listener makes the line one
divider.addEventListener('click', () => {});
applyLayout();

// =====================================================================
// history of the room, on this device: the whole sketch after every change, so nothing drawn is ever lost to a wrong tap.
// Kept in the browser's own database (IndexedDB; the page's small storage is shared with other apps): the newest 100 for each room.
// =====================================================================
const HIST_MAX = 100; let histDb = null, histMem = [], histTimer = 0, histLast = '';
function histStore() {
  if (!histDb) histDb = new Promise(ok => { try { const q = indexedDB.open('napkin_history', 1); q.onupgradeneeded = () => { q.result.createObjectStore('h', { keyPath: 'id', autoIncrement: true }).createIndex('room', 'room'); }; q.onsuccess = () => ok(q.result); q.onerror = q.onblocked = () => ok(null); } catch (e) { ok(null); } });
  return histDb;
}
const histCount = d => ['s', 'l', 'dm', 'ho', 'sh'].reduce((a, k) => a + Object.values(d[k] || {}).filter(x => x.k !== 'R' && x.k !== 'Y').length, 0);
function histAdd(r, label) {
  clearTimeout(histTimer);
  if (!r || (r.frozen && layer() === 'f')) return;
  const data = r.dataNow(), key = r.code + JSON.stringify(data); if (key === histLast) return; histLast = key;
  const e = { room: r.code, at: Date.now(), label: String(label || 'Change').slice(0, 60), n: histCount(data), data };
  histStore().then(db => {
    if (!db) { histMem.push(e); if (histMem.length > HIST_MAX) histMem.shift(); return; }
    const t = db.transaction('h', 'readwrite'), st = t.objectStore('h'); st.add(e);
    st.index('room').getAllKeys(r.code).onsuccess = q => { const K = q.target.result; K.slice(0, Math.max(0, K.length - HIST_MAX)).forEach(k => st.delete(k)); };
    t.onerror = t.onabort = () => { histMem.push(e); };      // no room left on the device: keep it for this visit
  });
}
// someone else is drawing: one entry when they pause
function histLater(r) { clearTimeout(histTimer); histTimer = setTimeout(() => { if (room === r && !r.canDraw()) histAdd(r, 'Drawn by ' + (r.penName() || 'someone')); }, 4000); }
function histOpen(r) { histLast = ''; if (histCount(r.dataNow())) histAdd(r, 'When you opened the room'); }
function histList_(code) {
  return histStore().then(db => !db ? [] : new Promise(ok => { const q = db.transaction('h').objectStore('h').index('room').getAll(code); q.onsuccess = () => ok(q.result); q.onerror = () => ok([]); })).then(L => L.concat(histMem.filter(e => e.room === code)).sort((a, b) => b.at - a.at || (b.id || 0) - (a.id || 0)));
}
function histThumb(cv, data) {
  const d = room.readData(data), P = [].concat(...d.S.map(s => s.pts), ...d.SH.map(N.shapeExtent), ...d.D.map(x => x.p), d.H.map(h => [h.x, h.y]), d.L.map(l => [l.x, l.y])), W = cv.width, H = cv.height, c = cv.getContext('2d');
  c.fillStyle = '#fff'; c.fillRect(0, 0, W, H); if (!P.length) return;
  const x0 = Math.min(...P.map(p => p[0])), x1 = Math.max(...P.map(p => p[0])), y0 = Math.min(...P.map(p => p[1])), y1 = Math.max(...P.map(p => p[1])), k = Math.min(W / Math.max(40, x1 - x0), H / Math.max(40, y1 - y0)) * 0.86;
  c.setTransform(k, 0, 0, k, W / 2 - (x0 + x1) / 2 * k, H / 2 - (y0 + y1) / 2 * k); penWidth = 1.8 / k;
  d.S.forEach(s => drawLine(c, s.pts, s)); d.SH.filter(N.isDrawn).forEach(s => drawShape(c, s)); c.fillStyle = '#0a6cff'; d.H.forEach(h => { c.beginPath(); c.arc(h.x, h.y, 5 / k, 0, 7); c.fill(); }); d.D.forEach(x => paintDim(c, { s: k }, x)); c.fillStyle = '#0a3d91'; c.textBaseline = 'middle'; d.L.forEach(l => { c.font = `600 ${l.size}px Consolas, monospace`; c.fillText(l.text, l.x, l.y); });
}

// =====================================================================
// the 2D drafting tools (draft.js) and the toolbox around them (toolbox.js)
// =====================================================================
draft = N.makeDraft({ room: () => room, v, opts, unit: () => unit, snapOn: () => snapOn, look, free, status, redraw, shapes, strokes, labels, dims, holes, gridSnap: gridAt, snapData, drawShape, drawLine, askText: o => tb.askText(o), options: () => { if (tb) tb.options(true); } });
tb = N.makeToolbox({ numPad: o => openOptEdit(o), numPadDone: () => { if (optEdit) closeOptEdit(true); }, kid: KID, host: $('left'), store: store || { getItem: () => null, setItem: () => {} }, opts, saveOpts, draft, status, redraw, run: runTool, on: toolNow, allowed: toolAllowed, access: () => { refreshPenButtons(); }, canDraw: () => !!(room && room.canDraw()), hasRoom: () => !!features.room, unit: () => unit, setUnit: u => setUnit(u), snapOn: () => snapOn,
  color: () => penColor, penInk: () => penInk, setColor, frozen: () => !!(room && room.frozen), insets: padInsets, used: () => useOf('2d'),
  layers, curLayer: () => curLayer, useLayer: L => { curLayer = L; const y = layerOf(L); refreshPens(); tb.options(true); status('New lines go on "' + (y ? y.nm : 'Main') + '".'); },
  setLayer: (L, ch) => { const y = layers().find(x => x.L === L); if (!y || !y.id || !room.canDraw()) return; room.putShapes([Object.assign({ k: 'Y', p: [], L, nm: y.nm, c: y.c, h: y.h, lk: y.lk, id: y.id }, ch)], null, 'Layer'); if (curLayer === L && (ch.h || ch.lk)) curLayer = 0; redraw(); tb.options(true); },
  addLayer: () => { if (!room || !room.canDraw()) return; let L = 1; while (layers().some(y => y.L === L)) L++; room.addShape({ k: 'Y', p: [], L, nm: 'Layer ' + L }); curLayer = L; tb.options(true); },
  placeLayers: () => lwinPlace(), history: () => histList_(room.code), restore: h => { if (room && room.canDraw()) { room.restore(h.data, 'Restore'); status('Restored. Undo goes back to how it was.'); } }, thumb: histThumb,
  holdButton, clear: () => { if (!room || !room.canDraw()) return; draft.cancel(); wipeDo('clear'); } });
// M-1: without the pen every tool shows greyed (disabled), never hidden; Reset view stays (it only changes this device's view)
function refreshPenButtons() { const mine = !!(room && room.canDraw()); for (const b of document.querySelectorAll('#pens [data-t], #pens [data-mu]')) { b.disabled = !mine; b.hidden = !toolAllowed(b.dataset.t || b.dataset.mu); } for (const id of ['snap', 'boxBtn']) if ($(id)) $(id).disabled = !mine; }
$('edgesBtn').onclick = () => { setEdges(!edgesOn); savePrefsSoon(); status(edgesOn ? 'Edge lines on: dark lines where faces meet.' : 'Edge lines off.'); };
setEdges(edgesOn);
$('sectBtn').onclick = () => { setSection(!sect.on); if (sect.on) status('Section view on: cut across ' + sect.axis.toUpperCase() + '. Slide to move the cut, Flip for the other half, X to stop.'); else if (model.children.length) status('Section view off: the whole model again.'); };
for (const b of $('sect').querySelectorAll('[data-axis]')) b.onclick = () => sectAxis(b.dataset.axis);
$('sectAt').addEventListener('input', () => { if (!sect.on) return; sect.t = Math.max(0, Math.min(SECT_STEPS, +$('sectAt').value || 0)); sectPlace(); });
$('sectFlip').onclick = () => { if (!sect.on) return; sect.flip = !sect.flip; sectPlace(); status('Showing the other half.'); };
$('sectOff').onclick = () => { setSection(false); status('Section view off: the whole model again.'); };
// ---------- the 3D toolbar (N-107): Reset view, Views, Section, Parts, Features, Mark up this view, Move parts ----------
// It folds to one button, and folds by itself while the 3D pane is too small for it (T-6); a fold is kept on this device.
const TB3_KEY = 'napkin_tb3d';
let tb3Shut = (() => { try { return !!store && store.getItem(TB3_KEY) === 'shut'; } catch (e) { return false; } })(), tb3Peek = false;
// T-6: the 3D toolbar folds to one button by itself in a short or narrow 3D pane (a phone on its side, a top/bottom half on a
// phone, a small window), where its row would cover a third of the model. Its button opens it until a tool in it is used.
const TB3_MIN = { h: 400, w: 300 };
const tb3Tiny = () => right.clientHeight < TB3_MIN.h || right.clientWidth < TB3_MIN.w;
function tb3Apply() {
  const bar = $('tb3d'), mini = $('tb3dMini'); if (!bar || !mini) return;
  const tiny = tb3Tiny(), shut = (tb3Shut || tiny) && !tb3Peek;
  bar.hidden = shut; mini.hidden = !shut;
  bar.classList.remove('compact'); if (!shut && bar.scrollWidth > bar.clientWidth + 2) bar.classList.add('compact');   // too long: icon over a short word (T-7)
  right.style.setProperty('--tb3', shut ? (mini.offsetHeight + 6) + 'px' : bar.offsetHeight + 'px');   // what sits under it moves down by this much
  viewShift();
}
if ($('fit3d')) $('fit3d').onclick = () => { if (frameModel()) { savePrefsSoon(); status('Reset view: ISO, the whole model in view.'); } else status('No model yet: Make it 3D first.'); };
if ($('partsBtn')) $('partsBtn').onclick = () => $('pvtoggle').click();
if ($('featBtn')) $('featBtn').onclick = () => $('fthead').click();
if ($('tb3dFold')) $('tb3dFold').onclick = () => { tb3Shut = true; tb3Peek = false; try { if (store) store.setItem(TB3_KEY, 'shut'); } catch (e) { /* ignore */ } tb3Apply(); };
if ($('tb3dMini')) $('tb3dMini').onclick = () => { const tiny = tb3Tiny(); if (tiny) tb3Peek = true; else { tb3Shut = false; try { if (store) store.removeItem(TB3_KEY); } catch (e) { /* ignore */ } } tb3Apply(); };
new ResizeObserver(() => { if (tb3Peek && !tb3Tiny()) tb3Peek = false; tb3Apply(); }).observe(right);
if ($('tb3d')) $('tb3d').addEventListener('click', e => {      // opened by its button in a small pane: it folds again once a tool is used
  const b = e.target.closest('button'); if (!tb3Peek || !b || b.id === 'vbtn' || b.id === 'tb3dFold') return;
  setTimeout(() => { tb3Peek = false; tb3Apply(); }, 0);
});
if ($('moveBtn') && $('tb3d')) $('tb3d').insertBefore($('moveBtn'), $('tb3dFold'));     // N-106 makes it beside Section; its slot is after Mark up
partsApply(); ftApply(); tb3Apply();
$('layersBtn').onclick = () => tb.layerSheet(); $('snapsBtn').onclick = () => tb.snapSheet(); $('histBtn2').onclick = () => tb.histSheet();
tb.strip(); refreshPens(); tb.layout();
// keys: S = the toolbox at the pointer, Q = the next panel, a tool's own letter, Enter = done, Esc = cancel, Delete
addEventListener('keydown', e => {
  const ae = document.activeElement;
  if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || !room || $('app').hidden || (ae && (/^(INPUT|SELECT|TEXTAREA)$/.test(ae.tagName) || ae.isContentEditable))) return;
  if (typing || dimEdit || labelEdit || holeDepth || scaling || (window.NapkinRoomTool && window.NapkinRoomTool.isOpen()) || !$('confirm').hidden) return;
  const k = e.key.toLowerCase();
  if (e.key === 'Escape') { if (tb.closeBox() || tb.closeSheet() || tb.closeLayers()) return; if (drafting && draft.cancel()) return; if (room.canDraw()) setMode('draw'); return; }
  if (k === 'q' && lay.three) { e.preventDefault(); const w = N.paneWhere(PL(), paneUse); setL(N.paneNext(PL(), w === 'a' || w === 'b' ? w : 'one', e.shiftKey ? -1 : 1)); return; }
  if (!room.canDraw() || $('left').classList.contains('small') || tb.sheet()) return;
  if (k === 's') { e.preventDefault(); if (tb.isOpen()) tb.closeBox(); else { const r = pad.getBoundingClientRect(), a = lastAt && lastAt.x >= r.left && lastAt.x <= r.right && lastAt.y >= r.top && lastAt.y <= r.bottom ? lastAt : { x: r.left + r.width / 2, y: r.top + r.height / 2 }; tb.openBox(a.x, a.y); } }
  else if (e.key === 'Enter' && drafting && !(ae && ae.tagName === 'BUTTON')) draft.finish();
  else if ((e.key === 'Delete' || e.key === 'Backspace') && drafting && draft.picked().length) { e.preventDefault(); draft.removeSel(); }
  else if (/^[a-z]$/.test(k) && !e.shiftKey) { const id = tb.byKey(k); if (id) { tb.closeBox(); runTool(id); } }
});

addEventListener('resize', () => { if (!turned()) { paneApply(); sizePad(); sizeView(); } });
new ResizeObserver(() => { if (!turned()) { paneApply(); sizePad(); sizeView(); } }).observe($('main'));

// offline copy of the page (not in test mode)
if ('serviceWorker' in navigator && !FAKE && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').catch(() => { /* fine without it */ });
}

// for the checks: read-only peeks
window.NAPKIN_DEBUG = {
  release: () => ({ code: RELEASE, page: PAGE_RELEASE, reloading: RELOADING }),   // see RELEASE at the top
  setView: (k, x, y) => { v.s = k; v.x = x; v.y = y; redraw(); },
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
  edgeCap: n => { edgeMaxTris = +n; },
  opened: () => opened,                             // N-103: the last Open a model (state busy/done/fail/dropped, kind, parts, size)
  section: () => {                                  // N-101: the cut, what it touched, and what still shows
    const mats = []; for (const o of sectMeshes()) for (const m of matsOf(o)) if (!mats.includes(m)) mats.push(m);
    const n = SECT_PLANE.normal;
    return { on: sect.on, axis: sect.axis, t: sect.t, flip: sect.flip, at: sectAt(), min: sect.min, max: sect.max, normal: [n.x, n.y, n.z], constant: SECT_PLANE.constant,
      caps: caps.length, capsSeen: caps.filter(c => c.mesh.visible).length, inScene: capGroup.children.length, frame: !!sectFrame,
      clipped: mats.filter(m => m.clippingPlanes && m.clippingPlanes.length).length, mats: mats.length, sides: mats.map(m => m.side), saved: mats.filter(m => 'sectSide' in m.userData).length,
      edgeClip: !!(EDGE_MAT.clippingPlanes && EDGE_MAT.clippingPlanes.length), hlClip: !!(HL_MAT.clippingPlanes && HL_MAT.clippingPlanes.length),
      bar: !$('sect').hidden, label: 'Section view: ' + ($('sectBtn').getAttribute('aria-pressed') === 'true' ? 'on' : 'off'), val: $('sectVal').textContent, camSide: SECT_PLANE.distanceToPoint(cam.position) };
  },
  screenOfPoint: (x, y, z) => { const r = renderer.domElement.getBoundingClientRect(), v = new THREE.Vector3(x, y, z).project(cam); return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height }; },
  edges: () => { let n = 0, segs = 0, shown = 0; model.traverse(o => { if (o.userData.isEdge) { n++; segs += o.geometry.attributes.position.count / 2; if (o.visible) shown++; } }); return { lines: n, segs, shown, on: edgesOn, label: $('edgesBtn').textContent }; },
  highlight: () => hlMeshes.reduce((a, h) => a + h.geometry.attributes.position.count / 3, 0),
  faceCount: fid => { let n = 0; model.traverse(o => { if (o.isMesh && !o.userData.isHighlight) { const t = tagsOf(o); if (t) for (const x of t) if ('f' + x === fid) n++; } }); return n; },
  pickAt: (x, y) => { const h = pickAt(x, y); if (h) delete h.obj; return h; },
  parts: () => $('pview').hidden ? null : { open: !$('pview').classList.contains('shut'), isolated: isolated ? isolated.i : null, all: $('pvall').disabled,
    rows: [...$('pvlist').children].map(li => ({ name: li.querySelector('.pvname').textContent, swatch: getComputedStyle(li.querySelector('.pvsw')).backgroundColor,
      off: li.classList.contains('off'), iso: li.classList.contains('iso'), eye: li.querySelector('.pveye').getAttribute('aria-label') })),
    parts: parts.map(p => { let edges = 0, edgesSeen = 0, tris = 0; const colors = [];
      p.obj.traverse(o => { if (o.userData.isEdge) { edges++; if (isSeen(o)) edgesSeen++; }
        if (o.isMesh && !o.userData.isHighlight) { const g = o.geometry; tris += (g.index ? g.index.count : g.attributes.position.count) / 3; colors.push('#' + o.material.color.getHexString()); } });
      const b = new THREE.Box3().setFromObject(p.obj), z = [+b.min.z.toFixed(2), +b.max.z.toFixed(2)];
      return { name: p.name, color: p.color, opacity: p.opacity, shown: p.shown, seen: isSeen(p.obj), colors, tris, edges, edgesSeen, z }; }) },
  screenOfPart: name => { const p = parts.find(q => q.name === name); if (!p) return null; model.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(p.obj), c = b.getCenter(new THREE.Vector3()).project(cam), r = renderer.domElement.getBoundingClientRect();
    return { x: r.left + (c.x + 1) / 2 * r.width, y: r.top + (1 - c.y) / 2 * r.height }; },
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
  // tests put the view back where camView said it was (a close zoom is slow to draw in a test browser with no graphics card)
  setCam: (dir, dist, target) => { viewAnim = null; controls.target.fromArray(target); cam.position.copy(controls.target).addScaledVector(new THREE.Vector3().fromArray(dir), dist); controls.update(); },
  triad: () => triadNow.map(a => ({ n: a.n, x: a.x, y: a.y, z: a.z })),
  meshInfo: () => { model.updateMatrixWorld(true); let tris = 0, meshes = 0, colors = [], pictures = 0;
    model.traverse(o => { if (o.isMesh) { meshes++; const g = o.geometry; tris += (g.index ? g.index.count : g.attributes.position.count) / 3;
      const mat = Array.isArray(o.material) ? o.material[0] : o.material; colors.push(mat && mat.color ? '#' + mat.color.getHexString() : null);
      if (mat) for (const k in mat) if (mat[k] && mat[k].isTexture) pictures++; } });
    const b = new THREE.Box3().setFromObject(model); return { meshes, tris, colors, pictures, min: b.min.toArray(), max: b.max.toArray() }; }, viewTag: () => $('viewtag').textContent, note: () => $('note').textContent,
  keyboard: () => ({ float: kb.float, x: kb.x, y: kb.y, w: kb.w, h: kb.h, fs: $('kpad').style.getPropertyValue('--kfs') }),
  turnAt: () => draft.turnAt(), turning: () => draft.turning(),
  status: () => $('status').textContent, setStatus: t => status(t), layout: () => Object.assign({}, lay),
  prefs: () => viewNow(), flushPrefs: () => flushPrefs(), pendingCam: () => pendingCam,
  pip: () => ({ box: null, pad: [pad.width, pad.height], dpr: devicePixelRatio || 1,
    view: [renderer.domElement.clientWidth, renderer.domElement.clientHeight], aspect: cam.aspect }), mode: () => (erasing ? 'erase' : typing ? 'type' : moving ? 'move' : dimming ? 'dim' : holing ? 'hole' : /^sh/.test(drafting || '') ? 'shape' : drafting ? 'draft' : handing ? 'hand' : 'draw'),
  shapes: () => shapes().filter(N.isDrawn).map(x => ({ id: x.id, k: x.k, p: x.p.map(q => q.slice()), c: x.c })), shapeKind: () => ({ shLine: 'l', shRect: 'r', shCircle: 'c' })[drafting] || null, tool: () => toolNow(), picked: () => draft.picked(), points: () => draft.points(), tb: () => tb, opts: () => opts, stage: () => lay.three ? (PL().full || PL().one || null) : null, panes: () => lay.three ? JSON.parse(JSON.stringify(PL())) : null, paneOp: (op, ...a) => { setL(N['pane' + op](PL(), ...a)); return JSON.parse(JSON.stringify(PL())); }, paneUse: () => paneUse, paneLayout: L => { if (lay.three) setL(L); }, paneTab: (k, e, at) => { const w = winState(k); w.e = e; w.at = at; paneApply(); }, paneBox: (k, b) => { Object.assign(winState(k), b); paneApply(); }, curLayer: () => curLayer, layerList: () => layers(), history: () => histList_(room.code), marks: () => draft.marks(), full: () => shapes(), pay: () => N.shapesPayload(payShapes(), unit, layerName), snap: () => snapOn, unit: () => unit,
  shapesPayload: () => N.shapesPayload(shapes(), unit), pens: () => [...document.querySelectorAll('#pens button')].filter(b => b.classList.contains('go')).map(b => b.id),
  holes: () => holes().map(h => ({ id: h.id, k: h.k, s: h.s, f: h.f, d: h.d, x: h.x, y: h.y, g: h.g })), callouts: () => N.holeCallouts(holes()).map(c => c.text),
  holeSet: () => Object.assign({ edit: holeEdit, depthKeys: holeDepth }, holeSet), labelEdit: () => labelEdit && Object.assign({ text: typed }, labelEdit),
  labels: () => labels().map(L => ({ id: L.id, text: L.text, x: L.x, y: L.y })),
  dimKind: () => dimKind, dimEdit: () => dimEdit, dims: () => dims().map(d => ({ id: d.id, k: d.k, p: d.p, q: d.q, v: d.v, text: N.dimText(d).text, typed: N.dimText(d).typed })),
  // a world (sketch px) point -> page px, for the checks
  toScreen: (x, y) => { const r = pad.getBoundingClientRect(); return { x: r.left + x * v.s + v.x, y: r.top + y * v.s + v.y }; }, layer: () => layer(), color: () => penColor,
  bg: () => { const b = bgPic(); return b ? { x: b.x, y: b.y, s: b.s, w: b.w, h: b.h } : null; }, scaling: () => scaling && scaling.pts.map(p => p.slice())
};
window.NAPKIN_DEBUG.mover = mover.debug;          // N-106: Move parts (state, where to press a handle)
// N-106: every cut face is drawn where its part is now (its world matrix, as rendered, and the box that says if it is cut)
window.NAPKIN_DEBUG.capsFollow = () => { scene.updateMatrixWorld(true); const near = (a, b) => a.elements.every((x, k) => Math.abs(x - b.elements[k]) < 1e-6);
  return sect.on && caps.length > 0 && caps.every(c => !c.mesh.matrixAutoUpdate && near(c.mesh.matrixWorld, c.src.matrixWorld) && c.box.equals(new THREE.Box3().setFromObject(c.src))); };
window.NAPKIN_DEBUG.wipe = () => ({ shown: !wipeBox.hidden, kind: wipeSnap && wipeSnap.kind, left: wipeLeft(), text: $('wipeMsg').textContent, model: wipeSnap && wipeSnap.model });   // N-109
window.NAPKIN_DEBUG.watch = () => Object.assign({ allowed: watchAllowed() }, watch.debug());   // N-109
