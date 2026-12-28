/* Napkin Sketch - users.js (the signed-in person, recent parts, history)
   Sign-in is Google (Firebase Auth, set up in app.js). WHO may use the app is decided by the database rules, not here:
   only people on the list napkin/allow (kept by Mike with napkin_admin.py) can read or write anything.
   Works with the same database object as room.js (the real Firebase "compat" one, or the test fake).

   Layout (all small):
     napkin/people/<uid>  {em, name, created, prefs: {}, rooms: {<CODE>: {name, last}}}
                           only that person can read it; em = their verified email (the rules check it), so the home PC can look a
                           sender up on the list
     napkin/rooms/<CODE>/mb/<uid>  {n, at}   members: every person who was ever in the room (kept on Leave and Start over).
   History reads only rooms/<CODE>/mb and rooms/<CODE>/model/name, never a whole room (it can hold big pictures).
   Someone who is not on the list gets "permission denied" from every call here; the page then shows "Ask Mike to add you". */
(function (G) {
  'use strict';
  var N = G.NAPKIN = G.NAPKIN || (typeof require === 'function' ? require('./logic.js') : {});
  var USERS = 'napkin/people/';
  var ROOMS = 'napkin/rooms/';
  N.HISTORY_MAX = 100;        // rooms kept per person (oldest dropped)
  N.RECENT_N = 6;

  // the name shown to others: the Google name, cleaned (max 20). "Claude" is kept for Claude's own messages.
  N.personName = function (displayName) {
    var n = N.cleanName(displayName);
    return !n || /claude/i.test(n) ? 'Guest' : n;
  };
  // kid mode (from Cutesy Town): the first word of a name only, letters (and ' -) kept, max 20; '' when there is none
  N.firstName = function (txt) {
    var w = (N.cleanName(txt).split(' ')[0] || '').replace(/[^A-Za-z\u00C0-\u024F'\-]/g, '').slice(0, 20);
    return !w || /claude/i.test(w) ? '' : w;
  };
  function isDenied(e) { return /permission|denied/i.test(String(e && (e.code || e.message) || e)); }
  N.isDenied = isDenied;

  // After Google sign-in: read my record, or make it the first time. g = {uid, email, name} from Google.
  // Resolves {key: uid, name, rec, created: bool}. Rejects with a permission error when the person is not on Mike's list.
  N.openPerson = function (db, g) {
    var me = db.ref(USERS + g.uid), em = String(g.email || '').toLowerCase(), name = N.personName(g.name);
    return me.once('value').then(function (sn) {
      var rec = sn.val();
      if (!rec) {
        rec = { em: em, name: name, created: Date.now() };
        return Promise.resolve(me.set(rec)).then(function () { return { key: g.uid, name: name, rec: rec, created: true }; });
      }
      // the Google name or address changed: keep my record the same (requests must carry the recorded name)
      var same = rec.name === name && rec.em === em;
      return Promise.resolve(same ? null : me.update({ em: em, name: name })).then(function () {
        rec.name = name; rec.em = em;
        return { key: g.uid, name: name, rec: rec, created: false };
      });
    });
  };

  // the user's record (null if gone)
  N.loadUser = function (db, key) {
    return db.ref(USERS + key).once('value').then(function (sn) { return sn.val() || null; });
  };

  // "I was in this room": my history gets the room, the room's member list gets me. Two separate writes:
  // one failing does not stop the other. partName: the model's name, if any.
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
  // Feature packs: extra tools switched on per account. napkin/people/<uid>/fx = {room: true, ...}. Only the database secret
  // can write fx (napkin_admin.py feature ...): the rules refuse any field they do not name, so a page cannot switch one on.
  // The person reads their own record, fx included. Napkin's normal tools are on for everyone and are not listed here.
  N.FEATURES = { room: 'Room: photo sphere to floor plan', watch: 'Watch-me: record my taps for Claude in any room (not kids\' rooms)' };
  N.features = function (rec) {
    var fx = rec && rec.fx && typeof rec.fx === 'object' ? rec.fx : {}, out = {};
    Object.keys(N.FEATURES).forEach(function (k) { out[k] = fx[k] === true; });
    return out;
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
        var people = Object.keys(x[0]).map(function (k) { return N.cleanName(x[0][k] && x[0][k].n) || '?'; }).sort()
          .filter(function (n, i, all) { return i === 0 || all[i - 1] !== n; });   // two tabs or two people with one name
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
