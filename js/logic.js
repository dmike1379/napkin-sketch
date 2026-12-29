/* Napkin Sketch - logic.js
   Pure helpers with no page and no Firebase: geometry, sketch -> 3D spec, packing points small, room codes, names.
   Runs in the browser (window.NAPKIN) and in Node for tests (require). */
(function (G) {
  'use strict';
  var N = G.NAPKIN = G.NAPKIN || {};
  N.PX_PER_MM = 4;                               // sketch grid: 4 px = 1 mm, 10 mm squares (1/4 in squares in inch mode)
  var LETTERS = 'BCDFGHJKMNPQRSTVWXZ';           // no vowels (no real words), no L (looks like 1)

  // ---------- room codes and names ----------
  N.makeCode = function (rnd) {
    rnd = rnd || Math.random;
    var c = '';
    for (var i = 0; i < 4; i++) c += LETTERS.charAt(Math.floor(rnd() * LETTERS.length));
    return c;
  };
  N.cleanCode = function (txt) { return String(txt || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); };
  N.validCode = function (c) { return /^([A-Z]{4}|TEST[A-Z0-9]{2,12})$/.test(c); };
  // a display name is required; trimmed, single spaces, at most 20 characters
  N.cleanName = function (txt) { return String(txt || '').replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 20); };

  // ---------- small points format: [[x,y],...] <-> "x,y,x,y" (whole sketch px) ----------
  N.packPts = function (pts) {
    var out = [];
    for (var i = 0; i < pts.length; i++) out.push(Math.round(pts[i][0]), Math.round(pts[i][1]));
    return out.join(',');
  };
  // the same for shapes and dims, kept to 0.01 px so inch-grid points (1/8 in = 12.7 px) stay exact; whole px look the same
  N.fine = function (x) { return Math.round(x * 100) / 100; };
  N.packFine = function (pts) {
    var out = [];
    for (var i = 0; i < pts.length; i++) out.push(N.fine(pts[i][0]), N.fine(pts[i][1]));
    return out.join(',');
  };
  N.unpackPts = function (s) {
    if (typeof s !== 'string' || !s) return [];
    var a = s.split(','), out = [];
    for (var i = 0; i + 1 < a.length; i += 2) {
      var x = +a[i], y = +a[i + 1];
      if (isFinite(x) && isFinite(y)) out.push([x, y]);
    }
    return out;
  };
  // drop points closer than 1 px to the last kept one (fewer bytes, same line)
  N.thin = function (pts) {
    var out = [];
    for (var i = 0; i < pts.length; i++) {
      var p = [Math.round(pts[i][0]), Math.round(pts[i][1])], q = out[out.length - 1];
      if (!q || q[0] !== p[0] || q[1] !== p[1]) out.push(p);
    }
    return out;
  };

  // ---------- geometry ----------
  function rdp(pts, eps) {
    if (pts.length < 3) return pts;
    var a = pts[0], b = pts[pts.length - 1], dmax = 0, idx = 0;
    for (var i = 1; i < pts.length - 1; i++) {
      var p = pts[i], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1e-9;
      var d = Math.abs(dy * p[0] - dx * p[1] + b[0] * a[1] - b[1] * a[0]) / L;
      if (d > dmax) { dmax = d; idx = i; }
    }
    if (dmax <= eps) return [a, b];
    return rdp(pts.slice(0, idx + 1), eps).slice(0, -1).concat(rdp(pts.slice(idx), eps));
  }
  N.rdp = rdp;
  N.area = function (poly) {
    var s = 0;
    for (var i = 0; i < poly.length; i++) { var p = poly[i], q = poly[(i + 1) % poly.length]; s += p[0] * q[1] - q[0] * p[1]; }
    return s / 2;
  };
  N.inside = function (pt, poly) {
    var c = false;
    for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      var xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
      if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
  N.segDist = function (p, a, b) {
    var dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
    var t = L ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L)) : 0;
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
  };
  N.circle = function (c) {
    var n = 64, out = [];
    for (var i = 0; i < n; i++) { var a = i / n * Math.PI * 2; out.push([c.cx + c.r * Math.cos(a), c.cy + c.r * Math.sin(a)]); }
    return out;
  };
  // sketch px -> mm, y up
  N.toMM = function (s) { return s.map(function (p) { return [p[0] / N.PX_PER_MM, -p[1] / N.PX_PER_MM]; }); };

  // ---------- hits (world px; scale = current zoom) ----------
  N.labelHit = function (L, p) {
    return p[0] > L.x - 6 && p[0] < L.x + L.size * 0.6 * L.text.length + 6 && Math.abs(p[1] - L.y) < L.size * 0.7;
  };
  N.strokeHit = function (pts, p, scale) {
    for (var i = 1; i < pts.length; i++) if (N.segDist(p, pts[i - 1], pts[i]) < 14 / (scale || 1)) return true;
    return false;
  };

  // ---------- eraser: rub out a spot, or trim a line back to what crosses it ----------
  function lerp(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; }
  function lineLen(pts) { var d = 0; for (var i = 1; i < pts.length; i++) d += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return d; }
  // the line without the part inside the circle (c, r): null = not touched, else the pieces left (may be none)
  N.strokeRub = function (pts, c, r) {
    var out = [], cur = [pts[0]], hit = false;
    function close() { if (cur && cur.length > 1 && lineLen(cur) > 1) out.push(cur); cur = null; }
    for (var i = 1; i < pts.length; i++) {
      var a = pts[i - 1], b = pts[i], dx = b[0] - a[0], dy = b[1] - a[1], fx = a[0] - c[0], fy = a[1] - c[1];
      var A = dx * dx + dy * dy, B = 2 * (fx * dx + fy * dy), C = fx * fx + fy * fy - r * r, D = B * B - 4 * A * C;
      var t0 = 1, t1 = 1, inside = false;
      if (A > 0 && D > 0) { var q = Math.sqrt(D); t0 = Math.max(0, (-B - q) / (2 * A)); t1 = Math.min(1, (-B + q) / (2 * A)); inside = t0 < t1; }
      if (!inside) { if (A > 0) { if (!cur) cur = [a]; cur.push(b); } continue; }
      hit = true;
      if (t0 > 0) { if (!cur) cur = [a]; cur.push(lerp(a, b, t0)); }
      close();
      if (t1 < 1) cur = [lerp(a, b, t1), b];
    }
    close();
    return hit ? out : null;
  };
  // where the line is crossed, as positions (segment number + fraction), by itself and by the other lines
  function crossings(pts, others) {
    var cuts = [];
    function seg(i, p, q) {
      var a = pts[i], b = pts[i + 1], rx = b[0] - a[0], ry = b[1] - a[1], sx = q[0] - p[0], sy = q[1] - p[1], d = rx * sy - ry * sx;
      if (Math.abs(d) < 1e-9) return;
      var t = ((p[0] - a[0]) * sy - (p[1] - a[1]) * sx) / d, u = ((p[0] - a[0]) * ry - (p[1] - a[1]) * rx) / d;
      if (t >= 0 && t <= 1 && u >= 0 && u <= 1) cuts.push(i + t);
    }
    for (var i = 0; i + 1 < pts.length; i++) {
      for (var j = 0; j + 1 < pts.length; j++) if (Math.abs(i - j) > 1 && !(Math.min(i, j) === 0 && Math.max(i, j) === pts.length - 2)) seg(i, pts[j], pts[j + 1]);
      others.forEach(function (o) { for (var k = 0; k + 1 < o.length; k++) seg(i, o[k], o[k + 1]); });
    }
    return cuts.sort(function (x, y) { return x - y; });
  }
  function between(pts, a, b) {
    var at = function (t) { var i = Math.min(Math.floor(t), pts.length - 2); return lerp(pts[i], pts[i + 1], t - i); }, out = [at(a)];
    for (var i = Math.floor(a) + 1; i < b; i++) out.push(pts[i]);
    out.push(at(b));
    return out;
  }
  // trim at p: the part of the line around p goes, back to the nearest crossing on each side (or the end). Returns the pieces left.
  N.strokeTrim = function (pts, p, others) {
    var best = 1e18, at = 0, last = pts.length - 1;
    for (var i = 0; i < last; i++) {
      var a = pts[i], b = pts[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
      var t = L ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L)) : 0, q = lerp(a, b, t), d = Math.hypot(p[0] - q[0], p[1] - q[1]);
      if (d < best) { best = d; at = i + t; }
    }
    var cuts = crossings(pts, others), lo = null, hi = null;
    cuts.forEach(function (c) { if (c <= at) lo = c; else if (hi === null) hi = c; });
    var out = [], loop = last > 2 && Math.hypot(pts[0][0] - pts[last][0], pts[0][1] - pts[last][1]) < 0.02 * lineLen(pts) + 1;
    if (loop && cuts.length && (lo === null || hi === null)) out = [between(pts, hi === null ? cuts[0] : hi, lo === null ? cuts[cuts.length - 1] : lo)];   // the start of a loop is not an end
    else { if (lo !== null) out.push(between(pts, 0, lo)); if (hi !== null) out.push(between(pts, hi, last)); }
    return out.filter(function (x) { return lineLen(x) > 1; });
  };

  // ---------- sketch -> 3D spec (the raw gray version) ----------
  // strokes: list of point lists (sketch px). Closed-ish loops become plates; loops inside a plate become holes.
  N.sketchToSpec = function (strokes, depth) {
    depth = +depth || 10;
    // a loop that ends exactly where it starts: drop the repeat, or the simplifier sees no length
    var open = function (m) { while (m.length > 3 && Math.hypot(m[0][0] - m[m.length - 1][0], m[0][1] - m[m.length - 1][1]) < 0.01) m = m.slice(0, -1); return m; };
    var polys = strokes.map(function (s) { return rdp(open(N.toMM(s)), 0.8); })
      .filter(function (p) { return p.length >= 3 && Math.abs(N.area(p)) > 4; });
    polys.sort(function (a, b) { return Math.abs(N.area(b)) - Math.abs(N.area(a)); });
    var parts = [];
    polys.forEach(function (p) {
      var host = null;
      for (var i = 0; i < parts.length; i++) {
        var pt = parts[i];
        if (N.inside(p[0], pt.outline) && !pt.holes.some(function (h) { return N.inside(p[0], h); })) { host = pt; break; }
      }
      if (host) host.holes.push(p); else parts.push({ type: 'extrude', outline: p, holes: [], depth: depth });
    });
    return { name: 'raw sketch', units: 'mm', parts: parts };
  };

  // a spec read back from the database: arrays may come back missing (empty) or as objects (sparse)
  function arr(v) {
    if (Array.isArray(v)) return v;
    if (v && typeof v === 'object') return Object.keys(v).sort(function (a, b) { return a - b; }).map(function (k) { return v[k]; });
    return [];
  }
  N.normalizeSpec = function (spec) {
    if (typeof spec === 'string') { try { spec = JSON.parse(spec); } catch (e) { return null; } }
    if (!spec || typeof spec !== 'object') return null;
    var parts = arr(spec.parts).filter(function (p) { return p && (p.outline || p.circle); }).map(function (p) {
      var o = {};
      for (var k in p) o[k] = p[k];
      if (p.outline) o.outline = arr(p.outline).map(arr);
      o.holes = arr(p.holes).map(function (h) { return Array.isArray(h) || (h && h.cx === undefined && typeof h === 'object') ? arr(h).map(arr) : h; });
      return o;
    });
    var out = {};
    for (var k2 in spec) out[k2] = spec[k2];
    out.parts = parts;
    return out;
  };

  // ---------- the posted model: a parts spec, or a mesh {format: 'glb'|'stl', data: base64} ----------
  N.MESH_MAX_CHARS = 4500000;   // base64 text; post_model.py keeps the file under 3 MB
  N.normalizeModel = function (v) {
    if (typeof v === 'string') { try { v = JSON.parse(v); } catch (e) { return null; } }
    if (!v || typeof v !== 'object') return null;
    var m = v.mesh;
    if (m && typeof m === 'object') {
      var f = String(m.format || '').toLowerCase();
      if ((f !== 'glb' && f !== 'stl') || typeof m.data !== 'string' || !m.data || m.data.length > N.MESH_MAX_CHARS) return null;
      return { name: typeof v.name === 'string' ? v.name : '', note: typeof v.note === 'string' ? v.note : '', units: v.units || 'mm',
        posted_at: +v.posted_at || 0, mesh: { format: f, data: m.data }, parts: [], features: Array.isArray(v.features) ? v.features : null,
        faces: typeof v.faces === 'string' && v.faces.length < N.MESH_MAX_CHARS ? v.faces : null };
    }
    return N.normalizeSpec(v);
  };
  // the feature tree: the model's own "features" list, or Extrude1..n made from a parts spec.
  // Each feature: {id ('f1'...), type, name, detail, params (flat: numbers, short text, true/false)}
  N.FEATURE_TYPES = ['revolve', 'extrude', 'cut', 'hole', 'fillet', 'chamfer', 'draft', 'pattern', 'boolean', 'other'];
  N.cleanParams = function (p) {
    var out = {}, n = 0;
    if (!p || typeof p !== 'object' || Array.isArray(p)) return out;
    for (var k in p) {
      if (n >= 16) break;
      var key = String(k).replace(/[^A-Za-z0-9_]/g, '').slice(0, 24), v = p[k];
      if (!key) continue;
      if (typeof v === 'number' && isFinite(v)) out[key] = v;
      else if (typeof v === 'boolean') out[key] = v;
      else if (typeof v === 'string') out[key] = v.slice(0, 80);
      else continue;
      n++;
    }
    return out;
  };
  // answer buttons on a Claude chat message: a list of short texts (the database may hand back an array as an
  // object with keys 0, 1, ...). At most 8, each at most 200 characters; empty ones dropped.
  N.MAX_OPTIONS = 8;
  N.cleanOptions = function (v) {
    if (!v || typeof v !== 'object') return [];
    var list = Array.isArray(v) ? v : Object.keys(v).filter(function (k) { return /^\d+$/.test(k); })
      .sort(function (a, b) { return a - b; }).map(function (k) { return v[k]; });
    return list.filter(function (o) { return typeof o === 'string' && o.trim(); })
      .map(function (o) { return o.trim().slice(0, 200); }).slice(0, N.MAX_OPTIONS);
  };
  // the view cube: where the camera sits, as a direction from the target (Z up, mm, like cad_kit).
  // Front looks from -Y, Right from +X, Top from +Z (X to the right, Y up on screen); ISO = the default model view.
  N.VIEW_DIRS = {
    front: [0, -1, 0], back: [0, 1, 0], right: [1, 0, 0], left: [-1, 0, 0],
    top: [0, -0.001, 1], bottom: [0, -0.001, -1], iso: [0.6, -0.9, 0.9]
  };
  // a direction as angles about Z: polar (from +Z) and azimuth (from +X toward +Y), and back
  N.dirToAngles = function (d) {
    var r = Math.hypot(d[0], d[1], d[2]) || 1;
    return { polar: Math.acos(Math.max(-1, Math.min(1, d[2] / r))), azim: Math.atan2(d[1], d[0]) };
  };
  N.anglesToDir = function (a) {
    var s = Math.sin(a.polar);
    return [s * Math.cos(a.azim), s * Math.sin(a.azim), Math.cos(a.polar)];
  };
  // in-between angles for a smooth snap (t 0..1, eased): the azimuth takes the short way round
  N.viewTween = function (from, to, t) {
    var e = t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
    var da = to.azim - from.azim;
    while (da > Math.PI) da -= 2 * Math.PI;
    while (da < -Math.PI) da += 2 * Math.PI;
    return { polar: from.polar + (to.polar - from.polar) * e, azim: from.azim + da * e };
  };
  N.modelFeatures = function (m) {
    if (!m) return [];
    if (Array.isArray(m.features) && m.features.length) {
      var count = {}, used = {};
      return m.features.slice(0, 80).filter(function (f) { return f && typeof f === 'object'; }).map(function (f, i) {
        var t = String(f.type || 'other').toLowerCase();
        if (N.FEATURE_TYPES.indexOf(t) < 0) t = 'other';
        count[t] = (count[t] || 0) + 1;
        var id = String(f.id || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 12);
        if (!id || used[id]) id = 'f' + (i + 1);
        used[id] = 1;
        return { id: id, type: t, name: String(f.name || (t.charAt(0).toUpperCase() + t.slice(1) + count[t])).slice(0, 40),
          detail: String(f.detail || '').slice(0, 80), params: N.cleanParams(f.params) };
      });
    }
    return (m.parts || []).map(function (p, i) {
      var nh = arr(p.holes).length, d = +p.depth || 10;
      var what = p.circle ? 'circle \u00d8' + (Math.round(p.circle.r * 20) / 10) + ', ' : '';
      var params = { depth: Math.round(d * 100) / 100, direction: '+Z', end: 'blind' };
      if (p.circle) params.dia = Math.round(p.circle.r * 200) / 100;
      if (nh) params.holes = nh;
      return { id: 'f' + (i + 1), type: 'extrude', name: 'Extrude' + (i + 1), params: params,
        detail: what + (Math.round(d * 10) / 10) + ' mm' + (nh ? ', ' + nh + ' hole' + (nh > 1 ? 's' : '') : '') };
    });
  };
  // the property panel: which fields a feature type shows (key in params, label, unit, kind)
  // kind: 'num' (number), 'deg' (angle), 'text', or a list of choices [[value, label], ...]
  var DIRS = [['+Z', 'Up (+Z)'], ['-Z', 'Down (-Z)'], ['mid-plane', 'Mid-plane']];
  var ENDS = [['blind', 'Blind'], ['through', 'Through all']];
  N.FEATURE_FIELDS = {
    extrude: [['depth', 'Depth', 'mm', 'num'], ['direction', 'Direction', '', DIRS], ['end', 'End condition', '', ENDS]],
    cut: [['depth', 'Depth', 'mm', 'num'], ['direction', 'Direction', '', DIRS], ['end', 'End condition', '', ENDS]],
    revolve: [['angle_deg', 'Angle', '\u00b0', 'deg'], ['axis', 'Axis', '', [['X', 'X'], ['Y', 'Y'], ['Z', 'Z']]]],
    fillet: [['radius', 'Radius', 'mm', 'num'], ['where', 'Location', '', 'text']],
    chamfer: [['distance', 'Distance', 'mm', 'num'], ['where', 'Location', '', 'text']],
    draft: [['angle_deg', 'Angle', '\u00b0', 'deg'], ['where', 'Faces', '', 'text']],
    hole: [['dia', 'Diameter', 'mm', 'num'], ['depth', 'Depth', 'mm', 'thru'], ['x', 'X', 'mm', 'num'], ['y', 'Y', 'mm', 'num']],
    boolean: [['op', 'Operation', '', [['union', 'Union'], ['subtract', 'Subtract'], ['intersect', 'Intersect']]]],
    pattern: [['count', 'Count', '', 'num'], ['angle_deg', 'Angle', '\u00b0', 'deg']],
    other: []
  };
  // what changed between two param sets (only the keys the panel shows): {key: {old, new}}
  N.paramChanges = function (oldP, newP) {
    var out = {}, any = false;
    for (var k in newP) {
      var a = oldP ? oldP[k] : undefined, b = newP[k];
      if (a === undefined && (b === '' || b === null)) continue;
      if (String(a) !== String(b)) { out[k] = { old: a === undefined ? null : a, 'new': b }; any = true; }
    }
    return any ? out : null;
  };
  // something to show: mesh or at least one part
  N.hasModel = function (m) { return !!(m && (m.mesh || (m.parts && m.parts.length))); };
  // "Claude is building..." for a wait {n, at}: 'building' (with seconds), 'late' after 5 min, null when nothing is pending
  N.WAIT_MS = 5 * 60 * 1000;
  N.waitState = function (wait, now) {
    if (!wait || !(wait.n > 0)) return null;
    var ms = Math.max(0, now - (wait.at || 0));
    if (ms > 6 * N.WAIT_MS) return null;      // a very old one (page was away for long): forget it
    return { state: ms < N.WAIT_MS ? 'building' : 'late', secs: Math.floor(ms / 1000) };
  };

  // ---------- snapshot box: the whole drawing at 1:1, snapped to the 10 mm grid ----------
  N.snapBox = function (strokes, labels) {
    var pts = [];
    strokes.forEach(function (s) { pts = pts.concat(s); });
    labels.forEach(function (L) { pts.push([L.x, L.y - L.size], [L.x + L.size * 0.6 * L.text.length, L.y + L.size]); });
    if (!pts.length) return null;
    var m = 40, xs = pts.map(function (p) { return p[0]; }), ys = pts.map(function (p) { return p[1]; });
    var x0 = Math.floor((Math.min.apply(null, xs) - m) / 40) * 40, y0 = Math.floor((Math.min.apply(null, ys) - m) / 40) * 40;
    return { x0: x0, y0: y0, w: Math.ceil(Math.max.apply(null, xs) + m - x0), h: Math.ceil(Math.max.apply(null, ys) + m - y0) };
  };

  // ---------- background drawing (a picture or PDF page under the marks) ----------
  N.BG_MAX_PX = 1600;            // long side of the stored background picture
  N.BG_MAX_CHARS = 4500000;      // stored background (JPEG data URL) stays under this
  N.REQ_MAX_CHARS = 4800000;     // "Make it 3D" picture: the database rule refuses 5,000,000 or more
  // shrink w x h so the long side is at most max (never enlarges)
  N.fitSize = function (w, h, max) {
    var k = Math.min(1, max / Math.max(w, h, 1));
    return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)), k: k };
  };
  // place a w x h picture so it fills the visible part of the sketch (view = {s, x, y}; pane in screen px)
  N.bgFit = function (w, h, view, paneW, paneH, margin) {
    margin = margin || 0.95;
    var x0 = -view.x / view.s, y0 = -view.y / view.s, W = paneW / view.s, H = paneH / view.s;
    var s = Math.min(W / w, H / h) * margin;
    return { x: x0 + (W - w * s) / 2, y: y0 + (H - h * s) / 2, s: s };
  };
  // "Set scale": two points tapped on the background (sketch px) are mm apart in real life.
  // Returns the new placement {x, y, s} (the first point stays put), or null if the input is no good.
  N.bgRescale = function (bg, p1, p2, mm) {
    var d = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    if (!bg || !(+mm > 0) || d < 2) return null;
    var f = (+mm * N.PX_PER_MM) / d;
    return { x: p1[0] - (p1[0] - bg.x) * f, y: p1[1] - (p1[1] - bg.y) * f, s: bg.s * f };
  };
  // the number in what was typed on the keypad ("25.4mm", "Ø12" -> 25.4, 12); NaN if none
  N.parseMM = function (txt) {
    var m = String(txt || '').replace(/,/g, '.').match(/\d*\.?\d+/);
    return m ? parseFloat(m[0]) : NaN;
  };
  // the frame for a marked-up drawing: the background and every mark, snapped to the 10 mm grid
  N.compositeBox = function (bg, strokes, labels) {
    var S = strokes.slice();
    if (bg && bg.w && bg.h) S.push([[bg.x, bg.y], [bg.x + bg.w * bg.s, bg.y + bg.h * bg.s]]);
    return N.snapBox(S, labels);
  };

  // ---------- dimensions (engineering style: extension lines, dimension line with arrows, value) ----------
  // A dim: {k, p: [[x, y], ...] (sketch px), q: [x, y] (where it sits), v: typed value text ('' = none), z: text size px}
  //   k 'h' horizontal, 'v' vertical, 'a' aligned: p = [p1, p2]; q = a point the dimension line passes through
  //   k 'r' radius, 'd' diameter: p = [center, a point on the circle]; q = where the value sits
  //   k 'g' angle: p = [vertex, a point on arm 1, a point on arm 2]; q = a point on the arc (its distance = arc radius)
  N.DIM_KINDS = { h: 'horizontal', v: 'vertical', a: 'aligned', r: 'radius', d: 'diameter', g: 'angle' };
  N.DIM_NPTS = { h: 2, v: 2, a: 2, r: 2, d: 2, g: 3 };
  N.DIM_SNAP_PX = 24;            // snap radius on screen (touch-friendly); divide by the zoom for sketch px
  function dist(a, b) { return Math.hypot(b[0] - a[0], b[1] - a[1]); }
  function unit(a, b) { var d = dist(a, b) || 1; return [(b[0] - a[0]) / d, (b[1] - a[1]) / d]; }
  // "Smart": the drag direction picks the kind (mostly across = horizontal, mostly up/down = vertical, else aligned)
  N.dimSmartKind = function (p1, p2) {
    var dx = Math.abs(p2[0] - p1[0]), dy = Math.abs(p2[1] - p1[1]);
    if (dx >= 2 * dy) return 'h';
    if (dy >= 2 * dx) return 'v';
    return 'a';
  };
  // the angle at vertex V between arms A and B, in degrees (0..180)
  N.angleDeg = function (V, A, B) {
    var a = Math.atan2(A[1] - V[1], A[0] - V[0]), b = Math.atan2(B[1] - V[1], B[0] - V[0]), d = Math.abs(b - a);
    if (d > Math.PI) d = 2 * Math.PI - d;
    return d * 180 / Math.PI;
  };
  // measured size: mm (grid units, 4 px = 1 mm) for lengths, radius and diameter; degrees for an angle
  N.dimMeasure = function (d) {
    var p = d.p, P = N.PX_PER_MM;
    if (d.k === 'h') return Math.abs(p[1][0] - p[0][0]) / P;
    if (d.k === 'v') return Math.abs(p[1][1] - p[0][1]) / P;
    if (d.k === 'a') return dist(p[0], p[1]) / P;
    if (d.k === 'r') return dist(p[0], p[1]) / P;
    if (d.k === 'd') return 2 * dist(p[0], p[1]) / P;
    if (d.k === 'g') return N.angleDeg(p[0], p[1], p[2]);
    return NaN;
  };
  N.fmtNum = function (x) { var r = Math.round(x * 10) / 10; return String(Math.abs(r) < 1e-9 ? 0 : r); };
  // the value shown: what was typed (exact), or the measured size (grey)
  // unit: the in | mm toggle ('mm' when not given, or d.du set by the page). A typed length (d.u = the unit it was typed in)
  // shows as typed in that unit, converted in the other; the measured size (grey) shows in the unit. Angles stay degrees.
  // a typed dim value that is just a length (optional R / Ø, a number, optional mm / in / "): only these convert with in | mm;
  // anything else ("25 ±0.1", "2X 5", "M6") is shown exactly as typed
  N.plainLength = function (v) {
    return /^\s*[RrØ⌀]?\s*\d*\.?\d+\s*(mm|in|inch|inches|")?\s*$/.test(String(v || ''));
  };
  // the start page's "Back to" button: no second code when the part name already starts with it
  N.backLabel = function (name, code) {
    name = String(name || '').trim(); code = String(code || '');
    if (!name) return 'Back to room ' + code;
    return 'Back to ' + (code && name.toUpperCase().indexOf(code.toUpperCase()) === 0 ? name : name + ' (' + code + ')');
  };
  N.dimText = function (d, unit) {
    unit = N.cleanUnit(unit || d.du);
    var v = String(d.v || '').trim();
    if (v) {
      if (d.k !== 'g' && N.plainLength(v)) {
        var L = N.parseLength(v.replace(/^\s*[RrØ⌀]\s*/, ''), d.u);
        if (isFinite(L.mm) && L.unit !== unit) v = N.fmtLen(L.mm, unit) + N.unitMark(unit);
        else if (isFinite(L.mm) && unit === 'in' && /^[\d.]+$/.test(v)) v = v + '"';
      }
      if (d.k === 'r' && !/^R/i.test(v)) v = 'R' + v;
      else if (d.k === 'd' && !/^[Ø⌀]/.test(v)) v = 'Ø' + v;
      else if (d.k === 'g' && /^[\d.]+$/.test(v)) v = v + '°';
      return { text: v, typed: true };
    }
    var m = d.k === 'g' ? N.fmtNum(N.dimMeasure(d)) : N.fmtLen(N.dimMeasure(d), unit) + N.unitMark(unit);
    return { text: d.k === 'r' ? 'R' + m : d.k === 'd' ? 'Ø' + m : d.k === 'g' ? m + '°' : m, typed: false };
  };
  // where a new dim sits: 10 mm off the shape (above / right for straight dims; outside the circle; inside the angle)
  N.dimDefaultQ = function (k, p) {
    var off = 10 * N.PX_PER_MM;
    if (k === 'h') return [(p[0][0] + p[1][0]) / 2, Math.min(p[0][1], p[1][1]) - off];
    if (k === 'v') return [Math.max(p[0][0], p[1][0]) + off, (p[0][1] + p[1][1]) / 2];
    if (k === 'a') {
      var u = unit(p[0], p[1]), n = [-u[1], u[0]];
      if (n[1] > 0 || (n[1] === 0 && n[0] < 0)) n = [-n[0], -n[1]];   // the side that is up (or right)
      return [(p[0][0] + p[1][0]) / 2 + n[0] * off, (p[0][1] + p[1][1]) / 2 + n[1] * off];
    }
    if (k === 'r' || k === 'd') { var w = unit(p[0], p[1]); return [p[1][0] + w[0] * off, p[1][1] + w[1] * off]; }
    if (k === 'g') {
      var R = Math.max(off, 0.6 * Math.min(dist(p[0], p[1]), dist(p[0], p[2])));
      var a = Math.atan2(p[1][1] - p[0][1], p[1][0] - p[0][0]), b = Math.atan2(p[2][1] - p[0][1], p[2][0] - p[0][0]), dl = b - a;
      while (dl > Math.PI) dl -= 2 * Math.PI;
      while (dl <= -Math.PI) dl += 2 * Math.PI;
      var m = a + dl / 2;
      return [p[0][0] + R * Math.cos(m), p[0][1] + R * Math.sin(m)];
    }
    return [p[0][0], p[0][1]];
  };
  // the drawing: lines [[a, b]], arrows [{tip, dir}] (dir points the way the arrow points), arc {c, r, a0, a1},
  // center mark, and the value box {x, y (center), w, h, text, typed}
  N.dimGeom = function (d) {
    var p = d.p, q = d.q, z = d.z || 20, gap = z * 0.15, ext = z * 0.35;
    var g = { lines: [], arrows: [], arc: null, mark: null, text: null };
    var t = N.dimText(d), tw = z * 0.6 * t.text.length + z * 0.4, th = z * 1.1;
    function extLine(from, to) {          // from the shape point to just past the dimension line, with a small gap
      var L = dist(from, to);
      if (L < gap + 1) return;
      var u = unit(from, to);
      g.lines.push([[from[0] + u[0] * gap, from[1] + u[1] * gap], [to[0] + u[0] * ext, to[1] + u[1] * ext]]);
    }
    function dimLine(e1, e2) {
      g.lines.push([e1, e2]);
      var u = unit(e2, e1);
      g.arrows.push({ tip: e1, dir: u }, { tip: e2, dir: [-u[0], -u[1]] });
    }
    if (d.k === 'h' || d.k === 'v' || d.k === 'a') {
      var e1, e2;
      if (d.k === 'h') { e1 = [p[0][0], q[1]]; e2 = [p[1][0], q[1]]; }
      else if (d.k === 'v') { e1 = [q[0], p[0][1]]; e2 = [q[0], p[1][1]]; }
      else {
        var u = unit(p[0], p[1]), n = [-u[1], u[0]], o = (q[0] - p[0][0]) * n[0] + (q[1] - p[0][1]) * n[1];
        e1 = [p[0][0] + n[0] * o, p[0][1] + n[1] * o]; e2 = [p[1][0] + n[0] * o, p[1][1] + n[1] * o];
      }
      extLine(p[0], e1); extLine(p[1], e2); dimLine(e1, e2);
      g.text = { x: (e1[0] + e2[0]) / 2, y: (e1[1] + e2[1]) / 2 };
    } else if (d.k === 'r' || d.k === 'd') {
      var c = p[0], r = dist(p[0], p[1]), w = dist(c, q) > 0.5 ? unit(c, q) : unit(c, p[1]);
      var tip = [c[0] + w[0] * r, c[1] + w[1] * r], m = z * 0.4;
      g.mark = [[[c[0] - m, c[1]], [c[0] + m, c[1]]], [[c[0], c[1] - m], [c[0], c[1] + m]]];
      if (d.k === 'r') { g.lines.push([c, tip]); g.arrows.push({ tip: tip, dir: w }); }
      else dimLine([c[0] - w[0] * r, c[1] - w[1] * r], tip);
      if (dist(c, q) > r) g.lines.push([tip, q]);
      g.text = { x: q[0], y: q[1] };
    } else if (d.k === 'g') {
      var V = p[0], R = Math.max(4, dist(V, q));
      var a0 = Math.atan2(p[1][1] - V[1], p[1][0] - V[0]), a1 = Math.atan2(p[2][1] - V[1], p[2][0] - V[0]), dl = a1 - a0;
      while (dl > Math.PI) dl -= 2 * Math.PI;
      while (dl <= -Math.PI) dl += 2 * Math.PI;
      a1 = a0 + dl;
      var s = dl >= 0 ? 1 : -1, P0 = [V[0] + R * Math.cos(a0), V[1] + R * Math.sin(a0)], P1 = [V[0] + R * Math.cos(a1), V[1] + R * Math.sin(a1)];
      g.arc = { c: V, r: R, a0: a0, a1: a1 };
      if (R > dist(V, p[1])) extLine(p[1], P0);
      if (R > dist(V, p[2])) extLine(p[2], P1);
      g.arrows.push({ tip: P0, dir: [s * Math.sin(a0), -s * Math.cos(a0)] }, { tip: P1, dir: [-s * Math.sin(a1), s * Math.cos(a1)] });
      var am = a0 + dl / 2, tr = R + z * 0.9;
      g.text = { x: V[0] + tr * Math.cos(am), y: V[1] + tr * Math.sin(am) };
    }
    if (g.text) { g.text.w = tw; g.text.h = th; g.text.text = t.text; g.text.typed = t.typed; }
    return g;
  };
  // the arc as short segments (for hits and the picture frame)
  N.arcPts = function (arc, n) {
    n = n || 24;
    var out = [];
    for (var i = 0; i <= n; i++) { var a = arc.a0 + (arc.a1 - arc.a0) * i / n; out.push([arc.c[0] + arc.r * Math.cos(a), arc.c[1] + arc.r * Math.sin(a)]); }
    return out;
  };
  // touched? 'text' (the value box), 'line' (any line, arrow or arc), or null. scale = current zoom
  N.dimHit = function (d, p, scale) {
    var g = N.dimGeom(d), tol = 14 / (scale || 1), T = g.text;
    if (T && Math.abs(p[0] - T.x) <= T.w / 2 + 4 / (scale || 1) && Math.abs(p[1] - T.y) <= T.h / 2 + 4 / (scale || 1)) return 'text';
    for (var i = 0; i < g.lines.length; i++) if (N.segDist(p, g.lines[i][0], g.lines[i][1]) < tol) return 'line';
    if (g.arc) { var A = N.arcPts(g.arc); for (var j = 1; j < A.length; j++) if (N.segDist(p, A[j - 1], A[j]) < tol) return 'line'; }
    return null;
  };
  // every point the dim covers (so a 1:1 picture frames it whole)
  N.dimExtent = function (d) {
    var g = N.dimGeom(d), out = [];
    g.lines.forEach(function (l) { out.push(l[0], l[1]); });
    if (g.arc) out = out.concat(N.arcPts(g.arc, 8));
    if (g.text) out.push([g.text.x - g.text.w / 2, g.text.y - g.text.h / 2], [g.text.x + g.text.w / 2, g.text.y + g.text.h / 2]);
    return out.length ? out : d.p.slice();
  };
  // a circle through a stroke (least squares). {cx, cy, r, rms, cover (radians of the circle the points go round)} or null
  N.fitCircle = function (pts) {
    var n = pts.length;
    if (n < 5) return null;
    var mx = 0, my = 0, i;
    for (i = 0; i < n; i++) { mx += pts[i][0]; my += pts[i][1]; }
    mx /= n; my /= n;
    var Sxx = 0, Syy = 0, Sxy = 0, Sx = 0, Sy = 0, Sxz = 0, Syz = 0, Sz = 0;
    for (i = 0; i < n; i++) {
      var x = pts[i][0] - mx, y = pts[i][1] - my, zz = x * x + y * y;
      Sxx += x * x; Syy += y * y; Sxy += x * y; Sx += x; Sy += y; Sxz += x * zz; Syz += y * zz; Sz += zz;
    }
    // [Sxx Sxy Sx][D]   [-Sxz]
    // [Sxy Syy Sy][E] = [-Syz]
    // [Sx  Sy  n ][F]   [-Sz ]
    var det3 = function (a) { return a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1]) - a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0]) + a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0]); };
    var M = [[Sxx, Sxy, Sx], [Sxy, Syy, Sy], [Sx, Sy, n]], b = [-Sxz, -Syz, -Sz], D0 = det3(M);
    if (Math.abs(D0) < 1e-9) return null;
    var col = function (k) { return M.map(function (row, r) { return row.map(function (v, c) { return c === k ? b[r] : v; }); }); };
    var D = det3(col(0)) / D0, E = det3(col(1)) / D0, F = det3(col(2)) / D0;
    var cx = -D / 2, cy = -E / 2, r2 = cx * cx + cy * cy - F;
    if (!(r2 > 0)) return null;
    var r = Math.sqrt(r2), ss = 0, angs = [];
    for (i = 0; i < n; i++) {
      var dx = pts[i][0] - mx - cx, dy = pts[i][1] - my - cy, e = Math.hypot(dx, dy) - r;
      ss += e * e; angs.push(Math.atan2(dy, dx));
    }
    angs.sort(function (a, c) { return a - c; });
    var gapMax = angs[0] + 2 * Math.PI - angs[n - 1];
    for (i = 1; i < n; i++) gapMax = Math.max(gapMax, angs[i] - angs[i - 1]);
    return { cx: cx + mx, cy: cy + my, r: r, rms: Math.sqrt(ss / n), cover: 2 * Math.PI - gapMax };
  };
  // a stroke that is a circle or an arc (not a straight line or a box). Same fields as fitCircle, plus full (goes all round)
  N.circleOf = function (pts) {
    var c = N.fitCircle(pts);
    if (!c || c.r < 4 || c.r > 8000 || c.rms > 0.1 * c.r || c.cover < 1.05) return null;
    c.full = c.cover > 5.2;
    return c;
  };
  // snap targets on the sketch: stroke ends, corners, centers of round strokes
  N.snapPoints = function (strokes) {
    var out = [];
    strokes.forEach(function (s) {
      if (!s || s.length < 2) return;
      out.push({ p: s[0], k: 'end' }, { p: s[s.length - 1], k: 'end' });
      var r = rdp(s, 6);
      for (var i = 1; i < r.length - 1; i++) {
        var a = unit(r[i - 1], r[i]), b = unit(r[i], r[i + 1]);
        if (a[0] * b[0] + a[1] * b[1] < Math.cos(35 * Math.PI / 180)) out.push({ p: r[i], k: 'corner' });
      }
      var c = N.circleOf(s);
      if (c) out.push({ p: [c.cx, c.cy], k: 'center' });
    });
    return out;
  };
  // the nearest snap target within rad (sketch px); else a 10 mm grid crossing within rad / 2; else the point itself
  // (gridPx: the grid step for that last fallback, sketch px; default 10 mm)
  N.snapTo = function (p, targets, rad, gridPx) {
    var best = null, bd = rad;
    for (var i = 0; i < targets.length; i++) {
      var t = targets[i], d0 = dist(p, t.p) * (t.k === 'corner' ? 1.15 : 1);
      if (d0 <= bd) { bd = d0; best = t; }
    }
    if (best) return { p: [best.p[0], best.p[1]], k: best.k };
    var G = gridPx > 0 ? gridPx : 10 * N.PX_PER_MM, gp = [Math.round(p[0] / G) * G, Math.round(p[1] / G) * G];
    if (dist(p, gp) <= rad / 2) return { p: gp, k: 'grid' };
    return { p: [p[0], p[1]], k: null };
  };
  // the straight piece of a stroke nearest p: [a, b] (sketch px)
  N.segmentAt = function (pts, p) {
    var r = rdp(pts, 6), best = null, bd = Infinity;
    for (var i = 1; i < r.length; i++) { var d0 = N.segDist(p, r[i - 1], r[i]); if (d0 < bd) { bd = d0; best = [r[i - 1], r[i]]; } }
    return best;
  };
  // an angle from two straight lines: seg [a, b] tapped at t. The arms go toward the taps. {p: [V, A, B]} or null (parallel)
  N.angleFromLines = function (s1, t1, s2, t2) {
    var d1 = [s1[1][0] - s1[0][0], s1[1][1] - s1[0][1]], d2 = [s2[1][0] - s2[0][0], s2[1][1] - s2[0][1]];
    var L1 = Math.hypot(d1[0], d1[1]), L2 = Math.hypot(d2[0], d2[1]), cr = d1[0] * d2[1] - d1[1] * d2[0];
    if (!L1 || !L2 || Math.abs(cr) / (L1 * L2) < Math.sin(2 * Math.PI / 180)) return null;
    var w = [s2[0][0] - s1[0][0], s2[0][1] - s1[0][1]], tt = (w[0] * d2[1] - w[1] * d2[0]) / cr;
    var V = [s1[0][0] + d1[0] * tt, s1[0][1] + d1[1] * tt];
    function arm(s, d, L, tap) {
      var k = ((tap[0] - V[0]) * d[0] + (tap[1] - V[1]) * d[1]) / (L * L), A = [V[0] + d[0] * k, V[1] + d[1] * k];
      if (dist(A, V) >= 6) return A;
      return dist(s[0], V) > dist(s[1], V) ? s[0].slice() : s[1].slice();
    }
    return { p: [V, arm(s1, d1, L1, t1), arm(s2, d2, L2, t2)] };
  };
  // what goes to Claude with Make it 3D: every dim as plain data (points in sketch px, like the strokes; 4 px = 1 mm)
  N.dimsPayload = function (dims) {
    var R = function (pt) { return [Math.round(pt[0]), Math.round(pt[1])]; }, r2 = function (x) { return Math.round(x * 100) / 100; };
    return (dims || []).map(function (d) {
      var typed = String(d.v || '').trim(), L = N.parseLength(typed, d.u), num = typed ? (d.k === 'g' ? N.parseMM(typed) : L.num) : NaN;
      var o = { type: N.DIM_KINDS[d.k] || d.k, value_typed: typed || null, value: isFinite(num) ? num : null,
        unit: d.k === 'g' ? 'deg' : typed && isFinite(num) ? L.unit : null,
        value_mm: d.k !== 'g' && typed && isFinite(L.mm) ? Math.round(L.mm * 10000) / 10000 : null, shown: N.dimText(d).text };
      if (d.k === 'g') { o.measured_deg = r2(N.dimMeasure(d)); o.measured_mm = null; o.vertex = R(d.p[0]); o.p1 = R(d.p[1]); o.p2 = R(d.p[2]); }
      else { o.measured_mm = r2(N.dimMeasure(d)); o.p1 = R(d.p[0]); o.p2 = R(d.p[1]); if (d.k === 'r' || d.k === 'd') o.center = R(d.p[0]); }
      o.text_at = R(d.q);
      return o;
    });
  };

  // ---------- holes (the Hole tool): tapped, clearance, dowel; THRU or a typed depth ----------
  // A hole: {k: 't' tapped | 'c' clearance | 'w' dowel, s: size ('M5' or '5' for a dowel, mm), f: dowel fit 'p' press | 's' slip,
  //          d: depth text ('' = THRU, else what was typed, e.g. '12'), x, y (sketch px, the center), g: group (one callout), t}
  N.HOLE_KINDS = { t: 'tapped', c: 'clearance', w: 'dowel' };
  N.HOLE_TAP = { M3: [0.5, 2.5], M4: [0.7, 3.3], M5: [0.8, 4.2], M6: [1, 5], M8: [1.25, 6.8], M10: [1.5, 8.5] };   // coarse pitch, tap drill (mm)
  N.HOLE_CLEAR = { M3: 3.4, M4: 4.5, M5: 5.5, M6: 6.6, M8: 9, M10: 11 };   // ISO 273 normal (medium) fit, mm
  N.HOLE_DOWEL = ['3', '4', '5', '6', '8', '10'];
  N.HOLE_FITS = { p: 'Press fit (H7 reamed)', s: 'Slip fit' };
  N.holeSizes = function (k) { return k === 'w' ? N.HOLE_DOWEL.slice() : Object.keys(N.HOLE_TAP); };
  // a hole as stored, cleaned up (bad size or kind -> null)
  N.holeOk = function (h) {
    if (!h || !N.HOLE_KINDS[h.k]) return null;
    var s = String(h.s || ''), ok = h.k === 'w' ? N.HOLE_DOWEL.indexOf(s) >= 0 : !!N.HOLE_TAP[s];
    if (!ok || !isFinite(+h.x) || !isFinite(+h.y)) return null;
    var d = String(h.d == null ? '' : h.d).trim().slice(0, 12);
    if (/^thru$/i.test(d)) d = '';
    return { k: h.k, s: s, f: h.k === 'w' ? (h.f === 's' ? 's' : 'p') : '', d: d, x: N.fine(+h.x), y: N.fine(+h.y), g: String(h.g || '').slice(0, 24), t: +h.t || 0 };
  };
  // the drawn diameter in mm: tap drill for a tapped hole (the thread is drawn outside it), clearance size, or the dowel size
  N.holeDia = function (h) { return h.k === 't' ? N.HOLE_TAP[h.s][1] : h.k === 'c' ? N.HOLE_CLEAR[h.s] : +h.s; };
  N.holeMajor = function (h) { return h.k === 'w' ? +h.s : parseFloat(String(h.s).slice(1)); };   // thread / nominal size, mm
  N.holeDepthText = function (h) { return h.d ? 'x ' + h.d + ' DEEP' : 'THRU'; };
  N.holeName = function (h) {
    if (h.k === 't') return h.s + 'x' + N.HOLE_TAP[h.s][0];
    if (h.k === 'c') return 'Ø' + N.HOLE_CLEAR[h.s] + ' CLEARANCE ' + h.s;
    return 'Ø' + h.s + ' DOWEL ' + (h.f === 's' ? 'SLIP FIT' : 'PRESS FIT H7 REAMED');
  };
  // identical holes: same kind, size, fit and depth
  N.holeSame = function (a, b) { return a.k === b.k && a.s === b.s && a.f === b.f && a.d === b.d; };
  // one callout per group: "4X M5x0.8 THRU". A group with mixed holes (one was edited alone) splits by what they are.
  N.holeCallouts = function (holes) {
    var out = [], byKey = {};
    (holes || []).slice().sort(function (a, b) { return (a.t - b.t) || (a.id < b.id ? -1 : 1); }).forEach(function (h) {
      var key = h.g + '|' + h.k + '|' + h.s + '|' + h.f + '|' + h.d;
      if (!byKey[key]) { byKey[key] = { key: key, g: h.g, holes: [] }; out.push(byKey[key]); }
      byKey[key].holes.push(h);
    });
    out.forEach(function (c) {
      var h = c.holes[0], n = c.holes.length;
      c.text = (n > 1 ? n + 'X ' : '') + N.holeName(h) + ' ' + N.holeDepthText(h);
      c.at = [h.x, h.y]; c.r = N.holeDia(h) * N.PX_PER_MM / 2;
    });
    return out;
  };
  // where a callout's text sits (sketch px): up and right of its first hole; z = text size
  N.holeCalloutBox = function (c, z) {
    var r = Math.max(c.r, 4), x = c.at[0] + r * 0.7 + z * 1.2, y = c.at[1] - r * 0.7 - z * 1.2, w = c.text.length * z * 0.62 + z * 0.6, h = z * 1.4;
    return { x: x, y: y - h / 2, w: w, h: h, tx: x + z * 0.3, ty: y, lx: c.at[0] + r * 0.7, ly: c.at[1] - r * 0.7 };
  };
  // a hole touched at p (sketch px): its circle, or near its center (touch-friendly)
  N.holeHit = function (h, p, scale) {
    return Math.hypot(p[0] - h.x, p[1] - h.y) < Math.max(N.holeDia(h) * N.PX_PER_MM / 2 + 4 / (scale || 1), 16 / (scale || 1));
  };
  // points that frame the holes and their callouts (for the 1:1 picture box)
  N.holeExtent = function (holes, z) {
    var pts = [];
    (holes || []).forEach(function (h) { var r = N.holeMajor(h) * N.PX_PER_MM / 2 + 8; pts.push([h.x - r, h.y - r], [h.x + r, h.y + r]); });
    N.holeCallouts(holes).forEach(function (c) { var b = N.holeCalloutBox(c, z || 20); pts.push([b.x, b.y], [b.x + b.w, b.y + b.h]); });
    return pts;
  };
  // the request's `holes` list: exact sizes for Claude (x_mm, y_mm: sketch px / 4, same frame as the strokes, y down)
  N.holesPayload = function (holes) {
    return (holes || []).slice().sort(function (a, b) { return (a.t - b.t) || (a.id < b.id ? -1 : 1); }).map(function (h) {
      var dn = h.d ? N.holeDepthMM(h.d) : null;   // a bare number is mm (holes are metric, whatever the in | mm toggle)
      return { type: N.HOLE_KINDS[h.k], size: h.k === 'w' ? 'Ø' + h.s : h.s, thread: h.k === 't' ? h.s + 'x' + N.HOLE_TAP[h.s][0] : null,
        fit: h.k === 'w' ? (h.f === 's' ? 'slip' : 'press_h7_reamed') : h.k === 'c' ? 'normal' : null,
        depth: h.d ? (dn !== null ? dn : h.d) : 'THRU', depth_mm: h.d ? dn : null, depth_typed: h.d || null, dia_mm: N.holeDia(h),
        x_mm: Math.round(h.x / N.PX_PER_MM * 10000) / 10000, y_mm: Math.round(h.y / N.PX_PER_MM * 10000) / 10000, x: h.x, y: h.y, group: h.g,
        callout: N.holeName(h) + ' ' + N.holeDepthText(h) };
    });
  };

  // hole depth in mm: a bare number is mm (holes are metric); "12mm" -> 12; '0.5"' or "0.5 in" -> 12.7; else null
  N.holeDepthMM = function (d) {
    var t = String(d == null ? '' : d).trim().toLowerCase().replace(/,/g, '.');
    var m = t.match(/^(\d*\.?\d+)\s*(mm|"|in|inch|inches)?$/);
    if (!m) return null;
    var n = parseFloat(m[1]);
    return m[2] && m[2] !== 'mm' ? Math.round(n * 25.4 * 1000) / 1000 : n;
  };
  // what is kept as the depth text: "12mm" and "12 mm" become "12" (same callout group as "12"); anything else as typed
  N.holeDepthClean = function (d) {
    var t = String(d == null ? '' : d).trim().replace(/^thru$/i, '');
    var m = t.match(/^(\d*\.?\d+)\s*mm$/i);
    return (m ? m[1] : t).slice(0, 12);
  };

  // ---------- units: the "in | mm" toggle (every typed length except hole data) ----------
  // Lengths are kept in mm; the toggle only changes how they are typed and shown. Sticks per device and per account.
  N.MM_PER_IN = 25.4;
  N.cleanUnit = function (u) { return u === 'in' ? 'in' : 'mm'; };
  // a typed length -> {num (as typed), unit (a mark in the text wins: " in inch mm; else the default), mm}; NaN if no number
  N.parseLength = function (txt, unit) {
    var t = String(txt || '').trim().toLowerCase().replace(/,/g, '.'), m = t.match(/-?\d*\.?\d+/), def = N.cleanUnit(unit);
    if (!m) return { num: NaN, unit: def, mm: NaN };
    // feet and inches (a Room plan wall: "12' 6\"", "~11' 9\"", "12 ft"): read as inches, so value_mm is the real length
    var ft = t.replace(/^[~\u2248]\s*/, '').replace(/[\u2018\u2019\u2032]/g, "'").replace(/[\u201c\u201d\u2033]/g, '"')
      .match(/^(\d*\.?\d+)\s*(?:'|ft|feet|foot)\s*-?\s*(?:(\d*\.?\d+)\s*(?:"|in|inch|inches)?)?$/);
    if (ft) { var inch = +ft[1] * 12 + (ft[2] ? +ft[2] : 0); return { num: inch, unit: 'in', mm: Math.round(inch * N.MM_PER_IN * 10000) / 10000 }; }
    var u = /"|\bin\b|inch|\d\s*in$/.test(t) ? 'in' : /mm/.test(t) ? 'mm' : def, n = parseFloat(m[0]);
    return { num: n, unit: u, mm: u === 'in' ? Math.round(n * N.MM_PER_IN * 10000) / 10000 : n };
  };
  // mm -> a number in the unit (in: 4 decimals; mm: 4 decimals too, so nothing is lost on the way back)
  N.toUnit = function (mm, unit) { var x = unit === 'in' ? +mm / N.MM_PER_IN : +mm; return Math.round(x * 10000) / 10000; };
  N.fromUnit = function (x, unit) { var m = unit === 'in' ? +x * N.MM_PER_IN : +x; return Math.round(m * 10000) / 10000; };
  // mm as short text in the unit: mm with 1 decimal ("25.4"), inches with up to 3 ("1", "0.375")
  N.fmtLen = function (mm, unit) {
    if (!isFinite(mm)) return '';
    if (unit !== 'in') return N.fmtNum(mm);
    var r = Math.round(mm / N.MM_PER_IN * 1000) / 1000;
    return String(Math.abs(r) < 1e-9 ? 0 : r);
  };
  N.unitMark = function (unit) { return unit === 'in' ? '"' : ''; };
  N.unitName = function (unit) { return unit === 'in' ? 'in' : 'mm'; };

  // ---------- basic shapes (N-66): line, rectangle, circle on the hand sketch ----------
  // A shape: {k: 'l' line | 'r' rectangle | 'c' circle, p: [a, b] (sketch px), c: 'k' | 'r', t}
  //   line: a to b; rectangle: corner a to the opposite corner b (square to the grid); circle: center a, b on the circle
  N.SHAPE_KINDS = { l: 'line', r: 'rect', c: 'circle' };
  N.shapeOk = function (v) {
    if (!v || !N.SHAPE_KINDS[v.k]) return null;
    var p = typeof v.p === 'string' ? N.unpackPts(v.p) : Array.isArray(v.p) ? v.p.map(function (q) { return [+q[0], +q[1]]; }) : [];
    if (p.length !== 2 || !p.every(function (q) { return isFinite(q[0]) && isFinite(q[1]); })) return null;
    if (Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]) < 1) return null;
    if (v.k === 'r' && (Math.abs(p[1][0] - p[0][0]) < 1 || Math.abs(p[1][1] - p[0][1]) < 1)) return null;
    return { k: v.k, p: p, c: v.c === 'r' ? 'r' : 'k', t: +v.t || 0 };
  };
  N.shapeRadius = function (s) { return dist(s.p[0], s.p[1]); };
  // the outline as points (a closed rectangle and circle repeat the first point)
  N.shapePts = function (s, n) {
    var a = s.p[0], b = s.p[1];
    if (s.k === 'l') return [a.slice(), b.slice()];
    if (s.k === 'r') return [[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]], [a[0], a[1]]];
    var r = N.shapeRadius(s), out = [];
    n = n || 64;
    for (var i = 0; i <= n; i++) { var t = i / n * 2 * Math.PI; out.push([a[0] + r * Math.cos(t), a[1] + r * Math.sin(t)]); }
    return out;
  };
  // exact snap targets: line ends and middle; rectangle corners, edge middles and center; circle center and quadrants
  N.shapeSnapPoints = function (s) {
    var a = s.p[0], b = s.p[1], out = [];
    if (s.k === 'l') out.push({ p: a.slice(), k: 'end' }, { p: b.slice(), k: 'end' }, { p: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], k: 'end' });
    else if (s.k === 'r') {
      var mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
      [[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]]].forEach(function (q) { out.push({ p: q, k: 'end' }); });
      [[mx, a[1]], [b[0], my], [mx, b[1]], [a[0], my]].forEach(function (q) { out.push({ p: q, k: 'end' }); });
      out.push({ p: [mx, my], k: 'center' });
    } else {
      var r = N.shapeRadius(s);
      out.push({ p: a.slice(), k: 'center' });
      [[r, 0], [0, r], [-r, 0], [0, -r]].forEach(function (d) { out.push({ p: [a[0] + d[0], a[1] + d[1]], k: 'end' }); });
    }
    return out;
  };
  // touched at p (on its outline; scale = zoom)
  N.shapeHit = function (s, p, scale) {
    var tol = 14 / (scale || 1);
    if (s.k === 'c') return Math.abs(dist(s.p[0], p) - N.shapeRadius(s)) < tol;
    var P = N.shapePts(s);
    for (var i = 1; i < P.length; i++) if (N.segDist(p, P[i - 1], P[i]) < tol) return true;
    return false;
  };
  N.shapeExtent = function (s) {
    if (s.k !== 'c') return N.shapePts(s);
    var c = s.p[0], r = N.shapeRadius(s);
    return [[c[0] - r, c[1] - r], [c[0] + r, c[1] + r]];
  };
  N.shapeMove = function (s, dx, dy) { return s.p.map(function (q) { return [q[0] + dx, q[1] + dy]; }); };
  // the size, for the status line while dragging: "Rectangle 40 x 20 mm", "Circle Ø20 mm", "Line 35 mm" (in the unit)
  N.shapeText = function (s, unit) {
    var P = N.PX_PER_MM, a = s.p[0], b = s.p[1], u = ' ' + N.unitName(unit), f = function (px) { return N.fmtLen(px / P, unit); };
    if (s.k === 'r') return 'Rectangle ' + f(Math.abs(b[0] - a[0])) + ' x ' + f(Math.abs(b[1] - a[1])) + u;
    if (s.k === 'c') return 'Circle Ø' + f(2 * N.shapeRadius(s)) + u;
    return 'Line ' + f(dist(a, b)) + u;
  };
  // "Snap to grid": the nearest grid crossing (step in sketch px)
  N.gridSnap = function (p, step) { return [Math.round(p[0] / step) * step, Math.round(p[1] / step) * step]; };
  // the grid step shapes snap to: 5 mm, or 1 mm when zoomed in far enough to see the 1 mm lines;
  // inch mode (unit 'in'): 1/8 in, or 1/16 in zoomed in
  N.shapeGridStep = function (scale, unit) {
    if (unit === 'in') return (scale > 3 ? 25.4 / 16 : 25.4 / 8) * N.PX_PER_MM;
    return (scale > 3 ? 1 : 5) * N.PX_PER_MM;
  };
  // the drawn grid: square size (mm), a heavier line every `major` squares, fine lines (mm) when zoomed in, its name
  N.gridSpec = function (unit) {
    return unit === 'in' ? { sq: 25.4 / 4, major: 4, fine: 25.4 / 16, name: '1/4 in' } : { sq: 10, major: 5, fine: 1, name: '10 mm' };
  };
  // the request's `shapes` list: exact geometry for Claude, in mm (sketch px / 4, y down, same frame as holes) and sketch px
  N.shapesPayload = function (shapes, unit) {
    var m = function (x) { return Math.round(x / N.PX_PER_MM * 10000) / 10000; }, R = function (q) { return [N.fine(q[0]), N.fine(q[1])]; };
    return (shapes || []).slice().sort(function (a, b) { return (a.t - b.t) || (a.id < b.id ? -1 : 1); }).map(function (s) {
      var a = s.p[0], b = s.p[1], o = { type: N.SHAPE_KINDS[s.k], color: s.c === 'r' ? 'red' : 'black' };
      if (s.k === 'l') { o.x1_mm = m(a[0]); o.y1_mm = m(a[1]); o.x2_mm = m(b[0]); o.y2_mm = m(b[1]); o.length_mm = m(dist(a, b)); o.p1 = R(a); o.p2 = R(b); }
      else if (s.k === 'r') {
        o.x_mm = m(Math.min(a[0], b[0])); o.y_mm = m(Math.min(a[1], b[1])); o.w_mm = m(Math.abs(b[0] - a[0])); o.h_mm = m(Math.abs(b[1] - a[1]));
        o.p1 = R([Math.min(a[0], b[0]), Math.min(a[1], b[1])]); o.p2 = R([Math.max(a[0], b[0]), Math.max(a[1], b[1])]);
      } else { var r = N.shapeRadius(s); o.cx_mm = m(a[0]); o.cy_mm = m(a[1]); o.r_mm = m(r); o.d_mm = m(2 * r); o.center = R(a); o.r_px = Math.round(r * 100) / 100; }
      o.shown_unit = N.cleanUnit(unit);
      return o;
    });
  };

  // ---------- "Remember my view" (signed in): the view as small prefs ----------
  // The database keeps users/<key>/prefs/<p> only as a number, true/false, or text up to 200 characters, with keys
  // of letters, digits and _ (up to 30). So: room 'ABCD'; cam 'px,py,pz,tx,ty,tz' (0.1 mm); split %; pip 'on,big,x,y,w,h'
  // (big L|R; x.. empty = docked); kb 'float,x,y,w,h'; chat and ftree true = open.
  N.PREF_KEY_RE = /^[A-Za-z0-9_]{1,30}$/;
  N.prefsOk = function (o) {
    return Object.keys(o || {}).every(function (k) {
      var v = o[k];
      return N.PREF_KEY_RE.test(k) && (typeof v === 'boolean' || (typeof v === 'number' && isFinite(v)) || (typeof v === 'string' && v.length <= 200));
    });
  };
  var r1 = function (x) { return Math.round(+x * 10) / 10; }, ri = function (x) { return Math.round(+x || 0); };
  N.viewPrefs = function (st) {
    var o = {};
    if (st.room && N.validCode(st.room)) o.room = st.room;
    if (st.cam && st.cam.p && st.cam.t) o.cam = st.cam.p.concat(st.cam.t).map(r1).join(',');
    if (isFinite(+st.split)) o.split = Math.round(+st.split * 10) / 10;
    if (st.pip) { var b = st.pip.box; o.pip = [st.pip.on ? 1 : 0, st.pip.big === 'right' ? 'R' : 'L'].concat(b ? [ri(b.x), ri(b.y), ri(b.w), ri(b.h)] : []).join(','); }
    if (st.kb) o.kb = [st.kb.float ? 1 : 0, ri(st.kb.x), ri(st.kb.y), ri(st.kb.w), ri(st.kb.h)].join(',');
    if (typeof st.chat === 'boolean') o.chat = st.chat;
    if (typeof st.ftree === 'boolean') o.ftree = st.ftree;
    if (st.unit === 'in' || st.unit === 'mm') o.unit = st.unit;
    if (typeof st.snap === 'boolean') o.snap = st.snap;
    if (typeof st.edges === 'boolean') o.edges = st.edges;
    return o;
  };
  // prefs (from the database; anything odd is ignored) -> {room, cam, split, pip, kb, chat, ftree}; null = not saved
  N.readPrefs = function (o) {
    o = o && typeof o === 'object' ? o : {};
    var out = { room: null, cam: null, split: null, pip: null, kb: null, chat: null, ftree: null, unit: null, snap: null, edges: null };
    if (typeof o.room === 'string' && N.validCode(o.room)) out.room = o.room;
    var nums = function (t, n) { if (typeof t !== 'string') return null; var a = t.split(','); if (a.length !== n) return null; a = a.map(Number); return a.every(isFinite) ? a : null; };
    var c = nums(o.cam, 6);
    if (c) out.cam = { p: c.slice(0, 3), t: c.slice(3) };
    if (typeof o.split === 'number' && o.split >= 15 && o.split <= 85) out.split = o.split;
    if (typeof o.pip === 'string') {
      var a = o.pip.split(','), box = a.length === 6 ? nums(a.slice(2).join(','), 4) : null;
      if ((a[0] === '0' || a[0] === '1') && (a[1] === 'L' || a[1] === 'R') && (a.length === 2 || box))
        out.pip = { on: a[0] === '1', big: a[1] === 'R' ? 'right' : 'left', box: box ? { x: box[0], y: box[1], w: box[2], h: box[3] } : null };
    }
    var k = nums(o.kb, 5);
    if (k && (k[0] === 0 || k[0] === 1)) out.kb = { float: k[0] === 1, x: k[1], y: k[2], w: k[3], h: k[4] };
    if (typeof o.chat === 'boolean') out.chat = o.chat;
    if (typeof o.ftree === 'boolean') out.ftree = o.ftree;
    if (o.unit === 'in' || o.unit === 'mm') out.unit = o.unit;
    if (typeof o.snap === 'boolean') out.snap = o.snap;
    if (typeof o.edges === 'boolean') out.edges = o.edges;
    return out;
  };

  // ---------- the floating keyboard: keep it on screen and at least a usable size ----------
  // (shared by every floating panel: a box {x, y, w, h} inside an area vw x vh, at least minW x minH, at most maxW x maxH)
  N.boxClamp = function (b, vw, vh, minW, minH, maxW, maxH) {
    var w = Math.min(Math.max(minW, +b.w || 0), Math.max(minW, maxW)), h = Math.min(Math.max(minH, +b.h || 0), Math.max(minH, maxH));
    var x = Math.min(Math.max(0, +b.x || 0), Math.max(0, vw - w)), y = Math.min(Math.max(0, +b.y || 0), Math.max(0, vh - h));
    return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
  };
  N.KB_MIN_W = 240; N.KB_MIN_H = 220;
  N.kbClamp = function (b, vw, vh) { return N.boxClamp(b, vw, vh, N.KB_MIN_W, N.KB_MIN_H, vw, vh); };

  // ---------- the floating picture in picture: inside the work area, not tiny, not the whole area, not a sliver ----------
  N.PIP_MIN_W = 160; N.PIP_MIN_H = 110; N.PIP_MAX = 0.9; N.PIP_ASPECT = [0.4, 3];   // max: share of the area; aspect: w / h
  N.pipSize = function (w, h, mw, mh) {
    w = +w || 0; h = +h || 0;
    if (w > 0 && h > 0) { if (w / h > N.PIP_ASPECT[1]) w = h * N.PIP_ASPECT[1]; else if (w / h < N.PIP_ASPECT[0]) h = w / N.PIP_ASPECT[0]; }
    var maxW = Math.max(N.PIP_MIN_W, mw * N.PIP_MAX), maxH = Math.max(N.PIP_MIN_H, mh * N.PIP_MAX);
    return { w: Math.round(Math.min(maxW, Math.max(N.PIP_MIN_W, w))), h: Math.round(Math.min(maxH, Math.max(N.PIP_MIN_H, h))) };
  };
  N.pipClamp = function (b, mw, mh) {
    var s = N.pipSize(b.w, b.h, mw, mh);
    return N.boxClamp({ x: b.x, y: b.y, w: s.w, h: s.h }, mw, mh, N.PIP_MIN_W, N.PIP_MIN_H, s.w, s.h);
  };

  // ---------- N-107 panes: 3D, 2D and Chat share the screen; one layout per orientation, kept on this device only ----------
  // A layout L (app.js draws it, these only decide):
  //   one   the pane that fills the space when there are no halves
  //   a, b  the two halves (left and right on a wide screen, top and bottom on a tall one); one of them may be 'pick',
  //         the open-half picker that offers the other panes by name
  //   sw    the half whose strip carries the 2-way switch ('a' | 'b'), only while there are halves
  //   split where the line between the halves sits, 15..85 (% of the width or height)
  //   fl    {pane: true} for each pane floating over the rest
  //   was   {pane: 'one' | 'a' | 'b' | 'f'}: where a pane in the dock goes back to when its tab is tapped
  //   full  the pane in Full screen, or null; before = the layout Full screen goes back to
  // A pane that is in none of one, a, b and fl waits in the dock. One pane always fills the space (P-8).
  N.PANES = ['3d', '2d', 'chat'];
  var PANE_OK = function (k) { return N.PANES.indexOf(k) >= 0; };
  var otherSide = function (s) { return s === 'a' ? 'b' : 'a'; };
  function paneCopy(L) {
    L = L && typeof L === 'object' ? L : {};
    var fl = {}, was = {};
    N.PANES.forEach(function (k) {
      if (L.fl && L.fl[k] === true) fl[k] = true;
      if (L.was && ['one', 'a', 'b', 'f'].indexOf(L.was[k]) >= 0) was[k] = L.was[k];
    });
    return { one: L.one || null, a: L.a || null, b: L.b || null, sw: L.sw || null, split: L.split, fl: fl, was: was, full: L.full || null, before: L.before || null };
  }
  // where pane k is now: 'one' | 'a' | 'b' | 'f' (floating) | 'd' (the dock)
  N.paneWhere = function (L, k) { return L.one === k ? 'one' : L.a === k ? 'a' : L.b === k ? 'b' : L.fl && L.fl[k] ? 'f' : 'd'; };
  N.paneHalves = function (L) { return !!(L && L.a && L.b); };
  N.paneShown = function (L) { return N.PANES.filter(function (k) { return N.paneWhere(L, k) !== 'd'; }); };
  // the next pane after k (in 3D, 2D, Chat order) to fill a space that k leaves: one from the dock first, else a floating one
  function paneNextFree(L, k) {
    var i = N.PANES.indexOf(k), order = [1, 2].map(function (d) { return N.PANES[(i + d + 3) % 3]; });
    var dock = order.filter(function (p) { return N.paneWhere(L, p) === 'd'; });
    return dock.length ? dock[0] : order.filter(function (p) { return N.paneWhere(L, p) === 'f'; })[0] || null;
  }
  // any saved or changed layout -> a sound one (unknown names dropped, no pane in two places, one pane always fills)
  N.paneClean = function (L0) {
    var L = paneCopy(L0), seen = {};
    var take = function (v, pickOk) { if (v === 'pick' && pickOk) return v; if (!PANE_OK(v) || seen[v]) return null; seen[v] = 1; return v; };
    L.a = take(L.a, true); L.b = take(L.b, true);
    if (L.a === 'pick' && L.b === 'pick') L.a = L.b = null;
    if (L.a && L.b) L.one = null;
    else { var single = L.a && L.a !== 'pick' ? L.a : L.b && L.b !== 'pick' ? L.b : null; if (single) delete seen[single]; L.a = L.b = null; L.one = take(L.one) || take(single); }
    N.PANES.forEach(function (k) { if (seen[k]) delete L.fl[k]; });
    if (!L.a && !L.one) { L.one = ['2d', '3d', 'chat'].filter(function (p) { return N.paneWhere(L, p) === 'd'; })[0] || '2d'; delete L.fl[L.one]; }
    L.sw = L.a && L.b ? (L.sw === 'a' || L.sw === 'b' ? L.sw : L.a === 'pick' ? 'a' : 'b') : null;
    L.split = isFinite(+L.split) && L.split !== null && L.split !== '' ? Math.min(85, Math.max(15, +L.split)) : 50;
    if (PANE_OK(L.full) && L.before) {
      var B = paneCopy(L.before); B.full = null; B.before = null; L.before = N.paneClean(B);
      L.one = L.full; L.a = L.b = null; L.sw = null; L.fl = {};
    } else { L.full = null; L.before = null; }
    return L;
  };
  // Full screen off: the layout from before it, as it was
  function paneUnfull(L) { if (!L.full || !L.before) return paneCopy(L); var R = paneCopy(L.before); R.full = null; R.before = null; return R; }
  // pane k goes into space s ('one' | 'a' | 'b'): the pane that was there waits in the dock (and comes back there);
  // k leaves wherever it was (the other half: the two swap)
  N.paneSet = function (L0, s, k) {
    var L = paneUnfull(N.paneClean(L0));
    if (!PANE_OK(k)) return N.paneClean(L);
    if (s === 'one') {
      if (N.paneHalves(L)) return N.paneSet(L, L.sw || 'b', k);
      var old = L.one; if (old === k) return N.paneClean(L);
      L.one = k; delete L.fl[k]; if (old) L.was[old] = 'one';
      return N.paneClean(L);
    }
    if (!N.paneHalves(L)) return N.paneSnap(L, k, s);
    var o = otherSide(s);
    if (L[s] === k) return N.paneClean(L);
    if (L[o] === k) { L[o] = L[s]; L[s] = k; }
    else { var was = L[s]; L[s] = k; delete L.fl[k]; if (was && was !== 'pick') L.was[was] = s; }
    return N.paneClean(L);
  };
  // the grip of pane k let go at the side edge s ('a' = left or top, 'b' = right or bottom): k takes that half.
  // From one pane: the pane that filled the space keeps the other half, or (k was that pane) the other half shows the picker.
  N.paneSnap = function (L0, k, s) {
    var L = paneUnfull(N.paneClean(L0)), o = otherSide(s);
    if (!PANE_OK(k) || (s !== 'a' && s !== 'b')) return N.paneClean(L);
    if (N.paneHalves(L)) {
      if (L[s] === k) return N.paneClean(L);
      if (L[o] === k) { L[o] = L[s]; L[s] = k; }
      else { var old = L[s]; L[s] = k; delete L.fl[k]; if (old !== 'pick') L.was[old] = s; }
    } else {
      var X = L.one; L.one = null; L[s] = k; delete L.fl[k];
      L[o] = X && X !== k ? X : 'pick';
    }
    L.sw = o;
    return N.paneClean(L);
  };
  // pane k leaves its space: 'f' = it floats, 'd' = minimize to the dock (it comes back where it was). The space it left:
  // the other half's pane fills it all, else the next pane comes up (P-8).
  function paneLeave(L0, k, to) {
    var L = paneUnfull(N.paneClean(L0)), w = N.paneWhere(L, k);
    if (!PANE_OK(k) || w === to) return N.paneClean(L);
    if (to === 'd') L.was[k] = w;
    if (w === 'f') delete L.fl[k];
    else if (w === 'one') { L.one = null; var n = paneNextFree(L, k); L.one = n; if (n) delete L.fl[n]; }
    else if (w === 'a' || w === 'b') { var X = L[otherSide(w)]; L.a = L.b = null; L.sw = null; L.one = X && X !== 'pick' ? X : null; if (!L.one) { L.one = paneNextFree(L, k); delete L.fl[L.one]; } }
    if (to === 'f') L.fl[k] = true;
    if (!L.one && !L.a) { L.one = k; delete L.fl[k]; }      // nothing else to show: it stays
    return N.paneClean(L);
  }
  N.paneFloat = function (L, k) { return paneLeave(L, k, 'f'); };
  N.paneDock = function (L, k) { return paneLeave(L, k, 'd'); };
  // a tab in the dock tapped: the pane comes back where it was. narrow (phone portrait, P-9): it fills the screen and the
  // one there goes to the dock. In Full screen: Full screen ends first.
  N.paneOpen = function (L0, k, narrow) {
    var L = N.paneClean(L0);
    if (L.full) { L = N.paneClean(paneUnfull(L)); if (N.paneWhere(L, k) !== 'd') return L; }
    if (!PANE_OK(k) || N.paneWhere(L, k) !== 'd') return L;
    var back = L.was[k] || 'one';
    if (back === 'f' && !narrow) { L.fl[k] = true; return N.paneClean(L); }
    if (N.paneHalves(L)) return N.paneSet(L, back === 'a' || back === 'b' ? back : L.a === 'pick' ? 'a' : L.b === 'pick' ? 'b' : L.sw || 'b', k);
    if (!narrow && (back === 'a' || back === 'b') && L.one) { var o = otherSide(back); L[back] = k; L[o] = L.one; L.one = null; L.sw = o; return N.paneClean(L); }
    return N.paneSet(L, 'one', k);
  };
  // Full screen: k fills everything, the other two wait in the dock; again = the layout from before (P-7)
  N.paneFull = function (L0, k) {
    var L = N.paneClean(L0);
    if (L.full === k) return N.paneClean(paneUnfull(L));
    var base = L.full ? L.before : paneCopy(L); base = paneCopy(base); base.full = null; base.before = null;
    return N.paneClean({ one: k, split: base.split, was: base.was, full: k, before: base });
  };
  // a swipe across a strip, or Q / Shift+Q: the next (by = 1) or the one before (by = -1) in that space. A half cycles through
  // the panes that are not in the other half; in Full screen the next pane takes Full screen.
  N.paneNext = function (L0, s, by) {
    var L = N.paneClean(L0); by = by < 0 ? -1 : 1;
    if (L.full) { var f = N.PANES[(N.PANES.indexOf(L.full) + by + 3) % 3]; L.full = f; L.one = f; return N.paneClean(L); }
    if (s !== 'one' && !N.paneHalves(L)) s = 'one';
    if (s === 'one' && N.paneHalves(L)) s = L.sw || 'b';
    var cur = s === 'one' ? L.one : L[s], C = s === 'one' ? N.PANES.slice() : N.PANES.filter(function (p) { return p !== L[otherSide(s)]; });
    var n = cur === 'pick' || C.indexOf(cur) < 0 ? C[by > 0 ? 0 : C.length - 1] : C[(C.indexOf(cur) + by + C.length) % C.length];
    return N.paneSet(L, s, n);
  };
  // the two panes the 2-way switch (or the picker) of half s offers: the ones not in the other half
  N.paneChoices = function (L, s) { var o = L[otherSide(s)]; return N.PANES.filter(function (p) { return p !== o; }); };
  // a fresh device: wide = 2D on the left, 3D on the right (its switch: 3D | Chat); tall = 2D fills, 3D and Chat in the dock
  N.paneStart = function (portrait) { return N.paneClean(portrait ? { one: '2d' } : { a: '2d', b: '3d', sw: 'b' }); };
  // the device turned: this orientation's own layout, with the pane in use in front (P-10). The first time on a wide screen
  // the pane in use takes the left half and the right half shows the picker; on a tall one it fills the screen.
  N.paneTurn = function (saved, portrait, use) {
    use = PANE_OK(use) ? use : '2d';
    if (saved && typeof saved === 'object') { var L = N.paneClean(saved); return N.paneWhere(L, use) === 'd' ? N.paneOpen(L, use, portrait) : L; }
    return N.paneClean(portrait ? { one: use } : { a: use, b: 'pick', sw: 'b' });
  };
  // a grip let go at (x, y) in a W x H space: the half it snaps to ('a' | 'b'), or '' = it floats there.
  // Wide: the left or right edge; tall: the top or bottom edge (P-2, P-9). zone = how close counts as the edge, px.
  N.paneSide = function (x, y, W, H, portrait, zone) {
    zone = zone || 40;
    if (portrait) return y <= zone ? 'a' : y >= H - zone ? 'b' : '';
    return x <= zone ? 'a' : x >= W - zone ? 'b' : '';
  };

  // ---------- N-108: the most-used strip (up to 6 tools, by how often and how lately this person uses them, per pane) ----------
  // counts = {tool: score}; every use multiplies the others by 0.97 (older use counts less) and adds 1 to the tool used
  N.USE_FADE = 0.97;
  N.useBump = function (counts, id) {
    var o = {}, c = counts && typeof counts === 'object' ? counts : {};
    Object.keys(c).forEach(function (k) { var v = +c[k] * N.USE_FADE; if (isFinite(v) && v >= 0.05 && /^[A-Za-z0-9_]{1,24}$/.test(k)) o[k] = Math.round(v * 1000) / 1000; });
    if (/^[A-Za-z0-9_]{1,24}$/.test(String(id))) o[id] = Math.round(((o[id] || 0) + 1) * 1000) / 1000;
    return o;
  };
  // the strip: tools in `allowed` (in their own order for ties), used at least twice lately (score >= 1.5), most used first
  N.mostUsed = function (counts, allowed, max) {
    var c = counts && typeof counts === 'object' ? counts : {}, A = Array.isArray(allowed) ? allowed : [];
    return A.filter(function (id) { return +c[id] >= 1.5; })
      .map(function (id, i) { return { id: id, s: +c[id], i: i }; })
      .sort(function (x, y) { return y.s - x.s || x.i - y.i; })
      .slice(0, max === undefined ? 6 : max).map(function (x) { return x.id; });
  };

  if (typeof module !== 'undefined' && module.exports) { module.exports = N; require('./sketch2d.js'); }   // the drafting geometry (its own <script> in the page)
})(typeof globalThis !== 'undefined' ? globalThis : this);
