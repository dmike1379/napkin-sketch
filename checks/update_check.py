"""Napkin Sketch - update check: the page (index.html) and its code (js/app.js) from different releases.
Who runs it: by hand or with the other checks, from v2:  python checks/update_check.py [--base URL] [--marks]
  --base URL: run against another address (e.g. the live site); it still only uses ?fake=1, the in-memory test database.
  --marks: only part 0 (no browser, a second): run it before every push.
Why: for a few minutes around an update a phone can get the new code inside the older page, because the site's files do
not all change at the same moment. On 12/27 (v37) that stopped the app and left the 3D view black. js/app.js now reloads
once when the page's napkin-release mark differs from its RELEASE, and never more than once per release in a tab.
What it checks:
0. The release mark in index.html, RELEASE in js/app.js and VERSION in sw.js agree (bump all three together).
1. Same release: the page loads once, no reload.
2. Tonight's mix, the old page (the v36 index.html, from git 0707ec4) with the new code, and the old page keeps coming:
   exactly one reload, then the app starts anyway, the 3D view shows Claude's model, no page error.
3. The old page once, then the new one: one reload, and the new page's Open a model is there.
4. The old page with no sessionStorage (private modes can block it): no reload at all, the app starts.
5. The new page with the older code (the v36 js/app.js): it has no release check, and the app starts.
6. A weak signal bringing different old pages in turn (the v36 page, then a page marked v37, again and again): still only
   one reload, then the app starts.
Page loads are counted as page requests seen by the test (a page that reloads itself may never finish its first load).
Prints PASS/FAIL lines and DONE. Headless Chrome, muted, speech stubbed."""
import base64, os, re, struct, subprocess, sys, time, urllib.request
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
OLD = '0707ec4'                                    # the last v36 commit: the page and code phones held on 12/27
fails, passes, problems, LIVE_HITS = [], [0], [], []
BASE = sys.argv[sys.argv.index('--base') + 1].rstrip('/') + '/' if '--base' in sys.argv else None
MARKS_ONLY = '--marks' in sys.argv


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


def git_old(path):
    """The file as it was at OLD, from this repo's history."""
    r = subprocess.run(['git', 'show', '%s:%s' % (OLD, path)], cwd=ROOT, capture_output=True)
    if r.returncode: raise SystemExit('update_check needs the repo history (git show %s:%s failed)' % (OLD, path))
    return r.stdout.decode('utf-8')


def box_stl():
    """A 20 x 20 x 10 mm box as a binary STL (12 triangles)."""
    v = lambda x, y, z: (x * 20.0, y * 20.0, z * 10.0)
    quads = [((0,0,0),(1,0,0),(1,1,0),(0,1,0)), ((0,0,1),(0,1,1),(1,1,1),(1,0,1)), ((0,0,0),(0,0,1),(1,0,1),(1,0,0)),
             ((0,1,0),(1,1,0),(1,1,1),(0,1,1)), ((0,0,0),(0,1,0),(0,1,1),(0,0,1)), ((1,0,0),(1,0,1),(1,1,1),(1,1,0))]
    tris = [t for a, b, c, d in quads for t in ((a, b, c), (a, c, d))]
    out = b'\0' * 80 + struct.pack('<I', len(tris))
    for t in tris: out += struct.pack('<3f', 0, 0, 0) + b''.join(struct.pack('<3f', *v(*p)) for p in t) + b'\0\0'
    return base64.b64encode(out).decode()


POST = '''([code, m]) => window.__napkinFakeStore.client().ref('napkin/rooms/' + code).update({wait: null, model: m})'''
READY = 'typeof NAPKIN_DEBUG !== "undefined" && !document.getElementById("gBtn").disabled'
srv = None
if BASE:
    URL = BASE
else:
    PORT = free_port()
    srv = subprocess.Popen([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'serve.py'), str(PORT)], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1.2)
    URL = 'http://127.0.0.1:%d/' % PORT
HOST = re.match(r'https?://[^/]+', URL).group(0)
log('   page at %s' % URL)


def text(path):
    if not BASE: return open(os.path.join(ROOT, path), encoding='utf-8').read()
    return urllib.request.urlopen(URL + path + '?t=%d' % time.time(), timeout=30).read().decode('utf-8')


def one(m): return m.group(1) if m else None


log('0. one release mark in three places')
page_mark = one(re.search(r'<meta name="napkin-release" content="([^"]+)">', text('index.html')))
code_mark = one(re.search(r"^const RELEASE = '([^']+)';", text('js/app.js'), re.M))
sw_mark = one(re.search(r"^const VERSION = '([^']+)';", text('sw.js'), re.M))
check(page_mark and page_mark == code_mark == sw_mark, 'index.html mark, js/app.js RELEASE and sw.js VERSION agree (%s, %s, %s)' % (page_mark, code_mark, sw_mark))
if MARKS_ONLY:
    if srv: srv.terminate()
    log('%d PASS, %d FAIL' % (passes[0], len(fails))); log('ALL PASSED' if not fails else 'FAILED: ' + '; '.join(fails)); log('DONE')
    sys.exit(1 if fails else 0)
OLD_PAGE, OLD_CODE, STL = git_old('index.html'), git_old('js/app.js'), box_stl()
check('napkin-release' not in OLD_PAGE and 'id="openModel"' not in OLD_PAGE, 'the old page from %s has no release mark and no Open a model button' % OLD)
V40 = '6bd7d7e'                                     # the last v40 commit (live 12/28): before the N-107 panes
V40_PAGE = subprocess.run(['git', 'show', V40 + ':index.html'], cwd=ROOT, capture_output=True).stdout.decode('utf-8')
V40_CODE = subprocess.run(['git', 'show', V40 + ':js/app.js'], cwd=ROOT, capture_output=True).stdout.decode('utf-8')
check('content="v40"' in V40_PAGE and "const RELEASE = 'v40';" in V40_CODE, 'the v40 page and code from %s are at hand' % V40)
V37_PAGE = re.sub(r'(<meta name="napkin-release" content=")[^"]+', r'\g<1>v37', text('index.html'))   # a different old page


def run(br, who, page=None, code=None, first_only=False, no_session=False, pages_in_turn=None):
    """Open the page with these stand-ins (the old page and/or the old code, or pages served in turn), wait out any
    reload, then sign in, start a room and post a model from Claude. Returns the page, the number of page requests and
    the release the app saw."""
    ctx = br.new_context(viewport={'width': 1280, 'height': 800})
    ctx.add_init_script("try { if (window.SpeechSynthesis) SpeechSynthesis.prototype.speak = function (u) { setTimeout(() => { u.onend && u.onend(); }, 5); }; } catch (e) {}")
    if no_session: ctx.add_init_script("Object.defineProperty(window, 'sessionStorage', { configurable: true, get() { throw new Error('blocked here'); } });")
    pages = [0]

    def route(r):
        u = r.request.url
        if re.search(r'firebaseio\.com|firebasedatabase\.app', u): LIVE_HITS.append(u[:80]); return r.abort()
        if not u.startswith(HOST) and not u.startswith('data:') and not u.startswith('blob:'): return r.abort()
        path = u.split('?')[0]
        if r.request.resource_type == 'document':
            pages[0] += 1
            if pages_in_turn: return r.fulfill(status=200, content_type='text/html; charset=utf-8', body=pages_in_turn[(pages[0] - 1) % len(pages_in_turn)])
            if page is not None and (not first_only or pages[0] == 1): return r.fulfill(status=200, content_type='text/html; charset=utf-8', body=page)
        if code is not None and path.endswith('/js/app.js'):
            return r.fulfill(status=200, content_type='text/javascript; charset=utf-8', body=code)
        return r.continue_()
    ctx.route('**/*', route)
    pg = ctx.new_page()
    pg.on('console', lambda m: problems.append('%s console.%s: %s' % (who, m.type, m.text[:300])) if m.type in ('error', 'warning') else None)
    pg.on('pageerror', lambda e: problems.append('%s PAGEERROR: %s' % (who, str(e)[:300])))
    try:
        pg.goto(URL + 'index.html?fake=1', wait_until='commit')
    except Exception as e:                         # the page reloading itself may cut the first navigation short
        log('   (first navigation: %s)' % str(e).splitlines()[0][:120])
    wait_until(pg, READY, 20)
    pg.wait_for_timeout(5000)                      # past the 4 s wait in js/app.js, and time for a second reload if one ever came
    started = wait_until(pg, READY, 20)
    rel = pg.evaluate('NAPKIN_DEBUG.release ? NAPKIN_DEBUG.release() : null') if started else None
    shows = False
    if started:
        pg.evaluate('(u) => { window.__napkinFakeGoogle = u; }', {'uid': 'u_upd_' + who, 'email': 'update.%s@example.com' % who, 'name': 'Update Tester'})
        pg.click('#gBtn'); wait_until(pg, '!document.getElementById("home").hidden', 15)
        pg.click('#newBtn')
        if wait_until(pg, 'window.__napkinRoom && !document.getElementById("app").hidden', 20):
            pg.evaluate(POST, [pg.evaluate('window.__napkinRoom.code'), {'name': 'claude', 'note': 'update ' + who, 'units': 'mm', 'mesh': {'format': 'stl', 'data': STL}}])
            shows = wait_until(pg, 'NAPKIN_DEBUG.note() === "update %s" && NAPKIN_DEBUG.meshInfo().tris === 12' % who, 15)
    return ctx, pg, pages[0], rel, started, shows


try:
    with sync_playwright() as p:
        br = p.chromium.launch(headless=True, args=['--mute-audio', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])

        log('1. same release')
        ctx, pg, n, rel, started, shows = run(br, 'same')
        check(n == 1 and rel and not rel['reloading'] and rel['page'] == rel['code'] == code_mark, 'the page loads once, no reload (%d loads, %s)' % (n, rel))
        check(started and shows, 'the app starts and the 3D view shows the model')
        ctx.close()

        log("2. tonight's mix: the old page with the new code, and the old page keeps coming")
        ctx, pg, n, rel, started, shows = run(br, 'stale', page=OLD_PAGE)
        check(n == 2, 'exactly one reload, never a loop (%d loads)' % n)
        check(started and rel and rel['page'] == 'none' and rel['code'] == code_mark, 'then the app starts in the old page anyway (%s)' % rel)
        check(shows, "the 3D view shows Claude's model (12 triangles)")
        check(pg.evaluate('!document.getElementById("openModel")'), 'the old page simply has no Open a model item')
        ctx.close()

        log('3. the old page once, then the new one')
        ctx, pg, n, rel, started, shows = run(br, 'fresh', page=OLD_PAGE, first_only=True)
        check(n == 2 and rel and rel['page'] == code_mark, 'one reload brings the matching page (%d loads, %s)' % (n, rel))
        check(started and shows and pg.evaluate('!!document.getElementById("open") && !!document.querySelector("#right > .pipbar .pipbig")'), 'the app starts, the model shows, and Open and the pane strips are there')
        ctx.close()

        log('4. the old page with no sessionStorage')
        ctx, pg, n, rel, started, shows = run(br, 'nosession', page=OLD_PAGE, no_session=True)
        check(n == 1 and started and shows, 'no reload at all (it could not be stopped), and the app starts and shows the model (%d loads)' % n)
        ctx.close()

        log('5. the new page with the older code (no release check in it)')
        ctx, pg, n, rel, started, shows = run(br, 'oldcode', code=OLD_CODE)
        check(n == 1 and started and rel is None and shows, 'the page loads once and the older code starts and shows the model (%d loads)' % n)
        ctx.close()

        log('5b. the new page with the v40 code (N-107 removed buttons it looks up: the hidden old ids keep it going)')
        ctx, pg, n, rel, started, shows = run(br, 'v40code', code=V40_CODE)
        check(n == 2 and started and shows and rel and rel['code'] == 'v40', 'one reload, then the v40 code starts in the new page anyway and shows the model (%d loads, %s)' % (n, rel))
        ctx.close()

        log('5c. the v40 page (before the panes) with the new code')
        ctx, pg, n, rel, started, shows = run(br, 'v40page', page=V40_PAGE)
        check(n == 2 and started and shows and rel and rel['page'] == 'v40' and rel['code'] == code_mark, 'one reload, then the new code starts in the v40 page and shows the model (%d loads, %s)' % (n, rel))
        ctx.close()

        log('6. different old pages in turn (v36, a page marked v37, v36, ...)')
        ctx, pg, n, rel, started, shows = run(br, 'turns', pages_in_turn=[OLD_PAGE, V37_PAGE])
        check(n == 2, 'still exactly one reload (%d loads)' % n)
        check(started and shows and rel and rel['page'] == 'v37' and not rel['reloading'], 'then the app starts and shows the model (%s)' % rel)
        ctx.close()
        br.close()
finally:
    if srv: srv.terminate()

check(not LIVE_HITS, 'no request reached the real database (%d)' % len(LIVE_HITS))
check(not problems, 'no console errors or warnings%s' % ('' if not problems else ': ' + ' | '.join(problems[:5])))
log('%d PASS, %d FAIL' % (passes[0], len(fails)))
log('ALL PASSED' if not fails else 'FAILED: ' + '; '.join(fails))
log('DONE')
