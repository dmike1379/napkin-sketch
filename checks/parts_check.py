"""Napkin Sketch - Parts view check (N-96): a model made of several named, colored parts, in the 3D view.
Who runs it: by hand or with the other checks, from v2:  python checks/parts_check.py [--base URL]
  --base URL: run the page part against another address (e.g. the live site); it still only uses ?fake=1, the in-memory
  test database. Every request to the real database is stopped and counted (must be 0).
What it checks:
0. post_model.py --parts (the real command line) builds one GLB: names, colors, opacity, a C:\\ path, errors (missing file,
   bad color, same name twice, --parts with --mesh), decimation of a closed part over the size limit, a plain error for an
   open part that cannot be decimated, and the part names read back.
1. The page (1280 x 800, mouse): 3 rows in order, swatches and mesh colors as typed, the see-through part, edge lines per
   part; the eye hides the mesh and its edges (and a pixel on screen changes), a pick goes through a hidden part, Save STL
   takes only the parts that show, isolate and back (the earlier hidden state comes back), Show all, the fold remembered,
   a surface pick on a tagged part opens its feature, view cube, Freeze and draw, picture in picture hides the panel.
2. Unchanged: a single-part cad_kit GLB, an STL and a 2-part parts spec show no Parts panel and look as before; a GLB from
   another tool (no napkin tags) lists its top-level nodes.
3. A phone (390 x 844, real touch): the panel starts folded, finger-sized rows, tap to hide and to isolate, inside the pane.
Prints PASS/FAIL lines and DONE. Headless Chrome, muted, speech stubbed."""
import base64, io, json, os, re, struct, subprocess, sys, tempfile, time
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)
import cad_kit, parts_glb, post_model
fails, passes, problems, LIVE_HITS = [], [0], [], []
BASE = sys.argv[sys.argv.index('--base') + 1].rstrip('/') + '/' if '--base' in sys.argv else None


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


def run(*args):
    r = subprocess.run([sys.executable, os.path.join(ROOT, 'post_model.py')] + list(args), cwd=ROOT, capture_output=True, text=True, timeout=120,
                       env=dict(os.environ, NAPKIN_DB='http://127.0.0.1:9'))   # never a real database (nothing should be sent anyway)
    return r.returncode, r.stdout + r.stderr


def stl_tris(data):
    return struct.unpack_from('<I', data, 80)[0]


def rgb(h):
    return 'rgb(%d, %d, %d)' % (int(h[1:3], 16), int(h[3:5], 16), int(h[5:7], 16))


log('0. post_model.py --parts: the real command line builds one GLB')
d = tempfile.mkdtemp(prefix='napkin_parts_')
P = lambda n: os.path.join(d, n)
cad_kit.reset_features(); cad_kit.export_stl(cad_kit.box(40, 30, 10), P('base.stl'))
cad_kit.reset_features(); cad_kit.export_stl(cad_kit.move(cad_kit.cylinder(8, 40), 20, 15, 10), P('post.stl'))
cad_kit.reset_features(); cad_kit.export_glb(cad_kit.move(cad_kit.sphere(6), 20, 15, 56), P('ball.glb'))
BALL_FEATS = cad_kit.features()
COLORS = {'Base': '#1f4fd8', 'Post': '#ffffff', 'Glass ball': '#cfe8ff'}
SPEC = 'Base=%s:#1f4fd8, Post=%s:#FFF ,Glass ball=%s:#cfe8ff:0.4' % (P('base.stl'), P('post.stl'), P('ball.glb'))
rc, out = run('--parts', SPEC, '--out', P('three.glb'))
check(rc == 0 and 'not sent: no room code' in out and os.path.exists(P('three.glb')), 'build only (no room code): GLB written, nothing sent (rc %d)' % rc)
check('part 3/3 Glass ball' in out and 'opacity 0.4' in out and 'face tags kept' in out, 'progress lists each part (the GLB part keeps its face tags)')
glb = open(P('three.glb'), 'rb').read()
jl = struct.unpack_from('<I', glb, 12)[0]; G = json.loads(glb[20:20 + jl])
check([n['name'] for n in G['nodes']] == ['Base', 'Post', 'Glass ball'] and len(G['meshes']) == 3 and len(G['materials']) == 3,
      'one node, mesh and material per part, in the order given (%s)' % [n['name'] for n in G['nodes']])
check([n['extras']['napkin_part']['color'] for n in G['nodes']] == ['#1f4fd8', '#ffffff', '#cfe8ff'], 'colors kept as typed (#FFF -> #ffffff)')
check(G['materials'][2].get('alphaMode') == 'BLEND' and abs(G['materials'][2]['pbrMetallicRoughness']['baseColorFactor'][3] - 0.4) < 1e-6
      and 'alphaMode' not in G['materials'][0], 'opacity 0.4 = see-through (BLEND); the others solid')
check(abs(G['materials'][1]['pbrMetallicRoughness']['baseColorFactor'][0] - 1.0) < 1e-6
      and abs(G['materials'][0]['pbrMetallicRoughness']['baseColorFactor'][2] - parts_glb.srgb_to_linear('#1f4fd8')[2]) < 1e-6, 'colors stored linear (glTF)')
check('napkin_faces' in G['meshes'][2].get('extras', {}) and 'NORMAL' in G['meshes'][0]['primitives'][0]['attributes'], 'smooth normals on the STL parts; face tags on the cad_kit part')
check(post_model.glb_part_names(glb) == ['Base', 'Post', 'Glass ball'], 'part names read back from the GLB')
pp = parts_glb.parse_parts(r'Body=C:\x\y z\a.stl:#abc:0.5')
check(pp == [{'name': 'Body', 'path': r'C:\x\y z\a.stl', 'color': '#aabbcc', 'opacity': 0.5}], 'a C:\\ path with a space reads right (%s)' % pp)
rc, out = run('--parts', 'A=%s:#ffffff,B=%s:#000000' % (P('base.stl'), P('nope.stl')), '--out', P('x.glb'))
check(rc == 1 and 'file not found' in out and not os.path.exists(P('x.glb')), 'a missing file: plain error, nothing written')
rc, out = run('--parts', 'A=%s:red' % P('base.stl'), '--out', P('x.glb'))
check(rc == 1 and 'cannot read part' in out, 'a color that is not #rrggbb: plain error')
rc, out = run('--parts', 'A=%s:#ffffff,a=%s:#000000' % (P('base.stl'), P('post.stl')), '--out', P('x.glb'))
check(rc == 1 and 'same name' in out, 'two parts with the same name: refused')
rc, out = run('TEST01', '--parts', 'A=%s:#ffffff' % P('base.stl'), '--mesh', P('three.glb'))
check(rc == 2 and 'not both' in out, '--parts with --mesh: refused')
rc, out = run('--parts', 'A=%s:#ffffff:2' % P('base.stl'), '--out', P('x.glb'))
check(rc == 1 and 'opacity' in out, 'opacity over 1: refused')
cad_kit.reset_features(); cad_kit.export_stl(cad_kit.sphere(20, 300), P('round.stl'))
logs = []
info = parts_glb.build(parts_glb.parse_parts('Round=%s:#ff8800,Base=%s:#00aa00' % (P('round.stl'), P('base.stl'))), P('dec.glb'), 400 * 1024, log=logs.append)
r0 = info['parts'][0]
check(info['decimated_pct'] and r0['triangles'] < r0['triangles_in'] and info['bytes'] <= 400 * 1024 and info['parts'][1]['triangles'] == 12,
      'over the limit (400 KB for the test): the closed part is decimated (%d -> %d triangles at %s %% of its size, %d KB)' % (r0['triangles_in'], r0['triangles'], info['decimated_pct'], info['bytes'] // 1024))
cad_kit.reset_features(); cad_kit.export_stl(cad_kit.sphere(150, 300), P('huge.stl'))
cad_kit.reset_features(); cad_kit.export_stl(cad_kit.move(cad_kit.sphere(0.5, 32), 200, 0, 0), P('pin.stl'))
info = parts_glb.build(parts_glb.parse_parts('Huge=%s:#ff8800,Pin=%s:#00aa00' % (P('huge.stl'), P('pin.stl'))), P('pin.glb'), 300 * 1024, log=lambda m: None)
pin = info['parts'][1]
check(info['parts'][0]['triangles'] < info['parts'][0]['triangles_in'] and pin['triangles'] >= pin['triangles_in'] * 0.5,
      'a small pin beside a big body keeps its shape (each part decimates by its own size): pin %d -> %d triangles' % (pin['triangles_in'], pin['triangles']))
cad_kit.reset_features(); cad_kit.export_glb(cad_kit.sphere(30, 300), P('bigball.glb'))
info = parts_glb.build(parts_glb.parse_parts('Ball=%s:#ff8800,Base=%s:#00aa00' % (P('bigball.glb'), P('base.stl'))), P('glbdec.glb'), 400 * 1024, log=lambda m: None)
check(info['decimated_pct'] and info['parts'][0]['triangles'] < info['parts'][0]['triangles_in'], 'a closed cad_kit GLB part can be decimated too (%d -> %d)' % (info['parts'][0]['triangles_in'], info['parts'][0]['triangles']))
logs = []
parts_glb.build(parts_glb.parse_parts('A=%s:#ff8800,B=%s:#00aa00' % (P('ball.glb'), P('ball.glb'))), P('tags.glb'), 3 * 2 ** 20, log=logs.append)
jl2 = struct.unpack_from('<I', open(P('tags.glb'), 'rb').read(), 12)[0]; G3 = json.loads(open(P('tags.glb'), 'rb').read()[20:20 + jl2])
check('napkin_faces' in G3['meshes'][0].get('extras', {}) and 'napkin_faces' not in G3['meshes'][1].get('extras', {}) and any('face tags dropped' in m for m in logs),
      'two cad_kit GLB parts: only the first keeps its face tags (both number from f1), and the log says so')
raw = open(P('base.stl'), 'rb').read(); open(P('tail.stl'), 'wb').write(b'solid exported by a tool'.ljust(80) + raw[80:] + b'\x00\x00')
check(len(parts_glb.read_stl(P('tail.stl'))[1]) == 12, 'a binary STL whose header says "solid" and with 2 extra bytes at the end still reads')
rc, out = run('--parts', 'A=%s:#ffffff' % P('base.stl'), '--out', P('x.stl'))
check(rc == 2 and '.glb' in out and not os.path.exists(P('x.stl')), '--out that is not .glb: refused')
raw = open(P('round.stl'), 'rb').read(); n = stl_tris(raw)
open(P('open.stl'), 'wb').write(raw[:80] + struct.pack('<I', n - 1) + raw[84:84 + 50 * (n - 1)])   # one triangle short: not closed
try:
    parts_glb.build(parts_glb.parse_parts('Open=%s:#ff8800' % P('open.stl')), P('open.glb'), 400 * 1024, log=lambda m: None); ok = False; msg = 'built'
except parts_glb.PartsError as e:
    ok, msg = 'no part is closed' in str(e) and not os.path.exists(P('open.glb')), str(e)
check(ok, 'an open part over the limit: plain error, nothing written (%s)' % msg[:90])
info = parts_glb.build(parts_glb.parse_parts('Open=%s:#ff8800,Base=%s:#00aa00' % (P('open.stl'), P('base.stl'))), P('open2.glb'), 3 * 2 ** 20, log=lambda m: None)
check(not info['parts'][0]['smooth'] and info['parts'][1]['smooth'], 'an open part under the limit is still posted (flat shading)')
# a GLB "from another tool": the same parts without napkin tags
G2 = json.loads(json.dumps(G)); [n.pop('extras') for n in G2['nodes']]
js = json.dumps(G2).encode(); js += b' ' * ((4 - len(js) % 4) % 4); binc = glb[20 + jl:]
OTHER = struct.pack('<4sII', b'glTF', 2, 12 + 8 + len(js) + len(binc)) + struct.pack('<I4s', len(js), b'JSON') + js + binc
b64 = lambda b: base64.b64encode(b).decode()
THREE = b64(glb)
cad_kit.reset_features(); post = cad_kit.demo_part(); POST_FEATS = cad_kit.features()
SINGLE = b64(open(cad_kit.export_glb(post, P('post1.glb')), 'rb').read())
cad_kit.reset_features(); BOX = b64(open(cad_kit.export_stl(cad_kit.box(30, 20, 10), P('box.stl')), 'rb').read())
lin2srgb = lambda c: round(255 * (12.92 * c if c <= 0.0031308 else 1.055 * c ** (1 / 2.4) - 0.055))
SINGLE_HEX = '#%02x%02x%02x' % tuple(lin2srgb(c) for c in (0.25, 0.5, 0.9))   # cad_kit's default color, as three.js shows it


def model(data, note, fmt='glb', feats=None):
    m = {'name': 'parts test', 'note': note, 'units': 'mm', 'mesh': {'format': fmt, 'data': data}}
    if feats: m['features'] = feats
    return m


POST = '''([code, m]) => window.__napkinFakeStore.client().ref('napkin/rooms/' + code).update({wait: null, model: m})'''


def menu(pg, btn, sel):
    """Click an item in a menu (File, Room, or a pane's own menu under its name): open the menu first unless it is open already."""
    if pg.evaluate('document.querySelector(%s).closest(".menu").hidden' % json.dumps(sel)):
        pg.click(btn)
    pg.click(sel)


def pixel(pg, x, y):
    from PIL import Image
    im = Image.open(io.BytesIO(pg.screenshot(clip={'x': x - 1, 'y': y - 1, 'width': 3, 'height': 3}))).convert('RGB')
    return im.getpixel((1, 1))


def start(ctx, who):
    pg = ctx.new_page()
    pg.on('console', lambda m: problems.append('console.%s: %s' % (m.type, m.text[:300])) if m.type in ('error', 'warning') else None)
    pg.on('pageerror', lambda e: problems.append('PAGEERROR: %s' % str(e)[:300]))
    pg.goto(URL + 'index.html?fake=1', wait_until='load')
    wait_until(pg, '!document.getElementById("gBtn").disabled', 15)
    pg.evaluate('(u) => { window.__napkinFakeGoogle = u; }', {'uid': 'u_parts_' + who, 'email': 'parts.%s@example.com' % who, 'name': 'Parts Tester'})
    (pg.tap if who == 'phone' else pg.click)('#gBtn'); wait_until(pg, '!document.getElementById("home").hidden', 15)
    (pg.tap if who == 'phone' else pg.click)('#newBtn')
    check(wait_until(pg, 'window.__napkinRoom && !document.getElementById("app").hidden && typeof NAPKIN_DEBUG !== "undefined"', 20), '%s: room started' % who)
    return pg, pg.evaluate('window.__napkinRoom.code')


srv = None
if BASE:
    URL = BASE
else:
    PORT = free_port()
    srv = subprocess.Popen([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'serve.py'), str(PORT)], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1.2)
    URL = 'http://127.0.0.1:%d/' % PORT
log('   page at %s' % URL)
try:
    with sync_playwright() as p:
        br = p.chromium.launch(headless=True, args=['--mute-audio', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        INIT = ["try { if (window.SpeechSynthesis) SpeechSynthesis.prototype.speak = function (u) { setTimeout(() => { u.onend && u.onend(); }, 5); }; } catch (e) {}",
                "try { if (!localStorage.getItem('napkin_layout')) localStorage.setItem('napkin_layout', JSON.stringify({ three: false })); } catch (e) {}"]
        ctx = br.new_context(viewport={'width': 1280, 'height': 800}, accept_downloads=True)
        for s in INIT: ctx.add_init_script(s)
        ctx.route(re.compile(r'firebaseio\.com|firebasedatabase\.app'), lambda route: (LIVE_HITS.append(route.request.url[:80]), route.abort()))
        pg, code = start(ctx, 'desk')

        log('1. a 3-part model: rows, colors, see-through part, edge lines per part')
        pg.evaluate(POST, [code, model(THREE, 'three parts', feats=BALL_FEATS)])
        check(wait_until(pg, 'NAPKIN_DEBUG.note() === "three parts" && NAPKIN_DEBUG.parts() !== null', 10), 'the Parts panel shows')
        dup = pg.evaluate("(() => { const ids = [...document.querySelectorAll('[id]')].map(e => e.id); return ids.filter((x, i) => ids.indexOf(x) !== i); })()")
        check(dup == [], 'no element id is used twice in the page (%s)' % dup)
        pt = pg.evaluate('NAPKIN_DEBUG.parts()')
        check([r['name'] for r in pt['rows']] == ['Base', 'Post', 'Glass ball'], '3 rows in order, names as typed (space kept): %s' % [r['name'] for r in pt['rows']])
        check(all(r['swatch'] == rgb(COLORS[r['name']]) for r in pt['rows']), 'swatches are the typed colors (%s)' % [r['swatch'] for r in pt['rows']])
        check(all(q['colors'] == [COLORS[q['name']]] for q in pt['parts']), 'each mesh keeps its own color (%s)' % [q['colors'] for q in pt['parts']])
        check(abs(pt['parts'][2]['opacity'] - 0.4) < 1e-3 and pt['parts'][0]['opacity'] == 1, 'the glass ball is see-through (0.4)')
        check(all(q['edges'] >= 1 and q['edgesSeen'] == q['edges'] and q['seen'] for q in pt['parts']), 'every part has its own edge lines, shown')
        check(pt['all'] and pt['open'] and pt['isolated'] is None, 'Show all greyed (all shown), panel open on a wide screen')
        rb = pg.locator('#right').bounding_box(); pb = pg.locator('#pview').bounding_box()
        check(pb['x'] + pb['width'] <= rb['x'] + rb['width'] - 5 and pb['x'] > rb['x'] + rb['width'] / 2 and pb['y'] > rb['y'], 'panel sits at the upper right of the 3D pane')
        pg.screenshot(path=os.path.join(HERE, 'shots', 'parts_1_three.png'))

        log('1b. the eye hides a part, its edges, its pixels, its picks and its share of Save STL')
        xy = pg.evaluate('NAPKIN_DEBUG.screenOfPart("Post")')
        hit = pg.evaluate('NAPKIN_DEBUG.pickAt(%f, %f)' % (xy['x'], xy['y']))
        check(hit and hit['part'] == 'Post', 'a pick at the post lands on Post (%s)' % (hit and hit['part']))
        px0 = pixel(pg, xy['x'], xy['y'])
        pg.click('#pvlist li:nth-child(2) .pveye')
        pt = pg.evaluate('NAPKIN_DEBUG.parts()'); q = pt['parts'][1]
        check(not q['shown'] and not q['seen'] and q['edgesSeen'] == 0 and pt['rows'][1]['off'] and pt['rows'][1]['eye'] == 'Show Post',
              'eye: Post hidden, its %d edge set(s) hidden too, row dimmed, eye says "Show Post"' % q['edges'])
        check(pt['parts'][0]['seen'] and pt['parts'][2]['seen'] and not pt['all'], 'the other parts still show; Show all is live')
        pg.wait_for_timeout(200); px1 = pixel(pg, xy['x'], xy['y'])
        check(sum(abs(a - b) for a, b in zip(px0, px1)) > 60, 'the screen really changed where the post was (%s -> %s)' % (px0, px1))
        hit = pg.evaluate('NAPKIN_DEBUG.pickAt(%f, %f)' % (xy['x'], xy['y']))
        check(not hit or hit['part'] != 'Post', 'a pick there goes through the hidden post (%s)' % (hit and hit['part']))
        tris = {q['name']: q['tris'] for q in pt['parts']}
        with pg.expect_download() as dl:
            menu(pg, '#fileBtn', '#stl')
        n = stl_tris(open(dl.value.path(), 'rb').read())
        check(n == tris['Base'] + tris['Glass ball'], 'Save STL: only the 2 parts that show (%d triangles = %d + %d)' % (n, tris['Base'], tris['Glass ball']))
        check('2 of 3 parts' in pg.evaluate('NAPKIN_DEBUG.status()'), 'status says it saved 2 of 3 parts')
        pg.click('#pvlist li:nth-child(2) .pveye')
        check(pg.evaluate('NAPKIN_DEBUG.parts()')['parts'][1]['seen'], 'eye again: Post back')

        log('1c. isolate: tap a name to show only it, again to bring back what showed before')
        pg.click('#pvlist li:nth-child(3) .pveye')                           # hide the ball first
        pg.click('#pvlist li:nth-child(1) .pvname')                          # only Base
        pt = pg.evaluate('NAPKIN_DEBUG.parts()')
        check([q['seen'] for q in pt['parts']] == [True, False, False] and pt['isolated'] == 0 and pt['rows'][0]['iso'], 'tap Base: only Base shows, its row marked')
        bx = pg.evaluate('NAPKIN_DEBUG.screenOfPart("Base")')
        pg.mouse.click(bx['x'], bx['y'])
        check('on Base' in pg.evaluate('NAPKIN_DEBUG.status()'), 'a click on Base (no feature data) names the part: "%s"' % pg.evaluate('NAPKIN_DEBUG.status()'))
        pg.click('#pvlist li:nth-child(2) .pvname')                          # from Base to Post
        check([q['seen'] for q in pg.evaluate('NAPKIN_DEBUG.parts()')['parts']] == [False, True, False], 'tap Post: only Post')
        pg.click('#pvlist li:nth-child(2) .pvname')                          # back
        pt = pg.evaluate('NAPKIN_DEBUG.parts()')
        check([q['seen'] for q in pt['parts']] == [True, True, False] and pt['isolated'] is None, 'tap Post again: back to before (ball still hidden)')
        pg.click('#pvlist li:nth-child(1) .pvname'); pg.click('#pvlist li:nth-child(3) .pveye')   # isolated Base, then the ball's eye
        pt = pg.evaluate('NAPKIN_DEBUG.parts()')
        check(pt['isolated'] is None and [q['seen'] for q in pt['parts']] == [True, False, True], 'an eye tap while isolated: that part shows too, the rest stay as isolated, isolate ends')
        pg.click('#pvall')
        pt = pg.evaluate('NAPKIN_DEBUG.parts()')
        check(all(q['seen'] for q in pt['parts']) and pt['all'] and pt['isolated'] is None, 'Show all: every part back')

        log('1d. a pick on the tagged part opens its feature; view cube; fold remembered; Freeze; picture in picture')
        gx = pg.evaluate('NAPKIN_DEBUG.screenOfPart("Glass ball")')
        hit = pg.evaluate('NAPKIN_DEBUG.pickAt(%f, %f)' % (gx['x'], gx['y']))
        check(hit and hit['part'] == 'Glass ball' and hit['feature'] == 'f1', 'the see-through ball still picks, with its face tag (%s)' % ((hit and (hit['part'], hit['feature'])),))
        pg.mouse.click(gx['x'], gx['y'])
        pr = pg.evaluate('NAPKIN_DEBUG.prop()')
        check(pr is not None and pr['surface'], 'click it: its feature opens with the surface (%s)' % (pr and pr['name']))
        if pr: pg.click('#fpclose')
        pg.click('#vbtn'); pg.click('#vmenu [data-view="top"]')
        check(wait_until(pg, '!NAPKIN_DEBUG.camView().moving && NAPKIN_DEBUG.camView().dir[2] > 0.99', 5), 'view cube Top still works')
        pg.click('#vbtn'); pg.click('#vmenu [data-view="iso"]'); wait_until(pg, '!NAPKIN_DEBUG.camView().moving', 5)
        pg.click('#pvtoggle')
        check(not pg.evaluate('NAPKIN_DEBUG.parts()')['open'] and pg.evaluate('localStorage.getItem("napkin_parts")') == 'shut', 'header folds the panel (remembered on this device)')
        pg.click('#pvtoggle')
        check(pg.evaluate('NAPKIN_DEBUG.parts()')['open'], 'and opens it again')
        pg.click('#pvlist li:nth-child(2) .pveye')
        pg.click('#freeze')
        check(wait_until(pg, '!!(window.__napkinRoom.frozen)', 10), 'Freeze and draw with a part hidden makes the still')
        if pg.evaluate('!!window.__napkinRoom.frozen'):
            menu(pg, '#left > .pipbar .pname', '#unfreeze'); wait_until(pg, '!window.__napkinRoom.frozen', 10)   # N-107: Close still is in the 2D menu
        pg.click('#pvlist li:nth-child(2) .pveye')
        L0 = pg.evaluate('NAPKIN_DEBUG.panes()')
        pg.evaluate("NAPKIN_DEBUG.paneOp('Float', '3d')")
        check(wait_until(pg, 'document.getElementById("right").classList.contains("small")', 5) and pg.is_hidden('#pview'), 'a floating (small) 3D window shows no Parts panel')
        pg.click('#right > .pipbar .pipbig')
        check(wait_until(pg, 'document.getElementById("pview").offsetParent !== null', 5), 'Full screen: 3D big, the panel is back')
        pg.evaluate("(L) => NAPKIN_DEBUG.paneLayout(L)", L0)

        log('2. unchanged: a single-part GLB, an STL and a parts spec show no Parts panel')
        pg.evaluate(POST, [code, model(SINGLE, 'single', feats=POST_FEATS)])
        check(wait_until(pg, 'NAPKIN_DEBUG.note() === "single"', 10) and pg.evaluate('NAPKIN_DEBUG.parts()') is None and pg.is_hidden('#pview'), 'cad_kit GLB: no Parts panel')
        mi = pg.evaluate('NAPKIN_DEBUG.meshInfo()'); e = pg.evaluate('NAPKIN_DEBUG.edges()')
        check(mi['meshes'] == 1 and mi['colors'] == [SINGLE_HEX] and e['lines'] == 1 and e['shown'] == 1 and 0 < e['segs'] < mi['tris'] / 2,
              'it looks as before: 1 mesh, its own color %s, 1 edge set (%d segments)' % (mi['colors'], e['segs']))
        with pg.expect_download() as dl:
            menu(pg, '#fileBtn', '#stl')
        check(stl_tris(open(dl.value.path(), 'rb').read()) == mi['tris'], 'Save STL: the whole part (%d triangles)' % mi['tris'])
        xy = pg.evaluate('NAPKIN_DEBUG.screenOf("f1")')
        if xy:
            pg.mouse.click(xy['x'], xy['y'])
            check(pg.evaluate('NAPKIN_DEBUG.prop()') is not None, 'face pick still opens a feature on a single part')
            pg.click('#fpclose')
        else:
            check(False, 'a pickable face on the single part')
        pg.evaluate(POST, [code, model(BOX, 'box stl', fmt='stl')])
        check(wait_until(pg, 'NAPKIN_DEBUG.note() === "box stl"', 10) and pg.evaluate('NAPKIN_DEBUG.parts()') is None
              and pg.evaluate('NAPKIN_DEBUG.meshInfo()')['colors'] == ['#3d8ef0'], 'STL: no panel, still blue')
        pg.evaluate('''(code) => window.__napkinFakeStore.client().ref('napkin/rooms/' + code).update({wait: null, model: {name: 'two', note: 'two spec',
            parts: [{type: 'extrude', outline: [[0,0],[20,0],[20,10],[0,10]], depth: 5}, {type: 'extrude', circle: {cx: 40, cy: 5, r: 5}, depth: 8}]}})''', code)
        check(wait_until(pg, 'NAPKIN_DEBUG.note() === "two spec"', 10) and pg.evaluate('NAPKIN_DEBUG.parts()') is None
              and pg.evaluate('NAPKIN_DEBUG.meshInfo()')['meshes'] == 2, 'a 2-part parts spec: no panel (as before)')
        pg.evaluate(POST, [code, model(b64(OTHER), 'other tool')])
        check(wait_until(pg, 'NAPKIN_DEBUG.note() === "other tool" && NAPKIN_DEBUG.parts() !== null', 10)
              and [r['name'] for r in pg.evaluate('NAPKIN_DEBUG.parts()')['rows']] == ['Base', 'Post', 'Glass ball'], 'a GLB from another tool (no napkin tags): its top-level nodes are the parts')
        pg.close(); ctx.close()

        log('3. a phone (390 x 844, real touch)')
        ctx = br.new_context(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True, device_scale_factor=2)
        for s in INIT: ctx.add_init_script(s)
        ctx.route(re.compile(r'firebaseio\.com|firebasedatabase\.app'), lambda route: (LIVE_HITS.append(route.request.url[:80]), route.abort()))
        pg, code = start(ctx, 'phone')
        pg.evaluate(POST, [code, model(THREE, 'three parts', feats=BALL_FEATS)])
        check(wait_until(pg, 'NAPKIN_DEBUG.note() === "three parts" && NAPKIN_DEBUG.parts() !== null', 10), 'phone: the Parts panel shows')
        check(not pg.evaluate('NAPKIN_DEBUG.parts()')['open'], 'phone: it starts folded to a small "Parts" tab')
        if not pg.evaluate('document.getElementById("right").offsetWidth > 0'): pg.tap('#tab_3d'); pg.wait_for_timeout(300)   # N-107: a tall phone starts on 2D; the 3D waits as a tab
        pg.tap('#pvtoggle')
        check(pg.evaluate('NAPKIN_DEBUG.parts()')['open'], 'phone: a tap opens it')
        hs = [pg.locator('#pvlist li:nth-child(%d)' % i).bounding_box()['height'] for i in (1, 2, 3)]
        eb = pg.locator('#pvlist li:nth-child(1) .pveye').bounding_box()
        check(min(hs) >= 40 and eb['width'] >= 40, 'phone: finger-sized rows (%s px) and eye (%d px)' % ([round(h) for h in hs], eb['width']))
        rb = pg.locator('#right').bounding_box(); pb = pg.locator('#pview').bounding_box()
        check(pb['x'] >= rb['x'] and pb['x'] + pb['width'] <= rb['x'] + rb['width'] + 1 and pb['y'] + pb['height'] <= rb['y'] + rb['height'],
              'phone: the panel stays inside the 3D pane (%d x %d)' % (pb['width'], pb['height']))
        pg.screenshot(path=os.path.join(HERE, 'shots', 'parts_3_phone.png'))
        pg.tap('#pvlist li:nth-child(1) .pveye')
        check(not pg.evaluate('NAPKIN_DEBUG.parts()')['parts'][0]['seen'], 'phone: tap the eye hides Base')
        pg.tap('#pvlist li:nth-child(3) .pvname')
        check([q['seen'] for q in pg.evaluate('NAPKIN_DEBUG.parts()')['parts']] == [False, False, True], 'phone: tap a name shows only that part')
        pg.tap('#pvlist li:nth-child(3) .pvname')
        check([q['seen'] for q in pg.evaluate('NAPKIN_DEBUG.parts()')['parts']] == [False, True, True], 'phone: tap it again, back to before')
        pg.tap('#pvall')
        check(all(q['seen'] for q in pg.evaluate('NAPKIN_DEBUG.parts()')['parts']), 'phone: Show all')
        pg.screenshot(path=os.path.join(HERE, 'shots', 'parts_3b_phone_open.png'))
        br.close()
finally:
    if srv: srv.terminate()

check(not LIVE_HITS, 'no request reached the real database (%d)' % len(LIVE_HITS))
check(not problems, 'no console errors or warnings%s' % ('' if not problems else ': ' + ' | '.join(problems[:5])))
log('%d PASS, %d FAIL' % (passes[0], len(fails)))
log('ALL PASSED' if not fails else 'FAILED: ' + '; '.join(fails))
log('DONE')
