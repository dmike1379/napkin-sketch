"""Napkin Sketch - browser check of the page, served locally, with the in-memory test database (?fake=1).
A second device is simulated inside the same page (a second client on the same fake database).
Also: start screen on a phone, layout (divider, picture in picture), offline service worker. Every request to the real
database is stopped and counted (must be 0): the checks never touch the live rooms.
Prints PASS/FAIL lines and DONE.   Run from v2:  python checks/page_check.py"""
import json, os, subprocess, sys, time
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
def free_port():
    import socket
    with socket.socket() as k:
        k.bind(('127.0.0.1', 0)); return k.getsockname()[1]
PORT = free_port()      # never a fixed one: another job's server may be on it
BASE = 'http://127.0.0.1:%d/' % PORT
problems, fails, passes = [], [], [0]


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
        page.wait_for_timeout(150)
    return False


LIVE_HITS = []
CLASSIC = '''try { if (!localStorage.getItem('napkin_panes')) {
  const W = innerWidth, H = innerHeight - (innerWidth < 700 ? 96 : 56), tall = innerHeight > innerWidth, L = { a: '2d', b: '3d', sw: 'b', split: 50, fl: { chat: true } };
  const chat = tall ? { x: 8, y: Math.round(H * 0.74), w: W - 16, h: Math.round(H * 0.25), e: 'r', at: 0.7 } : { x: Math.round(W * 0.74), y: Math.round(H * 0.6), w: W - Math.round(W * 0.74) - 8, h: Math.round(H * 0.33), e: 'l', at: 0.7 };   // low in the 3D half's right corner, clear of the note
  localStorage.setItem('napkin_panes', JSON.stringify({ land: L, port: L, box: { land: tall ? {} : { chat }, port: tall ? { chat } : {} } })); } } catch (e) {}'''
def no_live_db(ctx):
    # these checks were written for the split view: 2D | 3D with the chat at the bottom of the 3D side. N-107 (panes) gives that
    # as 2D and 3D in halves (side by side, or 2D over 3D on a tall screen) with the Chat pane floating low over the 3D half.
    # The panes themselves have checks/panes_check.py.
    ctx.add_init_script("try { if (window.SpeechSynthesis) SpeechSynthesis.prototype.speak = function (u) { setTimeout(() => { u.onend && u.onend(); }, 5); }; } catch (e) {}")   # silent: nothing may speak through the PC speakers
    ctx.add_init_script(CLASSIC)
    # the checks never talk to the real database: any request to it is stopped and counted
    import re as _re
    ctx.route(_re.compile(r'firebaseio\.com|firebasedatabase\.app'), lambda route: (LIVE_HITS.append(route.request.url[:80]), route.abort()))
    return ctx


def overlap(a, b):
    return a and b and a['x'] < b['x'] + b['width'] - 1 and b['x'] < a['x'] + a['width'] - 1 and a['y'] < b['y'] + b['height'] - 1 and b['y'] < a['y'] + a['height'] - 1


def watch(pg, tag):
    pg.on('console', lambda m: problems.append('%s console.%s: %s' % (tag, m.type, m.text[:300])) if m.type in ('error', 'warning') else None)
    pg.on('pageerror', lambda e: problems.append('%s PAGEERROR: %s' % (tag, str(e)[:300])))


def shot(pg, name):
    try:
        os.makedirs(os.path.join(HERE, 'shots'), exist_ok=True)
        pg.screenshot(path=os.path.join(HERE, 'shots', name + '.png'))
    except Exception as e:
        log('  (screenshot %s skipped: %s)' % (name, str(e).splitlines()[0][:80]))


def pad_xy(pg, fx, fy):
    b = pg.locator('#pad').bounding_box()
    return b['x'] + b['width'] * fx, b['y'] + b['height'] * fy


def draw_loop(pg, cx, cy, r, n=40):
    import math
    x0, y0 = pad_xy(pg, cx, cy)
    b = pg.locator('#pad').bounding_box(); rp = r * min(b['width'], b['height'])
    pg.mouse.move(x0 + rp, y0); pg.mouse.down()
    for i in range(1, n + 1):
        a = i / n * 2 * math.pi
        pg.mouse.move(x0 + rp * math.cos(a), y0 + rp * math.sin(a))
    pg.mouse.up()


# rows / ids: the bar's buttons (the status line inside the bar is left out); rowsAll counts it too;
# head = from the top of the page to the top of the panes (bar + anything else above them)
BAR_JS = '''() => { const b = document.getElementById('bar'), st = document.getElementById('status');
  const all = [...b.children].filter(e => getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().width > 0), vis = all.filter(e => e !== st);
  const nrows = els => { const cy = els.map(e => { const r = e.getBoundingClientRect(); return (r.top + r.bottom) / 2; }).sort((a, c) => a - c);
    let n = cy.length ? 1 : 0; for (let i = 1; i < cy.length; i++) if (cy[i] - cy[i - 1] > 12) n++; return n; };
  const rs = vis.map(e => e.getBoundingClientRect()), m = document.getElementById('main').getBoundingClientRect(), sr = st.getBoundingClientRect();
  return { sw: b.scrollWidth, cw: b.clientWidth, right: Math.max(...rs.map(r => r.right)), left: Math.min(...rs.map(r => r.left)),
           iw: innerWidth, ih: innerHeight, rows: nrows(vis), rowsAll: nrows(all), h: Math.round(b.getBoundingClientRect().height), mainH: Math.round(m.height), mainB: m.bottom,
           head: Math.round(m.top - document.getElementById('app').getBoundingClientRect().top), statusIn: st.parentElement === b, statusW: Math.round(sr.width),
           minBtn: Math.round(Math.min(...vis.filter(e => e.tagName === 'BUTTON').map(e => e.getBoundingClientRect().height))),
           ids: vis.flatMap(e => e.id === 'goWrap' ? [...e.children].filter(c => getComputedStyle(c).display !== 'none' && c.getBoundingClientRect().width > 0).map(c => c.id || c.className) : [e.id || e.className]) }; }'''   # Make it 3D and its thickness share one pill (N-107)


def header_check(pg, tag, max_head, min_status=120, min_btn=40):
    """the header (the bar with the status line in it) is one row and no taller than max_head px"""
    b = bar_fits(pg, tag)
    check(b['statusIn'] and b['rowsAll'] == 1 and b['head'] <= max_head and b['head'] == b['h'],
          '%s: bar, buttons and status line in ONE row, nothing else above the panes (header %d px, max %d)' % (tag, b['head'], max_head))
    check(b['statusW'] >= min_status and b['minBtn'] >= min_btn, '%s: status gets %d px of the row, buttons %d px tall' % (tag, b['statusW'], b['minBtn']))
    return b
VIEWER = ['roomChip', 'penChip', 'reqPen', 'fileBtn', 'moreBtn']
HOLDER_ONLY = ['thick', 'go']   # the sketch tools live in the toolbox now; Mark up this view in the 3D toolbar (N-107)


def bar_fits(pg, tag):
    b = pg.evaluate(BAR_JS)
    check(b['sw'] <= b['cw'] + 1 and b['right'] <= b['iw'] + 0.5 and b['left'] >= -0.5,
          '%s: toolbar wraps, nothing off the side (bar %d/%d px, right edge %d of %d)' % (tag, b['sw'], b['cw'], b['right'], b['iw']))
    check(b['mainB'] <= b['ih'] + 1 and b['mainH'] > 150 and pg.evaluate('document.documentElement.scrollHeight <= innerHeight + 1'),
          '%s: panes resize to fit below the bar (%d rows, bar %d px, panes %d px)' % (tag, b['rows'], b['h'], b['mainH']))
    return b


def wxy(pg, x, y):
    s = pg.evaluate('NAPKIN_DEBUG.toScreen(%f, %f)' % (x, y))
    return s['x'], s['y']


def clear_way(pg, *pts):
    """The toolbox covers part of a small sketch: when a spot is under it, fold it to its button first (what a person does)."""
    if any(pg.evaluate('([x, y]) => { const e = document.elementFromPoint(x, y); return !!(e && e.closest("#tbx")); }', list(wxy(pg, *q))) for q in pts): pg.click('#tbxMin'); return True


def unfold(pg):
    if pg.evaluate('(() => { const e = document.getElementById("tbxMini"); return !!e && !!e.offsetWidth; })()'): pg.click('#tbxMini')


def wdrag(pg, a, b, steps=10):
    f = clear_way(pg, a, b); x0, y0 = wxy(pg, *a); x1, y1 = wxy(pg, *b)
    pg.mouse.move(x0, y0); pg.mouse.down(); pg.mouse.move(x1, y1, steps=steps); pg.mouse.up()
    if f: unfold(pg)


def wtap(pg, x, y):
    f = clear_way(pg, (x, y)); pg.mouse.click(*wxy(pg, x, y))
    if f: unfold(pg)


def wpoly(pg, pts, n=12):
    f = clear_way(pg, *pts); x, y = wxy(pg, *pts[0]); pg.mouse.move(x, y); pg.mouse.down()
    for a, b in zip(pts, pts[1:]):
        for i in range(1, n + 1):
            pg.mouse.move(*wxy(pg, a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n))
    pg.mouse.up()
    if f: unfold(pg)


SWITCH_JS = '''() => { const s = document.querySelector('#kpad .kswitch').getBoundingClientRect(), k = document.getElementById('kpad').getBoundingClientRect();
  return {x: s.x, y: s.y, w: s.width, h: s.height, dr: k.right - s.right, db: k.bottom - s.bottom, t: document.querySelector('#kpad .kswitch').textContent}; }'''
BLUE_JS = '''(src) => new Promise(ok => { const im = new Image(); im.onload = () => { const c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
  const x = c.getContext('2d', {willReadFrequently: true}); x.drawImage(im, 0, 0); const d = x.getImageData(0, 0, c.width, c.height).data; let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] < 60 && d[i + 1] > 80 && d[i + 1] < 140 && d[i + 2] > 220) n++; ok(n); }; im.src = src; })'''


def pen(pg):
    """Back to drawing: tap the pencil of the current color (N-67: the pencils are the Draw button)."""
    pg.click('#red' if pg.evaluate('NAPKIN_DEBUG.color()') == 'r' else '#black')


M2D, M3D = '#left > .pipbar .pname', '#right > .pipbar .pname'      # N-107: each pane's name opens its menu
MENU_OF = {'fs': '#moreBtn', 'stl': '#fileBtn', 'photo': '#fileBtn', 'open': '#fileBtn', 'paste': '#fileBtn', 'startOver': '#moreBtn', 'leave': '#moreBtn',
           'histBtn2': '#moreBtn', 'watchBtn': '#moreBtn', 'setScale': M2D, 'removeBg': M2D, 'unit': M2D, 'layersBtn': M2D, 'snapsBtn': M2D,
           'unfreeze': M2D, 'clear': M2D, 'edgesBtn': M3D, 'bringBack': M3D}


def mclick(pg, sel, tap=False):
    """Click an item in one of the menus (File, Room, the 2D and 3D pane menus): open its menu first (N-67, N-107).
    #fit: the old Reset zoom (scale 1 at the origin; N-107's Reset view fits the drawing, so the checks set the view).
    #clear: press and hold it (N-107: no question; Undo brings it back)."""
    if sel == '#fit':
        pg.evaluate('NAPKIN_DEBUG.setView(1, 0, 0)'); return
    btn = MENU_OF.get(sel.lstrip('#'))
    if btn and pg.evaluate('document.querySelector(%s).closest(".menu").hidden' % json.dumps(sel)):
        (pg.tap if tap else pg.click)(btn)
    if sel == '#clear':
        b = pg.locator('#clear').bounding_box(); pg.mouse.move(b['x'] + 20, b['y'] + b['height'] / 2); pg.mouse.down(); pg.wait_for_timeout(1100); pg.mouse.up(); pg.wait_for_timeout(200)
        return
    (pg.tap if tap else pg.click)(sel)


def google(pg, name):
    """Which "Google account" the test sign-in picks."""
    key = name.lower().replace(' ', '_')
    pg.evaluate('(u) => { window.__napkinFakeGoogle = u; }', {'uid': 'u_' + key, 'email': key.replace('_', '.') + '@example.com', 'name': name})


def sign_in(pg, name, t=10):
    """Sign in (the test stand-in for Google); the signed-in start page shows."""
    wait_until(pg, '!document.getElementById("gBtn").disabled', t)
    google(pg, name); pg.click('#gBtn')
    return wait_until(pg, '!document.getElementById("home").hidden', t)


def new_room(pg, name):
    """Sign in, then Start new drawing; True once the sketch screen is up."""
    if pg.evaluate('document.getElementById("home").hidden'): sign_in(pg, name)
    pg.click('#newBtn')
    return wait_until(pg, 'window.__napkinRoom && !document.getElementById("app").hidden', 15)


def bar_ids(b):
    return ['thick' if i == 'thick' else i for i in b['ids']]


def make_fixtures():
    """Test files made at run time: a small PNG, a big noisy (photo-like) PNG, a 1-page and a 2-page PDF."""
    import struct, tempfile, zlib
    d = tempfile.mkdtemp(prefix='napkin_bg_')
    def png(w, h, rows):
        def chunk(t, b): return struct.pack('>I', len(b)) + t + b + struct.pack('>I', zlib.crc32(t + b) & 0xffffffff)
        raw = b''.join(b'\x00' + rows(y) for y in range(h))
        return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 6)) + chunk(b'IEND', b'')
    def pdf(squares):   # one page per square x (400 x 300 pt pages, a black 100 pt square at x, y 50)
        objs = ['<< /Type /Catalog /Pages 2 0 R >>', None]
        kids = []
        for sx in squares:
            content = ('0 0 0 rg %d 50 100 100 re f' % sx).encode()
            kids.append(len(objs) + 1)
            objs.append('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] /Contents %d 0 R >>' % (len(objs) + 2))
            objs.append(b'<< /Length %d >>\nstream\n' % len(content) + content + b'\nendstream')
        objs[1] = '<< /Type /Pages /Kids [%s] /Count %d >>' % (' '.join('%d 0 R' % k for k in kids), len(kids))
        out, offs = bytearray(b'%PDF-1.4\n'), []
        for i, o in enumerate(objs, 1):
            offs.append(len(out))
            out += b'%d 0 obj\n' % i + (o if isinstance(o, bytes) else o.encode()) + b'\nendobj\n'
        x = len(out)
        out += b'xref\n0 %d\n0000000000 65535 f \n' % (len(objs) + 1) + b''.join(b'%010d 00000 n \n' % o for o in offs)
        out += b'trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n' % (len(objs) + 1, x)
        return bytes(out)
    f = {'png': os.path.join(d, 'drawing.png'), 'noise': os.path.join(d, 'photo.png'),
         'pdf1': os.path.join(d, 'one_page.pdf'), 'pdf2': os.path.join(d, 'two_pages.pdf')}
    open(f['png'], 'wb').write(png(300, 200, lambda y: (b'\x20\x40\xe0' if y < 40 else b'\xff\xff\xff') * 300))
    open(f['noise'], 'wb').write(png(2400, 1800, lambda y: os.urandom(2400 * 3)))
    open(f['pdf1'], 'wb').write(pdf([50]))
    open(f['pdf2'], 'wb').write(pdf([60, 250]))
    return f


FIX = make_fixtures()


def make_meshes():
    """A GLB (the cad_kit demo post, 5 features) and an STL (a box) to post as mesh models."""
    import base64, tempfile
    sys.path.insert(0, ROOT)
    import cad_kit
    d = tempfile.mkdtemp(prefix='napkin_mesh_')
    post = cad_kit.demo_part(); feats = cad_kit.features()
    glb = cad_kit.export_glb(post, os.path.join(d, 'post.glb'))
    cad_kit.reset_features(); cube = cad_kit.box(30, 20, 10)
    stl = cad_kit.export_stl(cube, os.path.join(d, 'cube.stl'))
    b64 = lambda f: base64.b64encode(open(f, 'rb').read()).decode()
    feats2 = json.loads(json.dumps(feats)); feats2[3]['params']['radius'] = 3; feats2[3]['detail'] = 'R3'   # "Claude rebuilt it with R3"
    return {'glb': b64(glb), 'glb_tris': post.num_tri(), 'glb_feats': feats, 'glb_feats2': feats2, 'stl': b64(stl), 'stl_tris': cube.num_tri()}


MESH = make_meshes()
srv = subprocess.Popen([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'serve.py'), str(PORT)], cwd=ROOT,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1.2)
R = 'window.__napkinRoom'
try:
    with sync_playwright() as p:
        br = p.chromium.launch(headless=True, args=['--mute-audio', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])

        log('1. start screen: an account is required (sign in to Start or Join)')
        ctx = no_live_db(br.new_context(viewport={'width': 1280, 'height': 800}))
        pg = ctx.new_page(); watch(pg, 'desk')
        dialogs = []
        pg.on('dialog', lambda d: (dialogs.append(d.message), d.accept()))
        pg.goto(BASE + 'index.html?fake=1', wait_until='load')
        check(pg.evaluate('!document.getElementById("name") && !document.getElementById("startBtn")') and wait_until(pg, '!document.getElementById("gBtn").disabled', 5) and pg.is_visible('#gBtn') and pg.is_hidden('#code') and pg.is_hidden('#noaccess')
              and pg.is_hidden('#joinBtn') and pg.is_hidden('#newBtn'), 'signed out: only Sign in; no guest name, no Start or Join')
        check(pg.text_content('#gBtn').strip() == 'Sign in with Google' and not pg.evaluate('!!document.getElementById("siPin")') and pg.is_hidden('#appHint'), 'one button, Sign in with Google; no name or PIN boxes')
        for w in (1280, 390):
            pg.set_viewport_size({'width': w, 'height': 800})
            b = pg.locator('#gBtn').bounding_box()
            check(b['x'] >= 0 and b['x'] + b['width'] <= w and b['height'] >= 44, '%d px: the button fits and is finger-sized' % w)
            shot(pg, 'signin_0_google_%d' % w)
        pg.set_viewport_size({'width': 1280, 'height': 800})
        for code, say in (('auth/popup-blocked', 'blocked the Google window'), ('auth/popup-closed-by-user', 'was closed'), ('auth/unauthorized-domain', 'not switched on'), ('auth/odd', 'Could not sign in')):
            pg.evaluate('(c) => { window.__napkinFakeAuthError = c; }', code); pg.click('#gBtn')
            check(wait_until(pg, 'document.getElementById("siMsg").textContent.includes(%s)' % json.dumps(say), 3) and pg.is_enabled('#gBtn') and pg.is_hidden('#home'), '%s: %s' % (code, pg.text_content('#siMsg')))
        pg.evaluate('window.__napkinFakeAuthError = null')
        check(sign_in(pg, 'Tester One'), 'signed in: the start page with Start new drawing and Join')
        check(pg.is_disabled('#joinBtn'), 'Join waits for a code')
        pg.fill('#code', 'ab')
        check(pg.is_disabled('#joinBtn'), 'Join stays off for a short code')
        pg.fill('#code', 'bcdf')
        check(pg.is_enabled('#joinBtn'), 'Join is on for a 4-letter code')
        pg.fill('#code', '')
        pg.click('#newBtn')
        check(wait_until(pg, R + ' && !document.getElementById("app").hidden', 15), 'room started, sketch screen shown')
        code = pg.evaluate(R + '.code')
        check(len(code) == 4 and pg.text_content('#roomChip') == 'Room ' + code, 'room code %s shown on the bar' % code)
        check(pg.text_content('#penChip') == 'Pen: you \u00b7 1 here', 'starter holds the pen (chip: %s)' % pg.text_content('#penChip'))
        check(pg.evaluate(R + '.me.name') == 'Tester One', 'the account name is the name in the room')
        check(('room=' + code) in pg.url, 'address now carries ?room=%s (reload or share)' % code)
        check(wait_until(pg, 'typeof NAPKIN_DEBUG !== "undefined"', 20), 'page script loaded (three.js from the CDN)')
        log('1b. header: one row at 1280 px, the status line inside the bar (was 130 px: 2 bar rows + a status row)')
        header_check(pg, '1280 px pen holder', 56)
        long_msg = 'Claude: round standoff, 2 deg draft, R2 fillet, M5 hole. Tap a feature or a surface to talk to me about it. ' * 2
        pg.evaluate('NAPKIN_DEBUG.setStatus(%s)' % json.dumps(long_msg))
        sr = pg.locator('#status').bounding_box()
        check(pg.evaluate('(() => { const s = document.getElementById("status"); return s.scrollWidth > s.clientWidth && getComputedStyle(s).textOverflow === "ellipsis"; })()')
              and pg.get_attribute('#status', 'title') == long_msg and pg.is_hidden('#statusPop'), 'a long status is cut with ... in the bar; the full text is its tooltip')
        pg.click('#status')
        pb_ = pg.locator('#statusPop').bounding_box()
        check(pg.is_visible('#statusPop') and pg.text_content('#statusPop') == long_msg and pb_['y'] >= sr['y'] + sr['height'] - 1 and pb_['x'] + pb_['width'] <= 1281,
              'tap the status: the whole text in a box under the bar (%dx%d)' % (pb_['width'], pb_['height']))
        pg.evaluate('NAPKIN_DEBUG.setStatus("Next message.")')
        check(pg.text_content('#statusPop') == 'Next message.', 'the open box follows a new status')
        x0, y0 = pad_xy(pg, 0.2, 0.8); pg.mouse.click(x0, y0)
        check(pg.is_hidden('#statusPop'), 'a tap anywhere else closes it')
        pg.click('#status'); pg.click('#status')
        check(pg.is_hidden('#statusPop'), 'a second tap on the status closes it')
        shot(pg, 'desk_1_room')

        log('2. a second device joins')
        pg.evaluate('''async (code) => { window.__remote = await NAPKIN.openRoom(window.__napkinFakeStore.client(),
            {mode: 'join', code, me: {id: 'dRemote', name: 'Remote Two'}, TS: NAPKIN.FAKE_TS}); }''', code)
        check(pg.evaluate('Object.keys(%s.people).length' % R) == 2, 'two names in the room')
        pg.click('#penChip')
        names = pg.locator('#plist button').all_text_contents()
        check(any('Remote Two' in n for n in names) and any('Tester One (you, has the pen)' in n for n in names), 'people list shows names: %s' % names)
        pg.click('#pclose')

        log('3. live sync: draw, type, move, erase, undo')
        x1, y1 = pad_xy(pg, 0.2, 0.3); x2, y2 = pad_xy(pg, 0.6, 0.3)
        pg.mouse.move(x1, y1); pg.mouse.down()
        for i in range(1, 21): pg.mouse.move(x1 + (x2 - x1) * i / 20, y1 + 2 * (i % 2))
        pg.mouse.up()
        check(pg.evaluate('Object.keys(window.__remote.strokes).length') == 1, 'a drawn line reaches the other device')
        sid = pg.evaluate('Object.keys(window.__remote.strokes)[0]')
        pts = pg.evaluate('window.__remote.strokes[%s].pts' % json.dumps(sid))
        check(all(float(a).is_integer() and float(b).is_integer() for a, b in pts), 'points are whole numbers (%d points)' % len(pts))
        raw = pg.evaluate('window.__napkinFakeStore.get("napkin/rooms/%s/s/" + %s).p' % (code, json.dumps(sid)))
        check(isinstance(raw, str) and len(raw) < 400, 'stored as a short text (%d characters)' % len(raw))
        pg.click('#type'); check(pg.is_visible('#keys'), 'keypad opens in Type mode')
        pg.click('#kpad button[data-k="2"]'); pg.click('#kpad button[data-k="0"]'); pg.click('#kpad button[data-k="mm"]')
        tx, ty = pad_xy(pg, 0.3, 0.6); pg.mouse.click(tx, ty)
        lab = pg.evaluate('Object.values(window.__remote.labels).map(l => l.text)')
        check(lab == ['20mm'], 'typed label reaches the other device: %s' % lab)
        pg.click('#move')
        lx0 = pg.evaluate('Object.values(window.__remote.labels)[0].x')
        pg.mouse.move(tx + 5, ty); pg.mouse.down(); pg.mouse.move(tx + 60, ty + 40, steps=6); pg.mouse.up()
        lx1 = pg.evaluate('Object.values(window.__remote.labels)[0].x')
        check(abs(lx1 - lx0 - 55) < 3, 'moved label arrives (%d -> %d)' % (lx0, lx1))
        sx0 = pg.evaluate('window.__remote.strokes[%s].pts[0][1]' % json.dumps(sid))
        mx, my = pad_xy(pg, 0.4, 0.3)
        pg.mouse.move(mx, my + 1); pg.mouse.down(); pg.mouse.move(mx, my + 81, steps=6); pg.mouse.up()
        sx1 = pg.evaluate('window.__remote.strokes[%s].pts[0][1]' % json.dumps(sid))
        check(abs(sx1 - sx0 - 80) < 3, 'moved line arrives (y %d -> %d)' % (sx0, sx1))
        pg.click('#erase'); pg.click('#erasebar button[data-ek="w"]')
        ex, ey = pad_xy(pg, 0.4, 0.3)
        pg.mouse.click(ex, ey + 81)
        check(wait_until(pg, 'Object.keys(window.__remote.strokes).length === 0', 5), 'eraser removes the line everywhere')
        # the 3 erasers: rub out, trim, whole line (1 long line crossed by 2 short ones; far from the toolbars)
        pg.evaluate("NAPKIN_DEBUG.room().clear('s')"); pen(pg)
        pg.evaluate("() => { const r = NAPKIN_DEBUG.room(); r.addStroke([[100, 200], [200, 200], [400, 200]], 'r'); r.addStroke([[200, 150], [200, 200], [200, 250]]); r.addStroke([[300, 150], [300, 200], [300, 250]]); }")
        RS = lambda: pg.evaluate('window.__remote.strokeList().map(s => [s.c, s.pts[0], s.pts[s.pts.length - 1]])')
        pg.click('#erase'); pg.click('#erasebar button[data-ek="t"]'); wtap(pg, 250, 200)
        check(wait_until(pg, 'window.__remote.strokeList().length === 4', 5) and sorted(x[1:] for x in RS() if x[0] == 'r') == [[[100, 200], [200, 200]], [[300, 200], [400, 200]]], 'Trim takes only the piece between the 2 crossing lines: %s' % RS())
        pg.click('#erasebar button[data-ek="r"]'); wdrag(pg, (350, 180), (350, 220))
        check(wait_until(pg, 'window.__remote.strokeList().length === 5', 5), 'Rub out leaves both sides of the spot: %s' % RS())
        check(all(not (342 < q[0] < 358) for x in RS() if x[0] == 'r' for q in x[1:]), 'nothing of the line is left under the eraser; the color stays red')
        shot(pg, 'desk_2a_erasers')
        n0 = len(RS())
        pg.evaluate("""() => { const c = document.getElementById('pad'), r = c.getBoundingClientRect(), ev = (t, id, x, y) => c.dispatchEvent(new PointerEvent(t, { pointerId: id, clientX: r.left + x, clientY: r.top + y, pointerType: 'touch', button: 0, bubbles: true }));
          ev('pointerdown', 71, 120, 200); ev('pointerdown', 72, 220, 260); ev('pointermove', 72, 230, 270); ev('pointerup', 72, 230, 270); ev('pointerup', 71, 120, 200); }""")
        check(len(RS()) == n0, 'a two-finger zoom with the eraser on erases nothing')
        pg.evaluate("NAPKIN_DEBUG.room().clear('s')"); pg.click('#erase'); pg.click('#erasebar button[data-ek="w"]')
        pg.click('#undo')
        check(len(RS()) == n0, 'Undo brings back what Clear took, for everyone'); pg.click('#redo'); check(len(RS()) == 0, 'Redo clears it again')
        check(pg.evaluate('Object.keys(window.__remote.labels).length') == 0, 'and the label is gone everywhere')
        pg.fill('#depth', '6'); pg.press('#depth', 'Enter'); pg.evaluate('document.getElementById("depth").dispatchEvent(new Event("change"))')
        check(pg.evaluate('window.__remote.depth') == 6, 'thickness 6 mm reaches the other device')

        log('4. Make it 3D')
        pen(pg)
        draw_loop(pg, 0.35, 0.5, 0.25)
        draw_loop(pg, 0.35, 0.5, 0.08)
        check(pg.evaluate('NAPKIN_DEBUG.working()')['text'] == 'Make it 3D', 'Make it 3D button at rest')
        # the pulse lasts 450 ms: watch for it as it starts (a slow, loaded test machine may read it later than that)
        pg.evaluate('''() => { window.__goSeen = ''; const g = document.getElementById('go'); new MutationObserver(() => { if (g.classList.contains('pressed') && !window.__goSeen) window.__goSeen = getComputedStyle(g).animationName; }).observe(g, {attributes: true, attributeFilter: ['class']}); }''')
        pg.click('#go')
        seen = pg.evaluate('window.__goSeen')
        check('gopress' in (seen or ''), 'pressing Make it 3D gives an instant pulse (%s)' % seen)
        check(wait_until(pg, 'NAPKIN_DEBUG.building() && NAPKIN_DEBUG.building().text === "Claude is building..."', 10), 'Make it 3D: "Claude is building..." shows in the 3D pane')
        pg.wait_for_timeout(500)
        wk = pg.evaluate('NAPKIN_DEBUG.working()')
        check(wk['go'] and wk['text'] == 'Building...' and wk['anim'] == 'gostripes' and not wk['pressed'], 'while building the button reads "Building..." with scrolling stripes')
        check(wk['pane'] and wk['paneAnim'] == 'shimmer', 'the 3D pane shimmers while waiting')
        shot(pg, 'desk_2a0_go_building')
        pg.emulate_media(reduced_motion='reduce')
        wk = pg.evaluate('NAPKIN_DEBUG.working()')
        check(wk['go'] and wk['text'] == 'Building...' and wk['anim'] == 'none' and wk['paneAnim'] == 'none', 'reduced motion: still says "Building...", but nothing moves')
        pg.emulate_media(reduced_motion='no-preference')
        check(pg.evaluate('NAPKIN_DEBUG.modelParts()') == 0 and pg.evaluate('NAPKIN_DEBUG.viewTag()') == '3D' and pg.is_hidden('#ftree'), 'no instant gray shape; no feature tree without a model')
        check(pg.evaluate('/^\\d+ s$/.test(NAPKIN_DEBUG.building().time)'), 'elapsed timer shown (%s)' % pg.evaluate('NAPKIN_DEBUG.building().time'))
        bb, rb0 = pg.locator('#building').bounding_box(), pg.locator('#right').bounding_box()
        check(abs(bb['x'] + bb['width'] / 2 - (rb0['x'] + rb0['width'] / 2)) < 3 and abs(bb['y'] + bb['height'] / 2 - (rb0['y'] + rb0['height'] / 2)) < 3, 'building status is centered in the 3D pane')
        check(pg.evaluate('window.__remote.wait && window.__remote.wait.n') == 1, 'the other device gets the building marker too (wait n=1)')
        shot(pg, 'desk_2a_building')
        pg.evaluate('NAPKIN_DEBUG.skew(65000)')
        check(pg.evaluate('NAPKIN_DEBUG.building().time').startswith('1 min'), 'after a minute the timer reads "1 min ..."')
        pg.evaluate('NAPKIN_DEBUG.skew(5 * 60000 + 2000)')
        check(pg.evaluate('NAPKIN_DEBUG.building().text') == "Claude didn't answer. Is the home PC running?", 'after 5 min: "Claude didn\'t answer. Is the home PC running?"')
        check(not pg.evaluate('NAPKIN_DEBUG.working()')['go'], 'after 5 min the button stops showing progress')
        shot(pg, 'desk_2b_late')
        pg.evaluate('NAPKIN_DEBUG.skew(0)')
        check(pg.evaluate('NAPKIN_DEBUG.building().text') == 'Claude is building...', 'clock back: building again')
        check(wait_until(pg, 'window.__napkinFakeStore.get("napkin/req/%s") && window.__napkinFakeStore.get("napkin/req/%s").n === 1' % (code, code), 10), 'index napkin/req/%s says request 1' % code)
        req = pg.evaluate('(() => { const r = window.__napkinFakeStore.get("napkin/rooms/%s/req/1"); return {png: r.png.slice(0, 22), len: r.png.length, j: JSON.parse(r.j), by: r.by}; })()' % code)
        check(req['png'] == 'data:image/png;base64,' and req['len'] > 1000, 'sketch picture stored (%d characters)' % req['len'])
        check(len(req['j']['strokes']) == 2 and req['j']['depth'] == 6 and req['j']['raw_spec']['parts'][0]['holes'], 'strokes, thickness and raw spec (with hole) stored')
        check(req['by'] == 'Tester One', 'request says who sent it')
        check(pg.evaluate('!window.__remote.raw'), 'no raw shape goes to the other device')
        RING = '''(code) => window.__napkinFakeStore.client().ref('napkin/rooms/' + code).update({wait: null, model: {name: 'ring', note: 'Read as a 40 mm ring', parts: [{type: 'extrude', circle: {cx: 0, cy: 0, r: 20}, holes: [{cx: 0, cy: 0, r: 6}], depth: 6}]}})'''
        pg.evaluate(RING, code)
        check(wait_until(pg, 'NAPKIN_DEBUG.viewTag().startsWith("Cleaned")', 10), 'posted model shows in blue')
        check(wait_until(pg, 'NAPKIN_DEBUG.building() === null', 5), 'the model arrived: building status gone')
        wk = pg.evaluate('NAPKIN_DEBUG.working()')
        check(not wk['go'] and wk['text'] == 'Make it 3D' and not wk['pane'], 'the model arrived: button back to "Make it 3D", shimmer stops')
        ft = pg.evaluate('NAPKIN_DEBUG.features()')
        check(ft and ft['items'] == ['\u25adExtrude1 - circle \u00d840, 6 mm, 1 hole'], 'old parts model: feature tree derived from the parts: %s' % (ft and ft['items']))
        check(pg.evaluate('NAPKIN_DEBUG.note()') == 'Read as a 40 mm ring' and pg.is_visible('#note'), 'its note is shown on the 3D view')
        shot(pg, 'desk_2_model')

        log('4a. mesh models (GLB, STL), feature tree, Save STL')
        POST = '''([code, m]) => window.__napkinFakeStore.client().ref('napkin/rooms/' + code).update({wait: null, model: m})'''
        pg.evaluate(POST, [code, {'name': 'post', 'note': 'GLB from cad_kit', 'units': 'mm', 'mesh': {'format': 'glb', 'data': MESH['glb']}, 'features': MESH['glb_feats']}])
        check(wait_until(pg, 'NAPKIN_DEBUG.note() === "GLB from cad_kit" && NAPKIN_DEBUG.meshInfo().meshes === 1', 10), 'GLB mesh model shows (1 mesh)')
        mi = pg.evaluate('NAPKIN_DEBUG.meshInfo()')
        check(mi['tris'] == MESH['glb_tris'], 'all %d triangles shown (%d)' % (MESH['glb_tris'], mi['tris']))
        check(abs(mi['min'][2]) < 0.01 and abs(mi['max'][2] - 30) < 0.01 and abs(mi['min'][0] + mi['max'][0]) < 0.01 and abs(mi['min'][1] + mi['max'][1]) < 0.01,
              'Z up, sitting on the grid, centered: z %.2f..%.2f, x %.1f..%.1f' % (mi['min'][2], mi['max'][2], mi['min'][0], mi['max'][0]))
        check(mi['colors'][0] not in (None, '3d8ef0', '#3d8ef0', '#9aa3ad'), 'GLB keeps its own material color (%s)' % mi['colors'][0])
        ft = pg.evaluate('NAPKIN_DEBUG.features()')
        want = ['Revolve1 - profile, 360\u00b0', 'Draft1 - 2\u00b0', 'Chamfer1 - 0.5 mm', 'Fillet1 - R2', 'Hole1 - \u00d86.4 THRU']
        check(ft and ft['open'] and [t[1:] for t in ft['items']] == want, 'feature tree lists the cad_kit features in order, with icons: %s' % (ft and ft['items']))
        fb, rb1 = pg.locator('#ftree').bounding_box(), pg.locator('#right').bounding_box()
        t3 = pg.locator('#tb3d').bounding_box()
        check(fb['x'] - rb1['x'] < 20 and t3 and -1 <= fb['y'] - (t3['y'] + t3['height']) < 30 and fb['width'] < rb1['width'] / 2, 'feature tree sits in the upper left of the 3D pane, just under the 3D toolbar (N-107): %s' % fb)
        check(pg.evaluate('''(() => { const li = document.querySelector('#ftlist li').getBoundingClientRect();
            return !!document.elementFromPoint(li.x + li.width / 2, li.y + li.height / 2).closest('#ftlist li'); })()'''), 'feature rows take the tap (they open the property panel)')
        check(pg.evaluate('''(() => { const t = document.getElementById('ftree').getBoundingClientRect(), r = document.getElementById('right').getBoundingClientRect();
            return document.elementFromPoint(t.right + 20, t.top + 10).tagName + ',' + document.elementFromPoint(r.x + r.width * 0.6, r.y + r.height * 0.5).tagName; })()''') == 'CANVAS,CANVAS',
              'beside the tree and mid-pane, touches still turn the 3D view')
        bg = pg.evaluate('getComputedStyle(document.getElementById("ftree")).backgroundColor')
        check(bg.startswith('rgba(') and float(bg.rstrip(')').split(',')[-1]) < 0.8, 'see-through panel (%s)' % bg)
        shot(pg, 'desk_2c_glb_features')
        pg.click('#fthead')
        check(not pg.evaluate('NAPKIN_DEBUG.features().open') and pg.is_hidden('#ftlist') and pg.evaluate('localStorage.getItem("napkin_ftree")') == 'shut', 'header folds the list (remembered on this device)')
        pg.click('#fthead')
        check(pg.evaluate('NAPKIN_DEBUG.features().open') and pg.evaluate('localStorage.getItem("napkin_ftree")') == 'open', 'and opens it again')

        log('4a1. property panel: click a feature, edit and ask Claude, chat')
        def fields(): return {f['label']: f for f in pg.evaluate('NAPKIN_DEBUG.prop().fields')}
        def reqn(): return pg.evaluate('window.__napkinFakeStore.get("napkin/rooms/%s/reqn")' % code)
        def req(n): return pg.evaluate('(() => { const r = window.__napkinFakeStore.get("napkin/rooms/%s/req/%d"); return r && Object.assign({}, r, {j: JSON.parse(r.j)}); })()' % (code, n))
        check(pg.is_hidden('#fprop'), 'no property panel until a feature is picked')
        pg.click('#ftlist li[data-id="f4"]')
        pr = pg.evaluate('NAPKIN_DEBUG.prop()')
        check(pr and pr['name'] == 'Fillet1' and pg.evaluate('NAPKIN_DEBUG.selected()') == 'f4', 'tap Fillet1: panel titled Fillet1, the row is highlighted')
        check(pg.evaluate('getComputedStyle(document.querySelector("#ftlist li.sel")).backgroundColor') != 'rgba(0, 0, 0, 0)', 'highlight is visible')
        f = fields()
        check(f['Radius']['value'] == '2' and f['Radius']['unit'] == 'mm' and not f['Radius']['disabled'] and 'corner' in f['Location']['value'], 'Fillet: Radius 2 mm (editable), Location "%s"' % f['Location']['value'])
        check(pr['placeholder'] == 'Talk to Claude about Fillet1...' and 'on Revolve1' in pr['detail'] and not pr['apply'] and not pr['readOnly'], 'chat box "Talk to Claude about Fillet1...", "on Revolve1", Apply off until a value changes')
        fpb, ftb, rpb = pg.locator('#fprop').bounding_box(), pg.locator('#ftree').bounding_box(), pg.locator('#right').bounding_box()
        check(fpb['x'] >= ftb['x'] + ftb['width'] - 1 and abs(fpb['y'] - ftb['y']) < 4 and fpb['x'] + fpb['width'] <= rpb['x'] + rpb['width'] + 1, 'panel docked beside the tree, inside the 3D pane')
        bgp = pg.evaluate('getComputedStyle(document.getElementById("fprop")).backgroundColor')
        check(bgp.startswith('rgba(') and float(bgp.rstrip(')').split(',')[-1]) < 0.8, 'panel is see-through like the tree (%s)' % bgp)
        shot(pg, 'desk_2d_fillet_panel')
        pg.click('#ftlist li[data-id="f1"]'); f = fields()
        check(pg.evaluate('NAPKIN_DEBUG.prop().name') == 'Revolve1' and f['Angle']['value'] == '360' and f['Angle']['unit'] == '\u00b0' and f['Axis']['value'] == 'Z', 'Revolve: Angle 360\u00b0, Axis Z')
        pg.click('#ftlist li[data-id="f5"]'); f = fields()
        check(f['Diameter']['value'] == '6.4' and f['Diameter']['unit'] == 'mm' and f['Depth']['thru'] is True and f['Depth']['disabled'], 'Hole: Diameter 6.4 mm, Depth "Thru all" ticked (number off)')
        pg.click('#ftlist li[data-id="f2"]'); f = fields()
        check(f['Angle']['value'] == '2' and f['Angle']['unit'] == '\u00b0', 'Draft: Angle 2\u00b0')
        pg.click('#ftlist li[data-id="f3"]'); f = fields()
        check(f['Distance']['value'] == '0.5' and f['Distance']['unit'] == 'mm', 'Chamfer: Distance 0.5 mm')
        pg.click('#ftlist li[data-id="f4"]')
        n0 = reqn()
        pg.fill('#fpfields input[data-key="radius"]', '3')
        check(pg.evaluate('NAPKIN_DEBUG.prop().apply') and pg.evaluate('document.querySelector("#fpfields input[data-key=radius]").classList.contains("changed")'), 'Radius 3: the field is marked changed, "Ask Claude to apply" turns on')
        pg.click('#fpapply')
        check(wait_until(pg, 'window.__napkinFakeStore.get("napkin/rooms/%s/reqn") === %d' % (code, n0 + 1), 5), 'Apply writes a new request (%d)' % (n0 + 1))
        r = req(n0 + 1)
        check(r and r['type'] == 'edit' and 'png' not in r and r['by'] == 'Tester One' and r['j']['feature']['id'] == 'f4' and r['j']['changes'] == {'radius': {'old': 2, 'new': 3, 'entered': {'value': 3, 'unit': 'mm'}}} and r['j']['model']['name'] == 'post'
              and r['j'].get('unit') == 'mm', 'edit request: feature f4, radius 2 -> 3 (entered 3 mm), who, model name, no picture')
        check(pg.evaluate('window.__napkinFakeStore.get("napkin/req/%s").n' % code) == n0 + 1, 'index napkin/req/%s points at it' % code)
        check(wait_until(pg, 'NAPKIN_DEBUG.building() && NAPKIN_DEBUG.building().text === "Claude is building..."', 5), 'edit: "Claude is building..."')
        ch = pg.evaluate('NAPKIN_DEBUG.chat()')
        check(ch and ch['items'] and ch['items'][-1].startswith('Tester One: Change Fillet1: Radius 2 mm \u2192 3 mm'), 'the change shows in the chat: %s' % (ch and ch['items']))
        pg.fill('#fpask', 'Is R3 too big for the flange?')
        pg.press('#fpask', 'Enter')
        check(wait_until(pg, 'window.__napkinFakeStore.get("napkin/rooms/%s/reqn") === %d' % (code, n0 + 2), 5), 'Enter in the chat box sends a question')
        r = req(n0 + 2)
        check(r and r['type'] == 'ask' and r['j']['text'] == 'Is R3 too big for the flange?' and r['j']['feature']['name'] == 'Fillet1', 'ask request: text and feature context')
        check(wait_until(pg, 'NAPKIN_DEBUG.building() && NAPKIN_DEBUG.building().text === "Claude is thinking..."', 5) and pg.input_value('#fpask') == '', 'ask: "Claude is thinking...", the box is cleared')
        check(pg.evaluate('window.__remote.chatList().length') == 2, 'the other device sees both lines in the chat')
        pg.evaluate('''(code) => window.__napkinFakeStore.client().ref('napkin/rooms/' + code).update({['chat/c' + Date.now() + 'zz']: {who: 'Claude', text: 'R3 fits: the flange is 5 mm thick.', at: Date.now() + 1000, feature: 'f4'}, wait: null})''', code)
        check(wait_until(pg, 'NAPKIN_DEBUG.chat().items.length === 3', 5) and pg.evaluate('NAPKIN_DEBUG.chat().items[2]') == 'Claude: R3 fits: the flange is 5 mm thick. \u00b7 Fillet1', "Claude's reply shows in the chat: %s" % pg.evaluate('NAPKIN_DEBUG.chat().items[2]'))
        check(wait_until(pg, 'NAPKIN_DEBUG.building() === null', 5), 'the reply clears "Claude is thinking..."')
        cb, nb = pg.locator('#chat').bounding_box(), pg.locator('#note').bounding_box()
        check(cb['y'] > rpb['y'] + rpb['height'] / 2 and cb['x'] >= rpb['x'] and not overlap(cb, nb), 'the chat window floats low over the 3D half, clear of the note (N-107): chat %s, note %s' % (cb, nb))
        shot(pg, 'desk_2e_chat')
        cw0 = pg.locator('#chatpane').bounding_box(); pg.click('#chatpane .pipmin')        # N-107: the Chat pane's own minimize folds it (P-6)
        check(pg.is_hidden('#clist') and pg.is_visible('#tab_chat'), 'minimize folds the chat window to its tab in the dock')
        pg.click('#tab_chat'); cw1 = pg.locator('#chatpane').bounding_box()
        check(pg.is_visible('#clist') and cw1 and abs(cw1['x'] - cw0['x']) < 2 and abs(cw1['y'] - cw0['y']) < 2, 'its tab brings it back where it was (floating)')
        pg.click('#type'); pg.focus('#fpask'); pg.keyboard.type('xy')
        check(pg.input_value('#fpask') == 'xy' and pg.text_content('#kshow').strip() == '', 'typing in the chat box does not type on the sketch (Type mode on)')
        pg.fill('#fpask', ''); pg.click('#keys button[data-k="close"]'); pen(pg)
        pg.evaluate(R + '.passPen("dRemote")')
        check(wait_until(pg, 'NAPKIN_DEBUG.prop() && NAPKIN_DEBUG.prop().readOnly', 5), 'pen passed: the panel turns read-only')
        f = fields()
        check(all(x['disabled'] for x in f.values()) and pg.is_hidden('#fpapply') and pg.is_visible('#fpro'), 'viewer: every field disabled, no Apply button, "View only" note')
        nv = reqn()
        pg.fill('#fpask', 'Why R2 first?'); pg.click('#fpsend')
        check(wait_until(pg, 'window.__napkinFakeStore.get("napkin/rooms/%s/reqn") === %d' % (code, nv + 1), 5) and req(nv + 1)['type'] == 'ask', 'a viewer can still ask Claude')
        pg.evaluate('''(code) => window.__napkinFakeStore.client().ref('napkin/rooms/' + code).update({wait: null})''', code)
        pg.evaluate('window.__remote.passPen(%s.me.id)' % R)
        check(wait_until(pg, '!NAPKIN_DEBUG.prop().readOnly', 5) and not fields()['Radius']['disabled'], 'pen back: fields editable again')
        pg.click('#fpclose')
        check(pg.evaluate('NAPKIN_DEBUG.prop()') is None and pg.evaluate('NAPKIN_DEBUG.selected()') is None, 'close: panel gone, nothing highlighted')
        pg.click('#ftlist li[data-id="f4"]')
        pg.evaluate(POST, [code, {'name': 'post', 'note': 'GLB from cad_kit', 'units': 'mm', 'mesh': {'format': 'glb', 'data': MESH['glb']}, 'features': MESH['glb_feats2']}])
        check(wait_until(pg, 'NAPKIN_DEBUG.prop() && NAPKIN_DEBUG.prop().fields[0].value === "3"', 10) and pg.evaluate('NAPKIN_DEBUG.selected()') == 'f4', 'a rebuilt model keeps Fillet1 picked and shows its new radius (3)')
        pg.click('#fpclose')

        log('4a2. pick a surface on the 3D model')
        nf = pg.evaluate('NAPKIN_DEBUG.faceCount("f4")')
        check(nf > 100, 'the GLB says which feature made each triangle (Fillet1: %d triangles)' % nf)
        check(pg.evaluate('NAPKIN_DEBUG.highlight()') == 0, 'nothing highlighted with no pick')
        xy = pg.evaluate('NAPKIN_DEBUG.screenOf("f4")')
        check(xy is not None, 'a visible Fillet1 face on screen at %s' % xy)
        if xy:
            pg.mouse.click(xy['x'], xy['y'])
            pr = pg.evaluate('NAPKIN_DEBUG.prop()')
            check(pr and pr['name'] == 'Fillet1' and pg.evaluate('NAPKIN_DEBUG.selected()') == 'f4', 'click the fillet face: Fillet1 opens in the panel, its row highlighted')
            check(pr and pr['surface'] and pr['surface'].startswith('This surface: (') and pr['placeholder'] == 'Talk to Claude about this surface of Fillet1...', 'panel shows "%s" and the chat box says "this surface"' % (pr and pr['surface']))
            check(pg.evaluate('NAPKIN_DEBUG.highlight()') == nf, 'the picked face region (all %d Fillet1 triangles) glows on the model' % nf)
            shot(pg, 'desk_2f_pick_fillet')
            n1 = reqn()
            pg.fill('#fpask', 'Can this round be bigger?'); pg.press('#fpask', 'Enter')
            check(wait_until(pg, 'window.__napkinFakeStore.get("napkin/rooms/%s/reqn") === %d' % (code, n1 + 1), 5), 'question about the surface sent')
            sf = (req(n1 + 1) or {}).get('j', {}).get('surface') or {}
            import math as _m
            pt, nm = sf.get('point') or [0, 0, 0], sf.get('normal') or [0, 0, 0]
            on_arc = abs(_m.hypot(_m.hypot(pt[0], pt[1]) - 10, pt[2] - 7) - 2) < 0.2
            check(sf.get('feature') == 'f4' and len(pt) == 3 and len(nm) == 3 and on_arc and abs(_m.hypot(*nm) - 1) < 0.01,
                  'the request has "this surface": feature f4, point %s mm (on the R2 arc, part coordinates), unit normal %s' % (pt, nm))
            pg.evaluate('''(code) => window.__napkinFakeStore.client().ref('napkin/rooms/' + code).update({wait: null})''', code)
            pg.click('#fpclose')
            check(pg.evaluate('NAPKIN_DEBUG.highlight()') == 0, 'close: highlight gone')
            pg.mouse.move(xy['x'], xy['y']); pg.mouse.down(); pg.mouse.move(xy['x'] + 60, xy['y'] + 20, steps=5); pg.mouse.up()
            check(pg.evaluate('NAPKIN_DEBUG.prop()') is None, 'dragging to turn the view does not pick a face')
        xy1 = pg.evaluate('NAPKIN_DEBUG.screenOf("f1")')
        if xy1:
            pg.mouse.click(xy1['x'], xy1['y'])
        check(xy1 and pg.evaluate('NAPKIN_DEBUG.prop() && NAPKIN_DEBUG.prop().name') == 'Revolve1', 'click the body: Revolve1 opens')
        with pg.expect_download() as dl:
            mclick(pg, '#stl')
        ntri = int.from_bytes(open(dl.value.path(), 'rb').read()[80:84], 'little')
        check(ntri == MESH['glb_tris'] and pg.evaluate('NAPKIN_DEBUG.highlight()') > 0, 'Save STL with a face picked: only the model (%d triangles), the glow comes back' % ntri)
        pg.click('#ftlist li[data-id="f3"]')
        check(pg.evaluate('NAPKIN_DEBUG.highlight()') == pg.evaluate('NAPKIN_DEBUG.faceCount("f3")') > 0 and pg.evaluate('NAPKIN_DEBUG.prop().surface') is None,
              'picking Chamfer1 in the tree highlights its faces too (no surface point)')
        pg.click('#fpclose')
        with pg.expect_download() as dl:
            mclick(pg, '#stl')
        data = open(dl.value.path(), 'rb').read()
        ntri = int.from_bytes(data[80:84], 'little')
        check(ntri == MESH['glb_tris'] and len(data) == 84 + 50 * ntri, 'Save STL exports the shown GLB mesh (%d triangles)' % ntri)
        pg.evaluate(POST, [code, {'name': 'cube', 'note': 'STL test', 'units': 'mm', 'mesh': {'format': 'stl', 'data': MESH['stl']}}])
        check(wait_until(pg, 'NAPKIN_DEBUG.note() === "STL test" && NAPKIN_DEBUG.meshInfo().tris === %d' % MESH['stl_tris'], 10), 'STL mesh model shows (%d triangles)' % MESH['stl_tris'])
        mi = pg.evaluate('NAPKIN_DEBUG.meshInfo()')
        check(mi['colors'][0] == '#3d8ef0' and abs(mi['max'][2] - 10) < 0.01 and abs(mi['min'][2]) < 0.01 and abs(mi['max'][0] - 15) < 0.01, 'STL shows blue, centered, on the grid')
        check(pg.is_hidden('#ftree'), 'a mesh with no features: no feature tree')
        with pg.expect_download() as dl:
            mclick(pg, '#stl')
        check(int.from_bytes(open(dl.value.path(), 'rb').read()[80:84], 'little') == MESH['stl_tris'], 'Save STL exports the STL model')
        pg.evaluate(POST, [code, {'name': 'bad', 'note': 'bad', 'mesh': {'format': 'glb', 'data': 'bm90IGEgZ2xi'}}])
        check(wait_until(pg, 'NAPKIN_DEBUG.status() === "Could not read the model from Claude."', 10), 'a broken GLB: a plain message, no crash')
        pg.evaluate(RING, code)
        check(wait_until(pg, 'NAPKIN_DEBUG.note() === "Read as a 40 mm ring" && NAPKIN_DEBUG.modelParts() === 1', 10), 'back to the ring model for the next checks')
        pg.click('#ftlist li[data-id="f1"]')
        check(pg.evaluate('NAPKIN_DEBUG.highlight()') > 10, 'a parts model: picking Extrude1 highlights that part (%d triangles)' % pg.evaluate('NAPKIN_DEBUG.highlight()'))
        rb2 = pg.locator('#right').bounding_box()
        hit = pg.evaluate('NAPKIN_DEBUG.pickAt(%f, %f)' % (rb2['x'] + rb2['width'] / 2, rb2['y'] + rb2['height'] / 2))
        check(hit is None or hit['feature'] in ('f1', None), 'a parts model: a face of part 1 belongs to Extrude1 (%s)' % (hit and hit['feature']))
        pg.click('#fpclose')

        log('4a3. view cube (Views, in the 3D toolbar under the 3D strip, N-107)')
        def cam(): return pg.evaluate('NAPKIN_DEBUG.camView()')
        def near3(a, b, tol=0.02):
            import math
            n = math.sqrt(sum(x * x for x in b)); return all(abs(x - y / n) < tol for x, y in zip(a, b))
        vb, rpb3 = pg.locator('#vbtn').bounding_box(), pg.locator('#right').bounding_box()
        tb3 = pg.locator('#tb3d').bounding_box()
        check(vb and tb3 and vb['y'] >= tb3['y'] - 1 and vb['y'] + vb['height'] <= tb3['y'] + tb3['height'] + 1 and vb['y'] - rpb3['y'] < 110 and vb['height'] >= 40, 'Views sits in the 3D toolbar at the top of the 3D pane (%dx%d)' % (vb['width'], vb['height']))
        check(not overlap(vb, pg.locator('#note').bounding_box()) and (pg.is_hidden('#chat') or not overlap(vb, pg.locator('#chat').bounding_box())), 'it does not cover the note or the chat')
        tr = {a['n']: a for a in pg.evaluate('NAPKIN_DEBUG.triad()')}
        check(len(tr) == 3 and tr['Z']['y'] > 0.5, 'X/Y/Z triad drawn; Z points up on screen in the default view')
        c0 = cam()
        check(pg.is_hidden('#vmenu'), 'the view buttons stay folded until the cube is tapped')
        pg.click('#vbtn')
        names = pg.locator('#vmenu button').all_text_contents()
        check(sorted(names) == sorted(['Front', 'Top', 'Right', 'Left', 'Bottom', 'Back', 'ISO']), 'tap: Front, Top, Right, Left, Bottom, Back, ISO (%s)' % names)
        vm, vb = pg.locator('#vmenu').bounding_box(), pg.locator('#vbtn').bounding_box()
        check(not overlap(vm, vb) and vm['y'] >= 0 and vm['y'] + vm['height'] <= 800 and vm['x'] >= 0 and vm['x'] + vm['width'] <= 1280, 'the Views menu opens beside its button, on screen, not over it')
        pg.click('#vbtn'); check(pg.is_hidden('#vmenu'), 'a second tap on Views closes it')
        pg.click('#vbtn'); pg.click('#right > .pipbar .pfill', position={'x': 4, 'y': 10}); check(pg.is_hidden('#vmenu'), 'a tap elsewhere (the empty strip) closes it too')
        pg.click('#vbtn')
        pg.click('#vmenu button[data-view="front"]')
        check(pg.evaluate('NAPKIN_DEBUG.camView().moving'), 'the camera swings smoothly (not a jump)')
        check(wait_until(pg, '!NAPKIN_DEBUG.camView().moving', 3) and near3(cam()['dir'], [0, -1, 0]) and pg.is_hidden('#vmenu'), 'Front: looking from -Y; the menu folds (%s)' % [round(x, 3) for x in cam()['dir']])
        c1 = cam()
        check(all(abs(a - b) < 0.01 for a, b in zip(c0['target'], c1['target'])) and abs(c1['dist'] - c0['dist']) < c0['dist'] * 0.005, 'the target and the distance stay the same')
        for v, d in (('top', [0, 0, 1]), ('right', [1, 0, 0]), ('back', [0, 1, 0]), ('bottom', [0, 0, -1]), ('iso', [0.6, -0.9, 0.9])):
            pg.click('#vbtn'); pg.click('#vmenu button[data-view="%s"]' % v)
            ok = wait_until(pg, '!NAPKIN_DEBUG.camView().moving', 10) and near3(cam()['dir'], d)
            if v == 'top':
                tr = {a['n']: a for a in pg.evaluate('NAPKIN_DEBUG.triad()')}
                ok = ok and tr['X']['x'] > 0.95 and tr['Y']['y'] > 0.95
            check(ok, '%s view%s (%s)' % (v.capitalize() if v != 'iso' else 'ISO', ': X right, Y up' if v == 'top' else '', [round(x, 3) for x in cam()['dir']]))
        pg.emulate_media(reduced_motion='reduce')
        pg.click('#vbtn'); pg.click('#vmenu button[data-view="left"]')
        check(not pg.evaluate('NAPKIN_DEBUG.camView().moving') and near3(cam()['dir'], [-1, 0, 0]), 'with "reduce motion": Left snaps at once')
        pg.emulate_media(reduced_motion='no-preference')
        pg.click('#vbtn'); pg.click('#vmenu button[data-view="iso"]'); wait_until(pg, '!NAPKIN_DEBUG.camView().moving', 3)
        shot(pg, 'desk_2g_viewcube')

        log('4a4. chat reply box and answer buttons')
        pg.evaluate('''(code) => window.__napkinFakeStore.client().ref('napkin/rooms/' + code).update({chat: null, wait: null})''', code)
        check(wait_until(pg, 'NAPKIN_DEBUG.chat() !== null && NAPKIN_DEBUG.chat().items.length === 0', 5) and pg.is_visible('#note'), 'no chat lines: the Chat pane stays, empty (its own pane, N-107); the blue note shows')
        pg.click('#note')
        rp = pg.evaluate('NAPKIN_DEBUG.reply()')
        check(pg.is_visible('#chat') and rp['box'] and rp['focused'] and not rp['hint'], 'tapping Claude\'s blue note opens the chat with the reply box focused')
        n1 = reqn()
        pg.keyboard.type('Make the ring 2 mm taller'); pg.keyboard.press('Enter')
        check(wait_until(pg, 'window.__napkinFakeStore.get("napkin/rooms/%s/reqn") === %d' % (code, n1 + 1), 5), 'Enter sends the reply')
        r = req(n1 + 1)
        check(r and r['type'] == 'ask' and r['j']['text'] == 'Make the ring 2 mm taller' and 'feature' not in r['j'] and 'answers' not in r['j'], 'reply request: an ask with the text and no feature')
        check(wait_until(pg, 'NAPKIN_DEBUG.building() && NAPKIN_DEBUG.building().text === "Claude is thinking..."', 5) and pg.input_value('#cin') == '', '"Claude is thinking..."; the box is cleared')
        check(pg.evaluate('NAPKIN_DEBUG.chat().items.slice(-1)[0]') == 'Tester One: Make the ring 2 mm taller', 'the reply shows in the chat (no feature tag)')
        QKEY = 'c%dqa' % int(time.time() * 1000)
        pg.evaluate('''([code, k]) => window.__napkinFakeStore.client().ref('napkin/rooms/' + code).update({['chat/' + k]: {who: 'Claude', text: 'Taller from the top or the bottom?', at: Date.now() + 2000, options: ['From the top', 'From the bottom']}, wait: null})''', [code, QKEY])
        check(wait_until(pg, 'NAPKIN_DEBUG.options().length === 1', 5), 'Claude\'s question shows answer buttons')
        ob = pg.evaluate('NAPKIN_DEBUG.options()[0]')
        check([b['text'] for b in ob['buttons']] == ['From the top', 'From the bottom', 'Type your own'] and not any(b['disabled'] for b in ob['buttons']), 'one button per option plus "Type your own": %s' % [b['text'] for b in ob['buttons']])
        check(pg.evaluate('NAPKIN_DEBUG.chat().items.slice(-1)[0]') == 'Claude: Taller from the top or the bottom?', 'the message text stays readable above its buttons')
        n2 = reqn()
        pg.click('#clist .copts button:has-text("From the bottom")')
        check(wait_until(pg, 'window.__napkinFakeStore.get("napkin/rooms/%s/reqn") === %d' % (code, n2 + 1), 5), 'tapping an option sends it')
        r = req(n2 + 1)
        check(r and r['type'] == 'ask' and r['j']['text'] == 'From the bottom' and r['j']['answers'] == QKEY and 'feature' not in r['j'], 'option request: ask, text = the option, answers = %s' % QKEY)
        check(wait_until(pg, 'NAPKIN_DEBUG.options()[0].buttons.every(b => b.disabled)', 5) and [b['text'] for b in pg.evaluate('NAPKIN_DEBUG.options()[0].buttons') if b['chosen']] == ['From the bottom'],
              'once answered: the buttons grey out, the chosen one stays lit')
        Q2 = 'c%dqb' % (int(time.time() * 1000) + 1)
        pg.evaluate('''([code, k]) => window.__napkinFakeStore.client().ref('napkin/rooms/' + code).update({['chat/' + k]: {who: 'Claude', text: 'Wall thickness?', at: Date.now() + 3000, options: ['2 mm', '3 mm']}, wait: null})''', [code, Q2])
        wait_until(pg, 'NAPKIN_DEBUG.options().length === 2', 5)
        pg.click('#clist .copts[data-key="%s"] .cown' % Q2)
        rp = pg.evaluate('NAPKIN_DEBUG.reply()')
        check(rp['focused'] and rp['placeholder'] == 'Your own answer...', '"Type your own" focuses the reply box')
        n3 = reqn()
        pg.keyboard.type('2.5 mm'); pg.click('#csend')
        check(wait_until(pg, 'window.__napkinFakeStore.get("napkin/rooms/%s/reqn") === %d' % (code, n3 + 1), 5) and req(n3 + 1)['j'].get('answers') == Q2 and req(n3 + 1)['j']['text'] == '2.5 mm', 'the typed answer goes with answers = that message')
        check(wait_until(pg, 'NAPKIN_DEBUG.options()[1].buttons.every(b => b.disabled && !b.chosen)', 5) and pg.evaluate('NAPKIN_DEBUG.reply().placeholder') == 'Reply to Claude...', 'a typed answer greys that question\'s buttons; the box is ready for a plain reply again')
        shot(pg, 'desk_2h_chat_reply')
        pg.evaluate(R + '.passPen("dRemote")')
        Q3 = 'c%dqc' % (int(time.time() * 1000) + 2)
        pg.evaluate('''([code, k]) => window.__napkinFakeStore.client().ref('napkin/rooms/' + code).update({['chat/' + k]: {who: 'Claude', text: 'Keep the chamfer?', at: Date.now() + 4000, options: ['Yes', 'No']}, wait: null})''', [code, Q3])
        check(wait_until(pg, 'NAPKIN_DEBUG.options().length === 3 && !NAPKIN_DEBUG.reply().box && NAPKIN_DEBUG.reply().hint', 5) and pg.text_content('#chint') == 'Request the pen to reply',
              'viewer: no reply box, a hint "Request the pen to reply"')
        check(all(b['disabled'] for b in pg.evaluate('NAPKIN_DEBUG.options()[2].buttons')), 'viewer: answer buttons are off')
        pg.click('#note')
        check(pg.evaluate('NAPKIN_DEBUG.status()') == 'Request the pen to reply.', 'viewer tapping the note is told to request the pen')
        pg.evaluate('window.__remote.passPen(%s.me.id)' % R)
        check(wait_until(pg, 'NAPKIN_DEBUG.reply().box && !NAPKIN_DEBUG.reply().hint && !NAPKIN_DEBUG.options()[2].buttons[0].disabled', 5), 'pen back: reply box and buttons on again')
        pg.focus('#cin'); pg.click('#type'); pg.focus('#cin'); pg.keyboard.type('zz')
        check(pg.input_value('#cin') == 'zz' and pg.text_content('#kshow').strip() == '', 'typing in the reply box does not type on the sketch')
        pg.fill('#cin', ''); pg.click('#keys button[data-k="close"]'); pen(pg)
        vb2 = pg.locator('#vbtn').bounding_box()
        check(not overlap(vb2, pg.locator('#chat').bounding_box()) and not overlap(vb2, pg.locator('#note').bounding_box()), 'the view cube still clears the chat (with the reply box) and the note')
        pg.evaluate('''(code) => window.__napkinFakeStore.client().ref('napkin/rooms/' + code).update({chat: null, wait: null})''', code)

        log('4a5. read aloud: the speaker on a message, the "Read to me" switch')
        pg.evaluate("""() => { window.__said = []; window.__cancels = 0; window.__hold = false;
          SpeechSynthesis.prototype.speak = function (u) { window.__said.push(u.text); setTimeout(() => { u.onstart && u.onstart(); if (!window.__hold) u.onend && u.onend(); }, 10); };
          SpeechSynthesis.prototype.cancel = function () { window.__cancels++; }; }""")
        def tell(k, who, text, at, options=None):
            pg.evaluate("""([code, k, who, text, at, options]) => { const m = {who, text, at: Date.now() + at}; if (options) m.options = options;
              return window.__napkinFakeStore.client().ref('napkin/rooms/' + code).update({['chat/' + k]: m}); }""", [code, k, who, text, at, options])
            wait_until(pg, '[...document.querySelectorAll("#clist li")].some(l => l.textContent.includes(%s))' % json.dumps(text), 5)
        said = lambda: pg.evaluate('window.__said.splice(0)')
        tell('cra1', 'Claude', 'Old line.', 1000); tell('cra2', 'Claude', 'Hi! What is your town called? \U0001F600', 2000)
        pg.wait_for_timeout(200)
        check(said() == [] and pg.is_visible('#cread'), 'switch off: nothing is read by itself')
        check(pg.locator('#clist li.claude .csay').count() == 2 and pg.evaluate('NAPKIN_DEBUG.chat().items[0]') == 'Claude: Old line.', 'a speaker on each Claude message; the line text stays clean')
        pg.click('#clist .csay[data-id="cra1"]')
        check(said() == ['Old line.'], 'tapping a speaker reads that message')
        pg.wait_for_timeout(100); pg.click('#cread'); got = said()
        check(got == ['Hi!', 'What is your town called?'] and pg.get_attribute('#cread', 'aria-pressed') == 'true', 'switch on: the newest Claude line is read at once, by sentence, no emoji: %s' % got)
        tell('cra3', 'Tester One', 'Sunny Town', 3000); tell('cra4', 'Claude', 'Got it - thinking...', 4000); tell('cra5', 'Claude', 'Great name! Pick one.', 5000, ['A park', 'A shop'])
        pg.wait_for_timeout(200); got = said()
        check(got == ['Great name!', 'Pick one.', 'A park, or A shop?'], 'a new Claude line is read with its choices; her own line and "Got it" are not: %s' % got)
        tell('cra6', 'Tester One', 'ok', 6000); pg.wait_for_timeout(150)
        check(said() == [], 'nothing is read twice')
        pg.evaluate('window.__hold = true'); pg.click('#clist .csay[data-id="cra5"]'); wait_until(pg, 'document.querySelector(".csay.now")', 3)
        check(pg.get_attribute('#clist .csay[data-id="cra5"]', 'aria-label') == 'Stop reading', 'while reading, the speaker turns into stop')
        said(); pg.click('#clist .csay[data-id="cra5"]')
        check(said() == [] and pg.locator('.csay.now').count() == 0, 'tapping it again stops')
        cr, ca = pg.locator('#cread').bounding_box(), pg.locator('#carrow').bounding_box()
        check(not overlap(cr, ca), 'the switch does not cover the chat title')
        shot(pg, 'desk_2i_read_aloud')
        pg.evaluate('window.__hold = false'); pg.click('#cread'); tell('cra7', 'Claude', 'Quiet now.', 7000); pg.wait_for_timeout(150)
        check(said() == [], 'switch off again: quiet')
        pg.evaluate('''(code) => window.__napkinFakeStore.client().ref('napkin/rooms/' + code).update({chat: null, wait: null})''', code)

        log('4a6. 3D | Chat: the switch on the 3D half puts the chat there (N-107)')
        def box(s): return pg.locator(s).bounding_box()
        def inside(a, b): return a['x'] >= b['x'] - 1 and a['y'] >= b['y'] - 1 and a['x'] + a['width'] <= b['x'] + b['width'] + 1 and a['y'] + a['height'] <= b['y'] + b['height'] + 1
        L0 = pg.evaluate('NAPKIN_DEBUG.panes()'); lw = box('#left')['width']; rp = box('#right')
        pg.click('#right .pswitch [data-pane="chat"]')
        check(pg.is_visible('#chat') and pg.is_visible('#creply') and pg.is_hidden('#right') and pg.is_visible('#tab_3d'), 'Chat: the chat fills the right half; 3D waits as a tab')
        check(abs(box('#chatpane')['x'] - rp['x']) < 2 and abs(box('#chatpane')['width'] - rp['width']) < 2 and abs(box('#left')['width'] - lw) < 2, 'it takes the 3D half; the sketch keeps its size')
        for k in range(30): tell('csp%02d' % k, 'Claude' if k % 2 else 'Tester One', 'Line number %d' % k, 1000 + k)
        tell('csq', 'Claude', 'Pick one for the town.', 9000, ['A park', 'A shop'])
        atend = 'document.getElementById("clist").scrollTop + document.getElementById("clist").clientHeight >= document.getElementById("clist").scrollHeight - 8'
        check(wait_until(pg, atend, 3), 'a long chat stays at the newest line')
        op, cp = pg.locator('#clist .copts button').first.bounding_box(), box('#chatpane')
        check(op['height'] >= 44 and box('#cin')['height'] >= 44 and box('#csend')['height'] >= 44 and all(inside(box(s), cp) for s in ('#cin', '#csend', '#cread')), 'answer buttons, the reply box and Send are finger-sized and inside the half')
        check(inside(box('#cread'), box('#chatpane > .pipbar')), 'Read to me sits on the Chat strip (the Chat toolbar)')
        shot(pg, 'desk_2j_chat_half')
        db = box('#divider'); pg.mouse.move(db['x'] + 7, db['y'] + 200); pg.mouse.down(); pg.mouse.move(db['x'] - 193, db['y'] + 200, steps=5); pg.mouse.up()
        check(box('#chatpane')['width'] > rp['width'] + 100 and wait_until(pg, atend, 3), 'the divider makes the chat wider, still at the newest line')
        db = box('#divider'); pg.mouse.dblclick(db['x'] + 7, db['y'] + 200)
        n4 = reqn(); pg.click('#clist .copts button:has-text("A park")')
        check(wait_until(pg, 'window.__napkinFakeStore.get("napkin/rooms/%s/reqn") === %d' % (code, n4 + 1), 5) and req(n4 + 1)['j']['text'] == 'A park', 'answer buttons work from the big chat')
        check(wait_until(pg, 'NAPKIN_DEBUG.building()', 5) and not overlap(box('#building'), box('#clist')) and inside(box('#building'), box('#chatpane')), '"Claude is thinking..." shows in the chat (the 3D is in the dock), not over the messages')
        shot(pg, 'desk_2k_chat_half_wait')
        pg.click('#chatpane .pswitch [data-pane="3d"]')
        vb = wait_until(pg, '(() => { const v = document.getElementById("vbtn"); return !!v && v.getClientRects().length > 0; })()', 3)   # the toolbar unfolds when the pane has its size again (a ResizeObserver, next frame)
        check(vb and pg.is_visible('#right') and inside(box('#building'), box('#right')), '3D: the view and its tools are back; "thinking" back in the 3D pane (Views %s, 3D %s, thinking in it %s)' % (vb, pg.is_visible('#right'), inside(box('#building'), box('#right'))))
        pg.evaluate('(L) => NAPKIN_DEBUG.paneLayout(L)', L0)
        pg.evaluate('''(code) => window.__napkinFakeStore.client().ref('napkin/rooms/' + code).update({chat: null, wait: null})''', code)

        log('4b. red pen, Freeze and draw')
        pg.click('#red')
        x1, y1 = pad_xy(pg, 0.5, 0.12)
        pg.mouse.move(x1, y1); pg.mouse.down(); pg.mouse.move(x1 + 80, y1 + 10, steps=8); pg.mouse.up()
        cols = pg.evaluate('window.__remote.strokeList().map(s => s.c)')
        check(cols.count('r') == 1 and cols.count('k') == 2, 'red pen: the line arrives red (%s)' % cols)
        pg.click('#black')
        sketch0 = pg.evaluate('JSON.stringify(window.__remote.strokeList())')
        view0 = pg.evaluate('NAPKIN_DEBUG.view()')
        pg.click('#freeze')
        check(wait_until(pg, 'window.__remote.frozen && window.__remote.frozen.w > 100', 10), 'Freeze: the still reaches the other device (%s px wide)' % pg.evaluate('window.__remote.frozen && window.__remote.frozen.w'))
        check(pg.text_content('#lefttag').startswith('3D still') and pg.is_visible('#send') and not pg.evaluate('document.getElementById("unfreeze").hidden') and not pg.is_visible('#go'), 'left pane shows the still; Send appears, Close still is in the 2D menu')
        check(pg.evaluate('NAPKIN_DEBUG.modelParts()') == 1, 'the live 3D stays on the right')
        check(pg.evaluate('window.__remote.frozen.src.startsWith("data:image/jpeg")') and pg.evaluate('window.__remote.frozen.src.length') < 400000, 'still is a small JPEG (%d characters)' % pg.evaluate('window.__remote.frozen.src.length'))
        pg.click('#red')
        x1, y1 = pad_xy(pg, 0.3, 0.4)
        pg.mouse.move(x1, y1); pg.mouse.down(); pg.mouse.move(x1 + 120, y1 + 60, steps=10); pg.mouse.up()
        check(pg.evaluate('window.__remote.strokeList("f").length') == 1 and pg.evaluate('window.__remote.strokeList("f")[0].c') == 'r', 'red mark on the still reaches the other device')
        check(pg.evaluate('JSON.stringify(window.__remote.strokeList())') == sketch0, 'the hand sketch is untouched')
        pg.click('#type'); pg.click('#kpad button[data-k="5"]'); pg.click('#kpad button[data-k="mm"]')
        kb, lb = pg.locator('#keys').bounding_box(), pg.locator('#left').bounding_box()
        check(kb['x'] >= lb['x'] + lb['width'] - 1, 'wide screen: the keypad sits on the right, off the sketch (keypad x %d, sketch ends %d)' % (kb['x'], lb['x'] + lb['width']))
        tx, ty = pad_xy(pg, 0.2, 0.7); pg.mouse.click(tx, ty)
        check(pg.evaluate('window.__remote.labelList("f").map(l => l.text + ":" + l.c)') == ['5mm:r'], 'red text on the still reaches the other device')
        pen(pg); pg.click('#undo')
        check(pg.evaluate('window.__remote.labelList("f").length') == 0 and pg.evaluate('window.__remote.strokeList("f").length') == 1, 'Undo on the still removes the newest mark only')
        shot(pg, 'desk_2a_still')
        pg.click('#send')
        n = pg.evaluate('window.__napkinFakeStore.get("napkin/req/%s").n' % code)
        mreq = pg.evaluate('(() => { const r = window.__napkinFakeStore.get("napkin/rooms/%s/req/" + %d); return {type: r.type, png: r.png.slice(0, 22), j: JSON.parse(r.j)}; })()' % (code, n))
        check(mreq['type'] == 'markup' and mreq['png'] == 'data:image/png;base64,' and mreq['j']['strokes'][0]['c'] == 'r', 'Send: request %d of type markup, PNG with the red mark' % n)
        check(mreq['j']['model'] and mreq['j']['model']['note'] == 'Read as a 40 mm ring', 'markup request says which model it marks up')
        check(pg.evaluate('NAPKIN_DEBUG.viewTag()').startswith('Cleaned'), 'Send leaves the blue model in place')
        mclick(pg, '#unfreeze')     # N-107: Close still is in the 2D menu
        check(wait_until(pg, '!window.__remote.frozen', 5) and pg.text_content('#lefttag') == 'Sketch' and pg.is_visible('#go'), 'Close still: back to the sketch for everyone')
        check(pg.evaluate('JSON.stringify(window.__remote.strokeList())') == sketch0 and not pg.evaluate('window.__napkinFakeStore.get("napkin/rooms/%s/fs")' % code), 'sketch exactly as it was; marks on the still are gone')
        check(pg.evaluate('NAPKIN_DEBUG.view()') == view0, 'same zoom and position as before the freeze')
        pg.click('#black')
        shot(pg, 'desk_2b_after_close')

        log('4c. Start over (in-page confirm, whole room blank)')
        x1, y1 = pad_xy(pg, 0.6, 0.6)
        pg.mouse.move(x1, y1); pg.mouse.down(); pg.mouse.move(x1 + 60, y1 + 30, steps=6); pg.mouse.up()
        pg.click('#freeze')
        wait_until(pg, 'window.__remote.frozen', 10)
        pg.evaluate('window.__napkinRoom.addStroke([[5,5],[60,5],[60,50]], "r", "f")')
        nd = len(dialogs)
        mclick(pg, '#startOver')
        check(pg.is_visible('#confirm') and pg.text_content('#cmsg') == 'Start over for all 2 people here? The sketch, the model and the chat go. Undo can bring back the sketch and the model, not the chat.'
              and pg.text_content('#cyes') == 'Start over' and pg.text_content('#cno') == 'Keep it' and len(dialogs) == nd, 'Start over asks in the page, naming what goes and who: %s' % pg.text_content('#cmsg'))
        pg.click('#cno')
        check(pg.is_hidden('#confirm') and pg.evaluate('window.__remote.strokeList().length') > 0 and pg.evaluate('!!window.__remote.model'), 'Keep it: nothing cleared')
        mclick(pg, '#startOver'); shot(pg, 'desk_2c_confirm'); pg.click('#cyes')
        check(wait_until(pg, '!window.__remote.strokeList().length && !window.__remote.labelList().length && !window.__remote.frozen && !window.__remote.strokeList("f").length', 5),
              'Start over: sketch, labels, still and its marks gone for everyone')
        room_now = pg.evaluate('window.__napkinFakeStore.get("napkin/rooms/%s")' % code)
        check(not room_now.get('model') and not room_now.get('raw') and pg.evaluate('window.__remote.model === null && window.__remote.raw === null'), 'Start over: the model and gray shape are gone from the room')
        check(wait_until(pg, 'NAPKIN_DEBUG.modelParts() === 0', 5) and pg.evaluate('NAPKIN_DEBUG.viewTag()') == '3D' and pg.is_hidden('#note'), '3D pane is empty here')
        check(pg.text_content('#lefttag') == 'Sketch' and pg.is_visible('#go'), 'back on the blank sketch, Make it 3D shown')
        check(pg.evaluate('Object.keys(window.__remote.people).length') == 2 and pg.evaluate(R + '.canDraw()') and room_now.get('reqn', 0) >= 2, 'same people, pen stays put, request count kept')
        check(len(dialogs) == nd, 'no browser alert or confirm used')

        log('4c2. dimensions (Dim): snap, keypad value, Smart, radius, diameter, angle, edit, move, erase, sync, Make it 3D')
        mclick(pg, '#fit'); pen(pg)
        wpoly(pg, [(100, 200), (300, 200), (300, 400)])
        import math
        wpoly(pg, [(480 + 60 * math.cos(i / 40 * 2 * math.pi), 450 + 60 * math.sin(i / 40 * 2 * math.pi)) for i in range(41)], n=2)
        check(pg.evaluate('window.__remote.strokeList().length') == 2, 'an L and a circle drawn')
        pg.click('#dim')
        check(pg.is_visible('#dimbar') and pg.evaluate('NAPKIN_DEBUG.mode()') == 'dim' and 'go' in pg.get_attribute('#dim', 'class'), 'Dim opens the fly-out bar; Dim button lit')
        labs = pg.evaluate('[...document.querySelectorAll("#dimbar button")].map(b => b.innerText.trim())')
        check(labs[:7] == ['Smart', 'Horizontal', 'Vertical', 'Aligned', 'Radius', 'Diameter', 'Angle'] and len(labs) == 8, 'fly-out options: %s' % labs)
        check(pg.evaluate('NAPKIN_DEBUG.dimKind()') == 's' and 'go' in pg.get_attribute('#dimbar button[data-dk="s"]', 'class'), 'Smart is the default')
        hs = pg.evaluate('[...document.querySelectorAll("#dimbar button")].map(b => b.getBoundingClientRect().height)')
        check(min(hs) >= 40, 'fly-out buttons are finger-sized (min %d px tall)' % min(hs))
        pg.wait_for_timeout(400)   # the fly-out slides out
        lb0, db0 = pg.locator('#left').bounding_box(), pg.locator('#dimbar').bounding_box()
        check(abs(db0['y'] + db0['height'] - (lb0['y'] + lb0['height'])) < 8 and db0['x'] >= lb0['x'] - 1 and db0['x'] + db0['width'] <= lb0['x'] + lb0['width'] + 1, 'the fly-out sits along the bottom of the sketch pane')
        shot(pg, 'desk_3a_dimbar')
        wdrag(pg, (107, 206), (294, 195))      # near both ends of the top line: snaps onto them
        D = pg.evaluate('NAPKIN_DEBUG.dims()')
        check(len(D) == 1 and D[0]['k'] == 'h' and D[0]['p'] == [[100, 200], [300, 200]], 'Smart drag across: a horizontal dim snapped onto the line ends: %s' % (D and D[0]['p']))
        check(D[0]['text'] == '50' and not D[0]['typed'], 'no value yet: the measured 50 mm shows, grey')
        check(pg.is_visible('#keys') and pg.is_visible('#kok') and pg.evaluate('NAPKIN_DEBUG.dimEdit()') == D[0]['id'], 'the keypad pops up for its value')
        pg.click('#kpad button[data-k="3"]'); pg.click('#kok')
        check(pg.is_hidden('#keys') and pg.evaluate('Object.values(window.__remote.dims)[0].v') == '3', 'typed 3 + OK: the value reaches the other device')
        check(pg.evaluate('NAPKIN_DEBUG.dims()[0].text') == '3' and pg.evaluate('NAPKIN_DEBUG.dims()[0].typed'), 'the dim now shows 3 (typed, blue)')
        px = pg.evaluate('''(() => { const s = NAPKIN_DEBUG.toScreen(150, 160), r = document.getElementById('pad').getBoundingClientRect(), d = devicePixelRatio || 1;
            const c = document.getElementById('pad').getContext('2d').getImageData(Math.round((s.x - r.left) * d), Math.round((s.y - r.top) * d), 1, 1).data; return [c[0], c[1], c[2]]; })()''')
        check(px[2] > 200 and px[0] < 80, 'the dimension line is drawn in blue (pixel %s)' % px)
        wdrag(pg, (304, 204), (297, 393))
        D = pg.evaluate('NAPKIN_DEBUG.dims()')
        check(len(D) == 2 and D[1]['k'] == 'v' and D[1]['p'] == [[300, 200], [300, 400]], 'Smart drag down: a vertical dim, snapped (corner and end)')
        pg.click('#keys button[data-k="close"]')
        check(pg.is_hidden('#keys') and pg.evaluate('NAPKIN_DEBUG.mode()') == 'dim' and pg.evaluate('NAPKIN_DEBUG.dims()[1].text') == '50' and not pg.evaluate('NAPKIN_DEBUG.dims()[1].typed'),
              'Close: no value typed, it stays grey (50), Dim mode stays on')
        pg.click('#dimbar button[data-dk="r"]')
        wtap(pg, 480 + 60 * math.cos(0.3), 450 + 60 * math.sin(0.3))
        D = pg.evaluate('NAPKIN_DEBUG.dims()')
        check(len(D) == 3 and D[2]['k'] == 'r' and D[2]['text'] in ('R15', 'R15.1', 'R14.9'), 'Radius: tap the circle: %s' % (D[2]['text'] if len(D) > 2 else D))
        pg.click('#keys button[data-k="close"]')
        pg.click('#dimbar button[data-dk="s"]')
        wtap(pg, 480 - 60, 450)
        D = pg.evaluate('NAPKIN_DEBUG.dims()')
        check(len(D) == 4 and D[3]['k'] == 'd' and D[3]['text'].startswith('Ø30') or (len(D) == 4 and D[3]['text'] in ('Ø29.9', 'Ø30.1')), 'Smart tap on a full circle: a diameter (%s)' % (D[-1]['text']))
        pg.click('#kpad button[data-k="3"]'); pg.click('#kpad button[data-k="0"]'); pg.click('#kok')
        check(pg.evaluate('NAPKIN_DEBUG.dims()[3].text') == 'Ø30', 'diameter typed 30 shows Ø30')
        pg.click('#dimbar button[data-dk="d"]')
        wdrag(pg, (482, 447), (540, 450))
        D = pg.evaluate('NAPKIN_DEBUG.dims()')
        check(len(D) == 5 and D[4]['k'] == 'd' and D[4]['p'][0] == [round(D[4]['p'][0][0], 2), round(D[4]['p'][0][1], 2)] and abs(D[4]['p'][0][0] - 480) <= 2, 'Diameter: drag from the center (snaps to it) to the edge')
        pg.click('#keys button[data-k="close"]')
        pg.click('#dimbar button[data-dk="g"]')
        wtap(pg, 200, 200); wtap(pg, 300, 330)
        D = pg.evaluate('NAPKIN_DEBUG.dims()')
        check(len(D) == 6 and D[5]['k'] == 'g' and D[5]['text'] == '90°', 'Angle: tap 2 lines: %s' % (D[-1]['text']))
        pg.click('#keys button[data-k="close"]')
        wtap(pg, 303, 197); wtap(pg, 104, 203); wtap(pg, 297, 404)
        D = pg.evaluate('NAPKIN_DEBUG.dims()')
        check(len(D) == 7 and D[6]['k'] == 'g' and D[6]['text'] == '90°' and D[6]['p'] == [[300, 200], [100, 200], [300, 400]], 'Angle: 3 points (corner first), snapped to the corner and ends: %s' % (D[-1]['p']))
        pg.click('#keys button[data-k="close"]')
        shot(pg, 'desk_3b_dims')
        # edit: tap the value of the first dim (at 200, 160)
        pg.click('#dimbar button[data-dk="s"]')
        wtap(pg, 200, 160)
        check(pg.is_visible('#keys') and pg.evaluate('NAPKIN_DEBUG.dimEdit()') == D[0]['id'] and pg.text_content('#kshow').strip() == '3', 'tap a value: the keypad opens with it (3)')
        pg.click('#kpad button[data-k="⌫"]'); pg.click('#kpad button[data-k="5"]'); pg.press('body', 'Enter')
        check(pg.evaluate('window.__remote.dims[%s].v' % json.dumps(D[0]['id'])) == '5' and pg.is_hidden('#keys'), 'changed to 5 (Enter works too); the other device has 5')
        check(len(pg.evaluate('NAPKIN_DEBUG.dims()')) == 7, 'editing made no new dim')
        # move with the Move tool
        pg.click('#move')
        check(pg.is_hidden('#dimbar') and pg.evaluate('NAPKIN_DEBUG.mode()') == 'move', 'another tool puts the fly-out away')
        wdrag(pg, (200, 160), (200, 110))
        q = pg.evaluate('window.__remote.dims[%s].q' % json.dumps(D[0]['id'])); pp0 = pg.evaluate('window.__remote.dims[%s].p' % json.dumps(D[0]['id']))
        check(abs(q[1] - 110) <= 2 and pp0 == [[100, 200], [300, 200]], 'Move drags a dim to a new place (y %d); its points stay on the shape' % q[1])
        check(pg.evaluate('window.__remote.strokeList()[0].pts[0]') == [100, 200], 'moving the dim did not move the line under it')
        # tapping a value in Move mode edits it too
        wtap(pg, 200, 110)
        check(pg.is_visible('#keys') and pg.evaluate('NAPKIN_DEBUG.dimEdit()') == D[0]['id'], 'Move: a tap (no drag) on a value opens it for editing')
        pg.click('#keys button[data-k="close"]')
        # erase
        pg.click('#erase'); pg.click('#erasebar button[data-ek="w"]')
        wtap(pg, 200, 110)
        check(not pg.evaluate('window.__remote.dims[%s]' % json.dumps(D[0]['id'])) and len(pg.evaluate('window.__remote.dimList()')) == 6
              and pg.evaluate('window.__remote.strokeList().length') == 2, 'the eraser removes that whole dim (only it), lines stay')
        # pen rule
        pg.evaluate('window.__napkinRoom.passPen("dRemote")')
        check((pg.is_hidden('#dim') or pg.is_disabled('#dim')) and pg.is_hidden('#dimbar'), 'without the pen the Dim button is greyed (M-1) and there is no dim bar')
        check(len(pg.evaluate('NAPKIN_DEBUG.dims()')) == 6, 'a viewer still sees the dims')
        pg.evaluate('window.__remote.addDim({k: "a", p: [[100, 400], [300, 200]], q: [150, 250], z: 22})')
        check(wait_until(pg, 'NAPKIN_DEBUG.dims().length === 7', 5), "the other pen holder's new dim shows here live")
        pg.evaluate('window.__remote.passPen(window.__napkinRoom.me.id)')
        check(pg.is_visible('#dim'), 'Dim is back with the pen')
        # Make it 3D carries the dims (and they are in the picture)
        n0 = pg.evaluate('window.__napkinFakeStore.get("napkin/rooms/%s/reqn")' % code) or 0
        pg.click('#go')
        check(wait_until(pg, 'window.__napkinFakeStore.get("napkin/rooms/%s/reqn") === %d' % (code, n0 + 1), 10), 'Make it 3D sends request %d' % (n0 + 1))
        rq = pg.evaluate('(() => { const r = window.__napkinFakeStore.get("napkin/rooms/%s/req/%d"); return {png: r.png, j: JSON.parse(r.j)}; })()' % (code, n0 + 1))
        dj = rq['j'].get('dims') or []
        types = sorted(x['type'] for x in dj)
        check(len(dj) == 7 and types == ['aligned', 'angle', 'angle', 'diameter', 'diameter', 'radius', 'vertical'], 'the request lists every dim: %s' % types)
        dd = [x for x in dj if x['type'] == 'diameter' and x['value_typed']]
        check(dd and dd[0]['value_typed'] == '30' and dd[0]['value'] == 30 and abs(dd[0]['measured_mm'] - 30) < 0.6 and dd[0]['center'] and dd[0]['p1'], 'typed diameter: value_typed 30, measured %s mm, center, p1/p2' % (dd and dd[0]['measured_mm']))
        vv = [x for x in dj if x['type'] == 'vertical'][0]
        check(vv['value_typed'] is None and vv['measured_mm'] == 50 and vv['p1'] == [300, 200] and vv['p2'] == [300, 400], 'untyped vertical: measured 50 mm, p1/p2 in sketch px')
        ag = [x for x in dj if x['type'] == 'angle'][0]
        check(ag['measured_deg'] == 90 and ag['vertex'] and ag['p1'] and ag['p2'], 'angle: vertex, p1, p2, 90 degrees')
        nb = pg.evaluate(BLUE_JS, rq['png'])
        check(nb > 100, 'the dims are drawn in the request picture (%d blue pixels)' % nb)
        mclick(pg, '#startOver'); pg.click('#cyes')
        check(wait_until(pg, '!window.__remote.dimList().length && !NAPKIN_DEBUG.dims().length', 5), 'Start over removes the dims for everyone')
        # snapping follows a moved line; a typed value is kept when another dim is started before OK
        pen(pg); wpoly(pg, [(100, 300), (300, 300)])
        pg.click('#move'); wdrag(pg, (200, 300), (200, 360))
        pg.click('#dim'); wdrag(pg, (106, 364), (294, 356))
        D = pg.evaluate('NAPKIN_DEBUG.dims()')
        check(len(D) == 1 and D[0]['p'] == [[100, 360], [300, 360]], 'after Move, a new dim snaps to where the line is now: %s' % (D and D[0]['p']))
        pg.click('#kpad button[data-k="7"]')
        pg.click('#dimbar button[data-dk="v"]'); wdrag(pg, (106, 364), (110, 300))
        check(pg.evaluate('NAPKIN_DEBUG.dims()[0].v') == '7', 'a value typed but not OK\'d is kept when the next dim starts')
        pg.click('#keys button[data-k="close"]'); pg.click('#dim')
        mclick(pg, '#startOver'); pg.click('#cyes')
        wait_until(pg, '!window.__remote.strokeList().length && !window.__remote.dimList().length', 5)

        log('4c3. keyboard: switch key always lower right; undock, move, resize, dock')
        pg.click('#type')
        s1 = pg.evaluate(SWITCH_JS)
        check(s1['t'] == 'ABC' and abs(s1['dr']) < 1 and abs(s1['db']) < 1, 'number pad: the ABC key is in the lower-right corner')
        pg.click('#kpad .kswitch')
        s2 = pg.evaluate(SWITCH_JS)
        check(s2['t'] == '123' and abs(s2['dr']) < 1 and abs(s2['db']) < 1, 'full keyboard: the 123 key is in the lower-right corner')
        check(all(abs(s1[k] - s2[k]) < 1.5 for k in ('x', 'y', 'w', 'h')), 'the switch key is in exactly the same spot on both (%s vs %s)' % ((round(s1['x']), round(s1['y']), round(s1['w'])), (round(s2['x']), round(s2['y']), round(s2['w']))))
        check(pg.is_visible('#kgrip') and pg.is_hidden('#kdock') and pg.is_hidden('#kresize'), 'docked: a grip to pull it out; no Dock button or resize handle')
        gb = pg.locator('#kgrip').bounding_box()
        pg.mouse.move(gb['x'] + gb['width'] / 2, gb['y'] + gb['height'] / 2); pg.mouse.down()
        pg.mouse.move(gb['x'] - 300, gb['y'] - 250, steps=8); pg.mouse.up()
        kbs = pg.evaluate('NAPKIN_DEBUG.keyboard()')
        kbb = pg.locator('#keys').bounding_box()
        check(kbs['float'] and 'float' in pg.get_attribute('#keys', 'class') and abs(kbb['x'] - kbs['x']) < 2 and abs(kbb['y'] - kbs['y']) < 2, 'dragging the grip undocks it and moves it (%d, %d)' % (kbs['x'], kbs['y']))
        check(pg.is_visible('#kdock') and pg.is_visible('#kresize') and pg.is_visible('#keys button[data-k="close"]'), 'floating: Dock button, resize handle and Close shown')
        saved = pg.evaluate('JSON.parse(localStorage.getItem("napkin_keys"))')
        check(saved['float'] and saved['x'] == kbs['x'] and saved['y'] == kbs['y'], 'its place is remembered on this device')
        s3 = pg.evaluate(SWITCH_JS)
        check(s3['t'] == '123' and abs(s3['dr']) < 1 and abs(s3['db']) < 1, 'floating: switch key still in the lower-right corner')
        fs0 = float(kbs['fs'].replace('px', '') or 0)
        rb = pg.locator('#kresize').bounding_box(); br0 = (kbb['x'] + kbb['width'], kbb['y'] + kbb['height'])
        pg.mouse.move(rb['x'] + 10, rb['y'] + 10); pg.mouse.down(); pg.mouse.move(rb['x'] - 110, rb['y'] - 90, steps=8); pg.mouse.up()
        k2 = pg.evaluate('NAPKIN_DEBUG.keyboard()'); kbb2 = pg.locator('#keys').bounding_box()
        fs1 = float(k2['fs'].replace('px', '') or 0)
        check(k2['w'] > kbs['w'] + 100 and k2['h'] > kbs['h'] + 80, 'the corner handle stretches it (%dx%d -> %dx%d)' % (kbs['w'], kbs['h'], k2['w'], k2['h']))
        check(abs(kbb2['x'] + kbb2['width'] - br0[0]) < 2 and abs(kbb2['y'] + kbb2['height'] - br0[1]) < 2, 'resizing keeps the lower-right corner (and the switch key) in place')
        check(fs1 > fs0 > 0, 'the keys grow with it (font %s -> %s)' % (fs0, fs1))
        rb = pg.locator('#kresize').bounding_box()
        pg.mouse.move(rb['x'] + 10, rb['y'] + 10); pg.mouse.down(); pg.mouse.move(rb['x'] + 900, rb['y'] + 900, steps=8); pg.mouse.up()
        k3 = pg.evaluate('NAPKIN_DEBUG.keyboard()')
        check(k3['w'] >= 240 and k3['h'] >= 220 and float(k3['fs'].replace('px', '')) < fs1, 'shrinks too, but not below a usable size (%dx%d)' % (k3['w'], k3['h']))
        shot(pg, 'desk_3c_keyboard_float')
        pg.click('#kpad button[data-k="Q"]')
        check(pg.text_content('#kshow').strip().endswith('Q'), 'floating keys still type')
        pg.click('#kdock')
        check('float' not in (pg.get_attribute('#keys', 'class') or '') and pg.is_hidden('#kdock') and not pg.evaluate('JSON.parse(localStorage.getItem("napkin_keys")).float'), 'Dock snaps it back (and remembers that)')
        s4 = pg.evaluate(SWITCH_JS)
        check(all(abs(s4[k] - s2[k]) < 1.5 for k in ('x', 'y', 'w', 'h')), 'docked again: switch key back in its usual spot')
        pg.click('#kpad .kswitch'); pg.click('#keys button[data-k="close"]')

        log('4c4. Hole tool (N-64): tapped, clearance, dowel; THRU or a depth; one callout per group; synced; in the request')
        def RCO(): return pg.evaluate('NAPKIN.holeCallouts(window.__remote.holeList()).map(c => c.text)')
        pg.evaluate(R + '.addStroke([[100, 400], [300, 400], [300, 520]], "k", "s")')
        pg.click('#hole')
        check(pg.is_visible('#holebar') and pg.evaluate('NAPKIN_DEBUG.mode()') == 'hole' and pg.is_hidden('#hfit') and pg.text_content('#hdepth') == 'THRU',
              'Hole pulls out its bar: Tapped M5 THRU to start (no fit choice unless Dowel)')
        for x in (160, 240, 320, 400): wtap(pg, x + 3, 200 - 2)
        check(wait_until(pg, 'window.__remote.holeList().length === 4', 5) and RCO() == ['4X M5x0.8 THRU'], '4 taps: 4 holes, one callout "4X M5x0.8 THRU" on the other device (%s)' % RCO())
        wtap(pg, 104, 397)
        hs = pg.evaluate('NAPKIN_DEBUG.holes()')
        check(any(h['x'] == 100 and h['y'] == 400 for h in hs), 'a tap near a line end snaps the hole onto it')
        pg.click('#holebar button[data-hk="w"]')
        check(pg.is_visible('#hfit') and pg.evaluate('[...document.querySelectorAll("#hsize option")].map(o => o.value).join()') == '3,4,5,6,8,10', 'Dowel: sizes 3 to 10 and a fit choice')
        pg.select_option('#hfit', 's'); pg.select_option('#hsize', '6')
        pg.click('#hdepth')
        check(pg.is_visible('#keys') and pg.is_visible('#kok'), 'Depth opens the keypad')
        pg.click('#kpad button[data-k="1"]'); pg.click('#kpad button[data-k="2"]'); pg.click('#kok')
        check(pg.text_content('#hdepth') == '12 mm deep' and pg.is_hidden('#keys'), 'OK: the depth button says 12 mm deep (a bare number is mm)')
        wtap(pg, 360, 480)
        check(wait_until(pg, 'window.__remote.holeList().length === 6', 5) and '\u00d86 DOWEL SLIP FIT x 12 DEEP' in RCO(), 'a dowel hole with its own callout: %s' % RCO())
        wtap(pg, 160, 200)
        check(pg.evaluate('NAPKIN_DEBUG.holeSet().edit') and pg.evaluate('NAPKIN_DEBUG.holeSet().k') == 't', 'tap a hole: the bar shows its group to change')
        pg.select_option('#hsize', 'M6')
        check(wait_until(pg, 'NAPKIN.holeCallouts(window.__remote.holeList()).some(c => c.text === "5X M6x1 THRU")', 5), 'changing it changes the whole group for everyone: %s' % RCO())
        pg.click('#holebar button[data-hk="c"]'); pg.select_option('#hsize', 'M4')
        wait_until(pg, 'NAPKIN.holeCallouts(window.__remote.holeList()).some(c => c.text === "5X \u00d84.5 CLEARANCE M4 THRU")', 5)
        check('5X \u00d84.5 CLEARANCE M4 THRU' in RCO(), 'Clearance M4 (normal fit 4.5): %s' % RCO())
        shot(pg, 'desk_3d_holes')
        pg.click('#move'); wdrag(pg, (400, 200), (400, 260))
        check(wait_until(pg, 'window.__remote.holeList().some(h => h.x === 400 && h.y === 260)', 5), 'Move drags a hole (the other device sees it)')
        pg.click('#erase'); pg.click('#erasebar button[data-ek="w"]'); wtap(pg, 400, 260)
        check(wait_until(pg, 'window.__remote.holeList().length === 5', 5) and '4X \u00d84.5 CLEARANCE M4 THRU' in RCO(), 'the eraser removes one hole; the count drops: %s' % RCO())
        n0 = pg.evaluate('window.__napkinFakeStore.get("napkin/rooms/%s/reqn")' % code) or 0
        pg.click('#go')
        check(wait_until(pg, 'window.__napkinFakeStore.get("napkin/rooms/%s/reqn") === %d' % (code, n0 + 1), 10), 'Make it 3D sends request %d' % (n0 + 1))
        rq = pg.evaluate('(() => { const r = window.__napkinFakeStore.get("napkin/rooms/%s/req/%d"); return {png: r.png, j: JSON.parse(r.j)}; })()' % (code, n0 + 1))
        hj = rq['j'].get('holes') or []
        cl = [h for h in hj if h['type'] == 'clearance']; dw = [h for h in hj if h['type'] == 'dowel']
        check(len(hj) == 5 and len(cl) == 4 and len({h['group'] for h in cl}) == 1 and cl[0]['size'] == 'M4' and cl[0]['fit'] == 'normal' and cl[0]['depth'] == 'THRU' and cl[0]['dia_mm'] == 4.5,
              'the request lists every hole: 4 clearance M4 in one group, THRU, 4.5 mm')
        check(dw and dw[0]['size'] == '\u00d86' and dw[0]['fit'] == 'slip' and dw[0]['depth'] == 12 and dw[0]['x_mm'] == 90 and dw[0]['y_mm'] == 120 and dw[0]['thread'] is None,
              'dowel: size, slip fit, depth 12, x_mm/y_mm = sketch px / 4 (%s)' % str(dw and (dw[0]['x_mm'], dw[0]['y_mm'])))
        check(pg.evaluate(BLUE_JS, rq['png']) > 100, 'the holes and callouts are drawn in the request picture')
        pen(pg)
        check(pg.is_hidden('#holebar'), 'another tool puts the hole bar away')
        mclick(pg, '#startOver'); pg.click('#cyes')
        check(wait_until(pg, '!window.__remote.holeList().length && !window.__remote.strokeList().length', 5), 'Start over removes the holes for everyone')

        log('4c5. tap typed text to change it (N-65)')
        pg.click('#type')
        if pg.text_content('#kpad .kswitch') == 'ABC': pg.click('#kpad .kswitch')
        for ch in 'BOLT': pg.click('#kpad button[data-k="%s"]' % ch)
        wtap(pg, 200, 300)
        check(wait_until(pg, 'window.__remote.labelList("s").some(l => l.text === "BOLT")', 5), 'typed text placed')
        wtap(pg, 215, 300)
        le = pg.evaluate('NAPKIN_DEBUG.labelEdit()')
        check(le and le['text'] == 'BOLT' and pg.is_visible('#keys') and pg.is_visible('#kok') and pg.is_visible('#kdel'), 'Type mode: tap the text: the keyboard opens with it loaded (OK, Delete)')
        pg.click('#kpad button[data-k="space"]'); pg.click('#kpad button[data-k="M"]'); pg.click('#kpad button[data-k="6"]')
        check(pg.evaluate('NAPKIN_DEBUG.labels()[0].text') == 'BOLT M6', 'the text changes on the sketch as it is typed')
        pg.click('#kok')
        check(wait_until(pg, 'window.__remote.labelList("s").length === 1 && window.__remote.labelList("s")[0].text === "BOLT M6"', 5), 'OK: changed in place for everyone (no second label)')
        pen(pg); wtap(pg, 215, 300)
        check(pg.evaluate('NAPKIN_DEBUG.labelEdit()') and pg.evaluate('NAPKIN_DEBUG.labelEdit().text') == 'BOLT M6' and not pg.evaluate('window.__remote.strokeList().length'), 'Draw mode: a tap on the text opens it too (no dot drawn)')
        pg.click('#keys button[data-k="close"]')
        check(pg.evaluate('window.__remote.labelList("s")[0].text') == 'BOLT M6' and pg.is_hidden('#keys'), 'Close keeps it as it was')
        wtap(pg, 215, 300); pg.click('#kdel')
        check(wait_until(pg, '!window.__remote.labelList("s").length', 5) and pg.is_hidden('#keys'), 'Delete removes it for everyone')
        pg.click('#type')
        for ch in 'AB': pg.click('#kpad button[data-k="%s"]' % ch)
        wtap(pg, 200, 300); wait_until(pg, 'window.__remote.labelList("s").length === 1', 5)
        wtap(pg, 210, 300); pg.click('#kpad button[data-k="⌫"]'); pg.click('#kpad button[data-k="⌫"]'); pg.press('body', 'Enter')
        check(wait_until(pg, '!window.__remote.labelList("s").length', 5), 'emptied and Enter: the text is removed')
        pg.click('#kpad .kswitch'); pg.click('#keys button[data-k="close"]')
        pen(pg)

        log('4c6. pen section, menus, shapes (N-66), Hand, Snap / Freeform, in | mm (N-67)')
        def SHP(): return pg.evaluate('window.__remote.shapeList().map(x => ({k: x.k, p: x.p, c: x.c}))')
        def lastreq():
            n = pg.evaluate('window.__napkinFakeStore.get("napkin/rooms/%s/reqn")' % code)
            return pg.evaluate('(() => { const r = window.__napkinFakeStore.get("napkin/rooms/%s/req/%d"); return {png: r.png, j: JSON.parse(r.j)}; })()' % (code, n))
        mclick(pg, '#startOver'); pg.click('#cyes'); mclick(pg, '#fit')
        pb, lb = pg.locator('#pens').bounding_box(), pg.locator('#left').bounding_box()
        top2d = pg.evaluate("parseFloat(getComputedStyle(document.getElementById('main')).getPropertyValue('--strip')) || 0")   # N-107: the pane's strip is on top
        check(pb['x'] + pb['width'] <= lb['x'] + lb['width'] + 1 and pb['x'] > lb['x'] + lb['width'] / 2 and pb['y'] < lb['y'] + top2d + 60,
              'the pen section is in the upper right of the sketch, under its strip (%d, %d in %d, %d %d wide)' % (pb['x'], pb['y'], lb['x'], lb['y'], lb['width']))
        rad = pg.evaluate('["black", "red", "shLine", "shRect", "shCircle", "hand"].map(i => getComputedStyle(document.getElementById(i)).borderRadius)')
        sz = pg.evaluate('["black", "red", "shLine", "shRect", "shCircle", "hand"].map(i => { const r = document.getElementById(i).getBoundingClientRect(); return Math.min(r.width, r.height); })')
        check(len(rad) == 6 and min(sz) >= 40 and pg.evaluate('NAPKIN_DEBUG.pens()') == ['black'], 'pencils, shapes and Hand are finger-sized buttons; the black pencil is on (%s)' % pg.evaluate('NAPKIN_DEBUG.pens()'))
        ub = pg.locator('#undo').bounding_box()
        check(ub['width'] >= 80 and ub['height'] >= 40 and ub['x'] > lb['x'] + lb['width'] / 2, 'Undo is big and in the pen section (%d x %d)' % (ub['width'], ub['height']))
        check(pg.is_hidden('#moreMenu') and pg.is_hidden('#clear') and pg.is_hidden('#startOver') and pg.is_hidden('#leave'), 'Clear, Start over and Leave are fenced off in menus')
        pg.click('#moreBtn')
        check(pg.is_visible('#startOver') and pg.is_visible('#leave') and pg.is_hidden('#clear') and 'open' in pg.get_attribute('#moreBtn', 'class'), 'the room menu (...) shows Start over and Leave; Clear is in the 2D menu')
        pg.click(M2D)
        check(pg.is_hidden('#moreMenu') and pg.is_visible('#clear') and pg.is_visible('#unit') and pg.is_visible('#layersBtn'), 'one menu at a time: the 2D menu shows Lengths, Layers ... Clear')
        x0, y0 = pad_xy(pg, 0.3, 0.8); pg.mouse.click(x0, y0)
        check(pg.is_hidden('#menu2d') and pg.evaluate('window.__remote.strokeList().length') == 0, 'a tap outside closes the menu (and leaves no ink)')
        # shapes, Snap on: corners snap to the 5 mm grid, then to shape points
        pg.click('#shRect')
        check(pg.evaluate('NAPKIN_DEBUG.mode()') == 'shape' and pg.evaluate('NAPKIN_DEBUG.pens()') == ['shRect'] and pg.text_content('#snap') == 'Snap', 'Rectangle tool on (lit); Snap is on')
        wdrag(pg, (101, 103), (279, 182))
        check(wait_until(pg, 'window.__remote.shapeList().length === 1', 5) and SHP()[0] == {'k': 'r', 'p': [[100, 100], [280, 180]], 'c': 'k'}, 'a rectangle, corners snapped to the grid, reaches the other device: %s' % SHP())
        check('Rectangle 45 x 20 mm' in pg.evaluate('NAPKIN_DEBUG.status()'), 'its size shows while drawing: %s' % pg.evaluate('NAPKIN_DEBUG.status()'))
        pg.click('#shCircle'); wdrag(pg, (402, 301), (441, 299))
        check(wait_until(pg, 'window.__remote.shapeList().length === 2', 5) and SHP()[1]['k'] == 'c' and SHP()[1]['p'] == [[400, 300], [440, 300]], 'a circle from its center out (snapped): %s' % SHP()[1:])
        pg.click('#shLine'); wdrag(pg, (283, 177), (397, 263))
        check(wait_until(pg, 'window.__remote.shapeList().length === 3', 5) and SHP()[2]['p'] == [[280, 180], [400, 260]], 'a line snaps to the rectangle corner and the circle top: %s' % SHP()[2:])
        pg.click('#snap')
        check(pg.text_content('#snap') == 'Freeform' and pg.evaluate('localStorage.getItem("napkin_snap")') == 'free', 'the toggle says Freeform (remembered)')
        wdrag(pg, (503, 503), (577, 551))
        wait_until(pg, 'window.__remote.shapeList().length === 4', 5)
        fp = SHP()[3]['p']
        check(abs(fp[0][0] - 503) < 1.5 and abs(fp[1][1] - 551) < 1.5 and fp[0][0] % 20 != 0, 'Freeform: the line goes exactly where dragged (%s)' % fp)
        pg.click('#undo')
        check(wait_until(pg, 'window.__remote.shapeList().length === 3', 5), 'Undo takes the last shape back (for everyone)')
        # Redo: lit only when something was undone; puts it back for everyone; Ctrl+Y and Ctrl+Shift+Z; a new change greys it
        rdb = pg.locator('#redo').bounding_box()
        check(abs(rdb['width'] - ub['width']) < 1 and abs(rdb['height'] - ub['height']) < 1 and (rdb['y'] > ub['y'] or rdb['x'] > ub['x']) and rdb['x'] > lb['x'] + lb['width'] / 2,
              'Redo is the same size as Undo, the next slot after it (T-2) in the pen section (%d x %d at %d, %d; Undo at %d, %d)' % (rdb['width'], rdb['height'], rdb['x'], rdb['y'], ub['x'], ub['y']))
        check(pg.is_enabled('#redo'), 'after Undo, Redo is lit')
        pg.click('#redo')
        check(wait_until(pg, 'window.__remote.shapeList().length === 4', 5) and SHP()[3]['p'] == fp, 'Redo puts the shape back where it was (for everyone)')
        check(wait_until(pg, 'document.getElementById("redo").disabled', 3), 'nothing left to redo: Redo is greyed')
        pg.keyboard.press('Control+z')
        check(wait_until(pg, 'window.__remote.shapeList().length === 3', 5) and pg.is_enabled('#redo'), 'Ctrl+Z undoes')
        pg.keyboard.press('Control+y')
        check(wait_until(pg, 'window.__remote.shapeList().length === 4', 5), 'Ctrl+Y redoes')
        pg.keyboard.press('Control+z'); wait_until(pg, 'window.__remote.shapeList().length === 3', 5)
        pg.keyboard.press('Control+Shift+z')
        check(wait_until(pg, 'window.__remote.shapeList().length === 4', 5), 'Ctrl+Shift+Z redoes')
        pg.click('#undo')
        check(wait_until(pg, 'window.__remote.shapeList().length === 3', 5) and pg.is_enabled('#redo'), 'Undo again: Redo lit')
        wtap(pg, 700, 520)
        check(pg.is_enabled('#redo') and pg.evaluate('window.__remote.shapeList().length') == 3, 'a tap on empty paper (nothing drawn) keeps Redo lit')
        pg.click('#snap')
        # dims and holes snap to shapes
        pg.click('#dim'); pg.click('#dimbar button[data-dk="s"]')
        wdrag(pg, (104, 96), (276, 104))
        D = pg.evaluate('NAPKIN_DEBUG.dims()')
        check(len(D) == 1 and D[0]['p'] == [[100, 100], [280, 100]] and D[0]['text'] == '45', 'a dim snaps to the rectangle corners (45): %s' % (D and D[0]))
        check(pg.is_disabled('#redo') and pg.evaluate('window.__remote.shapeList().length') == 3, 'a new dim empties Redo (greyed; the undone shape stays gone)')
        pg.click('#keys button[data-k="close"]')
        wtap(pg, 441, 300)
        D = pg.evaluate('NAPKIN_DEBUG.dims()')
        check(len(D) == 2 and D[1]['k'] == 'd' and D[1]['text'] == '\u00d820', 'Smart tap on a circle shape: its exact diameter (%s)' % (D[-1]['text']))
        pg.click('#keys button[data-k="close"]')
        pg.click('#hole'); wtap(pg, 405, 304)
        check(wait_until(pg, 'window.__remote.holeList().length === 1', 5) and pg.evaluate('window.__remote.holeList()[0].x') == 400 and pg.evaluate('window.__remote.holeList()[0].y') == 300,
              'a hole snaps to the circle center')
        # move and erase shapes
        pg.click('#move'); wdrag(pg, (100, 150), (120, 150))
        check(wait_until(pg, 'window.__remote.shapeList()[0].p[0][0] === 120', 5) and SHP()[0]['p'] == [[120, 100], [300, 180]], 'Move drags a shape (the other device sees it): %s' % SHP()[0])
        pg.click('#erase'); pg.click('#erasebar button[data-ek="w"]'); wtap(pg, 340, 220)
        check(wait_until(pg, 'window.__remote.shapeList().length === 2', 5) and [x['k'] for x in SHP()] == ['r', 'c'], 'the eraser removes a shape')
        # Hand: one finger looks around, no ink; a pencil goes back to drawing
        pg.click('#hand')
        check(pg.evaluate('NAPKIN_DEBUG.mode()') == 'hand' and pg.evaluate('NAPKIN_DEBUG.pens()') == ['hand'], 'Hand on (lit)')
        v0 = pg.evaluate('NAPKIN_DEBUG.view()'); x0, y0 = pad_xy(pg, 0.3, 0.7)
        pg.mouse.move(x0, y0); pg.mouse.down(); pg.mouse.move(x0 + 60, y0 + 30, steps=6); pg.mouse.up()
        v1 = pg.evaluate('NAPKIN_DEBUG.view()')
        check(pg.evaluate('window.__remote.strokeList().length') == 0 and len(SHP()) == 2 and abs(v1['x'] - v0['x'] - 60) < 2, 'Hand: a one-finger drag pans the sketch and leaves no ink')
        pg.click('#red')
        check(pg.evaluate('NAPKIN_DEBUG.mode()') == 'draw' and pg.evaluate('NAPKIN_DEBUG.color()') == 'r' and pg.evaluate('NAPKIN_DEBUG.pens()') == ['red'], 'tapping the red pencil leaves Hand: drawing in red')
        pg.click('#black'); mclick(pg, '#fit')
        # Make it 3D with shapes, a hole and dims but no freehand lines
        n0 = pg.evaluate('window.__napkinFakeStore.get("napkin/rooms/%s/reqn")' % code) or 0
        pg.click('#go')
        check(wait_until(pg, 'window.__napkinFakeStore.get("napkin/rooms/%s/reqn") === %d' % (code, n0 + 1), 10) and pg.evaluate('NAPKIN_DEBUG.status()') != 'Draw something first.',
              'Make it 3D with shapes and holes but no freehand lines is sent (no "Draw something first")')
        rq0 = lastreq(); j = rq0['j']
        nd = pg.evaluate('''(src) => new Promise(ok => { const im = new Image(); im.onload = () => { const c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
            const x = c.getContext('2d', {willReadFrequently: true}); x.drawImage(im, 0, 0); const d = x.getImageData(0, 0, c.width, c.height).data; let n = 0;
            for (let i = 0; i < d.length; i += 4) if (d[i] < 70 && d[i + 1] < 70 && d[i + 2] < 70 && d[i + 3] > 200) n++; ok(n); }; im.src = src; })''', rq0['png'])
        check(nd > 300, 'the shapes are drawn (black) in the request picture (%d dark px)' % nd)
        sh = {x['type']: x for x in j.get('shapes') or []}
        check(sh.get('rect', {}).get('x_mm') == 30 and sh['rect']['y_mm'] == 25 and sh['rect']['w_mm'] == 45 and sh['rect']['h_mm'] == 20, 'the request lists the rectangle exactly in mm: %s' % sh.get('rect'))
        check(sh.get('circle', {}).get('cx_mm') == 100 and sh['circle']['d_mm'] == 20 and j.get('unit') == 'mm' and len(j['raw_spec']['parts']) >= 1, 'and the circle (d 20 mm), the unit, a raw spec from the closed shapes')
        # in | mm: lengths typed and shown in the unit; holes stay metric
        mclick(pg, '#unit')
        check(pg.evaluate('NAPKIN_DEBUG.unit()') == 'in' and pg.evaluate('localStorage.getItem("napkin_unit")') == 'in' and pg.text_content('#unit .on') == 'in', 'in | mm: inches on (remembered on this device)')
        T = [d['text'] for d in pg.evaluate('NAPKIN_DEBUG.dims()')]
        check(T == ['1.772"', '\u00d80.787"'] and pg.text_content('#depthUnit') == 'in' and abs(float(pg.input_value('#depth')) - 6 / 25.4) < 0.001,
              'dims and the thickness switch to inches: %s, %s in' % (T, pg.input_value('#depth')))
        pg.click('#dim'); wdrag(pg, (124, 176), (296, 184))
        pg.click('#kpad button[data-k="2"]'); pg.click('#kok')
        check(wait_until(pg, 'window.__remote.dimList().length === 3', 5) and pg.evaluate('window.__remote.dimList()[2].v') == '2' and pg.evaluate('window.__remote.dimList()[2].u') == 'in'
              and pg.evaluate('NAPKIN_DEBUG.dims()[2].text') == '2"', 'a dim typed 2 in inch mode is 2" (kept with its unit)')
        pg.click('#hole'); pg.click('#hdepth'); pg.click('#kpad button[data-k="6"]')
        check(pg.text_content('#kshow') == '6 mm', 'hole depth keypad still shows mm in inch mode (holes are metric)')
        pg.click('#kok')
        check(pg.text_content('#hdepth') == '6 mm deep', 'hole depth stays 6 mm deep')
        pg.click('#hdepth'); pg.click('#kpad button[data-k="⌫"]'); pg.click('#kok'); pen(pg)
        pg.click('#shRect'); wdrag(pg, (420, 401), (471, 439))   # away from x = 400 (the circle center), which the toolbox's in-line snap would catch
        check('Rectangle 0.5 x 0.375 in' in pg.evaluate('NAPKIN_DEBUG.status()'), 'shape sizes show in inches (snapped to 1/8 in): %s' % pg.evaluate('NAPKIN_DEBUG.status()'))
        pg.click('#undo'); pen(pg)
        pg.click('#go')
        check(wait_until(pg, 'window.__napkinFakeStore.get("napkin/rooms/%s/reqn") === %d' % (code, n0 + 2), 10), 'Make it 3D in inch mode')
        j = lastreq()['j']; d2 = j['dims'][2]
        check(j['unit'] == 'in' and d2['value'] == 2 and d2['unit'] == 'in' and d2['value_mm'] == 50.8 and j['depth'] == 6 and j['shapes'][0]['w_mm'] == 45,
              'the request: unit in, the dim 2 in = 50.8 mm (value + unit), thickness and shapes still in mm')
        # property panel lengths in inches (a hole's stay mm)
        pg.evaluate("""(m) => window.__napkinFakeStore.client().ref('napkin/rooms/' + window.__napkinRoom.code + '/model').set(m)""",
                    {'name': 'post', 'note': 'units', 'mesh': {'format': 'glb', 'data': MESH['glb']}, 'features': MESH['glb_feats']})
        wait_until(pg, 'NAPKIN_DEBUG.features() !== null && NAPKIN_DEBUG.features().items.length > 2', 10)
        if not pg.evaluate('NAPKIN_DEBUG.features().open'): pg.click('#fthead')
        pg.click('#ftlist li[data-id="f4"]')
        fr = {f['key']: f for f in pg.evaluate('NAPKIN_DEBUG.prop().fields')}
        check(fr['radius']['value'] == '0.0787' and fr['radius']['unit'] == 'in', 'the panel shows Fillet1 R2 mm as 0.0787 in')
        pg.fill('#fpfields input[data-key="radius"]', '0.1'); pg.click('#fpapply')
        check(wait_until(pg, 'window.__napkinFakeStore.get("napkin/rooms/%s/reqn") === %d' % (code, n0 + 3), 5), 'Apply in inches sends an edit')
        e = lastreq()['j']
        check(e['changes']['radius'] == {'old': 2, 'new': 2.54, 'entered': {'value': 0.1, 'unit': 'in'}} and e['unit'] == 'in', 'the edit: radius 2 -> 2.54 mm, entered 0.1 in (%s)' % e['changes'])
        mclick(pg, '#unit')
        fr = {f['key']: f for f in pg.evaluate('NAPKIN_DEBUG.prop().fields')}
        check(fr['radius']['value'] == '2.54' and fr['radius']['unit'] == 'mm' and pg.evaluate('NAPKIN_DEBUG.dims()[2].text') == '50.8', 'back to mm: the panel value being changed and the 2" dim convert (2.54 mm, 50.8)')
        mclick(pg, '#unit')
        pg.locator('#ftlist li', has_text='Hole').first.click()
        hf = [f['unit'] for f in pg.evaluate('NAPKIN_DEBUG.prop().fields') if f['key'] in ('dia', 'depth')]
        check(hf and all(u == 'mm' for u in hf), 'a hole feature keeps mm in inch mode (%s)' % hf)
        pg.click('#fpclose'); mclick(pg, '#unit')
        check(pg.evaluate('NAPKIN_DEBUG.unit()') == 'mm', 'back to mm')
        mclick(pg, '#startOver'); pg.click('#cyes')
        check(wait_until(pg, '!window.__remote.shapeList().length && !window.__remote.dimList().length', 5), 'Start over removes the shapes for everyone')
        pen(pg)

        log('4d. background drawing: Photo, Open (picture, PDF), Paste, Set scale, Make it 3D, Remove, Start over')
        BGPX = '''async (pts) => { const im = new Image(); im.src = window.__remote.bg.src; await im.decode();
            const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
            const x = c.getContext('2d', {willReadFrequently: true}); x.drawImage(im, 0, 0);
            return pts.map(p => Array.from(x.getImageData(p[0], p[1], 1, 1).data.slice(0, 3))); }'''
        dark = lambda px: max(px) < 80
        light = lambda px: min(px) > 200
        def bgsrc(): return pg.evaluate('(window.__oldBg = window.__remote.bg ? window.__remote.bg.src : null, 1)')   # remember the whole picture text
        def wait_bg_change(old, t=20): return wait_until(pg, 'window.__remote.bg && window.__remote.bg.src !== window.__oldBg', t)
        def pick(btn, path):
            with pg.expect_file_chooser() as fc:
                mclick(pg, btn)
            fc.value.set_files(path)
        pg.click('#fileBtn')
        check(all(pg.is_visible('#' + i) for i in ('photo', 'open', 'paste', 'stl')) and pg.is_hidden('#setScale') and pg.is_hidden('#removeBg'),
              'pen holder: Photo, Open, Paste, Save STL in the File menu; Set scale and Remove only once there is a drawing')
        pg.click('#fileBtn')
        check(pg.is_hidden('#fileMenu'), 'tapping File again closes the menu')
        check(pg.get_attribute('#photoIn', 'accept') == 'image/*' and pg.get_attribute('#photoIn', 'capture') == 'environment',
              'Photo opens the camera on phones (accept image/*, capture environment); a file picker on desktop')
        # Photo: a big, noisy (photo-like) picture
        pick('#photo', FIX['noise'])
        check(wait_until(pg, 'window.__remote.bg && window.__remote.bg.w > 0', 20), 'Photo: the picture reaches the other device')
        bg = pg.evaluate('(() => { const b = window.__remote.bg; return {w: b.w, h: b.h, x: b.x, y: b.y, s: b.s, len: b.src.length, jpg: b.src.startsWith("data:image/jpeg")}; })()')
        check(bg['jpg'] and bg['w'] == 1600 and bg['h'] == 1200, 'stored as JPEG, 2400 x 1800 shrunk to %d x %d' % (bg['w'], bg['h']))
        check(bg['len'] < 4500000, 'noisy photo stays under the size cap (%d characters)' % bg['len'])
        vw = pg.evaluate('NAPKIN_DEBUG.view()'); pw, ph_ = pg.evaluate('[pad.clientWidth, pad.clientHeight]')
        X0, Y0 = -vw['x'] / vw['s'], -vw['y'] / vw['s']; X1, Y1 = X0 + pw / vw['s'], Y0 + ph_ / vw['s']
        bx1, by1 = bg['x'] + bg['w'] * bg['s'], bg['y'] + bg['h'] * bg['s']
        check(bg['x'] >= X0 - 1 and bg['y'] >= Y0 - 1 and bx1 <= X1 + 1 and by1 <= Y1 + 1 and (bx1 - bg['x'] > 0.9 * (X1 - X0) or by1 - bg['y'] > 0.9 * (Y1 - Y0)),
              'no scale yet: it fills the visible sketch area')
        check(pg.evaluate('!document.getElementById("setScale").hidden && !document.getElementById("removeBg").hidden'), 'Set scale and Remove background appear (File menu)')
        check(wait_until(pg, 'NAPKIN_DEBUG.bg() && NAPKIN_DEBUG.bg().w === 1600', 10), 'the pen holder sees it under the sketch')
        pg.click('#erase'); pg.click('#erasebar button[data-ek="w"]'); ex, ey = pad_xy(pg, 0.5, 0.5); pg.mouse.click(ex, ey); pg.mouse.click(ex + 30, ey + 10); pen(pg)
        check(pg.evaluate('!!window.__remote.bg'), 'the eraser does not touch the background')
        shot(pg, 'desk_5a_photo')
        # Open: a small PNG (never enlarged)
        old = bgsrc(); pick('#open', FIX['png'])
        check(wait_bg_change(old) and pg.evaluate('window.__remote.bg.w') == 300 and pg.evaluate('window.__remote.bg.h') == 200, 'Open PNG: 300 x 200 kept at its size')
        px = pg.evaluate(BGPX, [[150, 20], [150, 100]])
        check(px[0][2] > 150 and px[0][0] < 100 and light(px[1]), 'the picture is right (blue band on top, white below): %s' % px)
        # Open: a 1-page PDF
        old = bgsrc(); pick('#open', FIX['pdf1'])
        check(wait_bg_change(old, 40), 'Open PDF: page 1 reaches the other device (pdf.js %s)' % pg.text_content('#status')[:60])
        check(pg.evaluate('window.__remote.bg.w') == 1600 and pg.evaluate('window.__remote.bg.h') == 1200, 'PDF page drawn with its long side at 1600 px')
        px = pg.evaluate(BGPX, [[400, 800], [1200, 800]])
        check(dark(px[0]) and light(px[1]), 'PDF page 1 drawn (square on the left): %s' % px)
        check(pg.is_hidden('#pages'), 'a 1-page PDF asks no page number')
        # Open: a 2-page PDF -> pick page 2
        old = bgsrc(); pick('#open', FIX['pdf2'])
        check(wait_bg_change(old, 40) and wait_until(pg, '!document.getElementById("pages").hidden', 10) and '2 pages' in pg.text_content('#pmsg'),
              '2-page PDF: page 1 shows, and it asks which page (%s)' % pg.text_content('#pmsg'))
        shot(pg, 'desk_5b_pdf_pages')
        old = bgsrc(); pg.fill('#pnum', '2'); pg.click('#pgo')
        check(wait_bg_change(old, 20) and pg.is_hidden('#pages'), 'page 2 picked')
        px = pg.evaluate(BGPX, [[400, 800], [1200, 800]])
        check(light(px[0]) and dark(px[1]), 'PDF page 2 drawn (square on the right): %s' % px)
        # Paste: Ctrl+V of a picture (a clipboard event carrying an image file)
        old = bgsrc()
        pg.evaluate('''async () => { const c = document.createElement('canvas'); c.width = 120; c.height = 80; const x = c.getContext('2d');
            x.fillStyle = '#e00000'; x.fillRect(0, 0, 120, 80); const b = await new Promise(r => c.toBlob(r, 'image/png'));
            const dt = new DataTransfer(); dt.items.add(new File([b], 'grab.png', {type: 'image/png'}));
            document.dispatchEvent(new ClipboardEvent('paste', {clipboardData: dt, bubbles: true, cancelable: true})); }''')
        check(wait_bg_change(old) and pg.evaluate('window.__remote.bg.w') == 120, 'Ctrl+V of a screen grab becomes the background')
        px = pg.evaluate(BGPX, [[60, 40]])
        check(px[0][0] > 180 and px[0][1] < 80, 'pasted picture is right (red): %s' % px)
        pg.click('#type'); pg.keyboard.press('Control+v'); pg.wait_for_timeout(300)
        check('V' not in pg.text_content('#kshow'), 'Ctrl+V in Type mode does not type a "V"')
        pen(pg)
        # Paste button: blocked by the browser, then allowed
        ctx.clear_permissions()
        pg.evaluate('document.getElementById("status").textContent = ""')
        mclick(pg, '#paste')
        check(wait_until(pg, '/will not let the page read the clipboard/.test(document.getElementById("status").textContent)', 10),
              'Paste button, clipboard blocked: clear message (%s)' % pg.text_content('#status')[:80])
        ctx.grant_permissions(['clipboard-read', 'clipboard-write'], origin=BASE.rstrip('/'))
        wrote = pg.evaluate('''async () => { try { const c = document.createElement('canvas'); c.width = 90; c.height = 60; const x = c.getContext('2d');
            x.fillStyle = '#00b000'; x.fillRect(0, 0, 90, 60); const b = await new Promise(r => c.toBlob(r, 'image/png'));
            await navigator.clipboard.write([new ClipboardItem({'image/png': b})]); return 'ok'; } catch (e) { return String(e); } }''')
        old = bgsrc(); mclick(pg, '#paste')
        check(wrote == 'ok' and wait_bg_change(old, 10) and pg.evaluate('window.__remote.bg.w') == 90, 'Paste button with clipboard allowed: the picture becomes the background (%s)' % wrote)
        ctx.clear_permissions()
        # Set scale: tap 2 points, type 50 mm
        pg.evaluate('window.__napkinRoom.setBg({src: window.__remote.bg.src, x: 0, y: 0, s: 3, w: 90, h: 60})')
        wait_until(pg, 'window.__remote.bg.s === 3', 5)
        mclick(pg, '#setScale')
        check(pg.evaluate('NAPKIN_DEBUG.scaling()') == [] and 'tap 2 points' in pg.text_content('#status') and 'go' in pg.get_attribute('#setScale', 'class'), 'Set scale: lit up, asks for 2 taps')
        ns0 = pg.evaluate('Object.keys(window.__remote.strokes).length')
        ax, ay = pad_xy(pg, 0.25, 0.5); bx, by = pad_xy(pg, 0.65, 0.5)
        pg.mouse.click(ax, ay); pg.mouse.click(bx, by)
        P = pg.evaluate('NAPKIN_DEBUG.scaling()')
        check(len(P) == 2 and pg.is_visible('#keys') and pg.is_visible('#kok') and pg.evaluate('Object.keys(window.__remote.strokes).length') == ns0,
              'two taps picked (not drawn); keypad with OK opens')
        shot(pg, 'desk_5c_scale')
        pg.click('#kpad button[data-k="5"]'); pg.click('#kpad button[data-k="0"]'); pg.click('#kpad button[data-k="mm"]'); pg.click('#kok')
        import math
        dw = math.hypot(P[1][0] - P[0][0], P[1][1] - P[0][1]); want = 3 * 50 * 4 / dw
        b2 = pg.evaluate('window.__remote.bg')
        check(wait_until(pg, 'window.__remote.bg.sc', 5) and abs(b2['s'] - want) < 1e-6, 'scale set for everyone: s %.4f (expected %.4f), marked as true scale' % (b2['s'], want))
        u0 = ((P[0][0] - 0) / 3, (P[0][1] - 0) / 3)
        check(abs(b2['x'] + u0[0] * b2['s'] - P[0][0]) < 1 and abs(b2['y'] + u0[1] * b2['s'] - P[0][1]) < 1, 'the first point stays on the same spot of the drawing')
        check(pg.is_hidden('#keys') and pg.evaluate('NAPKIN_DEBUG.scaling()') is None and pg.evaluate('NAPKIN_DEBUG.mode()') == 'draw', 'back to Draw after OK')
        # Make it 3D over the drawing: composite + "markup over drawing"
        pg.click('#red')
        x1, y1 = pad_xy(pg, 0.3, 0.3); pg.mouse.move(x1, y1); pg.mouse.down(); pg.mouse.move(x1 + 90, y1 + 40, steps=8); pg.mouse.up()
        pg.click('#black')
        raw0 = pg.evaluate('JSON.stringify(window.__remote.raw)'); tag0 = pg.evaluate('NAPKIN_DEBUG.viewTag()')
        n0 = pg.evaluate('window.__napkinFakeStore.get("napkin/rooms/%s/reqn")' % code)
        pg.click('#go')
        check(wait_until(pg, 'window.__napkinFakeStore.get("napkin/rooms/%s/reqn") === %d' % (code, n0 + 1), 10), 'Make it 3D with a drawing sends request %d' % (n0 + 1))
        dreq = pg.evaluate('(() => { const r = window.__napkinFakeStore.get("napkin/rooms/%s/req/%d"); return {type: r.type, png: r.png.slice(0, 22), len: r.png.length, j: JSON.parse(r.j), jl: r.j.length}; })()' % (code, n0 + 1))
        j = dreq['j']
        check(dreq['type'] == 'markup' and j['over'] == 'drawing' and dreq['png'] == 'data:image/png;base64,', 'type markup, flag "over: drawing", PNG picture')
        check(j['png_px_per_mm'] == 4 and j['background']['scale_set'] and j['strokes'][0]['c'] == 'r' and dreq['jl'] < 20000,
              'composite at 1:1 (4 px = 1 mm), scale flag, red mark; no background picture in the text (%d chars)' % dreq['jl'])
        bx0, by0 = j['origin_px']; bgj = j['background']
        check(bx0 <= bgj['x'] and by0 <= bgj['y'] and bx0 + j['image_w'] >= bgj['x'] + bgj['w'] * bgj['s'] - 1, 'the picture frame holds the whole drawing (%d x %d px)' % (j['image_w'], j['image_h']))
        check(pg.evaluate('JSON.stringify(window.__remote.raw)') == raw0 and pg.evaluate('NAPKIN_DEBUG.viewTag()') == tag0, 'no gray 3D shape made from the redlines')
        check(wait_until(pg, 'NAPKIN_DEBUG.building() && NAPKIN_DEBUG.building().text === "Claude is building..."', 5), 'markup over a drawing also shows "Claude is building..."')
        # a fitted (not scaled) drawing: the sheet is made at the drawing's own resolution, so its text stays readable
        old = bgsrc(); pick('#photo', FIX['noise']); wait_bg_change(old)
        pg.click('#go')
        check(wait_until(pg, 'window.__napkinFakeStore.get("napkin/rooms/%s/reqn") === %d' % (code, n0 + 2), 30), 'Make it 3D right after Photo (fitted, not scaled) sends')
        fit = pg.evaluate('(() => { const r = window.__napkinFakeStore.get("napkin/rooms/%s/req/%d"); const j = JSON.parse(r.j); return {k: j.png_px_per_mm, w: j.image_w, h: j.image_h, s: j.background.s, sc: j.background.scale_set, len: r.png.length}; })()' % (code, n0 + 2))
        # the noisy test photo hardly compresses, so here the size cap (not the drawing's pixels) sets the final size
        check(fit['k'] > 4 and (fit['w'] >= 1600 or fit['len'] > 3500000) and fit['len'] < 5000000 and fit['sc'] is False,
              'readable sheet: %d x %d px, %.2f px per mm (more than 1:1), %d characters, scale not set' % (fit['w'], fit['h'], fit['k'], fit['len']))
        # Set scale on a touch screen: a two-finger pinch must not leave a point
        mclick(pg, '#setScale')
        pg.evaluate('''() => { const pad = document.getElementById('pad'), r = pad.getBoundingClientRect();
            const ev = (t, id, x) => pad.dispatchEvent(new PointerEvent(t, {pointerId: id, pointerType: 'touch', isPrimary: id === 11, clientX: r.left + x, clientY: r.top + 100, bubbles: true}));
            ev('pointerdown', 11, 100); ev('pointerdown', 12, 200); ev('pointermove', 12, 260); ev('pointerup', 11, 100); ev('pointerup', 12, 260); }''')
        check(pg.evaluate('NAPKIN_DEBUG.scaling()') == [], 'Set scale: a two-finger pinch adds no point')
        mclick(pg, '#setScale')
        check(pg.evaluate('NAPKIN_DEBUG.scaling()') is None and not pg.evaluate('window.__remote.bg.sc'), 'tapping Set scale again cancels it')
        n0 += 1
        # size cap: a noisy photo blown up by Set scale still sends under the database limit
        mclick(pg, '#setScale'); pg.mouse.click(ax, ay); pg.mouse.click(bx, by)
        for k_ in '2000': pg.click('#kpad button[data-k="%s"]' % k_)
        pg.keyboard.press('Enter')
        check(wait_until(pg, 'window.__remote.bg.sc', 5), 'Enter on the keyboard also sets the scale')
        pg.click('#go')
        check(wait_until(pg, 'window.__napkinFakeStore.get("napkin/rooms/%s/reqn") === %d' % (code, n0 + 2), 30), 'a huge marked-up photo is still sent')
        big = pg.evaluate('(() => { const r = window.__napkinFakeStore.get("napkin/rooms/%s/req/%d"); const j = JSON.parse(r.j); return {len: r.png.length, k: j.png_px_per_mm, w: j.image_w, h: j.image_h}; })()' % (code, n0 + 2))
        check(big['len'] < 5000000 and big['k'] < 4 and max(big['w'], big['h']) <= 4000, 'size cap: picture %d characters (< 5,000,000), %.2f px per mm, %d x %d px' % (big['len'], big['k'], big['w'], big['h']))
        shot(pg, 'desk_5d_scaled')
        # Remove background; Start over also clears it
        nmarks = pg.evaluate('window.__remote.strokeList().length')
        mclick(pg, '#removeBg')
        check(wait_until(pg, '!window.__remote.bg', 5) and pg.evaluate('window.__remote.strokeList().length') == nmarks and pg.evaluate('document.getElementById("setScale").hidden'), 'Remove background: gone for everyone, marks stay')
        pick('#open', FIX['png']); wait_until(pg, '!!window.__remote.bg', 20)
        mclick(pg, '#startOver'); pg.click('#cyes')
        check(wait_until(pg, '!window.__remote.bg && !window.__remote.strokeList().length', 5) and not pg.evaluate('window.__napkinFakeStore.get("napkin/rooms/%s/bg")' % code), 'Start over clears the background too')
        check(pg.evaluate('!window.__remote.canDraw()') and pg.evaluate('(() => { try { window.__remote.setBg({src: "data:,", s: 1}); return "no error"; } catch (e) { return e.message; } })()') == 'nopen',
              'without the pen another device cannot set the background')

        log('5. pass the pen')
        pg.click('#penChip'); pg.click('#plist button:has-text("Remote Two")')
        check(pg.evaluate('window.__remote.canDraw()') and pg.text_content('#penChip') == 'Pen: Remote Two \u00b7 2 here', 'pen passed by name')
        check(pg.is_disabled('#black') and pg.is_hidden('#go') and pg.is_hidden('#clear') and pg.is_hidden('#depth'), 'without the pen: the tools are greyed, Make it 3D and Clear are gone (M-1)')
        check(pg.is_visible('#shRect') and pg.is_disabled('#shRect') and pg.is_disabled('#hand') and pg.is_disabled('#undo') and pg.is_disabled('#redo') and pg.is_enabled('#fit'), 'viewer: the 2D toolbar shows greyed; Reset view still works (M-1)')
        pg.click('#moreBtn')
        check(pg.is_visible('#leave') and pg.is_hidden('#clear') and pg.is_hidden('#startOver'), 'viewer: the room menu has Leave only')
        pg.click('#fileBtn')
        check(pg.is_visible('#stl') and pg.is_hidden('#photo'), 'viewer: the File menu has Save STL only')
        pg.click('#fileBtn')
        n0 = pg.evaluate('Object.keys(%s.strokes).length' % R)
        v0 = pg.evaluate('NAPKIN_DEBUG.view()')
        x1, y1 = pad_xy(pg, 0.5, 0.5)
        pg.mouse.move(x1, y1); pg.mouse.down(); pg.mouse.move(x1 + 100, y1 + 50, steps=5); pg.mouse.up()
        v1 = pg.evaluate('NAPKIN_DEBUG.view()')
        check(pg.evaluate('Object.keys(%s.strokes).length' % R) == n0 and abs(v1['x'] - v0['x'] - 100) < 2, 'without the pen a drag looks around instead of drawing')
        pg.mouse.move(x1, y1); pg.mouse.wheel(0, -300)
        check(pg.evaluate('NAPKIN_DEBUG.view().s') > v1['s'], 'everyone zooms their own view (wheel)')
        pg.evaluate('window.__remote.addStroke([[0,0],[40,0],[40,40],[0,40]])')
        check(pg.evaluate('Object.keys(%s.strokes).length' % R) == n0 + 1, "the other device draws and it shows here")
        b = pg.evaluate(BAR_JS)
        check(bar_ids(b) == VIEWER, 'without the pen the bar shows only viewer controls: %s' % bar_ids(b))
        check(b['rows'] == 1, 'viewer bar fits in one row on a wide screen (%d)' % b['rows'])
        log('5b. Request pen (this device asks, the holder answers)')
        me_id = pg.evaluate(R + '.me.id')
        check(pg.is_visible('#reqPen') and pg.text_content('#reqPen') == 'Request pen' and not pg.is_visible('#takePen'), '"Request pen" on the bar')
        pg.click('#reqPen')
        check(wait_until(pg, 'window.__remote.penRequests().length === 1', 5) and pg.evaluate('window.__remote.penRequests()[0].n') == 'Tester One', 'the holder gets the request with the name')
        rq = pg.evaluate('window.__napkinFakeStore.get("napkin/rooms/%s/rq/" + %s)' % (code, json.dumps(me_id)))
        check(sorted(rq.keys()) == ['at', 'n'] and len(json.dumps(rq)) < 60, 'request stored small (name + time): %s' % json.dumps(rq))
        check(pg.text_content('#reqPen') == 'Pen requested' and pg.is_disabled('#reqPen'), 'button shows "Pen requested" while waiting')
        pg.evaluate('window.__remote.answerRequest(%s, false)' % json.dumps(me_id))
        check(wait_until(pg, 'document.getElementById("reqPen").textContent === "Not now"', 5) and 'Not now' in pg.text_content('#status'), 'Not now: this device sees "Not now" (%s)' % pg.text_content('#status'))
        check(wait_until(pg, 'document.getElementById("reqPen").textContent === "Request pen" && !document.getElementById("reqPen").disabled', 8), 'a few seconds later it can ask again')
        pg.click('#reqPen')
        wait_until(pg, 'window.__remote.penRequests().length === 1', 5)
        pg.evaluate('window.__remote.answerRequest(%s, true)' % json.dumps(me_id))
        check(pg.is_enabled('#black') and pg.text_content('#penChip').startswith('Pen: you'), 'pen came back (Pass pen on the request)')
        b = pg.evaluate(BAR_JS)
        check(all(i in bar_ids(b) for i in HOLDER_ONLY) and 'reqPen' not in b['ids'], 'with the pen the full toolbar is back: %s' % bar_ids(b))
        check(not pg.evaluate('window.__napkinFakeStore.get("napkin/rooms/%s/rq")' % code), 'requests cleared when the pen changed hands')

        log('5c. Request pen (others ask this device: notice, queue, Not now, Pass pen)')
        pg.evaluate('''async (code) => { window.__third = await NAPKIN.openRoom(window.__napkinFakeStore.client(),
            {mode: 'join', code, me: {id: 'dThird', name: 'Third Device'}, TS: NAPKIN.FAKE_TS}); }''', code)
        check(not pg.is_visible('#asks'), 'no notice before anyone asks')
        pg.evaluate('window.__remote.requestPen()')
        check(wait_until(pg, '!document.getElementById("asks").hidden', 5) and pg.text_content('#asks .ask span') == 'Remote Two wants the pen', 'notice in the corner: "%s"' % pg.text_content('#asks .ask span'))
        nb, mb = pg.locator('#asks').bounding_box(), pg.locator('#main').bounding_box()
        check(nb['width'] < 400 and nb['x'] + nb['width'] <= mb['x'] + mb['width'] and nb['y'] < mb['y'] + 60, 'notice is small, top-right corner of the panes')
        pg.wait_for_timeout(20); pg.evaluate('window.__third.requestPen()')
        rows = pg.locator('#asks .ask span').all_text_contents()
        check(rows == ['Remote Two wants the pen', 'Third Device wants the pen'], 'several requests: a queue, oldest first %s' % rows)
        shot(pg, 'desk_4_requests')
        pg.click('#asks .ask[data-id="dRemote"] button.notnow')
        check(pg.evaluate('window.__remote.myRequest() && window.__remote.myRequest().no') and pg.locator('#asks .ask span').all_text_contents() == ['Third Device wants the pen'], 'Not now: requester told, dropped from the queue')
        pg.evaluate('window.__third.leave()')
        check(wait_until(pg, 'document.getElementById("asks").hidden', 5) and not pg.evaluate('window.__napkinFakeStore.get("napkin/rooms/%s/rq/dThird")' % code), 'requester leaves: request cleared, notice gone')
        pg.evaluate('window.__remote.dropRequest().then(() => window.__remote.requestPen())')
        wait_until(pg, '!document.getElementById("asks").hidden', 5)
        pg.click('#asks button.pass')
        check(pg.evaluate('window.__remote.canDraw()') and pg.is_hidden('#asks') and not pg.evaluate('window.__napkinFakeStore.get("napkin/rooms/%s/rq")' % code), 'Pass pen: the requester has the pen; notice and requests cleared')
        check(pg.is_disabled('#black') and pg.is_visible('#reqPen'), 'after passing, the tools grey out and the bar shows the viewer controls')
        pg.evaluate('window.__remote.passPen("%s")' % me_id)
        check(pg.is_enabled('#black') and pg.text_content('#penChip').startswith('Pen: you'), 'pen came back')
        nd = len(dialogs)
        pg.click(M2D); pg.click('#clear'); pg.wait_for_timeout(200)
        check(pg.is_hidden('#confirm') and len(dialogs) == nd and pg.evaluate('Object.keys(window.__remote.strokes).length') > 0 and 'Hold Clear' in pg.evaluate('NAPKIN_DEBUG.status()'),
              'Clear (last in the 2D menu): a tap does nothing but say to hold it')
        mclick(pg, '#clear')
        check(wait_until(pg, 'Object.keys(window.__remote.strokes).length === 0', 5) and len(dialogs) == nd, 'held: it empties the sketch everywhere, no question (Undo brings it back)')

        log('6. layout: the divider; a floating window (N-107; the full set: checks/panes_check.py)')
        def bb(sel): return pg.locator(sel).bounding_box()
        def inside(a, m): return a['x'] >= m['x'] - 1 and a['y'] >= m['y'] - 1 and a['x'] + a['width'] <= m['x'] + m['width'] + 1 and a['y'] + a['height'] <= m['y'] + m['height'] + 1
        def pdrag(sel, dx, dy, fx=0.5):
            g = bb(sel); x0, y0 = g['x'] + g['width'] * fx, g['y'] + g['height'] / 2
            pg.mouse.move(x0, y0); pg.mouse.down(); pg.mouse.move(x0 + dx, y0 + dy, steps=8); pg.mouse.up()
        L0 = pg.evaluate('NAPKIN_DEBUG.panes()')
        lw0 = bb('#left')['width']
        db = bb('#divider')
        pg.mouse.move(db['x'] + db['width'] / 2, db['y'] + db['height'] / 2); pg.mouse.down()
        pg.mouse.move(db['x'] - 250, db['y'] + db['height'] / 2, steps=5); pg.mouse.up()
        lw1 = bb('#left')['width']
        check(lw1 < lw0 - 200, 'dragging the divider resizes the panes (%d -> %d px)' % (lw0, lw1))
        cw = pg.evaluate('document.getElementById("pad").width')
        check(abs(cw - lw1 * pg.evaluate('devicePixelRatio || 1')) < 3, 'sketch canvas follows the new size')
        pg.evaluate("NAPKIN_DEBUG.paneLayout({one: '2d', fl: {'3d': true}})")
        lb, rb, mb = bb('#left'), bb('#right'), bb('#main')
        check(lb['width'] > 1200 and rb['width'] < 500 and inside(rb, mb), 'a floating 3D window over the sketch that fills the page')
        check(pg.evaluate('getComputedStyle(document.getElementById("right")).pointerEvents') == 'auto', 'the window takes its own touches (they never reach the pane behind)')
        shot(pg, 'desk_3_float')
        nstrokes = pg.evaluate('Object.keys(window.__remote.strokes).length')
        r0 = bb('#right'); pdrag('#right .pipgrip', -(r0['x'] - mb['x']) / 2, mb['height'] / 4)
        r1 = bb('#right')
        check(abs(r1['x'] - (r0['x'] - (r0['x'] - mb['x']) / 2)) < 3 and abs(r1['y'] - (r0['y'] + mb['height'] / 4)) < 3 and abs(r1['width'] - r0['width']) < 2,
              'dragging its grip (away from the side edges) moves the window (%d, %d -> %d, %d)' % (r0['x'], r0['y'], r1['x'], r1['y']))
        check(pg.evaluate('Object.keys(window.__remote.strokes).length') == nstrokes, 'moving it draws nothing on the sketch under it')
        saved = pg.evaluate('JSON.parse(localStorage.getItem("napkin_panes")).box.land["3d"]')
        check(saved and abs(saved['x'] - (r1['x'] - mb['x'])) < 2 and abs(saved['y'] - (r1['y'] - mb['y'])) < 2, 'its place is kept on this device')
        pdrag('#right .pipsize', -160, -90)
        r2 = bb('#right'); pb = pg.evaluate('NAPKIN_DEBUG.pip()')
        check(r2['width'] > r1['width'] + 150 and r2['height'] > r1['height'] + 80, 'the corner handle stretches it (%dx%d -> %dx%d)' % (r1['width'], r1['height'], r2['width'], r2['height']))
        check(abs(r2['x'] + r2['width'] - r1['x'] - r1['width']) < 2 and abs(r2['y'] + r2['height'] - r1['y'] - r1['height']) < 2, 'resizing keeps the lower-right corner in place')
        check(abs(pb['aspect'] - pb['view'][0] / pb['view'][1]) < 0.01, 'the 3D view inside fits it (aspect %.2f)' % pb['aspect'])
        pdrag('#right .pipsize', -3000, -3000, fx=0.3)
        r3, mb = bb('#right'), bb('#main')
        check(r3['width'] <= mb['width'] * 0.9 + 2 and r3['height'] <= mb['height'] * 0.9 + 2 and inside(r3, mb), 'stretching stops at 90%% of the work area (%dx%d)' % (r3['width'], r3['height']))
        pdrag('#right .pipsize', 3000, 3000, fx=0.3)
        r4 = bb('#right')
        check(r4['width'] >= 159 and r4['height'] >= 109 and inside(r4, mb), 'shrinking stops at a usable size (%dx%d)' % (r4['width'], r4['height']))
        vp = pg.viewport_size
        pg.set_viewport_size({'width': 700, 'height': 600}); pg.wait_for_timeout(300)
        check(inside(bb('#right'), bb('#main')), 'the screen gets smaller: the window stays fully on screen')
        pg.set_viewport_size(vp); pg.wait_for_timeout(300)

        log('6c. the small window only looks (pan / zoom / turn); tools work in a pane that fills its space (Mike 12/17)')
        R_ = 'window.__napkinRoom'
        pg.evaluate(RING, code)
        check(wait_until(pg, 'NAPKIN_DEBUG.modelParts() === 1', 10), 'a model in the small 3D window for these checks')
        def counts(): return pg.evaluate('[%s.strokeList().length, %s.shapeList().length, %s.holeList().length, %s.labelList().length, %s.dimList().length, Object.keys(window.__remote.strokes).length]' % ((R_,) * 5))
        def sdrag(sel, dx, dy, fx=0.5, fy=0.6):
            g = bb(sel); x0, y0 = g['x'] + g['width'] * fx, g['y'] + g['height'] * fy
            pg.mouse.move(x0, y0); pg.mouse.down(); pg.mouse.move(x0 + dx, y0 + dy, steps=8); pg.mouse.up(); return x0, y0
        pdrag('#right .pipsize', -200, -120, fx=0.3)
        rs = bb('#right')
        check(pg.evaluate('(() => { const e = document.elementFromPoint(%f, %f); return !!(e && e.closest("#right")); })()' % (rs['x'] + rs['width'] / 2, rs['y'] + rs['height'] * 0.6)),
              'a touch on the small 3D window lands on it, not on the sketch behind')
        c0, cv0 = counts(), pg.evaluate('NAPKIN_DEBUG.camView()')
        sdrag('#right', 60, 20)
        cv1 = pg.evaluate('NAPKIN_DEBUG.camView()')
        check(counts() == c0 and max(abs(a - b) for a, b in zip(cv0['dir'], cv1['dir'])) > 0.01, 'a drag on the small 3D window turns it and draws nothing on the sketch behind (%s)' % (counts(),))
        pg.mouse.move(rs['x'] + rs['width'] / 2, rs['y'] + rs['height'] * 0.6); pg.mouse.wheel(0, -300); pg.wait_for_timeout(300)
        check(pg.evaluate('NAPKIN_DEBUG.camView().dist') < cv1['dist'] - 0.01, 'the wheel zooms the small 3D window')
        pg.evaluate('NAPKIN_DEBUG.setStatus("-")')
        fxy = pg.evaluate('''(b) => { for (let j = 4; j < 18; j++) for (let i = 2; i < 18; i++) { const x = b.x + b.width * i / 20, y = b.y + b.height * j / 20;
            if (NAPKIN_DEBUG.pickAt(x, y)) return {x, y}; } return null; }''', rs)
        if fxy: pg.mouse.click(fxy['x'], fxy['y'])
        pg.wait_for_timeout(300)
        check(fxy is not None and pg.evaluate('NAPKIN_DEBUG.status()') == '-' and pg.evaluate('NAPKIN_DEBUG.prop()') is None and counts() == c0,
              'a click on the model in the small window picks no surface (at %s; status %s)' % (fxy, pg.evaluate('NAPKIN_DEBUG.status()')))
        pg.evaluate("NAPKIN_DEBUG.paneLayout({one: '3d', fl: {'2d': true}})")
        check(pg.evaluate('document.getElementById("left").classList.contains("small")'), 'the sketch as the small window')
        for tool in ('#black', '#erase', '#shRect', '#move', '#dim', '#hole', '#type'):
            pg.evaluate('document.querySelector(%s).click()' % json.dumps(tool))   # the toolbar is hidden in the small sketch: pick the tool by script
            v0 = pg.evaluate('NAPKIN_DEBUG.view()'); d0 = pg.evaluate('NAPKIN_DEBUG.dims().length'); c0 = counts()
            sdrag('#left', -40, -25, 0.4, 0.55)
            pg.mouse.click(bb('#left')['x'] + bb('#left')['width'] * 0.5, bb('#left')['y'] + bb('#left')['height'] * 0.6)
            v1 = pg.evaluate('NAPKIN_DEBUG.view()')
            check(counts() == c0 and pg.evaluate('NAPKIN_DEBUG.dims().length') == d0 and abs(v1['x'] - v0['x'] + 40) < 2 and abs(v1['y'] - v0['y'] + 25) < 2
                  and (tool == '#type' or pg.is_hidden('#keys')), 'small sketch with %s: a drag pans it, a tap adds nothing (no ink, shape, dim, hole or text)' % tool)
        pg.evaluate('document.getElementById("black").click()')
        lsm = bb('#left'); s0 = pg.evaluate('NAPKIN_DEBUG.view().s')
        pg.mouse.move(lsm['x'] + lsm['width'] / 2, lsm['y'] + lsm['height'] * 0.6); pg.mouse.wheel(0, -200); pg.wait_for_timeout(200)
        check(pg.evaluate('NAPKIN_DEBUG.view().s') > s0, 'the wheel zooms the small sketch')
        check(pg.evaluate('(() => { const e = document.elementFromPoint(%f, %f); return !!(e && e.closest("#left")); })()' % (lsm['x'] + lsm['width'] / 2, lsm['y'] + lsm['height'] * 0.6)),
              'the small sketch takes the touch (the 3D pane behind does not turn)')
        pg.evaluate("NAPKIN_DEBUG.paneLayout({one: '2d', fl: {'3d': true}})")
        n0 = pg.evaluate('Object.keys(window.__remote.strokes).length')
        draw_loop(pg, 0.2, 0.4, 0.08)
        check(wait_until(pg, 'Object.keys(window.__remote.strokes).length === %d' % (n0 + 1), 5), 'the big sketch still draws with the 3D window floating')
        pg.click('#undo')
        check(wait_until(pg, 'Object.keys(window.__remote.strokes).length === %d' % n0, 5), 'Undo takes it back')
        pg.evaluate('(L) => NAPKIN_DEBUG.paneLayout(L)', L0)
        check(not pg.evaluate('document.getElementById("right").classList.contains("small")') and pg.is_visible('#divider'), 'back to the halves')
        mclick(pg, '#fs'); pg.wait_for_timeout(300)
        check(pg.text_content('#fs') in ('Hide browser bars', 'Show browser bars'), 'Hide browser bars clicked without an error (headless browser)')

        log('7. leaving')
        mclick(pg, '#leave')
        check(pg.is_visible('#start') and pg.input_value('#code') == code, 'Leave goes back to the start screen with the code filled in')
        old_id = pg.evaluate('sessionStorage.getItem("napkin_device")')
        check(pg.evaluate('!window.__remote.people["%s"] && window.__remote.canTakePen()' % old_id), 'the other device sees them go and may take the pen')
        # N-53: back under the same name in a new session (a new id): the pen comes back by itself
        pg.evaluate('sessionStorage.removeItem("napkin_device")')
        pg.click('#joinBtn')
        check(wait_until(pg, '%s && %s.me.id !== "%s" && %s.canDraw()' % (R, R, old_id, R), 5), 'rejoin under the same name in a new session: the pen comes back')
        check(wait_until(pg, 'NAPKIN_DEBUG.status() === "Welcome back: the pen is yours again."', 3) and pg.is_visible('#black') and pg.evaluate('window.__remote.penName()') == 'Tester One',
              'a "Welcome back" line, the full toolbar, and the other device sees Tester One with the pen')
        mclick(pg, '#leave')
        check('room=' not in pg.url, 'Leave takes ?room= off the address, so a reload stays out (%s)' % pg.url)
        pg.reload(wait_until='load')
        check(wait_until(pg, '!document.getElementById("gBtn").disabled', 5) and pg.is_visible('#gBtn') and pg.is_hidden('#app'), 'after a reload (test database gone): sign in again, not back in the room')
        # a second tab in the same browser is a second person
        t2 = ctx.new_page(); watch(t2, 'tab2')
        t2.goto(BASE + 'index.html?fake=1', wait_until='load')
        id1 = old_id
        check(new_room(t2, 'Tab Two'), 'second tab: its own account and room')
        id2 = t2.evaluate('window.__napkinRoom.me.id')
        check(id2 and id2 != id1, 'each browser tab has its own id (%s vs %s)' % (id1, id2))
        # leave, then a different room: the old model must not stay on screen
        t2.evaluate('''(code) => window.__napkinFakeStore.client().ref('napkin/rooms/' + code + '/model').set({note: 'first room', parts: [{circle: {cx: 0, cy: 0, r: 5}, depth: 2}]})''', t2.evaluate('window.__napkinRoom.code'))
        check(wait_until(t2, 'typeof NAPKIN_DEBUG !== "undefined" && NAPKIN_DEBUG.modelParts() === 1', 20), 'first room shows its model')
        mclick(t2, '#leave'); t2.click('#newBtn')
        wait_until(t2, '!document.getElementById("app").hidden', 15)
        check(t2.evaluate('NAPKIN_DEBUG.modelParts()') == 0 and t2.evaluate('NAPKIN_DEBUG.note()') == '', 'after Leave, a new room starts with an empty 3D view')
        t2.close()
        ctx.close()

        log('8. phone, portrait')
        ph = no_live_db(br.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, device_scale_factor=2))
        pp = ph.new_page(); watch(pp, 'phone')
        pp.goto(BASE + 'index.html?fake=1&room=abcd', wait_until='load')
        check(wait_until(pp, 'document.getElementById("siMsg").textContent === "Sign in to join room ABCD."', 5) and pp.is_hidden('#app'), 'a shared link asks to sign in first (%s)' % pp.text_content('#siMsg'))
        shot(pp, 'phone_1_start')
        google(pp, 'Phone User'); pp.tap('#gBtn')
        check(wait_until(pp, 'document.getElementById("startMsg").textContent === "No room with that code. Check the letters."', 10) and pp.is_visible('#newBtn'),
              'signed in: it tries that room (none here: a clear message, Start new drawing still there)')
        pp.tap('#newBtn')
        check(wait_until(pp, 'window.__napkinRoom && !document.getElementById("app").hidden', 15), 'room started on the phone')
        wait_until(pp, 'typeof NAPKIN_DEBUG !== "undefined"', 20)
        lb, rb = pp.locator('#left').bounding_box(), pp.locator('#right').bounding_box()
        check(lb['y'] + lb['height'] <= rb['y'] + 1 and lb['width'] > 380 and rb['height'] > 200, 'portrait: sketch on top, 3D below')
        b = bar_fits(pp, '390 px phone, pen holder')
        check(all(i in bar_ids(b) for i in HOLDER_ONLY + VIEWER[:2] + ['fileBtn', 'moreBtn']), '390 px: every holder button on screen (%d rows)' % b['rows'])
        check(b['rows'] <= 3, '390 px pen holder bar: %d rows (was 5), bar %d px' % (b['rows'], b['h']))
        check(b['statusIn'] and b['rowsAll'] <= 3 and b['head'] == b['h'] and b['head'] <= 112, '390 px: the status line shares the bar\'s last row (header %d px, was 137)' % b['head'])
        pb = pp.locator('#pens').bounding_box(); lb2 = pp.locator('#left').bounding_box()
        check(pb and pb['x'] + pb['width'] <= lb2['x'] + lb2['width'] + 1 and pb['y'] >= lb2['y'] - 1 and pb['x'] > lb2['x'] + lb2['width'] / 2,
              '390 px: the pen section sits in the upper right of the sketch')
        pp.evaluate('window.__napkinRoom.setBg({src: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC", x: 0, y: 0, s: 100, w: 1, h: 1})')
        wait_until(pp, '!document.getElementById("setScale").hidden', 5)
        b = bar_fits(pp, '390 px phone, pen holder with a drawing')
        check(all(i in bar_ids(b) for i in HOLDER_ONLY) and b['rows'] <= 3, '390 px with a drawing: still every tool (%d rows)' % b['rows'])
        pp.tap(M2D)
        fm = pp.locator('#menu2d').bounding_box()
        check(pp.is_visible('#setScale') and pp.is_visible('#removeBg') and fm['x'] >= 0 and fm['x'] + fm['width'] <= 391, '390 px: Set scale and Remove background in the 2D menu, on screen')
        pp.tap(M2D)
        shot(pp, 'phone_1b_bg_bar')
        pp.evaluate('window.__napkinRoom.clearBg()')
        check(pp.evaluate('document.documentElement.scrollHeight <= innerHeight + 1'), 'nothing hangs off the bottom of the screen')
        if pp.is_visible('#chatpane'): pp.tap('#chatpane > .pipbar .pipmin'); pp.wait_for_timeout(200)   # the floating chat (set up low on the phone) would cover the toolbar's last rows
        pp.click('#type')
        kb = pp.locator('#keys').bounding_box()
        check(kb['y'] >= lb['y'] + lb['height'] - 1, 'phone: the keypad covers the 3D view, not the sketch (keypad top %d, sketch bottom %d)' % (kb['y'], lb['y'] + lb['height']))
        s5 = pp.evaluate(SWITCH_JS)
        check(s5['t'] == 'ABC' and abs(s5['dr']) < 1 and abs(s5['db']) < 1, 'phone: the ABC key is in the lower-right corner')
        pp.click('#kpad .kswitch'); s6 = pp.evaluate(SWITCH_JS)
        check(all(abs(s5[k] - s6[k]) < 1.5 for k in ('x', 'y', 'w', 'h')), 'phone: the 123 key is in the same spot')
        pp.click('#kpad .kswitch')
        pp.click('#keys button[data-k="close"]')
        pp.evaluate('''(m) => window.__napkinRoom && window.__napkinFakeStore.client().ref('napkin/rooms/' + window.__napkinRoom.code + '/model').set(m)''',
                    {'name': 'post', 'note': 'phone', 'mesh': {'format': 'glb', 'data': MESH['glb']}, 'features': MESH['glb_feats']})
        check(wait_until(pp, 'NAPKIN_DEBUG.features() !== null', 10) and not pp.evaluate('NAPKIN_DEBUG.features().open') and pp.is_hidden('#ftlist'),
              'phone: the feature tree starts folded to a small "Features" tab')
        tb = pp.locator('#ftree').bounding_box()
        check(tb['width'] < 150 and tb['height'] < 40, 'phone: the folded tab is small (%d x %d)' % (tb['width'], tb['height']))
        shot(pp, 'phone_1c_features_tab')
        pp.click('#fthead'); pp.click('#ftlist li[data-id="f4"]')
        fpb, rpb = pp.locator('#fprop').bounding_box(), pp.locator('#right').bounding_box()
        check(pp.evaluate('NAPKIN_DEBUG.prop() && NAPKIN_DEBUG.prop().name') == 'Fillet1' and fpb['x'] >= rpb['x'] - 1 and fpb['x'] + fpb['width'] <= rpb['x'] + rpb['width'] + 1,
              'phone: tapping a feature opens its panel inside the 3D pane')
        check(pp.is_hidden('#ftree') and fpb['y'] + fpb['height'] <= rpb['y'] + rpb['height'] + 1, 'phone: the panel takes the tree\'s place and fits the pane')
        shot(pp, 'phone_1d_panel')
        pp.evaluate('''() => { const c = window.__napkinRoom.code, u = {}; for (let i = 0; i < 4; i++) u['chat/c' + (Date.now() + i) + 'q'] = {who: i % 2 ? 'Claude' : 'Phone User', text: 'Line ' + i + ' about the fillet radius and the flange', at: Date.now() + i, feature: 'f4'};
            return window.__napkinFakeStore.client().ref('napkin/rooms/' + c).update(u); }''')
        wait_until(pp, 'NAPKIN_DEBUG.chat() && NAPKIN_DEBUG.chat().items.length === 4', 5)
        pp.wait_for_timeout(300)
        free = pp.evaluate('''() => [['fpapply', '#fpapply'], ['fpsend', '#fpsend'], ['fpask', '#fpask'], ['chat tab', '#tab_chat']].map(([n, s]) => { const e0 = document.querySelector(s), r = e0.getBoundingClientRect();
            const el = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return n + ':' + !!(el && (el === e0 || e0.contains(el))); })''')
        check(all(x.endswith(':true') for x in free), 'phone, new chat lines with the chat waiting as a tab (N-107): Apply, the ask box, Send and the Chat tab are all reachable (%s)' % free)
        shot(pp, 'phone_1f_panel_and_chat')
        pp.click('#fpclose')
        check(pp.is_visible('#ftree'), 'phone: closing the panel brings the tree back')
        pp.click('#fthead'); pp.wait_for_timeout(400)   # let the panels settle (the chat moves) before picking a spot
        xy = pp.evaluate('NAPKIN_DEBUG.screenOf("f4")') or pp.evaluate('NAPKIN_DEBUG.screenOf("f1")')
        if xy:
            cdp = ph.new_cdp_session(pp)
            tp = [{'x': xy['x'], 'y': xy['y'], 'id': 1}]
            # looked at inside the page, 250 ms after the touch lands: from out here a slow PC looks too late, after the long press
            pp.evaluate('''() => { window.__early = 'not yet'; addEventListener('pointerdown', () => setTimeout(() => { window.__early = NAPKIN_DEBUG.prop(); }, 250), {capture: true, once: true}); }''')
            cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': tp})
            check(wait_until(pp, 'window.__early !== "not yet"', 10) and pp.evaluate('window.__early') is None, 'phone: a short touch does not pick yet')
            pp.wait_for_timeout(600)
            cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
            pr = pp.evaluate('NAPKIN_DEBUG.prop()')
            check(pr and pr['name'] in ('Fillet1', 'Revolve1') and pr['surface'], 'phone: long-press on the model picks the face (%s, %s)' % (pr and pr['name'], pr and pr['surface']) + ('' if pr else ' status: %s; pick %s; at %s; xy %s' % (pp.evaluate('NAPKIN_DEBUG.status()'), pp.evaluate('NAPKIN_DEBUG.pickAt(%f, %f)' % (xy['x'], xy['y'])),
               pp.evaluate('(() => { const e = document.elementFromPoint(%f, %f); return e.id || e.tagName; })()' % (xy['x'], xy['y'])), xy)))
            shot(pp, 'phone_1e_longpress')
            pp.click('#fpclose')
        else:
            check(False, 'phone: no visible face to long-press')
        # dims on the phone: finger-sized fly-out, a one-finger drag makes a dim, a two-finger pinch zooms and makes none
        pp.click('#dim')
        hs = pp.evaluate('[...document.querySelectorAll("#dimbar button")].map(b => { const r = b.getBoundingClientRect(); return [r.height, r.width, r.right]; })')
        lbp = pp.locator('#left').bounding_box()
        check(min(h for h, w, r in hs) >= 40 and min(w for h, w, r in hs) >= 40 and max(r for h, w, r in hs) <= lbp['x'] + lbp['width'] + 1, 'phone: Dim fly-out buttons at least 40 px, all inside the sketch pane')
        shot(pp, 'phone_1a_dimbar')
        def covers(a, b):
            A, B = pp.locator(a).bounding_box(), pp.locator(b).bounding_box()
            return A and B and A['x'] < B['x'] + B['width'] and B['x'] < A['x'] + A['width'] and A['y'] < B['y'] + B['height'] and B['y'] < A['y'] + A['height']
        check(not covers('#dimbar', '#pens'), 'phone: the Dim fly-out does not cover the pen section')
        pu, pr_ = pp.locator('#undo').bounding_box(), pp.locator('#redo').bounding_box()
        pn = pp.evaluate('(() => { const ys = new Set([...document.querySelectorAll("#pens > *")].filter(e => e.offsetParent).map(e => Math.round(e.getBoundingClientRect().top))); return ys.size; })()')
        check(pu and pr_ and abs(pu['width'] - pr_['width']) < 1 and abs(pu['height'] - pr_['height']) < 1 and pu['width'] >= 38 and abs(pu['y'] - pr_['y']) < 1 and pn <= 7,
              'phone: Undo and Redo side by side, same size, finger-sized (%d x %d); the toolbox is %d rows' % (pu['width'], pu['height'], pn))
        pp.click('#hole')
        check(pp.is_visible('#holebar') and not covers('#holebar', '#pens'), 'phone: the Hole bar does not cover the pen section')
        pp.click('#dim')
        cdp0 = ph.new_cdp_session(pp)
        def touch(kind, pts): cdp0.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [{'x': x, 'y': y, 'id': i + 1} for i, (x, y) in enumerate(pts)]})
        lb1 = pp.locator('#left').bounding_box()
        ax, ay = lb1['x'] + 60, lb1['y'] + 120
        touch('touchStart', [(ax, ay)])
        for i in range(1, 9): touch('touchMove', [(ax + 25 * i, ay + 2)])
        touch('touchEnd', [])
        check(wait_until(pp, 'NAPKIN_DEBUG.dims().length === 1', 5) and pp.evaluate('NAPKIN_DEBUG.dims()[0].k') == 'h' and pp.is_visible('#keys'), 'phone: a finger drag makes a horizontal dim and opens the keypad')
        pp.click('#keys button[data-k="close"]')
        s0 = pp.evaluate('NAPKIN_DEBUG.view().s')
        cx, cy = lb1['x'] + lb1['width'] / 2, lb1['y'] + lb1['height'] / 2
        pp.click('#tbxMin')   # both fingers on the paper: the toolbox folded
        touch('touchStart', [(cx - 30, cy), (cx + 30, cy)])
        for i in range(1, 9): touch('touchMove', [(cx - 30 - 10 * i, cy), (cx + 30 + 10 * i, cy)])
        touch('touchEnd', []); unfold(pp)
        check(pp.evaluate('NAPKIN_DEBUG.view().s') > s0 * 1.5 and len(pp.evaluate('NAPKIN_DEBUG.dims()')) == 1 and pp.is_hidden('#keys'), 'phone: pinch in Dim mode zooms and makes no dim')
        mclick(pp, '#fit'); pp.click('#dim')
        check(pp.is_hidden('#dimbar'), 'phone: Dim again puts the fly-out away')
        pp.click('#hole')
        touch('touchStart', [(cx - 30, cy), (cx + 30, cy)])
        for i in range(1, 9): touch('touchMove', [(cx - 30 - 4 * i, cy), (cx + 30 + 4 * i, cy)])
        touch('touchEnd', [])
        pp.wait_for_timeout(200)
        check(not pp.evaluate('NAPKIN_DEBUG.holes().length'), 'phone: a pinch in Hole mode zooms and drops no hole')
        mclick(pp, '#fit'); pp.click('#hole')
        check(pp.is_hidden('#holebar'), 'phone: Hole again puts its bar away')
        pp.click('#hand'); n_s = pp.evaluate('window.__napkinRoom.strokeList().length'); v0 = pp.evaluate('NAPKIN_DEBUG.view()')
        touch('touchStart', [(cx, cy)])
        for i in range(1, 9): touch('touchMove', [(cx + 8 * i, cy + 5 * i)])
        touch('touchEnd', [])
        v1 = pp.evaluate('NAPKIN_DEBUG.view()')
        check(pp.evaluate('window.__napkinRoom.strokeList().length') == n_s and abs(v1['x'] - v0['x'] - 64) < 3 and abs(v1['y'] - v0['y'] - 40) < 3, 'phone: Hand, a one-finger swipe moves the sketch and leaves no ink')
        pp.click('#black')
        touch('touchStart', [(cx, cy)])
        for i in range(1, 9): touch('touchMove', [(cx + 8 * i, cy + 5 * i)])
        touch('touchEnd', [])
        check(wait_until(pp, 'window.__napkinRoom.strokeList().length === %d' % (n_s + 1), 5), 'phone: the black pencil draws again with one finger')
        pp.evaluate('window.__napkinRoom.clear("s")'); mclick(pp, '#fit')
        pp.evaluate('window.__napkinRoom.clear("s")')
        db = pp.locator('#divider').bounding_box()
        pp.mouse.move(db['x'] + db['width'] / 2, db['y'] + db['height'] / 2); pp.mouse.down(); pp.mouse.move(db['x'] + db['width'] / 2, db['y'] + 150, steps=4); pp.mouse.up()
        check(pp.locator('#left').bounding_box()['height'] > lb['height'] + 100, 'portrait divider drags up and down')
        shot(pp, 'phone_2_room')
        pc = pp.evaluate('window.__napkinRoom.code')
        pp.evaluate('''async (code) => { window.__remote = await NAPKIN.openRoom(window.__napkinFakeStore.client(),
            {mode: 'join', code, me: {id: 'dRemote', name: 'Remote Two'}, TS: NAPKIN.FAKE_TS}); }''', pc)
        pp.evaluate('window.__napkinRoom.passPen("dRemote")')
        b = bar_fits(pp, '390 px phone, viewer')
        check(bar_ids(b) == VIEWER, '390 px viewer bar: %s' % bar_ids(b))
        check(b['rows'] <= 2, '390 px viewer bar: %d row(s), bar %d px' % (b['rows'], b['h']))
        shot(pp, 'phone_3_viewer')
        pp.evaluate('window.__remote.passPen(window.__napkinRoom.me.id)')
        check(pp.is_visible('#black') and pp.is_hidden('#reqPen'), '390 px: full toolbar back with the pen')
        folded = pp.is_visible('#tb3dMini')        # a short 3D half on a phone: the 3D toolbar starts folded to one button (T-6)
        check(folded == (pp.evaluate('document.getElementById("right").clientHeight') < 400), 'phone: the 3D toolbar folds by itself only when the 3D pane is short')
        if folded: pp.tap('#tb3dMini')
        vbp, rbp = pp.locator('#vbtn').bounding_box(), pp.locator('#right').bounding_box()
        check(vbp['y'] - rbp['y'] < 110 and not overlap(vbp, pp.locator('#chat').bounding_box()), 'phone: Views sits in the 3D toolbar at the top, clear of the chat')
        pp.tap('#vbtn'); pp.tap('#vmenu button[data-view="top"]')
        check(wait_until(pp, '!NAPKIN_DEBUG.camView().moving && NAPKIN_DEBUG.camView().dir[2] > 0.99', 3), 'phone: tap the cube, tap Top: the view turns (touch)')
        if folded: check(wait_until(pp, '!!document.getElementById("tb3d").hidden', 2), 'phone: opened by its button, the 3D toolbar folds again once a view is picked')
        shot(pp, 'phone_4_viewcube')
        L0p = pp.evaluate('NAPKIN_DEBUG.panes()')
        pp.evaluate("NAPKIN_DEBUG.paneLayout({one: '2d', fl: {'3d': true}})")
        gp = pp.locator('#right .pipgrip').bounding_box(); rp0 = pp.locator('#right').bounding_box(); mp = pp.locator('#main').bounding_box()
        gx, gy = gp['x'] + gp['width'] / 2, gp['y'] + gp['height'] / 2
        touch('touchStart', [(gx, gy)])
        for i in range(1, 9): touch('touchMove', [(gx - 10 * i, gy + 30 * i)])
        touch('touchEnd', [])
        rp1 = pp.locator('#right').bounding_box()
        check(abs(rp1['x'] - (rp0['x'] - 80)) < 3 and abs(rp1['y'] - (rp0['y'] + 240)) < 3, 'phone: a finger on the grip moves the floating 3D window (%d, %d -> %d, %d)' % (rp0['x'], rp0['y'], rp1['x'], rp1['y']))
        sp = pp.locator('#right .pipsize').bounding_box(); sx, sy = sp['x'] + sp['width'] / 2, sp['y'] + sp['height'] / 2
        touch('touchStart', [(sx, sy)])
        for i in range(1, 9): touch('touchMove', [(sx - 4 * i, sy - 12 * i)])
        touch('touchEnd', [])
        rp2 = pp.locator('#right').bounding_box()
        check(rp2['height'] > rp1['height'] + 60 and rp2['x'] >= mp['x'] - 1 and rp2['y'] >= mp['y'] - 1, 'phone: a finger on the corner stretches it and it stays on screen (%dx%d)' % (rp2['width'], rp2['height']))
        shot(pp, 'phone_5_float')
        # the small 3D window: a long-press picks nothing, a finger drag turns it and draws nothing behind it
        rsp = pp.locator('#right').bounding_box(); qx, qy = rsp['x'] + rsp['width'] / 2, rsp['y'] + rsp['height'] * 0.6
        pp.evaluate('NAPKIN_DEBUG.setStatus("-")'); n0p = pp.evaluate('window.__napkinRoom.strokeList().length'); cvp = pp.evaluate('NAPKIN_DEBUG.camView()')
        touch('touchStart', [(qx, qy)]); pp.wait_for_timeout(800); touch('touchEnd', [])
        check('Picked' not in pp.evaluate('NAPKIN_DEBUG.status()'), 'phone: a long-press on the small 3D window picks nothing')
        touch('touchStart', [(qx, qy)])
        for i in range(1, 9): touch('touchMove', [(qx - 8 * i, qy - 3 * i)])
        touch('touchEnd', [])
        cvq = pp.evaluate('NAPKIN_DEBUG.camView()')
        check(pp.evaluate('window.__napkinRoom.strokeList().length') == n0p and max(abs(a - b) for a, b in zip(cvp['dir'], cvq['dir'])) > 0.01,
              'phone: a finger drag turns the small 3D window and draws nothing on the sketch behind it')
        touch('touchStart', [(qx, qy)]); touch('touchEnd', []); pp.wait_for_timeout(200)
        # phone portrait (P-9): one pane fills, the others wait as tabs on the right edge
        pp.evaluate("NAPKIN_DEBUG.paneLayout({one: '2d'})"); pp.wait_for_timeout(150)
        check(pp.is_visible('#tab_3d') and pp.is_visible('#tab_chat'), 'phone: 2D fills; 3D and Chat wait as tabs')
        pp.tap('#tab_chat'); pp.wait_for_timeout(250)
        pr, boxes = pp.locator('#chatpane').bounding_box(), [pp.locator(s).bounding_box() for s in ('#cin', '#csend', '#cread')]
        check(pp.evaluate('NAPKIN_DEBUG.panes().one') == 'chat' and all(b and b['x'] >= pr['x'] - 1 and b['x'] + b['width'] <= pr['x'] + pr['width'] + 1 and b['y'] >= pr['y'] - 1 and b['y'] + b['height'] <= pr['y'] + pr['height'] + 1 for b in boxes),
              'phone: the Chat tab fills the screen with the chat; the reply box, Send and Read to me are on screen')
        shot(pp, 'phone_1g_chat')
        pp.evaluate('(L) => NAPKIN_DEBUG.paneLayout(L)', L0p)
        ph.close()

        log('8b. toolbar at 800 px wide')
        c8 = no_live_db(br.new_context(viewport={'width': 800, 'height': 700}))
        p8 = c8.new_page(); watch(p8, '800')
        p8.goto(BASE + 'index.html?fake=1', wait_until='load')
        new_room(p8, 'Tester One')
        wait_until(p8, 'typeof NAPKIN_DEBUG !== "undefined"', 20)
        b = bar_fits(p8, '800 px, pen holder')
        check(all(i in bar_ids(b) for i in HOLDER_ONLY + ['fileBtn', 'moreBtn']) and b['rows'] <= 2, '800 px: Make it 3D, Freeze and draw and the menus on screen (%d rows)' % b['rows'])
        shot(p8, 'w800_1_holder')
        p8.evaluate('''async (code) => { window.__remote = await NAPKIN.openRoom(window.__napkinFakeStore.client(),
            {mode: 'join', code, me: {id: 'dRemote', name: 'Remote Two'}, TS: NAPKIN.FAKE_TS}); }''', p8.evaluate('window.__napkinRoom.code'))
        p8.evaluate('window.__napkinRoom.passPen("dRemote")')
        b = bar_fits(p8, '800 px, viewer')
        check(bar_ids(b) == VIEWER and b['rows'] == 1, '800 px viewer bar in one row: %s' % bar_ids(b))
        shot(p8, 'w800_2_viewer')
        c8.close()

        log('8c. header at 1920 x 1080 and 1180 x 800: one row (was 84 px at 1920)')
        c19 = no_live_db(br.new_context(viewport={'width': 1920, 'height': 1080}))
        p19 = c19.new_page(); watch(p19, '1920')
        p19.goto(BASE + 'index.html?fake=1', wait_until='load')
        new_room(p19, 'Tester One')
        wait_until(p19, 'typeof NAPKIN_DEBUG !== "undefined"', 20)
        header_check(p19, '1920 px pen holder', 58, min_status=400)
        p19.set_viewport_size({'width': 1180, 'height': 800}); p19.wait_for_timeout(300)
        header_check(p19, '1180 px pen holder', 56, min_status=100)
        shot(p19, 'w1180_header')
        c19.close()

        log('8c. sign-in, recent parts and history (N-56)')
        cu = no_live_db(br.new_context(viewport={'width': 1280, 'height': 800}))
        up = cu.new_page(); watch(up, 'user')
        up.goto(BASE + 'index.html?fake=1&fakekeep=1', wait_until='load')
        HID = lambda i: 'document.getElementById("%s").hidden' % i
        VIS = lambda pg, sel: pg.evaluate('(() => { const e = document.querySelector(%s); return !!e && e.getClientRects().length > 0 && getComputedStyle(e).display !== "none"; })()' % json.dumps(sel))
        check(wait_until(up, '!document.getElementById("gBtn").disabled', 5) and VIS(up, '#signin'), 'start page: Sign in with Google')
        up.evaluate('localStorage.setItem("napkin_user", "old")')
        google(up, 'Pat Lee'); up.click('#gBtn')
        check(wait_until(up, '!' + HID('home'), 10), 'first sign-in: the signed-in start page shows')
        check(up.text_content('#hello') == 'Signed in as Pat Lee' and 'Welcome, Pat Lee' in up.text_content('#hmsg'), 'it greets the new account: %s / %s' % (up.text_content('#hello'), up.text_content('#hmsg')))
        check(VIS(up, '#code') and VIS(up, '#newBtn') and VIS(up, '#histBtn') and not VIS(up, '#signin'), 'Start new drawing, History and Join by code')
        check(up.evaluate('document.querySelectorAll("#recent li").length') == 0, 'Recent is empty for a new account')
        up.click('#newBtn')
        check(wait_until(up, R + ' && !document.getElementById("app").hidden', 15), 'Start new drawing opens a room')
        c1 = up.evaluate(R + '.code')
        check(up.evaluate(R + '.me.name') == 'Pat Lee', 'the signed-in name is the room name automatically')
        check(wait_until(up, '!!window.__napkinFakeStore.get("napkin/people/u_pat_lee/rooms/%s/last") && !!window.__napkinFakeStore.get("napkin/rooms/%s/mb/u_pat_lee")' % (c1, c1), 5),
              'the room is in my history and I am on its member list')
        up.evaluate("""async (code) => { const c = window.__napkinFakeStore.client(); const u = await NAPKIN.openPerson(c, {uid: 'u_sam', email: 'sam@example.com', name: 'Sam Ray'});
            window.__remote = await NAPKIN.openRoom(c, {mode: 'join', code, me: {id: 'dRemote', name: 'Sam Ray'}, TS: NAPKIN.FAKE_TS});
            await NAPKIN.noteRoom(c, {key: u.key, name: u.name}, code, '', NAPKIN.FAKE_TS); }""", c1)
        up.evaluate("""(code) => window.__napkinFakeStore.client().ref('napkin/rooms/' + code + '/model').set({name: 'hinge bracket', note: 'up', parts: [{circle: {cx: 0, cy: 0, r: 5}, depth: 2}]})""", c1)
        check(wait_until(up, 'window.__napkinFakeStore.get("napkin/people/u_pat_lee/rooms/%s/name") === "hinge bracket"' % c1, 5), 'a named model lands: the part name in my history follows')
        up.evaluate('window.__remote.leave()')
        mclick(up, '#leave')
        check(wait_until(up, 'document.querySelectorAll("#recent li").length === 1', 5), 'after Leave: Recent shows the part')
        rt = up.text_content('#recent li')
        check('hinge bracket' in rt and ('Room ' + c1) in rt, 'Recent item: part name and room code (%s)' % rt)
        up.click('#newBtn')
        wait_until(up, R + ' && !document.getElementById("app").hidden && %s.code !== "%s"' % (R, c1), 15)
        c2 = up.evaluate(R + '.code')
        mclick(up, '#leave')
        check(wait_until(up, 'document.querySelectorAll("#recent li").length === 2', 5) and up.get_attribute('#recent li button', 'data-code') == c2,
              'two parts in Recent, newest first (Untitled part %s)' % c2)
        shot(up, 'signin_1_home')
        up.click('#histBtn')
        check(wait_until(up, '!' + HID('history') + ' && document.querySelectorAll("#hlist li").length === 2', 5), 'History lists every room I was in')
        ht = up.text_content('#hlist')
        check('Sam Ray' in ht and 'Pat Lee' in ht, 'History shows who was in each room (shared)')
        up.fill('#hsearch', 'sam')
        check(up.evaluate('document.querySelectorAll("#hlist li").length') == 1 and 'hinge bracket' in up.text_content('#hlist'), 'search by a person')
        up.fill('#hsearch', c2.lower())
        check(up.evaluate('document.querySelectorAll("#hlist li").length') == 1 and up.get_attribute('#hlist li button', 'data-code') == c2, 'search by room code')
        up.fill('#hsearch', up.evaluate('NAPKIN.historyDates(Date.now())[0]'))
        check(up.evaluate('document.querySelectorAll("#hlist li").length') == 2, 'search by date')
        up.fill('#hsearch', 'zzzz')
        check(up.evaluate('document.querySelectorAll("#hlist li").length') == 0 and VIS(up, '#hnone') and up.text_content('#hnone') == 'Nothing found.', 'no match: "Nothing found."')
        up.fill('#hsearch', 'hinge')
        shot(up, 'signin_2_history')
        up.click('#hlist li button')
        check(wait_until(up, R + ' && !document.getElementById("app").hidden && %s.code === "%s"' % (R, c1), 15) and wait_until(up, 'typeof NAPKIN_DEBUG !== "undefined" && NAPKIN_DEBUG.modelParts() === 1', 15),
              'tap a History item: rejoins that room and its model shows')
        # N-63: remember my view (signed in): saved to the account, back on another device, last room offered
        up.click('#vbtn'); up.click('#vmenu button[data-view="top"]')
        wait_until(up, '!NAPKIN_DEBUG.camView().moving', 3)
        db = up.locator('#divider').bounding_box(); up.mouse.move(db['x'] + 7, db['y'] + 200); up.mouse.down(); up.mouse.move(db['x'] - 293, db['y'] + 200, steps=5); up.mouse.up()
        split0 = up.evaluate('NAPKIN_DEBUG.panes().split')
        check(split0 < 40 and wait_until(up, '!!window.__napkinFakeStore.get("napkin/people/u_pat_lee/prefs")', 6), 'a change (the Top view) is saved to my account about 2 s later')
        up.evaluate('NAPKIN_DEBUG.flushPrefs()'); pf = up.evaluate('window.__napkinFakeStore.get("napkin/people/u_pat_lee/prefs")')
        check(pf['room'] == c1 and pf['pip'].startswith('0,L') and len(pf['cam'].split(',')) == 6 and 'split' not in pf and pf['kb'] and isinstance(pf['chat'], bool),
              'prefs: last room, camera, keyboard, chat fold; no divider and the old picture in picture always off (the pane layout stays on this device, P-11) (%s)' % pf)
        check(up.evaluate('NAPKIN.prefsOk(window.__napkinFakeStore.get("napkin/people/u_pat_lee/prefs"))'), 'every pref fits the live database rule (key letters/digits/_, number, true/false or text <= 200)')
        mclick(up, '#unit'); up.evaluate('NAPKIN_DEBUG.flushPrefs()')
        check(wait_until(up, '(window.__napkinFakeStore.get("napkin/people/u_pat_lee/prefs") || {}).unit === "in"', 5), 'the in | mm toggle is saved to my account (unit "in")')
        lay0 = up.evaluate('NAPKIN_DEBUG.panes()')
        mclick(up, '#leave')
        check(wait_until(up, '!document.getElementById("reopen").hidden', 5) and 'hinge bracket' in up.text_content('#reopen') and c1 in up.text_content('#reopen'),
              'Start offers "Back to" the last room: %s' % up.text_content('#reopen'))
        t_keep = up.text_content('#reopen')
        up.evaluate('document.getElementById("reopen").textContent = NAPKIN.backLabel("PNCV - block 2 x 2 x 1 with a very long name for the part", "PNCV")')
        FIT_JS = '''() => { const c = document.querySelector('#start .card').getBoundingClientRect(), bad = [];
            for (const e of document.querySelectorAll('#start button, #start li, #start #hello')) { if (!e.offsetParent) continue; const r = e.getBoundingClientRect();
              if (r.left < c.left - 1 || r.right > c.right + 1 || e.scrollWidth > e.clientWidth + 1) bad.push(e.id || e.textContent.slice(0, 30)); }
            return bad; }'''
        for w in (390, 820, 1280):
            up.set_viewport_size({'width': w, 'height': 900})
            bad = up.evaluate(FIT_JS)
            check(not bad, '%d px: every start-page button and list item fits inside its button and the card (a long "Back to" wraps): %s' % (w, bad))
            if w != 1280: shot(up, 'signin_2b_fit_%d' % w)
        up.set_viewport_size({'width': 1280, 'height': 800})
        up.evaluate('(t) => document.getElementById("reopen").textContent = t', t_keep)
        # the page turned between upright and flat above; it saves this device's layout as its resize watcher catches up, so let that
        # finish before clearing (a late save after the clear wrote the old divider back)
        up.evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 300))))')
        up.evaluate('for (const k of ["napkin_layout", "napkin_panes", "napkin_keys", "napkin_chat", "napkin_ftree", "napkin_unit"]) localStorage.removeItem(k)')   # as on another device
        up.wait_for_timeout(300); left = up.evaluate('localStorage.getItem("napkin_panes")')
        up.reload(wait_until='load')
        ok_mid = wait_until(up, '!document.getElementById("reopen").hidden', 10) and wait_until(up, 'NAPKIN_DEBUG.panes() && NAPKIN_DEBUG.panes().split === 50', 5)
        check(ok_mid, 'signed in on a fresh device: the divider starts in the middle, not this device\'s %s%% (the layout stays on each device, P-11)%s' % (lay0['split'], '' if ok_mid else ' (now %s; saved layout before the reload: %s)' % (up.evaluate('NAPKIN_DEBUG.panes() && NAPKIN_DEBUG.panes().split'), (left or 'none')[:80])))
        check(wait_until(up, 'NAPKIN_DEBUG.unit() === "in"', 5) and up.evaluate('localStorage.getItem("napkin_unit")') == 'in', 'signed in on a fresh device: inches come back from the account (sticky)')
        up.click('#reopen')
        check(wait_until(up, R + ' && %s.code === "%s" && typeof NAPKIN_DEBUG !== "undefined" && NAPKIN_DEBUG.modelParts() === 1' % (R, c1), 15)
              and wait_until(up, 'NAPKIN_DEBUG.camView().dir[2] > 0.99', 5),
              'Back to: reopens the room with the saved 3D view (top)')
        shot(up, 'signin_3_view_back')
        up.evaluate('NAPKIN_DEBUG.flushPrefs()')
        mclick(up, '#leave')
        up.reload(wait_until='load')
        check(wait_until(up, '!' + HID('home') + ' && document.querySelectorAll("#recent li").length === 2', 10) and up.text_content('#hello') == 'Signed in as Pat Lee', 'after a reload: still signed in, Recent kept')
        check(VIS(up, '#hello') and not VIS(up, '#gBtn') and not up.evaluate('localStorage.getItem("napkin_user")'), 'signed in: "Signed in as" and Sign out; the old name + PIN entry on this device is gone')
        up.click('#soBtn')
        check(wait_until(up, HID('home'), 5) and VIS(up, '#signin') and not VIS(up, '#code'), 'Sign out: back to Sign in only (no way into a room)')
        check(up.is_hidden('#reopen'), 'signed out: no "Back to" button')
        up.goto(BASE + 'index.html?fake=1&fakekeep=1&room=' + c1.lower(), wait_until='load')
        check(wait_until(up, 'document.getElementById("siMsg").textContent === "Sign in to join room %s."' % c1, 5) and up.is_hidden('#app'), 'a ?room= link while signed out: sign in first (%s)' % up.text_content('#siMsg'))
        google(up, 'Pat Lee'); up.click('#gBtn')
        check(wait_until(up, R + ' && %s.code === "%s" && !document.getElementById("app").hidden' % (R, c1), 15), 'then straight into that room')
        up.goto(BASE + 'index.html?fake=1&fakekeep=1&room=' + c1.lower(), wait_until='load')
        check(wait_until(up, R + ' && %s.code === "%s" && !document.getElementById("app").hidden' % (R, c1), 15), 'already signed in: a ?room= link goes straight into the room')
        mclick(up, '#unit'); mclick(up, '#leave')
        check('room=' not in up.url and up.is_visible('#newBtn'), 'Leave: back to the start page, the link is used up')
        up.click('#soBtn'); wait_until(up, HID('home'), 5)
        sign_in(up, 'Lee Other')
        check(up.text_content('#hello') == 'Signed in as Lee Other' and up.evaluate('document.querySelectorAll("#recent li").length') == 0 and up.is_hidden('#reopen'), 'another account on the same device sees its own (empty) list, not mine')
        up.click('#soBtn'); wait_until(up, HID('home'), 5); sign_in(up, 'Pat Lee')
        check(wait_until(up, 'document.querySelectorAll("#recent li").length === 2', 10) and up.text_content('#hmsg') == '', 'back to my account: the same parts, no welcome line')
        # a new room with no model yet: the old room's saved camera is dropped, so its first model frames itself
        up.click('#newBtn')
        check(wait_until(up, R + ' && !document.getElementById("app").hidden && typeof NAPKIN_DEBUG !== "undefined"', 15), 'a new room')
        c3 = up.evaluate(R + '.code')
        up.evaluate('NAPKIN_DEBUG.flushPrefs()')
        check(wait_until(up, '(window.__napkinFakeStore.get("napkin/people/u_pat_lee/prefs") || {}).room === "%s"' % c3, 5)
              and not up.evaluate('window.__napkinFakeStore.get("napkin/people/u_pat_lee/prefs").cam'), 'prefs: the new room, and no camera from the old one')
        mclick(up, '#leave'); wait_until(up, '!document.getElementById("reopen").hidden', 5)
        up.click('#reopen')
        wait_until(up, R + ' && %s.code === "%s"' % (R, c3), 15)
        up.evaluate("(code) => window.__napkinFakeStore.client().ref('napkin/rooms/' + code + '/model').set({name: 'plate', note: 'up', parts: [{circle: {cx: 0, cy: 0, r: 5}, depth: 2}]})", c3)
        check(wait_until(up, 'NAPKIN_DEBUG.modelParts() === 1', 10) and up.evaluate('NAPKIN_DEBUG.camView().dir[2]') < 0.95, 'Back to that room: its first model gets the usual framing (not the old top view)')
        cu.close()

        log('8d. signed in with Google but not on the list')
        cd = no_live_db(br.new_context(viewport={'width': 1280, 'height': 800}))
        cd.add_init_script("if (!sessionStorage.added) window.__napkinFakeDeny = ['napkin']")
        dp = cd.new_page(); watch(dp, 'deny')
        dp.goto(BASE + 'index.html?fake=1&fakekeep=1&room=abcd', wait_until='load')
        wait_until(dp, '!document.getElementById("gBtn").disabled', 5); google(dp, 'New Person'); dp.click('#gBtn')
        check(wait_until(dp, '!document.getElementById("noaccess").hidden', 5) and dp.is_hidden('#home') and dp.is_hidden('#app') and dp.is_hidden('#signin') and dp.is_hidden('#code'),
              'a friendly "Ask Mike to add you" screen and nothing else (no Join, no room)')
        check('Ask Mike to add you' in dp.text_content('#noaccess') and dp.text_content('#naMail') == 'new.person@example.com', 'it shows the address to tell Mike')
        check(dp.evaluate('window.__napkinFakeStore.data === null'), 'nothing was written')
        shot(dp, 'signin_4_not_approved_1280'); dp.set_viewport_size({'width': 390, 'height': 800}); shot(dp, 'signin_4_not_approved_390')
        dp.click('#naRetry'); check(wait_until(dp, '!document.getElementById("noaccess").hidden', 5), 'Try again before Mike adds them: the same screen')
        dp.reload(wait_until='load'); check(wait_until(dp, '!document.getElementById("noaccess").hidden', 10), 'after a reload too')
        dp.evaluate('window.__napkinFakeDeny = []; sessionStorage.added = 1'); dp.click('#naRetry')
        check(wait_until(dp, '!document.getElementById("home").hidden && document.getElementById("startMsg").textContent.startsWith("No room with that code")', 10), 'added by Mike, Try again: in, and the link is followed')
        dp.click('#newBtn'); wait_until(dp, R + ' && !document.getElementById("app").hidden', 15); mclick(dp, '#leave')
        dp.evaluate("window.__napkinFakeDeny = ['napkin']"); dp.click('#histBtn')
        check(wait_until(dp, '!document.getElementById("noaccess").hidden', 5) and dp.is_hidden('#home') and dp.is_hidden('#history'), 'taken off the list later: back to "Ask Mike to add you"')
        dp.click('#naOut'); check(wait_until(dp, '!document.getElementById("signin").hidden && !document.getElementById("gBtn").disabled', 5) and dp.is_hidden('#noaccess'), 'Use another account: the sign-in button')
        cd.close()

        log('8e. signed-in start page on a phone')
        cp = no_live_db(br.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, device_scale_factor=2))
        mp = cp.new_page(); watch(mp, 'phone-user')
        mp.goto(BASE + 'index.html?fake=1', wait_until='load')
        wait_until(mp, '!document.getElementById("gBtn").disabled', 5); google(mp, 'Pat Lee'); mp.tap('#gBtn')
        wait_until(mp, '!' + HID('home'), 10)
        nb = mp.locator('#newBtn').bounding_box()
        check(nb and nb['width'] > 300 and nb['y'] + nb['height'] < 844 and mp.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'phone: a big Start new drawing on screen, nothing off the side')
        shot(mp, 'signin_3_phone')
        cp.close()

        log('9. offline copy (service worker) on localhost')
        c2 = no_live_db(br.new_context(viewport={'width': 1000, 'height': 700}))
        sp = c2.new_page(); watch(sp, 'sw')
        sp.goto('http://localhost:%d/index.html' % PORT, wait_until='load')
        import re as _re2
        swv = 'napkin-' + _re2.search(r"const VERSION = '([^']+)'", open(os.path.join(ROOT, 'sw.js'), encoding='utf-8').read()).group(1)   # the version in sw.js, not a fixed one
        ok = wait_until(sp, 'navigator.serviceWorker && navigator.serviceWorker.controller !== undefined && caches.keys().then(k => window.__ck = k) && window.__ck && window.__ck.includes(%s)' % json.dumps(swv), 20)
        check(ok, 'service worker cached the app as %s' % swv)
        check(sp.evaluate('fetch("manifest.webmanifest").then(r => r.json()).then(m => m.display)') == 'fullscreen', 'manifest asks for full screen')
        # stale page fix: our page and code come network first (past the browser's HTTP cache), the cache only offline
        sp.reload(wait_until='load')
        wait_until(sp, 'navigator.serviceWorker.controller !== null', 10)
        probe_js, probe_html = os.path.join(HERE, 'shots', 'sw_probe.js'), os.path.join(HERE, 'shots', 'sw_probe.html')
        def put(pth, txt, dt):
            open(pth, 'w', encoding='utf-8').write(txt)
            t = time.time() + dt; os.utime(pth, (t, t))
        put(probe_js, 'A1', 0); put(probe_html, '<p id="v">V1</p>', 0)
        got1 = sp.evaluate('fetch("checks/shots/sw_probe.js").then(r => r.text())')
        put(probe_js, 'B2', 5)
        got2 = sp.evaluate('fetch("checks/shots/sw_probe.js").then(r => r.text())')
        check(got1 == 'A1' and got2 == 'B2', 'service worker: a changed .js file is fetched fresh, not from its cache (%s, %s)' % (got1, got2))
        sp.goto('http://localhost:%d/checks/shots/sw_probe.html' % PORT, wait_until='load'); v1 = sp.text_content('#v')
        put(probe_html, '<p id="v">V2</p>', 5)
        sp.goto('http://localhost:%d/checks/shots/sw_probe.html' % PORT, wait_until='load'); v2 = sp.text_content('#v')
        check(v1 == 'V1' and v2 == 'V2', 'service worker: opening a page gets the new copy at once (%s, %s)' % (v1, v2))
        sp.goto('http://localhost:%d/?room=abcd' % PORT, wait_until='load')
        check(sp.evaluate('!!document.getElementById("vtriad") && !!document.getElementById("gBtn")') and sp.evaluate('navigator.serviceWorker.controller !== null'),
              'a ?room=... address opens the current page through the service worker')
        c2.set_offline(True)
        try:
            off_js = sp.evaluate('fetch("checks/shots/sw_probe.js").then(r => r.text(), () => "ERR")')
            sp.goto('http://localhost:%d/?room=wxyz' % PORT, wait_until='load')
            off_ok = sp.evaluate('!!document.getElementById("vtriad")') and wait_until(sp, '!document.getElementById("retryBtn").hidden && document.getElementById("siMsg").textContent.startsWith("Could not reach")', 10)
        except Exception as e:
            off_js, off_ok = 'ERR ' + str(e).splitlines()[0][:60], False
        c2.set_offline(False)
        check(off_js == 'B2' and off_ok, 'offline: the last copy of the code and a ?room=... page come from the cache (%s)' % off_js)
        for pth in (probe_js, probe_html):
            try: os.remove(pth)
            except OSError: pass

        log('10. test mode only: the checks never write to the real database')
        sp.goto('http://localhost:%d/index.html?fake=1' % PORT, wait_until='load')
        new_room(sp, 'Check')
        check(wait_until(sp, 'window.__napkinRoom && window.__napkinFakeStore && !!window.__napkinFakeStore.get("napkin/rooms/" + window.__napkinRoom.code + "/h")', 15),
              'Start a room with ?fake=1 makes it in the in-memory database')
        check(not sp.evaluate('!!(window.firebase && window.firebase.database)'), 'the Firebase library was never loaded')
        check(not LIVE_HITS, 'no request reached the real database in the whole run (%d stopped: %s)' % (len(LIVE_HITS), LIVE_HITS[:3]))
        c2.close()
        br.close()
finally:
    srv.terminate()
    srv.wait(timeout=10)

bad = [x for x in problems if 'favicon' not in x and not (x.startswith('sw ') and 'ERR_INTERNET_DISCONNECTED' in x)]   # step 9 goes offline on purpose
log('Console problems: %d' % len(bad))
for x in bad[:20]: log('  ' + x)
log('%d PASS, %d FAIL' % (passes[0], len(fails)))
log('ALL PASSED' if not fails and not bad else 'FAILED %d (+%d console problems)' % (len(fails), len(bad)))
log('DONE')
sys.exit(0 if not fails and not bad else 1)
