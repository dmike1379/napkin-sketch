"""Napkin Sketch - interface matrix (N-106 Move parts, N-109 watch-me, undo and bring back): every window, in every layout,
on a phone and a tablet, does the common-sense thing.
Who runs it: by hand or with the other checks, from v2:
    python checks/interface_matrix.py [--panes 3d,2d,chat,half] [--screens phone_p,phone_l,tab_l] [--base URL] [--shots DIR]
  --base URL: run against another address (e.g. the live site); it still only uses ?fake=1, the in-memory test database.
Served locally with the in-memory test database (?fake=1); every request to the real database is stopped and counted (must be 0).

The matrix: 4 starting panes x 3 screens = 12 runs, all with a finger (touch events, no mouse).
  panes:   3d   the 3D pane fills the page                   2d   the sketch fills the page
           chat the chat fills the page                     half 2D and 3D in halves (N-107; top and bottom when tall)
  screens: phone_p 390 x 844 (phone, portrait)   phone_l 844 x 390 (phone, landscape)   tab_l 1280 x 800 (Galaxy Tab A9+)
Every run takes the same steps from its pane; the common-sense result expected is printed with each step (EXPECT) and each
PASS/FAIL line says what was seen. Steps:
   1. Claude posts a 3-part model (Base, Brush slid in, Cap).      EXPECT it loads; the Parts list has 3 rows.
   2. Go to the 3D view the way this pane does it (its tab in the dock; in halves it is already there).
   3. Open a file from this device (N-103: a 2-part GLB).          EXPECT it shows instead, "Your file", 2 parts, only here.
      On the file: Move parts on, pick Left, +, Send.              EXPECT it moves here; Send says a file from this device cannot
                                                                   be sent, no request. Then Claude posts again: EXPECT Claude's
                                                                   model is back (3 parts) and replaces the file.
   4. Move parts on (3D toolbar).                                   EXPECT the move bar, nothing picked yet, no handles.
   5. Tap Brush slid in.                                           EXPECT it is picked: its name in the bar, the handles on it.
   6. Drag its X arrow.                                            EXPECT it slides along X only, a whole number of mm.
   7. Step 2 mm, axis Y, + twice.                                  EXPECT exactly Y +4 mm more; X unchanged.
   8. Turn +15 deg about Z (button), then drag the ring a little.  EXPECT turns recorded about Z in 15 deg steps.
   9. Drag the part itself.                                        EXPECT it slides flat: the axis facing you does not change.
      Then 2 fingers, the first on Brush: pinch apart.             EXPECT the view zooms; Brush does not move.
      The view is put back as it was. Then drag Brush, and a       EXPECT Brush goes back to where the drag began; the view does
      second finger lands mid-drag.                                       not jump.
  10. Put this part back.                                          EXPECT exactly where it started (same matrix), nothing moved.
  11. Move Brush (+ along X), pick Cap from the Parts list, + Y.   EXPECT the list picks (does not isolate); 2 parts moved.
  12. Section on (3D toolbar), then nudge Brush.                    EXPECT the cut is on; Brush's gray cut face moves with it.
  13. Switch to this run's pane and back to the 3D view.           EXPECT both moves kept, the cut still on, Brush still picked.
  14. Section off.                                                 EXPECT the cut is off; the moves are kept.
  15. Turn the device (portrait <-> landscape), and back.          EXPECT moves kept, the bar on screen inside the 3D pane,
                                                                   the handles still on Brush.
  16. Send to Claude.                                              EXPECT one request: rules-type ask, sub "move", both parts
                                                                   with dx/dy/dz in mm, a chat line, "Claude is building".
  17. Close the tab and open it again (same device, same room).    EXPECT Claude's model, both moves back (this device keeps
                                                                   them), Move parts off, the cut off.
      Claude posts a rebuild (same part names, Brush in a new place), then the first model again.
                                                                   EXPECT the rebuild shows as posted (no old moves on top of it);
                                                                   the first model gets this device's moves back.
  18. Save STL, Put all parts back, Save STL.                      EXPECT the first file has the parts moved, the second back;
                                                                   nothing moved; next reopen has nothing to bring back.
  19. (N-109) Clear the sketch, then Undo in the notice.           EXPECT gone for everyone, then back (same lines).
  20. (N-109) Start over, then Undo in the notice.                 EXPECT all blank; Undo: sketch back at once, a "bring back"
                                                                   request goes out; when Claude's PC posts it, the model is back
                                                                   (and this device's moves with it). The chat stays cleared.
  21. (N-109) Start over, then "Bring back Claude's last model" (3D menu).   EXPECT a request; the model comes back, the sketch stays blank.
  22. (N-109, N-107) Reset view (2D toolbar) sits apart from Clear (2D menu) and Start over (room menu), each red, fenced off at the bottom.
  23. (N-109) Record my taps (room menu; this run's account owns the room): yes, then open and back out of the
      3D menu, switch panes, tap Section view twice, type in the chat box, Stop, Send.   EXPECT the badge says Recording,
      then Recorded; one request (ask, sub watch, no chat line, no "Claude is building"): the button names, the menu
      opened and backed out of, the pane switches; no sketch and no typed text anywhere in it.
Steps 19-22 run only when the page has N-109 (NAPKIN_DEBUG.wipe); otherwise they print SKIP.
Then once, on a phone (R, see release_hold): a room link (?room=CODE) opened while the page and its code are from different
releases, with the reload answered (a) and slow to come back (b, held 30 s): the 4 s release hold must not stop the join.
  --extra none skips R.
Prints PASS/FAIL lines and DONE. Headless Chrome, muted, speech stubbed."""
import base64, json, os, re, subprocess, sys, tempfile, time, urllib.request
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)
import cad_kit
fails, passes, LIVE_HITS = [], [0], []
arg = lambda k, d: sys.argv[sys.argv.index(k) + 1] if k in sys.argv else d
PANES = [x for x in arg('--panes', '3d,2d,chat,half').split(',') if x in ('3d', '2d', 'chat', 'half')]   # --panes none: only R
SCREENS = {'phone_p': (390, 844), 'phone_l': (844, 390), 'tab_l': (1280, 800)}
RUN_SCREENS = arg('--screens', ','.join(SCREENS)).split(',')
BASE = arg('--base', None)
SHOTS = arg('--shots', None)
M2D, M3D = '#left > .pipbar .pname', '#right > .pipbar .pname'      # N-107: a pane's name opens its menu
MENU_OF = {'clear': M2D, 'unit': M2D, 'layersBtn': M2D, 'edgesBtn': M3D, 'bringBack': M3D,
           'startOver': '#moreBtn', 'leave': '#moreBtn', 'watchBtn': '#moreBtn', 'histBtn2': '#moreBtn', 'open': '#fileBtn', 'stl': '#fileBtn'}


def log(m): print(m, flush=True)


def wait_until(pg, js, t=10):
    end = time.time() + t
    while time.time() < end:
        try:
            if pg.evaluate(js): return True
        except Exception:
            pass
        pg.wait_for_timeout(120)
    return False


def free_port():
    import socket
    with socket.socket() as k:
        k.bind(('127.0.0.1', 0)); return k.getsockname()[1]


log('0. test models: a 3-part GLB like the dog (Base, Brush slid in, Cap) from Claude, a 2-part GLB as a file on the device')
d = tempfile.mkdtemp(prefix='napkin_matrix_')
P = lambda n: os.path.join(d, n)
cad_kit.reset_features(); cad_kit.export_stl(cad_kit.box(80, 40, 8), P('base.stl'))
cad_kit.reset_features(); cad_kit.export_stl(cad_kit.move(cad_kit.box(50, 8, 8), 5, 16, 8), P('brush.stl'))
cad_kit.reset_features(); cad_kit.export_stl(cad_kit.move(cad_kit.box(12, 12, 12), 62, 14, 8), P('cap.stl'))
cad_kit.reset_features(); cad_kit.export_stl(cad_kit.move(cad_kit.box(50, 8, 8), 13, 16, 8), P('brush2.stl'))   # Claude's rebuild: Brush 8 mm along X
cad_kit.reset_features(); cad_kit.export_stl(cad_kit.box(30, 30, 6), P('left.stl'))
cad_kit.reset_features(); cad_kit.export_stl(cad_kit.move(cad_kit.cylinder(6, 20), 40, 15, 0), P('right.stl'))
env = dict(os.environ, NAPKIN_DB='http://127.0.0.1:9')
for spec, out in (('Base=%s:#1f4fd8,Brush slid in=%s:#ffffff,Cap=%s:#e2463c' % (P('base.stl'), P('brush.stl'), P('cap.stl')), 'dog.glb'),
                  ('Base=%s:#1f4fd8,Brush slid in=%s:#ffffff,Cap=%s:#e2463c' % (P('base.stl'), P('brush2.stl'), P('cap.stl')), 'dog2.glb'),
                  ('Left=%s:#58b368,Right=%s:#f2c14e' % (P('left.stl'), P('right.stl')), 'file.glb')):
    r = subprocess.run([sys.executable, os.path.join(ROOT, 'post_model.py'), '--parts', spec, '--out', P(out)], cwd=ROOT, capture_output=True, text=True, timeout=120, env=env)
    if r.returncode or not os.path.exists(P(out)):
        log('  FAIL could not build %s: %s' % (out, (r.stdout + r.stderr)[-400:])); log('DONE'); sys.exit(1)
DOG = {'name': 'Dog dispenser', 'note': 'three parts', 'units': 'mm', 'mesh': {'format': 'glb', 'data': base64.b64encode(open(P('dog.glb'), 'rb').read()).decode()}}
DOG2 = dict(DOG, mesh={'format': 'glb', 'data': base64.b64encode(open(P('dog2.glb'), 'rb').read()).decode()})   # same name, same parts, Brush rebuilt
POST = '''([code, m]) => window.__napkinFakeStore.client().ref('napkin/rooms/' + code).update({wait: null, model: Object.assign({}, m, {posted_at: Date.now()})})'''
LAYOUT = {'3d': {'one': '3d'}, '2d': {'one': '2d'}, 'chat': {'one': 'chat'}, 'half': {'a': '2d', 'b': '3d', 'sw': 'b'}}   # napkin_panes, both turns


class Run:
    def __init__(self, br, pane, screen):
        self.pane, self.screen, self.name = pane, screen, '%s/%s' % (pane, screen)
        self.w, self.h = SCREENS[screen]
        self.problems = []
        self.ctx = br.new_context(viewport={'width': self.w, 'height': self.h}, has_touch=True, is_mobile=True, device_scale_factor=1, accept_downloads=True)
        self.ctx.add_init_script("try { if (window.SpeechSynthesis) SpeechSynthesis.prototype.speak = function (u) { setTimeout(() => { u.onend && u.onend(); }, 5); }; } catch (e) {}")
        self.ctx.add_init_script("try { if (!localStorage.getItem('napkin_panes')) localStorage.setItem('napkin_panes', %s); } catch (e) {}" % json.dumps(json.dumps({'land': LAYOUT[pane], 'port': LAYOUT[pane]})))
        self.ctx.add_init_script("try { const d = sessionStorage.getItem('napkin_matrix_seed'); if (d !== null) { sessionStorage.setItem('napkin_fake_data', d); sessionStorage.removeItem('napkin_matrix_seed'); } } catch (e) {}")
        self.ctx.route(re.compile(r'firebaseio\.com|firebasedatabase\.app'), lambda route: (LIVE_HITS.append(route.request.url[:80]), route.abort()))
        self.code = None

    # ---------- the page ----------
    def open(self, seed=None):
        pg = self.pg = self.ctx.new_page(); self.cdp = self.ctx.new_cdp_session(pg)
        pg.set_default_timeout(20000)          # this PC draws 3D in software in a test browser: a cut view can hold the page for several seconds
        pg.on('pageerror', lambda e: self.problems.append('PAGEERROR ' + str(e)[:300]))
        pg.on('console', lambda m: self.problems.append('console.%s %s' % (m.type, m.text[:200])) if m.type == 'error' and 'GPU stall' not in m.text and 'GL Driver' not in m.text else None)
        q = '?fake=1' + ('&fakekeep=1&room=' + self.code if seed is not None else '')
        if seed is not None:                          # the same database as before the tab closed (a real one keeps it)
            pg.goto(URL + 'manifest.webmanifest')
            pg.evaluate('(d) => sessionStorage.setItem("napkin_matrix_seed", d)', json.dumps(seed))
        pg.goto(URL + 'index.html' + q, wait_until='load')
        wait_until(pg, '!document.getElementById("gBtn").disabled', 15)
        pg.evaluate('(u) => { window.__napkinFakeGoogle = u; }', {'uid': 'u_matrix', 'email': 'matrix@example.com', 'name': 'Matrix Tester'})
        pg.tap('#gBtn')
        if seed is None:
            wait_until(pg, '!document.getElementById("home").hidden', 15); pg.tap('#newBtn')
        ok = wait_until(pg, 'window.__napkinRoom && !document.getElementById("app").hidden && typeof NAPKIN_DEBUG !== "undefined"', 25)
        if ok and seed is None: self.code = pg.evaluate('window.__napkinRoom.code')
        return ok

    def check(self, ok, msg):
        log(('  PASS ' if ok else '  FAIL ') + self.name + ': ' + msg)
        if ok: passes[0] += 1
        else: fails.append(self.name + ': ' + msg)
        return ok

    def step(self, n, what, expect):
        self.at = n
        log('  STEP %s %s | %s | EXPECT: %s' % (n, self.name, what, expect))

    def ev(self, js, *a): return self.pg.evaluate(js, *a)
    def mv(self): return self.ev('NAPKIN_DEBUG.mover.state()')
    def frame(self, n=3): self.pg.wait_for_timeout(60 * n)
    def shot(self, tag):
        if SHOTS:
            os.makedirs(SHOTS, exist_ok=True); self.pg.screenshot(path=os.path.join(SHOTS, '%s_%s_%s.png' % (self.pane, self.screen, tag)))

    def finger(self, kind, pts): self.cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [{'x': x, 'y': y, 'id': i} for i, (x, y) in enumerate(pts)]})
    def drag(self, x0, y0, x1, y1, steps=10):
        self.finger('touchStart', [(x0, y0)])
        for i in range(1, steps + 1): self.finger('touchMove', [(x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps)]); self.pg.wait_for_timeout(16)
        self.pg.wait_for_timeout(60); self.finger('touchEnd', []); self.frame()
    def tap_at(self, x, y): self.finger('touchStart', [(x, y)]); self.pg.wait_for_timeout(40); self.finger('touchEnd', []); self.frame()
    def tap(self, sel):
        btn = MENU_OF.get(sel.lstrip('#'))
        if btn and self.ev('document.querySelector(%s).closest(".menu").hidden' % json.dumps(sel)):
            if btn == M3D: self.go3d()
            elif btn == M2D: self.go2d()
            self.tap_one(btn); self.frame(2)
        if self.ev('(s) => { const e = document.querySelector(s), t = document.getElementById("tb3d"); return !!(e && t && t.contains(e) && t.hidden); }', sel):
            self.tap_one('#tb3dMini'); self.frame(2)        # the 3D toolbar folded (by hand, or by itself in a small pane)
        if sel == '#clear':                                  # press and hold (N-107: no question; Undo brings it back)
            at = self.ev('() => { const r = document.getElementById("clear").getBoundingClientRect(); return [r.left + 20, r.top + r.height / 2]; }')
            self.finger('touchStart', [tuple(at)]); self.pg.wait_for_timeout(1100); self.finger('touchEnd', []); self.frame(3); return
        self.tap_one(sel); self.frame()

    def tap_one(self, sel, timeout=20):
        """One finger on the middle of the element, once it is shown, enabled, on screen, not covered (the element itself is
        what a finger there would touch) and still (the same place twice running). Not Playwright's own tap: under load its
        checks stall on the phone layouts (seen with nothing moving at 60 fps), and a tap of its that times out may still
        land, so a second try pressed the button twice."""
        js = '''(s) => { const b = document.querySelector(s); if (!b || !b.offsetWidth || b.disabled) return null; b.scrollIntoView({block: 'nearest', inline: 'nearest'});
          const r = b.getBoundingClientRect(), x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2), e = document.elementFromPoint(x, y);
          return e && (e === b || b.contains(e)) ? [x, y] : null; }'''
        end, prev = time.time() + timeout, None
        while True:
            at = self.ev(js, sel)
            if at and at == prev: break
            if time.time() > end:
                raise RuntimeError('%s: a finger cannot reach it in %d s (%s)' % (sel, timeout, 'not shown, disabled or covered' if not at else 'still moving'))
            prev = at; self.pg.wait_for_timeout(60)
        self.tap_at(*at)

    def visible_in(self, sel, box):
        b = self.pg.locator(sel).first.bounding_box()
        return bool(b) and b['x'] >= box['x'] - 1 and b['y'] >= box['y'] - 1 and b['x'] + b['width'] <= box['x'] + box['width'] + 1 and b['y'] + b['height'] <= box['y'] + box['height'] + 1
    def rect(self, sel): return self.pg.locator(sel).first.bounding_box()
    def screen_box(self): return {'x': 0, 'y': 0, 'width': self.pg.viewport_size['width'], 'height': self.pg.viewport_size['height']}

    def post_dog(self, m=None):
        sig0 = self.ev('NAPKIN_DEBUG.mover.state().sig')
        self.ev(POST, [self.code, m or DOG])
        if m: return wait_until(self.pg, 'NAPKIN_DEBUG.parts() && NAPKIN_DEBUG.parts().rows.length === 3 && NAPKIN_DEBUG.mover.state().sig !== %s' % json.dumps(sig0), 20)
        return wait_until(self.pg, 'NAPKIN_DEBUG.parts() && NAPKIN_DEBUG.parts().rows.length === 3 && NAPKIN_DEBUG.viewTag() !== "Your file"', 20)

    def big3d(self):      # is the 3D view the big one (where parts can be picked)?
        return self.ev('!document.getElementById("right").classList.contains("small") && document.getElementById("right").offsetWidth > 0')

    def go3d(self):       # its tab in the dock brings the 3D pane back where it was
        if not self.big3d(): self.tap('#tab_3d')
        return wait_until(self.pg, '!document.getElementById("right").classList.contains("small") && document.getElementById("right").offsetWidth > 100', 6)

    def go2d(self):       # the sketch on screen: its tab in the dock, or the switch on a half
        if self.ev('document.getElementById("left").offsetWidth > 0'): return True
        for sel in ('#tab_2d', '#right .pswitch [data-pane="2d"]', '#chatpane .pswitch [data-pane="2d"]'):
            if self.ev('(s => { const e = document.querySelector(s); return !!e && e.offsetWidth > 0; })(%s)' % json.dumps(sel)):
                self.tap_one(sel); break
        return wait_until(self.pg, 'document.getElementById("left").offsetWidth > 0', 6)

    def go_pane(self):    # to this run's own pane (for 3d: away to the sketch first; for half: the 3D half switched to Chat)
        if self.pane == 'half' and self.ev('NAPKIN_DEBUG.panes().full') == '3d':   # moving in a short half: 3D is Full screen, Chat waits as a tab
            self.tap('#tab_chat')
            return wait_until(self.pg, '!document.getElementById("right").offsetWidth && document.getElementById("chatpane").offsetWidth > 0', 6)
        if self.pane == 'half':
            self.tap('#right .pswitch [data-pane="chat"]')
            return wait_until(self.pg, 'NAPKIN_DEBUG.panes().b === "chat" && !document.getElementById("right").offsetWidth', 6)
        st = '2d' if self.pane == '3d' else self.pane
        self.tap('#tab_' + st)
        return wait_until(self.pg, 'NAPKIN_DEBUG.stage() === %s' % json.dumps(st), 6)

    def part_at(self, name):
        p = self.ev('NAPKIN_DEBUG.screenOfPart(%s)' % json.dumps(name)); return p['x'], p['y']

    def on_view(self, x, y):   # would a finger here land on the 3D view itself?
        return self.ev('([x, y]) => { const e = document.elementFromPoint(x, y); return !!e && e.tagName === "CANVAS" && !!e.closest("#right"); }', [x, y])

    def pick(self, name, via='3d'):
        """Pick a part to move: tap it in the 3D view, or (via='list') tap its name in the Parts list."""
        if via == '3d':
            x, y = self.part_at(name)
            if not self.on_view(x, y): return 'covered at %.0f,%.0f' % (x, y)
            self.tap_at(x, y); return None
        if self.ev('document.getElementById("pview").classList.contains("shut")'): self.tap_one('#pvtoggle'); self.frame(2)
        k = self.ev('(n) => [...document.querySelectorAll("#pvlist > li")].findIndex(li => (li.querySelector(".pvname") || {}).textContent === n)', name)
        if k < 0: return 'not in the Parts list'
        self.tap_one('#pvlist > li:nth-child(%d) .pvname' % (k + 1)); self.frame(); return None

    def handle(self, k): return self.ev('NAPKIN_DEBUG.mover.handle(%s)' % json.dumps(k))

    def drag_arrow(self, k, px=70):
        h, c = self.handle(k), self.ev('NAPKIN_DEBUG.mover.centerOf(%d)' % self.mv()['sel'])
        if not h or not self.on_view(h['x'], h['y']): return False
        dx, dy = h['x'] - c['x'], h['y'] - c['y']; L = (dx * dx + dy * dy) ** 0.5 or 1
        self.drag(h['x'], h['y'], h['x'] + dx / L * px, h['y'] + dy / L * px)
        return True

    # ---------- the steps ----------
    def go(self):
        if not self.check(self.open(), 'room started'): return
        pg = self.pg
        BRUSH, CAP = 'Brush slid in', 'Cap'

        self.step(1, 'Claude posts a 3-part model', 'it loads; the Parts list has 3 rows')
        self.check(self.post_dog(), "Claude's model loaded with 3 parts: %s" % [r['name'] for r in (self.ev('NAPKIN_DEBUG.parts()') or {}).get('rows', [])])

        self.step(2, 'go to the 3D view (%s)' % ('already in its half' if self.pane == 'half' else 'the 3D tab'), 'the 3D view is big')
        self.check(self.go3d(), 'the 3D view is the big one')

        self.step(3, 'open a 2-part GLB from this device, then Claude posts again', 'the file shows instead (2 parts, "Your file"); then Claude\'s model replaces it')
        try:
            self.tap_one('#fileBtn'); self.frame(2)
            with pg.expect_file_chooser() as fc:
                self.tap_one('#open')
            fc.value.set_files(P('file.glb'))
            ok = wait_until(pg, 'NAPKIN_DEBUG.opened().state === "done"', 30)
            rows = (self.ev('NAPKIN_DEBUG.parts()') or {}).get('rows', [])
            self.check(ok and self.ev('NAPKIN_DEBUG.viewTag()') == 'Your file' and [r['name'] for r in rows] == ['Left', 'Right'], 'the file shows here: %s, parts %s' % (self.ev('NAPKIN_DEBUG.viewTag()'), [r['name'] for r in rows]))
        except Exception as e:
            self.check(False, 'open a file: %s' % str(e)[:200])
        if self.ev('NAPKIN_DEBUG.viewTag()') == 'Your file':
            self.step('3b', 'on the file: Move parts on, pick Left, +, Send', 'it moves here; Send says a file from this device cannot be sent; no request')
            self.tap('#moveBtn')
            if self.pick('Left') or self.mv()['selName'] != 'Left':          # covered in the 3D view: its name in the Parts list
                shut = self.ev('document.getElementById("pview").classList.contains("shut")')
                self.pick('Left', via='list')
                if shut: self.tap_one('#pvtoggle'); self.frame(2)          # the list as it was: the later steps start the same
            self.tap('#mvplus')
            n0 = self.ev('(c) => +(window.__napkinFakeStore.get("napkin/rooms/" + c + "/reqn") || 0)', self.code)
            self.tap('#mvsend'); self.frame(3)
            said = self.ev('NAPKIN_DEBUG.status()')
            self.check(self.mv()['moved'] and 'file from this device' in said and self.ev('(c) => +(window.__napkinFakeStore.get("napkin/rooms/" + c + "/reqn") || 0)', self.code) == n0,
                       'moved here, not sent: "%s"' % said)
            self.tap('#mvdone')
        self.check(self.post_dog(), "Claude's model again replaces the file (3 parts)")

        self.step(4, 'Move parts on (3D toolbar)', 'the move bar shows, nothing picked, no handles')
        h0 = self.ev('document.getElementById("right").clientHeight')
        self.tap('#moveBtn'); st = self.mv()
        if h0 < 400:     # a 3D half too short for the bar and the handles (a phone): it takes Full screen while moving
            self.check(self.ev('NAPKIN_DEBUG.panes().full') == '3d', 'a 3D pane %d px tall: Full screen while moving' % h0)
            self.tap('#mvdone'); self.frame(2)
            self.check(not self.ev('NAPKIN_DEBUG.panes().full') and self.ev('document.getElementById("right").clientHeight') == h0, 'Done: the layout from before comes back')
            self.tap('#moveBtn'); st = self.mv()
        self.check(st['on'] and st['sel'] == -1 and not st['gizmo'] and pg.is_visible('#mvbar') and self.ev('document.getElementById("moveBtn").getAttribute("aria-pressed")') == 'true',
                   'on: bar shown, nothing picked, View menu says on')
        bar, right = self.rect('#mvbar'), self.rect('#right')
        self.check(bar and self.visible_in('#mvbar', right) and self.visible_in('#mvbar', self.screen_box()), 'the bar is inside the 3D pane and on the screen (%s in %s)' % (bar, right))
        small = [b for b in self.ev('''[...document.querySelectorAll('#mvbar button')].filter(b => b.offsetWidth).map(b => [b.id || b.textContent, b.offsetWidth, b.offsetHeight])''') if b[1] < 40 or b[2] < 40]
        self.check(not small, 'every bar button is at least 40 x 40 px (finger-sized): %s' % small)
        self.shot('04_move_on')

        self.step(5, 'tap Brush slid in', 'it is picked: its name in the bar, the handles on it')
        why = self.pick(BRUSH); st = self.mv()
        self.check(not why and st['selName'] == BRUSH and st['gizmo'] and pg.inner_text('#mvname') == BRUSH, 'picked %s with a tap in the 3D view, handles shown %s' % (st['selName'], why or ''))
        reach = {k: bool(self.handle(k) and self.on_view(self.handle(k)['x'], self.handle(k)['y'])) for k in ('x', 'y', 'z', 'ring')}
        self.check(reach['x'] and reach['y'] and reach['ring'] and (reach['z'] or self.screen == 'phone_l'),
                   'the handles are not covered by the bar: %s (the view is lifted %s; on a phone on its side the Z arrow may be: the bar nudges Z)' % (reach, st['lift'] or 'not at all'))
        self.shot('05_picked')

        self.step(6, 'drag its X arrow', 'it slides along X only, a whole number of mm')
        h = self.handle('x')
        ok = self.drag_arrow('x'); st = self.mv(); dd = (st['moved'] or [{'d': [0, 0, 0]}])[0]['d']
        self.check(ok and dd[0] != 0 and dd[1] == 0 and dd[2] == 0 and abs(dd[0] - round(dd[0])) < 1e-6, 'moved along X only, snapped to 1 mm: %s%s' % (dd, '' if ok else ' (the X arrow is %s)' % ('covered' if h else 'put away')))
        x0 = dd[0]

        self.step(7, 'step 2 mm, axis Y, + twice', 'exactly Y +4 mm more; X unchanged')
        pg.fill('#mvstep', '2'); pg.press('#mvstep', 'Enter'); self.frame()
        self.tap('#mvbar [data-mvaxis="y"]'); self.tap('#mvplus'); self.tap('#mvplus')
        dd = self.mv()['moved'][0]['d']
        self.check(abs(dd[1] - 4) < 1e-6 and dd[0] == x0 and dd[2] == 0, 'Y +4 mm, X still %s: %s' % (x0, dd))
        self.check('Y +4 mm' in self.mv()['readout'], 'the readout says it: "%s"' % self.mv()['readout'])

        self.step(8, 'turn +15 deg about Z (button), then drag the ring', 'turns recorded about Z in 15 deg steps')
        self.tap('#mvbar [data-mvaxis="z"]'); self.tap('#mvccw')
        t = self.mv()['moved'][0]['turns']
        self.check(t == [['z', 15]], 'one turn +15 deg about Z: %s' % t)
        h = self.handle('ring')
        if h:
            c = self.ev('NAPKIN_DEBUG.mover.centerOf(%d)' % self.mv()['sel'])
            vx, vy = h['x'] - c['x'], h['y'] - c['y']
            self.drag(h['x'], h['y'], c['x'] - vy * 0.9 + vx * 0.4, c['y'] + vx * 0.9 + vy * 0.4)   # about 70 degrees round
            t = self.mv()['moved'][0]['turns']
            self.check(len(t) == 1 and t[0][0] == 'z' and t[0][1] % 15 == 0 and t[0][1] != 15, 'the ring turned it about Z, in 15 deg steps: %s' % t)
        else:
            self.check(False, 'the Z ring is put away (edge-on) in the starting view: a finger cannot turn the part')

        self.step(9, 'drag the part itself', 'it slides flat: the axis facing the camera does not change')
        before = self.mv()['moved'][0]['d']; fac = self.mv()['facing']; i = 'xyz'.index(fac)
        x, y = self.part_at(BRUSH)
        if not self.on_view(x, y): self.check(False, 'Brush is covered at %.0f,%.0f: a finger cannot reach it' % (x, y))
        self.drag(x, y, x + 50, y + 20)
        st = self.mv(); after = st['moved'][0]['d']
        self.check(after != before and after[i] == before[i], 'slid in the plane facing the camera (%s stays %s): %s -> %s' % (fac.upper(), before[i], before, after))
        self.check(st['selName'] == BRUSH, 'Brush is still the picked part')
        self.shot('09_dragged')
        d0, cv0, view0 = self.mv()['moved'][0]['d'], self.ev('NAPKIN_DEBUG.camView().dist'), self.ev('NAPKIN_DEBUG.camView()')
        x, y = self.part_at(BRUSH)
        self.finger('touchStart', [(x, y)]); self.pg.wait_for_timeout(60)
        self.finger('touchStart', [(x, y), (x + 30, y + 10)]); self.pg.wait_for_timeout(30)
        for k in range(1, 9):
            self.finger('touchMove', [(x - 8 * k, y - 3 * k), (x + 30 + 8 * k, y + 10 + 3 * k)]); self.pg.wait_for_timeout(16)
        self.finger('touchEnd', []); self.frame()
        cv1 = self.ev('NAPKIN_DEBUG.camView().dist'); st = self.mv()
        self.check(cv1 < cv0 * 0.95 and st['moved'][0]['d'] == d0 and st['selName'] == BRUSH, '2 fingers, the first on Brush: the view zoomed (%.0f -> %.0f mm away), Brush did not move' % (cv0, cv1))
        # the view back to where it was before the pinch: the rest needs no close zoom (slow in a browser drawing with no graphics card), and Brush on screen
        self.ev('(c) => NAPKIN_DEBUG.setCam(c.dir, c.dist, c.target)', view0); self.frame(2)
        self.check(abs(self.ev('NAPKIN_DEBUG.camView().dist') - view0['dist']) < 0.01, 'the view is back where it was before the pinch (%.0f mm away)' % view0['dist'])
        # a second finger after a real drag (on the X arrow: it always starts a drag): the drag is undone and the view does
        # not jump (it stays put until the fingers lift)
        c0, h, c = self.ev('NAPKIN_DEBUG.camView()'), self.handle('x'), self.ev('NAPKIN_DEBUG.mover.centerOf(%d)' % self.mv()['sel'])
        second = [(c['x'] + ox, c['y'] + oy) for ox, oy in ((-40, 34), (40, 34), (-40, -34), (40, -34))]
        second = [p for p in second if self.on_view(*p) and (not h or abs(p[0] - h['x']) + abs(p[1] - h['y']) > 30)]
        if not h or not self.on_view(h['x'], h['y']) or not second:
            raise RuntimeError('the X arrow or a free spot is not on the 3D view for the two-finger test (%s)' % h)
        dx, dy = h['x'] - c['x'], h['y'] - c['y']; L = (dx * dx + dy * dy) ** 0.5 or 1; dx, dy = dx / L * 6, dy / L * 6
        self.finger('touchStart', [(h['x'], h['y'])]); self.pg.wait_for_timeout(60)
        for k in range(1, 7):
            self.finger('touchMove', [(h['x'] + dx * k, h['y'] + dy * k)]); self.pg.wait_for_timeout(16)
        mid = self.mv()['moved'][0]['d']; p1, p2 = (h['x'] + dx * 6, h['y'] + dy * 6), second[0]
        self.finger('touchStart', [p1, p2]); self.pg.wait_for_timeout(30)
        for k in range(1, 7):
            self.finger('touchMove', [(p1[0] + 5 * k, p1[1] - 3 * k), (p2[0] - 5 * k, p2[1] + 3 * k)]); self.pg.wait_for_timeout(16)
        self.finger('touchEnd', []); self.frame()
        c1 = self.ev('NAPKIN_DEBUG.camView()'); st = self.mv()
        same = abs(c1['dist'] - c0['dist']) < 0.01 and all(abs(a - b) < 0.01 for a, b in zip(c1['target'] + c1['dir'], c0['target'] + c0['dir']))
        said = self.pg.inner_text('#status')
        self.check(mid != d0 and st['moved'][0]['d'] == d0 and same and 'went back' in said,
                   'the X arrow dragged (Brush at %s), then a second finger: Brush back at %s, the view did not jump (%.0f -> %.0f mm away): "%s"' % (mid, st['moved'][0]['d'], c0['dist'], c1['dist'], said[:60]))

        self.step(10, 'Put this part back', 'exactly where it started, nothing moved')
        self.tap('#mvback'); st = self.mv()
        self.check(not st['moved'] and self.ev('NAPKIN_DEBUG.mover.atStart(%s)' % json.dumps(BRUSH)), 'back where it started (same place and turn), nothing moved')

        self.step(11, 'move Brush (+X) and Cap (+Y) again', '2 parts moved')
        self.tap('#mvbar [data-mvaxis="x"]'); self.tap('#mvplus'); self.tap('#mvplus'); self.tap('#mvplus')
        self.pick(CAP, via='list')
        self.check(self.mv()['selName'] == CAP and not self.ev('NAPKIN_DEBUG.parts().rows.some(r => r.off)'), 'Cap picked from the Parts list (the others stay shown, nothing isolated)')
        self.tap('#mvbar [data-mvaxis="y"]'); self.tap('#mvplus')
        self.pick(BRUSH, via='list')
        st = self.mv(); m = {x['name']: x['d'] for x in st['moved']}
        self.check(m.get(BRUSH) == [6, 0, 0] and m.get(CAP) == [0, 2, 0] and st['selName'] == BRUSH, 'Brush X +6, Cap Y +2, Brush picked: %s' % m)

        self.step(12, 'Section on (3D toolbar), then nudge Brush', "the cut is on; Brush's gray cut face moves with it")
        self.tap('#sectBtn'); s = self.ev('NAPKIN_DEBUG.section()')
        self.check(s['on'] and s['bar'] and pg.is_visible('#mvbar'), 'the cut is on, the move bar still there')
        self.tap('#mvbar [data-mvaxis="x"]'); self.tap('#mvplus')
        self.check(self.ev('NAPKIN_DEBUG.capsFollow()'), 'every gray cut face sits on its part (Brush moved while cut)')
        self.shot('12_cut')

        self.step(13, "switch to this run's pane and back to the 3D view", 'both moves kept, the cut still on, Brush still picked')
        self.check(self.go_pane(), 'went to the %s pane' % ('sketch' if self.pane == '3d' else self.pane))
        self.check(self.go3d(), 'back in the 3D view')
        st = self.mv(); m = {x['name']: x['d'] for x in st['moved']}
        self.check(m.get(BRUSH) == [8, 0, 0] and m.get(CAP) == [0, 2, 0] and self.ev('NAPKIN_DEBUG.section().on') and st['selName'] == BRUSH and st['gizmo'] and pg.is_visible('#mvbar'),
                   'moves kept %s, the cut on, Brush picked, handles and bar back' % m)

        self.step(14, 'Section off', 'the cut is off; the moves are kept')
        self.tap('#sectBtn'); s = self.ev('NAPKIN_DEBUG.section()')
        self.check(not s['on'] and len(self.mv()['moved']) == 2, 'the cut is off, 2 parts still moved')

        self.step(15, 'turn the device, and back', 'moves kept, the bar on screen inside the 3D pane, the handles still on Brush')
        for w, h in ((self.h, self.w), (self.w, self.h)):
            pg.set_viewport_size({'width': w, 'height': h}); pg.wait_for_timeout(700)
            if not self.big3d(): self.go3d()
            st = self.mv(); hx = self.handle('x') or self.handle('y') or self.handle('z'); c = self.ev('NAPKIN_DEBUG.mover.centerOf(%d)' % st['sel']); x, y = self.part_at(BRUSH)
            right = self.rect('#right')
            self.check(len(st['moved']) == 2 and pg.is_visible('#mvbar') and self.visible_in('#mvbar', right) and self.visible_in('#mvbar', self.screen_box()),
                       '%dx%d: moves kept, the bar on screen in the 3D pane' % (w, h))
            self.check(abs(c['x'] - x) < 3 and abs(c['y'] - y) < 3 and hx is not None, '%dx%d: the handles sit on Brush (%.0f,%.0f vs %.0f,%.0f)' % (w, h, c['x'], c['y'], x, y))
        self.shot('15_turned_back')

        self.step(16, 'Send to Claude', 'one request: rules-type ask, sub "move", both parts in mm, a chat line, "Claude is building"')
        n0 = self.ev('(c) => +(window.__napkinFakeStore.get("napkin/rooms/" + c + "/reqn") || 0)', self.code)
        self.tap('#mvsend')
        ok = wait_until(pg, '+(window.__napkinFakeStore.get("napkin/rooms/%s/reqn") || 0) > %d' % (self.code, n0), 8)
        req = self.ev('(c) => { const r = window.__napkinFakeStore.get("napkin/rooms/" + c + "/req"); const k = Object.keys(r || {}).map(Number).sort((a, b) => b - a)[0]; return r && r[k]; }', self.code) if ok else None
        j = json.loads(req['j']) if req else {}
        parts = {p['name']: p for p in (j.get('move') or {}).get('parts', [])}
        self.check(req and req['type'] == 'ask' and 'png' not in req and j.get('sub') == 'move' and len(j['j'] if 'j' in j else req['j']) <= 20000, 'a rules-type ask, sub move, under 20,000 characters')
        self.check(parts.get(BRUSH, {}).get('dx') == 8 and parts.get(CAP, {}).get('dy') == 2 and parts.get(BRUSH, {}).get('index') == 1 and [round(v, 2) for v in parts.get(BRUSH, {}).get('pivot_mm', [])] == [30, 20, 12],
                   'both parts with dx/dy/dz in mm, index and pivot: %s, Brush pivot %s' % ({k: (v['dx'], v['dy'], v['dz']) for k, v in parts.items()}, parts.get(BRUSH, {}).get('pivot_mm')))
        wait = self.ev('(c) => window.__napkinFakeStore.get("napkin/rooms/" + c + "/wait")', self.code)
        chat = self.ev('(c) => Object.values(window.__napkinFakeStore.get("napkin/rooms/" + c + "/chat") || {})', self.code)
        self.check(wait and not wait.get('k') and any(x.get('text', '').startswith('Move ') and BRUSH in x.get('text', '') for x in chat), '"Claude is building..." and my chat line "%s"' % ([x.get('text') for x in chat][-1:] or ['-'])[0][:80])
        self.check('request' in self.ev('NAPKIN_DEBUG.status()') and len(self.mv()['moved']) == 2, 'the status says it was sent; the moves stay until the new model')

        self.step(17, 'close the tab and open it again', "Claude's model, both moves back, Move parts off, the cut off")
        data = self.ev('window.__napkinFakeStore.data')
        for k in list(((data.get('napkin') or {}).get('rooms') or {}).get(self.code, {}).get('p', {}) or {}): del data['napkin']['rooms'][self.code]['p'][k]   # onDisconnect
        pg.close()
        ok = self.open(seed=data)
        self.check(ok and self.ev('window.__napkinRoom.code') == self.code, 'back in room %s' % self.code)
        self.check(wait_until(self.pg, 'NAPKIN_DEBUG.parts() && NAPKIN_DEBUG.parts().rows.length === 3', 20), "Claude's model shows again")
        pg = self.pg; st = self.mv(); m = {x['name']: x['d'] for x in st['moved']}
        self.check(m.get(BRUSH) == [8, 0, 0] and m.get(CAP) == [0, 2, 0] and st['restored'] == 2, 'this device kept the moves: %s' % m)
        self.check(not st['on'] and not self.ev('NAPKIN_DEBUG.section().on'), 'Move parts and the cut start off')
        self.step('17b', 'Claude posts a rebuild (same names, Brush moved), then the first model again', 'the rebuild shows as posted; the first one gets the moves back')
        ok = self.post_dog(DOG2); st = self.mv()
        self.check(ok and not st['moved'] and st['restored'] == 0, 'the rebuild: no old moves on top of it (moved %s, restored %s)' % (st['moved'], st['restored']))
        ok = self.post_dog(DOG); st = self.mv(); m = {x['name']: x['d'] for x in st['moved']}
        self.check(ok and m.get(BRUSH) == [8, 0, 0] and m.get(CAP) == [0, 2, 0] and st['restored'] == 2 and 'moves on this model are back' in self.ev('NAPKIN_DEBUG.status()'),
                   'the first model again: both moves back, and the status says so: %s' % m)

        self.step(18, 'Put all parts back', 'nothing moved; nothing kept for the next open')
        self.go3d(); self.tap('#moveBtn')
        stl_moved = self.save_stl()
        self.tap('#mvall')
        stl_back = self.save_stl()
        self.check(stl_moved and stl_back and len(stl_moved) == len(stl_back) and stl_moved[84:] != stl_back[84:], 'Save STL saves the parts as shown: moved, then back (%s / %s bytes, same triangles, different places)' % (stl_moved and len(stl_moved), stl_back and len(stl_back)))
        self.check(not self.mv()['moved'] and self.ev('(c) => localStorage.getItem("napkin_moves_" + c) === null', self.code) and self.ev('NAPKIN_DEBUG.mover.atStart(%s) && NAPKIN_DEBUG.mover.atStart(%s)' % (json.dumps(BRUSH), json.dumps(CAP))),
                   'every part back, the device keeps nothing for this model')
        self.tap('#mvdone'); self.check(not self.mv()['on'] and not pg.is_visible('#mvbar'), 'Done: Move parts off, the bar gone')

        if not self.ev('typeof NAPKIN_DEBUG.wipe === "function"'):
            for n in (19, 20, 21, 22): log('  SKIP %s: step %d (N-109 is not in this build)' % (self.name, n))
        else:
            self.n109(BRUSH)
        bad = [p for p in self.problems if 'PAGEERROR' in p or 'console.error' in p]
        self.check(not bad, 'no page errors: %s' % bad[:3])

    def n109(self, BRUSH):
        pg = self.pg
        room = 'window.__napkinRoom'
        lines = lambda: self.ev('%s.strokeList("s").length + %s.shapeList().filter(x => x.k !== "Y").length' % (room, room))
        # some sketch on the sheet (strokes from the room API: the drawing tools have their own checks)
        if not self.ev('%s.canDraw()' % room):
            self.ev('%s.takePen()' % room); wait_until(pg, '%s.canDraw()' % room, 5)
        self.ev('%s.addStroke([[40, 40], [200, 120], [260, 60]], "k")' % room); self.ev('%s.addStroke([[60, 200], [140, 214], [220, 222]], "k")' % room)
        wait_until(pg, '%s.strokeList("s").length >= 2' % room, 5)
        n_lines = lines()
        # move Brush again, so a model brought back must bring the moves back too
        self.go3d(); self.tap('#moveBtn'); self.pick(BRUSH, via='list'); self.tap('#mvbar [data-mvaxis="x"]'); self.tap('#mvplus'); self.tap('#mvdone')
        moved = self.mv()['moved']

        self.step(19, 'Clear the sketch, then Undo in the notice', 'gone for everyone, then back (same lines)')
        self.tap('#clear'); self.check(not pg.is_visible('#confirm'), 'Clear (2D menu, held) asks nothing'); self.frame(4)
        w = self.ev('NAPKIN_DEBUG.wipe()')
        self.check(lines() == 0 and w['shown'] and w['kind'] == 'clear' and w['left'] >= 30, 'cleared; the notice offers Undo for %s s' % w.get('left'))
        self.tap('#wipeUndo'); ok = wait_until(pg, '%s.strokeList("s").length >= 2' % room, 6)
        self.check(ok and lines() == n_lines and not self.ev('NAPKIN_DEBUG.wipe()')['shown'], 'Undo: the same %d lines are back, the notice gone' % n_lines)

        self.step(20, 'Start over, then Undo in the notice', 'all blank; Undo: sketch back at once; a bring-back request; the model (and its moves) back when posted; the chat stays cleared')
        n0 = self.ev('+(window.__napkinFakeStore.get("napkin/rooms/%s/reqn") || 0)' % self.code)
        self.tap('#startOver'); self.tap_one('#cyes'); self.frame(5)
        w = self.ev('NAPKIN_DEBUG.wipe()')
        self.check(lines() == 0 and self.ev('NAPKIN_DEBUG.meshInfo().meshes') == 0 and w['shown'] and w['kind'] == 'startover' and w['left'] >= 30,
                   'blank for everyone (no sketch, no model); the notice offers Undo for %s s' % w.get('left'))
        self.check('chat' in w['text'].lower(), 'the notice says the chat cannot come back: "%s"' % w['text'])
        self.tap('#wipeUndo')
        ok = wait_until(pg, '%s.strokeList("s").length >= 2' % room, 6)
        self.check(ok and lines() == n_lines, 'Undo: the sketch is back at once')
        req = self.last_req(n0)
        self.check(req and req.get('sub') == 'restore', 'Undo sent a bring-back request (sub restore): %s' % (req and req.get('sub')))
        self.ev(POST, [self.code, DOG])                # Claude's PC answers it (watch_rooms.py posts its saved copy)
        self.check(wait_until(pg, 'NAPKIN_DEBUG.parts() && NAPKIN_DEBUG.parts().rows.length === 3', 15), 'the model is back')
        self.check([m['d'] for m in self.mv()['moved']] == [m['d'] for m in moved], "this device's move on it came back too: %s" % self.mv()['moved'])

        self.step(21, "Start over, then Bring back Claude's last model (3D menu)", 'a request; the model comes back; the sketch stays blank')
        n0 = self.ev('+(window.__napkinFakeStore.get("napkin/rooms/%s/reqn") || 0)' % self.code)
        self.tap('#startOver'); self.tap_one('#cyes'); self.frame(5)
        self.tap('#wipeX'); self.check(not self.ev('NAPKIN_DEBUG.wipe()')['shown'], 'the notice closes with its X')
        self.go3d(); self.tap_one(M3D); self.frame(2)
        bb = pg.is_visible('#bringBack') and 'Dog dispenser' in pg.inner_text('#bringBack')
        self.check(bb, 'the 3D menu offers "%s"' % (pg.inner_text('#bringBack') if pg.is_visible('#bringBack') else '(not shown)'))
        self.tap_one('#bringBack'); self.frame(3)
        req = self.last_req(n0)
        self.check(req and req.get('sub') == 'restore' and (req.get('restore') or {}).get('name') == 'Dog dispenser', 'a bring-back request naming the model')
        self.ev(POST, [self.code, DOG])
        self.check(wait_until(pg, 'NAPKIN_DEBUG.parts() && NAPKIN_DEBUG.parts().rows.length === 3', 15) and lines() == 0, 'the model is back, the sketch still blank')
        self.go3d(); self.tap_one(M3D); self.frame(2)
        self.check(not pg.is_visible('#bringBack'), 'with a model on screen the 3D menu has no Bring back'); self.tap_one(M3D); self.frame(2)

        self.step(22, 'Reset view vs Clear / Start over', 'Reset view in the 2D toolbar; Clear last in the 2D menu and Start over last in the room menu, each red and fenced off')
        info = self.ev('''() => { const c = document.getElementById('clear'), s = document.getElementById('startOver'), last = (b, m) => { const g = b.closest('.danger'); return !!g && !!g.closest('#' + m) && [...g.querySelectorAll('button')].pop() === b && [...document.getElementById(m).children].pop() === g; };
          return { clear: last(c, 'menu2d'), start: last(s, 'moreMenu'), red: getComputedStyle(c).color, red2: getComputedStyle(s).color, fit: !!document.getElementById('fit').closest('#pens'), fitRed: !!document.getElementById('fit').closest('.danger') }; }''')
        rgb, rgb2 = [[int(v) for v in re.findall(r'\d+', info[k])[:3]] for k in ('red', 'red2')]
        self.check(info['clear'] and info['start'] and info['fit'] and not info['fitRed'] and rgb[0] > 200 and rgb[1] < 160 and rgb2[0] > 200 and rgb2[1] < 160,
                   'Clear last in the 2D menu, Start over last in the room menu, both fenced off and red (%s, %s); Reset view in the 2D toolbar, not red' % (info['red'], info['red2']))

        self.step(23, 'Record my taps: start, use the page, Stop, Send', 'Recording, then one ask (sub watch) with names only: no sketch, no typed text')
        self.tap_one('#moreBtn'); self.frame(2)
        shown = pg.is_visible('#watchBtn')
        self.check(shown and self.ev('NAPKIN_DEBUG.watch().allowed'), 'the room menu offers Record my taps to the room owner')
        if not shown:
            self.tap_one('#moreBtn'); return
        self.tap_one('#watchBtn')
        self.check(pg.is_visible('#confirm') and 'Not the sketch' in pg.inner_text('#cmsg'), 'it asks first and says what is and is not recorded')
        self.tap_one('#cyes'); self.frame(3)
        self.check(pg.is_visible('#watchBadge') and 'Recording' in self.ev('document.getElementById("watchText").textContent') and pg.is_visible('#watchStop'), 'the badge: %s' % self.ev('document.getElementById("watchText").textContent'))
        self.go3d(); self.tap_one(M3D); self.frame(2); self.tap_one(M3D); self.frame(2)          # open the 3D menu and back out
        self.go_pane(); self.pg.wait_for_timeout(700); self.go3d()          # the recorder looks at the big pane twice a second
        self.tap('#sectBtn'); self.tap('#sectBtn')
        typed = pg.is_visible('#cin')
        if typed: pg.fill('#cin', 'secret words 123')
        self.tap_one('#watchStop'); self.frame(2)
        self.check('Recorded' in self.ev('document.getElementById("watchText").textContent') and pg.is_visible('#watchSend') and pg.is_visible('#watchDrop'), 'Stop: %s, then Send / Throw away' % self.ev('document.getElementById("watchText").textContent'))
        n0 = self.ev('+(window.__napkinFakeStore.get("napkin/rooms/%s/reqn") || 0)' % self.code)
        wait0 = self.ev('(c) => window.__napkinFakeStore.get("napkin/rooms/" + c + "/wait")', self.code)
        nchat = lambda: len(self.ev('(c) => Object.keys(window.__napkinFakeStore.get("napkin/rooms/" + c + "/chat") || {})', self.code))
        chat0 = nchat()
        self.tap_one('#watchSend')
        req = self.last_req(n0)
        w = (req or {}).get('watch') or {}
        names, kinds, ev = w.get('names') or [], w.get('kinds') or [], w.get('ev') or []
        self.check(req and req.get('sub') == 'watch' and '[menu=menu3d]' in names and '#sectBtn' in names and 'menu3d' in names, 'one ask, sub watch, with the button names: %s' % names[:14])
        rows = [(kinds[ev[i + 1]], names[ev[i + 2]]) for i in range(0, len(ev) - 3, 4) if ev[i + 1] < len(kinds) and ev[i + 2] < len(names)]
        backs = [n for k, n in rows if k == 'back']; panes_seen = [n for k, n in rows if k == 'pane']
        self.check('menu3d' in backs and len(panes_seen) >= 2, 'the 3D menu opened and backed out of %s; pane switches %s' % (backs, panes_seen))
        raw = json.dumps(w)
        self.check('secret' not in raw and 'Dog dispenser' not in raw and '200' not in [str(x) for x in names], 'no typed text, no sketch, nothing about the model in the log%s' % ('' if typed else ' (no chat box on this screen)'))
        self.check(self.ev('(c) => window.__napkinFakeStore.get("napkin/rooms/" + c + "/wait")', self.code) == wait0 and nchat() == chat0 and not pg.is_visible('#watchBadge'),
                   'no chat line, no "Claude is building", the badge gone')
        if typed: pg.fill('#cin', '')

    def save_stl(self):
        try:
            with self.pg.expect_download(timeout=20000) as dl:
                self.tap('#stl')
            return open(dl.value.path(), 'rb').read()
        except Exception as e:
            log('    (Save STL: %s)' % str(e).splitlines()[0][:120]); return None

    def last_req(self, n0):
        if not wait_until(self.pg, '+(window.__napkinFakeStore.get("napkin/rooms/%s/reqn") || 0) > %d' % (self.code, n0), 8): return None
        r = self.ev('(c) => { const r = window.__napkinFakeStore.get("napkin/rooms/" + c + "/req"); const k = Object.keys(r || {}).map(Number).sort((a, b) => b - a)[0]; return r && r[k]; }', self.code)
        try: return json.loads(r['j'])
        except Exception: return None


HELD_JS = """(() => { if (!/[?&]room=/.test(location.search)) return; const t0 = performance.now(), me = ME; let tapped = false;
  const iv = setInterval(() => { try {
    const b = document.getElementById('gBtn');
    if (!tapped && b && !b.disabled && typeof NAPKIN_DEBUG !== 'undefined') { tapped = true; window.__napkinFakeGoogle = me;
      console.log('MX ready ' + ((performance.now() - t0) / 1000).toFixed(1) + ' ' + JSON.stringify(NAPKIN_DEBUG.release())); b.click(); }
    const rm = window.__napkinRoom, pv = typeof NAPKIN_DEBUG !== 'undefined' && NAPKIN_DEBUG.parts();
    if (rm && !document.getElementById('app').hidden && pv && pv.rows.length === 3) { clearInterval(iv); console.log('MX joined ' + rm.code + ' ' + location.search); }
  } catch (e) { console.log('MX error ' + e.message); } }, 150); })();"""


def release_hold(br):
    """The page and its code from different releases (a few minutes around every update), opened from a room link
    (?room=CODE): js/app.js reloads once to get the matching page and holds everything else up to 4 s meanwhile.
    a. the reload comes back with the same old page: EXPECT one reload, then the app starts, the link still says the room,
       a finger on Sign in joins that room (not the home screen), Claude's model shows.
    b. the reload is slow to come back (a weak signal; this test's own server holds it 30 s): EXPECT the app starts by
       itself after about 4 s, still in the first page, and signing in joins the room. While a page is on its way the test
       tool cannot reach into the old one, so the page itself taps Sign in (HELD_JS, added before the page's own scripts)
       and reports to the console: no finger taps in b. Both run from this PC's copy of the files (also with --base)."""
    log('R. a room link while the page and the code are from different releases (the 4 s release hold)')
    r = Run(br, '3d', 'phone_p'); r.name = 'release/phone_p'
    if not r.check(r.open(), 'a room with Claude\'s model to link to'): return
    r.post_dog()
    code, data = r.code, r.ev('window.__napkinFakeStore.data')
    for k in list(((data.get('napkin') or {}).get('rooms') or {}).get(code, {}).get('p', {}) or {}): del data['napkin']['rooms'][code]['p'][k]
    r.ctx.close()
    import http.server, functools, threading

    class Slow(http.server.SimpleHTTPRequestHandler):   # this repo's files; the page itself (the reload) waits 30 s
        def log_message(self, *a): pass

        def do_GET(self):
            if self.path.startswith('/index.html'): time.sleep(30)
            return super().do_GET()
    http.server.ThreadingHTTPServer.request_queue_size = 128   # see checks/serve.py
    slow = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Slow, directory=ROOT))
    slow.daemon_threads = True
    threading.Thread(target=slow.serve_forever, daemon=True).start()
    SLOW = 'http://127.0.0.1:%d/' % slow.server_address[1]
    old = re.sub(r'(<meta name="napkin-release" content=")[^"]+', r'\g<1>v37', open(os.path.join(ROOT, 'index.html'), encoding='utf-8').read())
    me = {'uid': 'u_matrix_rel', 'email': 'matrix.rel@example.com', 'name': 'Link Tester'}
    here = 'http://127.0.0.1:%d/' % PORT if not BASE else None
    try:
        for held in (False, True):
            name = 'release/%s' % ('reload slow' if held else 'reload back')
            base = SLOW if held or not here else here
            log('  STEP R%s %s | open index.html?room=%s with an older page (mark v37)%s | EXPECT: %s' % ('b' if held else 'a', name, code,
                ', the reload held 30 s' if held else '', 'the app starts after about 4 s in the first page and joins the room' if held else 'one reload, then a finger on Sign in joins the room'))
            # no service worker here: it could answer the reload with the new page from its cache (fine, but then this is not tested)
            ctx = br.new_context(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True, device_scale_factor=1, service_workers='block')
            ctx.add_init_script("try { if (window.SpeechSynthesis) SpeechSynthesis.prototype.speak = function (u) { setTimeout(() => { u.onend && u.onend(); }, 5); }; } catch (e) {}")
            ctx.add_init_script("try { const d = sessionStorage.getItem('napkin_matrix_seed'); if (d !== null) { sessionStorage.setItem('napkin_fake_data', d); sessionStorage.removeItem('napkin_matrix_seed'); } } catch (e) {}")
            if held: ctx.add_init_script(HELD_JS.replace('ME', json.dumps(me)))
            loads, said = [0], []

            def route(rt, held=held):
                u = rt.request.url
                if re.search(r'firebaseio\.com|firebasedatabase\.app', u): LIVE_HITS.append(u[:80]); return rt.abort()
                if rt.request.resource_type == 'document' and '/index.html' in u:
                    loads[0] += 1
                    if held and loads[0] >= 2: return rt.continue_()          # to the slow server: on its way for 30 s
                    return rt.fulfill(status=200, content_type='text/html; charset=utf-8', body=old)
                return rt.continue_()
            ctx.route('**/*', route)
            pg = ctx.new_page(); pg.set_default_timeout(8000)
            errs = []
            pg.on('pageerror', lambda e: errs.append(str(e)[:200]))
            pg.on('console', lambda m: said.append(m.text) if m.text.startswith('MX ') else None)
            pg.goto(base + 'manifest.webmanifest')
            pg.evaluate('(d) => sessionStorage.setItem("napkin_matrix_seed", d)', json.dumps(data))
            t0 = time.time()
            try:
                pg.goto(base + 'index.html?fake=1&fakekeep=1&room=' + code, wait_until='commit')
            except Exception as e:
                log('   (first navigation: %s)' % str(e).splitlines()[0][:120])
            if held:
                end = time.time() + 20
                while time.time() < end and not any(x.startswith('MX joined') for x in said): pg.wait_for_timeout(200)
                rd = next((x for x in said if x.startswith('MX ready')), '')
                jn = next((x for x in said if x.startswith('MX joined')), '')
                secs = float(rd.split()[2]) if rd else 0
                rel = json.loads(rd.split(' ', 3)[3]) if rd else None
                ok = loads[0] == 2 and rel and rel['reloading'] and rel['page'] == 'v37' and secs >= 3.5
                log(('  PASS ' if ok else '  FAIL ') + '%s: the reload is on its way; the app started by itself after %.1f s in the first page (%d page requests, %s)' % (name, secs, loads[0], rel))
                (passes.__setitem__(0, passes[0] + 1) if ok else fails.append(name + ': start'))
                ok = jn.startswith('MX joined %s ' % code) and ('room=' + code) in jn and not errs and not any(x.startswith('MX error') for x in said)
                log(('  PASS ' if ok else '  FAIL ') + '%s: signing in joins room %s from the link, Claude\'s model shows (%s; page errors %s)' % (name, code, jn or said[-1:] or 'nothing', errs[:2]))
                (passes.__setitem__(0, passes[0] + 1) if ok else fails.append(name + ': join'))
                ctx.close(); continue
            ready = wait_until(pg, 'typeof NAPKIN_DEBUG !== "undefined" && !document.getElementById("gBtn").disabled', 20)
            took = time.time() - t0
            pg.wait_for_timeout(1500)                                         # time for a second reload, if one ever came
            rel = pg.evaluate('NAPKIN_DEBUG.release ? NAPKIN_DEBUG.release() : null') if ready else None
            ok = loads[0] == 2 and rel and not rel['reloading']                # exactly one reload, never a loop (update_check.py checks the rest)
            log(('  PASS ' if ok else '  FAIL ') + '%s: one reload, then the app started (%d page loads, %.1f s, %s)' % (name, loads[0], took, rel))
            (passes.__setitem__(0, passes[0] + 1) if ok else fails.append(name + ': start'))
            try:
                pg.evaluate('(u) => { window.__napkinFakeGoogle = u; }', me)
                pg.tap('#gBtn')
                joined = wait_until(pg, 'window.__napkinRoom && window.__napkinRoom.code === %s && !document.getElementById("app").hidden' % json.dumps(code), 20)
                shows = joined and wait_until(pg, 'NAPKIN_DEBUG.parts() && NAPKIN_DEBUG.parts().rows.length === 3', 20)
                link = pg.evaluate('location.search')
            except Exception as e:
                joined = shows = False; link = str(e)[:120]
            ok = joined and shows and ('room=' + code) in link and not errs
            log(('  PASS ' if ok else '  FAIL ') + '%s: a finger on Sign in joins room %s from the link, Claude\'s model shows (joined %s, model %s, link %s, page errors %s)' % (name, code, joined, shows, link, errs[:2]))
            (passes.__setitem__(0, passes[0] + 1) if ok else fails.append(name + ': join'))
            ctx.close()
    finally:
        slow.shutdown(); slow.server_close()


PORT = free_port()
srv = None
if BASE:
    URL = BASE.rstrip('/') + '/'
else:
    srv = subprocess.Popen([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'serve.py'), str(PORT)], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1.2)
    URL = 'http://127.0.0.1:%d/' % PORT
try:
    with sync_playwright() as p:
        br = p.chromium.launch(headless=True, args=['--mute-audio', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        k = 0
        for pane in PANES:
            for screen in RUN_SCREENS:
                k += 1
                log('%d. %s pane, %s %dx%d' % (k, pane, screen, SCREENS[screen][0], SCREENS[screen][1]))
                r = Run(br, pane, screen)
                t0 = time.time()
                try:
                    r.go()
                except Exception as e:
                    r.check(False, 'stopped at step %s: %s' % (getattr(r, 'at', '-'), str(e).splitlines()[0][:300]))
                    try: r.shot('stopped')
                    except Exception: pass
                log('   (%.0f s)' % (time.time() - t0))
                r.ctx.close()
        if 'release' in arg('--extra', 'release').split(','): release_hold(br)
        br.close()
finally:
    if srv: srv.terminate()
log('real database requests stopped: %d' % len(LIVE_HITS))
if LIVE_HITS: fails.append('the page tried the real database')
log('%d PASS, %d FAIL' % (passes[0], len(fails)))
for f in fails: log('  FAILED: ' + f)
log('ALL PASSED' if not fails else 'SOME FAILED')
log('DONE')
sys.exit(1 if fails else 0)
