/* core/report.js - one place for failures: keeps a short list of what went wrong on this device, for fixing later.

   Who calls it: every site's page, loaded first with <script src="shared/core/report.js" data-site="<site>">.
   It listens for page errors and failed promises by itself. Code that catches a failure on purpose can add a line
   with FamilyReport.note('where', err).

   Where the list goes: NOWHERE outside this device. It is kept in this browser's localStorage under
   'family_report_<site>' (every game shares one web address, so each site has its own key and never touches
   another's), at most 30 lines of at most 300 letters. To read it on a tablet: open the site, then in the address
   bar or a connected PC console run FamilyReport.list(). FamilyReport.clear() empties this site's list only.

   No personal data: web addresses lose everything after ? and # (room codes, sign-in links), database paths become
   [path], quoted text in an error becomes "..." (parse errors quote the data, property errors quote the key), anything
   that looks like an email address becomes [email], long letter-and-number strings (ids, tokens) become [id], and only
   the message, the file name and line number are kept. Names typed by players are never added by this file.

   It never throws, never hides an error from the browser (the page's own error checks still see every error), and
   does nothing if localStorage is turned off.
*/
(function (G) {
  'use strict';
  if (G.FamilyReport) return;
  var MAX_LINES = 30, MAX_LEN = 300;
  var me = G.document && G.document.currentScript;
  var site = (me && me.getAttribute('data-site')) || 'site';
  if (!/^[a-z][a-z0-9-]{1,30}$/.test(site)) site = 'site';
  var KEY = 'family_report_' + site;

  // Take out anything that could point at a person: query strings, emails, long ids. Then cut to length.
  function clean(s) {
    s = String(s == null ? '' : s);
    s = s.replace(/([\/\w.-])[?#][^\s'"]*/g, '$1');               // web address extras (?room=..., #...), full or relative
    s = s.replace(/ at \/[^\s:]+/g, ' at [path]');                   // database paths in Firebase errors (permission_denied at /rooms/...)
    s = s.replace(/"[^"]*"/g, '"..."').replace(/'[^']{2,}'/g, "'...'");   // quoted data in parse and property errors ("Kid One's t", 'Kid Two')
    s = s.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]');
    s = s.replace(/[A-Za-z0-9_-]{24,}/g, '[id]');
    return s.length > MAX_LEN ? s.slice(0, MAX_LEN) : s;
  }
  function read() { try { var a = JSON.parse(G.localStorage.getItem(KEY) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
  function add(kind, msg, where) {
    try {
      var list = read();
      list.push({ at: new Date().toISOString().slice(0, 19) + 'Z', kind: kind, msg: clean(msg), where: clean(where || '') });
      while (list.length > MAX_LINES) list.shift();
      G.localStorage.setItem(KEY, JSON.stringify(list));
    } catch (e) { /* storage full or off: nothing to do */ }
  }
  function fileOf(url) { return clean(String(url || '').split(/[?#]/)[0].split('/').slice(-2).join('/')); }

  if (G.addEventListener) {
    G.addEventListener('error', function (e) {
      try {
        if (e && e.target && e.target !== G && e.target.tagName) { add('load', 'could not load a ' + String(e.target.tagName).toLowerCase(), fileOf(e.target.src || e.target.href)); return; }
        add('error', e && e.message, fileOf(e && e.filename) + ':' + (e && e.lineno || 0));
      } catch (x) { /* never throw from here */ }
    }, true);
    G.addEventListener('unhandledrejection', function (e) {
      try { var r = e && e.reason; add('promise', r && r.message ? r.message : r, ''); } catch (x) { /* never throw */ }
    });
  }

  G.FamilyReport = Object.freeze({
    note: function (where, err) { add('note', err && err.message ? err.message : err, where); },
    list: function () { return read(); },
    clear: function () { try { G.localStorage.removeItem(KEY); } catch (e) { /* fine */ } },
    key: KEY,
    clean: clean
  });
})(typeof window !== 'undefined' ? window : globalThis);
