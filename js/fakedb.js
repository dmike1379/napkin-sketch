/* Napkin Sketch - fakedb.js (TESTS ONLY)
   A tiny in-memory stand-in for the Firebase Realtime Database "compat" API: just the parts room.js uses.
   One FakeStore = the database; store.client() = one device connected to it (with its own onDisconnect list).
   Loaded by the Node checks, and by the page only when the address has ?fake=1. */
(function (G) {
  'use strict';
  var N = G.NAPKIN = G.NAPKIN || {};
  var TS_MARK = { '.sv': 'timestamp' };

  function split(p) { return String(p || '').split('/').filter(Boolean); }
  function clone(v) { return v === undefined ? null : JSON.parse(JSON.stringify(v)); }
  function resolve(v) {
    if (v && typeof v === 'object') {
      if (v['.sv'] === 'timestamp') return Date.now();
      var o = Array.isArray(v) ? [] : {}, any = false;
      for (var k in v) { var r = resolve(v[k]); if (r !== null && r !== undefined) { o[k] = r; any = true; } }
      return any ? o : null;
    }
    return v === undefined ? null : v;
  }
  function snap(key, val, ref) { return { key: key, val: function () { return clone(val); }, exists: function () { return val !== null && val !== undefined; }, ref: ref }; }

  function FakeStore() {
    this.data = null; this.subs = []; this.n = 0; this.writes = 0; this.bytes = 0;
  }
  FakeStore.prototype.get = function (path) {
    var v = this.data, ks = split(path);
    for (var i = 0; i < ks.length; i++) { if (!v || typeof v !== 'object') return null; v = v[ks[i]]; if (v === undefined) return null; }
    return v === undefined ? null : v;
  };
  FakeStore.prototype._put = function (path, val) {
    var ks = split(path);
    if (!ks.length) { this.data = val; return; }
    if (!this.data || typeof this.data !== 'object') this.data = {};
    var o = this.data, chain = [o];
    for (var i = 0; i < ks.length - 1; i++) {
      if (!o[ks[i]] || typeof o[ks[i]] !== 'object') o[ks[i]] = {};
      o = o[ks[i]]; chain.push(o);
    }
    if (val === null) delete o[ks[ks.length - 1]]; else o[ks[ks.length - 1]] = val;
    // drop empty parents, as the real database does
    for (var j = chain.length - 1; j >= 1; j--) if (!Object.keys(chain[j]).length) delete chain[j - 1][ks[j - 1]];
  };
  // apply several writes, then tell listeners what changed
  FakeStore.prototype.write = function (pairs) {
    var self = this, before = this.subs.map(function (s) { return clone(self.get(s.path)); });
    pairs.forEach(function (pv) { var v = resolve(clone(pv[1])); self.bytes += JSON.stringify(v === null ? 'null' : v).length; self._put(pv[0], v); });
    this.writes++;
    this.subs.slice().forEach(function (s, i) { if (self.subs.indexOf(s) >= 0) self._notify(s, before[i]); });
  };
  FakeStore.prototype._notify = function (s, old) {
    var now = this.get(s.path), key = split(s.path).pop() || null;
    if (s.type === 'value') { if (JSON.stringify(old) !== JSON.stringify(now)) s.fn(snap(key, now)); return; }
    var a = (old && typeof old === 'object') ? old : {}, b = (now && typeof now === 'object') ? now : {}, k;
    if (s.type === 'child_removed') { for (k in a) if (!(k in b)) s.fn(snap(k, a[k])); }
    if (s.type === 'child_added') { for (k in b) if (!(k in a)) s.fn(snap(k, b[k])); }
    if (s.type === 'child_changed') { for (k in b) if (k in a && JSON.stringify(a[k]) !== JSON.stringify(b[k])) s.fn(snap(k, b[k])); }
  };
  FakeStore.prototype.client = function () { return new FakeClient(this); };
  // tests: paths the "rules" refuse (store.deny = ['napkin'], or the page global __napkinFakeDeny)
  FakeStore.prototype.denied = function (path) {
    var list = this.deny || G.__napkinFakeDeny || [];
    return list.some(function (p) { return path === p || path.indexOf(p + '/') === 0; });
  };
  function nope() { var e = new Error('PERMISSION_DENIED: Permission denied'); e.code = 'PERMISSION_DENIED'; return Promise.reject(e); }

  function FakeClient(store) { this.store = store; this.od = []; this.connSubs = []; this.on = true; }
  FakeClient.prototype.ref = function (path) { return new FakeRef(this, split(path).join('/')); };
  FakeClient.prototype.disconnect = function () {
    var st = this.store, ops = this.od; this.od = []; this.on = false;
    ops.forEach(function (o) { st.write([[o.path, o.val]]); });
    this.connSubs.forEach(function (f) { f(snap('connected', false)); });
  };
  FakeClient.prototype.reconnect = function () { this.on = true; this.connSubs.forEach(function (f) { f(snap('connected', true)); }); };

  function FakeRef(cl, path) { this.c = cl; this.path = path; this.key = split(path).pop() || null; }
  FakeRef.prototype.child = function (p) { return new FakeRef(this.c, split(this.path + '/' + p).join('/')); };
  FakeRef.prototype.set = function (v) { if (this.c.store.denied(this.path)) return nope(); this.c.store.write([[this.path, v]]); return Promise.resolve(); };
  FakeRef.prototype.remove = function () { return this.set(null); };
  FakeRef.prototype.update = function (o) {
    var self = this;
    if (Object.keys(o).some(function (k) { return self.c.store.denied(split(self.path + '/' + k).join('/')); })) return nope();
    this.c.store.write(Object.keys(o).map(function (k) { return [split(self.path + '/' + k).join('/'), o[k]]; }));
    return Promise.resolve();
  };
  FakeRef.prototype.push = function () {
    var st = this.c.store;
    return this.child('-K' + String(Date.now()).slice(-9) + String(++st.n).padStart(5, '0'));
  };
  FakeRef.prototype.once = function () {
    if (this.path === '.info/serverTimeOffset') return Promise.resolve(snap('serverTimeOffset', 0));
    if (this.c.store.denied(this.path)) return nope();
    return Promise.resolve(snap(this.key, clone(this.c.store.get(this.path)), this));
  };
  FakeRef.prototype.on = function (type, fn) {
    if (this.path === '.info/connected') { this.c.connSubs.push(fn); fn(snap('connected', this.c.on)); return fn; }
    var st = this.c.store, s = { path: this.path, type: type, fn: fn };
    st.subs.push(s);
    var now = st.get(this.path), key = this.key;
    if (type === 'value') fn(snap(key, clone(now)));
    else if (type === 'child_added' && now && typeof now === 'object') for (var k in now) fn(snap(k, clone(now[k])));
    return fn;
  };
  FakeRef.prototype.off = function (type, fn) {
    if (this.path === '.info/connected') { this.c.connSubs = this.c.connSubs.filter(function (f) { return f !== fn; }); return; }
    var self = this;
    this.c.store.subs = this.c.store.subs.filter(function (s) { return !(s.path === self.path && s.type === type && s.fn === fn); });
  };
  FakeRef.prototype.onDisconnect = function () {
    var self = this, cl = this.c;
    return {
      remove: function () { cl.od = cl.od.filter(function (o) { return o.path !== self.path; }); cl.od.push({ path: self.path, val: null }); return Promise.resolve(); },
      cancel: function () { cl.od = cl.od.filter(function (o) { return o.path !== self.path; }); return Promise.resolve(); }
    };
  };
  FakeRef.prototype.transaction = function (fn) {
    if (this.c.store.denied(this.path)) return nope();
    var cur = clone(this.c.store.get(this.path)), nv = fn(cur), self = this;
    if (nv === undefined) return Promise.resolve({ committed: false, snapshot: snap(this.key, cur) });
    this.c.store.write([[this.path, nv]]);
    return Promise.resolve({ committed: true, snapshot: snap(self.key, clone(self.c.store.get(self.path))) });
  };

  // a stand-in for Google sign-in (same calls app.js uses). The "Google account" is window.__napkinFakeGoogle = {uid, email, name}.
  function FakeAuth(tab) {
    this.tab = tab || null; this.subs = []; this.user = null;
    try { this.user = JSON.parse((tab && tab.getItem('napkin_fake_user')) || 'null'); } catch (e) { /* ignore */ }
  }
  FakeAuth.prototype._set = function (u) {
    this.user = u;
    try { if (this.tab) { if (u) this.tab.setItem('napkin_fake_user', JSON.stringify(u)); else this.tab.removeItem('napkin_fake_user'); } } catch (e) { /* ignore */ }
    this.subs.forEach(function (f) { f(u); });
  };
  FakeAuth.prototype.onUser = function (f) { var self = this; this.subs.push(f); Promise.resolve().then(function () { f(self.user); }); };
  FakeAuth.prototype.signIn = function () {
    if (G.__napkinFakeAuthError) { var e = new Error(G.__napkinFakeAuthError); e.code = G.__napkinFakeAuthError; return Promise.reject(e); }
    this._set(G.__napkinFakeGoogle || { uid: 'uTest', email: 'test@example.com', name: 'Test Person' });
    return Promise.resolve();
  };
  FakeAuth.prototype.signOut = function () { this._set(null); return Promise.resolve(); };

  N.FakeStore = FakeStore;
  N.FakeAuth = FakeAuth;
  N.FAKE_TS = TS_MARK;
  if (typeof module !== 'undefined' && module.exports) module.exports = N;
})(typeof globalThis !== 'undefined' ? globalThis : this);
