/* Napkin Sketch - js/moveparts.js: Move parts in the 3D view (N-106).
   With a model made of parts on screen (the Parts view, N-96), View > Move parts (or Move in the Parts panel) lets this
   person tap a part and slide it:
     - drag one of its 3 arrows: along X, Y or Z;
     - drag the part itself: across the flat plane that faces you most (X-Y seen from the top, X-Z from the front ...);
     - drag its ring, or tap the turn buttons: it turns about the axis picked in the bar, 15 degrees at a time with Snap
       on (like the 2D turn handle, N-100), 1 degree with Freeform;
     - - and + nudge it the typed distance along the picked axis (typed in the page's in | mm unit).
   "Put this part back" and "Put all parts back" take the moves away (they never touch the room's content).
   Moves stay on this device: nothing goes to the room, and they come back when the same model shows here again.
   "Send to Claude" turns them into a request (part name and index, dx/dy/dz in mm, each turn with its axis and the
   point it turned about, in the model's own frame) so Claude can change the part's numbers and rebuild it for everyone.
   The pattern is the one in the MIDI case viewers (3D_Printing/Midi_Keyboard_Case/v9): every part keeps its own pose
   (an offset and a turn) apart from where it started, and place() puts the part where its pose says. The handles live in
   the scene, never in the model, so Save STL, the section view, picks and edge lines never see them.
   Called by: js/app.js (makeMover, once; it hands in the scene, camera, parts list and a few helpers).
   Tested by: checks/interface_matrix.py (through NAPKIN_DEBUG.mover). */
import * as THREE from 'three';

const AX = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };
const AX_COL = { x: '#ff6b6b', y: '#5fd37a', z: '#6aa8ff' };         // the view cube's colors
const RING_UW = { x: ['y', 'z'], y: ['z', 'x'], z: ['x', 'y'] };     // u x w = the axis, so an angle from u toward w is a + turn
const ARROW_PX = 86;              // an arrow is about this long on the screen, at any zoom
const HIT_R = 0.22;               // its touch zone, as a part of the arrow's length (about 19 px each side: a finger)
// The touch zones start 0.4 out, so a press on the part's middle always takes the part itself (a slide across the plane),
// never an arrow. An arrow that points almost at you, or a ring seen almost edge-on, is put away (nothing to drag there).
const END_ON = 0.85, EDGE_ON = 0.3;
const TAP_MS = 450, DRAG_PX = 7, LONG_MS = 550;
const STEP_KEY = 'napkin_move_step', SAVE_PREFIX = 'napkin_moves_';
const r2 = v => Math.round(v * 100) / 100;

export function makeMover(A) {
  const N = A.N;
  const M = { on: false };
  let sel = -1, axis = 'z', poses = [], sig = null, drag = null, press = null, restored = 0;
  let stepMM = (() => { try { const v = +A.store.getItem(STEP_KEY); return v > 0 && v < 10000 ? v : A.unit() === 'in' ? 6.35 : 5; } catch (e) { return 5; } })();   // 5 mm or 1/4 in
  const parts = () => A.parts();
  const $ = id => document.getElementById(id);

  // ---------- the handles: 3 arrows and a ring around the picked axis, drawn on top, the same size on screen ----------
  const giz = new THREE.Group(); giz.visible = false; A.scene.add(giz);
  const mat = (col, op) => new THREE.MeshBasicMaterial({ color: col, depthTest: false, depthWrite: false, transparent: true, opacity: op });
  const hits = [];
  const turnTo = (o, k) => { if (k === 'x') o.rotation.set(0, 0, -Math.PI / 2); else if (k === 'z') o.rotation.set(Math.PI / 2, 0, 0); };   // +Y onto the axis
  for (const k of ['x', 'y', 'z']) {
    const g = new THREE.Group(); turnTo(g, k);
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.72, 10), mat(AX_COL[k], 1)); shaft.position.y = 0.5;
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.26, 16), mat(AX_COL[k], 1)); tip.position.y = 0.98;
    const hit = new THREE.Mesh(new THREE.CylinderGeometry(HIT_R, HIT_R, 0.72, 8), mat('#ffffff', 0)); hit.position.y = 0.76;
    hit.userData.mv = { kind: 'axis', axis: k };
    for (const m of [shaft, tip, hit]) { m.renderOrder = 20; g.add(m); }
    g.userData.axis = k; giz.add(g); hits.push(hit);
  }
  const ring = new THREE.Group(), ringVis = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.035, 8, 48), mat(AX_COL.z, 0.95));
  const ringHit = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.17, 6, 32), mat('#ffffff', 0));
  ringHit.userData.mv = { kind: 'ring' };
  for (const m of [ringVis, ringHit]) { m.renderOrder = 21; ring.add(m); }
  giz.add(ring); hits.push(ringHit);
  const boxH = new THREE.BoxHelper(new THREE.Object3D(), '#ffd76b');
  boxH.material.depthTest = false; boxH.material.transparent = true; boxH.renderOrder = 19; boxH.visible = false; boxH.raycast = () => {};
  A.scene.add(boxH);
  function aimRing() {
    ring.rotation.set(0, 0, 0);
    if (axis === 'x') ring.rotation.y = Math.PI / 2; else if (axis === 'y') ring.rotation.x = Math.PI / 2;
    ringVis.material.color.set(AX_COL[axis]);
  }
  aimRing();

  // ---------- poses: each part's start (its own place, its center in the world) and what was done to it ----------
  function pose(i) {
    if (poses[i]) return poses[i];
    const o = parts()[i].obj; o.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(o);
    poses[i] = { pos: o.position.clone(), quat: o.quaternion.clone(), scl: o.scale.clone(), w0: o.matrixWorld.clone(),
      c0: b.isEmpty() ? new THREE.Vector3().setFromMatrixPosition(o.matrixWorld) : b.getCenter(new THREE.Vector3()),
      d: new THREE.Vector3(), q: new THREE.Quaternion(), turns: [] };
    return poses[i];
  }
  const moved = p => !!p && (p.d.lengthSq() > 1e-10 || p.turns.length > 0);
  const center = i => { const p = pose(i); return p.c0.clone().add(p.d); };
  // world = T(c0 + d) R(q) T(-c0) W0, then into the parent's frame (the parents never move)
  function place(i) {
    const p = poses[i], o = parts()[i] && parts()[i].obj;
    if (!p || !o) return;
    if (!moved(p) && p.q.equals(new THREE.Quaternion())) { o.position.copy(p.pos); o.quaternion.copy(p.quat); o.scale.copy(p.scl); o.updateMatrixWorld(true); return; }
    const T1 = new THREE.Matrix4().makeTranslation(-p.c0.x, -p.c0.y, -p.c0.z), R = new THREE.Matrix4().makeRotationFromQuaternion(p.q);
    const T2 = new THREE.Matrix4().makeTranslation(p.c0.x + p.d.x, p.c0.y + p.d.y, p.c0.z + p.d.z);
    const W = new THREE.Matrix4().multiplyMatrices(T2, R).multiply(T1).multiply(p.w0);
    o.parent.updateMatrixWorld(true);
    new THREE.Matrix4().copy(o.parent.matrixWorld).invert().multiply(W).decompose(o.position, o.quaternion, o.scale);
    o.updateMatrixWorld(true);
  }
  function addTurn(p, k, deg) {
    const last = p.turns[p.turns.length - 1];
    if (last && last.axis === k) last.deg += deg; else p.turns.push({ axis: k, deg });
    const t = p.turns[p.turns.length - 1];
    t.deg = ((t.deg % 360) + 540) % 360 - 180;    // -180 .. 180
    if (Math.abs(t.deg) < 1e-6) p.turns.pop();
    if (Math.abs(t.deg + 180) < 1e-6) t.deg = 180;
  }

  // ---------- on this device: kept per room, for this one model (it comes back when the same model shows again) ----------
  function save() {
    const key = A.key();
    if (!key || !sig) return;
    const list = [];
    poses.forEach((p, i) => { if (moved(p)) list.push({ i, name: parts()[i].name, d: p.d.toArray().map(r2), q: p.q.toArray(), turns: p.turns.map(t => ({ axis: t.axis, deg: t.deg })) }); });
    try { if (list.length) A.store.setItem(key, JSON.stringify({ sig, parts: list })); else A.store.removeItem(key); } catch (e) { /* full or blocked: the moves just are not kept */ }
  }
  function load() {
    const key = A.key();
    if (!key || !sig) return 0;
    let o = null;
    try { o = JSON.parse(A.store.getItem(key) || 'null'); } catch (e) { o = null; }
    if (!o || o.sig !== sig || !Array.isArray(o.parts)) return 0;
    let n = 0;
    for (const s of o.parts.slice(0, 64)) {
      const i = +s.i, pt = parts()[i];
      if (!pt || pt.name !== s.name || !Array.isArray(s.d) || !Array.isArray(s.q)) continue;
      const p = pose(i), d = s.d.map(Number), q = s.q.map(Number);
      if (d.length !== 3 || q.length !== 4 || !d.concat(q).every(isFinite)) continue;
      p.d.fromArray(d); p.q.fromArray(q).normalize();
      p.turns = (Array.isArray(s.turns) ? s.turns : []).filter(t => t && AX[t.axis] && isFinite(+t.deg)).map(t => ({ axis: t.axis, deg: +t.deg })).slice(0, 50);
      place(i); n++;
    }
    return n;
  }

  // ---------- picking a handle, and the drags ----------
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  function rayAt(cx, cy) {
    const r = A.canvas.getBoundingClientRect();
    ndc.set((cx - r.left) / r.width * 2 - 1, -(cy - r.top) / r.height * 2 + 1);
    ray.setFromCamera(ndc, A.cam);
    return ray.ray;
  }
  function hitHandle(cx, cy) {
    if (!giz.visible) return null;
    giz.updateMatrixWorld(true); rayAt(cx, cy);
    const h = ray.intersectObjects(hits.filter(o => o.parent.visible), false)[0];   // (the ray itself does not skip hidden ones)
    return h ? h.object.userData.mv : null;
  }
  const viewDir = () => A.cam.getWorldDirection(new THREE.Vector3());
  function facing() {                                // the world axis most along the view: its plane faces the camera
    const v = viewDir(); let best = 'z', b = -1;
    for (const k of ['x', 'y', 'z']) { const a = Math.abs(v.dot(AX[k])); if (a > b) { b = a; best = k; } }
    return best;
  }
  const at = (plane, cx, cy) => rayAt(cx, cy).intersectPlane(plane, new THREE.Vector3());
  const snapOn = () => A.snapOn();
  function snapLen(mm) {
    const q = snapOn() ? (A.unit() === 'in' ? 25.4 / 16 : 1) : (A.unit() === 'in' ? 0.254 : 0.1);
    return Math.round(mm / q) * q;
  }
  function startDrag(h, e, cx, cy) {
    if (sel < 0) return false;
    const p = pose(sel), c = center(sel), dr = { id: e.pointerId, i: sel, kind: h.kind, d0: p.d.clone(), q0: p.q.clone(), c, deg: 0 };
    if (h.kind === 'axis') {
      const a = AX[h.axis], v = viewDir(), n = new THREE.Vector3().crossVectors(a, new THREE.Vector3().crossVectors(v, a));
      if (n.lengthSq() < 1e-8) return false;          // looking straight down the arrow: nothing to slide along on screen
      dr.axis = h.axis; dr.plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n.normalize(), c);
      const hp = at(dr.plane, cx, cy); if (!hp) return false;
      dr.s0 = hp.sub(c).dot(a);
    } else if (h.kind === 'plane') {
      dr.n = facing(); dr.plane = new THREE.Plane().setFromNormalAndCoplanarPoint(AX[dr.n], c);
      dr.h0 = at(dr.plane, cx, cy); if (!dr.h0) return false;
    } else {
      dr.axis = axis; dr.plane = new THREE.Plane().setFromNormalAndCoplanarPoint(AX[axis], c);
      const hp = at(dr.plane, cx, cy); if (!hp) return false;
      dr.a0 = angleIn(hp, c, axis);
    }
    drag = dr;          // the view is held still once the orbit controls have seen this finger (see the pointerdown listeners below)
    try { A.canvas.setPointerCapture(e.pointerId); } catch (x) { /* fine */ }
    return true;
  }
  function angleIn(pt, c, k) { const v = pt.clone().sub(c), [u, w] = RING_UW[k]; return Math.atan2(v.dot(AX[w]), v.dot(AX[u])); }
  function moveDrag(e) {
    const dr = drag, p = pose(dr.i), hp = at(dr.plane, e.clientX, e.clientY);
    if (!hp) return;
    if (dr.kind === 'axis') {
      const a = AX[dr.axis]; p.d.copy(dr.d0).addScaledVector(a, snapLen(hp.sub(dr.c).dot(a) - dr.s0));
    } else if (dr.kind === 'plane') {
      const dv = hp.sub(dr.h0);
      p.d.copy(dr.d0);
      for (const k of ['x', 'y', 'z']) if (k !== dr.n) p.d.addScaledVector(AX[k], snapLen(dv.dot(AX[k])));
    } else {
      let deg = (angleIn(hp, dr.c, dr.axis) - dr.a0) * 180 / Math.PI;
      deg = ((deg % 360) + 540) % 360 - 180;
      const step = snapOn() ? 15 : 1; deg = Math.round(deg / step) * step;
      dr.deg = deg;
      p.q.copy(new THREE.Quaternion().setFromAxisAngle(AX[dr.axis], deg * Math.PI / 180).multiply(dr.q0));
    }
    place(dr.i); A.moved(); readout();
  }
  function endDrag() {
    if (!drag) return;
    const dr = drag, i = dr.i; drag = null;
    if (dr.kind === 'ring' && dr.deg) addTurn(pose(i), dr.axis, dr.deg);
    save(); refresh();
    const p = pose(i), nm = parts()[i] ? parts()[i].name : 'The part';
    if (dr.kind === 'ring') A.status(dr.deg ? nm + ' turned ' + sgn(dr.deg) + '\u00B0 about ' + dr.axis.toUpperCase() + '.' : 'Not turned.');
    else A.status(nm + ' moved: ' + offsetText(p.d) + '. Only you see this.');
  }
  // Holding the view still while a finger (or the mouse) moves a part: the orbit controls are off until that pointer
  // lifts (let go early, at a pick from the list or a new model, and the view would jump by the whole drag). While off
  // they do not see the finger move, so after a real drag a second finger would pinch from the wrong place: then the
  // view stays held until every finger that came down meanwhile has lifted (the controls never saw those either). A
  // second finger before any drag pinches at once. (Turning off only rotate, pan and zoom instead stalled the page in
  // software-drawn test browsers after a resize; the on/off switch does not.)
  const holdIds = new Set(), holdTouch = new Set();   // the pointers down on the 3D view while it is held; the touches among them
  let holdFirst = null, holdAt = null, holdMoved = false;
  function holdView(e) {
    if (!holdIds.size) { holdFirst = e.pointerId; holdAt = [e.clientX, e.clientY]; holdMoved = false; }
    holdIds.add(e.pointerId); if (e.pointerType === 'touch') holdTouch.add(e.pointerId); A.controls.enabled = false;
  }
  function freeView() { holdIds.clear(); holdTouch.clear(); holdFirst = null; holdMoved = false; A.controls.enabled = true; }
  // while the view is held, the browser's own long-press / right-click menu is the controls' to block, and they are off
  A.canvas.addEventListener('contextmenu', e => e.preventDefault());
  // a drag that stops half way (a second finger, a new pick, the parts changed): the part goes back to where the drag began
  function cancelDrag() {
    if (press) { clearTimeout(press.lp); press = null; }
    if (!drag) return false;
    const dr = drag; drag = null;
    const p = poses[dr.i];
    if (p) { p.d.copy(dr.d0); p.q.copy(dr.q0); place(dr.i); A.moved(); }
    refresh();
    return true;
  }
  M.owns = id => !!((drag && drag.id === id) || (press && press.body && press.id === id));   // the page's own long press leaves these alone

  // the 3D pane's touches: listened for on the pane, before the canvas. The orbit controls see each first finger (so a
  // second finger can pinch and turn the view); while a part or a handle is pressed they are held still (see holdView).
  A.right.addEventListener('pointerdown', e => {
    if (holdTouch.size && e.pointerType === 'touch' && e.isPrimary) {   // a first finger: every earlier touch has ended, even
      for (const id of holdTouch) holdIds.delete(id);                   // one whose lift never arrived; do not wait on those
      holdTouch.clear(); if (!holdIds.size) freeView();
    }
    if (holdIds.size && e.target === A.canvas) { holdIds.add(e.pointerId); if (e.pointerType === 'touch') holdTouch.add(e.pointerId); }   // the view stays held until this one lifts too
    if (!M.on || A.small() || e.target !== A.canvas || (e.pointerType === 'mouse' && e.button !== 0)) return;   // right and middle buttons: the view's own (pan, its menu)
    const busy = drag ? drag.id : press ? press.id : null;
    if (!e.isPrimary || (busy !== null && busy !== e.pointerId)) {   // a second finger (or a pen and a finger at once): the view's
      const was = cancelDrag(), moved = holdIds.size > 0 && holdMoved;
      if (!moved) freeView();                  // the first finger is still where the view last saw it: pinch from here
      if (moved && was) A.status('The part went back. Lift your fingers, then use two fingers to move the view.');
      else if (was) A.status('Two fingers move the view. The part stays where the drag began.');
      return;
    }
    const h = hitHandle(e.clientX, e.clientY);
    if (h) { if (startDrag(h, e, e.clientX, e.clientY)) e.preventDefault(); return; }
    const i = A.pickPart(e.clientX, e.clientY);
    // times from the events themselves (when the finger touched and lifted), so a busy page cannot turn a drag into a long press
    press = { x: e.clientX, y: e.clientY, t: e.timeStamp, i, id: e.pointerId, body: i >= 0 && i === sel, lp: 0 };
    if (press.body) {                                // the picked part itself: a drag slides it; a long press (then lift) picks a surface
      e.preventDefault();
      try { A.canvas.setPointerCapture(e.pointerId); } catch (x) { /* fine */ }
      press.lp = setTimeout(() => { if (press && !drag) A.status('Lift to pick this surface for the chat, or drag to slide the part.'); }, LONG_MS);
    }
  }, true);
  // after the canvas's own listeners: the orbit controls have this finger now; hold the view still while it moves a part
  A.right.addEventListener('pointerdown', e => { if (M.on && e.target === A.canvas && M.owns(e.pointerId)) holdView(e); });
  addEventListener('pointermove', e => {
    if (e.pointerId === holdFirst && !holdMoved && Math.hypot(e.clientX - holdAt[0], e.clientY - holdAt[1]) > DRAG_PX) holdMoved = true;
    if (drag && e.pointerId === drag.id) { moveDrag(e); return; }
    if (press && e.pointerId === press.id && Math.hypot(e.clientX - press.x, e.clientY - press.y) > DRAG_PX) {
      const p = press; press = null; clearTimeout(p.lp);
      if (p.body) startDrag({ kind: 'plane' }, e, p.x, p.y);   // else: the view turns (the orbit controls have it). If no
      // drag can start (the part's plane is behind the camera), the view stays held until this finger lifts
    }
  }, { passive: true });          // these page-wide listeners never cancel anything: passive, so no touch waits on them
  const up = e => {
    holdTouch.delete(e.pointerId);
    if (holdIds.delete(e.pointerId) && !holdIds.size) freeView();   // the last pointer of a held view (also cancelled, or Move went off)
    if (drag && e.pointerId === drag.id) { if (e.type === 'pointerup') endDrag(); else cancelDrag(); return; }
    if (press && e.pointerId === press.id) {
      const p = press; press = null; clearTimeout(p.lp);
      if (e.type !== 'pointerup') return;
      const held = e.timeStamp - p.t;
      if (p.body && held >= LONG_MS) A.surfacePick(p.x, p.y);
      else if (held < TAP_MS) select(p.i);
    }
  };
  addEventListener('pointerup', up, { passive: true }); addEventListener('pointercancel', up, { passive: true });

  // ---------- the bar (made here, so an older page without it still starts) ----------
  const bdock = $('bdock');
  const bar = document.createElement('div');
  bar.id = 'mvbar'; bar.hidden = true; bar.setAttribute('role', 'group'); bar.setAttribute('aria-label', 'Move parts');
  bar.innerHTML = '<div class="mvrow"><b id="mvname"></b><span id="mvread" aria-live="polite"></span></div>'
    + '<div class="mvrow"><span class="mvseg" role="group" aria-label="Axis to nudge and turn about">'
    + '<button type="button" data-mvaxis="x">X</button><button type="button" data-mvaxis="y">Y</button><button type="button" data-mvaxis="z">Z</button></span>'
    + '<button type="button" id="mvminus" title="Move back along the axis by the step">&minus;</button>'
    + '<input id="mvstep" type="text" inputmode="decimal" autocomplete="off" aria-label="Step"><span id="mvunit">mm</span>'
    + '<button type="button" id="mvplus" title="Move along the axis by the step">+</button>'
    + '<button type="button" id="mvccw" title="Turn 15 degrees counterclockwise about the axis">&#10226; 15&deg;</button>'
    + '<button type="button" id="mvcw" title="Turn 15 degrees clockwise about the axis">&#10227; 15&deg;</button></div>'
    + '<div class="mvrow"><button type="button" id="mvback" class="mvput" aria-label="Put this part back">Put <span class="mvlong">this part </span>back</button>'
    + '<button type="button" id="mvall" class="mvput" aria-label="Put all parts back">Put all<span class="mvlong"> parts</span> back</button>'
    + '<button type="button" id="mvsend" class="go" aria-label="Send to Claude">Send<span class="mvlong"> to Claude</span></button><button type="button" id="mvdone">Done</button></div>';
  if (bdock) bdock.prepend(bar);
  const q = sel => bar.querySelector(sel);
  for (const b of bar.querySelectorAll('[data-mvaxis]')) b.onclick = () => { axis = b.dataset.mvaxis; aimRing(); refresh(); A.status('Nudge and turn about ' + axis.toUpperCase() + '.'); };
  q('#mvminus').onclick = () => nudge(-1);
  q('#mvplus').onclick = () => nudge(1);
  q('#mvccw').onclick = () => turn(15);
  q('#mvcw').onclick = () => turn(-15);
  q('#mvback').onclick = () => putBack(sel);
  q('#mvall').onclick = () => putBack(-1);
  q('#mvsend').onclick = () => send();
  q('#mvdone').onclick = () => setOn(false);
  const stepIn = q('#mvstep');
  // "1/4" or "1 1/2" (with or without a unit) -> "0.25", "1.5": the step box takes a fraction of an inch as typed
  const fracText = t => String(t || '').replace(/(?:(\d+)[\s-]+)?(\d+)\s*\/\s*(\d+)/, (m, w, a, b) => +b ? String((+w || 0) + a / b) : 'x');   // "1-1/2" too; "3/0" is no number
  stepIn.addEventListener('change', () => {
    const L = N.parseLength(fracText(stepIn.value), A.unit());
    if (isFinite(L.mm) && L.mm > 0 && L.mm < 10000) { stepMM = L.mm; try { A.store.setItem(STEP_KEY, String(stepMM)); } catch (e) { /* ignore */ } }
    refresh();
  });
  stepIn.addEventListener('keydown', e => { if (e.key === 'Enter') stepIn.blur(); });

  // the switch in the 3D toolbar (app.js puts it in its slot, N-107), and a Move button in the Parts panel
  const vbtn = document.createElement('button');
  vbtn.id = 'moveBtn'; vbtn.type = 'button'; vbtn.setAttribute('aria-pressed', 'false'); vbtn.title = 'Move parts: tap a part, then drag it (only you see the moves)';
  vbtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/></svg><span class="long">Move parts</span><span class="short">Move</span>';
  vbtn.onclick = () => setOn(!M.on);
  if ($('sectBtn')) $('sectBtn').after(vbtn); else if ($('viewMenu')) $('viewMenu').append(vbtn);
  const pbtn = document.createElement('button');
  pbtn.id = 'pvmove'; pbtn.type = 'button'; pbtn.textContent = 'Move'; pbtn.title = 'Move parts: tap a part, then drag it';
  pbtn.setAttribute('aria-pressed', 'false'); pbtn.onclick = () => setOn(!M.on);
  if ($('pvall')) $('pvall').before(pbtn);
  if (A.kid) { vbtn.hidden = true; pbtn.hidden = true; }

  // ---------- what the bar does ----------
  const sgn = v => (v > 0 ? '+' : v < 0 ? '\u2212' : '') + N.fmtLen(Math.abs(v), 'mm');
  const len = mm => (mm > 0 ? '+' : mm < 0 ? '\u2212' : '') + N.fmtLen(Math.abs(mm), A.unit()) + (A.unit() === 'in' ? ' in' : ' mm');
  function offsetText(d) {
    const s = ['x', 'y', 'z'].filter(k => Math.abs(d[k]) > 1e-6).map(k => k.toUpperCase() + ' ' + len(d[k]));
    return s.length ? s.join(', ') : 'back where it was';
  }
  const turnText = p => p.turns.map(t => (t.deg > 0 ? '+' : '\u2212') + Math.abs(Math.round(t.deg * 10) / 10) + '\u00B0 about ' + t.axis.toUpperCase()).join(', ');
  function readout() {
    const r = q('#mvread');
    if (sel < 0) { r.textContent = ''; return; }
    const p = pose(sel), t = turnText(p);
    let deg = drag && drag.kind === 'ring' && drag.deg ? (drag.deg > 0 ? '+' : '\u2212') + Math.abs(drag.deg) + '\u00B0 about ' + drag.axis.toUpperCase() : '';
    r.textContent = offsetText(p.d) + (t ? '; turned ' + t : '') + (deg ? ' (turning ' + deg + ')' : '');
  }
  function refresh() {
    bar.hidden = !M.on;
    vbtn.setAttribute('aria-pressed', M.on ? 'true' : 'false'); pbtn.setAttribute('aria-pressed', M.on ? 'true' : 'false');
    pbtn.classList.toggle('go', M.on);
    if (M.on && sel >= 0) boxH.setFromObject(parts()[sel].obj);
    M.frame();
    if (!M.on) return;
    q('#mvname').textContent = sel >= 0 ? parts()[sel].name : 'Tap a part to move it';
    for (const b of bar.querySelectorAll('[data-mvaxis]')) b.setAttribute('aria-pressed', b.dataset.mvaxis === axis ? 'true' : 'false');
    if (document.activeElement !== stepIn) stepIn.value = N.fmtLen(stepMM, A.unit());
    q('#mvunit').textContent = A.unit() === 'in' ? 'in' : 'mm';
    const any = poses.some(moved), one = sel >= 0;
    for (const id of ['#mvminus', '#mvplus', '#mvccw', '#mvcw']) q(id).disabled = !one;
    q('#mvback').disabled = !(one && moved(poses[sel]));
    q('#mvall').disabled = !any;
    q('#mvsend').disabled = !any;
    readout();
  }
  function select(i) {
    if (!M.on) return;
    const pt = parts()[i];
    if (!pt || !pt.shown) { sel = -1; refresh(); A.status('Tap a part to move it. Drag empty space to turn the view.'); return; }
    sel = i; pose(i); refresh();
    A.status(pt.name + ': drag an arrow to slide it along X, Y or Z, drag the part to slide it flat, or drag the ring to turn it.');
  }
  function nudge(sign) {
    if (sel < 0) return;
    const p = pose(sel); p.d.addScaledVector(AX[axis], sign * stepMM);
    place(sel); A.moved(); save(); refresh();
    A.status(parts()[sel].name + ' moved: ' + offsetText(p.d) + '.');
  }
  function turn(deg) {
    if (sel < 0) return;
    const p = pose(sel);
    p.q.premultiply(new THREE.Quaternion().setFromAxisAngle(AX[axis], deg * Math.PI / 180));
    addTurn(p, axis, deg); place(sel); A.moved(); save(); refresh();
    A.status(parts()[sel].name + ' turned ' + (deg > 0 ? '+' : '\u2212') + Math.abs(deg) + '\u00B0 about ' + axis.toUpperCase() + '.');
  }
  // one part (i >= 0) or every part (-1) back where it started; the room's content is never touched
  function putBack(i) {
    const list = i >= 0 ? [i] : poses.map((p, k) => k);
    let n = 0;
    for (const k of list) { const p = poses[k]; if (!p) continue; if (moved(p)) n++; p.d.set(0, 0, 0); p.q.identity(); p.turns = []; place(k); }
    A.moved(); save(); refresh();
    A.status(n ? (i >= 0 ? parts()[i].name + ' is back where it was.' : 'Every part is back where it was.') : 'Nothing was moved.');
  }
  function setOn(on) {
    on = !!on && !A.kid;
    if (on && !parts().length) { A.status('Move parts works on a model made of parts (the Parts list). This one is a single piece.'); on = false; }
    if (on === M.on) { refresh(); return; }
    M.on = on;
    if (!on) { if (drag) endDrag(); if (press) { clearTimeout(press.lp); press = null; } sel = -1; }   // a held view goes free when that finger lifts
    if (A.onToggle) A.onToggle(on);     // app.js: a 3D pane too short for the bar and the handles takes Full screen while moving
    refresh();
    if (on) A.status(A.small() ? 'Move parts is on. Snap the 3D pane to a half (drag its grip to a side) or tap its Full screen, then tap a part.' : 'Move parts: tap a part, then drag an arrow, the part or its ring. Only you see the moves.');
    else A.status(poses.some(moved) ? 'Move parts is off. Your moves stay on this device (Put all parts back to undo them).' : 'Move parts is off.');
  }

  // ---------- Send to Claude: the moves as a request (Claude changes the numbers and rebuilds for everyone) ----------
  function movedList() {
    const out = [];
    poses.forEach((p, i) => {
      if (!moved(p)) return;
      const pv = A.toModel(p.c0);
      const one = p.turns.length === 1 ? p.turns[0] : null;
      out.push({ index: i, name: parts()[i].name, dx: r2(p.d.x), dy: r2(p.d.y), dz: r2(p.d.z),
        turns: p.turns.map(t => ({ axis: t.axis, deg: Math.round(t.deg * 100) / 100 })),
        angle_deg: one ? Math.round(one.deg * 100) / 100 : null, about: one ? one.axis : null,
        pivot_mm: [r2(pv.x), r2(pv.y), r2(pv.z)] });
    });
    return out;
  }
  function describe(m) {
    const d = ['dx', 'dy', 'dz'].filter(k => Math.abs(m[k]) > 1e-6).map(k => k.slice(1).toUpperCase() + ' ' + len(m[k]));
    const t = m.turns.map(t => 'turn ' + (t.deg > 0 ? '+' : '\u2212') + Math.abs(t.deg) + '\u00B0 about ' + t.axis.toUpperCase());
    return m.name + ': ' + d.concat(t).join(', ');
  }
  async function send() {
    const list = movedList();
    if (!list.length) { A.status('Move a part first, then send it to Claude.'); return; }
    const why = A.cantSend();
    if (why) { A.status(why); return; }
    const summary = ('Move ' + list.map(describe).join('; ')).slice(0, 1000);
    q('#mvsend').disabled = true;
    try {
      const n = await A.send({ parts: list, units: 'mm',
        frame: 'dx, dy, dz: how far each part moved, in mm, along the model\'s own X, Y, Z (Z up). Each turn is about a line along its axis through pivot_mm (the part\'s middle before it moved, in the model\'s own coordinates); turns are in order, + = counterclockwise looking down from + on that axis; the move happens after the turns.' }, summary);
      A.status('Sent to Claude as request ' + n + '. Claude will change the part and rebuild it for everyone. Your moves stay here until the new model comes.');
    } catch (e) { A.status(A.sendError(e)); }
    refresh();
  }

  // ---------- called by the page ----------
  M.setOn = setOn;
  // a part's name tapped in the Parts list while Move parts is on: pick that part (true = handled here)
  M.pick = i => {
    if (!M.on) return false;
    cancelDrag();
    const pt = parts()[i];
    if (A.small()) A.status('Snap the 3D pane to a half (drag its grip to a side) or tap its Full screen, then pick a part.');
    else if (!pt || !pt.shown) A.status((pt ? pt.name : 'That part') + ' is hidden. Show it first (the eye).');
    else select(i);
    return true;
  };
  // a new model shows (from Claude, or a file from this device): new parts, new poses; this device's moves on the same model come back
  M.modelShown = s => {
    drag = null; cancelDrag();                     // the old model's poses go with it: nothing to put back
    poses = []; sel = -1; sig = s || null;
    restored = load();
    if (M.on && !parts().length) { M.on = false; if (A.onToggle) A.onToggle(false); A.status(s ? 'Move parts is off: this model is a single piece.' : 'Move parts is off: no model made of parts is showing.'); }
    refresh();
    if (restored) { A.moved(); A.status('Your moves on this model are back (' + restored + (restored === 1 ? ' part' : ' parts') + ', only on this device). Put all back undoes them.'); }
    return restored;
  };
  M.partsChanged = () => { cancelDrag(); if (sel >= 0 && !(parts()[sel] && parts()[sel].shown)) sel = -1; refresh(); };
  M.refresh = refresh;
  M.anyMoved = () => poses.some(moved);
  let still = false;
  M.helpers = show => { still = !show; M.frame(); };   // off while a still is taken (Freeze and draw)
  // every frame: the handles sit on the picked part, the same size on the screen at any zoom (none in the small window)
  let lift = '';
  function liftView() {
    if (!M.on && !lift) return;
    const cv = A.canvas, w = cv.clientWidth, h = cv.clientHeight;
    let up = 0;
    if (M.on && !bar.hidden && !A.small() && bar.offsetHeight && h) {
      const covered = cv.getBoundingClientRect().bottom - bar.getBoundingClientRect().top;
      if (covered > 0 && covered < 0.7 * h) up = Math.round(covered / 2);
    }
    const key = up ? w + 'x' + h + '+' + up : '';
    if (key === lift) return;
    lift = key;
    if (A.setLift) A.setLift(up);                                      // app.js adds it to its own offset (the strip and 3D toolbar above)
    else if (up) A.cam.setViewOffset(w, h, 0, up, w, h); else A.cam.clearViewOffset();
  }
  M.frame = () => {
    liftView();
    const show = M.on && sel >= 0 && !still && !A.small();
    giz.visible = show; boxH.visible = show;
    if (!show) return;
    const c = center(sel), h = A.canvas.clientHeight || 1;
    giz.position.copy(c);
    const wpp = 2 * A.cam.position.distanceTo(c) * Math.tan(THREE.MathUtils.degToRad(A.cam.fov / 2)) / h;
    giz.scale.setScalar(ARROW_PX * wpp);
    const v = viewDir();
    for (const g of giz.children) {
      if (g === ring) g.visible = Math.abs(v.dot(AX[axis])) > EDGE_ON;
      else g.visible = Math.abs(v.dot(AX[g.userData.axis])) < END_ON;
    }
    if (drag) boxH.setFromObject(parts()[sel].obj);
  };
  // for the checks: where things are, and where to press
  const screenOf = v => { const r = A.canvas.getBoundingClientRect(), p = v.clone().project(A.cam); return { x: r.left + (p.x + 1) / 2 * r.width, y: r.top + (1 - p.y) / 2 * r.height }; };
  M.debug = {
    state: () => ({ on: M.on, sel, selName: sel >= 0 ? parts()[sel].name : null, axis, stepMM, bar: !bar.hidden, gizmo: giz.visible, restored,
      moved: poses.map((p, i) => moved(p) ? { i, name: parts()[i].name, d: p.d.toArray().map(r2), turns: p.turns.map(t => [t.axis, t.deg]) } : null).filter(Boolean),
      readout: q('#mvread').textContent, list: movedList(), facing: facing(), lift, sig: sig ? sig.split('|').pop() : null }),
    // a point on a handle to press: 'x' | 'y' | 'z' (on the arrow, 80% out) or 'ring' (on the ring, half way between 2 arrows)
    handle: k => {
      if (sel < 0) return null; giz.updateMatrixWorld(true);
      const c = center(sel), L = giz.scale.x;
      const g = k === 'ring' ? ring : giz.children.find(o => o.userData.axis === k);
      if (!g || !g.visible) return null;             // put away: it points at you (an arrow) or is edge-on (the ring)
      if (k === 'ring') return screenOf(c.clone().addScaledVector(AX[RING_UW[axis][0]].clone().add(AX[RING_UW[axis][1]]).normalize(), 0.62 * L));   // between 2 arrows
      return screenOf(c.clone().addScaledVector(AX[k], 0.8 * L));
    },
    centerOf: i => screenOf(center(i)), worldPerPx: () => giz.scale.x / ARROW_PX,
    // is this part exactly where it started (its own place, turn and size)?
    atStart: name => { const i = parts().findIndex(x => x.name === name), p = poses[i], o = i >= 0 && parts()[i].obj;
      return !!o && (!p || (o.position.equals(p.pos) && o.quaternion.equals(p.quat) && o.scale.equals(p.scl))); },
  };
  return M;
}
