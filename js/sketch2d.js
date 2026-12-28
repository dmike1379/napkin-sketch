/* Napkin Sketch - sketch2d.js
   The 2D drafting geometry: more shape kinds, pen colors, line fonts, layers, snaps, trim / extend / fillet / offset ..., light relations.
   Pure helpers (no page, no Firebase), added to window.NAPKIN after logic.js; logic.js loads it itself in Node.

   How a shape is stored (the database rules did NOT change for this):
     sh/<id> = {k, p, c, t}   k = one letter (N.GEO), p = "x,y,x,y" in sketch px (4 px = 1 mm, up to 3 decimals), c = 'r' for red.
     Anything else (another color, line font, layer, number of sides, text) rides at the end of p behind a "|": "0,0,40,0,|c=b;f=h".
     A page that does not know it skips that last piece, so older pages still show the plain line.
     p may hold 100 characters there. A longer one (a polyline, a spline, notes) is stored in s/<id> (room for 400,000) with its
     letter in the same tail: s/<id> = {p: "x,y,...,|k=P", t}. Older pages show it as a freehand line. */
(function (G) {
  'use strict';
  const N = G.NAPKIN = G.NAPKIN || {}, PX = N.PX_PER_MM, TAU = 2 * Math.PI, EPS = 1e-6;
  const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]), add = (a, b, k) => [a[0] + b[0] * (k === undefined ? 1 : k), a[1] + b[1] * (k === undefined ? 1 : k)];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1]], dot = (a, b) => a[0] * b[0] + a[1] * b[1], cross = (a, b) => a[0] * b[1] - a[1] * b[0];
  const unit = (a, b) => { const d = dist(a, b) || 1; return [(b[0] - a[0]) / d, (b[1] - a[1]) / d]; }, mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], at = (c, r, a) => [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)];
  const ang = (c, p) => Math.atan2(p[1] - c[1], p[0] - c[0]), norm = a => { a %= TAU; return a < 0 ? a + TAU : a; };

  // ---------- pen colors ----------
  // One letter; black is the default and is not stored; red is stored as before (c = 'r'), the others ride in the tail of p.
  N.INKS = { k: { name: 'black', hex: '#111111' }, r: { name: 'red', hex: '#d0021b' }, b: { name: 'blue', hex: '#1769e0' }, g: { name: 'green', hex: '#1a8f3c' },
    o: { name: 'orange', hex: '#ec6f0a' }, p: { name: 'purple', hex: '#7b2cbf' }, m: { name: 'pink', hex: '#ea3f9e' }, n: { name: 'brown', hex: '#7a4a21' } };
  const has = (o, k) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k);
  N.inkOk = c => has(N.INKS, c) ? c : 'k';
  // ---------- line fonts: dash lengths in sketch px, so every device draws the same line ----------
  N.FONTS = { h: { name: 'hidden', label: 'Dashed', dash: [12, 6] }, c: { name: 'center', label: 'Center', dash: [34, 6, 8, 6] }, p: { name: 'phantom', label: 'Phantom', dash: [34, 6, 8, 6, 8, 6] } };
  N.fontOk = f => has(N.FONTS, f) ? f : '';
  N.LAYER_MAX = 20;
  const layOk = L => { L = Math.round(+L); return L > 0 && L <= N.LAYER_MAX ? L : 0; };

  // ---------- the tail of p ----------
  const esc = t => String(t).replace(/[%,|;=]/g, c => '%' + c.charCodeAt(0).toString(16)), unesc = t => t.replace(/%([0-9a-f]{2})/g, (m, h) => String.fromCharCode(parseInt(h, 16)));
  N.metaRead = function (p) {
    const i = typeof p === 'string' ? p.indexOf('|') : -1, o = {};
    if (i >= 0) p.slice(i + 1).split(';').forEach(kv => { const j = kv.indexOf('='); if (j > 0) o[kv.slice(0, j)] = unesc(kv.slice(j + 1)); });
    return o;
  };
  N.packP = function (pts, meta, dec) {
    const f = dec === undefined ? 3 : dec, n = pts.map(q => (+(+q[0]).toFixed(f)) + ',' + (+(+q[1]).toFixed(f))).join(',').replace(/-0(?=,|$)/g, '0');
    const m = Object.keys(meta || {}).filter(k => meta[k] !== undefined && meta[k] !== null && meta[k] !== '' && meta[k] !== 0 && meta[k] !== false).map(k => k + '=' + esc(meta[k] === true ? 1 : meta[k])).join(';');
    return n + (m ? (n ? ',' : '') + '|' + m : '');
  };

  // ---------- kinds ----------
  // t = the name in the request; n = how many points (min = at least)
  N.GEO = {
    l: { t: 'line', n: 2 }, r: { t: 'rect', n: 2 }, c: { t: 'circle', n: 2 },
    C: { t: 'centerline', n: 2 }, x: { t: 'construction_line', n: 2 }, a: { t: 'arc', n: 3 }, e: { t: 'ellipse', n: 3 }, q: { t: 'rect_rotated', n: 3 },
    g: { t: 'polygon', n: 2 }, o: { t: 'slot', n: 3 }, s: { t: 'spline', min: 2 }, P: { t: 'polyline', min: 2 }, p: { t: 'point', n: 1 },
    n: { t: 'leader', n: 2 }, N: { t: 'notes', n: 1 }, R: { t: 'relation', n: 0 }, Y: { t: 'layer', n: 0 }
  };
  N.GEO_NAME = { l: 'Line', r: 'Rectangle', c: 'Circle', C: 'Centerline', x: 'Construction line', a: 'Arc', e: 'Ellipse', q: 'Rectangle', g: 'Polygon', o: 'Slot', s: 'Spline', P: 'Polyline', p: 'Point', n: 'Leader', N: 'Notes' };
  const LINEAR = 'lCx', isLin = s => !!s && LINEAR.indexOf(s.k) >= 0, isRound = s => !!s && (s.k === 'c' || s.k === 'a'), isDraw = s => !!s && s.k !== 'R' && s.k !== 'Y';
  N.isLinear = isLin; N.isRound = isRound; N.isDrawn = isDraw;
  N.REL = { h: 'Horizontal', v: 'Vertical', l: 'Parallel', t: 'Perpendicular', e: 'Equal', g: 'Tangent', c: 'Coincident', o: 'Concentric', f: 'Fix' };
  N.REL_ICON = { h: 'H', v: 'V', l: '//', t: '\u22A5', e: '=', g: 'T', c: '\u2022', o: '\u25CE', f: '\u2693\uFE0E' };
  // one shape, from the database record or from the page: cleaned up, or null. Optional fields are there only when set:
  //   f font, L layer, n sides, z closed, cn construction, tx text, sz text size; relation: r, a, b, i, j; layer: nm, h hidden, lk locked
  N.shapeOk = function (v) {
    if (!v) return null;
    const m = typeof v.p === 'string' ? N.metaRead(v.p) : v, k = v.k || m.k, g = has(N.GEO, k) && N.GEO[k];
    if (!g) return null;
    const p = typeof v.p === 'string' ? N.unpackPts(v.p) : Array.isArray(v.p) ? v.p.map(q => [+q[0], +q[1]]) : [];
    if (g.min ? p.length < g.min : p.length !== g.n) return null;
    if (!p.every(q => isFinite(q[0]) && isFinite(q[1]))) return null;
    if (p.length > 1 && k !== 'n' && k !== 'P' && k !== 's' && dist(p[0], p[1]) < 1 && k !== 'a') return null;
    if ((k === 'P' || k === 's') && !p.some(q => dist(q, p[0]) >= 1)) return null;
    if (k === 'r' && (Math.abs(p[1][0] - p[0][0]) < 1 || Math.abs(p[1][1] - p[0][1]) < 1)) return null;
    if (k === 'a' && (dist(p[0], p[2]) < 0.2 || !arc3(p))) return null;
    if ((k === 'e' || k === 'q' || k === 'o') && Math.abs(cross(unit(p[0], p[1]), sub(p[2], p[k === 'q' ? 1 : 0]))) < 1) return null;
    const c = v.c === 'r' ? 'r' : N.inkOk(m.c), o = { k, p, c, t: +v.t || 0 };
    const f = N.fontOk(m.f), L = layOk(m.L);
    if (f) o.f = f;
    if (L) o.L = L;
    if (+m.cn) o.cn = 1;
    if (k === 'g') o.n = Math.max(3, Math.min(60, Math.round(+m.n) || 6));
    if ((k === 'P' || k === 's') && +m.z && p.length > 2) o.z = 1;
    if (k === 'n' || k === 'N') { o.tx = String(m.tx || '').slice(0, 2000); o.sz = Math.max(4, Math.min(400, Math.round(+m.sz) || 20)); if (!o.tx.trim()) return null; }
    if (k === 'R') { if (!has(N.REL, m.r) || !m.a) return null; o.r = m.r; o.a = String(m.a); o.b = String(m.b || ''); o.i = +m.i || 0; o.j = +m.j || 0; }
    if (k === 'Y') { if (!L) return null; o.nm = String(m.nm || 'Layer ' + L).slice(0, 24); if (+m.h) o.h = 1; if (+m.lk) o.lk = 1; }
    return o;
  };
  // a shape -> where it goes and its record: {path: 'sh' | 's', rec}
  N.shapeRec = function (s) {
    const m = { c: s.c === 'k' || s.c === 'r' ? '' : s.c, f: s.f, L: s.L, n: s.n, z: s.z, cn: s.cn, tx: s.tx, sz: s.sz, r: s.r, a: s.a, b: s.b, i: s.i, j: s.j, nm: s.nm, h: s.h, lk: s.lk };
    let p = N.packP(s.p, m), path = 'sh';
    if (p.length > 100) { path = 's'; m.k = s.k; p = N.packP(s.p, m); }
    const rec = path === 'sh' ? { k: s.k, p, t: s.t || Date.now() } : { p, t: s.t || Date.now() };
    if (s.c === 'r') rec.c = 'r';
    return { path, rec };
  };
  // the look (color, font, layer, construction) one shape hands to its pieces
  N.styleOf = s => { const o = { c: s.c || 'k' }; if (s.f) o.f = s.f; if (s.L) o.L = s.L; if (s.cn) o.cn = 1; if (s.t) o.t = s.t; return o; };
  const mk = (k, p, s, x) => Object.assign({ k, p }, s ? N.styleOf(s) : {}, x || {});

  // ---------- arcs: stored as start, a point on it, end ----------
  function circ3(a, b, c) {
    const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
    if (Math.abs(d) < 1e-9) return null;
    const A = dot(a, a), B = dot(b, b), C = dot(c, c), o = [(A * (b[1] - c[1]) + B * (c[1] - a[1]) + C * (a[1] - b[1])) / d, (A * (c[0] - b[0]) + B * (a[0] - c[0]) + C * (b[0] - a[0])) / d];
    return { c: o, r: dist(o, a) };
  }
  N.circ3 = circ3;
  function arc3(p) {   // {c, r, a0, sw}: sw = signed sweep
    const o = circ3(p[0], p[1], p[2]);
    if (!o || o.r > 2e5) return null;
    const a0 = ang(o.c, p[0]), m = norm(ang(o.c, p[1]) - a0), e = norm(ang(o.c, p[2]) - a0);
    return { c: o.c, r: o.r, a0, sw: m <= e ? e : e - TAU };
  }
  N.arc3 = arc3;
  const arcP = A => [at(A.c, A.r, A.a0), at(A.c, A.r, A.a0 + A.sw / 2), at(A.c, A.r, A.a0 + A.sw)];
  N.arcFrom = (c, s, e, cw) => { const r = dist(c, s), a0 = ang(c, s); let sw = norm(ang(c, e) - a0); if (cw) sw -= TAU; if (Math.abs(sw) < 1e-6) return null; return arcP({ c, r, a0, sw }); };
  // an arc from s to e that leaves s along dir
  N.arcTangent = function (s, dir, e) {
    const u = unit([0, 0], dir), n = [-u[1], u[0]], w = sub(e, s), k = 2 * dot(w, n);
    if (Math.abs(k) < 1e-3 * dot(w, w) || dist(s, e) < 1) return null;   // straight ahead: no arc
    const r = dot(w, w) / k, c = add(s, n, r);
    return N.arcFrom(c, s, e, r < 0);
  };

  // ---------- paths: a shape as straight pieces {a, b} and arcs {c, r, a0, sw} ----------
  const seg = (a, b) => ({ a, b }), pa = q => q.c ? at(q.c, q.r, q.a0) : q.a, pb = q => q.c ? at(q.c, q.r, q.a0 + q.sw) : q.b;
  const pt = (q, u) => q.c ? at(q.c, q.r, q.a0 + q.sw * u) : lerp(q.a, q.b, u), plen = q => q.c ? Math.abs(q.sw) * q.r : dist(q.a, q.b);
  const chain = (P, z) => { const o = []; for (let i = 1; i < P.length; i++) o.push(seg(P[i - 1], P[i])); if (z) o.push(seg(P[P.length - 1], P[0])); return o; };
  const CORNERS = 'rqgPlCx';
  N.corners4 = s => s.k === 'r' ? [[s.p[0][0], s.p[0][1]], [s.p[1][0], s.p[0][1]], [s.p[1][0], s.p[1][1]], [s.p[0][0], s.p[1][1]]]
    : [s.p[0], s.p[1], s.p[2], add(s.p[0], sub(s.p[2], s.p[1]))];
  N.polyPts = s => { const r = dist(s.p[0], s.p[1]), a = ang(s.p[0], s.p[1]), o = []; for (let i = 0; i < s.n; i++) o.push(at(s.p[0], r, a + i * TAU / s.n)); return o; };
  const slotR = s => Math.abs(cross(unit(s.p[0], s.p[1]), sub(s.p[2], s.p[0])));
  N.slotR = slotR;
  function splinePts(P, z, n) {
    if (P.length === 2) return P.slice();
    n = n || 14; const o = [], m = P.length, g = i => z ? P[(i + m) % m] : i < 0 ? add(P[0], sub(P[0], P[1])) : i >= m ? add(P[m - 1], sub(P[m - 1], P[m - 2])) : P[i];
    for (let i = 0; i < (z ? m : m - 1); i++) {
      const p0 = g(i - 1), p1 = g(i), p2 = g(i + 1), p3 = g(i + 2), a = Math.sqrt(dist(p0, p1)) || 1e-3, b = Math.sqrt(dist(p1, p2)) || 1e-3, c = Math.sqrt(dist(p2, p3)) || 1e-3;
      const T = (x0, x1, x2, x3) => { const m1 = b * ((x1 - x0) / a - (x2 - x0) / (a + b) + (x2 - x1) / b), m2 = b * ((x2 - x1) / b - (x3 - x1) / (b + c) + (x3 - x2) / c); return [m1, m2]; };
      const X = T(p0[0], p1[0], p2[0], p3[0]), Y = T(p0[1], p1[1], p2[1], p3[1]);
      for (let k = 0; k < n; k++) {
        const t = k / n, t2 = t * t, t3 = t2 * t, h0 = 2 * t3 - 3 * t2 + 1, h1 = t3 - 2 * t2 + t, h2 = -2 * t3 + 3 * t2, h3 = t3 - t2;
        o.push([h0 * p1[0] + h1 * X[0] + h2 * p2[0] + h3 * X[1], h0 * p1[1] + h1 * Y[0] + h2 * p2[1] + h3 * Y[1]]);
      }
    }
    if (!z) o.push(P[m - 1].slice());
    return o;
  }
  const ellPts = (s, n) => { const c = s.p[0], U = sub(s.p[1], c), u = unit(c, s.p[1]), h = cross(u, sub(s.p[2], c)), V = [-u[1] * h, u[0] * h], o = []; n = n || 72;
    for (let i = 0; i < n; i++) { const t = i / n * TAU; o.push(add(add(c, U, Math.cos(t)), V, Math.sin(t))); } return o; };
  N.isClosed = s => 'rcqgeo'.indexOf(s.k) >= 0 || !!s.z;
  N.prims = function (s) {
    if (!s) return [];
    if (s.pts) return chain(s.pts);                          // a freehand line
    switch (s.k) {
      case 'l': case 'C': case 'x': return [seg(s.p[0], s.p[1])];
      case 'r': case 'q': return chain(N.corners4(s), 1);
      case 'g': return chain(N.polyPts(s), 1);
      case 'P': return chain(s.p, s.z);
      case 'c': return [{ c: s.p[0], r: dist(s.p[0], s.p[1]), a0: ang(s.p[0], s.p[1]), sw: TAU }];
      case 'a': return [arc3(s.p)];
      case 'o': { const r = slotR(s), u = unit(s.p[0], s.p[1]), n = [-u[1] * r, u[0] * r], a = ang([0, 0], n);
        return [seg(sub(s.p[0], n), sub(s.p[1], n)), { c: s.p[1], r, a0: a + Math.PI, sw: Math.PI }, seg(add(s.p[1], n), add(s.p[0], n)), { c: s.p[0], r, a0: a, sw: Math.PI }]; }
      case 'e': return chain(ellPts(s), 1);
      case 's': return chain(splinePts(s.p, s.z), s.z);
    }
    return [];
  };
  // ---------- outline as points, hits, extents (the old three kinds stay as logic.js has them) ----------
  const oldPts = N.shapePts, oldHit = N.shapeHit, oldExt = N.shapeExtent, oldText = N.shapeText, oldSnap = N.shapeSnapPoints, oldPay = N.shapesPayload;
  const old3 = s => s.k === 'l' || s.k === 'r' || s.k === 'c';
  N.shapePts = function (s, n) {
    if (old3(s)) return oldPts(s, n);
    if (s.k === 'p' || s.k === 'n' || s.k === 'N') return s.p.map(q => q.slice());
    const out = [];
    N.prims(s).forEach((q, i) => { const m = q.c ? Math.max(2, Math.ceil(Math.abs(q.sw) / TAU * (n || 64))) : 1; for (let k = i ? 1 : 0; k <= m; k++) out.push(pt(q, k / m)); });
    return out;
  };
  const lines = s => String(s.tx || '').split('\n');
  N.noteBox = function (s) {   // the text of a leader (right of its bend) or a notes block (down from its corner)
    const T = lines(s), w = Math.max(...T.map(t => t.length)) * s.sz * 0.6 + s.sz * 0.4, h = T.length * s.sz * 1.3;
    if (s.k === 'N') return { x: s.p[0][0], y: s.p[0][1], w, h };
    const left = s.p[1][0] < s.p[0][0];
    return { x: left ? s.p[1][0] - w - s.sz * 0.5 : s.p[1][0] + s.sz * 0.5, y: s.p[1][1] - h / 2, w, h, left };
  };
  N.shapeHit = function (s, p, scale) {
    if (!isDraw(s)) return false;
    if (old3(s)) return oldHit(s, p, scale);
    const tol = 14 / (scale || 1);
    if (s.k === 'n' || s.k === 'N') { const b = N.noteBox(s); if (p[0] > b.x - 4 && p[0] < b.x + b.w + 4 && p[1] > b.y - 4 && p[1] < b.y + b.h + 4) return true; if (s.k === 'N') return false; }
    if (s.k === 'p') return dist(s.p[0], p) < tol;
    const P = N.shapePts(s);
    for (let i = 1; i < P.length; i++) if (N.segDist(p, P[i - 1], P[i]) < tol) return true;
    return false;
  };
  N.shapeExtent = function (s) {
    if (!isDraw(s)) return [];
    if (s.k === 'n' || s.k === 'N') { const b = N.noteBox(s); return s.p.concat([[b.x, b.y], [b.x + b.w, b.y + b.h]]); }
    return old3(s) ? oldExt(s) : N.shapePts(s);
  };
  // distance from p to the outline (sketch px): the closest shape wins a tap
  N.shapeDist = function (s, p) {
    if (s.k === 'p') return dist(s.p[0], p);
    if (s.k === 'N' || s.k === 'n') return N.shapeHit(s, p, 1e3) ? 0 : N.segDist(p, s.p[0], s.p[s.p.length - 1]);
    return N.prims(s).reduce((b, q) => Math.min(b, near(q, p).d), Infinity);
  };
  N.shapeText = function (s, u) {
    if (old3(s)) return oldText(s, u);
    const f = x => N.fmtLen(x / PX, u), U = ' ' + N.unitName(u), nm = N.GEO_NAME[s.k] || 'Shape';
    if (isLin(s)) return nm + ' ' + f(dist(s.p[0], s.p[1])) + U;
    if (s.k === 'a') { const A = arc3(s.p); return 'Arc R' + f(A.r) + U + ', ' + N.fmtNum(Math.abs(A.sw) * 180 / Math.PI) + '\u00b0'; }
    if (s.k === 'q') return 'Rectangle ' + f(dist(s.p[0], s.p[1])) + ' x ' + f(dist(s.p[1], s.p[2])) + U;
    if (s.k === 'e') return 'Ellipse ' + f(2 * dist(s.p[0], s.p[1])) + ' x ' + f(2 * slotR(s)) + U;
    if (s.k === 'g') return 'Polygon, ' + s.n + ' sides, ' + f(2 * dist(s.p[0], s.p[1])) + U + ' across corners';
    if (s.k === 'o') return 'Slot ' + f(dist(s.p[0], s.p[1])) + ' between centers, ' + f(2 * slotR(s)) + ' wide' + U;
    if (s.k === 'P' || s.k === 's') return nm + ', ' + s.p.length + ' points, ' + f(N.prims(s).reduce((a, q) => a + plen(q), 0)) + U + ' long';
    return nm;
  };
  // ---------- snaps ----------
  // the points a shape offers: t = end | mid | center | quad
  N.snapTargets = function (s) {
    const o = [], put = (p, t) => o.push({ p, t, k: 'end' });
    if (!isDraw(s) || s.k === 'N') return o;
    if (s.k === 'n') { put(s.p[0], 'end'); return o; }
    if (s.k === 'p') { put(s.p[0], 'end'); return o; }
    if (s.k === 'c' || s.k === 'e') { put(s.p[0], 'center'); if (s.k === 'c') { const r = dist(s.p[0], s.p[1]); [[r, 0], [0, r], [-r, 0], [0, -r]].forEach(d => put(add(s.p[0], d), 'quad')); }
      else { const v = sub(s.p[1], s.p[0]); put(s.p[1], 'quad'); put(sub(s.p[0], v), 'quad'); const u = unit(s.p[0], s.p[1]), h = cross(u, sub(s.p[2], s.p[0])), n = [-u[1] * h, u[0] * h]; put(add(s.p[0], n), 'quad'); put(sub(s.p[0], n), 'quad'); }
      return o; }
    if (s.k === 's') { s.p.forEach(q => put(q, 'end')); return o; }
    if (s.k === 'a') { const A = arc3(s.p); put(s.p[0], 'end'); put(s.p[2], 'end'); put(pt(A, 0.5), 'mid'); put(A.c, 'center'); return o; }
    N.prims(s).forEach(q => { put(pa(q), 'end'); put(pb(q), 'end'); if (!q.c) put(pt(q, 0.5), 'mid'); else put(q.c, 'center'); });
    if (s.k === 'r' || s.k === 'q') { const c = N.corners4(s); put(mid(c[0], c[2]), 'center'); }
    if (s.k === 'g') put(s.p[0], 'center');
    return o;
  };
  N.shapeSnapPoints = s => old3(s) ? oldSnap(s) : N.snapTargets(s).map(q => ({ p: q.p.slice(), k: q.t === 'center' ? 'center' : 'end' }));
  function near(q, p) {   // nearest point on a piece: {u, d, q}
    if (!q.c) { const v = sub(q.b, q.a), L = dot(v, v), u = L ? Math.max(0, Math.min(1, dot(sub(p, q.a), v) / L)) : 0, m = lerp(q.a, q.b, u); return { u, d: dist(m, p), q: m }; }
    const s = q.sw < 0 ? -1 : 1, d = norm((ang(q.c, p) - q.a0) * s), S = Math.abs(q.sw), u = d <= S ? d / S : (d - S < TAU - d ? 1 : 0), m = pt(q, u);
    return { u, d: dist(m, p), q: m };
  }
  N.pathNear = near;
  const arcU = (q, p) => { const s = q.sw < 0 ? -1 : 1, S = Math.abs(q.sw), d = norm((ang(q.c, p) - q.a0) * s); return d <= S + 1e-6 ? Math.min(1, d / S) : TAU - d < 1e-6 ? 0 : null; };
  // where piece q (its line or circle carried on when open = 1) meets piece w: [{u, p}] with u on q
  function meet(q, w, open) {
    const o = [], S = 1e-7;
    if (!q.c && !w.c) {
      const r = sub(q.b, q.a), s = sub(w.b, w.a), d = cross(r, s), e = sub(w.a, q.a);
      if (Math.abs(d) < 1e-9 * (Math.hypot(...r) * Math.hypot(...s) + 1)) return o;
      const u = cross(e, s) / d, v = cross(e, r) / d;
      if ((open || (u >= -S && u <= 1 + S)) && v >= -S && v <= 1 + S) o.push({ u, p: add(q.a, r, u) });
    } else if (!q.c || !w.c) {
      const L = q.c ? w : q, A = q.c ? q : w, r = sub(L.b, L.a), f = sub(L.a, A.c), a = dot(r, r), b = 2 * dot(f, r), c = dot(f, f) - A.r * A.r, D = b * b - 4 * a * c;
      if (a < 1e-12 || D < -1e-6 * a * A.r * A.r) return o;
      const h = Math.sqrt(Math.max(0, D));
      (h < 1e-9 ? [0] : [-h, h]).forEach(x => {
        const u = (-b + x) / (2 * a), p = add(L.a, r, u), v = arcU(A, p), on = u >= -S && u <= 1 + S;
        if (q.c) { if (on && (open || v !== null)) o.push({ u: v === null ? NaN : v, p }); } else if ((open || on) && v !== null) o.push({ u, p });
      });
    } else {
      const d = dist(q.c, w.c); if (d < 1e-6 || d > q.r + w.r + 1e-4 || d < Math.abs(q.r - w.r) - 1e-4) return o;
      const a = (q.r * q.r - w.r * w.r + d * d) / (2 * d), h = Math.sqrt(Math.max(0, q.r * q.r - a * a)), u = unit(q.c, w.c), m = add(q.c, u, a);
      (h < 1e-3 ? [0] : [-h, h]).forEach(x => { const p = add(m, [-u[1], u[0]], x), v = arcU(q, p); if (arcU(w, p) !== null && (open || v !== null)) o.push({ u: v === null ? NaN : v, p }); });
    }
    return o;
  }
  N.meet = meet;
  // the best snap for p. o: {targets: [{p, t}], prims: [...], from: the last point or null, on: {end, mid, center, quad, int, perp, tan, near, grid, ortho, infer, polar: 0|15|30|45},
  //   rad (sketch px), grid(p) -> p}.  -> {p, k: what it caught or null, guides: [[a, b], ...]}
  N.SNAPS = { end: 'Endpoint', mid: 'Midpoint', center: 'Center', int: 'Intersection', quad: 'Quadrant', perp: 'Perpendicular', tan: 'Tangent', near: 'Nearest', grid: 'Grid' };
  N.findSnap = function (p, o) {
    const on = o.on, R = o.rad, from = o.from; let best = null, bd = Infinity;
    const take = (q, k, w) => { const d = dist(p, q); if (d <= R && d * w < bd) { bd = d * w; best = { p: q.slice(), k, guides: [] }; } };
    for (const t of o.targets) if (on[t.t]) take(t.p, t.t, t.t === 'end' ? 0.8 : 1);
    const nr = on.int || on.perp || on.tan || on.near ? o.prims.filter(q => near(q, p).d <= R * 1.5).slice(0, 40) : [];
    if (on.int) for (let i = 0; i < nr.length; i++) for (let j = i + 1; j < nr.length; j++) meet(nr[i], nr[j]).forEach(m => take(m.p, 'int', 0.85));
    if (from) for (const q of nr) {
      if (on.perp) { const f = q.c ? at(q.c, q.r, ang(q.c, from)) : add(q.a, unit(q.a, q.b), dot(sub(from, q.a), unit(q.a, q.b))); if (dist(f, from) > 1 && near(q, f).d < 0.01) take(f, 'perp', 1.1); }
      if (on.tan && q.c) { const d = dist(from, q.c); if (d > q.r + 0.5) { const a = ang(q.c, from), b = Math.acos(q.r / d); [a - b, a + b].forEach(x => { const f = at(q.c, q.r, x); if (near(q, f).d < 0.01) take(f, 'tan', 1.05); }); } }
    }
    if (best) return best;
    if (on.near) { for (const q of nr) { const n = near(q, p); if (n.d <= R * 0.7) take(n.q, 'near', 1); } if (best) return best; }
    const G = [];
    if (from && (on.ortho || on.polar) && dist(from, p) > 1) {   // ortho locks the direction; polar pulls onto the nearest step
      const st = on.ortho ? Math.PI / 2 : on.polar * Math.PI / 180, a = ang(from, p), b = Math.round(a / st) * st;
      if (on.ortho || Math.abs(a - b) < 4 * Math.PI / 180) {
        const u = [Math.cos(b), Math.sin(b)]; let L = dot(sub(p, from), u);
        if (on.grid) { const g = o.grid(p), gx = Math.abs(u[0]) > 1 - 1e-9, gy = Math.abs(u[1]) > 1 - 1e-9; if (gx || gy) L = dot(sub(g, from), u); }
        const q = add(from, u, L);
        return { p: q, k: on.ortho ? 'ortho' : 'polar', guides: [[add(q, u, -4000), add(q, u, 4000)]] };
      }
    }
    const q = on.grid ? o.grid(p) : p.slice(); let k = on.grid ? 'grid' : null;
    if (on.infer) {   // in line with a point of another shape, straight across or straight up
      const T = o.targets.filter(t => t.t !== 'quad' && !t.free).concat(from ? [{ p: from }] : []), r = R * 0.4;
      for (const ax of [0, 1]) { let b = null, d = r; for (const t of T) { const e = Math.abs(t.p[ax] - p[ax]); if (e < d && dist(t.p, p) > R) { d = e; b = t; } }
        if (b && (!on.grid || Math.abs(b.p[ax] - q[ax]) > 0.01)) { q[ax] = b.p[ax]; k = 'infer'; }
        if (b) G.push([b.p.slice(), q]); }
    }
    return { p: q, k, guides: G };
  };

  // ---------- cutting: a stretch [from, to] of a path (position = piece number + fraction) as new shapes ----------
  const softKind = s => !!s.pts || s.k === 'e' || s.k === 's';
  function piece(s, Q, from, to) {
    const n = Q.length, run = [], out = []; let P = null;
    const soft = softKind(s);
    for (let i = Math.floor(from + EPS); i < to - EPS; i++) {
      const q = Q[i % n], u0 = Math.max(0, from - i), u1 = Math.min(1, to - i);
      if (u1 - u0 < 1e-7) continue;
      if (q.c) { P = null; run.push({ A: { c: q.c, r: q.r, a0: q.a0 + q.sw * u0, sw: q.sw * (u1 - u0) } }); }
      else { const a = pt(q, u0), b = pt(q, u1); if (P) P.push(b); else run.push({ P: P = [a, b] }); }
    }
    for (const r of run) {
      if (r.A) { if (Math.abs(r.A.sw) * r.A.r > 0.4) out.push(mk('a', arcP(r.A), s)); continue; }
      let L = r.P.filter((q, i) => !i || dist(q, r.P[i - 1]) > 1e-6);
      if (L.length < 2 || chain(L).reduce((a, q) => a + plen(q), 0) < 0.4) continue;
      if (s.pts) out.push({ pts: L });
      else if (soft) { const m = Math.min(24, Math.max(2, Math.ceil(L.length / 5))), W = []; for (let i = 0; i <= m; i++) W.push(L[Math.round(i / m * (L.length - 1))]); out.push(mk('s', W.filter((q, i) => !i || dist(q, W[i - 1]) > 0.5), s)); }
      else out.push(L.length === 2 ? mk(isLin(s) ? s.k : 'l', L, s) : mk('P', L, s));
    }
    return out;
  }
  function posOn(Q, p) { let b = Infinity, x = 0; Q.forEach((q, i) => { const n = near(q, p); if (n.d < b) { b = n.d; x = i + n.u; } }); return { pos: x, d: b }; }
  N.pathPos = (s, p) => posOn(N.prims(s), p);
  // trim at p: the stretch around p goes, back to the nearest crossing (or corner) each side. others = shapes / freehand lines {pts}. -> pieces left
  N.trimShape = function (s, p, others) {
    if (s.pts) return N.strokeTrim(s.pts, p, others.map(o => o.pts || N.shapePts(o))).map(pts => ({ pts }));
    const Q = N.prims(s), n = Q.length, z = s.pts ? false : N.isClosed(s), x = posOn(Q, p).pos, soft = softKind(s), cuts = [];
    if (!n) return [];
    const W = [].concat(...others.map(N.prims));
    Q.forEach((q, i) => { W.forEach(w => meet(q, w).forEach(m => cuts.push(i + Math.max(0, Math.min(1, m.u)))));
      if (soft || s.k === 'P') Q.forEach((w, j) => { const g = Math.abs(i - j); if (g > 1 && !(z && g === n - 1)) meet(q, w).forEach(m => cuts.push(i + m.u)); });
      if (!soft && i) cuts.push(i); });
    if (z && !soft && n > 1) cuts.push(0);
    cuts.sort((a, b) => a - b);
    let lo = null, hi = null;
    cuts.forEach(c => { if (c <= x) lo = c; else if (hi === null) hi = c; });
    if (z) {
      if (!cuts.length) return [];
      if (lo === null) lo = cuts[cuts.length - 1] - n;
      if (hi === null) hi = cuts[0] + n;
      return hi - lo > n - 1e-6 ? [] : piece(s, Q, hi % n, (hi % n) + n - (hi - lo));
    }
    return (lo !== null ? piece(s, Q, 0, lo) : []).concat(hi !== null ? piece(s, Q, hi, n) : []);
  };
  // the end nearest p runs on to the first thing in its way. -> the longer shape, or null
  N.extendShape = function (s, p, others) {
    if (!(isLin(s) || s.k === 'a' || (s.k === 'P' && !s.z))) return null;
    const W = [].concat(...others.map(N.prims)), P = s.p.map(q => q.slice()), n = P.length - 1, last = dist(p, P[n]) < dist(p, P[0]);
    if (s.k === 'a') {
      const A = arc3(P), dir = (A.sw < 0 ? -1 : 1) * (last ? 1 : -1), e = ang(A.c, last ? P[2] : P[0]), room = TAU - Math.abs(A.sw); let b = null;
      const full = { c: A.c, r: A.r, a0: 0, sw: TAU };
      W.forEach(w => meet(full, w).forEach(m => { const d = norm((ang(A.c, m.p) - e) * dir); if (d * A.r > 0.5 && d < room - 1e-4 && (b === null || d < b)) b = d; }));
      if (b === null) return null;
      const B = last ? { c: A.c, r: A.r, a0: A.a0, sw: A.sw + b * dir } : { c: A.c, r: A.r, a0: A.a0 + b * dir, sw: A.sw - b * dir };
      return Object.assign({}, s, { p: arcP(B) });
    }
    const q = last ? seg(P[n - 1], P[n]) : seg(P[1], P[0]), L = plen(q); let b = null;
    W.forEach(w => meet(q, w, 1).forEach(m => { const d = (m.u - 1) * L; if (d > 0.05 && (b === null || d < b.d)) b = { d, p: m.p }; }));
    if (!b) return null;
    P[last ? n : 0] = b.p;
    return Object.assign({}, s, { p: P });
  };
  // split at the point nearest p. A closed outline opens there; a circle becomes 2 half circles
  N.breakShape = function (s, p) {
    const Q = N.prims(s), n = Q.length, x = posOn(Q, p).pos;
    if (!n) return null;
    if (s.k === 'c') return [0, 0.5].map(d => mk('a', arcP({ c: Q[0].c, r: Q[0].r, a0: Q[0].a0 + Q[0].sw * (x + d), sw: Math.PI }), s));
    if (!s.pts && N.isClosed(s)) return piece(s, Q, x, x + n);
    if (x < 1e-3 || x > n - 1e-3) return null;
    return piece(s, Q, 0, x).concat(piece(s, Q, x, n));
  };
  const openPts = s => isLin(s) || (s.k === 'P' && !s.z) ? s.p : null;
  // two into one: lines in line, arcs of one circle, or ends that touch. -> a shape or null
  N.joinShapes = function (a, b, tol) {
    tol = tol || 3;
    if (isLin(a) && isLin(b)) {
      const u = unit(a.p[0], a.p[1]), off = q => Math.abs(cross(u, sub(q, a.p[0]))), T = a.p.concat(b.p).map(q => dot(sub(q, a.p[0]), u));
      if (Math.max(off(b.p[0]), off(b.p[1])) < 0.5) { const lo = Math.min(...T), hi = Math.max(...T); return Object.assign({}, a, { p: [add(a.p[0], u, lo), add(a.p[0], u, hi)] }); }
    }
    if (a.k === 'a' && b.k === 'a') {
      const A = arc3(a.p), B = arc3(b.p);
      if (dist(A.c, B.c) < 1 && Math.abs(A.r - B.r) < 1) {
        const f = A.sw < 0 ? { a0: A.a0 + A.sw, sw: -A.sw } : A, g = B.sw < 0 ? { a0: B.a0 + B.sw, sw: -B.sw } : B, fit = (X, Y) => { const d = norm(Y.a0 - X.a0); return d * A.r <= X.sw * A.r + tol ? { a0: X.a0, sw: d + Y.sw } : null; };
        const J = fit(f, g) || fit(g, f);
        if (J) return J.sw >= TAU - tol / A.r ? mk('c', [A.c, a.p[0]], a) : Object.assign({}, a, { p: arcP({ c: A.c, r: A.r, a0: J.a0, sw: J.sw }) });
      }
      return null;
    }
    let P = openPts(a), Q = openPts(b);
    if (!P || !Q) return null;
    P = P.slice(); Q = Q.slice();
    const e = x => x[x.length - 1], c = [[dist(e(P), Q[0]), 0, 0], [dist(e(P), e(Q)), 0, 1], [dist(P[0], Q[0]), 1, 0], [dist(P[0], e(Q)), 1, 1]].sort((x, y) => x[0] - y[0])[0];
    if (c[0] > tol) return null;
    if (c[1]) P.reverse(); if (c[2]) Q.reverse();
    const J = P.concat(Q.slice(1)), z = J.length > 3 && dist(J[0], e(J)) <= tol;
    if (z) J.pop();
    return mk('P', J, a, z ? { z: 1 } : null);
  };
  N.explodeShape = function (s) {
    if (s.k === 'n' || s.k === 'N' || s.k === 'p') return null;
    const Q = N.prims(s); if (Q.length < 2) return null;
    if (s.k === 'e' || s.k === 's') return null;
    return Q.map(q => q.c ? mk('a', arcP(q), s) : mk('l', [q.a, q.b], s));
  };

  // ---------- corners: fillet (r) and chamfer (d) ----------
  // straight pieces of the shapes that end in a corner near p: {s1, i1, s2, i2, X} (s = shape, i = its corner point's index), or null
  const outline = s => s.k === 'r' || s.k === 'q' ? { P: N.corners4(s), z: 1 } : s.k === 'g' ? { P: N.polyPts(s), z: 1 } : s.k === 'P' ? { P: s.p, z: !!s.z } : isLin(s) ? { P: s.p, z: false } : null;
  N.cornerAt = function (shapes, p, rad) {
    let best = null, bd = rad; const E = [];
    shapes.forEach(s => { const o = outline(s); if (!o) return; const n = o.P.length;
      o.P.forEach((q, i) => { const inner = o.z || (i > 0 && i < n - 1), d = dist(q, p); if (inner && d < bd) { bd = d; best = { s1: s, i, X: q }; } if (!inner && d < rad) E.push({ s, i, q, d }); }); });
    for (let i = 0; i < E.length; i++) for (let j = i + 1; j < E.length; j++) if (E[i].s !== E[j].s && dist(E[i].q, E[j].q) < 2 && Math.max(E[i].d, E[j].d) < bd) { bd = Math.max(E[i].d, E[j].d); best = { s1: E[i].s, i: E[i].i, s2: E[j].s, j: E[j].i, X: E[i].q }; }
    return best;
  };
  function cornerCut(X, e1, e2, r, cham) {   // from corner X toward e1 and e2 -> {T1, T2, add} or a reason
    const d1 = unit(X, e1), d2 = unit(X, e2), th = Math.acos(Math.max(-1, Math.min(1, dot(d1, d2))));
    if (th < 0.01 || th > Math.PI - 0.01) return 'Those 2 lines run straight on: no corner.';
    const t = cham ? r : r / Math.tan(th / 2);
    if (t > dist(X, e1) + 1e-6 || t > dist(X, e2) + 1e-6) return 'too big';
    const T1 = add(X, d1, t), T2 = add(X, d2, t);
    if (cham) return { T1, T2, k: 'l', p: [T1, T2] };
    const b = unit([0, 0], add(d1, d2)), c = add(X, b, r / Math.sin(th / 2));
    return { T1, T2, k: 'a', p: [T1, add(c, b, -r), T2] };
  }
  // fillet / chamfer the corner found by cornerAt: {del: [ids], put: [shapes, a kept one with its id]} or a reason (text)
  N.filletCorner = function (c, r, cham) {
    if (!c.s2) {   // inside one outline
      const o = outline(c.s1), P = o.P, n = P.length, i = c.i, x = cornerCut(P[i], P[(i - 1 + n) % n], P[(i + 1) % n], r, cham);
      if (typeof x === 'string') return x;
      const put = [], a = mk(x.k, x.p, c.s1);
      const push = L => { L = L.filter((q, k) => !k || dist(q, L[k - 1]) > 0.05); if (L.length > 1) put.push(mk(L.length === 2 ? 'l' : 'P', L, c.s1)); };
      if (o.z) push([x.T2].concat(Array.from({ length: n - 1 }, (_, k) => P[(i + 1 + k) % n]), [x.T1]));
      else { push(P.slice(0, i).concat([x.T1])); push([x.T2].concat(P.slice(i + 1))); }
      if (cham && o.z) { const Z = put[0].p.slice(0, -1).concat([x.T1]); return { put: [mk('P', Z, c.s1, { z: 1, id: c.s1.id })], del: [] }; }
      if (put.length) put[0].id = c.s1.id;
      put.push(a);
      return { put, del: put[0].id ? [] : [c.s1.id] };
    }
    const nb = (s, i) => s.p[i === 0 ? 1 : i - 1], x = cornerCut(c.X, nb(c.s1, c.i), nb(c.s2, c.j), r, cham);
    if (typeof x === 'string') return x;
    return done2(c.s1, c.i, x.T1, c.s2, c.j, x.T2, x);
  };
  function done2(s1, i, T1, s2, j, T2, x) {
    const put = [], del = [], end = (s, k, T) => { const P = s.p.map(q => q.slice()); P[k] = T; if (P.length === 2 && dist(P[0], P[1]) < 0.05) del.push(s.id); else put.push(Object.assign({}, s, { p: P })); };
    end(s1, i, T1); end(s2, j, T2); put.push(mk(x.k, x.p, Object.assign({}, s1, { t: 0 })));
    return { put, del };
  }
  // two straight lines tapped at t1 and t2, whether or not they meet: they are carried on or cut back to the corner
  N.filletLines = function (s1, t1, s2, t2, r, cham) {
    if (!isLin(s1) || !isLin(s2)) return 'Tap a corner, or 2 straight lines.';
    const a = seg(s1.p[0], s1.p[1]), b = seg(s2.p[0], s2.p[1]), u = unit(a.a, a.b), w = unit(b.a, b.b), d = cross(u, w);
    if (Math.abs(d) < 0.01) return 'Those 2 lines are parallel: no corner.';
    const X = add(a.a, u, cross(sub(b.a, a.a), w) / d), keep = (q, v, t) => { const s = dot(sub(t, X), v) < 0 ? -1 : 1, da = dot(sub(q.a, X), v) * s, db = dot(sub(q.b, X), v) * s; return da > db ? [0, 1] : [1, 0]; };
    const k1 = keep(a, u, t1), k2 = keep(b, w, t2), x = cornerCut(X, s1.p[k1[0]], s2.p[k2[0]], r, cham);
    if (typeof x === 'string') return x;
    return done2(s1, k1[1], x.T1, s2, k2[1], x.T2, x);
  };

  // ---------- offset by d (sketch px) to the side where q is ----------
  N.offsetShape = function (s, d, q) {
    const Q = N.prims(s); if (!Q.length) return null;
    if (isRound(s) || s.k === 'o') {
      const A = s.k === 'o' ? { r: slotR(s) } : Q[0], out = s.k === 'o' ? !N.inside(q, N.shapePts(s)) : dist(A.c, q) > A.r, r = A.r + (out ? d : -d);
      if (r < 0.5) return null;
      if (s.k === 'c') return mk('c', [A.c, [A.c[0] + r, A.c[1]]], s);
      if (s.k === 'a') return mk('a', arcP({ c: A.c, r, a0: A.a0, sw: A.sw }), s);
      const u = unit(s.p[0], s.p[1]); return mk('o', [s.p[0], s.p[1], add(s.p[0], [-u[1], u[0]], r)], s);
    }
    const soft = softKind(s), z = !s.pts && N.isClosed(s), P = z ? Q.map(x => x.a) : [Q[0].a].concat(Q.map(x => x.b)), n = P.length;
    let S;   // +1 = left of travel (in screen axes)
    if (z) S = (N.inside(q, P) ? 1 : -1) * (N.area(P) > 0 ? 1 : -1);
    else { const x = posOn(Q, q), k = Q[Math.min(Q.length - 1, Math.floor(x.pos))]; S = cross(sub(k.b, k.a), sub(q, k.a)) > 0 ? 1 : -1; }
    const nrm = (a, b) => { const u = unit(a, b); return [-u[1] * S, u[0] * S]; }, R = [];
    for (let i = 0; i < n; i++) {
      const a = z || i ? nrm(P[(i - 1 + n) % n], P[i]) : null, b = z || i < n - 1 ? nrm(P[i], P[(i + 1) % n]) : null, m = a && b ? add(a, b) : a || b, k = a && b ? 2 / Math.max(0.2, dot(m, m)) : 1;
      R.push(add(P[i], m, d * k));
    }
    if (z && N.area(R) * N.area(P) <= 0) return null;
    if (z) for (let i = 0; i < n; i++) if (!soft && dot(sub(R[(i + 1) % n], R[i]), sub(P[(i + 1) % n], P[i])) <= 0) return null;
    if (s.k === 'r') return mk('r', [R[0], R[2]], s);
    if (s.k === 'q') return mk('q', [R[0], R[1], R[2]], s);
    if (s.k === 'g') return mk('g', [s.p[0], R[0]], s, { n: s.n });
    if (soft) { const m = Math.min(z ? 24 : 32, Math.max(3, Math.ceil(n / 4))), W = []; for (let i = 0; i <= m - (z ? 1 : 0); i++) W.push(R[Math.min(n - 1, Math.round(i / m * (z ? n : n - 1)))]); return mk('s', W, s.pts ? { c: s.c, f: s.f, L: s.L } : s, z ? { z: 1 } : null); }
    return mk(s.k === 'P' ? 'P' : s.k, R, s, s.z ? { z: 1 } : null);
  };

  // ---------- move, turn, scale, flip: fn maps a point; m = {rot: radians, k: scale, flip: true} ----------
  N.xfMove = (dx, dy) => ({ fn: p => [p[0] + dx, p[1] + dy], rot: 0, k: 1 });
  N.xfRotate = (c, a) => { const s = Math.sin(a), o = Math.cos(a), q = Math.abs(s) < 1e-12 ? 0 : s, w = Math.abs(o) < 1e-12 ? 0 : o; return { fn: p => { const v = sub(p, c); return [c[0] + v[0] * w - v[1] * q, c[1] + v[0] * q + v[1] * w]; }, rot: a, k: 1 }; };
  N.xfScale = (c, k) => ({ fn: p => add(c, sub(p, c), k), rot: 0, k });
  N.xfMirror = (a, b) => { const u = unit(a, b); return { fn: p => { const v = sub(p, a), t = dot(v, u), f = add(a, u, t); return add(f, sub(f, p)); }, rot: 2 * Math.atan2(u[1], u[0]), k: 1, flip: true }; };
  N.mapShape = function (s, T) {
    const o = Object.assign({}, s, { p: s.p.map(T.fn) });
    if (s.k === 'r') { const c = N.corners4(s).map(T.fn), on = Math.abs(c[0][0] - c[1][0]) < 1e-6 || Math.abs(c[0][1] - c[1][1]) < 1e-6; if (on) o.p = [c[0], c[2]]; else { o.k = 'q'; o.p = [c[0], c[1], c[2]]; } }
    if (s.sz) o.sz = Math.max(4, Math.round(s.sz * T.k));
    return o;
  };
  N.mapDim = function (d, T) {   // a turned horizontal size is no longer horizontal
    const o = Object.assign({}, d, { p: d.p.map(T.fn), q: T.fn(d.q) }), q = Math.round(T.rot / (Math.PI / 2));
    if ((d.k === 'h' || d.k === 'v') && T.rot) { if (Math.abs(T.rot - q * Math.PI / 2) < 1e-6) { if (q % 2) o.k = d.k === 'h' ? 'v' : 'h'; } else o.k = 'a'; }
    return o;
  };

  // ---------- handles: the points of a shape you can grab. set(q) -> the new shape ----------
  N.handles = function (s) {
    const H = [], w = (p, set, i, end) => H.push({ p: p.slice(), set, i, end: !!end }), rep = i => q => Object.assign({}, s, { p: s.p.map((x, j) => j === i ? q : x) });
    if (!isDraw(s)) return H;
    if (s.k === 'r') { N.corners4(s).forEach((c, i) => w(c, q => { const o = N.corners4(s)[(i + 2) % 4]; return Object.assign({}, s, { p: [o, q] }); }, i)); return H; }
    if (s.k === 'q') { N.corners4(s).forEach((c, i) => w(c, q => { const C = N.corners4(s), o = C[(i + 2) % 4], u = unit(s.p[0], s.p[1]), v = sub(q, o), a = add(o, u, dot(v, u)); return Object.assign({}, s, { p: [o, a, q] }); }, i)); return H; }
    if (s.k === 'c') { w(s.p[0], q => N.mapShape(s, N.xfMove(q[0] - s.p[0][0], q[1] - s.p[0][1])), 0); const r = dist(s.p[0], s.p[1]); [[1, 0], [0, 1], [-1, 0], [0, -1]].forEach((d, i) => w(add(s.p[0], d, r), rep(1), 1)); return H; }
    if (s.k === 'g') { w(s.p[0], q => N.mapShape(s, N.xfMove(q[0] - s.p[0][0], q[1] - s.p[0][1])), 0); N.polyPts(s).forEach((c, i) => w(c, q => Object.assign({}, s, { p: [s.p[0], add(s.p[0], [Math.cos(ang(s.p[0], q) - i * TAU / s.n), Math.sin(ang(s.p[0], q) - i * TAU / s.n)], dist(s.p[0], q))] }), i + 1)); return H; }
    if (s.k === 'a') { [0, 1, 2].forEach(i => w(i === 1 ? pt(arc3(s.p), 0.5) : s.p[i], q => {
      if (i === 1) return rep(1)(q);
      const A = arc3(s.p), P = [s.p[0], pt(A, 0.5), s.p[2]], f = P[2 - i], c = f, r0 = dist(c, P[i]) || 1, k = dist(c, q) / r0, a = ang(c, q) - ang(c, P[i]);   // the bulge keeps its angle
      const T = N.xfRotate(c, a), m = add(c, sub(T.fn(P[1]), c), k), out = P.slice(); out[i] = q; out[1] = m; return Object.assign({}, s, { p: out }); }, i, i !== 1)); return H; }
    s.p.forEach((c, i) => w(c, rep(i), i, isLin(s) || (s.k === 'P' && !s.z && (i === 0 || i === s.p.length - 1))));
    return H;
  };
  // the dots Move shows (N-97): real ends and corners only, so a press anywhere else moves the whole shape. A circle, ellipse,
  // slot, point or leader has none; a polygon keeps its corners (not its center), an arc its 2 ends (not the bulge), an open
  // spline its 2 ends (not the control points). Each is one of N.handles(s), so it drags the same way.
  N.cornerHandles = function (s) {
    if (!isDraw(s)) return [];
    const H = N.handles(s);
    if (s.k === 'r' || s.k === 'q' || s.k === 'P' || isLin(s)) return H;
    if (s.k === 'g') return H.slice(1);
    if (s.k === 'a') return H.filter(h => h.end);
    if (s.k === 's' && !N.isClosed(s) && H.length > 1) return [H[0], H[H.length - 1]];
    return [];
  };
  // ---------- push handles (Drag ends): a dot in the middle of each straight side, and one in the middle of a closed shape ----------
  // A side dot moves that side along ONE axis only, across the side (its normal), both of its ends together, length kept; the
  // sides next to it in the same shape stretch to follow. The center dot moves the whole shape freely. Only whole closed shapes
  // (rectangle, turned rectangle, polygon, closed polyline) get a center dot: once trimmed, broken or exploded they are open
  // pieces and plain lines, each line with its own side dot. A circle and a polygon already have a center handle (N.handles).
  // Each: { p, mid: 'side' | 'center', moves: [the corners that move, as they are now], shift(q) -> [dx, dy], set(q) -> the new shape }
  const sideOf = (s, V, i, rebuild) => {
    const a = V[i], b = V[(i + 1) % V.length], m = mid(a, b), u = unit(a, b), n = [-u[1], u[0]];
    const shift = q => { const k = dot(sub(q, m), n); return [n[0] * k, n[1] * k]; };
    return { p: m, mid: 'side', n, moves: [a, b], shift, set: q => { const d = shift(q), W = V.map((v, j) => j === i || j === (i + 1) % V.length ? add(v, d) : v); return rebuild(W); } };
  };
  N.pushHandles = function (s) {
    const H = [];
    if (!isDraw(s) || !Array.isArray(s.p)) return H;
    if (isLin(s)) { if (dist(s.p[0], s.p[1]) > EPS) H.push(sideOf(s, s.p, 0, W => Object.assign({}, s, { p: [W[0], W[1]] }))); return H; }
    let V = null, rebuild = null;
    if (s.k === 'r') { V = N.corners4(s); rebuild = W => Object.assign({}, s, { p: [W[0], W[2]] }); }
    else if (s.k === 'q') { V = N.corners4(s); rebuild = W => Object.assign({}, s, { p: [W[0], W[1], W[2]] }); }
    else if (s.k === 'g') { V = N.polyPts(s); rebuild = W => { const o = Object.assign({}, s, { k: 'P', z: 1, p: W }); delete o.n; return o; }; }   // one side out: no longer regular
    else if (s.k === 'P' && s.z) { V = s.p; rebuild = W => Object.assign({}, s, { p: W }); }
    if (!V) return H;
    V.forEach((v, i) => { if (dist(v, V[(i + 1) % V.length]) > EPS) H.push(sideOf(s, V, i, rebuild)); });
    if (s.k !== 'g') {   // the polygon's own center handle already moves it
      const c = V.reduce((o, v) => [o[0] + v[0] / V.length, o[1] + v[1] / V.length], [0, 0]), shift = q => sub(q, c);
      H.push({ p: c, mid: 'center', moves: V.slice(), shift, set: q => { const d = shift(q); return N.mapShape(s, N.xfMove(d[0], d[1])); } });
    }
    return H;
  };
  // ---------- Move (N-97, N-100): a press inside a closed shape takes all of it; a closed shape turns about its own middle ----------
  // the middle it turns about: where a rectangle's diagonals cross; a circle's, ellipse's or polygon's center; halfway along a slot;
  // else the average of its points (the same middle as the center dot of Drag ends)
  N.shapeCenter = function (s) {
    if (s.k === 'r' || s.k === 'q') { const c = N.corners4(s); return mid(c[0], c[2]); }
    if (s.k === 'c' || s.k === 'e' || s.k === 'g') return s.p[0].slice();
    if (s.k === 'o') return mid(s.p[0], s.p[1]);
    return s.p.reduce((o, v) => [o[0] + v[0] / s.p.length, o[1] + v[1] / s.p.length], [0, 0]);
  };
  // closed and worth a turn handle (a circle looks the same at every angle)
  N.canTurn = s => isDraw(s) && N.isClosed(s) && s.k !== 'c' && Array.isArray(s.p) && s.p.length > 0;
  // the closed shape p is inside, or null: the smallest one, so a circle drawn inside a plate is taken before the plate
  N.insideShape = function (list, p) {
    let best = null, ba = Infinity;
    for (const s of list || []) {
      if (!isDraw(s) || !N.isClosed(s)) continue;
      const P = N.shapePts(s); if (P.length < 3 || !N.inside(p, P)) continue;
      const a = Math.abs(N.area(P)); if (a < ba) { ba = a; best = s; }
    }
    return best;
  };
  // a freehand line pulled by one end: the far end stays, the rest follows
  N.pullStroke = function (pts, last, q) {
    const n = pts.length - 1, L = [0]; for (let i = 1; i <= n; i++) L.push(L[i - 1] + dist(pts[i - 1], pts[i]));
    const T = L[n] || 1, d = sub(q, last ? pts[n] : pts[0]);
    return pts.map((p, i) => add(p, d, last ? L[i] / T : 1 - L[i] / T));
  };

  // ---------- light relations: put right when drawn or edited (no full solver) ----------
  const turnTo = (s, a) => { const m = mid(s.p[0], s.p[1]), h = dist(s.p[0], s.p[1]) / 2, c = ang(s.p[0], s.p[1]), b = Math.cos(a - c) < 0 ? a + Math.PI : a; return Object.assign({}, s, { p: [at(m, -h, b), at(m, h, b)] }); };
  const cr = s => s.k === 'c' ? { c: s.p[0], r: dist(s.p[0], s.p[1]) } : arc3(s.p), shift = (s, d) => N.mapShape(s, N.xfMove(d[0], d[1])), grow = (s, r) => { const A = cr(s); return N.mapShape(s, N.xfScale(A.c, r / A.r)); };
  // which shapes a relation takes: 1 or 2 and what they must be. -> '' or why not
  N.relCheck = function (r, a, b) {
    if (!a) return 'Tap a line or a circle first.';
    if (r === 'f') return '';
    if (r === 'h' || r === 'v') return isLin(a) ? '' : 'Pick a straight line.';
    if (!b) return 'two';
    if (a.id && a.id === b.id) return 'Pick 2 different shapes.';
    if (r === 'l' || r === 't') return isLin(a) && isLin(b) ? '' : 'Pick 2 straight lines.';
    if (r === 'e') return (isLin(a) && isLin(b)) || (isRound(a) && isRound(b)) ? '' : 'Pick 2 lines, or 2 circles or arcs.';
    if (r === 'g') return (isRound(a) || isRound(b)) && (isRound(a) || isLin(a)) && (isRound(b) || isLin(b)) ? '' : 'Pick a circle or arc, and a line or another circle.';
    if (r === 'o') return isRound(a) && isRound(b) ? '' : 'Pick 2 circles or arcs.';
    if (r === 'c') return N.handles(a).length && N.handles(b).length ? '' : 'Pick 2 shapes with ends.';
    return 'Not a relation.';
  };
  // b changed so that relation r with a holds (a stays). r = the relation record; for h, v: b is the line itself
  N.relApply = function (R, a, b) {
    const r = R.r;
    if (r === 'h' || r === 'v') { const s = b, A = s.p[0], B = s.p[1], L = dist(A, B), i = r === 'h' ? 0 : 1, d = (B[i] - A[i]) < 0 ? -L : L; return Object.assign({}, s, { p: [A, r === 'h' ? [A[0] + d, A[1]] : [A[0], A[1] + d]] }); }
    if (r === 'l') return turnTo(b, ang(a.p[0], a.p[1]));
    if (r === 't') return turnTo(b, ang(a.p[0], a.p[1]) + Math.PI / 2);
    if (r === 'e') { if (isRound(a)) return grow(b, cr(a).r); const u = unit(b.p[0], b.p[1]); return Object.assign({}, b, { p: [b.p[0], add(b.p[0], u, dist(a.p[0], a.p[1]))] }); }
    if (r === 'o') return shift(b, sub(cr(a).c, cr(b).c));
    if (r === 'c') { const p = (N.handles(a)[R.i] || N.handles(a)[0]).p, h = N.handles(b)[R.j] || N.handles(b)[0]; return h.set(p); }
    if (r === 'g') {
      if (isLin(a) || isLin(b)) { const L = isLin(a) ? a : b, A = cr(isLin(a) ? b : a), u = unit(L.p[0], L.p[1]), n = [-u[1], u[0]], h = dot(sub(A.c, L.p[0]), n), want = h < 0 ? -A.r : A.r; return shift(b, isLin(a) ? [n[0] * (want - h), n[1] * (want - h)] : [n[0] * (h - want), n[1] * (h - want)]); }
      const A = cr(a), B = cr(b), d = dist(A.c, B.c), inn = Math.abs(d - Math.abs(A.r - B.r)) < Math.abs(d - (A.r + B.r)), w = inn ? Math.abs(A.r - B.r) : A.r + B.r, u = d < 1e-6 ? [1, 0] : unit(A.c, B.c);
      return shift(b, [A.c[0] + u[0] * w - B.c[0], A.c[1] + u[1] * w - B.c[1]]);
    }
    return b;
  };
  const same = (s, o) => s.k === o.k && s.p.every((q, i) => dist(q, o.p[i]) < 1e-3);
  // after some shapes changed: get(id) -> a shape, rels = the relation records, moved = {id: new shape}. -> {id: shape} with every follow-on change,
  // or null when a fixed shape would have to move. A shape that was moved by hand leads; the other one follows.
  N.relax = function (get, rels, moved) {
    const M = Object.assign({}, moved), G = id => M[id] || get(id), fix = {}, lead = Object.keys(moved);
    rels.forEach(R => { if (R.r === 'f') fix[R.a] = 1; });
    if (lead.some(id => fix[id] && !same(get(id) || moved[id], moved[id]))) return null;
    let Qe = lead.slice(), steps = 0; const seen = {}; lead.forEach(id => { seen[id] = 1; });
    while (Qe.length && steps++ < 400) {
      const id = Qe.shift();
      for (const R of rels) {
        if (R.r === 'f' || (R.a !== id && R.b !== id)) continue;
        const a = G(R.a), b = G(R.b);
        if (R.r === 'h' || R.r === 'v') { if (!a || !isLin(a)) continue; const n = N.relApply(R, null, a); if (!same(a, n)) { if (fix[R.a]) return null; M[R.a] = n; if (!seen[R.a]) { seen[R.a] = 1; Qe.push(R.a); } } continue; }
        if (!a || !b || N.relCheck(R.r, a, b)) continue;
        const o = R.a === id ? R.b : R.a, flip = o === R.a, back = fix[o] || (seen[o] && o !== id), to = back ? id : o;   // the other one is fixed or leads: this one gives way
        if (back && fix[id]) continue;
        const RR = to === R.b ? R : Object.assign({}, R, { i: R.j, j: R.i }), n = N.relApply(RR, G(to === R.b ? R.a : R.b), G(to));
        if (!same(G(to), n)) { M[to] = n; if (!seen[to]) { seen[to] = 1; Qe.push(to); } }
        void flip;
      }
    }
    return M;
  };
  // where a relation's mark sits (sketch px): by the middle of each shape it names; k = 0, 1, ... so marks on one shape stand in a row
  N.relSpot = function (R, a, k, scale) {
    const q = R.r === 'c' && a ? (N.handles(a)[R.i] || N.handles(a)[0] || { p: a.p[0] }).p : isRound(a) ? pt(N.prims(a)[0], a.k === 'c' ? 0.12 : 0.5) : a.p.length > 1 && isLin(a) ? mid(a.p[0], a.p[1]) : a.p[0];
    return [q[0] + (14 + 22 * k) / scale, q[1] - 16 / scale];
  };

  // ---------- the request to the home PC ----------
  // line, rect and circle read exactly as before; a new kind adds type + k. font, layer and construction are there only when set.
  N.shapesPayload = function (shapes, u, layerName) {
    const m = x => Math.round(x / PX * 1000) / 1000, M = q => [m(q[0]), m(q[1])], deg = a => Math.round(a * 180 / Math.PI * 100) / 100;
    return (shapes || []).filter(isDraw).concat((shapes || []).filter(s => s.k === 'R')).sort((a, b) => (a.k === 'R') - (b.k === 'R') || (a.t - b.t) || (a.id < b.id ? -1 : 1)).map(s => {
      let o;
      if (old3(s)) o = oldPay([s], u)[0];
      else if (s.k === 'R') return { type: 'relation', k: 'R', relation: N.REL[s.r].toLowerCase(), a: s.a, b: s.b || null };
      else {
        o = { type: N.GEO[s.k].t, k: s.k };
        if (isLin(s)) { o.x1_mm = m(s.p[0][0]); o.y1_mm = m(s.p[0][1]); o.x2_mm = m(s.p[1][0]); o.y2_mm = m(s.p[1][1]); o.length_mm = m(dist(s.p[0], s.p[1])); }
        else if (s.k === 'a') { const A = arc3(s.p); o.cx_mm = m(A.c[0]); o.cy_mm = m(A.c[1]); o.r_mm = m(A.r); o.start_mm = M(s.p[0]); o.mid_mm = M(pt(A, 0.5)); o.end_mm = M(s.p[2]); o.sweep_deg = deg(A.sw); }
        else if (s.k === 'e') { o.cx_mm = m(s.p[0][0]); o.cy_mm = m(s.p[0][1]); o.rx_mm = m(dist(s.p[0], s.p[1])); o.ry_mm = m(slotR(s)); o.angle_deg = deg(ang(s.p[0], s.p[1])); }
        else if (s.k === 'q') { o.corners_mm = N.corners4(s).map(M); o.w_mm = m(dist(s.p[0], s.p[1])); o.h_mm = m(dist(s.p[1], s.p[2])); o.angle_deg = deg(ang(s.p[0], s.p[1])); }
        else if (s.k === 'g') { o.cx_mm = m(s.p[0][0]); o.cy_mm = m(s.p[0][1]); o.sides = s.n; o.across_corners_mm = m(2 * dist(s.p[0], s.p[1])); o.across_flats_mm = m(2 * dist(s.p[0], s.p[1]) * Math.cos(Math.PI / s.n)); o.points_mm = N.polyPts(s).map(M); }
        else if (s.k === 'o') { o.c1_mm = M(s.p[0]); o.c2_mm = M(s.p[1]); o.r_mm = m(slotR(s)); o.width_mm = m(2 * slotR(s)); o.center_distance_mm = m(dist(s.p[0], s.p[1])); }
        else if (s.k === 'P' || s.k === 's') { o.points_mm = s.p.map(M); o.closed = !!s.z; if (s.k === 's') o.curve_mm = splinePts(s.p, s.z, 6).map(M); }
        else if (s.k === 'p') { o.x_mm = m(s.p[0][0]); o.y_mm = m(s.p[0][1]); }
        else { o.text = s.tx; if (s.k === 'n') { o.points_to_mm = M(s.p[0]); o.text_at_mm = M(s.p[1]); } else { o.x_mm = m(s.p[0][0]); o.y_mm = m(s.p[0][1]); } }
      }
      o.color = N.INKS[N.inkOk(s.c)].name;
      if (s.f) o.font = N.FONTS[s.f].name;
      if (s.L) o.layer = layerName ? layerName(s.L) : 'Layer ' + s.L;
      if (s.k === 'x' || s.k === 'C' || s.cn) o.construction = true;
      if (!old3(s)) o.shown_unit = N.cleanUnit(u);
      if (s.rel) o.id = s.id;
      return o;
    });
  };
  // a closed outline that counts as part geometry (for the raw spec), or null
  N.loopOf = s => isDraw(s) && !s.cn && 'rcqgeoPs'.indexOf(s.k) >= 0 && N.isClosed(s) ? N.shapePts(s) : null;

  // ---------- layers ----------
  // records k = 'Y': {L: number, nm: name, c: color (black = each line keeps its own), h: hidden, lk: locked}. Layer 0 is always there.
  N.layerList = function (shapes) {
    const o = [{ L: 0, nm: 'Main', c: 'k' }]; (shapes || []).forEach(s => { if (s.k === 'Y' && !o.some(x => x.L === s.L)) o.push({ L: s.L, nm: s.nm, c: s.c, h: s.h, lk: s.lk, id: s.id }); });
    return o.sort((a, b) => a.L - b.L);
  };
  // text and holes have no tail to ride in: layer and color sit in the thousandths of a number (text size z, hole x), which older pages round away
  const CODES = Object.keys(N.INKS);
  N.fracPack = (n, L, c) => { const v = (L || 0) * 8 + Math.max(0, CODES.indexOf(c || 'k')); return v ? Math.round(n) + v / 1000 : Math.round(n); };
  N.fracRead = n => { const b = Math.floor(+n + 1e-9), v = Math.round((+n - b) * 1000), L = Math.floor(v / 8), ok = v > 0 && v < 200 && L <= N.LAYER_MAX; return { n: ok ? b : +n, L: ok ? L : 0, c: ok ? CODES[v % 8] : 'k' }; };

  // ---------- the toolbox: layouts and which tools are in the box (kept on this device) ----------
  N.LAYOUTS = {
    mm: { name: 'Mechanical (mm)', unit: 'mm', tools: ['black', 'red', 'select', 'shLine', 'shRect', 'shCircle', 'arc3', 'cline', 'erase', 'trim', 'fillet', 'dim', 'hole', 'type', 'move', 'hand', 'mirror'] },
    in: { name: 'Mechanical (in)', unit: 'in', tools: ['black', 'red', 'select', 'shLine', 'shRect', 'shCircle', 'arc3', 'cline', 'erase', 'trim', 'fillet', 'dim', 'hole', 'type', 'move', 'hand', 'mirror'] },
    ft: { name: 'Room (ft)', unit: 'in', tools: ['black', 'red', 'select', 'shLine', 'pline', 'shRect', 'arcC', 'roomTool', 'erase', 'trim', 'extend', 'offset', 'dim', 'type', 'notes', 'move', 'hand'] },
    my: { name: 'My layout', unit: '', tools: null }
  };
  // the saved text -> {cur, lists: {layout: [tool ids]}}; unknown and repeated ids go, a list never saved is the preset
  N.readBox = function (text, all, unit0) {
    let v = null; try { v = JSON.parse(text); } catch (e) { /* bad text: the presets */ }
    const L = {}, src = v && v.lists && typeof v.lists === 'object' ? v.lists : {};
    Object.keys(N.LAYOUTS).forEach(k => { const def = N.LAYOUTS[k].tools || N.LAYOUTS.mm.tools, x = Array.isArray(src[k]) ? src[k] : def; L[k] = x.filter((id, i) => all.indexOf(id) >= 0 && x.indexOf(id) === i); });
    return { cur: v && has(N.LAYOUTS, v.cur) ? v.cur : unit0 === 'in' ? 'in' : 'mm', lists: L };
  };
  N.moveTool = (list, id, to) => { const o = list.filter(x => x !== id); o.splice(Math.max(0, Math.min(o.length, to)), 0, id); return o; };
  // a panel dropped at box b inside W x H: the edge it snaps to ('l' 'r' 't' 'b'), or '' = it floats there
  N.edgeOf = function (b, W, H, near_) {
    const d = [['l', b.x], ['r', W - b.x - b.w], ['t', b.y], ['b', H - b.y - b.h]].sort((x, y) => x[1] - y[1])[0];
    return d[1] <= (near_ === undefined ? 24 : near_) ? d[0] : '';
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = N;
})(typeof globalThis !== 'undefined' ? globalThis : this);
