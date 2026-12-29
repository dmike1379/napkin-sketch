"""Napkin Sketch - browser check of the Room feature pack inside the real page, with the in-memory test database (?fake=1).
1. Room OFF (a normal account): no Room button, the Room code is not even loaded.
2. Room ON (?fake=1&fx=room: switched on in the TEST database only): the button is there for the pen holder, hidden for a
   viewer and on a frozen still; then the v3_room demo's own browser tests, run against the integrated tool: load each
   synthetic photo sphere through the real file picker, really click/tap each corner's colour blob (zoomed in, corner off
   centre), Done, tap a wall on the plan and type its tape length (curly phone quotes), compare with the truth (walls %, corner
   positions after a rotation + shift fit, area), Square up, camera height; then "Put on napkin": lines, dims and labels land on
   the room's sketch (and on a second device in the same room).
Desktop 1280 x 800 and a phone 412 x 892 with touch. Every request to the real database is stopped and counted (must be 0).
Screenshots: checks/shots/room_*.png; with --shots DIR also the phone pictures for Mike.
Run from v2:  python checks/room_check.py [--shots room_shots]"""
import io, json, math, os, subprocess, sys, time
import numpy as np
from PIL import Image
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
RDIR = os.path.join(HERE, 'room')
SHOTS = os.path.join(HERE, 'shots'); os.makedirs(SHOTS, exist_ok=True)
MIKE = None
if '--shots' in sys.argv:
    MIKE = os.path.join(ROOT, sys.argv[sys.argv.index('--shots') + 1]); os.makedirs(MIKE, exist_ok=True)
ROOMS = json.load(open(os.path.join(RDIR, 'rooms.json')))
FAIL, PASSES, LIVE = [], [0], []


def log(m): print(m, flush=True)
def check(ok, what):
    log(('  PASS ' if ok else '  FAIL ') + what)
    if ok: PASSES[0] += 1
    else: FAIL.append(what)


def free_port():
    import socket
    with socket.socket() as k:
        k.bind(('127.0.0.1', 0)); return k.getsockname()[1]


def wait_until(pg, js, t=10):
    end = time.time() + t
    while time.time() < end:
        try:
            if pg.evaluate(js): return True
        except Exception:
            pass
        pg.wait_for_timeout(120)
    return False


def fit_error(app_pts, true_pts):
    """Best proper rotation + shift of app onto truth (no mirror). Returns max corner error (ft)."""
    A = np.array(app_pts, float); B = np.array(true_pts, float)
    ca, cb = A.mean(0), B.mean(0)
    U, _, Vt = np.linalg.svd((A - ca).T @ (B - cb))
    R = Vt.T @ U.T
    if np.linalg.det(R) < 0:
        Vt[1] *= -1; R = Vt.T @ U.T
    return float(np.max(np.linalg.norm((A - ca) @ R.T - (B - cb), axis=1)))


def find_blob(pg, color, tol=45):
    png = pg.locator('#rtGl').screenshot()
    im = np.asarray(Image.open(io.BytesIO(png)).convert('RGB')).astype(int)
    m = np.all(np.abs(im - np.array(color)) < tol, axis=2)
    ys, xs = np.nonzero(m)
    if len(xs) < 3: return None
    box = pg.locator('#rtGl').bounding_box()
    sx, sy = box['width'] / im.shape[1], box['height'] / im.shape[0]
    return box['x'] + (xs.mean() + 0.5) * sx, box['y'] + (ys.mean() + 0.5) * sy


def click(pg, sel, touch):
    if touch: pg.tap(sel)
    else: pg.click(sel)


def sign_in_new_room(pg, base, query, name='Test Person'):
    pg.goto(base + 'index.html?' + query)
    wait_until(pg, '!document.getElementById("gBtn").disabled', 15)
    key = name.lower().replace(' ', '_')
    pg.evaluate('(u) => { window.__napkinFakeGoogle = u; }', {'uid': 'u_' + key, 'email': key.replace('_', '.') + '@example.com', 'name': name})
    pg.click('#gBtn')
    ok = wait_until(pg, '!document.getElementById("home").hidden', 15)
    pg.click('#newBtn')
    return ok and wait_until(pg, 'window.__napkinRoom && !document.getElementById("app").hidden', 15)


def tap_wall(pg, wi, typed, touch):
    hit = [h for h in pg.evaluate('window.RD.hits()') if h['i'] == wi][0]
    pb = pg.locator('#rtPaper').bounding_box()
    x, y = pb['x'] + hit['x'], pb['y'] + hit['y']
    if touch: pg.touchscreen.tap(x, y)
    else: pg.mouse.click(x, y)
    ok = wait_until(pg, '!document.getElementById("rtAsk").hidden', 3)
    pg.fill('#rtLen', typed); click(pg, '#rtLenOk', touch); pg.wait_for_timeout(120)
    return ok


def run_room(pg, name, room, touch, tag):
    if not pg.evaluate('window.NapkinRoomTool && window.NapkinRoomTool.isOpen()'):
        click(pg, '#roomTool', touch); wait_until(pg, 'window.RD && window.NapkinRoomTool.isOpen()', 10)
    pg.set_input_files('#rtFile', os.path.join(RDIR, room['file']))
    wait_until(pg, 'window.RD.S.img !== null && window.RD.S.img.name === %s' % json.dumps(room['file']), 20)
    log('  [%s] %s: crop %s' % (tag, name, pg.evaluate('window.RD.S.crop')))
    for i, c in enumerate(room['corners']):
        pg.evaluate('window.RD.setView(%r, %r, %s)' % (c['lon_deg'] + 5, c['lat_deg'] + 3, os.environ.get('TAP_FOV', '35')))
        pos = find_blob(pg, c['color'])
        if pos is None: check(False, '%s %s: blob %d not found on screen' % (tag, name, i + 1)); return None
        if touch: pg.touchscreen.tap(pos[0], pos[1])
        else: pg.mouse.click(pos[0], pos[1])
        pg.wait_for_timeout(60)
    pg.evaluate('window.RD.setView(0, -30, 90)')
    click(pg, '#rtDone', touch)
    r = pg.evaluate('window.RD.result()')
    check(len(r['corners']) == len(room['corners']) and r['closed'], '%s %s: %d corners tapped, closed' % (tag, name, len(r['corners'])))
    angs = [math.hypot((a[0] - c['lon_deg'] + 180) % 360 - 180, a[1] - c['lat_deg']) for a, c in zip(r['corners'], room['corners'])]
    log('  [%s] %s: tap direction error max %.3f deg' % (tag, name, max(angs)))
    true_w = room['walls_ft']; wi = int(np.argmax(true_w)); ft = true_w[wi]
    typed = "%d\u2019 %d\u201d" % (int(ft), round((ft - int(ft)) * 12))   # curly marks, like a phone keyboard
    ok = tap_wall(pg, wi, typed, touch)
    r = pg.evaluate('window.RD.result()')
    check(ok and r['scale'].get('kind') == 'wall' and r['scale'].get('index') == wi, '%s %s: tap wall %d on the plan, type %r in the length box' % (tag, name, wi + 1, typed))
    errs = [abs(a - b) / b * 100 for a, b in zip(r['walls'], true_w)]
    pos_err = fit_error(r['shown'], [(x - room['cam'][0], z - room['cam'][1]) for x, z in room['poly']])
    area_err = abs(r['area'] - room['area_sqft']) / room['area_sqft'] * 100
    log('  [%s] %s: walls %s vs %s; implied camera %.3f ft (true %s)' % (tag, name, [round(w, 2) for w in r['walls']], true_w, r['k'], room['h']))
    check(max(errs) < 1.0, '%s %s: worst wall error %.2f%% (<1%%)' % (tag, name, max(errs)))
    check(pos_err < 0.15, '%s %s: worst corner position error after rotate+shift fit %.3f ft (no mirror)' % (tag, name, pos_err))
    check(area_err < 2.0, '%s %s: area %.1f vs %s sq ft (%.2f%%)' % (tag, name, r['area'], room['area_sqft'], area_err))
    click(pg, '#rtSquare', touch); pg.wait_for_timeout(100)
    rs = pg.evaluate('window.RD.result()')
    if rs['sq']:
        se = [abs(a - b) / b * 100 for a, b in zip(rs['walls'], true_w)]
        check(max(se) < 1.0, '%s %s: squared-up worst wall error %.2f%%, area %.1f' % (tag, name, max(se), rs['area']))
    else:
        check(False, '%s %s: square up failed: %s' % (tag, name, rs['sqErr']))
    pg.screenshot(path=os.path.join(SHOTS, 'room_%s_%s.png' % (tag, name)))
    # camera height instead of a wall, then back to the taped wall
    click(pg, '#rtSquare', touch)
    click(pg, '#rtCamh', touch); wait_until(pg, '!document.getElementById("rtAsk").hidden', 3)
    pg.fill('#rtLen', str(room['h'])); pg.press('#rtLen', 'Enter'); pg.wait_for_timeout(100)
    rh = pg.evaluate('window.RD.result()')
    he = [abs(a - b) / b * 100 for a, b in zip(rh['walls'], true_w)]
    check(rh['scale']['kind'] == 'height' and max(he) < 1.0, '%s %s: camera-height scale (%s ft), worst wall error %.2f%%' % (tag, name, room['h'], max(he)))
    tap_wall(pg, wi, typed, touch)
    return r


def place_and_check(pg, room, touch, tag, name, dev_b=True, tol=0.02):
    """Put on napkin: lines + dims + labels on the sketch, the tool closes, a second device sees them.
    tol (ft): the sketch keeps whole sketch px (1/40 ft), so a slanted wall's line can be up to ~0.035 ft off its value."""
    n = len(room['walls_ft'])
    before = pg.evaluate('({s: NAPKIN_DEBUG.shapes().length, d: NAPKIN_DEBUG.dims().length, l: NAPKIN_DEBUG.labels().length})')
    click(pg, '#rtPlace', touch)
    ok = wait_until(pg, '!window.NapkinRoomTool.isOpen() && NAPKIN_DEBUG.shapes().length === %d' % (before['s'] + n), 5)
    shapes = pg.evaluate('NAPKIN_DEBUG.shapes()')[before['s']:]
    dims = pg.evaluate('NAPKIN_DEBUG.dims()')[before['d']:]
    labels = pg.evaluate('NAPKIN_DEBUG.labels()')[before['l']:]
    r = pg.evaluate('window.RD.result()')
    lens = [math.hypot(s['p'][1][0] - s['p'][0][0], s['p'][1][1] - s['p'][0][1]) / 40 for s in shapes]
    check(ok and len(shapes) == n and all(s['k'] == 'l' for s in shapes) and max(abs(a - b) for a, b in zip(lens, r['walls'])) < tol,
          '%s %s: Put on napkin: %d wall lines on the sketch at 1 ft = 10 mm (one grid square)' % (tag, name, n))
    texts = [d['text'] for d in dims]
    wi = int(np.argmax(room['walls_ft']))
    check(len(dims) == n and all(d['typed'] for d in dims) and texts[wi] == pg.evaluate('RD.fmtLen(%r)' % room['walls_ft'][wi]) and all(t.startswith('~') for i, t in enumerate(texts) if i != wi),
          '%s %s: %d Napkin dims in feet and inches, the taped wall exact, the rest ~: %s' % (tag, name, n, texts))
    check(any(L['text'].startswith('Area ') for L in labels) and any('1 square = 1 ft' in L['text'] for L in labels), '%s %s: labels: %s' % (tag, name, [L['text'] for L in labels]))
    st = pg.evaluate('NAPKIN_DEBUG.status()')
    check('Room plan on the napkin' in st, '%s %s: status: %s' % (tag, name, st))
    # the whole plan is in view
    vis = pg.evaluate('''() => { const r = document.getElementById("pad").getBoundingClientRect();
        return NAPKIN_DEBUG.shapes().slice(-%d).every(s => s.p.every(p => { const q = NAPKIN_DEBUG.toScreen(p[0], p[1]); return q.x >= r.left - 1 && q.x <= r.right + 1 && q.y >= r.top - 1 && q.y <= r.bottom + 1; })); }''' % n)
    check(vis, '%s %s: the sketch frames the plan' % (tag, name))
    clear = pg.evaluate('''() => { const k = document.getElementById("pens").getBoundingClientRect();
        return NAPKIN_DEBUG.shapes().slice(-%d).every(s => [0, 0.25, 0.5, 0.75, 1].every(t => { const x = s.p[0][0] + (s.p[1][0] - s.p[0][0]) * t, y = s.p[0][1] + (s.p[1][1] - s.p[0][1]) * t;
          const q = NAPKIN_DEBUG.toScreen(x, y); return !(q.x > k.left && q.x < k.right && q.y > k.top && q.y < k.bottom); })); }''' % n)
    check(clear, '%s %s: no wall is under the pen section' % (tag, name))
    if dev_b:
        seen = pg.evaluate('''async () => { const B = window.__roomDevB; return { s: Object.keys(B.shapes || {}).length, d: Object.keys(B.dims || {}).length }; }''')
        check(seen['s'] >= n and seen['d'] >= n, '%s %s: the second device in the room sees the plan (%s)' % (tag, name, seen))


def main():
    port = free_port(); base = 'http://127.0.0.1:%d/' % port
    srv = subprocess.Popen([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'serve.py'), str(port)], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1.0)
    try:
        with sync_playwright() as p:
            b = p.chromium.launch()

            def ctx_for(tag):
                args = dict(viewport={'width': 1280, 'height': 800}) if tag == 'desktop' else \
                    dict(viewport={'width': 412, 'height': 892}, device_scale_factor=2.625, is_mobile=True, has_touch=True)
                c = b.new_context(service_workers='block', **args)
                def stop(route):
                    LIVE.append(route.request.url); route.abort()
                c.route('**/*firebaseio.com/**', stop); c.route('**/*firebasedatabase.app/**', stop)
                c.route('**/identitytoolkit.googleapis.com/**', stop); c.route('**/securetoken.googleapis.com/**', stop)
                return c

            log('0. the code: the test switch never touches a real account')
            src = open(os.path.join(ROOT, 'js', 'app.js'), encoding='utf-8').read()
            check("const FAKE_FX = FAKE && !/github\\.io$/i.test(location.hostname)" in src, '?fx= works only with ?fake=1 (the in-memory test database) and never on the public site')
            check('roomtool.js' in src and src.count("addScript('js/roomtool.js')") == 1 and 'src="js/roomtool.js"' not in open(os.path.join(ROOT, 'index.html'), encoding='utf-8').read(), 'the Room code is loaded only when the button is used (not in index.html)')

            log('1. Room OFF: a normal account')
            c = ctx_for('desktop'); pg = c.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
            check(sign_in_new_room(pg, base, 'fake=1'), 'signed in, new room')
            pg.wait_for_timeout(300)
            check(not pg.evaluate('NAPKIN_DEBUG.packs().room') and pg.evaluate('!document.getElementById("roomTool")') and pg.evaluate('!window.NapkinRoomTool && !(NAPKIN.RoomMath)'),
                  'Room OFF: no Room button in the bar, Room code not loaded')
            ids = pg.evaluate('[...document.querySelectorAll("#bar > button, #bar > #goWrap > button")].map(b => b.id)')   # N-107: Make it 3D sits in one pill with its thickness
            check('roomTool' not in ids and 'go' in ids and pg.evaluate('!!document.getElementById("hole")'), 'the bar is the normal Napkin bar: %s' % ids)
            pg.goto(base + 'index.html?fake=1&fx=gdt'); wait_until(pg, '!document.getElementById("gBtn").disabled', 10)
            pg.evaluate('(u) => { window.__napkinFakeGoogle = u; }', {'uid': 'u_x', 'email': 'x@example.com', 'name': 'X'}); pg.click('#gBtn'); wait_until(pg, '!document.getElementById("home").hidden', 10)
            check(pg.evaluate('JSON.stringify(NAPKIN_DEBUG.packs())') == '{"room":false,"watch":false}', '?fx= with an unknown feature name switches nothing on')
            check(not errs, 'no JavaScript errors %s' % errs[:2])
            c.close()

            for tag, touch, names in [('desktop', False, ['box_12x15', 'L_room', 'box_cropped_gpano', 'box_big_xmp_elements']), ('phone', True, ['box_12x15', 'L_room'])]:
                log('2. Room ON (%s)' % tag)
                c = ctx_for(tag); pg = c.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
                check(sign_in_new_room(pg, base, 'fake=1&fx=room', 'Mike Test'), '%s: signed in (Room switched on in the test database), new room' % tag)
                check(wait_until(pg, 'NAPKIN_DEBUG.packs().room === true && !!document.getElementById("roomTool")', 5), '%s: the Room button is in the bar' % tag)
                bb = pg.locator('#roomTool').bounding_box()
                hb = pg.locator('#hole').bounding_box()
                check(pg.is_visible('#roomTool') and pg.is_enabled('#roomTool') and bb and abs(bb['height'] - hb['height']) < 1 and bb['x'] + bb['width'] <= pg.viewport_size['width'],
                      '%s: Room is visible, enabled for the pen holder, the same height as Hole, on screen (%s)' % (tag, bb))
                rows = pg.evaluate('new Set([...document.querySelectorAll("#bar > button")].filter(b => b.offsetParent).map(b => Math.round(b.getBoundingClientRect().top))).size')
                log('  [%s] bar rows with Room: %d' % (tag, rows))
                # a second device in the same room (another client on the same test database)
                pg.evaluate('''async () => { const store = window.__napkinFakeStore, R = window.__napkinRoom;
                    window.__roomDevB = await NAPKIN.openRoom(store.client(), { mode: 'join', code: R.code, me: { id: 'devB', name: 'Ben', uid: 'u_ben' }, TS: NAPKIN.FAKE_TS, onChange() {} }); }''')
                pg.evaluate('window.__napkinRoom.passPen("devB")')
                check(wait_until(pg, '!window.__napkinRoom.canDraw()', 5) and (not pg.is_visible('#roomTool') or pg.is_disabled('#roomTool')), '%s: a viewer (pen passed) cannot use Room (greyed, M-1)' % tag)
                pg.evaluate('window.__roomDevB.passPen(window.__napkinRoom.me.id)')
                check(wait_until(pg, 'window.__napkinRoom.canDraw()', 5) and pg.is_visible('#roomTool') and pg.is_enabled('#roomTool'), '%s: the pen comes back: Room is back' % tag)
                if tag == 'desktop':
                    pg.evaluate("window.__napkinRoom.freeze('data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ', 10, 10)"); wait_until(pg, '!!window.__napkinRoom.frozen', 8)
                    check(not pg.is_visible('#roomTool'), 'desktop: on a frozen still Room is hidden (the plan goes on the hand sketch)')
                    pg.evaluate('window.__napkinRoom.unfreeze()'); wait_until(pg, '!window.__napkinRoom.frozen', 8)
                    check(pg.is_visible('#roomTool'), 'desktop: Close still: Room is back')
                click(pg, '#roomTool', touch)
                check(wait_until(pg, 'window.RD && window.NapkinRoomTool && window.NapkinRoomTool.isOpen()', 10), '%s: Room opens over the sketch' % tag)
                # the length parser and the view math (v3_room checks), now from the integrated code
                if tag == 'desktop':
                    cases = {"12' 6\"": 12.5, "12'6": 12.5, '12.5': 12.5, '150"': 12.5, '12 6': 12.5, '12\u2019 6\u201d': 12.5, '12 ft 6 in': 12.5, "12'": 12.0, '3.81m': 12.5, 'abc': None}
                    bad = [s for s, want in cases.items() if not ((lambda got: (got is None and want is None) or (got is not None and want is not None and abs(got - want) < 0.01))(pg.evaluate('s => RD.parseLen(s)', s)))]
                    check(not bad, 'parser: %d inputs incl. curly quotes and metres %s' % (len(cases), bad))
                    pg.set_input_files('#rtFile', os.path.join(RDIR, 'box_12x15.jpg')); wait_until(pg, 'window.RD.S.img !== null', 15)
                    rt = pg.evaluate('''() => { const o=[]; RD.setView(40,-20,60); const c=document.getElementById("rtGl"); for (const [x,y] of [[50,60],[300,100],[c.clientWidth*0.8,c.clientHeight*0.5],[c.clientWidth-20,c.clientHeight-20]]) { const d=RD.screenToDir(x,y); const q=RD.project(RD.dirOf(d.lon,d.lat)); o.push(Math.hypot(q[0]-x,q[1]-y)); } return Math.max(...o); }''')
                    check(rt < 0.01, 'screen -> direction -> screen round trip %.5f px' % rt)
                    # Sample, Mark, Undo, Edit (the meeting fallback)
                    pg.click('#rtSample'); wait_until(pg, 'window.RD.S.img && window.RD.S.img.name === "sample room"', 10)
                    cs = ROOMS['box_12x15']['corners']
                    for cc in cs[:3]:
                        pg.evaluate('window.RD.setView(%r, %r, 40)' % (cc['lon_deg'], cc['lat_deg'])); pg.click('#rtMark')
                    r = pg.evaluate('window.RD.result()')
                    md = max(math.hypot((a[0] - q['lon_deg'] + 180) % 360 - 180, a[1] - q['lat_deg']) for a, q in zip(r['corners'], cs))
                    check(len(r['corners']) == 3 and md < 1e-6, 'Sample room loads; Mark adds 3 corners at the view centre (error %.2e deg)' % md)
                    pg.click('#rtUndo'); check(len(pg.evaluate('window.RD.result()')['corners']) == 2, 'Undo removes one corner')
                    for cc in cs[2:]:
                        pg.evaluate('window.RD.setView(%r, %r, 40)' % (cc['lon_deg'], cc['lat_deg'])); pg.click('#rtMark')
                    check(pg.is_disabled('#rtPlace'), 'Put on napkin waits until the room is closed')
                    pg.click('#rtDone'); check(pg.is_enabled('#rtPlace'), 'Done closes the room; Put on napkin is ready')
                    pg.evaluate("window.RD.S.scale = {kind:'wall', index:3, ft:15}")
                    pg.click('#rtDone')
                    check(pg.evaluate('window.RD.S.scale.kind') == 'guess', 'Edit after measuring the closing wall resets the scale (no stale check mark)')
                    pg.click('#rtDone'); pg.evaluate("window.RD.S.scale = {kind:'wall', index:0, ft:12}")
                    pg.click('#rtUndo'); pg.click('#rtUndo')
                    check(pg.evaluate('window.RD.S.scale.kind') == 'wall', 'Undo keeps a measured wall that still exists')
                    pg.click('#rtCamh'); pg.fill('#rtLen', 'tall'); pg.click('#rtLenOk')
                    check('Could not read' in pg.text_content('#rtMsg') and pg.is_visible('#rtAsk'), 'a length it cannot read: says so and keeps the box open')
                    pg.click('#rtLenNo'); check(pg.is_hidden('#rtAsk'), 'Cancel closes the length box')
                    pg.click('#rtClose'); check(not pg.evaluate('NapkinRoomTool.isOpen()') and pg.is_visible('#pad'), 'Close goes back to the sketch')
                    pg.click('#roomTool'); check(pg.evaluate('NapkinRoomTool.isOpen() && RD.S.corners.length') == 3, 'reopened: the corners are still there')
                for name in names:
                    r = run_room(pg, name, ROOMS[name], touch, tag)
                    if r is None: continue
                    if name in ('box_12x15', 'L_room'):
                        if MIKE and tag == 'phone' and name == 'box_12x15':
                            pg.evaluate('window.RD.setView(%r, -28, 95)' % ROOMS[name]['corners'][1]['lon_deg']); pg.wait_for_timeout(150)
                            pg.screenshot(path=os.path.join(MIKE, '1_room_corners_tapped.png'))
                            pg.click('#rtSquare') if not touch else pg.tap('#rtSquare'); pg.wait_for_timeout(150)
                            pg.screenshot(path=os.path.join(MIKE, '2_room_plan_squared.png'))
                        place_and_check(pg, ROOMS[name], touch, tag, name)
                        if MIKE and tag == 'phone' and name == 'box_12x15':
                            pg.wait_for_timeout(300); pg.screenshot(path=os.path.join(MIKE, '3_plan_on_the_napkin.png'))
                        pg.screenshot(path=os.path.join(SHOTS, 'room_%s_%s_napkin.png' % (tag, name)))
                        # Clear for the next room (the room menu's Clear, asked in the page)
                        pg.evaluate('window.__napkinRoom.clear("s")'); wait_until(pg, 'NAPKIN_DEBUG.shapes().length === 0', 5)
                        click(pg, '#roomTool', touch); wait_until(pg, 'NapkinRoomTool.isOpen()', 5)
                # leaving the room closes Room
                pg.evaluate('NapkinRoomTool.isOpen() || NapkinRoomTool.open({})')
                pg.evaluate("document.getElementById('leave').onclick()")
                check(wait_until(pg, '!NapkinRoomTool.isOpen() && !document.getElementById("start").hidden', 5), '%s: Leave room closes Room' % tag)
                check(not errs, '%s: no JavaScript errors %s' % (tag, errs[:2]))
                c.close()
            # signing out takes the button away
            c = ctx_for('desktop'); pg = c.new_page()
            sign_in_new_room(pg, base, 'fake=1&fx=room', 'Mike Test')
            check(wait_until(pg, '!!document.getElementById("roomTool")', 5), 'Room on again for a fresh sign-in')
            pg.evaluate("document.getElementById('leave').onclick()"); wait_until(pg, '!document.getElementById("home").hidden', 5)
            pg.click('#soBtn'); wait_until(pg, '!document.getElementById("gBtn").disabled', 5)
            check(pg.evaluate('!document.getElementById("roomTool") && NAPKIN_DEBUG.packs().room !== true'), 'Sign out: the Room button is gone')
            c.close()
            b.close()
    finally:
        srv.terminate()
    check(not LIVE, 'no request reached the real database (%d stopped)' % len(LIVE))
    log('%d PASS, %d FAIL' % (PASSES[0], len(FAIL)))
    for f in FAIL: log('  - ' + f)
    log('ALL PASSED' if not FAIL else 'FAILED %d' % len(FAIL))
    log('DONE')
    sys.exit(1 if FAIL else 0)


if __name__ == '__main__':
    main()
