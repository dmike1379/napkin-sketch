/* Napkin Sketch service worker: keeps a copy of the page so it opens fast and opens even on a weak signal.
   The live room itself always needs the internet. Bump VERSION whenever any app file changes, or devices keep the old
   copy (tools/sync.py in family-shared raises it by itself when a shared file changes). VERSION must equal RELEASE in
   js/app.js and the napkin-release mark in index.html (checks/update_check.py); bump all three together. Other apps share this web
   address, so only caches that start with PREFIX are touched.
   The logic is the shared one: shared/offline/sw_core.js (family-shared), way 'network-first': the page and our own code
   come from the network first, so an update shows on the next open. The PDF reader (shared/vendor/pdfjs-dist/) is not
   in the list: it is kept once it was used. */
const VERSION = 'v41';
const PREFIX = 'napkin-';
// shared-files: written by family-shared tools/sync.py from shared.json. Do not edit by hand.
const SHARED_FILES = [
  'shared/config/firebase.js',
  'shared/config/libraries.js',
  'shared/core/signin.js',
  'shared/vendor/firebase/10.12.2/firebase-app-compat.js',
  'shared/vendor/firebase/10.12.2/firebase-auth-compat.js',
  'shared/vendor/firebase/10.12.2/firebase-database-compat.js',
  'shared/vendor/three/0.160.0/build/three.module.js',
  'shared/vendor/three/0.160.0/examples/jsm/controls/OrbitControls.js',
  'shared/vendor/three/0.160.0/examples/jsm/exporters/STLExporter.js',
  'shared/vendor/three/0.160.0/examples/jsm/loaders/GLTFLoader.js',
  'shared/vendor/three/0.160.0/examples/jsm/loaders/STLLoader.js',
  'shared/vendor/three/0.160.0/examples/jsm/utils/BufferGeometryUtils.js',
  'shared/vendor/three/0.160.0/examples/jsm/loaders/3MFLoader.js',
  'shared/vendor/three/0.160.0/examples/jsm/libs/fflate.module.js',
  'shared/core/report.js',
];
const SHARED_STAMP = '4fc6198480e2';
// end shared-files
const CORE = ['./', 'index.html', 'style.css', 'manifest.webmanifest',
  'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png',
  'js/logic.js', 'js/sketch2d.js', 'js/draft.js', 'js/toolbox.js', 'js/room.js', 'js/users.js', 'js/app.js', 'js/openmodel.js', 'js/moveparts.js', 'js/watchme.js', 'js/roommath.js', 'js/roomtool.js', ...SHARED_FILES];

importScripts('shared/offline/sw_core.js?v=' + VERSION);   // ?v=: a new version never pairs with an old copy of the shared logic
familyOffline({ prefix: PREFIX, version: VERSION, files: CORE, way: 'network-first', reload: false });
