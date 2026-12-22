/* Napkin Sketch - roommath.js: the Room feature pack's math (no page; tested in Node and in the browser).
   Room (N-72): one photo sphere of a room + one tape-measured wall = a floor plan on the napkin.
   Each tapped floor corner is a direction (lon, lat). With the camera at height h, the corner sits on the floor at
   distance h / tan(down angle) in that direction, so the room's shape is computed, not guessed. h starts as 1;
   one typed wall (or the camera height) sets the scale.
   Directions: x = cos(lat) sin(lon), y = sin(lat), z = cos(lat) cos(lon). Equirect picture: column -> lon (-180..180),
   row -> lat (+90 top .. -90 bottom). Floor plan in feet: (X, Z), X right, Z away from the camera (seen from above).
   Ported from the standalone demo v3_room (tested there: walls within 0.15 %, corner positions within 0.011 ft). */
(function (G) {
  'use strict';
  var N = G.NAPKIN = G.NAPKIN || {};
  var RM = N.RoomMath = {};
  var D2R = Math.PI / 180;
  RM.D2R = D2R;

  RM.dirOf = function (lon, lat) { var c = Math.cos(lat); return [c * Math.sin(lon), Math.sin(lat), c * Math.cos(lon)]; };
  // a floor corner, camera height 1 (raw units)
  RM.floorPt = function (c) { var k = 1 / Math.tan(-c.lat); return [k * Math.sin(c.lon), k * Math.cos(c.lon)]; };

  // ---------- feet / inches ----------
  // "12' 6"", "12'6", "12.5", "150"", "12 6", "12 ft 6 in", "3.81m", "381cm", phone curly quotes -> feet; null if unreadable
  RM.parseLen = function (s) {
    if (s == null) return null;
    s = String(s).trim().toLowerCase().replace(/[\u2018\u2019\u2032`\u00b4]/g, "'").replace(/[\u201c\u201d\u2033]/g, '"').replace(/''/g, '"');
    var m;
    if ((m = s.match(/^(\d+(?:\.\d+)?)\s*(m|meters?|metres?)$/))) return +m[1] / 0.3048;
    if ((m = s.match(/^(\d+(?:\.\d+)?)\s*cm$/))) return +m[1] / 30.48;
    s = s.replace(/\s*(feet|foot|ft)\b\.?/g, "'").replace(/\s*(inches|inch|in)\b\.?/g, '"');
    if ((m = s.match(/^(\d+(?:\.\d+)?)\s*'\s*(?:-\s*)?(?:(\d+(?:\.\d+)?)\s*"?)?$/))) return +m[1] + (m[2] ? +m[2] / 12 : 0);
    if ((m = s.match(/^(\d+(?:\.\d+)?)\s*"$/))) return +m[1] / 12;
    if ((m = s.match(/^(\d+)[\s-]+(\d+(?:\.\d+)?)$/))) return +m[1] + +m[2] / 12;
    if ((m = s.match(/^(\d+(?:\.\d+)?)$/))) return +m[1];
    return null;
  };
  // feet -> "12' 6"" (nearest inch)
  RM.fmtLen = function (ft) {
    var inch = Math.round(ft * 12), f = Math.floor(inch / 12); inch -= f * 12;
    return f + "' " + inch + '"';
  };

  // ---------- geometry ----------
  RM.wallLens = function (P, closed) {
    var n = P.length, m = closed ? n : n - 1, out = [];
    for (var i = 0; i < m; i++) { var a = P[i], b = P[(i + 1) % n]; out.push(Math.hypot(b[0] - a[0], b[1] - a[1])); }
    return out;
  };
  RM.area = function (P) {
    var s = 0;
    for (var i = 0; i < P.length; i++) { var a = P[i], b = P[(i + 1) % P.length]; s += a[0] * b[1] - b[0] * a[1]; }
    return Math.abs(s) / 2;
  };
  // the main wall direction (length-weighted, modulo 90 degrees)
  RM.dominantAngle = function (P, closed) {
    var sx = 0, sy = 0, n = P.length, m = closed ? n : n - 1;
    for (var i = 0; i < m; i++) {
      var a = P[i], b = P[(i + 1) % n], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy), t = Math.atan2(dy, dx);
      sx += L * Math.cos(4 * t); sy += L * Math.sin(4 * t);
    }
    return Math.atan2(sy, sx) / 4;
  };
  // Square up: walls within 15 degrees of the main directions snap to them; a truly angled wall keeps its own direction.
  // -> {poly, skipped} or {err}
  RM.squarePoly = function (P) {
    var n = P.length;
    if (n < 3) return { err: 'need 3+ corners' };
    var th = RM.dominantAngle(P, true), lines = [], skipped = 0, i;
    for (i = 0; i < n; i++) {
      var a = P[i], b = P[(i + 1) % n], t = Math.atan2(b[1] - a[1], b[0] - a[0]);
      var k = Math.round((t - th) / (Math.PI / 2)), dev = (t - th) - k * Math.PI / 2;
      var angled = Math.abs(dev) > 15 * D2R;
      if (angled) skipped++;
      var ang = angled ? t : th + k * Math.PI / 2;
      lines.push({ p: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], d: [Math.cos(ang), Math.sin(ang)] });
    }
    var Q = [];
    for (i = 0; i < n; i++) {
      var A = lines[(i - 1 + n) % n], B = lines[i];
      var den = A.d[0] * B.d[1] - A.d[1] * B.d[0];
      if (Math.abs(den) < 0.5) { Q.push(P[i].slice()); continue; }   // parallel: keep the tapped point
      var tt = ((B.p[0] - A.p[0]) * B.d[1] - (B.p[1] - A.p[1]) * B.d[0]) / den;
      Q.push([A.p[0] + tt * A.d[0], A.p[1] + tt * A.d[1]]);
    }
    return { poly: Q, skipped: skipped };
  };

  // ---------- corner angles (Mike 12/21: "click on that corner and say 90 ... and say 45") ----------
  // angles = {cornerIndex: interior degrees}. 90 = a square corner, 135 = a 45-degree turn (the usual angled wall).
  // A value under 180 is the angle between the two walls; whether the corner points in or out of the room comes from the
  // photo (so "90" fits an outside corner and an inside corner of an L). Over 180 (custom) is an inside corner as typed.
  // Wall i runs from corner i to corner i + 1; corner i sits between wall i - 1 and wall i.
  // The walls keep their photo directions as far as the set angles allow (one best turn per chain of walls linked by set
  // corners), then their photo lengths as far as closing the room allows (least squares; the taped wall is held).
  // -> {poly, turns} or {err}
  RM.turnOf = function (P, i) {
    var n = P.length, a = P[(i - 1 + n) % n], b = P[i], c = P[(i + 1) % n];
    var t1 = Math.atan2(b[1] - a[1], b[0] - a[0]), t2 = Math.atan2(c[1] - b[1], c[0] - b[0]), d = t2 - t1;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d <= -Math.PI) d += 2 * Math.PI;
    return d;
  };
  RM.signedArea = function (P) {
    var s = 0;
    for (var i = 0; i < P.length; i++) { var a = P[i], b = P[(i + 1) % P.length]; s += a[0] * b[1] - b[0] * a[1]; }
    return s / 2;
  };
  // the interior angle (degrees) at each corner of a closed plan
  RM.cornerAngles = function (P) {
    var sg = RM.signedArea(P) >= 0 ? 1 : -1;
    return P.map(function (p, i) { return 180 - sg * RM.turnOf(P, i) / D2R; });
  };
  RM.solveAngles = function (P, angles, opt) {
    opt = opt || {};
    var n = P.length, i, j;
    if (n < 3) return { err: 'need 3+ corners' };
    var sg = RM.signedArea(P) >= 0 ? 1 : -1, t = [], l = [], set = [], turn = [];
    for (i = 0; i < n; i++) { var a = P[i], b = P[(i + 1) % n]; t.push(Math.atan2(b[1] - a[1], b[0] - a[0])); l.push(Math.hypot(b[0] - a[0], b[1] - a[1])); }
    for (i = 0; i < n; i++) {
      var A = angles[i];
      if (A == null || !isFinite(A)) { set.push(false); turn.push(0); continue; }
      if (A <= 0 || A >= 360 || Math.abs(A - 180) < 1e-9) return { err: 'corner ' + (i + 1) + ': ' + A + '\u00b0 is not a corner' };
      var tr = RM.turnOf(P, i), s = A > 180 ? -sg : (Math.abs(tr) < 1e-9 ? sg : (tr > 0 ? 1 : -1));
      set.push(true); turn.push(s * Math.abs(180 - A) * D2R);
    }
    var nSet = set.filter(Boolean).length;
    if (!nSet) return { poly: P.map(function (p) { return p.slice(); }) };
    // chains of walls joined by set corners; start each chain at a wall whose start corner is free
    var phi = new Array(n), start = -1;
    for (i = 0; i < n; i++) if (!set[i]) { start = i; break; }
    if (start < 0) {
      var tot = 0; for (i = 0; i < n; i++) tot += turn[i];
      if (Math.abs(tot - sg * 2 * Math.PI) > 0.5 * D2R) {
        var sum = 0; for (i = 0; i < n; i++) sum += angles[i] > 180 ? angles[i] : (turn[i] * sg > 0 ? angles[i] : 360 - angles[i]);
        return { err: 'the set angles do not add up: a room with ' + n + ' corners has ' + ((n - 2) * 180) + '\u00b0 inside in all, these make ' + Math.round(sum) + '\u00b0' };
      }
      start = 0;
    }
    for (var k = 0; k < n; ) {
      var w0 = (start + k) % n, chain = [w0], rel = [0];
      for (k++; k < n && set[(start + k) % n]; k++) { var w = (start + k) % n; chain.push(w); rel.push(rel[rel.length - 1] + turn[w]); }
      var sx = 0, sy = 0;
      for (j = 0; j < chain.length; j++) { var lw = l[chain[j]] + 1e-12; sx += lw * Math.cos(t[chain[j]] - rel[j]); sy += lw * Math.sin(t[chain[j]] - rel[j]); }
      var th = Math.atan2(sy, sx);
      for (j = 0; j < chain.length; j++) phi[chain[j]] = th + rel[j];
    }
    // lengths: min sum w_i (L_i - l_i)^2 with sum L_i u_i = 0. w_i = 1 / l_i (each wall keeps its share); the taped wall is held.
    var u = phi.map(function (f) { return [Math.cos(f), Math.sin(f)]; }), m00 = 0, m01 = 0, m11 = 0, c0 = 0, c1 = 0;
    for (i = 0; i < n; i++) {
      var iw = i === opt.taped ? l[i] * 1e-9 : l[i];
      m00 += iw * u[i][0] * u[i][0]; m01 += iw * u[i][0] * u[i][1]; m11 += iw * u[i][1] * u[i][1];
      c0 += l[i] * u[i][0]; c1 += l[i] * u[i][1];
    }
    var det = m00 * m11 - m01 * m01;
    if (Math.abs(det) < 1e-12 * (m00 + m11) * (m00 + m11)) return { err: 'the walls are all parallel with these angles; the room cannot close' };
    var lx = (m11 * c0 - m01 * c1) / det, ly = (m00 * c1 - m01 * c0) / det, L = [];
    for (i = 0; i < n; i++) {
      var iw2 = i === opt.taped ? l[i] * 1e-9 : l[i];
      L.push(l[i] - iw2 * (u[i][0] * lx + u[i][1] * ly));
    }
    for (i = 0; i < n; i++) if (!(L[i] > 0.05 * l[i])) return { err: 'the room cannot close with these angles (wall ' + (i + 1) + ' would shrink to nothing)' };
    var Q = [[0, 0]];
    for (i = 0; i < n - 1; i++) Q.push([Q[i][0] + L[i] * u[i][0], Q[i][1] + L[i] * u[i][1]]);
    var ca = [0, 0], cb = [0, 0];
    for (i = 0; i < n; i++) { ca[0] += P[i][0] / n; ca[1] += P[i][1] / n; cb[0] += Q[i][0] / n; cb[1] += Q[i][1] / n; }
    Q = Q.map(function (q) { return [q[0] - cb[0] + ca[0], q[1] - cb[1] + ca[1]]; });
    if (RM.selfCross(Q)) return { err: 'the room folds over itself with these angles' };
    return { poly: Q };
  };
  RM.selfCross = function (P) {
    var n = P.length;
    function cr(o, a, b) { return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]); }
    for (var i = 0; i < n; i++) for (var j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      var a = P[i], b = P[(i + 1) % n], c = P[j], d = P[(j + 1) % n];
      if (cr(a, b, c) * cr(a, b, d) < 0 && cr(c, d, a) * cr(c, d, b) < 0) return true;
    }
    return false;
  };
  // Square up with set angles: the free corners near 90 degrees count as 90 too
  RM.squareAngles = function (P, angles) {
    var out = {}, i;
    for (i = 0; i < P.length; i++) {
      if (angles[i] != null) { out[i] = angles[i]; continue; }
      var tr = Math.abs(RM.turnOf(P, i));
      if (Math.abs(tr - Math.PI / 2) < 15 * D2R) out[i] = 90;
    }
    return out;
  };

  // Everything the plan shows. st = {corners: [{lon, lat}], closed, square, scale: {kind: 'guess'|'height'|'wall', ft, index}}
  // st.angles (optional) = {cornerIndex: interior degrees} set on the plan; with any set, the plan is solved to them.
  // -> {raw, sq, sqErr, solved, angErr, shown, shownIsSquare, adjusted, cornerAngles, walls, area, areaRaw, areaSq, k (feet per raw unit = the implied camera height)}
  RM.compute = function (st) {
    var raw = st.corners.map(RM.floorPt), sq = null, sqErr = null;
    if (st.closed) {
      var r = RM.squarePoly(raw);
      if (r.err) sqErr = r.err;
      else { sq = r.poly; if (r.skipped) sqErr = r.skipped + ' angled wall(s) left as tapped'; }
    }
    var ang = {}, nAng = 0, solved = null, angErr = null;
    Object.keys(st.angles || {}).forEach(function (key) { var v = st.angles[key], i = +key; if (v != null && isFinite(v) && i >= 0 && i < raw.length) { ang[i] = +v; nAng++; } });
    if (st.closed && nAng) {
      var taped = st.scale.kind === 'wall' ? st.scale.index : -1;
      var sv = RM.solveAngles(raw, st.square ? RM.squareAngles(raw, ang) : ang, { taped: taped });
      if (sv.err) angErr = sv.err; else solved = sv.poly;
    }
    var useSq = !!(st.square && sq && !angErr);   // set angles that cannot be met: the room as tapped, not squared
    var shown = solved || (useSq ? sq : raw), k, wl = RM.wallLens(shown, st.closed);
    if (st.scale.kind === 'wall' && st.scale.index < wl.length) k = st.scale.ft / wl[st.scale.index];
    else k = st.scale.kind === 'wall' ? 5 : st.scale.ft;
    var sc = function (P) { return P.map(function (p) { return [p[0] * k, p[1] * k]; }); };
    var out = { raw: sc(raw), sq: sq ? sc(sq) : null, sqErr: sqErr, k: k, shownIsSquare: !!(!solved && useSq) };
    out.solved = solved ? sc(solved) : null; out.angErr = angErr; out.angles = ang;
    out.shown = out.solved || (out.shownIsSquare ? out.sq : out.raw);
    out.adjusted = !!(out.solved || out.shownIsSquare);
    out.cornerAngles = st.closed && out.shown.length >= 3 ? RM.cornerAngles(out.shown) : null;
    out.walls = RM.wallLens(out.shown, st.closed);
    out.area = st.closed ? RM.area(out.shown) : null;
    out.areaRaw = st.closed ? RM.area(out.raw) : null;
    out.areaSq = out.sq ? RM.area(out.sq) : null;
    out.closed = !!st.closed;
    out.measured = st.scale.kind === 'wall' && st.scale.index < out.walls.length ? st.scale.index : -1;
    out.scaleKind = st.scale.kind;
    out.theta = RM.dominantAngle(solved || raw, st.closed);   // a solved plan sits on the grid by its own walls
    return out;
  };

  // ---------- onto the napkin ----------
  // The plan goes on the sketch at 1 foot = one 10 mm grid square (40 sketch px), walls turned to run along the grid,
  // seen from above (sketch y runs down). -> {lines: [[a, b]], dims: [{k: 'a', p: [a, b], q, v, z}], labels: [{text, x, y, z}],
  // box: [x0, y0, x1, y1], walls, area}. cx, cy: where the plan's middle goes (sketch px). The wall values are typed text
  // ("12' 6"", exact feet and inches); a wall that was not taped (scaled from the photo) starts with "~".
  RM.PX_PER_FT = 40;
  RM.toSketch = function (R, cx, cy) {
    if (!R || !R.closed || R.shown.length < 3) return null;
    var S = RM.PX_PER_FT, ct = Math.cos(-R.theta), st = Math.sin(-R.theta);
    var P = R.shown.map(function (p) { var x = p[0] * ct - p[1] * st, z = p[0] * st + p[1] * ct; return [x * S, -z * S]; });
    var xs = P.map(function (p) { return p[0]; }), ys = P.map(function (p) { return p[1]; });
    var x0 = Math.min.apply(null, xs), y0 = Math.min.apply(null, ys), x1 = Math.max.apply(null, xs), y1 = Math.max.apply(null, ys);
    // the middle goes to (cx, cy); then the top-left corner snaps onto a grid crossing, so the walls sit on grid lines
    var dx = cx - (x0 + x1) / 2, dy = cy - (y0 + y1) / 2;
    dx += Math.round((x0 + dx) / S) * S - (x0 + dx); dy += Math.round((y0 + dy) / S) * S - (y0 + dy);
    P = P.map(function (p) { return [Math.round((p[0] + dx) * 100) / 100, Math.round((p[1] + dy) * 100) / 100]; });
    x0 += dx; x1 += dx; y0 += dy; y1 += dy;
    var n = P.length, signed = 0, i;
    for (i = 0; i < n; i++) { var p = P[i], q = P[(i + 1) % n]; signed += p[0] * q[1] - q[0] * p[1]; }
    var out = { lines: [], dims: [], labels: [], walls: R.walls.slice(), area: R.area, box: null };
    var off = 14 * 4;   // the dimension line sits 14 mm outside the wall
    for (i = 0; i < n; i++) {
      var a = P[i], b = P[(i + 1) % n], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      var nx = (b[1] - a[1]) / L, ny = -(b[0] - a[0]) / L;
      if (signed < 0) { nx = -nx; ny = -ny; }   // y runs down on the sketch: this points out of the room
      out.lines.push([a, b]);
      var est = R.measured !== i && R.scaleKind !== 'height';
      out.dims.push({ k: 'a', p: [a, b], q: [(a[0] + b[0]) / 2 + nx * off, (a[1] + b[1]) / 2 + ny * off], v: (est ? '~' : '') + RM.fmtLen(R.walls[i]), z: 20, wall: i, measured: R.measured === i });
    }
    var anyEst = out.dims.some(function (d) { return d.v.charAt(0) === '~'; });
    out.labels.push({ text: 'Room plan: 1 square = 1 ft', x: x0, y: y0 - 30 * 4, z: 24 });
    out.labels.push({ text: 'Area ' + Math.round(R.area) + ' sq ft', x: (x0 + x1) / 2 - 0.28 * 24 * ('Area ' + Math.round(R.area) + ' sq ft').length, y: (y0 + y1) / 2, z: 24 });
    if (anyEst) out.labels.push({ text: '~ = from the photo, not taped', x: x0, y: y1 + 30 * 4, z: 18 });
    out.box = [x0 - 40 * 4, y0 - 40 * 4, x1 + 40 * 4, y1 + 40 * 4];
    return out;
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = N;
})(typeof globalThis !== 'undefined' ? globalThis : this);
