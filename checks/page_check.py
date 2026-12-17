"""Napkin Sketch - browser check of the page, served locally, with the in-memory test database (?fake=1).
A second device is simulated inside the same page (a second client on the same fake database).
Also: start screen on a phone, layout (divider, picture in picture), offline service worker, and one INFO-only try
against the real database (expected to be refused until the napkin rules are added; nothing is written).
Prints PASS/FAIL lines and DONE.   Run from v2:  python checks/page_check.py"""
import json, os, subprocess, sys, time
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
PORT = 8771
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


srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT), '--bind', '127.0.0.1'], cwd=ROOT,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1.2)
R = 'window.__napkinRoom'
try:
    with sync_playwright() as p:
        br = p.chromium.launch(headless=True, args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])

        log('1. start screen: a name is required')
        ctx = br.new_context(viewport={'width': 1280, 'height': 800})
        pg = ctx.new_page(); watch(pg, 'desk')
        pg.on('dialog', lambda d: d.accept())
        pg.goto(BASE + 'index.html?fake=1', wait_until='load')
        check(pg.is_disabled('#startBtn') and pg.is_disabled('#joinBtn'), 'Start and Join are off with no name')
        pg.fill('#name', '   ')
        check(pg.is_disabled('#startBtn'), 'spaces only do not count as a name')
        pg.fill('#name', 'Tester One')
        check(pg.is_enabled('#startBtn') and pg.is_disabled('#joinBtn'), 'name typed: Start on; Join waits for a code')
        pg.fill('#code', 'ab')
        check(pg.is_disabled('#joinBtn'), 'Join stays off for a short code')
        pg.fill('#code', '')
        pg.click('#startBtn')
        check(wait_until(pg, R + ' && !document.getElementById("app").hidden', 15), 'room started, sketch screen shown')
        code = pg.evaluate(R + '.code')
        check(len(code) == 4 and pg.text_content('#roomChip') == 'Room ' + code, 'room code %s shown on the bar' % code)
        check(pg.text_content('#penChip') == 'Pen: you \u00b7 1 here', 'starter holds the pen (chip: %s)' % pg.text_content('#penChip'))
        check(pg.evaluate('localStorage.getItem("napkin_name")') == 'Tester One', 'name remembered on this device')
        check(('room=' + code) in pg.url, 'address now carries ?room=%s (reload or share)' % code)
        check(wait_until(pg, 'typeof NAPKIN_DEBUG !== "undefined"', 20), 'page script loaded (three.js from the CDN)')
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
        pg.click('#erase')
        ex, ey = pad_xy(pg, 0.4, 0.3)
        pg.mouse.click(ex, ey + 81)
        check(pg.evaluate('Object.keys(window.__remote.strokes).length') == 0, 'eraser removes the line everywhere')
        pg.click('#undo')
        check(pg.evaluate('Object.keys(window.__remote.labels).length') == 0, 'Undo removes the label everywhere')
        pg.fill('#depth', '6'); pg.press('#depth', 'Enter'); pg.evaluate('document.getElementById("depth").dispatchEvent(new Event("change"))')
        check(pg.evaluate('window.__remote.depth') == 6, 'thickness 6 mm reaches the other device')

        log('4. Make it 3D')
        pg.click('#draw')
        draw_loop(pg, 0.35, 0.5, 0.25)
        draw_loop(pg, 0.35, 0.5, 0.08)
        pg.click('#go')
        check(wait_until(pg, 'NAPKIN_DEBUG.modelParts() === 1 && NAPKIN_DEBUG.viewTag().startsWith("Raw")', 10), 'gray raw shape shows at once (1 part)')
        check(wait_until(pg, 'window.__napkinFakeStore.get("napkin/req/%s") && window.__napkinFakeStore.get("napkin/req/%s").n === 1' % (code, code), 10), 'index napkin/req/%s says request 1' % code)
        req = pg.evaluate('(() => { const r = window.__napkinFakeStore.get("napkin/rooms/%s/req/1"); return {png: r.png.slice(0, 22), len: r.png.length, j: JSON.parse(r.j), by: r.by}; })()' % code)
        check(req['png'] == 'data:image/png;base64,' and req['len'] > 1000, 'sketch picture stored (%d characters)' % req['len'])
        check(len(req['j']['strokes']) == 2 and req['j']['depth'] == 6 and req['j']['raw_spec']['parts'][0]['holes'], 'strokes, thickness and raw spec (with hole) stored')
        check(req['by'] == 'Tester One', 'request says who sent it')
        check(pg.evaluate('window.__remote.raw && window.__remote.raw.spec.parts.length') == 1, 'the other device gets the raw shape too')
        pg.evaluate('''(code) => window.__napkinFakeStore.client().ref('napkin/rooms/' + code + '/model').set({name: 'ring', note: 'Read as a 40 mm ring', parts: [{type: 'extrude', circle: {cx: 0, cy: 0, r: 20}, holes: [{cx: 0, cy: 0, r: 6}], depth: 6}]})''', code)
        check(wait_until(pg, 'NAPKIN_DEBUG.viewTag().startsWith("Cleaned")', 10), 'posted model shows in blue')
        check(pg.evaluate('NAPKIN_DEBUG.note()') == 'Read as a 40 mm ring' and pg.is_visible('#note'), 'its note is shown on the 3D view')
        shot(pg, 'desk_2_model')

        log('4b. red pen, Freeze and draw')
        pg.click('#red')
        x1, y1 = pad_xy(pg, 0.7, 0.2)
        pg.mouse.move(x1, y1); pg.mouse.down(); pg.mouse.move(x1 + 80, y1 + 10, steps=8); pg.mouse.up()
        cols = pg.evaluate('window.__remote.strokeList().map(s => s.c)')
        check(cols.count('r') == 1 and cols.count('k') == 2, 'red pen: the line arrives red (%s)' % cols)
        pg.click('#black')
        sketch0 = pg.evaluate('JSON.stringify(window.__remote.strokeList())')
        view0 = pg.evaluate('NAPKIN_DEBUG.view()')
        pg.click('#freeze')
        check(wait_until(pg, 'window.__remote.frozen && window.__remote.frozen.w > 100', 10), 'Freeze: the still reaches the other device (%s px wide)' % pg.evaluate('window.__remote.frozen && window.__remote.frozen.w'))
        check(pg.text_content('#lefttag').startswith('3D still') and pg.is_visible('#send') and pg.is_visible('#unfreeze') and not pg.is_visible('#go'), 'left pane shows the still; Send and Close still buttons appear')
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
        pg.click('#draw'); pg.click('#undo')
        check(pg.evaluate('window.__remote.labelList("f").length') == 0 and pg.evaluate('window.__remote.strokeList("f").length') == 1, 'Undo on the still removes the newest mark only')
        shot(pg, 'desk_2a_still')
        pg.click('#send')
        n = pg.evaluate('window.__napkinFakeStore.get("napkin/req/%s").n' % code)
        mreq = pg.evaluate('(() => { const r = window.__napkinFakeStore.get("napkin/rooms/%s/req/" + %d); return {type: r.type, png: r.png.slice(0, 22), j: JSON.parse(r.j)}; })()' % (code, n))
        check(mreq['type'] == 'markup' and mreq['png'] == 'data:image/png;base64,' and mreq['j']['strokes'][0]['c'] == 'r', 'Send: request %d of type markup, PNG with the red mark' % n)
        check(mreq['j']['model'] and mreq['j']['model']['note'] == 'Read as a 40 mm ring', 'markup request says which model it marks up')
        check(pg.evaluate('NAPKIN_DEBUG.viewTag()').startswith('Cleaned'), 'Send leaves the blue model in place')
        pg.click('#unfreeze')
        check(wait_until(pg, '!window.__remote.frozen', 5) and pg.text_content('#lefttag') == 'Sketch' and pg.is_visible('#go'), 'Close still: back to the sketch for everyone')
        check(pg.evaluate('JSON.stringify(window.__remote.strokeList())') == sketch0 and not pg.evaluate('window.__napkinFakeStore.get("napkin/rooms/%s/fs")' % code), 'sketch exactly as it was; marks on the still are gone')
        check(pg.evaluate('NAPKIN_DEBUG.view()') == view0, 'same zoom and position as before the freeze')
        pg.click('#black')
        shot(pg, 'desk_2b_after_close')

        log('5. pass the pen')
        pg.click('#penChip'); pg.click('#plist button:has-text("Remote Two")')
        check(pg.evaluate('window.__remote.canDraw()') and pg.text_content('#penChip') == 'Pen: Remote Two \u00b7 2 here', 'pen passed by name')
        check(pg.is_disabled('#draw') and pg.is_disabled('#go') and pg.is_disabled('#clear'), 'tools are off without the pen')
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
        pg.evaluate('window.__remote.passPen("%s")' % pg.evaluate(R + '.me.id'))
        check(pg.is_enabled('#draw') and pg.text_content('#penChip').startswith('Pen: you'), 'pen came back')
        pg.click('#clear')
        check(pg.evaluate('Object.keys(window.__remote.strokes).length') == 0, 'Clear (after OK) empties the sketch everywhere')

        log('6. layout: divider, picture in picture')
        lw0 = pg.locator('#left').bounding_box()['width']
        db = pg.locator('#divider').bounding_box()
        pg.mouse.move(db['x'] + db['width'] / 2, db['y'] + db['height'] / 2); pg.mouse.down()
        pg.mouse.move(db['x'] - 250, db['y'] + db['height'] / 2, steps=5); pg.mouse.up()
        lw1 = pg.locator('#left').bounding_box()['width']
        check(lw1 < lw0 - 200, 'dragging the divider resizes the panes (%d -> %d px)' % (lw0, lw1))
        cw = pg.evaluate('document.getElementById("pad").width')
        check(abs(cw - lw1) < 3, 'sketch canvas follows the new size')
        pg.click('#layout')
        lb, rb = pg.locator('#left').bounding_box(), pg.locator('#right').bounding_box()
        check(pg.evaluate('NAPKIN_DEBUG.layout().pip') and lb['width'] > 1200 and rb['width'] < 500, 'picture in picture: sketch full, 3D small in the corner')
        pg.click('#swap')
        lb, rb = pg.locator('#left').bounding_box(), pg.locator('#right').bounding_box()
        check(rb['width'] > 1200 and lb['width'] < 500, 'Swap: 3D full, sketch small')
        check(pg.evaluate('getComputedStyle(document.getElementById("left")).pointerEvents') == 'none', 'the small pane is look-only')
        shot(pg, 'desk_3_pip')
        pg.click('#swap'); pg.click('#layout')
        check(not pg.evaluate('NAPKIN_DEBUG.layout().pip') and pg.is_visible('#divider'), 'back to split view')
        pg.click('#fs'); pg.wait_for_timeout(300)
        check(True, 'Full screen button clicked without an error (headless browser)')

        log('7. leaving')
        pg.click('#leave')
        check(pg.is_visible('#start') and pg.input_value('#code') == code, 'Leave goes back to the start screen with the code filled in')
        check(pg.evaluate('!window.__remote.people["%s"] && window.__remote.canTakePen()' % pg.evaluate('window.__napkinRoom.me.id')), 'the other device sees them go and may take the pen')
        pg.reload(wait_until='load')
        check(pg.input_value('#name') == 'Tester One' and pg.input_value('#code') == code, 'after reload: name and code prefilled')
        # a second tab in the same browser is a second person
        t2 = ctx.new_page(); watch(t2, 'tab2')
        t2.goto(BASE + 'index.html?fake=1', wait_until='load')
        check(t2.input_value('#name') == 'Tester One', 'second tab: name prefilled from this browser')
        id1 = pg.evaluate('sessionStorage.getItem("napkin_device") || ""'); 
        t2.evaluate('window.__napkinFakeStore = null')
        t2.fill('#name', 'Tab Two'); t2.click('#startBtn')
        wait_until(t2, 'window.__napkinRoom', 15)
        id2 = t2.evaluate('window.__napkinRoom.me.id')
        check(id2 and id2 != id1, 'each browser tab has its own id (%s vs %s)' % (id1, id2))
        # leave, then a different room: the old model must not stay on screen
        t2.evaluate('''(code) => window.__napkinFakeStore.client().ref('napkin/rooms/' + code + '/model').set({note: 'first room', parts: [{circle: {cx: 0, cy: 0, r: 5}, depth: 2}]})''', t2.evaluate('window.__napkinRoom.code'))
        check(wait_until(t2, 'typeof NAPKIN_DEBUG !== "undefined" && NAPKIN_DEBUG.modelParts() === 1', 20), 'first room shows its model')
        t2.click('#leave'); t2.fill('#code', ''); t2.click('#startBtn')
        wait_until(t2, '!document.getElementById("app").hidden', 15)
        check(t2.evaluate('NAPKIN_DEBUG.modelParts()') == 0 and t2.evaluate('NAPKIN_DEBUG.note()') == '', 'after Leave, a new room starts with an empty 3D view')
        t2.close()
        ctx.close()

        log('8. phone, portrait')
        ph = br.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, device_scale_factor=2)
        pp = ph.new_page(); watch(pp, 'phone')
        pp.goto(BASE + 'index.html?fake=1&room=abcd', wait_until='load')
        check(pp.input_value('#code') == 'ABCD', 'a shared link fills in the code')
        shot(pp, 'phone_1_start')
        pp.fill('#name', 'Phone User'); pp.click('#startBtn')
        check(wait_until(pp, 'window.__napkinRoom && !document.getElementById("app").hidden', 15), 'room started on the phone')
        wait_until(pp, 'typeof NAPKIN_DEBUG !== "undefined"', 20)
        lb, rb = pp.locator('#left').bounding_box(), pp.locator('#right').bounding_box()
        check(lb['y'] + lb['height'] <= rb['y'] + 1 and lb['width'] > 380 and rb['height'] > 200, 'portrait: sketch on top, 3D below')
        check(pp.evaluate('document.getElementById("bar").scrollWidth > document.getElementById("bar").clientWidth'), 'toolbar scrolls sideways (all buttons reachable)')
        check(pp.evaluate('document.documentElement.scrollHeight <= innerHeight + 1'), 'nothing hangs off the bottom of the screen')
        pp.click('#type')
        kb = pp.locator('#keys').bounding_box()
        check(kb['y'] >= lb['y'] + lb['height'] - 1, 'phone: the keypad covers the 3D view, not the sketch (keypad top %d, sketch bottom %d)' % (kb['y'], lb['y'] + lb['height']))
        pp.click('#keys button[data-k="close"]')
        db = pp.locator('#divider').bounding_box()
        pp.mouse.move(db['x'] + db['width'] / 2, db['y'] + db['height'] / 2); pp.mouse.down(); pp.mouse.move(db['x'] + db['width'] / 2, db['y'] + 150, steps=4); pp.mouse.up()
        check(pp.locator('#left').bounding_box()['height'] > lb['height'] + 100, 'portrait divider drags up and down')
        shot(pp, 'phone_2_room')
        ph.close()

        log('9. offline copy (service worker) on localhost')
        c2 = br.new_context(viewport={'width': 1000, 'height': 700})
        sp = c2.new_page(); watch(sp, 'sw')
        sp.goto('http://localhost:%d/index.html' % PORT, wait_until='load')
        ok = wait_until(sp, 'navigator.serviceWorker && navigator.serviceWorker.controller !== undefined && caches.keys().then(k => window.__ck = k) && window.__ck && window.__ck.includes("napkin-v1")', 20)
        check(ok, 'service worker cached the app as napkin-v1')
        check(sp.evaluate('fetch("manifest.webmanifest").then(r => r.json()).then(m => m.display)') == 'fullscreen', 'manifest asks for full screen')

        log('10. INFO: the real database before the rules are added')
        before = len(problems)
        sp.fill('#name', 'Check'); sp.click('#startBtn')
        wait_until(sp, 'document.getElementById("startMsg").textContent.length > 15 && !/Making/.test(document.getElementById("startMsg").textContent)', 30)
        msg = sp.text_content('#startMsg')
        log('  INFO start-a-room on the live database says: "%s"' % msg)
        # the database refusing is expected here; Firebase prints it as a warning
        problems[before:] = [x for x in problems[before:] if 'permission_denied' not in x.lower() and 'firebase' not in x.lower()]
        c2.close()
        br.close()
finally:
    srv.terminate()
    srv.wait(timeout=10)

bad = [x for x in problems if 'favicon' not in x]
log('Console problems: %d' % len(bad))
for x in bad[:20]: log('  ' + x)
log('%d PASS, %d FAIL' % (passes[0], len(fails)))
log('ALL PASSED' if not fails and not bad else 'FAILED %d (+%d console problems)' % (len(fails), len(bad)))
log('DONE')
sys.exit(0 if not fails and not bad else 1)
