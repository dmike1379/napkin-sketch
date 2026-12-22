/* Napkin Sketch - roomtool.js: the Room feature pack (N-72). Loaded only for accounts that have Room switched on.
   A panel over the sketch: load a photo sphere, look around, tap each floor corner, type one wall's tape length,
   Square up, then "Put on napkin" draws the plan on the room's sketch (lines + Napkin dimensions + area) for everyone.
   The math is in roommath.js. Ported from the standalone demo v3_room. window.RD = test hooks (same as v3_room). */
(function (G) {
  'use strict';
  var N = G.NAPKIN, RM = N.RoomMath, D2R = RM.D2R;
  var CSS = [
    '#rtWrap{position:fixed;inset:0;z-index:60;display:flex;flex-direction:column;background:#1d2126;color:#eee;font-family:inherit}',
    '#rtWrap[hidden]{display:none!important}',
    '#rtBar{flex:none;display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:6px 8px;background:#2a2f36}',
    '#rtBar button,#rtBar label.btn,#rtAsk button{font-size:16px;min-height:40px;padding:8px 10px;border:0;border-radius:8px;background:#48505b;color:#fff;touch-action:manipulation;white-space:nowrap;cursor:pointer;font-family:inherit}',
    '#rtBar .go,#rtAsk .go{background:#2f7de1;font-weight:600}',
    '#rtBar button.on{background:#2e9e5b}',
    '#rtBar button:disabled{opacity:.38}',
    '#rtBar button[hidden]{display:none!important}',
    '#rtBar .ttl{font-weight:700;margin-right:4px}',
    '#rtClose{margin-left:auto;min-width:44px;font-size:22px!important;padding:4px 10px!important}',
    '#rtFile{display:none}',
    '#rtMsg{flex:none;padding:6px 10px;font-size:15px;color:#cfe8ff;background:#23282e;min-height:30px}',
    '#rtMsg.bad{color:#ffb37a}',
    '#rtAsk{flex:none;display:flex;gap:6px;align-items:center;padding:6px 8px;background:#33404f;flex-wrap:wrap}',
    '#rtAsk[hidden],#rtAng[hidden]{display:none!important}',
    '#rtAng{flex:none;display:flex;gap:6px;align-items:center;padding:6px 8px;background:#2f4a3c;flex-wrap:wrap}',
    '#rtAng button{font-size:16px;min-height:40px;padding:8px 10px;border:0;border-radius:8px;background:#48505b;color:#fff;touch-action:manipulation;white-space:nowrap;cursor:pointer;font-family:inherit}',
    '#rtAng .go{background:#2f7de1;font-weight:600}#rtAng button.on{background:#2e9e5b}#rtAng button:disabled{opacity:.38}',
    '#rtAng input{font-size:18px;padding:7px 8px;width:5.5em;border-radius:6px;border:1px solid #889}',
    '#rtAsk input{font-size:18px;padding:7px 8px;width:9em;border-radius:6px;border:1px solid #889}',
    '#rtMain{flex:1;min-height:0;display:flex;flex-direction:column}',
    '#rtView{position:relative;flex:55 1 0;min-height:0;background:#111}',
    '#rtPaperWrap{position:relative;flex:45 1 0;min-height:0}',
    '@media (min-aspect-ratio:1/1){#rtMain{flex-direction:row}#rtView{flex:58 1 0}#rtPaperWrap{flex:42 1 0}}',
    '#rtGl,#rtOv{position:absolute;inset:0;width:100%;height:100%;display:block}',
    '#rtGl{touch-action:none;cursor:grab}#rtOv{pointer-events:none}',
    '#rtCross{position:absolute;left:50%;top:50%;width:36px;height:36px;margin:-18px 0 0 -18px;pointer-events:none}',
    '#rtCross::before,#rtCross::after{content:"";position:absolute;background:#ff3b3b;box-shadow:0 0 2px #000}',
    '#rtCross::before{left:17px;top:0;width:2px;height:36px}#rtCross::after{top:17px;left:0;height:2px;width:36px}',
    '#rtVbtns{position:absolute;right:8px;bottom:8px;display:flex;flex-direction:column;gap:6px}',
    '#rtVbtns button{min-width:48px;min-height:44px;font-size:20px;padding:8px;border:0;border-radius:8px;color:#fff;background:rgba(40,46,54,.85)}',
    '#rtVbtns button.go{background:rgba(47,125,225,.92);font-size:16px}',
    '#rtEmpty{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;color:#aab4c0;text-align:center;padding:16px}',
    '#rtEmpty b{color:#fff;font-size:22px}',
    '#rtPaper{position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:manipulation}',
    '#rtTotals{position:absolute;left:0;right:0;bottom:0;padding:6px 10px;font-size:15px;font-weight:600;color:#0a3d91;background:rgba(255,255,255,.9);pointer-events:none}'
  ].join('\n');
  var HTML =
    '<div id="rtBar">' +
            '<label class="btn go" for="rtFile" title="Room: load a photo sphere of the room">Photo sphere</label><input id="rtFile" type="file" accept="image/*">' +
      '<button id="rtSample" type="button">Sample</button>' +
      '<button id="rtUndo" type="button" disabled>Undo</button>' +
      '<button id="rtDone" type="button" disabled>Done</button>' +
      '<button id="rtGuides" type="button" title="Faint guide lines at 90 degrees to the last wall and the first wall, for corners hidden by furniture">Guides</button>' +
      '<button id="rtSquare" type="button" disabled>Square up</button>' +
      '<button id="rtCamh" type="button">Camera height</button>' +
      '<button id="rtPlace" type="button" class="go" disabled>Put on napkin</button>' +
      '<button id="rtClose" type="button" title="Close Room (the corners stay until you load another photo)" aria-label="Close">&times;</button>' +
    '</div>' +
    '<div id="rtMsg" role="status">Load a photo sphere of the room (or the Sample).</div>' +
    '<div id="rtAsk" hidden><span id="rtAskLbl"></span><input id="rtLen" autocomplete="off" inputmode="text"><button id="rtLenOk" type="button" class="go">OK</button><button id="rtLenNo" type="button">Cancel</button></div>' +
    '<div id="rtAng" hidden><span id="rtAngLbl"></span><button id="rtA90" type="button">90\u00b0</button><button id="rtA135" type="button" title="A 135\u00b0 corner: the usual angled wall">45\u00b0 turn</button>' +
      '<input id="rtAngIn" autocomplete="off" inputmode="decimal" placeholder="custom \u00b0"><button id="rtAngSet" type="button" class="go">Set</button>' +
      '<button id="rtAngClr" type="button">As tapped</button><button id="rtAngNo" type="button">Cancel</button></div>' +
    '<div id="rtMain">' +
      '<div id="rtView"><canvas id="rtGl"></canvas><canvas id="rtOv"></canvas><div id="rtCross" hidden></div>' +
        '<div id="rtVbtns" hidden><button id="rtZin" type="button" title="Zoom in">+</button><button id="rtZout" type="button" title="Zoom out">&minus;</button><button id="rtMark" type="button" class="go" title="Mark the corner under the red cross">Mark</button></div>' +
        '<div id="rtEmpty"><b>Room</b>One photo sphere + one tape measurement = a floor plan on the napkin.<br>Drag to look around. Tap each floor corner in order.</div></div>' +
      '<div id="rtPaperWrap"><canvas id="rtPaper"></canvas><div id="rtTotals"></div></div>' +
    '</div>';

  var S = {
    img: null, crop: { u0: 0, v0: 0, uw: 1, vh: 1 },
    lon: 0, lat: -25 * D2R, fov: 75 * D2R,
    corners: [], closed: false, square: false, angles: {},
    scale: { kind: 'guess', ft: 5 }
  };
  var GKEY = 'napkin.room.guides', GUIDE_FT = 40;
  var guidesOn = (function () { try { return localStorage.getItem(GKEY) !== '0'; } catch (e) { return true; } })();
  // Guide lines on the floor (raw floor units, 1 unit = the camera height): from the LAST corner, 90 degrees to the last wall
  // both ways plus the last wall carried straight on; from the FIRST corner, 90 degrees to the first wall both ways.
  // Only a visual aid: taps still go exactly where tapped. -> [{from: 'last'|'first', kind: 'perp'|'straight', a: [x, z], b: [x, z]}]
  function guideSegs() {
    var n = S.corners.length;
    if (!guidesOn || S.closed || n < 2) return [];
    var P = S.corners.map(RM.floorPt), k = compute().k, L = GUIDE_FT / (k > 0 ? k : 5), out = [];
    function unit(a, b) { var dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz); return l > 1e-9 ? [dx / l, dz / l] : null; }
    function seg(from, kind, o, d, sgn) { out.push({ from: from, kind: kind, a: o, b: [o[0] + sgn * d[0] * L, o[1] + sgn * d[1] * L] }); }
    var dl = unit(P[n - 2], P[n - 1]), df = unit(P[0], P[1]);
    if (dl) { var pl = [-dl[1], dl[0]]; seg('last', 'perp', P[n - 1], pl, 1); seg('last', 'perp', P[n - 1], pl, -1); seg('last', 'straight', P[n - 1], dl, 1); }
    if (df) { var pf = [-df[1], df[0]]; seg('first', 'perp', P[0], pf, 1); seg('first', 'perp', P[0], pf, -1); }
    return out;
  }
  function setGuides(on) { guidesOn = !!on; try { localStorage.setItem(GKEY, on ? '1' : '0'); } catch (e) { /* ignore */ } }
  var built = false, wrap, gl, prog, tex, ov, octx, paper, pctx, glc, UL, dirty = true, opts = {}, ask = null, angAsk = null, paperHits = [], cornerHits = [], raf = 0;
  function $(id) { return document.getElementById(id); }
  function say(t, bad) { $('rtMsg').textContent = t; $('rtMsg').classList.toggle('bad', !!bad); }
  function compute() { return RM.compute(S); }

  function build() {
    var st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    wrap = document.createElement('div'); wrap.id = 'rtWrap'; wrap.hidden = true; wrap.innerHTML = HTML; document.body.appendChild(wrap);
    glc = $('rtGl'); ov = $('rtOv'); octx = ov.getContext('2d'); paper = $('rtPaper'); pctx = paper.getContext('2d');
    gl = glc.getContext('webgl', { antialias: false, preserveDrawingBuffer: true });
    if (!gl) { say('This browser has no WebGL, so the photo sphere cannot be shown.', true); }
    else initGl();
    wire();
    built = true;
  }

  // ---------- WebGL viewer ----------
  var VS = 'attribute vec2 p; varying vec2 q; void main(){ q = p; gl_Position = vec4(p, 0.0, 1.0); }';
  var FS = 'precision highp float; varying vec2 q; uniform sampler2D tex; uniform vec3 F, R, U; uniform vec2 T; uniform vec4 C;\n' +
    'void main(){ vec3 d = normalize(F + q.x * T.x * R + q.y * T.y * U);\n' +
    '  float lon = atan(d.x, d.z), lat = asin(clamp(d.y, -1.0, 1.0));\n' +
    '  float u = lon / 6.2831853 + 0.5, v = 0.5 - lat / 3.1415927;\n' +
    '  float tu = fract(u - C.x) / C.z, tv = (v - C.y) / C.w;\n' +
    '  if (tu < 0.0 || tu > 1.0 || tv < 0.0 || tv > 1.0) { gl_FragColor = vec4(0.16, 0.18, 0.2, 1.0); return; }\n' +
    '  gl_FragColor = texture2D(tex, vec2(tu, tv)); }';
  function initGl() {
    function sh(type, src) { var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; }
    prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(prog); gl.useProgram(prog);
    var buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    var ap = gl.getAttribLocation(prog, 'p'); gl.enableVertexAttribArray(ap); gl.vertexAttribPointer(ap, 2, gl.FLOAT, false, 0, 0);
    tex = gl.createTexture();
    UL = function (n) { return gl.getUniformLocation(prog, n); };
    glc.addEventListener('webglcontextlost', function (e) { e.preventDefault(); say('The phone dropped the photo view (out of graphics memory). Reload the page and load the photo again.', true); });
  }
  function viewSize() { return [glc.clientWidth || 1, glc.clientHeight || 1]; }
  function basis() {
    var f = RM.dirOf(S.lon, S.lat), r = [Math.cos(S.lon), 0, -Math.sin(S.lon)];
    var u = [f[1] * r[2] - f[2] * r[1], f[2] * r[0] - f[0] * r[2], f[0] * r[1] - f[1] * r[0]];
    return { f: f, r: r, u: u };
  }
  function screenToDir(px, py) {   // CSS pixels in the viewer -> {lon, lat}
    var ws = viewSize(), w = ws[0], h = ws[1], B = basis();
    var ty = Math.tan(S.fov / 2), tx = ty * w / h, nx = (px / w) * 2 - 1, ny = 1 - (py / h) * 2;
    var d = [0, 1, 2].map(function (i) { return B.f[i] + nx * tx * B.r[i] + ny * ty * B.u[i]; });
    var n = Math.hypot(d[0], d[1], d[2]);
    return { lon: Math.atan2(d[0], d[2]), lat: Math.asin(d[1] / n) };
  }
  function project(d) {            // world vector -> CSS pixels, or null if behind
    var ws = viewSize(), w = ws[0], h = ws[1], B = basis(), f = B.f, r = B.r, u = B.u;
    var z = d[0] * f[0] + d[1] * f[1] + d[2] * f[2];
    if (z < 1e-3) return null;
    var ty = Math.tan(S.fov / 2), tx = ty * w / h;
    var nx = (d[0] * r[0] + d[1] * r[1] + d[2] * r[2]) / z / tx, ny = (d[0] * u[0] + d[1] * u[1] + d[2] * u[2]) / z / ty;
    return [(nx + 1) / 2 * w, (1 - ny) / 2 * h];
  }
  function sizeCanvas(c) { var d = G.devicePixelRatio || 1, w = Math.round(c.clientWidth * d), h = Math.round(c.clientHeight * d); if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } return d; }
  function frame() {
    raf = 0;
    if (!wrap || wrap.hidden) return;
    if (dirty) { dirty = false; drawView(); drawPaper(); }
    raf = requestAnimationFrame(frame);
  }
  function kick() { dirty = true; if (!raf && wrap && !wrap.hidden) raf = requestAnimationFrame(frame); }
  function drawView() {
    sizeCanvas(glc); var dpr = sizeCanvas(ov);
    octx.setTransform(dpr, 0, 0, dpr, 0, 0); octx.clearRect(0, 0, ov.width, ov.height);
    if (!gl) return;
    gl.viewport(0, 0, glc.width, glc.height);
    if (!S.img) { gl.clearColor(0.07, 0.07, 0.07, 1); gl.clear(gl.COLOR_BUFFER_BIT); return; }
    var ws = viewSize(), w = ws[0], h = ws[1], B = basis(), ty = Math.tan(S.fov / 2);
    gl.uniform3fv(UL('F'), B.f); gl.uniform3fv(UL('R'), B.r); gl.uniform3fv(UL('U'), B.u);
    gl.uniform2f(UL('T'), ty * w / h, ty); gl.uniform4f(UL('C'), S.crop.u0, S.crop.v0, S.crop.uw, S.crop.vh);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    // the outline on the floor (straight on the floor, curved in the picture)
    var n = S.corners.length, P = S.corners.map(RM.floorPt), m = S.closed ? n : n - 1, i;
    octx.lineWidth = 3; octx.strokeStyle = '#ff3b3b'; octx.setLineDash([]);
    for (i = 0; i < m; i++) {
      var a = P[i], b = P[(i + 1) % n], pen = false; octx.beginPath();
      for (var s = 0; s <= 60; s++) {
        var t = s / 60, q = project([a[0] + (b[0] - a[0]) * t, -1, a[1] + (b[1] - a[1]) * t]);
        if (!q) { pen = false; continue; }
        if (pen) octx.lineTo(q[0], q[1]); else octx.moveTo(q[0], q[1]);
        pen = true;
      }
      octx.stroke();
    }
    // the guide lines: faint, thin, dashed, a different colour from the red outline
    var GS = guideSegs();
    if (GS.length) {
      octx.save(); octx.lineWidth = 1.5; octx.strokeStyle = 'rgba(0,229,255,0.45)'; octx.setLineDash([8, 6]);
      GS.forEach(function (g) {
        var pen = false; octx.beginPath();
        for (var s2 = 0; s2 <= 160; s2++) {
          var t2 = s2 / 160, q2 = project([g.a[0] + (g.b[0] - g.a[0]) * t2, -1, g.a[1] + (g.b[1] - g.a[1]) * t2]);
          if (!q2) { pen = false; continue; }
          if (pen) octx.lineTo(q2[0], q2[1]); else octx.moveTo(q2[0], q2[1]);
          pen = true;
        }
        octx.stroke();
      });
      octx.restore();
    }
    octx.font = 'bold 15px Segoe UI, sans-serif'; octx.textAlign = 'center'; octx.textBaseline = 'middle';
    S.corners.forEach(function (cn, k) {
      var q = project(RM.dirOf(cn.lon, cn.lat)); if (!q) return;
      octx.beginPath(); octx.arc(q[0], q[1], 5, 0, 7); octx.fillStyle = '#ff3b3b'; octx.fill();
      octx.lineWidth = 2; octx.strokeStyle = '#fff'; octx.stroke();
      octx.beginPath(); octx.arc(q[0], q[1] - 20, 11, 0, 7); octx.fillStyle = 'rgba(0,0,0,.7)'; octx.fill();
      octx.fillStyle = '#fff'; octx.fillText(String(k + 1), q[0], q[1] - 20);
    });
  }

  // ---------- the plan preview, on Napkin's grid paper (1 square = 1 ft, like on the napkin) ----------
  function drawPaper() {
    var dpr = sizeCanvas(paper), W = paper.clientWidth, H = paper.clientHeight, tot = $('rtTotals');
    pctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    pctx.fillStyle = '#ffffff'; pctx.fillRect(0, 0, W, H);
    paperHits = []; cornerHits = [];
    function grid(step, x0, y0) {
      pctx.strokeStyle = '#dce8f5'; pctx.lineWidth = 1; pctx.beginPath();
      for (var x = ((x0 % step) + step) % step; x < W; x += step) { pctx.moveTo(Math.round(x) + 0.5, 0); pctx.lineTo(Math.round(x) + 0.5, H); }
      for (var y = ((y0 % step) + step) % step; y < H; y += step) { pctx.moveTo(0, Math.round(y) + 0.5); pctx.lineTo(W, Math.round(y) + 0.5); }
      pctx.stroke();
    }
    if (S.corners.length < 2) {
      grid(24, 0, 0);
      pctx.fillStyle = '#7a8aa0'; pctx.font = '17px Segoe UI, sans-serif'; pctx.textAlign = 'left'; pctx.textBaseline = 'alphabetic';
      pctx.fillText(S.img ? 'Tap floor corners in the photo...' : 'The floor plan shows here', 16, 40);
      tot.textContent = ''; return;
    }
    var R = compute(), th = R.theta, ct = Math.cos(-th), st = Math.sin(-th);
    function rot(p) { return [p[0] * ct - p[1] * st, p[0] * st + p[1] * ct]; }
    var shown = R.shown.map(rot), otherR = R.adjusted ? R.raw.map(rot) : null;
    var all = shown.concat(otherR || [], [[0, 0]]);
    var xs = all.map(function (p) { return p[0]; }), ys = all.map(function (p) { return p[1]; });
    var x0 = Math.min.apply(null, xs), x1 = Math.max.apply(null, xs), y0 = Math.min.apply(null, ys), y1 = Math.max.apply(null, ys);
    var padL = 70, padR = 70, padT = 44, padB = 36 + Math.max(36, tot.offsetHeight);
    var s = Math.min((W - padL - padR) / Math.max(x1 - x0, 1e-6), (H - padT - padB) / Math.max(y1 - y0, 1e-6));
    var ox = padL + ((W - padL - padR) - (x1 - x0) * s) / 2, oy = padT + ((H - padT - padB) - (y1 - y0) * s) / 2;
    function T(p) { return [ox + (p[0] - x0) * s, oy + (y1 - p[1]) * s]; }   // Z up on the paper
    var o = T([Math.floor(x0), Math.ceil(y1)]);
    grid(s >= 6 ? s : s * Math.ceil(6 / s), o[0], o[1]);                        // 1 square = 1 ft (or a few, when tiny)
    function path(P, close) { pctx.beginPath(); P.forEach(function (p, i) { var q = T(p); if (i) pctx.lineTo(q[0], q[1]); else pctx.moveTo(q[0], q[1]); }); if (close) pctx.closePath(); }
    if (otherR) { pctx.setLineDash([6, 6]); pctx.strokeStyle = '#9aa6b5'; pctx.lineWidth = 1.5; path(otherR, true); pctx.stroke(); pctx.setLineDash([]); }
    pctx.strokeStyle = '#111'; pctx.lineWidth = 3; pctx.lineJoin = 'round'; path(shown, S.closed); pctx.stroke();
    var cq = T([0, 0]); pctx.fillStyle = '#d0021b'; pctx.beginPath(); pctx.arc(cq[0], cq[1], 4, 0, 7); pctx.fill();
    pctx.font = '12px Segoe UI, sans-serif'; pctx.textAlign = 'center'; pctx.textBaseline = 'alphabetic'; pctx.fillText('photo spot', cq[0], cq[1] + 16);
    pctx.font = '13px Segoe UI, sans-serif'; pctx.fillStyle = '#7a8aa0';
    shown.forEach(function (p, i) { var q = T(p); pctx.fillText(String(i + 1), q[0] - 9, q[1] - 9); });
    var n = shown.length, signed = 0, i;
    for (i = 0; i < n; i++) { var p = shown[i], q2 = shown[(i + 1) % n]; signed += p[0] * q2[1] - q2[0] * p[1]; }
    pctx.textBaseline = 'middle';
    R.walls.forEach(function (L, i) {
      var a = T(shown[i]), b = T(shown[(i + 1) % n]);
      var mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, dx = b[0] - a[0], dy = b[1] - a[1], dl = Math.hypot(dx, dy) || 1;
      var nx = dy / dl, ny = -dx / dl; if (signed > 0) { nx = -nx; ny = -ny; }   // screen y is flipped: this points out of the room
      var measured = R.measured === i, est = !measured && S.scale.kind !== 'height';
      var txt = (measured ? '\u2713 ' : est ? '~' : '') + RM.fmtLen(L);
      pctx.font = (measured ? 'bold 18px ' : '16px ') + 'Segoe UI, sans-serif';
      var lx = mx + nx * 20, ly = my + ny * 20, tw = pctx.measureText(txt).width;
      pctx.fillStyle = 'rgba(255,255,255,.9)'; pctx.fillRect(lx - tw / 2 - 3, ly - 11, tw + 6, 22);
      pctx.fillStyle = measured ? '#d0021b' : '#0a3d91'; pctx.textAlign = 'center'; pctx.fillText(txt, lx, ly);
      paperHits.push({ i: i, x: lx, y: ly, a: a, b: b });
    });
    // the corners: tap one to set its angle (90, a 45-degree turn, custom). Set ones are green with their angle.
    if (S.closed) {
      var cx0 = 0, cy0 = 0; shown.forEach(function (p) { var q = T(p); cx0 += q[0] / n; cy0 += q[1] / n; });   // fallback direction
      shown.forEach(function (p, i) {
        var q = T(p), a = R.angles[i], on = a != null;
        pctx.beginPath(); pctx.arc(q[0], q[1], on ? 7 : 6, 0, 7);
        pctx.fillStyle = on ? '#2e9e5b' : '#ffffff'; pctx.fill(); pctx.lineWidth = 2; pctx.strokeStyle = on ? '#1b6b3c' : '#8a96a6'; pctx.stroke();
        cornerHits.push({ i: i, x: q[0], y: q[1] });
        if (on) {
          // the label goes inside the corner, along the line halfway between its two walls
          var qa = T(shown[(i - 1 + n) % n]), qb = T(shown[(i + 1) % n]), la = Math.hypot(qa[0] - q[0], qa[1] - q[1]) || 1, lb = Math.hypot(qb[0] - q[0], qb[1] - q[1]) || 1;
          var dx = (qa[0] - q[0]) / la + (qb[0] - q[0]) / lb, dy = (qa[1] - q[1]) / la + (qb[1] - q[1]) / lb;
          if (Math.hypot(dx, dy) < 1e-3) { dx = cx0 - q[0]; dy = cy0 - q[1]; }
          else if (R.cornerAngles && R.cornerAngles[i] > 180) { dx = -dx; dy = -dy; }
          var dl = Math.hypot(dx, dy) || 1, at = (Math.round(a * 10) / 10) + '\u00b0';
          var lx = q[0] + dx / dl * 26, ly = q[1] + dy / dl * 26;
          pctx.font = 'bold 14px Segoe UI, sans-serif'; pctx.textAlign = 'center'; pctx.textBaseline = 'middle';
          var tw = pctx.measureText(at).width;
          pctx.fillStyle = 'rgba(255,255,255,.9)'; pctx.fillRect(lx - tw / 2 - 3, ly - 9, tw + 6, 18);
          pctx.fillStyle = '#1b6b3c'; pctx.fillText(at, lx, ly);
        }
      });
    }
    var t;
    if (S.closed) {
      t = 'Area ' + Math.round(R.area) + ' sq ft';
      if (R.solved) t += '  (corner angles set; as tapped ' + Math.round(R.areaRaw) + ')';
      else if (R.areaSq != null) t += S.square ? '  (as tapped ' + Math.round(R.areaRaw) + ')' : '  (squared ' + Math.round(R.areaSq) + ')';
    } else t = S.corners.length + ' corners - tap Done to close';
    if (S.scale.kind === 'wall') t += '  \u2022 \u2713 = taped, ~ = from the photo \u2022 camera ' + RM.fmtLen(R.k);
    else if (S.scale.kind === 'height') t += '  \u2022 scale from camera height ' + RM.fmtLen(S.scale.ft);
    else t += '  \u2022 rough: camera guessed at 5 ft. Tap a wall to type its tape length';
    tot.textContent = t;
  }

  // ---------- buttons ----------
  function refresh() {
    var n = S.corners.length;
    $('rtUndo').disabled = !n;
    $('rtDone').disabled = !S.closed && n < 3; $('rtDone').textContent = S.closed ? 'Edit' : 'Done';
    $('rtGuides').hidden = S.closed; $('rtGuides').classList.toggle('on', guidesOn); $('rtGuides').setAttribute('aria-pressed', String(guidesOn));
    $('rtSquare').disabled = !S.closed; $('rtSquare').classList.toggle('on', S.square);
    $('rtPlace').disabled = !S.closed || n < 3;
    var anySet = Object.keys(S.angles).length > 0;
    if (S.closed && anySet) { var RA = compute(); if (RA.angErr) say('Corner angles: ' + RA.angErr + ' - showing the room as tapped.', true); }
    else if (S.square && S.closed) { var R = compute(); if (R.sqErr) say('Square up: ' + R.sqErr + (R.sq ? '; the rest snapped to 90\u00b0.' : ' - showing as tapped.'), !R.sq); }
    kick();
  }
  function resetScaleIfGone() { if (S.scale.kind === 'wall' && S.scale.index >= S.corners.length - (S.closed ? 0 : 1)) S.scale = { kind: 'guess', ft: 5 }; }
  function addCorner(d) {
    if (!S.img) return;
    if (S.closed) { say('The plan is closed. Tap Edit to add more corners.', true); return; }
    if (d.lat > -3 * D2R) { say('That point is at or above eye level. Tap where a wall meets the FLOOR.', true); return; }
    S.corners.push(d);
    say('Corner ' + S.corners.length + ' marked. Next corner (going around the room), or Done.');
    refresh();
  }
  // the length box (instead of a browser pop-up): a wall's tape length, or the camera height
  function openAsk(kind, i) {
    var R = compute();
    ask = { kind: kind, i: i };
    $('rtAskLbl').textContent = kind === 'wall' ? 'Wall ' + (i + 1) + ' tape length:' : 'Camera height (lens above the floor):';
    $('rtLen').value = kind === 'wall' ? RM.fmtLen(R.walls[i]) : (S.scale.kind === 'height' ? RM.fmtLen(S.scale.ft) : '');
    $('rtLen').placeholder = kind === 'wall' ? "12' 6\"" : "5' 2\"";
    $('rtAsk').hidden = false; kick();
    try { $('rtLen').focus(); $('rtLen').select(); } catch (e) { /* ignore */ }
  }
  function closeAsk() { ask = null; $('rtAsk').hidden = true; closeAng(); kick(); }
  // the corner angle picker: 90, a 45-degree turn (135 inside), custom (inside angle in degrees), or back to as tapped
  function openAng(i) {
    ask = null; $('rtAsk').hidden = true;
    var R = compute(), cur = S.angles[i], now = R.cornerAngles ? R.cornerAngles[i] : null;
    angAsk = { i: i };
    $('rtAngLbl').textContent = 'Corner ' + (i + 1) + (now != null ? ' (now ' + Math.round(now) + '\u00b0)' : '') + ':';
    $('rtA90').classList.toggle('on', cur === 90); $('rtA135').classList.toggle('on', cur === 135);
    $('rtAngIn').value = cur != null && cur !== 90 && cur !== 135 ? String(cur) : '';
    $('rtAngClr').disabled = cur == null;
    $('rtAng').hidden = false; kick();
  }
  function closeAng() { angAsk = null; if ($('rtAng')) $('rtAng').hidden = true; }
  function setAngle(v) {
    if (!angAsk) return;
    var i = angAsk.i;
    if (v === null) { delete S.angles[i]; closeAng(); say('Corner ' + (i + 1) + ' back to as tapped.'); refresh(); return; }
    var a = typeof v === 'number' ? v : parseFloat(String(v).replace(/[\u00b0\s]|deg/gi, ''));
    if (!isFinite(a) || a <= 0 || a >= 360 || Math.abs(a - 180) < 0.01) { say('Type the inside angle in degrees, like 90, 135 or 120 (not 0, 180 or 360).', true); return; }
    S.angles[i] = a; closeAng();
    var R = compute();
    if (!R.angErr) say('Corner ' + (i + 1) + ' set to ' + a + '\u00b0. The plan keeps every set corner; the walls keep their photo lengths as far as they can.');
    refresh();
  }
  function answer(v) {
    if (!ask) return;
    var a = ask, ft = RM.parseLen(v);
    if (!ft || ft <= 0) { say('Could not read "' + v + '". Try ' + (a.kind === 'wall' ? "12' 6\" or 12.5" : "5' 2\" or 5.2"), true); return; }
    closeAsk();
    if (a.kind === 'height') { S.scale = { kind: 'height', ft: ft }; say('Scale set from camera height ' + RM.fmtLen(ft) + '.'); refresh(); return; }
    S.scale = { kind: 'wall', index: a.i, ft: ft };
    var k = compute().k, odd = k < 4 || k > 6.5;
    say('Wall ' + (a.i + 1) + ' = ' + RM.fmtLen(ft) + ' (taped). The other walls scale from the photo. Implied camera height ' + RM.fmtLen(k) + (odd ? ' - check that, usually about 5 ft.' : '.'), odd);
    refresh();
  }
  function zoom(f) { S.fov = Math.max(12 * D2R, Math.min(100 * D2R, S.fov * f)); kick(); }

  function wire() {
    $('rtUndo').onclick = function () { if (S.closed) S.closed = false; else { S.corners.pop(); delete S.angles[S.corners.length]; } resetScaleIfGone(); closeAsk(); say('Undone.'); refresh(); };
    $('rtDone').onclick = function () {
      if (S.closed) { S.closed = false; resetScaleIfGone(); say('Editing: tap more corners, or Undo.'); }
      else { S.closed = true; say('Room closed. Tap a wall on the plan and type its tape length.'); }
      closeAsk(); refresh();
    };
    $('rtGuides').onclick = function () { setGuides(!guidesOn); say(guidesOn ? 'Guides on: faint lines at 90\u00b0 to the last wall and the first wall. Taps still go exactly where you tap.' : 'Guides off.'); refresh(); };
    $('rtSquare').onclick = function () { S.square = !S.square; say(S.square ? 'Squared up: near-90\u00b0 corners snapped to 90\u00b0. Dashed = as tapped.' : 'Showing the room as tapped.'); refresh(); };
    $('rtCamh').onclick = function () { openAsk('height'); };
    $('rtA90').onclick = function () { setAngle(90); };
    $('rtA135').onclick = function () { setAngle(135); };
    $('rtAngSet').onclick = function () { setAngle($('rtAngIn').value); };
    $('rtAngClr').onclick = function () { setAngle(null); };
    $('rtAngNo').onclick = function () { closeAng(); kick(); };
    $('rtAngIn').addEventListener('keydown', function (e) { e.stopPropagation(); if (e.key === 'Enter') setAngle($('rtAngIn').value); else if (e.key === 'Escape') { closeAng(); kick(); } });
    $('rtLenOk').onclick = function () { answer($('rtLen').value); };
    $('rtLenNo').onclick = closeAsk;
    $('rtLen').addEventListener('keydown', function (e) { e.stopPropagation(); if (e.key === 'Enter') answer($('rtLen').value); else if (e.key === 'Escape') closeAsk(); });
    $('rtClose').onclick = function () { api.close(); };
    $('rtPlace').onclick = function () {
      if (!S.closed || S.corners.length < 3) return;
      var R = compute(), ok = opts.onPlace ? opts.onPlace(R) : false;
      if (ok !== false) api.close();
    };
    paper.addEventListener('click', function (e) {
      if (!S.corners.length) return;
      var r = paper.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, best = null, bd = 1e9;
      paperHits.forEach(function (h) {
        var dl = Math.hypot(h.x - x, h.y - y);
        var ax = h.b[0] - h.a[0], ay = h.b[1] - h.a[1], L2 = ax * ax + ay * ay || 1, t = Math.max(0, Math.min(1, ((x - h.a[0]) * ax + (y - h.a[1]) * ay) / L2));
        var d = Math.min(dl, Math.hypot(h.a[0] + t * ax - x, h.a[1] + t * ay - y));
        if (d < bd) { bd = d; best = h; }
      });
      var bc = null, bcd = 1e9;
      if (S.closed) cornerHits.forEach(function (h) { var dc = Math.hypot(h.x - x, h.y - y); if (dc < bcd) { bcd = dc; bc = h; } });
      var lab = 1e9; paperHits.forEach(function (h) { lab = Math.min(lab, Math.hypot(h.x - x, h.y - y)); });
      if (bc && bcd < 24 && bcd < lab) openAng(bc.i);   // near a corner dot (and nearer it than to a wall's length label)
      else if (best && bd < 40) openAsk('wall', best.i);
    });
    // look around: drag, pinch, wheel; a short still tap marks a corner
    var ptrs = new Map(), gesture = null;
    glc.addEventListener('pointerdown', function (e) {
      try { glc.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (ptrs.size === 1) gesture = { x0: e.clientX, y0: e.clientY, moved: 0, multi: false, t: Date.now() };
      else if (gesture) gesture.multi = true;
    });
    glc.addEventListener('pointermove', function (e) {
      var p = ptrs.get(e.pointerId); if (!p || !S.img) return;
      if (ptrs.size === 1) {
        var k = 2 * Math.tan(S.fov / 2) / viewSize()[1];
        S.lon -= (e.clientX - p.x) * k; S.lat = Math.max(-89 * D2R, Math.min(89 * D2R, S.lat + (e.clientY - p.y) * k));
        gesture.moved = Math.max(gesture.moved, Math.hypot(e.clientX - gesture.x0, e.clientY - gesture.y0));
      } else if (ptrs.size === 2) {
        var v0 = Array.from(ptrs.values()), d0 = Math.hypot(v0[0].x - v0[1].x, v0[0].y - v0[1].y);
        p.x = e.clientX; p.y = e.clientY;
        var v1 = Array.from(ptrs.values()), d1 = Math.hypot(v1[0].x - v1[1].x, v1[0].y - v1[1].y);
        if (d0 > 0 && d1 > 0) zoom(d0 / d1);
        kick(); return;
      }
      p.x = e.clientX; p.y = e.clientY; kick();
    });
    function endPtr(e) {
      if (!ptrs.has(e.pointerId)) return; ptrs.delete(e.pointerId);
      if (ptrs.size === 0 && gesture && !gesture.multi && gesture.moved < 8 && Date.now() - gesture.t < 700) {
        var r = glc.getBoundingClientRect(); addCorner(screenToDir(e.clientX - r.left, e.clientY - r.top));
      }
      if (ptrs.size === 0) gesture = null;
    }
    glc.addEventListener('pointerup', endPtr);
    glc.addEventListener('pointercancel', function (e) { if (gesture) gesture.multi = true; endPtr(e); });
    glc.addEventListener('wheel', function (e) { e.preventDefault(); zoom(Math.exp(e.deltaY * 0.0015)); }, { passive: false });
    $('rtZin').onclick = function () { zoom(0.7); };
    $('rtZout').onclick = function () { zoom(1 / 0.7); };
    $('rtMark').onclick = function () { var ws = viewSize(); addCorner(screenToDir(ws[0] / 2, ws[1] / 2)); };
    G.addEventListener('resize', kick);
    $('rtFile').onchange = function (e) { var f = e.target.files[0]; if (f) loadBlob(f, f.name); e.target.value = ''; };
    $('rtSample').onclick = function () {
      fetch('room/sample_room.jpg').then(function (r) { if (!r.ok) throw new Error(r.status); return r.blob(); })
        .then(function (b) { loadBlob(b, 'sample room'); }, function () { say('The sample room could not be loaded.', true); });
    };
  }

  // ---------- loading a photo sphere ----------
  function gpano(text) {
    function g(k) { var m = text.match(new RegExp('GPano:' + k + '\\s*=\\s*"([^"]*)"')) || text.match(new RegExp('<GPano:' + k + '>([^<]*)<')); return m ? parseFloat(m[1]) : null; }
    var o = { fw: g('FullPanoWidthPixels'), fh: g('FullPanoHeightPixels'), l: g('CroppedAreaLeftPixels'), t: g('CroppedAreaTopPixels'), cw: g('CroppedAreaImageWidthPixels'), ch: g('CroppedAreaImageHeightPixels') };
    return (o.fw && o.cw && o.ch) ? o : null;
  }
  function loadBlob(blob, name) {
    say('Loading ' + (name || 'photo') + '...');
    if (!gl) { say('This browser has no WebGL, so the photo sphere cannot be shown.', true); return Promise.resolve(); }
    var gp = null;
    return blob.slice(0, 512 * 1024).arrayBuffer().then(function (ab) {
      var head = new Uint8Array(ab), txt = '';
      for (var i = 0; i < head.length; i += 8192) txt += String.fromCharCode.apply(null, head.subarray(i, i + 8192));
      gp = gpano(txt);
      return new Promise(function (res, rej) { var im = new Image(); im.onload = function () { res(im); }; im.onerror = function () { rej(new Error('not a picture this browser can open')); }; im.src = URL.createObjectURL(blob); });
    }).then(function (bmp) {
      var iw = bmp.naturalWidth, ih = bmp.naturalHeight, crop, note;
      if (gp) {
        var fh = gp.fh || gp.fw / 2;
        crop = { u0: (gp.l || 0) / gp.fw, v0: (gp.t || 0) / fh, uw: gp.cw / gp.fw, vh: gp.ch / fh };
        note = 'Photo sphere data found (' + Math.round(crop.uw * 360) + '\u00b0 wide, ' + Math.round(crop.vh * 180) + '\u00b0 tall).';
      } else {
        var vh = Math.min(1, (ih / iw) * 2);
        crop = { u0: 0, v0: (1 - vh) / 2, uw: 1, vh: vh };
        note = Math.abs(iw / ih - 2) < 0.02 ? 'No sphere data in the file; treating it as a full 360 sphere.' : 'No sphere data in the file and it is not 2:1; assuming 360\u00b0 wide, centred on eye level. Floor angles may be off.';
      }
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      var usedW = 0, caps = [Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), 8192), 4096, 2048];
      for (var c = 0; c < caps.length && !usedW; c++) {
        var f = Math.min(1, caps[c] / Math.max(iw, ih)), cv = document.createElement('canvas');
        cv.width = Math.max(1, Math.round(iw * f)); cv.height = Math.max(1, Math.round(ih * f));
        try { cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height); while (gl.getError()) { /* clear */ } gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, cv); }
        catch (e) { continue; }
        if (gl.getError() === gl.NO_ERROR && !gl.isContextLost()) usedW = cv.width;
      }
      URL.revokeObjectURL(bmp.src);
      if (!usedW) throw new Error('picture too big for this phone\'s graphics');
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.uniform1i(UL('tex'), 0);
      S.img = { w: iw, h: ih, name: name, texW: usedW }; S.crop = crop; S.corners = []; S.angles = {}; S.closed = false; S.square = false; S.scale = { kind: 'guess', ft: 5 };
      S.lon = 0; S.lat = -25 * D2R; S.fov = 75 * D2R;
      $('rtEmpty').hidden = true; $('rtCross').hidden = false; $('rtVbtns').hidden = false; closeAsk();
      say(note + ' Drag to look. Tap corner 1 where a wall meets the floor (or line it up with the red cross and press Mark).');
      refresh();
    }).catch(function (err) { say('Could not load: ' + err.message, true); });
  }

  var api = {
    open: function (o) {
      opts = o || {};
      if (!built) build();
      wrap.hidden = false; refresh();
      if (!S.img) say('Load a photo sphere of the room (or the Sample).');
    },
    close: function () { if (wrap) wrap.hidden = true; closeAsk(); if (opts.onClose) opts.onClose(); },
    isOpen: function () { return !!(wrap && !wrap.hidden); }
  };
  G.NapkinRoomTool = api;
  // test hooks (the v3_room tests use the same ones)
  G.RD = {
    S: S,
    setView: function (lonDeg, latDeg, fovDeg) { S.lon = lonDeg * D2R; S.lat = latDeg * D2R; if (fovDeg) S.fov = fovDeg * D2R; dirty = true; drawView(); },
    cornerHits: function () { return cornerHits.map(function (h) { return { i: h.i, x: h.x, y: h.y }; }); },
    result: function () { var R = compute(); return { angles: JSON.parse(JSON.stringify(S.angles)), angErr: R.angErr, cornerAngles: R.cornerAngles, adjusted: R.adjusted, solved: !!R.solved, corners: S.corners.map(function (c) { return [c.lon / D2R, c.lat / D2R]; }), raw: R.raw, sq: R.sq, sqErr: R.sqErr, shown: R.shown, walls: R.walls, area: R.area, k: R.k, closed: S.closed, scale: S.scale, crop: S.crop }; },
    guides: function () { return guideSegs(); }, guidesOn: function () { return guidesOn; },
    hits: function () { return paperHits.map(function (h) { return { i: h.i, x: h.x, y: h.y }; }); },
    parseLen: RM.parseLen, fmtLen: RM.fmtLen, screenToDir: screenToDir, project: project, dirOf: RM.dirOf
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
