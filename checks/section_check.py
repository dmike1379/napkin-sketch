"""Napkin Sketch - section view check (N-101): View > Section view cuts the 3D model with a plane across X, Y or Z.
Who runs it: by hand or with the other checks, from v2:  python checks/section_check.py
Served locally with the in-memory test database (?fake=1); every request to the real database is stopped and counted (must be 0).
What it checks:
1. A box (STL), 1280 x 800, mouse: with no model it stays off; on: the bar, X through the middle, the half nearer the camera
   cut away, a cut-away spot no longer picks (and its pixel changes), the kept half still picks; the slider moves the cut (by
   value and by the arrow keys); Flip shows the other half; Y and Z each cut through their own middle, facing the camera, and
   a pick on a gray cut face finds nothing; off (the bar's X, and Section in the 3D toolbar) puts every material, pixel and pick back.
2. A 3-part GLB (Parts view): every mesh is cut and gets its gray cut face; a part hidden with the eye or by show only stays
   hidden (its cut face too) and is not picked; Save STL saves the whole parts, the same as with the cut off; a new model
   while cut keeps the cut, across its own size.
3. A phone (390 x 844, real touch): the bar fits inside the 3D pane with finger-sized buttons; Y, Flip and off by taps.
Prints PASS/FAIL lines and DONE. Headless Chrome, muted, speech stubbed."""
import base64, io, json, os, re, struct, subprocess, sys, tempfile, time
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)
import cad_kit, post_model
fails, passes, problems, LIVE_HITS = [], [0], [], []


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


def free_port():
    import socket
    with socket.socket() as k:
        k.bind(('127.0.0.1', 0)); return k.getsockname()[1]


def pixel(pg, x, y):
    from PIL import Image
    im = Image.open(io.BytesIO(pg.screenshot(clip={'x': x - 1, 'y': y - 1, 'width': 3, 'height': 3}))).convert('RGB')
    return im.getpixel((1, 1))


log('0. test models: a 30 x 20 x 10 box (STL) and a 3-part GLB (base, post, see-through ball) built by post_model.py --parts')
d = tempfile.mkdtemp(prefix='napkin_sect_')
P = lambda n: os.path.join(d, n)
b64 = lambda b: base64.b64encode(b).decode()
cad_kit.reset_features(); BOX = b64(open(cad_kit.export_stl(cad_kit.box(30, 20, 10), P('box.stl')), 'rb').read())
cad_kit.reset_features(); cad_kit.export_stl(cad_kit.box(40, 30, 10), P('base.stl'))
cad_kit.reset_features(); cad_kit.export_stl(cad_kit.move(cad_kit.cylinder(8, 40), 20, 15, 10), P('post.stl'))
cad_kit.reset_features(); cad_kit.export_glb(cad_kit.move(cad_kit.sphere(6), 20, 15, 56), P('ball.glb'))
r = subprocess.run([sys.executable, os.path.join(ROOT, 'post_model.py'), '--parts', 'Base=%s:#1f4fd8,Post=%s:#ffffff,Glass ball=%s:#cfe8ff:0.4' % (P('base.stl'), P('post.stl'), P('ball.glb')),
                    '--out', P('three.glb')], cwd=ROOT, capture_output=True, text=True, timeout=120, env=dict(os.environ, NAPKIN_DB='http://127.0.0.1:9'))
check(r.returncode == 0 and os.path.exists(P('three.glb')), 'the 3-part GLB built (rc %d)' % r.returncode)
THREE = b64(open(P('three.glb'), 'rb').read())
POST = '''([code, m]) => window.__napkinFakeStore.client().ref('napkin/rooms/' + code).update({wait: null, model: m})'''
model = lambda data, note, fmt: {'name': 'section test', 'note': note, 'units': 'mm', 'mesh': {'format': fmt, 'data': data}}
INIT = ["try { if (window.SpeechSynthesis) SpeechSynthesis.prototype.speak = function (u) { setTimeout(() => { u.onend && u.onend(); }, 5); }; } catch (e) {}",
        "try { if (!localStorage.getItem('napkin_layout')) localStorage.setItem('napkin_layout', JSON.stringify({ three: false })); } catch (e) {}"]


def start(ctx, who, tap=False):
    pg = ctx.new_page()
    pg.on('console', lambda m: problems.append('console.%s: %s' % (m.type, m.text[:300])) if m.type in ('error', 'warning') else None)
    pg.on('pageerror', lambda e: problems.append('PAGEERROR: %s' % str(e)[:300]))
    pg.goto(URL + 'index.html?fake=1', wait_until='load')
    wait_until(pg, '!document.getElementById("gBtn").disabled', 15)
    pg.evaluate('(u) => { window.__napkinFakeGoogle = u; }', {'uid': 'u_sect_' + who, 'email': 'sect.%s@example.com' % who, 'name': 'Section Tester'})
    (pg.tap if tap else pg.click)('#gBtn'); wait_until(pg, '!document.getElementById("home").hidden', 15)
    (pg.tap if tap else pg.click)('#newBtn')
    check(wait_until(pg, 'window.__napkinRoom && !document.getElementById("app").hidden && typeof NAPKIN_DEBUG !== "undefined"', 20), '%s: room started' % who)
    return pg, pg.evaluate('window.__napkinRoom.code')


def menu(pg, sel, tap=False):
    """a 3D tool sel (N-107: in the 3D toolbar; a menu item: its menu first)"""
    go = pg.tap if tap else pg.click
    if not pg.evaluate('document.getElementById("right").offsetWidth > 0'): go('#tab_3d'); pg.wait_for_timeout(150)   # a tall screen starts on 2D: the 3D tab first
    if pg.evaluate('(s => { const e = document.querySelector(s), t = document.getElementById("tb3d"); return !!(e && t && t.contains(e) && t.hidden); })(%s)' % json.dumps(sel)): go('#tb3dMini')
    m = pg.evaluate('(() => { const e = document.querySelector(%s), m = e && e.closest(".menu"); return m && m.hidden ? m.id : ""; })()' % json.dumps(sel))
    if m: go('[data-menu="%s"]' % m)
    go(sel)


PORT = free_port()
srv = subprocess.Popen([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'serve.py'), str(PORT)], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1.2)
URL = 'http://127.0.0.1:%d/' % PORT
try:
    with sync_playwright() as p:
        br = p.chromium.launch(headless=True, args=['--mute-audio', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        ctx = br.new_context(viewport={'width': 1280, 'height': 800}, accept_downloads=True)
        for s in INIT: ctx.add_init_script(s)
        ctx.route(re.compile(r'firebaseio\.com|firebasedatabase\.app'), lambda route: (LIVE_HITS.append(route.request.url[:80]), route.abort()))
        pg, code = start(ctx, 'desk')
        S = lambda: pg.evaluate('NAPKIN_DEBUG.section()')
        at = lambda x, y, z: pg.evaluate('NAPKIN_DEBUG.screenOfPoint(%f, %f, %f)' % (x, y, z))
        pick = lambda q: pg.evaluate('NAPKIN_DEBUG.pickAt(%f, %f)' % (q['x'], q['y']))
        frame = lambda: pg.wait_for_timeout(250)
        wx = lambda h: h['point'][0] - 15             # a pick gives the mesh's own point: the box STL is 0..30 x 0..20, shown centered

        log('1. a box: off, on, the slider, Flip, each axis, off again')
        menu(pg, '#sectBtn'); s = S()
        check(not s['on'] and not s['bar'] and 'Make it 3D first' in pg.evaluate('NAPKIN_DEBUG.status()'), 'no model yet: Section view stays off and says why')
        pg.evaluate(POST, [code, model(BOX, 'box', 'stl')])
        check(wait_until(pg, 'NAPKIN_DEBUG.note() === "box"', 10), 'box shows')
        s0 = S()
        check(not s0['on'] and not s0['bar'] and s0['label'] == 'Section view: off' and s0['clipped'] == 0 and s0['caps'] == 0 and s0['inScene'] == 0 and not s0['edgeClip'],
              'off: no bar, nothing cut, no cut faces, the menu says "%s"' % s0['label'])
        far, near_ = at(12, 0, 10), at(-12, 0, 10)          # the top face near the +X end (the camera's side) and near the -X end
        top = at(0, 0, 10); h = pick(far); frame(); px0 = pixel(pg, far['x'], far['y']); pxt0 = pixel(pg, top['x'], top['y'])
        check(h is not None and abs(wx(h) - 12) < 1.5, 'before: a pick at the +X end lands there (%s)' % (h and h['point']))
        pg.screenshot(path=os.path.join(HERE, 'shots', 'section_0_box.png'))
        menu(pg, '#sectBtn'); frame(); s = S()
        check(s['on'] and s['bar'] and s['label'] == 'Section view: on' and s['axis'] == 'x' and abs(s['min'] + 15) < 0.01 and abs(s['max'] - 15) < 0.01 and abs(s['at']) < 0.01,
              'on: the bar shows, X through the middle (%.2f of %.1f..%.1f)' % (s['at'], s['min'], s['max']))
        check(s['camSide'] < 0 and s['normal'] == [-1, 0, 0], 'the half nearer the camera is cut away (keeps X <= 0; camera side %.0f)' % s['camSide'])
        check(s['caps'] == 1 and s['capsSeen'] == 1 and s['frame'] and s['clipped'] == s['mats'] >= 1 and s['edgeClip'] and s['hlClip'] and s['val'] == 'X 0 mm',
              'the mesh, its edge lines and the pick glow are cut; one gray cut face; the frame; "%s"' % s['val'])
        h = pick(far); px1 = pixel(pg, far['x'], far['y'])
        check(h is None or wx(h) <= 0.01, 'the cut-away +X end no longer picks (%s)' % (h and h['point']))
        check(sum(abs(a - b) for a, b in zip(px0, px1)) > 60, 'the screen changed where the +X end was (%s -> %s)' % (px0, px1))
        h = pick(near_)
        check(h is not None and abs(wx(h) + 12) < 1.5, 'the kept -X end still picks (%s)' % (h and h['point']))
        pg.screenshot(path=os.path.join(HERE, 'shots', 'section_1_x.png'))
        mid = at(6, 0, 10)
        h = pick(mid); check(h is None or wx(h) <= 0.01, 'X 6 is cut away while the cut is at 0 (%s)' % (h and h['point']))
        pg.evaluate("v => { const e = document.getElementById('sectAt'); e.value = String(v); e.dispatchEvent(new Event('input', { bubbles: true })); }", 800); s = S()
        check(s['t'] == 800 and abs(s['at'] - 9) < 0.01 and abs(s['constant'] - 9) < 0.01 and s['val'] == 'X 9 mm', 'the slider moves the cut: 80%% = X 9 (%s)' % s['val'])
        h = pick(mid)
        check(h is not None and abs(wx(h) - 6) < 1.5, 'X 6 shows and picks again (%s)' % (h and h['point']))
        pg.focus('#sectAt'); pg.keyboard.press('ArrowLeft'); pg.keyboard.press('ArrowLeft'); s = S()
        check(s['t'] == 798, 'the arrow keys move it too (%d)' % s['t'])
        pg.click('#sectFlip'); frame(); s = S()
        check(s['flip'] and s['normal'] == [1, 0, 0] and s['camSide'] > 0, 'Flip: the other half shows (keeps X >= %.2f)' % s['at'])
        h = pick(near_); h2 = pick(far)
        check((h is None or wx(h) >= s['at'] - 0.01) and h2 is not None and abs(wx(h2) - 12) < 1.5, 'after Flip: -X end gone, +X end picks (%s, %s)' % (h and h['point'], h2 and h2['point']))
        pg.click('#sect [data-axis="y"]'); frame(); s = S()
        check(s['axis'] == 'y' and abs(s['min'] + 10) < 0.01 and abs(s['max'] - 10) < 0.01 and abs(s['at']) < 0.01 and abs(abs(s['normal'][1]) - 1) < 1e-9 and s['camSide'] < 0 and s['val'] == 'Y 0 mm',
              'Y: through its own middle (Y %.2f of %.0f..%.0f), the half nearer the camera cut away' % (s['at'], s['min'], s['max']))
        check(pg.evaluate("[...document.querySelectorAll('#sect [data-axis]')].map(b => b.getAttribute('aria-pressed'))") == ['false', 'true', 'false'], 'the Y button shows pressed')
        pg.screenshot(path=os.path.join(HERE, 'shots', 'section_2_y.png'))
        pg.click('#sect [data-axis="z"]'); frame(); s = S()
        check(s['axis'] == 'z' and abs(s['min']) < 0.01 and abs(s['max'] - 10) < 0.01 and abs(s['at'] - 5) < 0.01 and s['normal'] == [0, 0, -1] and s['camSide'] < 0,
              'Z: through its own middle (Z %.2f), the top half cut away' % s['at'])
        h = pick(top); pxt1 = pixel(pg, top['x'], top['y'])
        check(h is None, 'a pick on the gray cut face finds nothing (%s)' % (h and h['point']))
        check(sum(abs(a - b) for a, b in zip(pxt0, pxt1)) > 30, 'the top of the box is gone: the cut face shows there (%s -> %s)' % (pxt0, pxt1))
        pg.screenshot(path=os.path.join(HERE, 'shots', 'section_3_z.png'))
        pg.click('#sectOff'); frame(); s = S()
        check(not s['on'] and not s['bar'] and s['label'] == 'Section view: off' and s['caps'] == 0 and s['inScene'] == 0 and not s['frame'], 'the bar\'s X: off, no bar, no cut faces, no frame')
        check(s['clipped'] == 0 and s['saved'] == 0 and s['sides'] == s0['sides'] and not s['edgeClip'] and not s['hlClip'], 'off puts every material back as it was (sides %s)' % s['sides'])
        px2 = pixel(pg, far['x'], far['y']); h = pick(far)
        check(sum(abs(a - b) for a, b in zip(px0, px2)) < 12 and h is not None and abs(wx(h) - 12) < 1.5, 'off: the +X end looks (%s) and picks as before' % (px2,))
        menu(pg, '#sectBtn'); menu(pg, '#sectBtn'); s = S()
        check(not s['on'] and s['clipped'] == 0 and s['inScene'] == 0, 'on and off again from the 3D toolbar: nothing left behind')

        log('2. a 3-part GLB: every part cut, hidden parts stay hidden, Save STL whole, a new model keeps the cut')
        pg.evaluate(POST, [code, model(THREE, 'three parts', 'glb')])
        check(wait_until(pg, 'NAPKIN_DEBUG.note() === "three parts" && NAPKIN_DEBUG.parts() !== null', 10), 'the 3-part model shows with its Parts panel')
        pt = pg.evaluate('NAPKIN_DEBUG.parts()'); tris = {q['name']: q['tris'] for q in pt['parts']}
        with pg.expect_download() as dl:
            pg.click('#fileBtn'); pg.click('#stl')
        n_off = struct.unpack_from('<I', open(dl.value.path(), 'rb').read(), 80)[0]
        menu(pg, '#sectBtn'); pg.click('#sect [data-axis="x"]'); frame(); s = S()
        check(s['on'] and s['axis'] == 'x' and s['caps'] == 3 and s['capsSeen'] == 3 and s['clipped'] == s['mats'] == 3, 'all 3 parts are cut, each with its gray cut face (%d of %d materials)' % (s['clipped'], s['mats']))
        pg.screenshot(path=os.path.join(HERE, 'shots', 'section_4_parts.png'))
        with pg.expect_download() as dl:
            pg.click('#fileBtn'); pg.click('#stl')
        n_on = struct.unpack_from('<I', open(dl.value.path(), 'rb').read(), 80)[0]
        check(n_on == n_off == sum(tris.values()), 'Save STL while cut: whole parts, the same %d triangles as with the cut off' % n_on)
        xy = pg.evaluate('NAPKIN_DEBUG.screenOfPart("Post")')
        pg.click('#pvlist li:nth-child(2) .pveye'); frame(); s = S(); pt = pg.evaluate('NAPKIN_DEBUG.parts()')
        check(not pt['parts'][1]['seen'] and s['capsSeen'] == 2, 'the eye hides Post: it stays hidden, its cut face too (%d of 3 cut faces show)' % s['capsSeen'])
        h = pick(xy)
        check(not h or h['part'] != 'Post', 'the hidden Post is not picked (%s)' % (h and h['part']))
        pg.click('#pvlist li:nth-child(1) .pvname'); frame(); s = S()
        check(s['capsSeen'] == 1, 'show only Base: one cut face shows (%d)' % s['capsSeen'])
        pg.click('#pvall'); frame(); s = S()
        check(s['capsSeen'] == 3, 'Show all: all 3 cut faces again')
        pg.click('#sect [data-axis="z"]'); pg.evaluate("v => { const e = document.getElementById('sectAt'); e.value = String(v); e.dispatchEvent(new Event('input', { bubbles: true })); }", 60); frame(); s = S()
        check(s['capsSeen'] == 1 and s['at'] < 10, 'a cut low through the base only (Z %.1f): only the base shows a cut face; parts the plane misses get none' % s['at'])
        pg.evaluate("v => { const e = document.getElementById('sectAt'); e.value = String(v); e.dispatchEvent(new Event('input', { bubbles: true })); }", 250); s1 = S()
        pg.evaluate(POST, [code, model(BOX, 'box again', 'stl')])
        check(wait_until(pg, 'NAPKIN_DEBUG.note() === "box again"', 10), 'a new model arrives while cut')
        frame(); s = S()
        check(s['on'] and s['bar'] and s['axis'] == 'z' and s['t'] == 250 and abs(s['min']) < 0.01 and abs(s['max'] - 10) < 0.01 and abs(s['at'] - 2.5) < 0.01 and s['caps'] == 1 and s['clipped'] == s['mats'],
              'it keeps the cut: Z at 25%% of its own height (Z %.2f; was %.2f on the 3 parts)' % (s['at'], s1['at']))
        pg.click('#sectOff'); s = S()
        check(s['clipped'] == 0 and s['inScene'] == 0, 'off again: nothing cut')
        pg.close(); ctx.close()

        log('3. a phone (390 x 844, real touch)')
        ctx = br.new_context(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True, device_scale_factor=2)
        for s in INIT: ctx.add_init_script(s)
        ctx.route(re.compile(r'firebaseio\.com|firebasedatabase\.app'), lambda route: (LIVE_HITS.append(route.request.url[:80]), route.abort()))
        pg, code = start(ctx, 'phone', tap=True)
        S = lambda: pg.evaluate('NAPKIN_DEBUG.section()')
        pg.evaluate(POST, [code, model(BOX, 'box', 'stl')])
        check(wait_until(pg, 'NAPKIN_DEBUG.note() === "box"', 10), 'phone: box shows')
        menu(pg, '#sectBtn', tap=True); s = S()
        check(s['on'] and s['bar'], 'phone: a tap on Section in the 3D toolbar turns it on')
        rb = pg.locator('#right').bounding_box(); sb = pg.locator('#sect').bounding_box()
        hs = [pg.locator(q).bounding_box()['height'] for q in ('#sect [data-axis="x"]', '#sectFlip', '#sectOff')]
        check(sb['x'] >= rb['x'] - 1 and sb['x'] + sb['width'] <= rb['x'] + rb['width'] + 1 and sb['y'] >= rb['y'] and sb['y'] + sb['height'] <= rb['y'] + rb['height'] + 1,
              'phone: the bar fits inside the 3D pane (%d x %d)' % (sb['width'], sb['height']))
        check(min(hs) >= 34, 'phone: finger-sized buttons (%s px)' % [round(x) for x in hs])
        pg.screenshot(path=os.path.join(HERE, 'shots', 'section_5_phone.png'))
        pg.tap('#sect [data-axis="y"]'); s = S()
        check(s['axis'] == 'y', 'phone: tap Y')
        f0 = s['flip']; pg.tap('#sectFlip'); s = S()
        check(s['flip'] != f0, 'phone: tap Flip')
        pg.tap('#sectOff'); s = S()
        check(not s['on'] and s['clipped'] == 0 and not s['bar'], 'phone: tap X, off')
        br.close()
finally:
    srv.terminate()

check(not LIVE_HITS, 'no request reached the real database (%d)' % len(LIVE_HITS))
check(not problems, 'no console errors or warnings%s' % ('' if not problems else ': ' + ' | '.join(problems[:5])))
log('%d PASS, %d FAIL' % (passes[0], len(fails)))
log('ALL PASSED' if not fails else 'FAILED: ' + '; '.join(fails))
log('DONE')
