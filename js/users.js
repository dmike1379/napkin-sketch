/* Napkin Sketch - users.js (N-56: sign-in and history)
   A light sign-in: a name and a 4-6 digit PIN. This is a convenience lock for a demo, not security: the record
   (with a salted SHA-256 of the PIN, never the PIN) can be read by anyone who knows the name.
   Works with the same database object as room.js (the real Firebase "compat" one, or the test fake).

   Layout (all small):
     napkin/users/<key>   {name, salt, pinHash, created, prefs: {}, rooms: {<CODE>: {name, last}}}
                           key = the name in lower case, safe characters only (N.userKey)
     napkin/rooms/<CODE>/mb/<key>  {n, at}   members: every signed-in person who was ever in the room (kept on
                           Leave and Start over), so everyone sees who else worked on a part.
   History reads only rooms/<CODE>/mb and rooms/<CODE>/model/name, never a whole room (it can hold big pictures).
   If the database rules do not allow napkin/users, every call here rejects (or resolves empty) and the page
   falls back to a name-only join ("History unavailable"). */
(function (G) {
  'use strict';
  var N = G.NAPKIN = G.NAPKIN || (typeof require === 'function' ? require('./logic.js') : {});
  var USERS = 'napkin/users/';
  var ROOMS = 'napkin/rooms/';
  N.HISTORY_MAX = 100;        // rooms kept per person (oldest dropped)
  N.RECENT_N = 6;

  // "Pat Lee" -> "pat_lee"; '' when nothing usable is left
  N.userKey = function (name) {
    return String(N.cleanName(name) || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 20);
  };
  N.validPin = function (pin) { return /^[0-9]{4,6}$/.test(String(pin || '')); };
  N.newSalt = function () {
    var a = new Uint8Array(16), c = G.crypto;
    if (c && c.getRandomValues) c.getRandomValues(a); else for (var i = 0; i < 16; i++) a[i] = Math.floor(Math.random() * 256);
    return Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  };
  // SHA-256 of "<salt>:<pin>" as 64 hex characters (SubtleCrypto; needs https or localhost in a browser)
  N.hashPin = function (pin, salt) {
    var c = G.crypto;
    if (!c || !c.subtle || typeof TextEncoder === 'undefined') return Promise.reject(new Error('nocrypto'));
    return c.subtle.digest('SHA-256', new TextEncoder().encode(String(salt) + ':' + String(pin))).then(function (buf) {
      return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
    });
  };
  function isDenied(e) { return /permission|denied/i.test(String(e && (e.code || e.message) || e)); }
  N.isDenied = isDenied;

  // Sign in, or make the account the first time. Resolves {key, name, created: bool}.
  // Rejects: 'noname', 'pin' (not 4-6 digits), 'badpin' (wrong PIN), 'nocrypto', or the database error (permission).
  N.signIn = function (db, name, pin) {
    name = N.cleanName(name);
    var key = N.userKey(name);
    if (!key) return Promise.reject(new Error('noname'));
    if (!N.validPin(pin)) return Promise.reject(new Error('pin'));
    var salt = N.newSalt(), made = false;
    return N.hashPin(pin, salt).then(function (hash) {
      // create-if-absent: the hash is ready before the transaction (SubtleCrypto is async)
      return db.ref(USERS + key).transaction(function (cur) {
        if (cur) { made = false; return; }   // already there: leave it, check the PIN below
        made = true;
        return { name: name, salt: salt, pinHash: hash, created: Date.now() };   // a plain number: server time markers inside a transaction are avoided
      });
    }).then(function (r) {
      var rec = r && r.snapshot ? r.snapshot.val() : null;
      if (!rec || typeof rec.salt !== 'string' || typeof rec.pinHash !== 'string') throw new Error('broken');
      if (r.committed && made) return { key: key, name: rec.name || name, created: true };
      return N.hashPin(pin, rec.salt).then(function (h) {
        if (h !== rec.pinHash) throw new Error('badpin');
        return { key: key, name: rec.name || name, created: false };
      });
    });
  };

  // the user's record (null if gone)
  N.loadUser = function (db, key) {
    return db.ref(USERS + key).once('value').then(function (sn) { return sn.val() || null; });
  };

  // "I was in this room": my history gets the room, the room's member list gets me. Two separate writes:
  // the room write works even when napkin/users is not allowed. partName: the model's name, if any.
  N.noteRoom = function (db, user, code, partName, TS) {
    var at = TS !== undefined ? TS : Date.now();
    var mine = { last: at };
    if (partName) mine.name = String(partName).slice(0, 60);
    var a = Promise.resolve(db.ref(ROOMS + code + '/mb/' + user.key).set({ n: user.name, at: at })).catch(function () { return null; });
    var b = Promise.resolve(partName ? db.ref(USERS + user.key + '/rooms/' + code).update(mine)
      : db.ref(USERS + user.key + '/rooms/' + code + '/last').set(at));
    return Promise.all([a, b]).then(function () { return true; });
  };
  // a model with a name landed: keep my history entry's part name current
  N.notePartName = function (db, user, code, partName) {
    partName = String(partName || '').slice(0, 60);
    if (!partName) return Promise.resolve(false);
    return Promise.resolve(db.ref(USERS + user.key + '/rooms/' + code).update({ name: partName, last: Date.now() })).then(function () { return true; });
  };
  N.savePrefs = function (db, user, prefs) { return Promise.resolve(db.ref(USERS + user.key + '/prefs').update(prefs || {})); };

  // rooms map -> [{code, name, last}], newest first
  N.roomList = function (rooms) {
    rooms = rooms && typeof rooms === 'object' ? rooms : {};
    return Object.keys(rooms).filter(function (c) { return N.validCode(c) && rooms[c] && typeof rooms[c] === 'object'; })
      .map(function (c) { return { code: c, name: typeof rooms[c].name === 'string' ? rooms[c].name : '', last: +rooms[c].last || 0 }; })
      .sort(function (a, b) { return (b.last - a.last) || (a.code < b.code ? -1 : 1); });
  };
  N.recentRooms = function (rooms, n) { return N.roomList(rooms).slice(0, n || N.RECENT_N); };
  // codes past the newest max (to drop, so the record stays small)
  N.extraRooms = function (rooms, max) { return N.roomList(rooms).slice(max || N.HISTORY_MAX).map(function (r) { return r.code; }); };
  N.dropRooms = function (db, user, codes) {
    if (!codes.length) return Promise.resolve();
    var u = {}; codes.forEach(function (c) { u[c] = null; });
    return Promise.resolve(db.ref(USERS + user.key + '/rooms').update(u));
  };

  // history: my rooms plus, for each, who was in it and the model's current name (small reads only)
  N.loadHistory = function (db, rooms) {
    var list = N.roomList(rooms);
    return Promise.all(list.map(function (r) {
      var mb = db.ref(ROOMS + r.code + '/mb').once('value').then(function (sn) { return sn.val() || {}; }, function () { return {}; });
      var nm = db.ref(ROOMS + r.code + '/model/name').once('value').then(function (sn) { return sn.val(); }, function () { return null; });
      return Promise.all([mb, nm]).then(function (x) {
        var people = Object.keys(x[0]).map(function (k) { return N.cleanName(x[0][k] && x[0][k].n) || k; }).sort();
        return { code: r.code, name: (typeof x[1] === 'string' && x[1]) || r.name || '', last: r.last, people: people };
      });
    }));
  };

  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  // "2026-12-17" and "Dec 17", local time
  N.historyDates = function (ms) {
    if (!(+ms > 0)) return ['', ''];
    var d = new Date(+ms), p = function (x) { return ('0' + x).slice(-2); };
    return [d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()), MON[d.getMonth()] + ' ' + d.getDate()];
  };
  // search by part name, room code, date ("2026-12-17", "Dec 17") or people; every word must match
  N.searchHistory = function (list, q) {
    var words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return list.slice();
    return list.filter(function (r) {
      var hay = [r.name, r.code].concat(N.historyDates(r.last), r.people || []).join(' | ').toLowerCase();
      return words.every(function (w) { return hay.indexOf(w) >= 0; });
    });
  };
  // "5 min ago", "3 h ago", "Dec 17"
  N.agoText = function (ms, now) {
    var s = ((now || Date.now()) - ms) / 1000;
    if (!(ms > 0)) return '';
    if (s < 60) return 'just now';
    if (s < 3600) return Math.floor(s / 60) + ' min ago';
    if (s < 86400) return Math.floor(s / 3600) + ' h ago';
    return N.historyDates(ms)[1];
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = N;
})(typeof globalThis !== 'undefined' ? globalThis : this);
