"""Napkin Sketch - kid mode check (7ba): rooms opened from Cutesy Town (?from=town).
Served locally with the in-memory test database (?fake=1&fakekeep=1, kept across reloads of the tab). No sound: Chrome is muted
and speechSynthesis is a silent stand-in. Every request to the real database is stopped and counted (must be 0).
Checks: her own room per account (same one every visit, a link's ?room= is ignored), first name only, the simple page (sketch +
chat, no 3D or engineering tools), each visit looks fresh (older chat and sketch hidden, not deleted; "My older ideas" shows them),
Clear takes only what she sees, the 4 shape tools draw, "where's my ..." brings older ideas back, the
Yes / No / Change it buttons, the town flag on her chat requests, and the grown-up page unchanged.
Prints PASS/FAIL lines and DONE.   Run from v2:  python checks/kid_check.py"""
import json, os, subprocess, sys, time
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)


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
        page.wait_for_timeout(150)
    return False


def context(br, w=1280, h=800, mobile=False):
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


def kid_url(visit, extra=''):
    return BASE + 'index.html?fake=1&fakekeep=1&from=town&back=design' + ('&visit=' + visit if visit else '') + extra


def sign_in(pg, uid, name):
    wait_until(pg, '!document.getElementById("gBtn").disabled', 10)
    pg.evaluate('(u) => { window.__napkinFakeGoogle = u; }', {'uid': uid, 'email': uid + '@example.com', 'name': name})
    pg.click('#gBtn')


def in_room(pg, t=15):
    return wait_until(pg, 'window.__napkinRoom && !document.getElementById("app").hidden', t)


def shown(pg, sel):
    return pg.evaluate('(s) => { const e = document.querySelector(s); return !!e && !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length) && getComputedStyle(e).visibility !== "hidden"; }', sel)


def counts(pg):   # [strokes she sees, strokes in the room, chat lines she sees]
    return pg.evaluate('[%s.strokeList().length, Object.keys(%s.dataNow().s || {}).length, %s.chatList().length]' % (R, R, R))


def stroke(pg, n=1):
    for i in range(n):
        pg.evaluate('(i) => %s.addStroke([[40 + i * 30, 40], [80 + i * 30, 90], [120 + i * 30, 60]], "k")' % R, i)


srv = subprocess.Popen([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'serve.py'), str(PORT)], cwd=ROOT,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1.2)
try:
    with sync_playwright() as p:
        br = p.chromium.launch(headless=True, args=['--mute-audio', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])

        log('1. first visit from the town: her own new room, first name only')
        ctx = context(br); pg = page(ctx, 'kid')
        pg.goto(kid_url('v1', '&room=TOWN'), wait_until='load')
        check(pg.evaluate('document.body.classList.contains("kid")'), 'kid mode is on (from=town)')
        sign_in(pg, 'u_kid_one', 'Mary Jane Tester')
        check(in_room(pg), 'signed in: straight into a room, no start screen buttons to press')
        code = pg.evaluate('%s.code' % R)
        check(code != 'TOWN' and len(code) == 4, 'not the shared room TOWN (a link\'s ?room= is ignored): %s' % code)
        check(wait_until(pg, 'window.__napkinFakeStore.get("napkin/people/u_kid_one/prefs/town_room") === %s' % json.dumps(code), 5), 'her room code is kept in her own record (prefs/town_room)')
        check(pg.evaluate('window.__napkinFakeStore.get("napkin/people/u_kid_one/name")') == 'Mary' and pg.evaluate('%s.me.name' % R) == 'Mary', 'first name only: "Mary" (not the full Google name)')
        check(pg.evaluate('window.__napkinFakeStore.get("napkin/rooms/%s/owner")' % code) == 'u_kid_one', 'made with the normal Start path: she owns it')

        log('2. the simple page: sketch + chat, no 3D or engineering tools')
        for sel in ('#go', '#freeze', '#fileBtn', '#tb3d', '#moreBtn', '#panePick', '#vcube', '#snap', '#unit', '#boxBtn', '#roomChip', '.thick', '#fit', '.pipbar', '#tab_3d'):
            check(not shown(pg, sel), 'hidden: %s' % sel)
        tools = pg.evaluate('[...document.querySelectorAll("#pens [data-t]")].map(b => b.dataset.t)')
        check(tools == ['black', 'shLine', 'shRect', 'shCircle', 'polygon', 'erase'], 'tools: pen, line, rectangle (square), circle, polygon, eraser: %s' % tools)
        for sel in ('#undo', '#redo', '#clearHold', '#townChip', '#chat', '#pad'):
            check(shown(pg, sel), 'shown: %s' % sel)
        L, C = pg.locator('#left').bounding_box(), pg.locator('#chat').bounding_box()
        check(L['x'] + L['width'] <= C['x'] + 2 and abs(L['y'] - C['y']) < 120, 'desktop: drawing space and chat side by side (%d,%d / %d,%d)' % (L['x'], L['width'], C['x'], C['y']))
        check(pg.get_attribute('#cin', 'placeholder') == 'Tell Claude your idea...', 'chat box asks for her idea')
        pg.keyboard.press('d'); check(pg.evaluate('NAPKIN_DEBUG.tool ? NAPKIN_DEBUG.tool() !== "dim" : true'), 'the D key does not pick the dimension tool')
        pg.keyboard.press('s')
        box = pg.evaluate('[...document.querySelectorAll("#sbox [data-t]")].map(b => b.dataset.t)')
        check(set(box) <= {'black', 'shLine', 'shRect', 'shCircle', 'polygon', 'erase'} and not shown(pg, '#sAll') and not shown(pg, '#sEdit'), 'pop-up toolbox: kid tools only, no All tools / Edit: %s' % box)
        pg.keyboard.press('Escape')

        log('3. she draws and chats; the request says it is a town kid room')
        stroke(pg, 2)
        pg.fill('#cin', 'I want a pink bakery'); pg.click('#csend')
        check(wait_until(pg, 'window.__napkinFakeStore.get("napkin/rooms/%s/req/1")' % code, 5), 'her chat went to Claude as a request')
        j = json.loads(pg.evaluate('window.__napkinFakeStore.get("napkin/rooms/%s/req/1").j' % code))
        check(j.get('type') == 'ask' and j.get('town', {}).get('kid') is True and j['town'].get('since', 0) > 0 and j['town'].get('old') is False, 'request JSON carries town: {kid, since, old}: %s' % j.get('town'))
        check(pg.evaluate('window.__napkinFakeStore.get("napkin/rooms/%s/req/1").by' % code) == 'Mary', 'request is from "Mary"')
        pg.evaluate('window.__napkinFakeStore.write([["napkin/rooms/%s/chat/zc1", {who: "Claude", text: "A pink bakery! What goes inside?", at: Date.now() + 50, uid: "claude", options: ["Cakes", "Cookies"]}]])' % code)
        check(wait_until(pg, 'document.querySelectorAll("#clist li").length >= 2 && !!document.querySelector("#clist .csay") && !!document.querySelector("#clist .copt")', 5), 'Claude\'s answer shows with read-aloud and answer buttons')
        c1 = counts(pg)
        check(c1[0] == 2 and c1[1] == 2 and c1[2] >= 2 and not shown(pg, '#kidOld'), 'this visit: 2 lines, chat shown, no "older ideas" button yet: %s' % c1)
        pg.reload(wait_until='load'); check(in_room(pg), 'a reload keeps her in her room')
        check(wait_until(pg, '%s.strokeList().length === 2 && %s.chatList().length >= 2' % (R, R), 5), 'reload in the same visit: her lines and chat stay shown')

        log('4. the next visit through the door looks fresh; nothing deleted')
        pg.evaluate('window.__napkinNoNav = 1')
        pg.goto(kid_url('v2'), wait_until='load'); check(in_room(pg), 'next visit: straight into her room again')
        check(pg.evaluate('%s.code' % R) == code, 'the same room as before (%s)' % code)
        check(wait_until(pg, '%s.dataNow().s && Object.keys(%s.dataNow().s).length === 2' % (R, R), 5), 'the room still holds her 2 old lines')
        c2 = counts(pg)
        check(c2[0] == 0 and c2[1] == 2 and c2[2] == 0, 'fresh look: 0 lines and 0 chat shown (2 kept): %s' % c2)
        check(pg.evaluate('document.querySelectorAll("#clist li").length') == 0, 'the chat list on screen is empty')
        check(wait_until(pg, '!document.getElementById("kidOld").hidden', 3) and shown(pg, '#kidOld'), '"My older ideas" button shows')
        pg.click('#kidOld')
        c3 = counts(pg)
        check(c3[0] == 2 and c3[2] >= 2 and 'Hide' in pg.text_content('#kidOld'), 'tap: her older lines and chat come back: %s' % c3)
        pg.click('#kidOld'); check(counts(pg)[0] == 0, 'tap again: clean page again')
        stroke(pg, 1)
        check(counts(pg)[:2] == [1, 3], 'a new line this visit shows; old ones stay hidden: %s' % counts(pg))
        pg.evaluate('%s.undo("s")' % R); pg.wait_for_timeout(200)
        check(counts(pg)[:2] == [0, 2], 'Undo takes back only her new line (old ones untouched): %s' % counts(pg))
        stroke(pg, 1)
        pg.evaluate('%s.clear("s")' % R); pg.wait_for_timeout(200)
        check(counts(pg)[:2] == [0, 2], 'Clear takes only what she sees; the 2 older lines are kept: %s' % counts(pg))
        pg.evaluate('%s.undo("s")' % R); pg.wait_for_timeout(200)
        check(counts(pg)[:2] == [1, 3], 'Undo brings the cleared line back: %s' % counts(pg))
        no_visit = kid_url('')
        pg.goto(no_visit, wait_until='load'); in_room(pg)
        check(wait_until(pg, '%s && %s.code === %s' % (R, R, json.dumps(code)), 5) and counts(pg)[0] == 0, 'an old town link with no visit token: still her room, fresh look')

        log('4b. the 4 shape tools draw with a real drag on the pad')
        def drawn(): return pg.evaluate('%s.shapeList().length + %s.strokeList().length' % (R, R))
        bb = pg.locator('#pad').bounding_box()
        for i, t in enumerate(('shLine', 'shRect', 'shCircle', 'polygon')):
            before = drawn()
            pg.click('#pens [data-t="%s"]' % t)
            x0, y0 = bb['x'] + bb['width'] * (0.25 + 0.15 * i), bb['y'] + bb['height'] * 0.35
            pg.mouse.move(x0, y0); pg.mouse.down()
            for k in range(1, 9): pg.mouse.move(x0 + 7 * k, y0 + 6 * k)
            pg.mouse.up(); pg.keyboard.press('Escape')
            check(wait_until(pg, '%s.shapeList().length + %s.strokeList().length > %d' % (R, R, before), 4), '%s: a drag draws it (%d -> %d)' % (t, before, drawn()))

        log('4c. "where\'s my ...": her older ideas come back, and the request says so')
        pg.goto(kid_url('v3'), wait_until='load'); in_room(pg)
        check(wait_until(pg, '%s && %s.chatList().length === 0' % (R, R), 5) and not pg.evaluate('document.querySelector("#kidOld").getAttribute("aria-pressed") === "true"'), 'new visit: clean page, older ideas hidden')
        n0 = pg.evaluate('Object.keys(window.__napkinFakeStore.get("napkin/rooms/%s/req") || {}).length' % code)
        pg.fill('#cin', "Where's my pink bakery?"); pg.click('#csend')
        check(wait_until(pg, '%s.chatList().length >= 3' % R, 5), 'asking "where\'s my ...": the older chat is shown again (%d lines)' % pg.evaluate('%s.chatList().length' % R))
        check(wait_until(pg, 'Object.keys(window.__napkinFakeStore.get("napkin/rooms/%s/req") || {}).length > %d' % (code, n0), 5), 'the question still went to Claude')
        jj = json.loads(pg.evaluate('(() => { const q = window.__napkinFakeStore.get("napkin/rooms/%s/req"); const k = Object.keys(q).sort((a, b) => +a - +b).pop(); return q[k].j; })()' % code))
        check(jj.get('town', {}).get('old') is True, 'its request carries town.old = true: %s' % jj.get('town'))
        pg.click('#kidOld'); check(counts(pg)[2] <= 2, 'tap: clean page again (%s)' % counts(pg))

        log('4d. make it real: "Build it?" shows Yes / No / Change it')
        pg.evaluate('window.__napkinFakeStore.write([["napkin/rooms/%s/chat/zc9", {who: "Claude", text: "This is what I\'m going to build: a pink bakery with cakes. Build it?", at: Date.now() + 50, uid: "claude", options: ["Yes", "No", "Change it"]}]])' % code)
        check(wait_until(pg, '[...document.querySelectorAll("#clist li")].some(li => li.textContent.includes("Build it?"))', 5), 'the plan line shows')
        opts = pg.evaluate('[...document.querySelectorAll("#clist li")].filter(li => li.textContent.includes("Build it?")).map(li => [...li.querySelectorAll(".copt")].map(b => b.textContent))[0] || []')
        check(opts == ['Yes', 'No', 'Change it'], 'exactly 3 buttons: %s' % opts)
        n1 = pg.evaluate('Object.keys(window.__napkinFakeStore.get("napkin/rooms/%s/req") || {}).length' % code)
        pg.click('#clist .copt:has-text("Change it")')
        check(wait_until(pg, 'Object.keys(window.__napkinFakeStore.get("napkin/rooms/%s/req") || {}).length > %d' % (code, n1), 5), 'tapping "Change it" sends her answer to Claude')
        ctx.close()

        log('5. a second account gets her own room')
        ctx2 = context(br); pg2 = page(ctx2, 'kid2')
        pg2.goto(kid_url('w1'), wait_until='load'); sign_in(pg2, 'u_kid_two', 'Ann Lee'); in_room(pg2)
        code2 = pg2.evaluate('%s.code' % R)
        check(code2 and code2 != code and code2 != 'TOWN', 'second account: a different room (%s)' % code2)
        check(pg2.evaluate('%s.me.name' % R) == 'Ann', 'second account: first name "Ann"')

        log('6. phone: drawing space above the chat')
        ctx3 = context(br, 390, 800, mobile=True); pg3 = page(ctx3, 'phone')
        pg3.goto(kid_url('p1'), wait_until='load'); sign_in(pg3, 'u_kid_three', 'Joy Q'); in_room(pg3)
        pg3.wait_for_timeout(400)
        L, C = pg3.locator('#left').bounding_box(), pg3.locator('#chat').bounding_box()
        check(L['y'] + L['height'] <= C['y'] + 2 and L['height'] > 150 and C['height'] > 100, 'phone: sketch (%d tall) stacked above the chat (%d tall)' % (L['height'], C['height']))
        check(not shown(pg3, '#go') and not shown(pg3, '#vcube') and shown(pg3, '#pad'), 'phone: no 3D tools')
        ctx3.close(); ctx2.close()

        log('7. the grown-up page is unchanged')
        ctx4 = context(br); pg4 = page(ctx4, 'adult')
        pg4.goto(BASE + 'index.html?fake=1', wait_until='load'); sign_in(pg4, 'u_grown', 'Grown Up Person')
        check(wait_until(pg4, '!document.getElementById("home").hidden', 10), 'grown-up: the start screen shows (no auto room)')
        check(pg4.evaluate('!document.body.classList.contains("kid")') and shown(pg4, '#newBtn') and pg4.evaluate('window.__napkinFakeStore.get("napkin/people/u_grown/name")') == 'Grown Up Person', 'grown-up: full page, full name kept')
        pg4.click('#newBtn'); in_room(pg4)
        check(pg4.evaluate('[...document.querySelectorAll("#pens [data-t]")].length') > 6 and shown(pg4, '#go') and shown(pg4, '#fileBtn'), 'grown-up: all tools and Make it 3D')
        ctx4.close()
        br.close()
finally:
    srv.terminate()

check(not LIVE_HITS, 'no request reached the real database (%d)' % len(LIVE_HITS))
check(not errors, 'no page errors: %s' % errors[:3])
log('%d passed, %d failed' % (passes[0], len(fails)))
for f in fails: log('  FAILED: ' + f)
log('DONE')
sys.exit(1 if fails else 0)
