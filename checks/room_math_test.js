/* Napkin Sketch - Room feature pack: the math (js/roommath.js) in Node, against the true rooms in checks/room/rooms.json
   (the same synthetic rooms the v3_room demo was tested on), plus the plan put on the napkin (lines, dims, labels) and
   the feet-and-inches dim values. No page.   Run from v2:  node checks/room_math_test.js */
'use strict';
const path = require('path');
const N = require(path.join(__dirname, '..', 'js', 'logic.js'));
require(path.join(__dirname, '..', 'js', 'users.js'));
require(path.join(__dirname, '..', 'js', 'roommath.js'));
const RM = N.RoomMath, D2R = Math.PI / 180;
const ROOMS = require(path.join(__dirname, 'room', 'rooms.json'));
let pass = 0; const fails = [];
function check(ok, msg) { console.log((ok ? '  PASS ' : '  FAIL ') + msg); if (ok) pass++; else fails.push(msg); }

console.log('1. feet and inches');
const cases = { "12' 6\"": 12.5, "12'6": 12.5, '12.5': 12.5, '150"': 12.5, '12 6': 12.5, '12\u2019 6\u201d': 12.5, '12 ft 6 in': 12.5, "12'": 12.0, '3.81m': 12.5, '381cm': 12.5, abc: null, '': null };
for (const [s, want] of Object.entries(cases)) {
  const got = RM.parseLen(s);
  check((got === null && want === null) || (got !== null && want !== null && Math.abs(got - want) < 0.01), 'parse ' + JSON.stringify(s) + ' -> ' + got);
}
check(RM.fmtLen(12.5) === "12' 6\"" && RM.fmtLen(11.999) === "12' 0\"" && RM.fmtLen(0.5) === "0' 6\"", 'format 12.5 -> 12\' 6", 11.999 -> 12\' 0", 0.5 -> 0\' 6"');

console.log('2. the true rooms, from exact corner directions');
// the rooms' corner directions come from the true geometry; the app must get the room back up to a rotation + shift
function fitErr(A, B) {   // best proper rotation + shift (no mirror), max corner error
  const n = A.length, ca = [0, 0], cb = [0, 0];
  A.forEach(p => { ca[0] += p[0] / n; ca[1] += p[1] / n; }); B.forEach(p => { cb[0] += p[0] / n; cb[1] += p[1] / n; });
  let sxx = 0, sxy = 0;
  for (let i = 0; i < n; i++) { const a = [A[i][0] - ca[0], A[i][1] - ca[1]], b = [B[i][0] - cb[0], B[i][1] - cb[1]]; sxx += a[0] * b[0] + a[1] * b[1]; sxy += a[0] * b[1] - a[1] * b[0]; }
  const t = Math.atan2(sxy, sxx), c = Math.cos(t), s = Math.sin(t);
  return Math.max(...A.map((p, i) => { const x = p[0] - ca[0], y = p[1] - ca[1]; return Math.hypot(c * x - s * y - (B[i][0] - cb[0]), s * x + c * y - (B[i][1] - cb[1])); }));
}
for (const name of ['box_12x15', 'L_room']) {
  const room = ROOMS[name], corners = room.corners.map(c => ({ lon: c.lon_deg * D2R, lat: c.lat_deg * D2R }));
  const wi = room.walls_ft.indexOf(Math.max(...room.walls_ft));
  const st = { corners, closed: true, square: false, scale: { kind: 'wall', index: wi, ft: room.walls_ft[wi] } };
  const R = RM.compute(st);
  const werr = Math.max(...R.walls.map((w, i) => Math.abs(w - room.walls_ft[i]) / room.walls_ft[i] * 100));
  const truth = room.poly.map(([x, z]) => [x - room.cam[0], z - room.cam[1]]);
  check(werr < 0.01, name + ': walls ' + R.walls.map(w => w.toFixed(3)).join(', ') + ' vs ' + room.walls_ft.join(', ') + ' (worst ' + werr.toFixed(4) + '%)');
  check(fitErr(R.shown, truth) < 0.01, name + ': corners after a rotate + shift fit within 0.01 ft (a mirrored plan would fail)');
  check(Math.abs(R.area - room.area_sqft) < 0.1, name + ': area ' + R.area.toFixed(2) + ' sq ft (true ' + room.area_sqft + ')');
  check(Math.abs(R.k - room.h) < 0.01, name + ': implied camera height ' + R.k.toFixed(3) + ' ft (true ' + room.h + ')');
  const Rh = RM.compute(Object.assign({}, st, { scale: { kind: 'height', ft: room.h } }));
  check(Math.max(...Rh.walls.map((w, i) => Math.abs(w - room.walls_ft[i]))) < 0.01, name + ': camera-height scale gives the same walls');
  // square up a plan tapped 1 degree off on each corner
  const off = corners.map((c, i) => ({ lon: c.lon + (i % 2 ? 1 : -1) * 0.6 * D2R, lat: c.lat + (i % 2 ? -0.4 : 0.4) * D2R }));
  const Rs = RM.compute({ corners: off, closed: true, square: true, scale: st.scale });
  const angs = Rs.shown.map((p, i, P) => { const a = P[(i + P.length - 1) % P.length], b = P[(i + 1) % P.length];
    const u = [a[0] - p[0], a[1] - p[1]], v = [b[0] - p[0], b[1] - p[1]]; return Math.abs(Math.acos((u[0] * v[0] + u[1] * v[1]) / Math.hypot(...u) / Math.hypot(...v)) / D2R - 90); });
  check(Rs.shownIsSquare && Math.max(...angs) < 1e-6, name + ': Square up makes every corner 90 degrees (worst ' + Math.max(...angs).toExponential(1) + ')');

  console.log('3. ' + name + ' onto the napkin');
  const plan = RM.toSketch(R, 1000, 800);
  const n = room.walls_ft.length, PX = RM.PX_PER_FT;
  check(plan.lines.length === n && plan.dims.length === n, name + ': ' + n + ' wall lines and ' + n + ' dims');
  const lens = plan.lines.map(([a, b]) => Math.hypot(b[0] - a[0], b[1] - a[1]) / PX);
  check(Math.max(...lens.map((L, i) => Math.abs(L - R.walls[i]))) < 0.01, name + ': each line is its wall at 1 ft = 40 sketch px (10 mm, one grid square)');
  const axis = plan.lines.every(([a, b]) => Math.abs(a[0] - b[0]) < 0.05 || Math.abs(a[1] - b[1]) < 0.05);
  check(axis, name + ': the walls run along the grid (turned to the main wall direction)');
  check(fitErr(plan.lines.map(l => [l[0][0] / PX, -l[0][1] / PX]), R.shown) < 0.01, name + ': the plan on the napkin is the room seen from above, not mirrored');
  const x0 = Math.min(...plan.lines.map(l => l[0][0])), y0 = Math.min(...plan.lines.map(l => l[0][1]));
  check(Math.abs(x0 / PX - Math.round(x0 / PX)) < 0.01 && Math.abs(y0 / PX - Math.round(y0 / PX)) < 0.01, name + ': the top-left corner sits on a grid crossing');
  const cx = plan.lines.reduce((s, l) => s + l[0][0], 0) / n, cy = plan.lines.reduce((s, l) => s + l[0][1], 0) / n;
  check(Math.hypot(cx - 1000, cy - 800) < 20 * PX, name + ': placed around the given middle');
  check(plan.dims.every(d => d.k === 'a' && N.DIM_NPTS.a === 2 && d.p.length === 2 && d.v.length <= 20), name + ': aligned dims, 2 points, values fit the 20-character limit');
  check(plan.dims[wi].v === RM.fmtLen(room.walls_ft[wi]) && plan.dims.every((d, i) => i === wi || d.v.charAt(0) === '~'), name + ': the taped wall reads exactly ("' + plan.dims[wi].v + '"), the others start with ~ ("' + plan.dims[(wi + 1) % n].v + '")');
  // each dimension line sits outside the room: the point between the wall and its dim is not inside the polygon
  const poly = plan.lines.map(l => l[0]);
  const inside = (p) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i], b = poly[j]; if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
  check(plan.dims.every(d => !inside(d.q)), name + ': every dimension sits outside the room');
  // what Make it 3D would send for these dims: the real length in mm, not 12 mm or 12 inches
  const pay = plan.dims.map(d => N.parseLength(d.v, 'mm'));
  check(pay.every((L, i) => L.unit === 'in' && Math.abs(L.mm - Math.round(R.walls[i] * 12) * 25.4) < 0.01), name + ': the dim values read as feet + inches (value_mm = the real wall)');
  const shown = plan.dims.map(d => N.dimText({ k: 'a', v: d.v, p: d.p }, 'mm').text + '|' + N.dimText({ k: 'a', v: d.v, p: d.p }, 'in').text);
  check(plan.dims.every((d, i) => shown[i] === d.v + '|' + d.v), name + ': the walls show as typed with in | mm on either side');
  check(plan.labels.some(L => L.text === 'Area ' + Math.round(R.area) + ' sq ft') && plan.labels.some(L => /1 square = 1 ft/.test(L.text)) && plan.labels.every(L => L.text.length <= 40), name + ': labels: scale, area, ~ note (each 40 characters or less)');
}
const one = RM.compute({ corners: ROOMS.box_12x15.corners.map(c => ({ lon: c.lon_deg * D2R, lat: c.lat_deg * D2R })), closed: true, square: false, scale: { kind: 'height', ft: 5 } });
check(RM.toSketch(one, 0, 0).dims.every(d => d.v.charAt(0) !== '~'), 'scale from the camera height: no wall marked ~ (all from the one height)');
check(RM.toSketch(Object.assign({}, one, { closed: false }), 0, 0) === null, 'an open outline is not put on the napkin');

console.log('5. corner angles (90, 45-degree turn, custom) set on the plan');
// a true room seen from a camera 5 ft up at (5, 5); corner directions tapped up to 0.8 degree off (furniture, a shaky finger)
function tapRoom(poly, cam, h, jit) {
  return poly.map(([x, z], i) => { const dx = x - cam[0], dz = z - cam[1], d = Math.hypot(dx, dz);
    const j = jit ? [Math.sin(i * 2.1 + 0.3), Math.cos(i * 1.7 + 0.9)] : [0, 0];
    return { lon: Math.atan2(dx, dz) + j[0] * jit * D2R, lat: -Math.atan(h / d) + j[1] * jit * D2R }; });
}
function angErrMax(R, truth) { return Math.max(...R.cornerAngles.map((a, i) => Math.abs(a - truth[i]))); }
function cb7() { return ROOMS.box_12x15.corners.map(c => ({ lon: c.lon_deg * D2R + 0.7 * D2R, lat: c.lat_deg * D2R })); }
const seven = [[0, 0], [16, 0], [16, 9], [13, 12], [6, 12], [6, 16], [0, 16]];   // 5 square corners (one inside), 2 at 135
const sevenAng = [90, 90, 135, 135, 270, 90, 90], sevenWalls = seven.map((p, i) => Math.hypot(seven[(i + 1) % 7][0] - p[0], seven[(i + 1) % 7][1] - p[1]));
const c7 = tapRoom(seven, [5, 5], 5, 0.8), sc7 = { kind: 'wall', index: 0, ft: 16 };
const truth7 = seven.map(([x, z]) => [x - 5, z - 5]);
const R7raw = RM.compute({ corners: c7, closed: true, square: false, scale: sc7 });
const set7 = { 0: 90, 1: 90, 2: 135, 3: 135, 4: 90, 5: 90, 6: 90 };   // Mike taps "90" on the inside corner too
const R7 = RM.compute({ corners: c7, closed: true, square: false, scale: sc7, angles: set7 });
check(!R7.angErr && R7.solved && R7.adjusted && angErrMax(R7, sevenAng) < 1e-6, '7-corner room, 90s in a row then two 45-degree turns: closes, every corner exactly as set (inside corner = 270), worst ' + angErrMax(R7, sevenAng).toExponential(1));
check(Math.abs(R7.walls[0] - 16) < 1e-9, '7-corner room: the taped wall stays exact (' + R7.walls[0] + ')');
const we7 = Math.max(...R7.walls.map((w, i) => Math.abs(w - sevenWalls[i])));
const we7raw = Math.max(...R7raw.walls.map((w, i) => Math.abs(w - sevenWalls[i])));
check(we7 < 0.6 && fitErr(R7.shown, truth7) < 0.6 && fitErr(R7.shown, truth7) < fitErr(R7raw.shown, truth7), '7-corner room: walls within ' + we7.toFixed(2) + ' ft of the truth (as tapped ' + we7raw.toFixed(2) + '); corners ' + fitErr(R7.shown, truth7).toFixed(2) + ' ft (as tapped ' + fitErr(R7raw.shown, truth7).toFixed(2) + ')');
const R7p = RM.compute({ corners: c7, closed: true, square: false, scale: sc7, angles: { 2: 135, 3: 135 } });
check(!R7p.angErr && Math.abs(R7p.cornerAngles[2] - 135) < 1e-6 && Math.abs(R7p.cornerAngles[3] - 135) < 1e-6, 'only the two 45s set: they are exactly 135, the rest stay near the photo');
const R7s = RM.compute({ corners: c7, closed: true, square: true, scale: sc7, angles: { 2: 135, 3: 135 } });
check(!R7s.angErr && angErrMax(R7s, sevenAng) < 1e-6, 'Square up with the two 45s set: the other corners go to 90 (the whole room exact)');
check(RM.selfCross(R7.shown) === false && Math.abs(R7.area - RM.area(R7.shown)) < 1e-9, '7-corner room: a proper outline (no fold), area ' + R7.area.toFixed(1) + ' (true ' + RM.area(seven) + ')');
const p7 = RM.toSketch(R7, 0, 0);
check(p7.lines.length === 7 && p7.dims[0].v === RM.fmtLen(16) && p7.dims.slice(1).every(d => d.v.charAt(0) === '~'), 'Put on napkin draws the solved plan: 7 lines, the taped wall exact, the rest ~');
const axis7 = p7.lines.filter((l, i) => sevenAng[i] !== 135 || sevenAng[(i + 1) % 7] !== 135).every(([a, b]) => Math.abs(a[0] - b[0]) < 0.05 || Math.abs(a[1] - b[1]) < 0.05);
check(axis7, 'tapped off by up to 0.8 degree: the solved square walls still run along the napkin grid');
const Rsqbad = RM.compute({ corners: cb7(), closed: true, square: true, scale: { kind: 'guess', ft: 5 }, angles: { 0: 135, 1: 135, 2: 135, 3: 135 } });
check(!!Rsqbad.angErr && !Rsqbad.adjusted && !Rsqbad.shownIsSquare && JSON.stringify(Rsqbad.shown) === JSON.stringify(Rsqbad.raw), 'angles that cannot be met with Square up on: shown as tapped (not squared), as the message says');
check(Math.max(...p7.lines.map(([a, b], i) => Math.abs(Math.hypot(b[0] - a[0], b[1] - a[1]) / RM.PX_PER_FT - R7.walls[i]))) < 0.01, 'the napkin lines are the solved walls');
// a custom angle: a 120 and a 150 corner
const t3 = 6 * Math.tan(30 * D2R), five = [[0, 0], [14, 0], [14, 8], [8, 8 + t3], [0, 8 + t3]], fiveAng = [90, 90, 120, 150, 90];
const R5 = RM.compute({ corners: tapRoom(five, [6, 4], 5, 0.6), closed: true, square: false, scale: { kind: 'wall', index: 0, ft: 14 }, angles: { 0: 90, 1: 90, 2: 120, 3: 150, 4: 90 } });
check(!R5.angErr && angErrMax(R5, fiveAng) < 1e-6, 'custom angles 120 and 150 on a 5-corner room: exact (worst ' + angErrMax(R5, fiveAng).toExponential(1) + ')');
const R5one = RM.compute({ corners: tapRoom(five, [6, 4], 5, 0.6), closed: true, square: false, scale: { kind: 'guess', ft: 5 }, angles: { 2: 120 } });
check(!R5one.angErr && Math.abs(R5one.cornerAngles[2] - 120) < 1e-6, 'one custom corner (120) alone is held');
// impossible sets: say so, show as tapped
const cb = ROOMS.box_12x15.corners.map(c => ({ lon: c.lon_deg * D2R, lat: c.lat_deg * D2R }));
const Rbad = RM.compute({ corners: cb, closed: true, square: false, scale: { kind: 'guess', ft: 5 }, angles: { 0: 135, 1: 135, 2: 135, 3: 135 } });
const Rraw = RM.compute({ corners: cb, closed: true, square: false, scale: { kind: 'guess', ft: 5 } });
check(/do not add up/.test(Rbad.angErr || '') && /360|720/.test(Rbad.angErr) && !Rbad.adjusted && JSON.stringify(Rbad.shown) === JSON.stringify(Rraw.shown), 'a box with four 135s: "' + Rbad.angErr + '"; shown as tapped');
const Rbad2 = RM.compute({ corners: cb, closed: true, square: false, scale: { kind: 'guess', ft: 5 }, angles: { 0: 90, 1: 270, 2: 90 } });
check(/cannot close/.test(Rbad2.angErr || '') && !Rbad2.adjusted && JSON.stringify(Rbad2.shown) === JSON.stringify(Rraw.shown), 'a box with an outside corner typed as inside (270): "' + Rbad2.angErr + '"; shown as tapped');
check(/not a corner/.test(RM.solveAngles(RM.compute({ corners: cb, closed: true, square: false, scale: { kind: 'guess', ft: 5 } }).raw, { 1: 180 }).err || ''), '180 is refused (not a corner)');
// cleared corners: back to as tapped; the old Square up untouched when no angle is set
const Rclr = RM.compute({ corners: cb, closed: true, square: false, scale: { kind: 'guess', ft: 5 }, angles: { 0: null } });
check(!Rclr.adjusted && JSON.stringify(Rclr.shown) === JSON.stringify(Rraw.shown), 'a cleared corner: back to as tapped');
const Rsq0 = RM.compute({ corners: cb, closed: true, square: true, scale: { kind: 'guess', ft: 5 } }), Rsq1 = RM.compute({ corners: cb, closed: true, square: true, scale: { kind: 'guess', ft: 5 }, angles: {} });
check(Rsq0.shownIsSquare && JSON.stringify(Rsq0.shown) === JSON.stringify(Rsq1.shown), 'Square up with no angles set works as before');
const Ropen = RM.compute({ corners: c7, closed: false, square: false, scale: sc7, angles: set7 });
check(!Ropen.solved && !Ropen.angErr && Ropen.cornerAngles === null, 'an open outline ignores the angles until Done');

console.log('4. the feature switch');
check(JSON.stringify(N.features({ fx: { room: true } })) === '{"room":true,"watch":false}' && N.features({}).room === false && N.features(null).room === false, 'N.features: room on only when fx.room is true');
check(N.features({ fx: { watch: true } }).watch === true && N.features({ fx: { watch: 'yes' } }).watch === false && N.features({}).watch === false, 'N.features: the watch pack (N-109) on only when fx.watch is exactly true');
check(N.features({ fx: { room: 'yes' } }).room === false && N.features({ fx: 'room' }).room === false && !('gdt' in N.features({ fx: { gdt: true } })), 'odd values are off; unknown names ignored');
check(N.parseLength('25.4', 'mm').mm === 25.4 && N.parseLength('1"', 'mm').mm === 25.4 && N.parseLength('2 in', 'mm').mm === 50.8, 'parseLength: plain mm and inches as before');

console.log(pass + ' PASS, ' + fails.length + ' FAIL'); fails.forEach(f => console.log('  - ' + f));
console.log(fails.length ? 'FAILED ' + fails.length : 'ALL PASSED'); console.log('DONE');
process.exit(fails.length ? 1 : 0);
