"""Napkin Sketch - panes and toolbars check (N-107 panes, N-108 the 2D toolbar).
Served locally with the in-memory test database (?fake=1). No sound. Every request to the real database is stopped and counted
(must be 0). Runs at 4 sizes: phone 390x844, phone turned 844x390, tablet 1280x800, desktop 1920x1080.
Checks: the first layout (wide: 2D | 3D with the 3D | Chat switch; tall: 2D fills, 3D and Chat in the dock), each pane's strip
(grip, name with its menu, minimize, Full screen), the 2-way switch, snapping a pane to a half by its grip (and the picker in the
open half), floating and docking, Full screen on and off, a swipe across a strip, Q, turning the device, the menus in their
pane (2D menu, 3D menu, Room menu), the 3D toolbar's slots and its fold, the 2D toolbar's fixed slots and the most-used strip,
Clear by press and hold, the kid room's fixed layout, no page errors. Screenshots go to the folder in NAPKIN_SHOTS (or the
system temp folder).
Prints PASS/FAIL lines and DONE.   Run from v2:  python checks/panes_check.py"""
import json, os, subprocess, sys, tempfile, time
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SHOTS = os.environ.get('NAPKIN_SHOTS') or os.path.join(tempfile.gettempdir(), 'napkin_panes_shots')
os.makedirs(SHOTS, exist_ok=True)


def free_port():
    import socket
    with socket.socket() as k:
        k.bind(('127.0.0.1', 0)); return k.getsockname()[1]


PORT = free_port()
BASE = 'http://127.0.0.1:%d/' % PORT
fails, passes, LIVE_HITS, errors = [], [0], [], []
SILENT = """(() => { const s = { speaking: false, pending: false, paused: false, speak(u) { setTimeout(() => { u.onend && u.onend(); }, 5); },
  cancel() {}, pause() {}, resume() {}, getVoices() { return []; }, addEventListener() {} };
  try { Object.defineProperty(window, 'speechSynthesis', { value: s, configurable: true }); } catch (e) { window.speechSynthesis = s; } })();"""
R = 'window.__napkinRoom'


def log(m): print(m, flush=True)


def check(ok, msg):
    log(('  PASS ' if ok else '  FAIL ') + msg)
    if ok: passes[0] += 1
    else: fails.append(msg)


def wait_until(page, js, t=10):
    end = time.time() + t
    while time.time() < end:
        try:
            if page.evaluate(js): return True
        except Exception:
            pass
        page.wait_for_timeout(120)
    return False


def context(br, w, h, mobile=False):
    ctx = br.new_context(viewport={'width': w, 'height': h}, has_touch=mobile, is_mobile=mobile)
    ctx.add_init_script(SILENT)
    def block(route):
        LIVE_HITS.append(route.request.url); route.abort()
    for pat in ('**/*firebaseio.com/**', '**/*firebasedatabase.app/**', '**/www.gstatic.com/firebasejs/**', '**/identitytoolkit.googleapis.com/**'):
        ctx.route(pat, block)
    return ctx


def page(ctx, tag):
    pg = ctx.new_page()
    pg.on('pageerror', lambda e: errors.append('%s: %s' % (tag, e)))
    return pg


def new_room(pg, name, url=None):
    pg.goto(url or BASE + 'index.html?fake=1', wait_until='load')
    if not wait_until(pg, '!document.getElementById("gBtn").disabled', 20):
        log('  (sign-in not ready after 20 s; page errors so far: %s; NAPKIN_DEBUG %s)' % (errors[-3:], pg.evaluate('typeof NAPKIN_DEBUG')))
        return False
    key = name.lower().replace(' ', '_')
    pg.evaluate('(u) => { window.__napkinFakeGoogle = u; }', {'uid': 'u_' + key, 'email': key + '@example.com', 'name': name})
    pg.click('#gBtn')
    wait_until(pg, '!document.getElementById("home").hidden || (window.__napkinRoom && !document.getElementById("app").hidden)', 10)
    if not pg.evaluate('!!window.__napkinRoom'):
        pg.click('#newBtn')
    return wait_until(pg, 'window.__napkinRoom && !document.getElementById("app").hidden', 15)


def shown(pg, sel):
    return pg.evaluate('(s) => { const e = document.querySelector(s); if (!e) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden" && !e.closest("[hidden]"); }', sel)


def box(pg, sel):
    return pg.evaluate('(s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return {x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height)}; }', sel)


PANES = 'NAPKIN_DEBUG.panes()'
WHERE = '''(k) => { const L = NAPKIN_DEBUG.panes(); return L.one === k ? "one" : L.a === k ? "a" : L.b === k ? "b" : L.fl && L.fl[k] ? "f" : "d"; }'''
EL = {'2d': '#left', '3d': '#right', 'chat': '#chatpane'}


def where(pg, k): return pg.evaluate(WHERE, k)


def strip(pg, k): return EL[k] + ' > .pipbar'


def inside(a, b, slack=1):
    return a and b and a['x'] >= b['x'] - slack and a['y'] >= b['y'] - slack and a['x'] + a['w'] <= b['x'] + b['w'] + slack and a['y'] + a['h'] <= b['y'] + b['h'] + slack


def overlap(a, b):
    return a and b and a['x'] < b['x'] + b['w'] - 1 and b['x'] < a['x'] + a['w'] - 1 and a['y'] < b['y'] + b['h'] - 1 and b['y'] < a['y'] + a['h'] - 1


def drag(pg, sel, to, steps=12):
    """Mouse drag from the middle of sel to page point to (x, y)."""
    b = box(pg, sel); x0, y0 = b['x'] + b['w'] / 2, b['y'] + b['h'] / 2
    pg.mouse.move(x0, y0); pg.mouse.down()
    for i in range(1, steps + 1):
        pg.mouse.move(x0 + (to[0] - x0) * i / steps, y0 + (to[1] - y0) * i / steps); pg.wait_for_timeout(15)
    pg.mouse.up(); pg.wait_for_timeout(150)


def menu_items(pg, btn_sel, menu_id):
    pg.click(btn_sel); pg.wait_for_timeout(120)
    ids = pg.evaluate('(m) => [...document.getElementById(m).querySelectorAll("button, label")].filter(b => b.id && !b.hidden && b.offsetParent).map(b => b.id)', menu_id)
    vis = not pg.evaluate('(m) => document.getElementById(m).hidden', menu_id)
    pg.keyboard.press('Escape'); pg.wait_for_timeout(80)
    if not pg.evaluate('(m) => document.getElementById(m).hidden', menu_id): pg.mouse.click(5, 5)
    return vis, ids


def shot(pg, name):
    p = os.path.join(SHOTS, name + '.png'); pg.screenshot(path=p); log('  shot ' + p); return p


SIZES = [('desktop', 1920, 1080, False), ('tablet', 1280, 800, True), ('phone', 390, 844, True), ('phone_turned', 844, 390, True)]
if '--sizes' in sys.argv: SIZES = [x for x in SIZES if x[0] in sys.argv[sys.argv.index('--sizes') + 1].split(',')]   # e.g. --sizes phone,tablet

srv = subprocess.Popen([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'serve.py'), str(PORT)], cwd=ROOT,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1.2)
try:
    with sync_playwright() as p:
        br = p.chromium.launch(headless=True, args=['--mute-audio', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])

        # ---------------------------------------------------------------- every size: first layout, strips, menus, toolbars
        for tag, W, H, mob in SIZES:
            log('1. %s %dx%d: the first layout' % (tag, W, H))
            ctx = context(br, W, H, mob); pg = page(ctx, tag)
            check(new_room(pg, 'Pat Panes'), '%s: in a new room' % tag)
            pg.wait_for_timeout(500)
            tall = H > W
            L = pg.evaluate(PANES)
            if tall: check(L['one'] == '2d' and not L['a'], '%s: tall screen starts with 2D filling the page: %s' % (tag, L))
            else: check(L['a'] == '2d' and L['b'] == '3d' and L['sw'] == 'b', '%s: wide screen starts 2D | 3D, switch on the 3D half: %s' % (tag, L))
            M = box(pg, '#main')
            for k in ('2d', '3d', 'chat'):
                w = where(pg, k)
                if w == 'd':
                    check(shown(pg, '#tab_' + k) and not shown(pg, EL[k]), '%s: %s waits in the dock as a named tab' % (tag, k))
                else:
                    b = box(pg, EL[k])
                    check(inside(b, M), '%s: the %s pane sits inside the page below the top bar: %s in %s' % (tag, k, b, M))
                    s = box(pg, strip(pg, k))
                    check(s and s['h'] >= 40 and abs(s['y'] - b['y']) <= 1, '%s: the %s pane has its strip on top (44 px): %s' % (tag, k, s))
                    for part in ('.pipgrip', '.pname', '.pipmin', '.pipbig'):
                        pb = box(pg, strip(pg, k) + ' ' + part)
                        check(pb and pb['w'] >= 40 and pb['h'] >= 40, '%s: %s strip %s is at least 40x40 (touch): %s' % (tag, k, part, pb))
            if not tall:
                a, b = box(pg, '#left'), box(pg, '#right')
                check(not overlap(a, b) and a['x'] < b['x'], '%s: 2D on the left, 3D on the right, side by side: %s %s' % (tag, a, b))
                sw = pg.evaluate('[...document.querySelectorAll("#right .pswitch button")].map(b => b.textContent + (b.classList.contains("on") ? "*" : ""))')
                check(sw == ['3D*', 'Chat'], '%s: the 3D half carries the 3D | Chat switch: %s' % (tag, sw))
                check(not shown(pg, '#left .pswitch'), '%s: only one half has the switch' % tag)
            shot(pg, 'panes_%s_start' % tag)

            log('2. %s: menus live with their pane' % tag)
            if where(pg, '2d') != 'd':
                vis, ids = menu_items(pg, '#left .pipbar .pname', 'menu2d')
                check(vis and ids[-1] == 'clear' and 'unit' in ids and 'layersBtn' in ids and 'snapsBtn' in ids, '%s: the 2D name opens the 2D menu (Lengths, Layers, Snap settings ... Clear last): %s' % (tag, ids))
            if where(pg, '3d') == 'd': pg.click('#tab_3d'); pg.wait_for_timeout(200)
            vis, ids = menu_items(pg, '#right .pipbar .pname', 'menu3d')
            check(vis and 'edgesBtn' in ids, '%s: the 3D name opens the 3D menu (Edge lines): %s' % (tag, ids))
            vis, ids = menu_items(pg, '#moreBtn', 'moreMenu')
            check(vis and 'startOver' in ids and 'leave' in ids and 'clear' not in ids and 'fs' in ids, '%s: the Room menu: Start over, Leave, Hide browser bars; no Clear: %s' % (tag, ids))
            check(pg.evaluate('document.getElementById("fs").textContent') == 'Hide browser bars', '%s: the browser full screen is called "Hide browser bars"' % tag)
            vis, ids = menu_items(pg, '#fileBtn', 'fileMenu')
            check(vis and ids[:1] == ['open'] and 'openModel' not in ids, '%s: File menu starts with the one Open: %s' % (tag, ids))
            bar = pg.evaluate('[...document.getElementById("bar").children].filter(e => e.offsetParent).map(e => e.id || e.className)')
            check(bar[-1] == 'moreBtn', '%s: the Room menu sits at the far right of the top bar: %s' % (tag, bar))
            check(not pg.evaluate('!!document.getElementById("viewBtn") || !!document.getElementById("half")') and not shown(pg, '#stagebar') and not shown(pg, '#three'), '%s: no View menu, no stage bar, no half switch' % tag)

            log('3. %s: the 3D toolbar' % tag)
            r3 = box(pg, '#right'); t3 = box(pg, '#tb3d')
            tiny = r3['h'] < 400 or r3['w'] < 300          # app.js TB3_MIN
            if tiny:
                check(shown(pg, '#tb3dMini') and not shown(pg, '#tb3d'), '%s: a small 3D pane folds its toolbar to one button by itself' % tag)
            else:
                ids = pg.evaluate('[...document.querySelectorAll("#tb3d > button, #tb3d > #vcube")].filter(b => !b.hidden).map(b => b.id)')
                check(ids[:6] == ['fit3d', 'vcube', 'sectBtn', 'partsBtn', 'featBtn', 'freeze'] and 'moveBtn' in ids and ids[-1] == 'tb3dFold', '%s: 3D tools in order of use: Reset view, Views, Section, Parts, Features, Mark up, Move: %s' % (tag, ids))
                check(t3 and abs(t3['y'] - (r3['y'] + 44)) <= 2 and inside(t3, r3), '%s: the 3D toolbar sits under the 3D strip, inside the pane: %s' % (tag, t3))
                check(pg.evaluate('document.getElementById("partsBtn").disabled && document.getElementById("featBtn").disabled'), '%s: Parts and Features wait (no model yet)' % tag)
                pg.click('#tb3dFold'); pg.wait_for_timeout(100)
                check(shown(pg, '#tb3dMini') and not shown(pg, '#tb3d'), '%s: the fold button folds the 3D tools to one button' % tag)
                pg.click('#tb3dMini'); pg.wait_for_timeout(100)
                check(shown(pg, '#tb3d'), '%s: the one button brings the 3D tools back' % tag)
                check(pg.evaluate('getComputedStyle(document.getElementById("tb3d")).overflowX') == 'auto', '%s: a 3D toolbar too long for the pane scrolls sideways' % tag)

            log('4. %s: the 2D toolbar (fixed slots)' % tag)
            if where(pg, '2d') == 'd': pg.click('#tab_2d'); pg.wait_for_timeout(200)
            order = pg.evaluate('[...document.querySelectorAll("#pens > *")].filter(b => !b.hidden && getComputedStyle(b).display !== "none").map(b => b.dataset.mu ? "mu:" + b.dataset.mu : b.dataset.t ? "t:" + b.dataset.t : b.id)')
            check(order[:3] == ['undo', 'redo', 'fit'], '%s: the 2D toolbar starts Undo, Redo, Reset view: %s' % (tag, order[:4]))
            check(order[-3:] == ['t:hand', 'snap', 'boxBtn'], '%s: it ends Hand, Snap, Tools: %s' % (tag, order[-4:]))
            check('clearHold' not in order and 'unit' not in order, '%s: no Clear and no Lengths in the 2D toolbar (they are in the 2D menu)' % tag)
            tb = box(pg, '#tbx'); s2 = box(pg, strip(pg, '2d'))
            check(tb and s2 and tb['y'] >= s2['y'] + s2['h'] - 1, '%s: the 2D toolbar stays below the 2D strip: %s / %s' % (tag, tb, s2))
            for k in ('3d', 'chat'):
                if shown(pg, '#tab_' + k):
                    t = box(pg, '#tab_' + k)
                    check(not overlap(t, tb), '%s: the %s dock tab is not covered by the 2D toolbar: %s / %s' % (tag, k, t, tb))
                    check(pg.evaluate('(s) => { const e = document.querySelector(s), r = e.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === e; }', '#tab_' + k), '%s: the %s dock tab is on top, tappable' % (tag, k))
            log('4b. %s: draw in the layout this screen starts with (a real pointer; the strip must not shift the ink)' % tag)
            if pg.text_content('#snap').strip() == 'Snap': pg.click('#snap'); pg.wait_for_timeout(80)     # Freeform: the corners land where the pointer is
            pg.click('#pens [data-t="shRect"]'); pg.wait_for_timeout(80)
            lb = box(pg, '#left')
            free = lambda x, y: pg.evaluate('([x, y]) => { const e = document.elementFromPoint(x, y); return !!e && e.id === "pad"; }', [x, y])
            pts = None
            for fx0, fy0 in ((0.15, 0.45), (0.15, 0.7), (0.5, 0.45), (0.5, 0.7), (0.15, 0.25)):
                a = (lb['x'] + lb['w'] * fx0, lb['y'] + lb['h'] * fy0); b = (a[0] + min(140, lb['w'] * 0.3), a[1] + min(90, lb['h'] * 0.15))
                if free(*a) and free(*b): pts = (a, b); break
            check(pts is not None, '%s: there is open paper in the 2D pane to draw on' % tag)
            if pts:
                n0 = pg.evaluate('%s.shapeList().length' % R)
                if mob:
                    cdp = ctx.new_cdp_session(pg); T = lambda kind, q: cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [{'x': x, 'y': y, 'id': 0} for x, y in q]})
                    T('touchStart', [pts[0]])
                    for i in range(1, 9): T('touchMove', [(pts[0][0] + (pts[1][0] - pts[0][0]) * i / 8, pts[0][1] + (pts[1][1] - pts[0][1]) * i / 8)])
                    pg.wait_for_timeout(60); T('touchEnd', [])
                else:
                    pg.mouse.move(*pts[0]); pg.mouse.down(); pg.mouse.move(*pts[1], steps=8); pg.mouse.up()
                pg.wait_for_timeout(200)
                sh = pg.evaluate('%s.shapeList()' % R)
                ok = len(sh) == n0 + 1 and sh[-1]['k'] == 'r'
                if ok:
                    q = [pg.evaluate('NAPKIN_DEBUG.toScreen(%f, %f)' % tuple(c)) for c in sh[-1]['p']]
                    xs, ys = sorted([q[0]['x'], q[1]['x']]), sorted([q[0]['y'], q[1]['y']])
                    ok = abs(xs[0] - pts[0][0]) < 4 and abs(xs[1] - pts[1][0]) < 4 and abs(ys[0] - pts[0][1]) < 4 and abs(ys[1] - pts[1][1]) < 4
                check(ok, '%s: a rectangle drawn with %s lands under it (%s)' % (tag, 'a finger' if mob else 'the mouse', sh[-1:] if sh else sh))
                pg.keyboard.press('Escape')
            if shown(pg, '#tab_3d'): pg.click('#tab_3d'); pg.wait_for_timeout(200)
            if shown(pg, '#tb3dMini'): pg.click('#tb3dMini'); pg.wait_for_timeout(120)
            pg.click('#fit3d'); pg.wait_for_timeout(100)
            check('Make it 3D first' in pg.evaluate('NAPKIN_DEBUG.status()'), '%s: Reset view in the 3D toolbar answers (no model yet): %s' % (tag, pg.evaluate('NAPKIN_DEBUG.status()')))
            if tag == 'desktop' or tag == 'phone':
                shot(pg, 'panes_%s_2d' % tag)
            ctx.close()

        # ---------------------------------------------------------------- desktop: every move of a pane
        log('5. desktop: switch, snap, picker, float, dock, Full screen, swipe, Q')
        ctx = context(br, 1600, 900); pg = page(ctx, 'moves')
        check(new_room(pg, 'Max Moves'), 'in a room')
        pg.wait_for_timeout(400)
        pg.click('#right .pswitch [data-pane="chat"]'); pg.wait_for_timeout(200)
        L = pg.evaluate(PANES)
        check(L['a'] == '2d' and L['b'] == 'chat' and where(pg, '3d') == 'd', 'switch: Chat takes the right half, 3D waits in the dock: %s' % L)
        check(shown(pg, '#chat') and shown(pg, '#tab_3d'), 'the chat shows in its half; the 3D tab is in the dock')
        sw = pg.evaluate('[...document.querySelectorAll("#chatpane .pswitch button")].map(b => b.textContent + (b.classList.contains("on") ? "*" : ""))')
        check(sw == ['3D', 'Chat*'], 'the switch moved with the half: %s' % sw)
        pg.click('#chatpane .pswitch [data-pane="3d"]'); pg.wait_for_timeout(200)
        check(pg.evaluate(PANES)['b'] == '3d', 'switch back: 3D in the right half')
        # the 2D pane minimized: 3D fills; its tab brings it back to the left half
        pg.click('#left .pipbar .pipmin'); pg.wait_for_timeout(200)
        L = pg.evaluate(PANES)
        check(L['one'] == '3d' and where(pg, '2d') == 'd' and shown(pg, '#tab_2d'), 'minimize 2D: 3D fills the space, 2D is a tab in the dock: %s' % L)
        pg.click('#tab_2d'); pg.wait_for_timeout(200)
        L = pg.evaluate(PANES)
        check(L['a'] == '2d' and L['b'] == '3d', 'tap the 2D tab: it comes back to the left half: %s' % L)
        # Full screen on and off
        pg.click('#right .pipbar .pipbig'); pg.wait_for_timeout(200)
        L = pg.evaluate(PANES)
        check(L['full'] == '3d' and L['one'] == '3d' and box(pg, '#right')['w'] == box(pg, '#main')['w'], 'Full screen: 3D fills the page: %s' % L['full'])
        check(pg.get_attribute('#right .pipbig', 'aria-pressed') == 'true', 'Full screen shows as pressed')
        pg.click('#right .pipbar .pipbig'); pg.wait_for_timeout(200)
        L = pg.evaluate(PANES)
        check(not L['full'] and L['a'] == '2d' and L['b'] == '3d', 'Full screen again: the layout from before: %s' % L)
        # grip to a side: from one pane, the picker fills the other half
        pg.click('#right .pipbar .pipmin'); pg.wait_for_timeout(200)
        check(pg.evaluate(PANES)['one'] == '2d', '3D minimized: 2D fills')
        M = box(pg, '#main')
        drag(pg, '#left .pipbar .pipgrip', (M['x'] + M['w'] - 10, M['y'] + M['h'] / 2))
        L = pg.evaluate(PANES)
        check(L['b'] == '2d' and L['a'] == 'pick', '2D grip dropped on the right edge: 2D fills the right half, the left half offers the others: %s' % L)
        pick = pg.evaluate('[...document.querySelectorAll("#pickBtns button")].map(b => b.textContent)')
        check(shown(pg, '#panePick') and pick == ['3D', 'Chat'], 'the open half names the other panes, big: %s' % pick)
        pb = box(pg, '#pickBtns button')
        check(pb and pb['w'] >= 100 and pb['h'] >= 60, 'the picker buttons are big (%s)' % pb)
        shot(pg, 'panes_desktop_picker')
        pg.click('#pickBtns [data-pane="chat"]'); pg.wait_for_timeout(200)
        L = pg.evaluate(PANES)
        check(L['a'] == 'chat' and L['b'] == '2d' and not shown(pg, '#panePick'), 'one tap on Chat: Chat fills the left half: %s' % L)
        # float a pane: drag its grip away from the edges
        drag(pg, '#chatpane .pipbar .pipgrip', (M['x'] + M['w'] / 2, M['y'] + M['h'] / 2))
        L = pg.evaluate(PANES)
        check(L['fl'].get('chat') and L['one'] == '2d', 'Chat dragged to the middle: it floats; 2D fills the space it left: %s' % L)
        c = box(pg, '#chatpane')
        check(inside(c, M) and c['w'] < M['w'], 'the floating chat stays inside the page: %s' % c)
        check(pg.evaluate('document.getElementById("chatpane").classList.contains("win")'), 'the floating pane is a window')
        # stretch it by its corner
        sz = box(pg, '#chatpane .pipsize')
        check(sz and sz['w'] > 10, 'a floating pane has its corner to stretch it')
        w0 = c['w']
        drag(pg, '#chatpane .pipsize', (sz['x'] - 80, sz['y'] - 0))
        check(box(pg, '#chatpane')['w'] > w0 + 30, 'dragging the corner makes it wider: %d -> %d' % (w0, box(pg, '#chatpane')['w']))
        # snap it back by its grip to the left edge
        drag(pg, '#chatpane .pipbar .pipgrip', (M['x'] + 8, M['y'] + M['h'] / 2))
        L = pg.evaluate(PANES)
        check(L['a'] == 'chat' and L['b'] == '2d' and not L['fl'].get('chat'), 'its grip at the left edge: Chat snaps to the left half again: %s' % L)
        # the drop hint shows during a drag
        g = box(pg, '#left .pipbar .pipgrip'); pg.mouse.move(g['x'] + 20, g['y'] + 20); pg.mouse.down()
        for i in range(1, 10): pg.mouse.move(g['x'] + 20 + (M['x'] + 6 - g['x'] - 20) * i / 9, g['y'] + 20 + 120 * i / 9); pg.wait_for_timeout(15)
        check(shown(pg, '#paneDrop'), 'dragging a grip near a side edge shows where it will snap')
        pg.mouse.up(); pg.wait_for_timeout(150)
        check(not shown(pg, '#paneDrop'), 'the hint goes when the grip is let go')
        L = pg.evaluate(PANES)
        check(L['a'] == '2d' and L['b'] == 'chat', 'the two halves swap when a pane is dropped on the other half: %s' % L)
        # a swipe across a strip
        s = box(pg, '#chatpane > .pipbar')
        pg.mouse.move(s['x'] + s['w'] * 0.75, s['y'] + 22); pg.mouse.down(); pg.mouse.move(s['x'] + s['w'] * 0.45, s['y'] + 24, steps=6); pg.mouse.up(); pg.wait_for_timeout(200)
        L = pg.evaluate(PANES)
        check(L['b'] == '3d', 'a swipe across the Chat strip: the next pane (3D) in that half: %s' % L)
        pg.keyboard.press('Escape')
        pg.mouse.click(box(pg, '#right')['x'] + 200, box(pg, '#right')['y'] + 300)
        pg.keyboard.press('q'); pg.wait_for_timeout(200)
        L = pg.evaluate(PANES)
        check(L['b'] == 'chat', 'Q: the next pane in the space in use (3D -> Chat): %s' % L)
        pg.keyboard.press('Shift+Q'); pg.wait_for_timeout(200)
        check(pg.evaluate(PANES)['b'] == '3d', 'Shift+Q: back to 3D')
        # the divider: drag it, double-tap = 50/50
        d = box(pg, '#divider')
        check(d and d['w'] >= 12, 'the line between the halves is there and grabbable: %s' % d)
        drag(pg, '#divider', (M['x'] + M['w'] * 0.3, d['y'] + d['h'] / 2))
        sp = pg.evaluate(PANES)['split']
        check(25 <= sp <= 35, 'drag the line: the halves resize (%s%%)' % sp)
        d = box(pg, '#divider'); pg.mouse.dblclick(d['x'] + d['w'] / 2, d['y'] + d['h'] / 2); pg.wait_for_timeout(150)
        check(pg.evaluate(PANES)['split'] == 50, 'double-tap the line: 50/50')
        # a small slip on the grip of a pane that fills the page (its grip is in the edge zone) does not snap it to a half (P-2, P-12)
        L1 = pg.evaluate(PANES)
        pg.evaluate("NAPKIN_DEBUG.paneLayout({one: '2d'})"); pg.wait_for_timeout(150)
        g = box(pg, '#left .pipbar .pipgrip'); gx, gy = g['x'] + g['w'] / 2, g['y'] + g['h'] / 2
        pg.mouse.move(gx, gy); pg.mouse.down(); pg.mouse.move(gx + 12, gy + 3, steps=3); pg.mouse.up(); pg.wait_for_timeout(150)
        L = pg.evaluate(PANES)
        check('pick' not in (L.get('a'), L.get('b')) and not shown(pg, '#panePick'), 'a 12 px slip on the grip of a pane that fills the page: no snap, no picker: %s' % L)
        # a floating chat at the smallest start size: Minimize and Full screen stay inside its strip (P-1)
        pg.evaluate("NAPKIN_DEBUG.paneLayout({a: '2d', b: '3d', sw: 'b'})"); pg.evaluate("NAPKIN_DEBUG.paneOp('Float', 'chat')")
        pg.evaluate("NAPKIN_DEBUG.paneBox('chat', {x: 200, y: 150, w: 240, h: 320})"); pg.wait_for_timeout(200)
        cp = box(pg, '#chatpane')
        check(cp and cp['w'] <= 250 and all(inside(box(pg, '#chatpane > .pipbar ' + s), cp) for s in ('.pipmin', '.pipbig')),
              'a floating chat %s px wide: Minimize and Full screen are inside it' % (cp and cp['w']))
        pg.evaluate('(L) => NAPKIN_DEBUG.paneLayout(L)', L1); pg.wait_for_timeout(150)
        # the layout is kept on this device, and comes back after a reload
        pg.evaluate("NAPKIN_DEBUG.paneOp('Set', 'b', 'chat')")
        pg.reload(wait_until='load')
        wait_until(pg, 'window.__napkinRoom && !document.getElementById("app").hidden', 15); pg.wait_for_timeout(300)
        L = pg.evaluate(PANES)
        check(L['a'] == '2d' and L['b'] == 'chat', 'a reload keeps the layout (this device only): %s' % L)
        check(not pg.evaluate('JSON.stringify(window.__napkinFakeStore.get("napkin/people/u_max_moves/prefs") || {}).includes("chat")'), 'the pane layout is not written to the account')
        ctx.close()

        # ---------------------------------------------------------------- the device turns
        log('6. turning: each orientation keeps its own layout; the pane in use comes to the front')
        ctx = context(br, 1280, 800, True); pg = page(ctx, 'turn')
        check(new_room(pg, 'Tess Turn'), 'in a room')
        pg.wait_for_timeout(300)
        pg.evaluate("NAPKIN_DEBUG.paneOp('Set', 'b', 'chat')")
        pg.set_viewport_size({'width': 800, 'height': 1280}); pg.wait_for_timeout(500)
        L = pg.evaluate(PANES)
        check(L['one'] and not L['a'], 'turned tall the first time: one pane fills the page: %s' % L)
        shot(pg, 'panes_tablet_tall')
        pg.click('#tab_chat') if shown(pg, '#tab_chat') else None; pg.wait_for_timeout(200)
        check(pg.evaluate(PANES)['one'] == 'chat', 'tall: a dock tab fills the page with that pane (the other goes to the dock)')
        pg.set_viewport_size({'width': 1280, 'height': 800}); pg.wait_for_timeout(500)
        L = pg.evaluate(PANES)
        check(L['a'] == '2d' and L['b'] == 'chat', 'turned wide again: the wide layout as it was: %s' % L)
        ctx.close()

        # ---------------------------------------------------------------- phone portrait: the dock and a floating pane
        log('7. phone: the dock tabs, Full screen, chat reachable')
        ctx = context(br, 390, 844, True); pg = page(ctx, 'phone')
        check(new_room(pg, 'Pip Phone'), 'in a room')
        pg.wait_for_timeout(300)
        pg.tap('#tab_chat'); pg.wait_for_timeout(250)
        check(pg.evaluate(PANES)['one'] == 'chat' and shown(pg, '#cin'), 'phone: the Chat tab fills the page with the chat, its box in reach')
        shot(pg, 'panes_phone_chat')
        pg.tap('#tab_3d'); pg.wait_for_timeout(250)
        check(pg.evaluate(PANES)['one'] == '3d' and shown(pg, '#tab_2d') and shown(pg, '#tab_chat'), 'phone: the 3D tab: 3D fills, 2D and Chat wait in the dock')
        shot(pg, 'panes_phone_3d')
        # Mark up this view with 2D in the dock: the 2D pane comes forward first, then the still is fitted to it (not to a 0 px pane)
        pg.evaluate('''() => window.__napkinFakeStore.client().ref('napkin/rooms/' + window.__napkinRoom.code).update({model: {name: 'blk', note: 'block for the still',
            parts: [{type: 'extrude', outline: [[0, 0], [40, 0], [40, 20], [0, 20]], depth: 10}]}})''')
        wait_until(pg, 'NAPKIN_DEBUG.note() === "block for the still"', 10); pg.wait_for_timeout(300)
        pg.tap('#freeze')
        ok_f = wait_until(pg, '!!(window.__napkinRoom && window.__napkinRoom.frozen)', 10); pg.wait_for_timeout(250)
        fw = pg.evaluate('(() => { const f = window.__napkinRoom.frozen, v = NAPKIN_DEBUG.view(); return {drawn: Math.round(v.s * f.w), pad: document.getElementById("pad").clientWidth}; })()') if ok_f else {}
        check(ok_f and where(pg, '2d') != 'd' and fw['drawn'] >= fw['pad'] * 0.5, 'phone, 2D in the dock: Mark up this view brings 2D forward and the still fills it (%s)' % fw)
        mclick_ok = pg.evaluate('!!document.getElementById("unfreeze")')
        if ok_f and mclick_ok: pg.evaluate('window.__napkinRoom.unfreeze()'); pg.wait_for_timeout(200)
        if where(pg, '2d') != 'one': pg.tap('#tab_2d'); pg.wait_for_timeout(250)
        check(pg.evaluate(PANES)['one'] == '2d', 'phone: back to 2D')
        ctx.close()

        # ---------------------------------------------------------------- N-108 most-used strip
        log('8. the most-used strip: copies of the tools used most, taken when the 2D pane opens')
        ctx = context(br, 1600, 900); pg = page(ctx, 'mu')
        check(new_room(pg, 'Uma Used'), 'in a room')
        pg.wait_for_timeout(300)
        check(pg.evaluate('document.querySelectorAll("#pens [data-mu]").length') == 0, 'a new person has no most-used strip yet')
        for i in range(4):
            pg.click('#pens [data-t="shCircle"]'); pg.wait_for_timeout(40); pg.keyboard.press('Escape')
            pg.click('#pens [data-t="dim"]'); pg.wait_for_timeout(40); pg.keyboard.press('Escape')
        check(pg.evaluate('document.querySelectorAll("#pens [data-mu]").length') == 0, 'the strip does not change while the 2D pane is in use (nothing jumps under the finger)')
        use = pg.evaluate('JSON.parse(localStorage.getItem("napkin_use") || "{}")')
        check(use.get('2d', {}).get('shCircle', 0) >= 3 and use.get('2d', {}).get('dim', 0) >= 3, 'uses are counted on this device: %s' % use.get('2d'))
        pg.click('#left .pipbar .pipmin'); pg.wait_for_timeout(150); pg.click('#tab_2d'); pg.wait_for_timeout(250)
        mu = pg.evaluate('[...document.querySelectorAll("#pens [data-mu]")].map(b => b.dataset.mu)')
        check(set(mu) == {'shCircle', 'dim'}, 'the 2D pane opened again: the strip shows the 2 tools used most: %s' % mu)
        order = pg.evaluate('[...document.querySelectorAll("#pens > *")].filter(b => !b.hidden).map(b => b.dataset.mu ? "mu:" + b.dataset.mu : b.dataset.t ? "t:" + b.dataset.t : b.id)')
        check(order[:5] == ['undo', 'redo', 'fit', 'mu:' + mu[0], 'mu:' + mu[1]], 'the strip sits right after the fixed Undo, Redo, Reset view: %s' % order[:6])
        check(pg.evaluate('document.querySelectorAll("#pens [data-t=shCircle]").length') == 1, 'the tool keeps its own slot too (the strip holds a copy)')
        pg.click('#pens [data-mu="%s"]' % mu[0]); pg.wait_for_timeout(80)
        check(pg.evaluate('NAPKIN_DEBUG.tool()') == mu[0], 'a strip button picks its tool (%s)' % mu[0])
        check(pg.evaluate('(t) => document.querySelector("#pens [data-mu=" + t + "]").classList.contains("go") && document.querySelector("#pens [data-t=" + t + "]").classList.contains("go")', mu[0]), 'both the copy and the tool light up')
        pg.keyboard.press('Escape')
        shot(pg, 'panes_desktop_mostused')
        # Reset view (2D): the whole drawing in view
        pg.evaluate('%s.addStroke([[2000, 2000], [2300, 2400], [2600, 2300]], "k")' % R); pg.wait_for_timeout(100)
        pg.click('#fit'); pg.wait_for_timeout(150)
        check(pg.evaluate('(() => { const v = NAPKIN_DEBUG.view ? NAPKIN_DEBUG.view() : null; return !v || v.s !== 1 || v.x !== 0; })()'), 'Reset view in 2D fits the drawing')
        # Clear: press and hold in the 2D menu; a tap does nothing
        pg.click('#left .pipbar .pname'); pg.wait_for_timeout(100)
        n0 = pg.evaluate('%s.strokeList().length' % R)
        pg.click('#clear'); pg.wait_for_timeout(300)
        check(pg.evaluate('%s.strokeList().length' % R) == n0 and n0 > 0, 'a tap on Clear does nothing (%d lines stay)' % n0)
        check('Hold Clear' in pg.evaluate('document.getElementById("status").textContent'), 'a tap says to hold it')
        b = box(pg, '#clear'); pg.mouse.move(b['x'] + 20, b['y'] + 10); pg.mouse.down(); pg.wait_for_timeout(1150); pg.mouse.up(); pg.wait_for_timeout(300)
        check(wait_until(pg, '%s.strokeList().length === 0' % R, 3), 'holding Clear clears the sketch, no question')
        check(pg.evaluate('document.getElementById("menu2d").hidden'), 'the 2D menu closes after Clear')
        # Start over asks with buttons that name the outcome
        pg.click('#moreBtn'); pg.click('#startOver'); pg.wait_for_timeout(100)
        check(pg.evaluate('document.getElementById("cyes").textContent') == 'Start over' and pg.evaluate('document.getElementById("cno").textContent') == 'Keep it', 'Start over asks: "Start over" / "Keep it"')
        check('chat' in pg.evaluate('document.getElementById("cmsg").textContent'), 'it says what goes')
        pg.click('#cno')
        ctx.close()

        # ---------------------------------------------------------------- kid room: the fixed layout
        log('9. kid room: 2D on the left, Chat on the right, fixed; no strips, no dock, no 3D tools')
        ctx = context(br, 1280, 800, True); pg = page(ctx, 'kid')
        check(new_room(pg, 'Kim Kid', BASE + 'index.html?fake=1&from=town&back=design'), 'kid room open')
        pg.wait_for_timeout(400)
        for sel in ('#left > .pipbar', '#right > .pipbar', '#chatpane > .pipbar', '#tab_3d', '#tab_2d', '#tab_chat', '#panePick', '#tb3d', '#tb3dMini', '#fit', '#moreBtn'):
            check(not shown(pg, sel), 'kid: hidden %s' % sel)
        for sel in ('#undo', '#redo', '#clearHold', '#chat', '#pad'):
            check(shown(pg, sel), 'kid: shown %s' % sel)
        L, C = box(pg, '#left'), box(pg, '#chat')
        check(L['x'] + L['w'] <= C['x'] + 2, 'kid: drawing on the left, chat on the right (%s / %s)' % (L, C))
        tools = pg.evaluate('[...document.querySelectorAll("#pens [data-t]")].map(b => b.dataset.t)')
        check(tools == ['black', 'shLine', 'shRect', 'shCircle', 'polygon', 'erase'] and pg.evaluate('document.querySelectorAll("#pens [data-mu]").length') == 0, 'kid: her 6 tools, no most-used strip: %s' % tools)
        shot(pg, 'panes_kid_tablet')
        ctx.close()

        # ---------------------------------------------------------------- the independent check's fixes, by finger (12/30)
        log('10. by finger: a full pane pushed to an edge, news in a new room, Mark up from a floating 2D, the folded toolbox, the picker close')
        def fingers(pg, ctx):
            cdp = ctx.new_cdp_session(pg)
            # r: the finger's contact radius in px (0 = a point); a real finger is about 22 px wide, and the browser may move its press
            # to the nearest thing it thinks takes taps (touch adjustment), so the grip tests use r=11
            T = lambda kind, q, r=0: cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [dict({'x': x, 'y': y, 'id': 0}, **({'radiusX': r, 'radiusY': r} if r else {})) for x, y in q]})
            def fdrag(x0, y0, x1, y1, steps=10, r=0):
                T('touchStart', [(x0, y0)], r)
                for i in range(1, steps + 1): T('touchMove', [(x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps)], r); pg.wait_for_timeout(16)
                T('touchEnd', []); pg.wait_for_timeout(250)
            def ftap(x, y, r=0):
                T('touchStart', [(x, y)], r); pg.wait_for_timeout(30); T('touchEnd', [])
            fdrag.tap = ftap
            return fdrag
        SAY = "([c, t]) => window.__napkinFakeStore.client().ref('napkin/rooms/' + c).update({['chat/c' + Date.now() + 'q']: {who: 'Claude', text: t, at: Date.now()}})"
        MODEL = "(c) => window.__napkinFakeStore.client().ref('napkin/rooms/' + c).update({model: {name: 'blk', note: 'block to mark up', parts: [{type: 'extrude', outline: [[0, 0], [40, 0], [40, 20], [0, 20]], depth: 10}]}})"
        SWDOTS = 'document.querySelectorAll(".pswitch [data-pane=\'chat\'].new").length'
        # Must-1: tablet flat, one pane fills; its grip pushed straight to the left edge snaps it to the left half; the picker's close puts it back
        ctx = context(br, 1280, 800, True); pg = page(ctx, 'f_flat'); fdrag = fingers(pg, ctx)
        check(new_room(pg, 'Fay Finger'), 'in a room (tablet flat, touch)')
        pg.evaluate("NAPKIN_DEBUG.paneLayout({one: '2d'})"); pg.wait_for_timeout(200)
        g, M = box(pg, '#left > .pipbar .pipgrip'), box(pg, '#main'); gx, gy = g['x'] + g['w'] / 2, g['y'] + g['h'] / 2
        fdrag(gx, gy, gx + 12, gy + 2, 4); L = pg.evaluate(PANES)
        check('pick' not in (L.get('a'), L.get('b')), 'finger: a 12 px slip to the right on the grip of a full pane does not snap: %s' % L)
        pg.evaluate("NAPKIN_DEBUG.paneLayout({one: '2d'})"); pg.wait_for_timeout(200)
        fdrag(gx, gy, gx - 12, gy + 2, 4); L = pg.evaluate(PANES)
        check('pick' not in (L.get('a'), L.get('b')), 'finger: a 12 px slip toward the near (left) edge does not snap either (the grip middle is %d px from it): %s' % (gx - M['x'], L))
        pg.evaluate("NAPKIN_DEBUG.paneLayout({one: '2d'})"); pg.wait_for_timeout(200)
        fdrag(gx, gy, M['x'] + 2, gy); L = pg.evaluate(PANES)
        check(L.get('a') == '2d' and L.get('b') == 'pick' and shown(pg, '#panePick'), 'finger: a full pane pushed straight to the left edge takes the left half, the picker in the other: %s' % L)
        pg.tap('#pickClose'); pg.wait_for_timeout(250); L = pg.evaluate(PANES)
        check(L.get('one') == '2d' and not shown(pg, '#panePick'), 'finger: the picker close (x) puts the full pane back: %s' % L)
        # the whole 44 px grip takes a finger's press (check New-1: its right third went to the "2D" name button beside it): a 22 px
        # wide finger pressed at 4, 22 and 40 px across the dots and pushed to the left edge snaps the pane to the left half each time
        for off in (4, 22, 40):
            pg.evaluate("NAPKIN_DEBUG.paneLayout({one: '2d'})"); pg.wait_for_timeout(200)
            g = box(pg, '#left > .pipbar .pipgrip'); gy2 = g['y'] + g['h'] / 2
            fdrag(g['x'] + off, gy2, M['x'] + 1, gy2, r=11); L = pg.evaluate(PANES)
            check(L.get('a') == '2d' and L.get('b') == 'pick', 'finger (22 px wide): pressed %d px across the grip dots (%d px wide, %d px from the edge) and pushed to the left edge, the pane takes the left half: %s' % (off, g['w'], g['x'] - M['x'], L))
        # a floating 2D window: a finger on it says how to draw
        pg.evaluate("NAPKIN_DEBUG.paneLayout({one: '3d', fl: {'2d': true}})"); pg.wait_for_timeout(250)
        lb = box(pg, '#left'); pg.tap('#pad', position={'x': lb['w'] / 2, 'y': lb['h'] / 2}); pg.wait_for_timeout(150)
        check('for looking' in pg.evaluate('NAPKIN_DEBUG.status()'), 'finger: a tap on a floating 2D window says how to draw there: "%s"' % pg.evaluate('NAPKIN_DEBUG.status()'))
        # Must-3: Mark up this view with 2D floating: 2D takes a real space, a finger marks the still; Full screen fits the still again
        code = pg.evaluate('window.__napkinRoom.code')
        pg.evaluate(MODEL, code); wait_until(pg, 'NAPKIN_DEBUG.note() === "block to mark up"', 10); pg.wait_for_timeout(300)
        pg.tap('#freeze'); ok_f = wait_until(pg, '!!window.__napkinRoom.frozen', 10); pg.wait_for_timeout(300)
        check(ok_f and where(pg, '2d') not in ('f', 'd'), 'finger: Mark up this view with 2D floating brings 2D into a real space (2D %s)' % where(pg, '2d'))
        lb = box(pg, '#left'); cx, cy = lb['x'] + lb['w'] * 0.4, lb['y'] + lb['h'] * 0.5
        fdrag(cx, cy, cx + 90, cy + 40)
        check(pg.evaluate('window.__napkinRoom.strokeList("f").length') == 1, 'finger: a line drawn on the still is a mark on it')
        pg.tap('#left > .pipbar .pipbig'); pg.wait_for_timeout(300)
        fw = pg.evaluate('(() => { const f = window.__napkinRoom.frozen, v = NAPKIN_DEBUG.view(); return {drawn: Math.round(v.s * f.w), pad: document.getElementById("pad").clientWidth}; })()')
        check(fw['drawn'] >= fw['pad'] * 0.6, 'finger: Full screen fits the still to the bigger pane, no Reset view needed (%s)' % fw)
        pg.evaluate('window.__napkinRoom.unfreeze()'); pg.wait_for_timeout(200)
        # Must-4: the folded toolbox at its starting spot opens with one finger tap and stays open; the tool and the use counts are unchanged
        pg.evaluate("NAPKIN_DEBUG.paneLayout({a: '2d', b: '3d', sw: 'b'})"); pg.wait_for_timeout(250)
        t0, u0 = pg.evaluate('NAPKIN_DEBUG.tool()'), pg.evaluate('localStorage.getItem("napkin_use")')
        pg.tap('#tbxMin'); folded = wait_until(pg, 'document.getElementById("tbx").hidden && !document.getElementById("tbxMini").hidden', 3)
        pg.tap('#tbxMini'); pg.wait_for_timeout(800)
        check(folded and not pg.evaluate('document.getElementById("tbx").hidden') and pg.evaluate('document.getElementById("tbxMini").hidden'), 'finger: fold, then one tap on the folded button opens the toolbox and it stays open')
        check(pg.evaluate('NAPKIN_DEBUG.tool()') == t0 and pg.evaluate('localStorage.getItem("napkin_use")') == u0, 'finger: that tap picks no tool and counts nothing (tool %s)' % pg.evaluate('NAPKIN_DEBUG.tool()'))
        # Must-4 at a moved spot: find a spot (edges, then floating) where the opened toolbox has a tool under the folded button's
        # middle (probed by keyboard, which needs no swallow), then tap it there by finger: it opens, and picks and counts nothing
        L2 = box(pg, '#left'); cx2, cy2 = L2['x'] + L2['w'] / 2, L2['y'] + L2['h'] / 2
        UNDER = '([x, y]) => { const e = document.elementFromPoint(x, y), b = e && e.closest("#tbx [data-t]"); return b ? "tool " + b.dataset.t : (e ? e.id || e.className || e.tagName : "nothing"); }'
        OPENK = 'document.getElementById("tbxMini").dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true}))'
        FOLD = 'document.getElementById("tbx").hidden && !document.getElementById("tbxMini").hidden'
        t0 = pg.evaluate('NAPKIN_DEBUG.tool()'); spot = None; tried = []
        for nm, tx, ty in (('on the left edge', L2['x'] + 4, cy2), ('on the top edge', cx2, L2['y'] + 3), ('on the bottom edge', cx2, L2['y'] + L2['h'] - 3), ('floating', L2['x'] + L2['w'] * 0.45, L2['y'] + L2['h'] * 0.4), ('floating low', L2['x'] + L2['w'] * 0.3, L2['y'] + L2['h'] * 0.6)):
            gb = box(pg, '#tbxGrip'); fdrag(gb['x'] + gb['w'] / 2, gb['y'] + gb['h'] / 2, tx, ty)
            pg.evaluate('document.getElementById("tbxMin").click()'); wait_until(pg, FOLD, 3)
            mb = box(pg, '#tbxMini'); mx, my = mb['x'] + mb['w'] / 2, mb['y'] + mb['h'] / 2
            pg.evaluate(OPENK); pg.wait_for_timeout(300); under = pg.evaluate(UNDER, [mx, my]); tried.append('%s: %s' % (nm, under))
            if under.startswith('tool ') and under != 'tool ' + str(t0): spot = nm; break
        u0 = pg.evaluate('localStorage.getItem("napkin_use")')
        if spot:
            pg.evaluate('document.getElementById("tbxMin").click()'); folded = wait_until(pg, FOLD, 3)
            pg.tap('#tbxMini'); pg.wait_for_timeout(800); t1, u1 = pg.evaluate('NAPKIN_DEBUG.tool()'), pg.evaluate('localStorage.getItem("napkin_use")')
            check(folded and not pg.evaluate('document.getElementById("tbx").hidden') and t1 == t0 and u1 == u0,
                  'finger, toolbox %s: one tap on the folded button opens it, and the %s under the finger is not picked or counted (tool %s -> %s)' % (spot, under, t0, t1))
        else:
            check(False, 'finger, toolbox moved: no spot found with a tool under the folded button (%s)' % '; '.join(tried))
        # Bug-9: a news dot on the 2-way switch goes when Chat comes back by its tab
        pg.wait_for_timeout(1600); pg.evaluate(SAY, [code, 'Which side should the hole go on?']); pg.wait_for_timeout(250)
        dot = pg.evaluate(SWDOTS)
        pg.tap('#tab_chat'); pg.wait_for_timeout(300)
        check(dot >= 1 and pg.evaluate(SWDOTS) == 0 and where(pg, 'chat') != 'd', 'finger: the news dot on the switch (%d) goes when Chat comes back by its tab' % dot)
        ctx.close()
        # Must-1 upright: one pane fills; its grip pushed straight to the top edge takes the top half
        ctx = context(br, 800, 1280, True); pg = page(ctx, 'f_tall'); fdrag = fingers(pg, ctx)
        check(new_room(pg, 'Tad Tall'), 'in a room (tablet upright, touch)')
        pg.evaluate("NAPKIN_DEBUG.paneLayout({one: '2d'})"); pg.wait_for_timeout(200)
        g, M = box(pg, '#left > .pipbar .pipgrip'), box(pg, '#main'); gx, gy = g['x'] + g['w'] / 2, g['y'] + g['h'] / 2
        fdrag(gx, gy, gx, M['y'] + 2); L = pg.evaluate(PANES)
        check(L.get('a') == '2d' and L.get('b') == 'pick', 'finger, upright: a full pane pushed straight to the top edge takes the top half: %s' % L)
        pg.evaluate("NAPKIN_DEBUG.paneLayout({one: '2d'})"); pg.wait_for_timeout(200)
        g = box(pg, '#left > .pipbar .pipgrip'); gx, gy = g['x'] + g['w'] / 2, g['y'] + g['h'] / 2
        fdrag(gx, gy, gx + 2, gy - 12, 4); L = pg.evaluate(PANES)
        check('pick' not in (L.get('a'), L.get('b')), 'finger, upright: a 12 px slip toward the top edge does not snap (the grip middle is %d px from it): %s' % (gy - M['y'], L))
        ctx.close()
        # Must-2: phone, a new drawing, Chat in the dock: Claude's line gives the Chat tab a dot and its words in the status line
        ctx = context(br, 390, 844, True); pg = page(ctx, 'f_phone')
        check(new_room(pg, 'Pia Phone'), 'in a room (phone, touch)')
        pg.wait_for_timeout(1800)
        check(where(pg, 'chat') == 'd', 'phone: Chat starts in the dock')
        pg.evaluate(SAY, [pg.evaluate('window.__napkinRoom.code'), 'Should the slot be 6 mm or 8 mm wide?']); pg.wait_for_timeout(300)
        st = pg.evaluate('NAPKIN_DEBUG.status()')
        check(pg.evaluate('document.getElementById("tab_chat").classList.contains("new")') and 'Claude in Chat' in st and '6 mm' in st, 'phone, new drawing: the Chat tab gets a dot and the status line shows the words from Claude: "%s"' % st)
        ctx.close()
        # check New-4: the line between the halves by finger at all 3 touch sizes (upright and on the phone the press went to the 3D
        # strip under it): a 22 px wide finger drags it, and a double-tap puts it back in the middle
        for nm, w, h in (('tablet flat', 1280, 800), ('tablet upright', 800, 1280), ('phone', 390, 844)):
            ctx = context(br, w, h, True); pg = page(ctx, 'f_div_%d' % w); fdrag = fingers(pg, ctx)
            check(new_room(pg, 'Dee Divider'), 'in a room (%s, touch)' % nm)
            pg.evaluate("NAPKIN_DEBUG.paneLayout({a: '2d', b: '3d', sw: 'b', split: 50})"); pg.wait_for_timeout(300)
            d, M = box(pg, '#divider'), box(pg, '#main'); dx, dy = d['x'] + d['w'] / 2, d['y'] + d['h'] / 2; up = h > w
            fdrag(dx, dy, dx if up else M['x'] + M['w'] * 0.3, M['y'] + M['h'] * 0.3 if up else dy, r=11)
            sp = pg.evaluate(PANES)['split']
            check(25 <= sp <= 35, 'finger (22 px wide), %s: dragging the line between the halves resizes them (%s%%; line %s)' % (nm, sp, d))
            pg.evaluate("NAPKIN_DEBUG.paneLayout({a: '2d', b: '3d', sw: 'b', split: 30})"); pg.wait_for_timeout(300); sp0 = pg.evaluate(PANES)['split']
            d = box(pg, '#divider'); dx, dy = d['x'] + d['w'] / 2, d['y'] + d['h'] / 2
            fdrag.tap(dx, dy, 11); pg.wait_for_timeout(120); fdrag.tap(dx, dy, 11); pg.wait_for_timeout(250)
            sp = pg.evaluate(PANES)['split']
            check(sp0 == 30 and sp == 50, 'finger, %s: a double-tap on the line at %s%% puts it back in the middle (%s%%)' % (nm, sp0, sp))
            ctx.close()

        br.close()
finally:
    srv.terminate()

check(not errors, 'no page errors: %s' % errors[:3])
check(not LIVE_HITS, 'no request reached the real database: %d' % len(LIVE_HITS))
log('')
log('%d PASS, %d FAIL' % (passes[0], len(fails)))
for f in fails: log('  failed: ' + f)
log('ALL PASSED' if not fails else 'SOME FAILED')
log('DONE')
sys.exit(1 if fails else 0)
