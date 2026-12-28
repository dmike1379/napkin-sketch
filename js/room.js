/* Napkin Sketch - room.js
   One shared sketch per room code, kept in the Firebase Realtime Database at napkin/rooms/<CODE>.
   Works with any object that looks like the Firebase "compat" database (the real one in the page, a fake one in tests).

   Who may do what is decided by the database rules (rules_full.json): only people on Mike's list, signed in with Google.

   Room layout (all small):
     owner    uid              who made the room (set once, never changed)
     mb/<uid> {n, at}          everyone who was ever here (users.js)
     h        {at, v}          last sign of life (any member writes it every 30 s)
     p/<id>   {n, at, u}       who is here (u = their uid) (each removes their own entry on disconnect); at = last sign of life
                               (rewritten every 30 s), so an entry older than PRESENCE_STALE is a dead session
     pen      <id>             who holds the pen (only they draw, erase, type, move)
     pn       name             the pen holder's name (so a rejoin with the same name gets the pen back when the
                               old session is gone or stale; a second live tab with that name never takes it)
     rq/<id>  {n, at, no}      "Request pen": name + time; no = 1 when the holder said "Not now".
                               Cleared when the pen changes hands; each requester's entry goes when they leave.
     d        number           thickness in mm
     s/<id>   {p:"x,y,...",t,c} strokes, whole sketch px (4 px = 1 mm); c = 'r' for a red (redline) stroke
     l/<id>   {x,y,z,w,t,c}    typed labels: position, size, text, color
     dm/<id>  {k,p,q,z,t,v}    dimensions on the hand sketch: k = h|v|a|r|d|g (horizontal, vertical, aligned, radius,
                               diameter, angle), p = "x,y,..." defining points, q = "x,y" where it sits, z = text size,
                               v = the typed value (text; missing = show the measured size, grey), u = 'in' when it was
                               typed with the in | mm toggle on inches (missing = mm)
     sh/<id>  {k,p,c,t}        basic shapes (hand sketch only): k = l|r|c (line, rectangle, circle), p = "x,y,x,y"
                               (line ends; opposite rectangle corners; circle center + a point on it), c = 'r' for red
     ho/<id>  {k,s,f,d,x,y,g,t} holes (the Hole tool, hand sketch only): k = t|c|w (tapped, clearance, dowel), s = size
                               ('M5', or '5' for a dowel), f = dowel fit p|s, d = depth text ('' = THRU), x,y = center,
                               g = group (identical holes placed in one go share one callout: "4X M5x0.8 THRU")
              Shapes have more kinds, and lines, labels, sizes and holes carry a color, a line font and a layer, packed into fields the rules
              already allow: see the top of sketch2d.js. A long shape (polyline, spline, notes) sits in s/<id>.
     bg       {src,x,y,s,w,h,sc,at}  background drawing (JPEG data URL, long side <= 1600 px, w x h picture px) placed at
                               x,y in sketch px; s = sketch px per picture px; sc = 1 once "Set scale" made it true to the grid
     raw      {j, by, at}      old rooms only: a raw 3D spec (JSON text). No longer written or shown (the raw spec is in each request)
     wait     {n, at, by, k}   "Claude is building...": set by every "Make it 3D" / Send / feature edit; k = 'ask' shows
                               "Claude is thinking..." instead. Cleared when the model or a chat reply is posted
     chat/<key> {who, text, at, uid, feature?, k?, options?, answers?}  the room's chat with Claude: questions and edits from the
                               property panel or the chat reply box (who = the sender's name, k = 'ask' | 'edit'; no feature
                               for a plain reply; answers = the chat key of the Claude message it answers) and Claude's
                               replies (who = 'Claude', from post_model.py; options = answer buttons, a list of short texts)
     reqn     number           how many "Make it 3D" requests so far
     req/<n>  {n,png,j,by,at,uid}  each request (uid = the signed-in sender, checked by the rules; never changed or deleted): 1:1 sketch picture + strokes/labels (JSON text)
              {n,type,j,by,at,uid} type 'edit' or 'ask' (from the feature property panel, or 'ask' from the chat reply box
                               with no feature): no picture; j = feature, changes, text, surface, answers, model name
     model    {...}            the model, written by post_model.py: a parts spec (shown blue) or
                               {name, note, units, mesh: {format: 'glb'|'stl', data: base64}}
     fz       {src,w,h,by,at}  "Freeze and draw": a still of the 3D view (data URL), shown in the sketch pane
     fs/<id>, fl/<id>          marks on that still (same format as s and l); removed with it
   Plus a tiny index at napkin/req/<CODE> = {n, at} so a watcher can see new requests without reading pictures.
   and napkin/last/<uid> = {at, r: "<CODE>/<n>", c: <chat key>}: the sender's stamp, written together with each request
   (the rules allow one every 3 s per person).
   The pen is a polite rule kept by the page; the database rules do not check it. */
(function (G) {
  'use strict';
  var N = G.NAPKIN = G.NAPKIN || (typeof require === 'function' ? require('./logic.js') : {});
  var ROOT = 'napkin/rooms/';
  N.REQ_JSON_MAX = 1000000;             // the rules' limit for the JSON text of a sketch request
  N.ASK_JSON_MAX = 20000;               // and of an edit or a question
  var BEAT_MS = 30000;
  // a presence entry not rewritten for this long is a dead session (hidden tabs beat at most once a minute)
  var PRESENCE_STALE = 150000;
  N.PRESENCE_STALE = PRESENCE_STALE;
  var sameName = function (a, b) { a = N.cleanName(a); b = N.cleanName(b); return !!a && !!b && a.toLowerCase() === b.toLowerCase(); };

  N.deviceId = function (store) {
    var id = null;
    try { id = store && store.getItem('napkin_device'); } catch (e) { /* ignore */ }
    if (!id) {
      id = 'd' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
      try { if (store) store.setItem('napkin_device', id); } catch (e) { /* ignore */ }
    }
    return id;
  };

  // opts: { mode: 'start' | 'join', code, me: {id, name}, TS (server time marker), onChange(kind), rnd }
  N.openRoom = function (db, opts) {
    var me = { id: opts.me.id, name: N.cleanName(opts.me.name), uid: String(opts.me.uid || opts.me.id) };
    if (!me.name) return Promise.reject(new Error('noname'));
    var TS = opts.TS !== undefined ? opts.TS : Date.now();
    var offset = 0, tries = 0;

    function serverNow() { return Date.now() + offset; }
    function claim() {
      var c = opts.code || N.makeCode(opts.rnd);
      if (!N.validCode(c)) return Promise.reject(new Error('badcode'));
      return db.ref(ROOT + c + '/h').once('value').then(function (sn) {
        // a code that has a room is never taken over: the old sketch stays
        if (sn.val()) {
          if (opts.code || ++tries > 10) throw new Error('taken');
          return claim();
        }
        return db.ref(ROOT + c).set({ owner: me.uid, h: { at: TS, v: 1 }, pen: me.id, pn: me.name, d: 10 }).then(function () { return c; });
      });
    }
    function find() {
      var c = N.cleanCode(opts.code);
      if (!N.validCode(c)) return Promise.reject(new Error('badcode'));
      return db.ref(ROOT + c + '/h').once('value').then(function (sn) {
        if (!sn.val()) throw new Error('noroom');
        return c;
      });
    }
    return db.ref('.info/serverTimeOffset').once('value')
      .then(function (sn) { offset = sn.val() || 0; }, function () { /* fine without it */ })
      .then(function () { return opts.mode === 'start' ? claim() : find(); })
      .then(function (code) { return attach(db, code, me, TS, opts.onChange || function () {}, serverNow); });
  };

  function attach(db, code, me, TS, onChange, serverNow) {
    var ref = db.ref(ROOT + code), listeners = [], beat = null, check = null;
    var loaded = { p: false, pen: false, pn: false }, joined = false, reclaiming = false;
    var R = {
      code: code, me: me, strokes: {}, labels: {}, people: {}, pen: null, penHolderName: null, depth: 10,
      dims: {}, holes: {}, shapes: {}, raw: null, model: null, wait: null, bg: null, chat: {}, requests: {}, fStrokes: {}, fLabels: {}, frozen: null, modelSeen: false, rawSeen: false, closed: false, online: true
    };
    function on(path, type, fn) {
      var r = ref.child(path);
      var h = function (sn) { if (!R.closed) fn(sn); };
      r.on(type, h);
      listeners.push(function () { r.off(type, h); });
    }
    // raw[path][id] = the record exactly as stored, so Undo and Redo put back every field (same id, same t).
    // Every change goes through R.commit, which remembers what each record was before and after: that is one step for Undo, whatever
    // the tool did (draw, move, trim, erase, mirror, Clear, Start over...). done = steps to undo, redo = what Undo took, newest last.
    // A new change empties redo, and so does losing the pen. The page hears onChange('redo') and, after each change, onChange('op', step).
    var raw = {}, one = { bg: null }, redo = [], done = [], grp = null, where = {}, UNDO_MAX = 300;
    function fresh() { if (redo.length) { redo = []; onChange('redo'); } }
    function copy(x) { return x === undefined || x === null ? null : JSON.parse(JSON.stringify(x)); }
    function now(path) { var i = path.indexOf('/'), r = i < 0 ? one[path] : raw[path.slice(0, i)][path.slice(i + 1)]; return r === undefined ? null : r; }
    // the same record? (a server time, "at", is not compared)
    function same(a, b) {
      if (a === b) return true;
      if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return (a === undefined ? null : a) === (b === undefined ? null : b);
      var k; for (k in a) if (k !== 'at' && !same(a[k], b[k])) return false;
      for (k in b) if (k !== 'at' && !(k in a)) return false;
      return true;
    }
    var inTail = function (v) { return !!v && typeof v.p === 'string' && /\|(.*;)?k=/.test(v.p); };   // a long shape kept among the lines (sketch2d.js)
    function keyed(path, store, conv, kind) {
      var rw = raw[path] = {};
      var put = function (sn) {
        var x = sn.val(), id = sn.key, long = path === 's' && inTail(x), v = long ? N.shapeOk(x) : conv(x);
        if (long || path === 'sh') { if (v) { delete R.strokes[id]; R.shapes[id] = v; where[id] = path; rw[id] = copy(x); } else gone(id); return onChange('shapes', id); }
        if (v) { store[id] = v; rw[id] = copy(x); } else gone(id);
        onChange(kind, id);
      };
      function gone(id) { delete rw[id]; if (where[id] === path) { delete R.shapes[id]; delete where[id]; return 'shapes'; } if (path !== 'sh') delete store[id]; return kind; }
      on(path, 'child_added', put);
      on(path, 'child_changed', put);
      on(path, 'child_removed', function (sn) { onChange(gone(sn.key), sn.key); });
    }
    function convStroke(v) {
      if (!v || typeof v.p !== 'string' || inTail(v)) return null;
      var pts = N.unpackPts(v.p), m = N.metaRead(v.p), o;
      if (pts.length < 2) return null;
      o = { pts: pts, t: +v.t || 0, c: v.c === 'r' ? 'r' : N.inkOk(m.c) };
      if (N.fontOk(m.f)) o.f = m.f;
      if (+m.L > 0) o.L = +m.L;
      return o;
    }
    // a freehand line -> its record; look = {c, f, L}
    function strokeRec(pts, look, t) {
      var o = { p: N.packPts(pts), t: t || Date.now() }, c = N.inkOk(look && look.c), m = N.packP([], { c: c === 'k' || c === 'r' ? '' : c, f: N.fontOk(look && look.f), L: look && look.L });
      if (m) o.p += ',' + m;
      if (c === 'r') o.c = 'r';
      return o;
    }
    function convLabel(v) {
      if (!v || typeof v.w !== 'string' || !v.w) return null;
      var z = N.fracRead(+v.z || 24), o = { x: +v.x || 0, y: +v.y || 0, size: Math.max(4, z.n), text: String(v.w).slice(0, 40), t: +v.t || 0, c: v.c === 'r' ? 'r' : z.c };
      if (z.L) o.L = z.L;
      return o;
    }
    function convDim(v) {
      if (!v || typeof v.p !== 'string' || typeof v.q !== 'string' || !N.DIM_NPTS[v.k]) return null;
      var p = N.unpackPts(v.p), q = N.unpackPts(v.q), L = +N.metaRead(v.q).L;
      if (p.length !== N.DIM_NPTS[v.k] || q.length !== 1) return null;
      var o = { k: v.k, p: p, q: q[0], z: Math.max(4, +v.z || 20), t: +v.t || 0, v: typeof v.v === 'string' ? v.v.slice(0, 20) : '', u: v.u === 'in' ? 'in' : 'mm' };
      if (L > 0) o.L = L;
      return o;
    }
    function convHole(v) { var f = v ? N.fracRead(+v.x) : null, o = v ? N.holeOk(Object.assign({}, v, { x: f.n })) : null, L = o ? f.L : 0; if (L) o.L = L; return o; }
    // the other way round: what the page works with -> a whole record (for copies and edits of many things at once)
    R.recOf = {
      s: function (o) { return strokeRec(N.thin(o.pts), o, o.t); },
      l: function (o) { var r = { x: Math.round(o.x), y: Math.round(o.y), z: N.fracPack(Math.max(4, o.size), o.L, o.c === 'r' ? 'k' : o.c), w: String(o.text).slice(0, 40), t: o.t || Date.now() }; if (o.c === 'r') r.c = 'r'; return r; },
      dm: function (o) { var r = { k: o.k, p: N.packP(o.p, null, 2), q: N.packP([o.q], { L: o.L }, 2), z: Math.max(4, Math.round(+o.z || 20)), t: o.t || Date.now() }; if (o.v) r.v = o.v; if (o.v && o.u === 'in') r.u = 'in'; return r; },
      ho: function (o) { var h = N.holeOk(o), r = { k: h.k, s: h.s, x: N.fracPack(h.x, o.L), y: h.y, g: h.g, t: h.t || Date.now() }; if (h.f) r.f = h.f; if (h.d) r.d = h.d; return r; }
    };
    keyed('dm', R.dims, convDim, 'dims');
    keyed('ho', R.holes, convHole, 'holes');
    keyed('sh', R.shapes, function (v) { return N.shapeOk(v); }, 'shapes');
    keyed('s', R.strokes, convStroke, 'strokes');
    keyed('l', R.labels, convLabel, 'labels');
    // the frozen 3D still and the marks on it (a separate layer: the hand sketch is never touched)
    keyed('fs', R.fStrokes, convStroke, 'strokes');
    keyed('fl', R.fLabels, convLabel, 'labels');
    on('fz', 'value', function (sn) {
      var v = sn.val();
      R.frozen = v && typeof v.src === 'string' && +v.w > 0 && +v.h > 0 ? { src: v.src, w: +v.w, h: +v.h, by: v.by || '', at: v.at || 0 } : null;
      onChange('frozen');
    });
    on('p', 'value', function (sn) {
      var v = sn.val() || {}, out = {};
      for (var k in v) if (v[k] && typeof v[k] === 'object') out[k] = { n: N.cleanName(v[k].n) || '?', at: +v[k].at || 0 };
      R.people = out; loaded.p = true; onChange('people'); checkReclaim();
    });
    on('owner', 'value', function (sn) { var v = sn.val(); R.owner = typeof v === 'string' ? v : null; });   // who made the room (N-109 watch-me)
    on('bg', 'value', function (sn) {
      var v = sn.val(); one.bg = v;
      R.bg = v && typeof v.src === 'string' && +v.s > 0
        ? { src: v.src, x: +v.x || 0, y: +v.y || 0, s: +v.s, w: +v.w || 0, h: +v.h || 0, sc: !!v.sc, at: v.at || 0 } : null;
      onChange('bg');
    });
    on('rq', 'value', function (sn) {
      var v = sn.val() || {}, out = {};
      for (var k in v) if (v[k] && typeof v[k] === 'object') out[k] = { n: N.cleanName(v[k].n) || '?', at: +v[k].at || 0, no: !!v[k].no };
      R.requests = out; onChange('requests');
    });
    on('pen', 'value', function (sn) { R.pen = sn.val() || null; loaded.pen = true; if (R.pen !== me.id) fresh(); onChange('pen'); checkReclaim(); });
    on('pn', 'value', function (sn) { R.penHolderName = N.cleanName(sn.val()) || null; loaded.pn = true; checkReclaim(); });
    on('d', 'value', function (sn) { var d = +sn.val(); if (d > 0) { R.depth = d; onChange('depth'); } });
    on('raw', 'value', function (sn) {
      var v = sn.val(); R.raw = v && v.j ? { spec: N.normalizeSpec(v.j), by: v.by || '', at: v.at || 0 } : null;
      var first = !R.rawSeen; R.rawSeen = true; onChange('raw', first);
    });
    on('wait', 'value', function (sn) {
      var v = sn.val();
      R.wait = v && +v.n > 0 ? { n: +v.n, at: +v.at || 0, by: N.cleanName(v.by) || '', k: v.k === 'ask' || v.k === 'edit' ? v.k : 'build' } : null;
      onChange('wait');
    });
    keyed('chat', R.chat, function (v) {
      if (!v || typeof v.text !== 'string' || !v.text) return null;
      var c = { who: String(v.who || '?').slice(0, 30), text: v.text.slice(0, 2000), at: +v.at || 0,
        feature: typeof v.feature === 'string' && v.feature ? v.feature.slice(0, 12) : null, k: v.k === 'ask' || v.k === 'edit' ? v.k : null };
      var opts = N.cleanOptions(v.options);
      if (opts.length) c.options = opts;
      if (typeof v.answers === 'string' && v.answers) c.answers = v.answers.slice(0, 40);
      return c;
    }, 'chat');
    on('model', 'value', function (sn) {
      R.model = N.normalizeModel(sn.val());
      var first = !R.modelSeen; R.modelSeen = true; onChange('model', first);
    });

    // being here: my entry goes away by itself if my connection drops; put it back when it returns
    var pRef = ref.child('p/' + me.id), mine = { n: me.name, at: TS, u: me.uid };
    function hello() {
      pRef.onDisconnect().remove();
      return pRef.set(mine);
    }
    function refused(e) { if (!R.closed && /permission|denied/i.test(String(e && (e.code || e.message) || e))) onChange('denied'); }
    var conn = db.ref('.info/connected'), wasOn = false;
    var onConn = function (sn) {
      if (R.closed) return;
      if (sn.val() === true) { if (wasOn) hello(); wasOn = true; R.online = true; onChange('status'); }
      else if (wasOn) { R.online = false; onChange('status'); }
    };
    conn.on('value', onConn);
    listeners.push(function () { conn.off('value', onConn); });
    // a sign of life for the room (h) and for me (my whole presence entry, so a removed entry comes back whole)
    beat = setInterval(function () { if (!R.closed) { Promise.resolve(ref.child('h/at').set(TS)).catch(refused); Promise.resolve(pRef.set(mine)).catch(refused); } }, BEAT_MS);
    if (beat && beat.unref) beat.unref();
    // a dead pen holder's entry turns stale without any database event: look again now and then
    check = setInterval(checkReclaim, 15000);
    if (check && check.unref) check.unref();

    // ---------- "Rejoin pen": the pen comes back to someone who rejoins under the pen holder's name ----------
    // Only when the old session's presence is gone, or not rewritten for PRESENCE_STALE (a dead phone or closed tab
    // whose entry the server has not removed yet). A second live tab with the same name never takes it.
    R.reclaimable = function () {
      if (R.closed || !joined || !loaded.p || !loaded.pen || !loaded.pn) return false;
      if (!R.pen || R.pen === me.id) return false;
      var old = R.people[R.pen];
      var name = R.penHolderName || (old && old.n);
      if (!sameName(name, me.name)) return false;
      return !old || serverNow() - old.at > PRESENCE_STALE;
    };
    R.reclaimPen = function () {
      if (reclaiming || !R.reclaimable()) return Promise.resolve(false);
      reclaiming = true;
      var dead = R.pen;
      return ref.child('pen').transaction(function (cur) {
        if (cur !== dead) return;            // the pen moved meanwhile: leave it
        return me.id;
      }).then(function (r) {
        if (!(r && r.committed)) return false;
        var u = { pn: me.name, rq: null };
        if (R.people[dead]) u['p/' + dead] = null;   // the stale entry of the old session goes from the list
        R.reclaimed = true;
        return Promise.resolve(ref.update(u)).then(function () { onChange('reclaimed'); return true; });
      }).then(function (ok) { reclaiming = false; return ok; }, function () { reclaiming = false; return false; });
    };
    function checkReclaim() { if (R.reclaimable && R.reclaimable()) R.reclaimPen(); }

    // ---------- what the page asks for ----------
    R.serverNow = serverNow;
    R.canDraw = function () { return !R.closed && R.pen === me.id; };
    R.penName = function () { return R.pen && R.people[R.pen] ? R.people[R.pen].n : null; };
    R.canTakePen = function () { return !R.closed && R.pen !== me.id && !(R.pen && R.people[R.pen]); };
    R.list = function (store) {
      return Object.keys(store).map(function (id) { var o = store[id], c = { id: id }; for (var k in o) c[k] = o[k]; return c; })
        .sort(function (a, b) { return (a.t - b.t) || (a.id < b.id ? -1 : 1); });
    };
    // layer: 's' = the hand sketch (default), 'f' = marks on the frozen 3D still
    function SP(layer) { return layer === 'f' ? 'fs' : 's'; }
    function LP(layer) { return layer === 'f' ? 'fl' : 'l'; }
    function SS(layer) { return layer === 'f' ? R.fStrokes : R.strokes; }
    function LS(layer) { return layer === 'f' ? R.fLabels : R.labels; }
    R.strokeList = function (layer) { return R.list(SS(layer)); };
    R.labelList = function (layer) { return R.list(LS(layer)); };
    // dimensions live on the hand sketch only (not on a frozen still)
    R.dimList = function () { return R.list(R.dims); };

    function guard() { if (!R.canDraw()) throw new Error('nopen'); }
    function key(path) { return ref.child(path).push().key; }
    R.newKey = key;
    var LAY = function (layer) { return layer === 'f' ? 'f' : 's'; };
    function send(u) { var p = Promise.resolve(ref.update(u)); p.catch(refused); return p; }
    // ---------- the one way anything on the sketch changes ----------
    // map = {'s/<id>': whole record or null, 'sh/<id>': ..., bg: ...}; label = what the history calls it; write = the database update when it is not map.
    // Nothing really different: nothing is written, and Redo stays. Marks of a relation go with the shape they name.
    R.commit = function (label, map, layer, write) {
      guard();
      var before = {}, after = {}, n = 0, dead = {}, k;
      for (k in map) if (map[k] === null && /^sh?\//.test(k)) { var id = k.slice(k.indexOf('/') + 1); if (!map['s/' + id] && !map['sh/' + id]) dead[id] = 1; }
      for (var rid in R.shapes) { var x = R.shapes[rid]; if (x.k === 'R' && (dead[x.a] || dead[x.b]) && !((where[rid] + '/' + rid) in map)) map[where[rid] + '/' + rid] = null; }
      for (k in map) { var b = now(k); if (same(b, map[k])) continue; before[k] = b; after[k] = map[k]; n++; }
      if (!n && !write) return 0;
      fresh();
      if (n) {
        if (grp) { for (k in after) { if (!(k in grp.before)) grp.before[k] = before[k]; grp.after[k] = after[k]; } }
        else push({ label: label, layer: LAY(layer), before: before, after: after, at: Date.now() });
      }
      R.sent = send(write || after);
      if (n && !grp) onChange('op', done[done.length - 1]);
      return n || 1;
    };
    function push(op) { done.push(op); if (done.length > UNDO_MAX) done.shift(); }
    // several changes, one step for Undo
    R.group = function (label, fn, layer) {
      guard(); if (grp) return fn();
      grp = { label: label, layer: LAY(layer), before: {}, after: {}, at: Date.now() };
      var g = grp, out; try { out = fn(); } finally { grp = null; }
      for (var k in g.after) if (same(g.before[k], g.after[k])) { delete g.before[k]; delete g.after[k]; }
      if (Object.keys(g.after).length) { push(g); onChange('op', g); }
      return out;
    };
    // the shapes: list = new ones (no id) and changed ones (with their id); del = ids that go. -> the ids, in order
    R.putShapes = function (list, del, label) {
      guard();
      var map = {}, ids = [], T = Date.now();
      (del || []).forEach(function (id) { if (where[id]) map[where[id] + '/' + id] = null; });
      (list || []).forEach(function (sh, i) {
        var o = N.shapeOk(sh); if (!o) return;
        var old = sh.id && R.shapes[sh.id], id = old ? sh.id : key('sh');
        o.t = old ? old.t : T + i / 1000;
        var r = N.shapeRec(o);
        if (old && where[id] !== r.path) map[where[id] + '/' + id] = null;
        map[r.path + '/' + id] = r.rec; ids.push(id);
      });
      if (Object.keys(map).length) R.commit(label || 'Shapes', map);
      return ids;
    };
    R.shapePath = function (id) { return where[id] ? where[id] + '/' + id : null; };
    R.addStroke = function (pts, color, layer, look) {
      guard();
      pts = N.thin(pts);
      if (pts.length < 3) return null;
      var k = key(SP(layer)), m = {};
      m[SP(layer) + '/' + k] = strokeRec(pts, Object.assign({ c: color }, look || {}));
      R.commit('Pen line', m, layer);
      return k;
    };
    // one record with some fields changed (null = the field goes)
    function change(label, path, fields, layer) {
      var r = copy(now(path)), m = {}; if (!r) return;
      for (var k in fields) if (fields[k] === null) delete r[k]; else r[k] = fields[k];
      m[path] = r; if (R.commit(label, m, layer)) return R.sent;
    }
    var tail = function (p) { var i = String(p || '').indexOf(',|'); return i < 0 ? '' : p.slice(i); };
    R.moveStroke = function (id, pts, layer) { guard(); if (SS(layer)[id]) return change('Move', SP(layer) + '/' + id, { p: N.packPts(pts) + tail(now(SP(layer) + '/' + id).p) }, layer); };
    R.addLabel = function (text, x, y, size, color, layer, look) {
      guard();
      text = String(text || '').slice(0, 40);
      if (!text.trim()) return null;
      var k = key(LP(layer)), m = {};
      m[LP(layer) + '/' + k] = R.recOf.l({ x: x, y: y, size: size, text: text, c: N.inkOk(color), L: look && look.L });
      R.commit('Text', m, layer);
      return k;
    };
    // tap a label to change its text; empty text removes it
    R.setLabelText = function (id, text, layer) {
      guard();
      if (!LS(layer)[id]) return null;
      text = String(text || '').slice(0, 40);
      if (text.trim()) return change('Change text', LP(layer) + '/' + id, { w: text }, layer);
      var m = {}; m[LP(layer) + '/' + id] = null; R.commit('Remove text', m, layer); return R.sent;
    };
    // "Hole": add one (h = {k, s, f, d, x, y, g}); move it; change a whole group's kind/size/fit/depth
    R.holeList = function () { return R.list(R.holes); };
    R.addHole = function (h) {
      guard();
      var o = N.holeOk(Object.assign({}, h, { t: Date.now() }));
      if (!o) return null;
      if (h.L) o.L = h.L;
      var k = key('ho'), m = {}; m['ho/' + k] = R.recOf.ho(o);
      R.commit('Hole', m);
      return k;
    };
    R.moveHole = function (id, x, y) { guard(); if (R.holes[id]) return change('Move hole', 'ho/' + id, { x: N.fracPack(x, R.holes[id].L), y: N.fine(y) }); };
    R.setHoleGroup = function (g, h) {
      guard();
      var m = {}, n = 0;
      Object.keys(R.holes).forEach(function (id) {
        var o = R.holes[id];
        if (o.g !== g) return;
        var c = N.holeOk({ k: h.k, s: h.s, f: h.f, d: h.d, x: o.x, y: o.y, g: g, t: o.t });
        if (!c) return;
        c.L = o.L; m['ho/' + id] = R.recOf.ho(c); n++;
      });
      if (n) R.commit('Change holes', m);
      return n;
    };
    // shapes (N-66 and sketch2d.js): add one (sh = {k, p, c, ...}); move it (its points)
    R.shapeList = function () { return R.list(R.shapes); };
    R.addShape = function (sh) {
      guard();
      var o = N.shapeOk(sh);
      return o ? R.putShapes([o], null, N.GEO_NAME[o.k] || (o.k === 'R' ? 'Relation' : 'Layer'))[0] : null;
    };
    R.moveShape = function (id, p) { guard(); if (R.shapes[id]) { R.putShapes([Object.assign({}, R.shapes[id], { id: id, p: p })], null, 'Move'); return R.sent; } };
    R.moveLabel = function (id, x, y, layer) { guard(); if (LS(layer)[id]) return change('Move text', LP(layer) + '/' + id, { x: Math.round(x), y: Math.round(y) }, layer); };
    // "Dim": add one (d = {k, p, q, z, v}); move it (its q); set or clear its typed value
    R.addDim = function (d) {
      guard();
      if (!N.DIM_NPTS[d.k] || !d.p || d.p.length !== N.DIM_NPTS[d.k] || !d.q) return null;
      var k = key('dm'), m = {}, o = { k: d.k, p: N.packP(d.p, null, 2), q: N.packP([d.q], { L: d.L }, 2), z: Math.max(4, Math.round(+d.z || 20)), t: Date.now() };
      var v = String(d.v || '').trim().slice(0, 20);
      if (v) o.v = v;
      m['dm/' + k] = o; R.commit('Dimension', m);
      return k;
    };
    R.moveDim = function (id, q) { guard(); if (R.dims[id]) return change('Move dimension', 'dm/' + id, { q: N.packP([q], { L: R.dims[id].L }, 2) }); };
    // unit: the in | mm toggle when it was typed ('in' is kept as u; mm is the default)
    R.setDimValue = function (id, text, unit) {
      guard();
      if (!R.dims[id]) return;
      var v = String(text || '').trim().slice(0, 20);
      return change('Dimension value', 'dm/' + id, { v: v || null, u: v && unit === 'in' && R.dims[id].k !== 'g' ? 'in' : null });
    };
    // dIds: dimensions to remove (hand sketch only)
    R.erase = function (sIds, lIds, layer, dIds, hIds, shIds, label) {
      guard();
      var u = {}, n = 0;
      if (layer !== 'f') (shIds || []).forEach(function (id) { if (R.shapes[id]) { u[where[id] + '/' + id] = null; n++; } });
      if (layer !== 'f') (dIds || []).forEach(function (id) { if (R.dims[id]) { u['dm/' + id] = null; n++; } });
      if (layer !== 'f') (hIds || []).forEach(function (id) { if (R.holes[id]) { u['ho/' + id] = null; n++; } });
      (sIds || []).forEach(function (id) { if (SS(layer)[id]) { u[SP(layer) + '/' + id] = null; n++; } });
      (lIds || []).forEach(function (id) { if (LS(layer)[id]) { u[LP(layer) + '/' + id] = null; n++; } });
      if (n) R.commit(label || 'Erase', u, layer);
      return n;
    };
    // the eraser took part of some lines: each line (or shape, which becomes plain lines) is replaced by the pieces left
    // cut = { s: {id: [pts, ...]}, sh: {id: [pts, ...]} }; one write, and the pieces keep the line's time, color, font and layer
    R.cut = function (cut, layer, label) {
      guard();
      var u = {}, n = 0;
      function swap(o, path, list) {
        if (!o) return;
        u[path] = null; n++;
        list.forEach(function (pts) { pts = N.thin(pts); if (pts.length > 1) u[SP(layer) + '/' + key(SP(layer))] = strokeRec(pts, o, o.t); });
      }
      Object.keys(cut.s || {}).forEach(function (id) { swap(SS(layer)[id], SP(layer) + '/' + id, cut.s[id]); });
      if (layer !== 'f') Object.keys(cut.sh || {}).forEach(function (id) { swap(R.shapes[id], where[id] + '/' + id, cut.sh[id]); });
      if (n) R.commit(label || 'Rub out', u, layer);
      return n;
    };
    // ---------- Undo and Redo: every tool, in order ----------
    // A step is taken back only where the record still is what the step left (someone else may have changed it since).
    function step(op, from, to) { var u = {}, n = 0; for (var k in from) if (same(now(k), from[k])) { u[k] = to[k]; n++; } return n ? u : null; }
    R.undo = function (layer) {
      guard();
      layer = LAY(layer);
      for (var i = done.length - 1; i >= 0; i--) {
        if (done[i].layer !== layer) continue;
        var op = done.splice(i, 1)[0], u = step(op, op.after, op.before);
        if (!u) continue;
        redo.push(op); send(u); onChange('redo'); onChange('op', { label: 'Undo: ' + op.label, layer: layer, undo: true });
        return true;
      }
      // nothing of this visit left: the newest thing on the sheet goes, as before
      var all = R.strokeList(layer).map(function (s) { return [SP(layer) + '/', s]; }).concat(R.labelList(layer).map(function (l) { return [LP(layer) + '/', l]; }));
      if (layer !== 'f') all = all.concat(R.dimList().map(function (d) { return ['dm/', d]; })).concat(R.holeList().map(function (h) { return ['ho/', h]; }))
        .concat(R.shapeList().filter(N.isDrawn).map(function (x) { return [where[x.id] + '/', x]; }));
      if (!all.length) return false;
      all.sort(function (a, b) { return (a[1].t - b[1].t) || (a[1].id < b[1].id ? -1 : 1); });
      var last = all[all.length - 1], path = last[0] + last[1].id, b = {}, a = {}, lid = last[1].id;
      b[path] = now(path); a[path] = null;
      R.shapeList().forEach(function (x) { if (x.k === 'R' && (x.a === lid || x.b === lid)) { var q = where[x.id] + '/' + x.id; b[q] = now(q); a[q] = null; } });
      redo.push({ label: 'Remove the newest', layer: layer, before: b, after: a, at: Date.now(), flip: true });
      send(a); onChange('redo'); onChange('op', { label: 'Undo: the newest line', layer: layer, undo: true });
      return true;
    };
    // Redo: put back the last thing Undo took (same id, same time, so it sorts where it was and Undo can take it again)
    R.canRedo = function (layer) { var top = redo[redo.length - 1]; return !!top && R.canDraw() && top.layer === LAY(layer); };
    R.redo = function (layer) {
      guard();
      if (!R.canRedo(layer)) return false;
      var op = redo.pop(), u = op.flip ? step(op, op.after, op.before) : step(op, op.before, op.after);
      if (!op.flip) push(op);
      onChange('redo');
      if (u) { send(u); onChange('op', { label: 'Redo: ' + op.label, layer: op.layer, undo: true }); }
      return true;
    };
    R.steps = function () { return done.length; };
    R.canUndo = function (layer) { return R.canDraw() && (done.some(function (o) { return o.layer === LAY(layer); }) || R.strokeList(layer).length + R.labelList(layer).length > 0 || (layer !== 'f' && R.dimList().length + R.holeList().length + R.shapeList().length > 0)); };
    // ---------- the history list: the whole sketch as it is now, read it, and put one back ----------
    var SKETCH = ['s', 'l', 'dm', 'ho', 'sh'];
    R.dataNow = function () { var o = {}; SKETCH.forEach(function (p) { if (Object.keys(raw[p]).length) o[p] = copy(raw[p]); }); return o; };
    R.readData = function (d) {
      var o = { S: [], L: [], D: [], H: [], SH: [] }, put = function (p, conv, to) { for (var id in (d && d[p]) || {}) { var x = d[p][id], long = p === 's' && inTail(x), v = long ? N.shapeOk(x) : conv(x); if (v) { v.id = id; (long ? o.SH : to).push(v); } } };
      put('s', convStroke, o.S); put('l', convLabel, o.L); put('dm', convDim, o.D); put('ho', convHole, o.H); put('sh', N.shapeOk, o.SH);
      return o;
    };
    function wipe(paths) { var m = {}; paths.forEach(function (p) { for (var id in raw[p]) m[p + '/' + id] = null; }); return m; }
    R.restore = function (d, label) {
      guard();
      var m = wipe(SKETCH);
      SKETCH.forEach(function (p) { for (var id in (d && d[p]) || {}) m[p + '/' + id] = copy(d[p][id]); });
      return R.commit(label || 'Restore', m);
    };
    // layers stay when the sketch is cleared (they hold no lines); Start over takes them too
    R.clear = function (layer) {
      guard();
      var m = wipe(layer === 'f' ? ['fs', 'fl'] : SKETCH);
      if (layer !== 'f') R.shapeList().forEach(function (x) { if (x.k === 'Y') delete m[where[x.id] + '/' + x.id]; });
      return R.commit('Clear', m, layer) ? R.sent : Promise.resolve();
    };
    // N-109 Undo in the notice after Clear or Start over, for the person who did it: what it is about to wipe (wipeSnap,
    // taken just before), then unwipe puts back what is gone, as one step for Undo. What was drawn since stays. Start over
    // also brings back the background and the still with its marks; the model comes back by a request to Claude's PC
    // (app.js), and the chat cannot come back (the rules let a page add only its own new lines).
    // which still: its picture and size (not its time, which on the device that froze it is a guess until the server's comes)
    function stillId(z) { return String(z.src) + '|' + Math.round(+z.w || 0) + '|' + Math.round(+z.h || 0); }
    R.wipeSnap = function (kind, layer) {
      var f = kind === 'clear' && layer === 'f', paths = f ? ['fs', 'fl'] : kind === 'startover' ? SKETCH.concat(['fs', 'fl']) : SKETCH;
      var o = { kind: kind, layer: f ? 'f' : 's', rec: {}, bg: null, fz: null, fzId: f && R.frozen ? stillId(R.frozen) : null };
      paths.forEach(function (p) { for (var id in raw[p]) o.rec[p + '/' + id] = copy(raw[p][id]); });
      if (kind === 'clear' && !f) R.shapeList().forEach(function (x) { if (x.k === 'Y') delete o.rec[where[x.id] + '/' + x.id]; });   // Clear leaves layers
      if (kind === 'startover') { o.bg = copy(one.bg); o.fz = R.frozen ? { src: R.frozen.src, w: R.frozen.w, h: R.frozen.h } : null; }
      return o;
    };
    R.unwipe = function (snap) {
      guard();
      var m = {}, w = null, k;
      if (snap.layer === 'f' && !(R.frozen && stillId(R.frozen) === snap.fzId)) throw new Error('nostill');   // marks only onto the still they were on
      var still = snap.kind === 'startover' && snap.fz && !R.frozen;     // the still and its marks come back together, or not at all
      for (k in snap.rec) {
        if (now(k) !== null) continue;
        if (/^f[sl]\//.test(k) && snap.kind === 'startover') { if (still) (w = w || {})[k] = copy(snap.rec[k]); continue; }
        m[k] = copy(snap.rec[k]);
      }
      if (snap.kind === 'startover' && snap.bg && !one.bg) m.bg = copy(snap.bg);
      if (still) { w = w || {}; w.fz = { src: snap.fz.src, w: Math.round(snap.fz.w), h: Math.round(snap.fz.h), by: me.name, at: TS }; }
      var label = snap.kind === 'clear' ? 'Undo clear' : 'Undo start over';
      if (!w) return R.commit(label, m, snap.layer) ? R.sent : Promise.resolve();
      R.commit(label, m, snap.layer, Object.assign({}, m, w));
      return R.sent;
    };
    // what a wipe really took: a kid's Clear leaves the ideas she cannot see, so those are not offered back
    R.wipeTrim = function (snap) { for (var k in snap.rec) if (now(k) !== null) delete snap.rec[k]; return snap; };
    // "Freeze and draw": a still of the 3D view becomes a temporary sheet for marks; Close removes it and its marks
    R.freeze = function (src, w, h) { guard(); fresh(); return ref.update({ fz: { src: src, w: Math.round(w), h: Math.round(h), by: me.name, at: TS }, fs: null, fl: null }); };
    R.unfreeze = function () { guard(); fresh(); return ref.update({ fz: null, fs: null, fl: null }); };
    // "Start over": the whole room back to blank for everyone (sketch, still and marks, background, gray shape, model).
    // People, the pen, thickness and the request history for the home PC stay.
    R.startOver = function () { guard(); fresh(); var m = wipe(SKETCH); m.bg = null; R.commit('Start over', m, 's', { s: null, l: null, dm: null, ho: null, sh: null, fz: null, fs: null, fl: null, bg: null, raw: null, model: null, wait: null, chat: null }); return R.sent; };
    // background layer (not erasable): set, rescale/move, remove
    // w, h = picture size in its own px; sc = 1 once "Set scale" made it true to the grid
    R.setBg = function (bg) {
      guard();
      if (typeof bg.src !== 'string' || bg.src.length >= N.BG_MAX_CHARS) throw new Error('toobig');
      return bgTo('Background', { src: bg.src, x: Math.round(bg.x || 0), y: Math.round(bg.y || 0), s: +bg.s || 1,
        w: Math.round(+bg.w || 0), h: Math.round(+bg.h || 0), at: TS });
    };
    function bgTo(label, v) { R.commit(label, { bg: v }); return R.sent; }
    R.placeBg = function (x, y, s, scaled) {
      guard();
      if (!R.bg) return;
      var u = { x: Math.round(x), y: Math.round(y), s: +s };
      if (scaled) u.sc = 1;
      return bgTo('Set scale', Object.assign({}, one.bg, u));
    };
    R.clearBg = function () { guard(); return bgTo('Remove background', null); };
    R.setDepth = function (d) { guard(); d = Math.round(+d * 1000) / 1000; if (d > 0) return ref.child('d').set(d); };
    // passing the pen clears every pen request (they were asks of the old holder)
    R.passPen = function (id) { guard(); if (!R.people[id] || id === me.id) throw new Error('nobody'); return ref.update({ pen: id, pn: R.people[id].n, rq: null }); };
    // "Request pen": anyone without the pen asks the holder; the entry goes away by itself if they drop out
    var rqRef = ref.child('rq/' + me.id);
    R.requestPen = function () {
      if (R.closed || R.pen === me.id) return Promise.resolve(false);
      rqRef.onDisconnect().remove();
      return Promise.resolve(rqRef.set({ n: me.name, at: TS })).then(function () { return true; });
    };
    // my own request: null, {waiting}, or {no: true} after "Not now"
    R.myRequest = function () { return R.pen !== me.id && R.requests[me.id] || null; };
    R.dropRequest = function () { rqRef.onDisconnect().cancel(); return rqRef.remove(); };
    // the queue the pen holder sees: people still here, not yet answered, oldest first
    R.penRequests = function () {
      return Object.keys(R.requests).filter(function (id) { var q = R.requests[id]; return !q.no && id !== R.pen && R.people[id]; })
        .map(function (id) { return { id: id, n: R.people[id].n || R.requests[id].n, at: R.requests[id].at }; })
        .sort(function (a, b) { return (a.at - b.at) || (a.id < b.id ? -1 : 1); });
    };
    R.answerRequest = function (id, yes) {
      guard();
      if (yes) return R.passPen(id);
      if (R.requests[id]) return ref.child('rq/' + id + '/no').set(1);
    };
    R.takePen = function () {
      if (!R.canTakePen()) return Promise.resolve(false);
      var people = R.people;
      return ref.child('pen').transaction(function (cur) {
        if (cur && cur !== me.id && people[cur]) return;   // someone here has it: leave it
        return me.id;
      }).then(function (r) {
        if (!(r && r.committed)) return false;
        return Promise.resolve(ref.update({ rq: null, pn: me.name })).then(function () { return true; });
      });
    };
    // one write for a whole request: the request, the wait marker, the chat line (if any), the watcher's index and my stamp.
    // All of it lands or none of it (the rules refuse a second request within 3 s).
    function post(n, rec, wait, line) {
      var u = {}, room = 'rooms/' + code + '/', stamp = { at: TS, r: code + '/' + n };
      if (line) { stamp.c = ref.child('chat').push().key; u[room + 'chat/' + stamp.c] = line; }
      u[room + 'req/' + n] = rec; if (wait) u[room + 'wait'] = wait; u['req/' + code] = { n: n, at: TS }; u['last/' + me.uid] = stamp;
      return Promise.resolve(db.ref('napkin').update(u)).then(function () { return n; });
    }
    // "Make it 3D": a request the home PC can pick up, and "Claude is building..." for everyone (wait)
    // req.type: 'sketch' (default) or 'markup' (marks on a frozen 3D still, or with over = 'drawing' marks on a
    // background drawing; either way the raw gray shape is left alone)
    R.makeIt3D = function (req) {
      guard();
      var type = req.type === 'markup' ? 'markup' : 'sketch';
      return ref.child('reqn').transaction(function (n) { return (+n || 0) + 1; }).then(function (r) {
        var n = +r.snapshot.val();
        var body = type === 'markup'
          ? { type: type, image_w: req.image_w, image_h: req.image_h, strokes: req.strokes, labels: req.labels, model: req.model || null }
          : { type: type, px_per_mm: req.px_per_mm, png_px_per_mm: req.png_px_per_mm || req.px_per_mm, depth: req.depth,
            strokes: req.strokes, stroke_colors: req.stroke_colors || null, labels: req.labels, raw_spec: req.raw_spec };
        // dimensions (hand sketch and marks over a drawing; not marks on a frozen still): typed values are exact
        if (type === 'sketch' || req.over === 'drawing') { body.dims = req.dims || []; body.holes = req.holes || []; body.shapes = req.shapes || []; }   // holes, shapes: exact
        if (req.unit) body.unit = req.unit === 'in' ? 'in' : 'mm';   // the in | mm toggle of the sender (lengths are still mm)
        // "markup over drawing": marks on a background drawing (picture or PDF) in the sketch frame, not on a 3D still
        if (type === 'markup' && req.over === 'drawing') {
          body.over = 'drawing';
          body.px_per_mm = req.px_per_mm; body.png_px_per_mm = req.png_px_per_mm; body.origin_px = req.origin_px; body.depth = req.depth;
          body.background = req.background || null;   // placement only; the picture itself is in png
        }
        var j = JSON.stringify(body);
        if (j.length > N.REQ_JSON_MAX) throw new Error('toobig');
        return post(n, { n: n, type: type, png: req.png, j: j, by: me.name, at: TS, uid: me.uid }, { n: n, at: TS, by: me.name });
      });
    };
    // the chat, oldest first
    R.chatList = function () {
      return Object.keys(R.chat).map(function (k) { var o = R.chat[k], c = { id: k }; for (var x in o) c[x] = o[x]; return c; })
        .sort(function (a, b) { return (a.at - b.at) || (a.id < b.id ? -1 : 1); });
    };
    // the answer someone sent to Claude's chat message <key> (its options turn off once answered), or null
    R.answerTo = function (key) {
      var best = null;
      for (var k in R.chat) { var c = R.chat[k]; if (c.answers === key && (!best || c.at < best.at)) best = c; }
      return best;
    };
    // the feature property panel: 'edit' ("Ask Claude to apply", pen holder only) or 'ask' (a question; anyone in the room).
    // req: {feature: {id, name, type, params}, changes: {key: {old, new}} (edit), text, surface (optional: {feature, point, normal}),
    //      answers (optional: the chat key of the Claude message this answers)}
    // feature null = a plain reply from the chat box ('ask' only); the page offers that box to the pen holder only.
    // Writes req/<n> (no picture), the sender's line in the chat, wait (k = kind) and the index napkin/req/<CODE> = {n, at}.
    R.featureRequest = function (kind, req) {
      if (kind === 'edit') guard();
      else if (kind !== 'ask' || R.closed) throw new Error('badkind');
      if (kind === 'edit' && !req.feature) throw new Error('nofeature');
      var f = req.feature;
      var feature = f ? { id: String(f.id || ''), name: String(f.name || ''), type: String(f.type || ''), params: N.cleanParams(f.params) } : null;
      var answers = typeof req.answers === 'string' ? req.answers.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40) : '';
      var text = String(req.text || '').slice(0, 1000);
      if (kind === 'ask' && !text.trim()) throw new Error('notext');
      if (kind === 'edit' && !req.changes) throw new Error('nochange');
      return ref.child('reqn').transaction(function (n) { return (+n || 0) + 1; }).then(function (r) {
        var n = +r.snapshot.val();
        var body = { type: kind, text: text, model: R.model ? { name: R.model.name || '', note: R.model.note || '' } : null };
        if (feature) body.feature = feature;
        if (kind === 'edit') body.changes = req.changes;
        if (req.surface) body.surface = req.surface;
        if (answers) body.answers = answers;
        // a kid's own Design Room opened from Cutesy Town: the home PC's Claude talks kid-style there and never builds from chat
        if (req.town && typeof req.town === 'object') body.town = { kid: true, since: +req.town.since || 0, old: !!req.town.old };
        if (req.unit) body.unit = req.unit === 'in' ? 'in' : 'mm';   // the panel's in | mm toggle (changes are in mm, each with its entered value)
        var line = { who: me.name, text: (kind === 'edit' ? req.summary || text : text).slice(0, 1000) || '(edit)', at: TS, k: kind, uid: me.uid };
        if (feature) line.feature = feature.id;
        if (answers) line.answers = answers;
        var j = JSON.stringify(body);
        if (j.length > N.ASK_JSON_MAX) throw new Error('toobig');
        return post(n, { n: n, type: kind, j: j, by: me.name, at: TS, uid: me.uid }, { n: n, at: TS, by: me.name, k: kind }, line);
      });
    };
    // Requests that ride as type 'ask' (the rules know only sketch | markup | edit | ask; an ask has no picture and at most
    // 20,000 characters of j), told apart by sub in j, so no rule changes. The watcher prints a line of its own for each.
    //   'move' (N-106): parts moved in the 3D view, extra = {move: {parts: [{index, name, dx, dy, dz, turns, pivot_mm ...}]}};
    //          pen holder only, like "Ask Claude to apply"
    //   'watch' (N-109): a watch-me log, extra = {watch: {names, panes, kinds, ev, secs, screen, touch}}; no chat line, no wait
    //   'restore' (N-109): bring back Claude's last model, extra = {restore: {name}}; pen holder only
    // o = {text (what it is, in words: an older watcher prints it as an ASK), chat: the sender's chat line or '' for none,
    //      wait: 'build' | 'ask' ("Claude is building / thinking...") or '' for none, unit}
    var SIDE = { move: true, watch: true, restore: true };
    R.sideRequest = function (sub, extra, o) {
      o = o || {};
      if (!SIDE[sub] || R.closed) throw new Error('badkind');
      if (sub === 'move' || sub === 'restore') guard();   // they change the model for everyone: the pen holder only
      var text = String(o.text || '').slice(0, 1000);
      if (!text.trim()) throw new Error('notext');
      return ref.child('reqn').transaction(function (n) { return (+n || 0) + 1; }).then(function (r) {
        var n = +r.snapshot.val();
        var body = { type: 'ask', sub: sub, text: text, model: R.model && sub !== 'watch' ? { name: String(R.model.name || '').slice(0, 200), note: String(R.model.note || '').slice(0, 1000) } : null };   // a watch-me log: names of buttons only
        for (var k in extra || {}) if (k !== 'type' && k !== 'sub' && k !== 'text') body[k] = extra[k];
        if (o.unit) body.unit = o.unit === 'in' ? 'in' : 'mm';
        var j = JSON.stringify(body);
        if (j.length > N.ASK_JSON_MAX) throw new Error('toobig');
        var line = o.chat ? { who: me.name, text: String(o.chat).slice(0, 1000), at: TS, k: 'ask', uid: me.uid } : null;
        var wait = o.wait ? { n: n, at: TS, by: me.name } : null;
        if (wait && o.wait === 'ask') wait.k = 'ask';
        return post(n, { n: n, type: 'ask', j: j, by: me.name, at: TS, uid: me.uid }, wait, line);
      });
    };
    R.leave = function () {
      if (R.closed) return Promise.resolve();
      R.closed = true;
      clearInterval(beat); clearInterval(check);
      listeners.forEach(function (f) { f(); });
      pRef.onDisconnect().cancel(); rqRef.onDisconnect().cancel();
      var u = {}; u['p/' + me.id] = null; u['rq/' + me.id] = null;
      return ref.update(u);
    };

    return hello().then(function () { onChange('joined'); joined = true; checkReclaim(); return R; });
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = N;
})(typeof globalThis !== 'undefined' ? globalThis : this);
