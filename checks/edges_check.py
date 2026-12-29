"""Napkin Sketch - edge lines check (N-95): dark lines where two faces meet, in the 3D view.
Served locally with the in-memory test database (?fake=1); every request to the real database is stopped and counted (must be 0).
Posts 4 models and checks each gets edge lines with a sane count, that picking a face still works through them, and that
View > Edge lines turns them off and on. Prints PASS/FAIL lines and DONE.   Run from v2:  python checks/edges_check.py"""
import base64, json, os, re, subprocess, sys, tempfile, time
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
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


log('0. test models: a box and the cad_kit post (cad_kit), the barber pole (models/brbr_3.stl)')
sys.path.insert(0, ROOT)
import cad_kit
d = tempfile.mkdtemp(prefix='napkin_edges_')
b64 = lambda f: base64.b64encode(open(f, 'rb').read()).decode()
post = cad_kit.demo_part(); feats = cad_kit.features()
GLB = b64(cad_kit.export_glb(post, os.path.join(d, 'post.glb')))
cad_kit.reset_features(); box = cad_kit.box(30, 20, 10)
BOX = b64(cad_kit.export_stl(box, os.path.join(d, 'box.stl')))
POLE_F = os.path.join(ROOT, 'models', 'brbr_3.stl')   # a local room model (models/ is not in the repo): skipped if absent
POLE = b64(POLE_F) if os.path.exists(POLE_F) else None
cad_kit.reset_features(); cham = cad_kit.extrude(cad_kit.chamfer([(0, 0), (30, 0), (30, 20), (0, 20)], 2, 5), 10)
CHAM = b64(cad_kit.export_stl(cham, os.path.join(d, 'cham.stl')))


PORT = free_port()
srv = subprocess.Popen([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'serve.py'), str(PORT)], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1.2)
POST = '''([code, m]) => window.__napkinFakeStore.client().ref('napkin/rooms/' + code).update({wait: null, model: m})'''
try:
    with sync_playwright() as p:
        br = p.chromium.launch(headless=True, args=['--mute-audio', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        ctx = br.new_context(viewport={'width': 1280, 'height': 800})
        ctx.add_init_script("try { if (window.SpeechSynthesis) SpeechSynthesis.prototype.speak = function (u) { setTimeout(() => { u.onend && u.onend(); }, 5); }; } catch (e) {}")
        ctx.add_init_script("try { if (!localStorage.getItem('napkin_layout')) localStorage.setItem('napkin_layout', JSON.stringify({ three: false })); } catch (e) {}")
        ctx.route(re.compile(r'firebaseio\.com|firebasedatabase\.app'), lambda route: (LIVE_HITS.append(route.request.url[:80]), route.abort()))
        pg = ctx.new_page()
        pg.on('console', lambda m: problems.append('console.%s: %s' % (m.type, m.text[:300])) if m.type in ('error', 'warning') else None)
        pg.on('pageerror', lambda e: problems.append('PAGEERROR: %s' % str(e)[:300]))
        pg.goto('http://127.0.0.1:%d/index.html?fake=1' % PORT, wait_until='load')
        wait_until(pg, '!document.getElementById("gBtn").disabled', 10)
        pg.evaluate('(u) => { window.__napkinFakeGoogle = u; }', {'uid': 'u_edge_tester', 'email': 'edge.tester@example.com', 'name': 'Edge Tester'})
        pg.click('#gBtn'); wait_until(pg, '!document.getElementById("home").hidden', 10)
        pg.click('#newBtn')
        check(wait_until(pg, 'window.__napkinRoom && !document.getElementById("app").hidden && typeof NAPKIN_DEBUG !== "undefined"', 20), 'room started')
        code = pg.evaluate('window.__napkinRoom.code')
        check(pg.evaluate('NAPKIN_DEBUG.edges()')['lines'] == 0, 'no model yet: no edge lines')

        log('1. a box (STL): exactly its 12 edges, no diagonals across the flat faces')
        pg.evaluate(POST, [code, {'name': 'box', 'note': 'box test', 'units': 'mm', 'mesh': {'format': 'stl', 'data': BOX}}])
        check(wait_until(pg, 'NAPKIN_DEBUG.note() === "box test"', 10), 'box shows')
        e = pg.evaluate('NAPKIN_DEBUG.edges()')
        check(e['lines'] == 1 and e['segs'] == 12 and e['shown'] == 1 and e['on'], 'box: 1 edge set, 12 segments, shown (%s)' % e)
        rb = pg.locator('#right').bounding_box(); cx, cy = rb['x'] + rb['width'] / 2, rb['y'] + rb['height'] / 2
        hit = pg.evaluate('NAPKIN_DEBUG.pickAt(%f, %f)' % (cx, cy))
        check(hit is not None and hit['face'] is not None, 'box: a ray at the middle of the view still hits a face (%s)' % hit)
        mi = pg.evaluate('NAPKIN_DEBUG.meshInfo()')
        check(mi['meshes'] == 1, 'edge lines are not counted as meshes (%d)' % mi['meshes'])
        pg.screenshot(path=os.path.join(HERE, 'shots', 'edges_1_box.png'))

        log('1b. a 45 deg chamfer is a real edge: drawn (5-sided block = 15 edges)')
        pg.evaluate(POST, [code, {'name': 'cham', 'note': 'cham test', 'units': 'mm', 'mesh': {'format': 'stl', 'data': CHAM}}])
        check(wait_until(pg, 'NAPKIN_DEBUG.note() === "cham test"', 10), 'chamfered block shows')
        e = pg.evaluate('NAPKIN_DEBUG.edges()')
        check(e['segs'] == 15, 'chamfered block: all 15 edges drawn, the 45 deg chamfer edges included (%d)' % e['segs'])

        if POLE is None: log('2. (skipped: models/brbr_3.stl is not on this PC)')
        else:
            log('2. the barber pole (brbr_3.stl): lines drawn, picking still works')
            pg.evaluate(POST, [code, {'name': 'pole', 'note': 'pole test', 'units': 'mm', 'mesh': {'format': 'stl', 'data': POLE}}])
            check(wait_until(pg, 'NAPKIN_DEBUG.note() === "pole test"', 20), 'pole shows')
            e = pg.evaluate('NAPKIN_DEBUG.edges()'); tris = pg.evaluate('NAPKIN_DEBUG.meshInfo()')['tris']
            check(e['lines'] == 1 and 0 < e['segs'] < tris, 'pole: edge lines drawn (%d segments for %d triangles; the coarse twist facets still show some, see edges_2_pole.png)' % (e['segs'], tris))
            hit = pg.evaluate('NAPKIN_DEBUG.pickAt(%f, %f)' % (cx, cy))
            check(hit is not None, 'pole: picking still hits the model (%s)' % (hit and hit['point']))
            pg.screenshot(path=os.path.join(HERE, 'shots', 'edges_2_pole.png'))

        log('3. the cad_kit post (GLB with features): lines, and a face pick opens its feature')
        pg.evaluate(POST, [code, {'name': 'post', 'note': 'GLB test', 'units': 'mm', 'mesh': {'format': 'glb', 'data': GLB}, 'features': feats}])
        check(wait_until(pg, 'NAPKIN_DEBUG.note() === "GLB test"', 10), 'post shows')
        e = pg.evaluate('NAPKIN_DEBUG.edges()'); tris = pg.evaluate('NAPKIN_DEBUG.meshInfo()')['tris']
        check(e['lines'] >= 1 and 0 < e['segs'] < tris / 2, 'post: %d edge set(s), %d segments for %d triangles' % (e['lines'], e['segs'], tris))
        xy = pg.evaluate('NAPKIN_DEBUG.screenOf("f4")') or pg.evaluate('NAPKIN_DEBUG.screenOf("f1")')
        check(xy is not None, 'a pickable face on screen at %s' % xy)
        if xy:
            pg.mouse.click(xy['x'], xy['y'])
            pr = pg.evaluate('NAPKIN_DEBUG.prop()')
            check(pr and pr['name'] in ('Fillet1', 'Revolve1') and pr['surface'], 'click a face through the lines: %s opens with its surface' % (pr and pr['name']))
            check(pg.evaluate('NAPKIN_DEBUG.highlight()') > 0, 'the picked feature glows')
            pg.screenshot(path=os.path.join(HERE, 'shots', 'edges_3_post_pick.png'))
            pg.click('#fpclose')

        log('4. View > Edge lines: off and back on, remembered on this device')
        pg.click('#right > .pipbar .pname'); pg.click('#edgesBtn')
        e = pg.evaluate('NAPKIN_DEBUG.edges()')
        check(not e['on'] and e['shown'] == 0 and e['lines'] >= 1 and e['label'] == 'Edge lines: off', 'off: lines hidden, menu says "%s"' % e['label'])
        check(pg.evaluate('localStorage.getItem("napkin_edges")') == 'off' and pg.evaluate('NAPKIN_DEBUG.prefs().edges') is False, 'off is saved (this device and the account prefs)')
        pg.evaluate(POST, [code, {'name': 'box', 'note': 'box again', 'units': 'mm', 'mesh': {'format': 'stl', 'data': BOX}}])
        check(wait_until(pg, 'NAPKIN_DEBUG.note() === "box again"', 10) and pg.evaluate('NAPKIN_DEBUG.edges()')['shown'] == 0, 'a new model while off: its lines stay hidden')
        pg.click('#right > .pipbar .pname'); pg.click('#edgesBtn')
        e = pg.evaluate('NAPKIN_DEBUG.edges()')
        check(e['on'] and e['shown'] == e['lines'] == 1 and e['label'] == 'Edge lines: on', 'on again: lines shown')

        log('5. a parts model (the old ring spec) gets lines too')
        pg.evaluate('''(code) => window.__napkinFakeStore.client().ref('napkin/rooms/' + code).update({wait: null, model: {name: 'ring', note: 'ring test', parts: [{type: 'extrude', circle: {cx: 0, cy: 0, r: 20}, holes: [{cx: 0, cy: 0, r: 6}], depth: 6}]}})''', code)
        check(wait_until(pg, 'NAPKIN_DEBUG.note() === "ring test"', 10), 'ring shows')
        e = pg.evaluate('NAPKIN_DEBUG.edges()')
        check(e['lines'] == 1 and e['segs'] > 50, 'ring: the 4 circle edges drawn (%d segments)' % e['segs'])

        log('6. a mesh over the triangle cap gets no lines, no error (cap lowered to 1000 for the check; real cap 150k)')
        pg.evaluate('NAPKIN_DEBUG.edgeCap(1000)')
        pg.evaluate(POST, [code, {'name': 'post', 'note': 'over cap', 'units': 'mm', 'mesh': {'format': 'glb', 'data': GLB}, 'features': feats}])
        check(wait_until(pg, 'NAPKIN_DEBUG.note() === "over cap"', 10), 'post shows again')
        e = pg.evaluate('NAPKIN_DEBUG.edges()'); tris = pg.evaluate('NAPKIN_DEBUG.meshInfo()')['tris']
        check(tris > 1000 and e['lines'] == 0, 'over the cap: %d triangles, %d edge sets (skipped)' % (tris, e['lines']))
        pg.evaluate('NAPKIN_DEBUG.edgeCap(150000)')
        br.close()
finally:
    srv.terminate()

check(not LIVE_HITS, 'no request reached the real database (%d)' % len(LIVE_HITS))
check(not problems, 'no console errors or warnings%s' % ('' if not problems else ': ' + ' | '.join(problems[:5])))
log('%d PASS, %d FAIL' % (passes[0], len(fails)))
log('ALL PASSED' if not fails else 'FAILED: ' + '; '.join(fails))
log('DONE')
