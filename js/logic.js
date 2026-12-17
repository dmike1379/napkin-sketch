/* Napkin Sketch - logic.js
   Pure helpers with no page and no Firebase: geometry, sketch -> 3D spec, packing points small, room codes, names.
   Runs in the browser (window.NAPKIN) and in Node for tests (require). */
(function (G) {
  'use strict';
  var N = G.NAPKIN = G.NAPKIN || {};
  N.PX_PER_MM = 4;                               // sketch grid: 4 px = 1 mm, 10 mm squares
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

  if (typeof module !== 'undefined' && module.exports) module.exports = N;
})(typeof globalThis !== 'undefined' ? globalThis : this);
