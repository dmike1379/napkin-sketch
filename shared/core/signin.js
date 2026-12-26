/* family-shared core/signin.js - the one Google sign-in for every family game on dmike1379.github.io.
   What it does: loads the checked Firebase copy from this site's own shared/vendor/ folder (never from an outside host), with the
   integrity values in config/libraries.js so a changed file is refused, then opens the one Firebase app named 'cutesytown'.
   Every site uses that same name, so a sign-in in the town is the same sign-in in Napkin and the dollhouses (Firebase keeps it on
   the device per site address and app name). Change the name and everyone is signed out.
   Sign-in is a popup window with "choose an account". Not the redirect way: the pages are on github.io and Firebase's sign-in page
   is on firebaseapp.com, and today's browsers do not let those two share storage, so a redirect comes back signed out.
   This file only signs in. The approved list lives in the database, and the database rules do the locking, not this file.
   Needs, loaded before it: shared/config/firebase.js (self.FAMILY_GAMES_FIREBASE) and shared/config/libraries.js (self.FAMILY_LIBS).
   Called by: cutesy-town js/app.js, napkin-sketch js/app.js, thimblewink-house and starlight-house js/online.js.
   Exposes one global, self.FamilySignin:
     load()            -> Promise of { app, db, TS, auth }   (auth = { onUser(fn), signIn(), signOut() }; fn gets {uid, email, name} or null)
     firstUser(ms)     -> Promise of the user already signed in on this device, or null after ms (no popup: for pages with no button)
     loadSdk()         -> Promise; only the 3 checked Firebase files (for a test page that sets up its own app, e.g. the emulator)
     loadScript(src, integrity) -> Promise; one <script> in order, refused if integrity does not match */
(function (G) {
  'use strict';
  var APP_NAME = 'cutesytown';
  var FIREBASE_FILES = ['firebase-app-compat.js', 'firebase-auth-compat.js', 'firebase-database-compat.js'];   // in this order
  // the shared/ folder of this site, worked out from where this file was loaded (shared/core/signin.js)
  var HERE = G.document && G.document.currentScript && G.document.currentScript.src;
  var SHARED = HERE ? new URL('../', HERE).href : new URL('shared/', G.location.href).href;
  var sdk = null, ready = null, loaded = {};   // loaded: Firebase files already run on this page (a retry never runs one twice)

  function loadScript(src, integrity) {
    return new Promise(function (ok, bad) {
      var s = G.document.createElement('script');
      s.src = src; s.async = false;
      if (integrity) s.integrity = integrity;
      s.onload = function () { ok(); };
      s.onerror = function () { bad(new Error('load ' + src)); };   // missing, offline, or the integrity value did not match
      G.document.head.appendChild(s);
    });
  }

  // the 3 Firebase files, once per page (a page that already has them is left alone)
  function loadSdk() {
    if (sdk) return sdk;
    if (G.firebase && G.firebase.auth && G.firebase.database) return (sdk = Promise.resolve());
    var lib = G.FAMILY_LIBS && G.FAMILY_LIBS.firebase;
    if (!lib) return Promise.reject(new Error('no config/libraries.js'));
    sdk = FIREBASE_FILES.reduce(function (p, f) {
      return p.then(function () { return loaded[f] ? null : loadScript(SHARED + lib.path + f, lib.files[f]).then(function () { loaded[f] = true; }); });
    }, Promise.resolve());
    sdk.catch(function () { sdk = null; });   // a later try may work (back online)
    return sdk;
  }

  function app() {
    var cfg = G.FAMILY_GAMES_FIREBASE;
    if (!cfg) throw new Error('no config/firebase.js');
    try { return G.firebase.app(APP_NAME); } catch (e) { return G.firebase.initializeApp(cfg, APP_NAME); }
  }

  function googleAuth(fa) {
    var provider = new G.firebase.auth.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    return {
      onUser: function (f) { return fa.onAuthStateChanged(function (u) { f(u ? { uid: u.uid, email: u.email || '', name: u.displayName || '' } : null); }); },
      signIn: function () { return fa.signInWithPopup(provider); },
      signOut: function () { return fa.signOut(); }
    };
  }

  function load() {
    if (ready) return ready;
    ready = loadSdk().then(function () {
      var a = app();
      return { app: a, db: a.database(), TS: G.firebase.database.ServerValue.TIMESTAMP, auth: googleAuth(a.auth()) };
    });
    ready.catch(function () { ready = null; });
    return ready;
  }

  function firstUser(ms) {
    return load().then(function (r) {
      return new Promise(function (ok) {
        var off = null, done = false;
        function end(u) { if (done) return; done = true; if (off) off(); ok(u); }
        off = r.auth.onUser(end);
        if (done && off) off();
        setTimeout(function () { end(null); }, ms);
      });
    });
  }

  G.FamilySignin = { APP_NAME: APP_NAME, load: load, firstUser: firstUser, loadSdk: loadSdk, loadScript: loadScript };
})(self);
