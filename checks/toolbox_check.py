"""Napkin Sketch - browser check of the toolbox, every 2D drafting tool and the 3 panels, served locally with the in-memory test database (?fake=1).
Every tool is picked in the page (S and All tools; press and hold on touch), used with a real mouse or real touch events, and taken back and
put back with Undo and Redo, at 1180 x 820 (mouse, touch) and 844 x 390 (mouse, touch).
Prints PASS/FAIL lines and DONE.   Run from the repo:  python checks/toolbox_check.py [--only desk|desktouch|phone|phonetouch] [--shots DIR]"""
import time, functools, http.server, json, os, re, sys, threading
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ONLY = sys.argv[sys.argv.index('--only') + 1] if '--only' in sys.argv else None
SHOTS = sys.argv[sys.argv.index('--shots') + 1] if '--shots' in sys.argv else None
passes, fails, LIVE = [0], [], []


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass


srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=ROOT))
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = 'http://127.0.0.1:%d/' % srv.server_address[1]

# (tool, tool options, things there first, moves: 'a>b' drag, 'a' tap (sketch px), then what must be true of the new state)
# S = the shapes now, B = before. k = kind letters in order drawn
L1 = {'k': 'l', 'p': [[80, 160], [280, 160]]}
V1 = {'k': 'l', 'p': [[160, 80], [160, 240]]}
V2 = {'k': 'l', 'p': [[240, 80], [240, 240]]}
R1 = {'k': 'r', 'p': [[100, 100], [260, 220]]}
C1 = {'k': 'c', 'p': [[180, 160], [240, 160]]}
near = 'const n=(a,b,t)=>Math.abs(a-b)<=(t||0.6), d=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]), last=S[S.length-1], N=NAPKIN;'
TOOLS = [
    ('shLine', {}, [], ['100,100>300,200'], "last.k=='l' && n(last.p[1][0],300) && n(last.p[1][1],200)"),
    ('shLine', {}, [], ['100,100', '300,200'], "last.k=='l' && n(last.p[1][0],300)"),
    ('shLine', {'len': 50}, [], ['100,100>300,100'], "n(d(last.p[0],last.p[1]),200,0.01)"),
    ('shRect', {}, [], ['100,100>260,220'], "last.k=='r' && n(last.p[1][1],220)"),
    ('shCircle', {'dia': 25.4}, [], ['180,160>240,160'], "last.k=='c' && n(d(last.p[0],last.p[1]),50.8,0.01)"),
    ('pline', {}, [], ['100,100', '200,100', '200,200', '300,200', '300,200'], "last.k=='P' && last.p.length==4 && !last.z"),
    ('pline', {}, [], ['100,100', '200,100', '200,200', '100,100'], "last.k=='P' && last.p.length==3 && last.z==1"),
    ('spline', {}, [], ['100,100', '160,200', '220,100', '300,200', 'Done'], "last.k=='s' && last.p.length==4"),
    ('cline', {}, [], ['200,80>200,240'], "last.k=='C' && last.f=='c'"),
    ('conline', {}, [], ['100,100>300,200'], "last.k=='x' && last.f=='h'"),
    ('arc3', {}, [], ['100,200>300,200', '200,100'], "last.k=='a' && n(N.arc3(last.p).r,100)"),
    ('arcC', {}, [], ['200,200', '300,200', '200,100'], "last.k=='a' && n(N.arc3(last.p).r,100) && n(Math.abs(N.arc3(last.p).sw),Math.PI/2,0.01)"),
    ('arcT', {}, [L1], ['280,160>340,220'], "last.k=='a' && n(N.arc3(last.p).r,60,0.1)"),
    ('circ2', {}, [], ['120,160>240,160'], "last.k=='c' && n(last.p[0][0],180)"),
    ('circ3', {}, [], ['100,160', '180,80', '260,160'], "last.k=='c' && n(last.p[0][0],180) && n(last.p[0][1],160)"),
    ('ellipse', {}, [], ['200,160>300,160', '200,220'], "last.k=='e' && n(N.slotR(last),60)"),
    ('rectC', {}, [], ['200,160>280,220'], "last.k=='r' && n(last.p[0][0],120) && n(last.p[0][1],100)"),
    ('rect3', {}, [], ['120,120>240,180', '200,240'], "last.k=='q'"),
    ('polygon', {'sides': 6, 'across': 40, 'flats': True}, [], ['200,160>300,160'], "last.k=='g' && last.n==6 && n(2*d(last.p[0],last.p[1])*Math.cos(Math.PI/6),160,0.1)"),
    ('slot', {}, [], ['120,160>280,160', '200,200'], "last.k=='o' && n(N.slotR(last),40)"),
    ('slot', {'slotW': 10}, [], ['120,160>280,160'], "last.k=='o' && n(N.slotR(last),20,0.01)"),
    ('point', {}, [], ['200,160'], "last.k=='p'"),
    ('leader', {}, [], ['120,220>200,140', 'text:Break edges'], "last.k=='n' && last.tx=='Break edges'"),
    ('notes', {}, [], ['120,100', 'text:NOTES:\n1. Deburr'], "last.k=='N' && last.tx.includes('Deburr')"),
    ('trim', {}, [L1, V1, V2], ['200,160'], "S.filter(s=>s.k=='l').length==4 && S.some(s=>n(s.p[1][0],160)&&n(s.p[0][0],80))"),
    ('trim', {}, [C1, {'k': 'l', 'p': [[180, 60], [180, 260]]}], ['240,160'], "S.some(s=>s.k=='a' && n(N.arc3(s.p).r,60,0.01))"),
    ('trim', {}, [R1], ['180,100'], "S.length==1 && S[0].k=='P' && S[0].p.length==4"),
    ('trim', {}, [V1, V2], ['120,200>300,200'], "S.length==0"),
    ('extend', {}, [{'k': 'l', 'p': [[80, 160], [200, 160]]}, V2], ['196,160'], "S.some(s=>n(s.p[1][0],240,0.01))"),
    ('brk', {}, [L1], ['200,160'], "S.length==2"),
    ('join', {}, [{'k': 'l', 'p': [[80, 160], [180, 160]]}, {'k': 'l', 'p': [[180, 160], [280, 160]]}], ['120,160', '240,160'], "S.length==1 && n(d(S[0].p[0],S[0].p[1]),200)"),
    ('explode', {}, [R1], ['100,160'], "S.length==4 && S.every(s=>s.k=='l')"),
    ('fillet', {'fillet': 5}, [R1], ['260,100'], "S.some(s=>s.k=='a' && n(N.arc3(s.p).r,20,0.01))"),
    ('fillet', {'fillet': 5}, [{'k': 'l', 'p': [[80, 200], [200, 200]]}, V2], ['140,200', '240,120'], "S.length==3 && S.some(s=>s.k=='a' && n(N.arc3(s.p).r,20,0.01))"),
    ('chamfer', {'cham': 5}, [R1], ['260,100'], "S.length==1 && S[0].k=='P' && S[0].p.length==5 && S[0].z"),
    ('offset', {'offset': 5}, [R1], ['100,160', '60,160'], "S.length==2 && n(S[1].p[0][0],80,0.01)"),
    ('offset', {'offset': 5}, [L1], ['180,160>180,220'], "S.length==2 && n(S[1].p[0][1],180,0.01)"),
    ('mirror', {}, [{'k': 'l', 'p': [[80, 100], [160, 200]]}, {'k': 'C', 'p': [[200, 80], [200, 240]], 'f': 'c'}], ['120,150', '200,220'], "S.length==3 && S.some(s=>s.k=='l' && n(s.p[0][0],320,0.01) && n(s.p[1][0],240,0.01))"),
    ('copy', {}, [C1], ['240,160>300,160'], "S.length==2 && n(d(S[0].p[0],S[1].p[0]),60)"),
    ('rotate', {'angle': 90}, [L1], ['200,160', '80,160'], "S.length==1 && n(S[0].p[1][0],80,0.01) && n(S[0].p[1][1],-40,0.01)"),
    ('rotate', {}, [L1], ['200,160', '80,160', '280,160>200,280'], "S.length==1 && Math.abs(S[0].p[1][1]-160)>20 && n(d(S[0].p[0],S[0].p[1]),200,0.05)"),
    ('scale', {'factor': 0.5}, [L1], ['200,160', '80,160'], "n(d(S[0].p[0],S[0].p[1]),100,0.01)"),
    ('patL', {'count': 4}, [{'k': 'c', 'p': [[100, 160], [110, 160]]}], ['110,160>170,160'], "S.length==4 && n(S[3].p[0][0],310)"),
    ('patC', {'count': 6, 'total': 360}, [{'k': 'c', 'p': [[260, 160], [270, 160]]}, {'k': 'p', 'p': [[200, 160]]}], ['270,160', '200,160'], "S.length==7 && S.filter(s=>s.k=='c').every(s=>n(d(s.p[0],[200,160]),60,0.01))"),
    ('grab', {}, [{'k': 'l', 'p': [[80, 160], [200, 160]]}, V2], ['200,160>238,82'], "S.some(s=>n(s.p[1][0],240,0.01)&&n(s.p[1][1],80,0.01)&&n(s.p[0][0],80))"),
    ('grab', {}, [{'k': 'l', 'p': [[80, 100], [200, 160]]}, {'k': 'l', 'p': [[200, 160], [300, 100]]}], ['200,160>200,220'], "S.every(s=>s.p.some(q=>n(q[0],200)&&n(q[1],220)))"),
    # N-94: the middle dot of a line pushes it across (one axis), the joined line stretches; a rectangle side; a center dot
    ('grab', {}, [{'k': 'l', 'p': [[80, 160], [240, 160]]}, {'k': 'l', 'p': [[240, 160], [240, 260]]}], ['160,160>178,100'], "S.some(s=>s.k=='l'&&n(s.p[0][1],100)&&n(s.p[1][1],100)&&n(s.p[0][0],80)&&n(s.p[1][0],240)) && S.some(s=>n(s.p[0][0],240)&&n(s.p[1][0],240)&&n(Math.min(s.p[0][1],s.p[1][1]),100)&&n(Math.max(s.p[0][1],s.p[1][1]),260))"),
    ('grab', {}, [R1], ['260,160>300,172'], "S.length==1&&S[0].k=='r'&&n(Math.max(S[0].p[0][0],S[0].p[1][0]),300)&&n(Math.min(S[0].p[0][0],S[0].p[1][0]),100)&&n(Math.abs(S[0].p[1][1]-S[0].p[0][1]),120)"),
    ('grab', {}, [R1, {'k': 'l', 'p': [[260, 220], [320, 280]]}], ['180,160>220,200'], "S.some(s=>s.k=='r'&&n(Math.min(s.p[0][0],s.p[1][0]),140)) && S.some(s=>s.k=='l'&&s.p.some(q=>n(q[0],300)&&n(q[1],260))&&s.p.some(q=>n(q[0],320)&&n(q[1],280)))"),
    ('grab', {}, [R1], ['180,160>220,200'], "S.length==1&&S[0].k=='r'&&n(Math.min(S[0].p[0][0],S[0].p[1][0]),140)&&n(Math.min(S[0].p[0][1],S[0].p[1][1]),140)&&n(Math.abs(S[0].p[1][0]-S[0].p[0][0]),160)"),
    ('select', {}, [L1, C1], ['60,60>320,260', '200,160>220,200'], "S.length==2 && n(S[0].p[0][1],200) && n(S[1].p[0][1],200)"),
    ('del', {}, [L1, C1], ['100,160'], "S.length==1 && S[0].k=='c'"),
    ('rel', {'rel': 'h'}, [{'k': 'l', 'p': [[80, 160], [280, 190]]}], ['180,175'], "S.some(s=>s.k=='R'&&s.r=='h') && n(S.find(s=>s.k=='l').p[0][1],S.find(s=>s.k=='l').p[1][1],0.01)"),
    ('rel', {'rel': 'g'}, [L1, {'k': 'c', 'p': [[180, 220], [200, 220]]}], ['100,160', '200,220'], "S.some(s=>s.k=='R') && n(S.find(s=>s.k=='c').p[0][1],180,0.01)"),
    ('erase', {}, [L1], ['200,160'], "S.length==0 && ST.length==2"),
    ('dimRad', {}, [C1], ['240,160', 'key:OK'], "DM.length==1 && DM[0].k=='r'"),
    ('dimAng', {}, [{'k': 'l', 'p': [[80, 200], [280, 200]]}, {'k': 'l', 'p': [[80, 200], [200, 80]]}], ['200,200', '140,140', 'key:OK'], "DM.length==1 && DM[0].k=='g' && DM[0].text.startsWith('45')"),
    ('hole', {}, [], ['200,160'], "HO.length==1"),
    ('black', {}, [], ['100,100>200,180'], "ST.length==1"),
    ('move', {}, [R1], ['100,160>140,160'], "n(S[0].p[0][0],140,1)"),
]
STATE = '''() => { const D = NAPKIN_DEBUG, r = D.room(); return JSON.stringify([r.shapeList(), r.strokeList(), r.dimList(), r.holeList(), r.labelList()]); }'''


class Dev:
    def __init__(self, p, br, name, w, h, touch):
        self.name, self.touch, self.w, self.h, self.problems = name, touch, w, h, []; self.moved = 0
        self.ctx = br.new_context(viewport={'width': w, 'height': h}, has_touch=touch)
        self.ctx.add_init_script("try { if (window.SpeechSynthesis) SpeechSynthesis.prototype.speak = function (u) { setTimeout(() => { u.onend && u.onend(); }, 5); }; } catch (e) {}")   # silent: nothing may speak through the PC speakers
        self.ctx.route(re.compile(r'firebaseio\.com|firebasedatabase\.app|gstatic\.com'), lambda r: (LIVE.append(r.request.url[:80]), r.abort()))
        self.open()

    def open(self):
        g = self.g = self.ctx.new_page(); self.cdp = self.ctx.new_cdp_session(g)
        g.set_default_timeout(6000); g.on('pageerror', lambda e: self.problems.append('PAGEERROR ' + str(e)[:300]))
        g.on('console', lambda m: self.problems.append('console.%s %s' % (m.type, m.text[:200])) if m.type in ('error', 'warning') and 'GPU stall' not in m.text and 'GL Driver' not in m.text else None)
        g.goto(BASE + '?fake=1'); g.wait_for_function('!document.getElementById("gBtn").disabled'); g.click('#gBtn'); g.wait_for_selector('#newBtn', state='visible'); g.click('#newBtn'); g.wait_for_function('window.NAPKIN_DEBUG && NAPKIN_DEBUG.room()')
        g.wait_for_timeout(200)

    def check(self, ok, msg):
        print(('  PASS ' if ok else '  FAIL ') + self.name + ': ' + msg, flush=True)
        if ok: passes[0] += 1
        else: fails.append(self.name + ': ' + msg)
        return ok

    def ev(self, js, *a): return self.g.evaluate(js, *a)
    def at(self, x, y): s = self.ev('NAPKIN_DEBUG.toScreen(%f, %f)' % (x, y)); return s['x'], s['y']

    def finger(self, kind, pts): self.cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [{'x': x, 'y': y, 'id': i} for i, (x, y) in enumerate(pts)]})

    def press(self, x, y, x2=None, y2=None, hold=0, steps=6):
        if self.touch:
            self.finger('touchStart', [(x, y)])
            if hold: self.g.wait_for_timeout(hold)
            if x2 is not None:
                for i in range(1, steps + 1): self.finger('touchMove', [(x + (x2 - x) * i / steps, y + (y2 - y) * i / steps)])
            if x2 is not None: self.g.wait_for_timeout(60)   # the finger stops before it lifts
            self.finger('touchEnd', [])
            if x2 is not None: self.moved = time.time()   # a browser swallows a tap that lands while a drag still glides
        else:
            m = self.g.mouse; m.move(x, y); m.down()
            if hold: self.g.wait_for_timeout(hold)
            if x2 is not None: m.move(x2, y2, steps=steps)
            m.up()

    def tap_el(self, sel):
        b = self.g.locator(sel).first; b.scroll_into_view_if_needed(); r = b.bounding_box()
        if self.touch:
            self.g.wait_for_timeout(max(0, 1000 - 1000 * (time.time() - self.moved)))
            self.g.touchscreen.tap(r['x'] + r['width'] / 2, r['y'] + r['height'] / 2)
        else: self.g.mouse.click(r['x'] + r['width'] / 2, r['y'] + r['height'] / 2)

    def box(self, x=None, y=160):   # the toolbox at the pointer: S with a mouse, press and hold with a finger
        if x is None: x = 560 if self.h > 460 and self.ev('NAPKIN_DEBUG.view().s') == 1 else 200
        X, Y = self.at(x, y)
        if self.touch: self.press(X, Y, hold=700)
        else: self.g.mouse.move(X, Y); self.g.keyboard.press('s')
        return X, Y

    def pick(self, tool):
        if self.ev('document.querySelector("#sbox").hidden'): self.box(330, 205)   # on empty paper: a hold on a thing picks that thing too
        self.tap_el('#sAll'); self.tap_el('#sbox [data-t="%s"]' % tool)

    def shot(self, n):
        if SHOTS: os.makedirs(SHOTS, exist_ok=True); self.g.screenshot(path=os.path.join(SHOTS, self.name + '_' + n + '.png'))


def cond(js): return '() => { const D = NAPKIN_DEBUG, r = D.room(), S = r.shapeList(), ST = r.strokeList(), DM = D.dims(), HO = r.holeList(); ' + near + ' try { return !!(' + js + '); } catch (e) { return false; } }'


def tools(d):
    ev = d.ev; ev("NAPKIN_DEBUG.tb().setLayout('mm', true)")
    # room for the drawing: the toolbox folded, the windows folded to tabs at the bottom right
    if not ev('document.getElementById("tbx").hidden'): d.tap_el('#tbxMin')
    for k in ('left', 'right', 'chatpane'):
        if ev('(k => { const e = document.getElementById(k); return e.classList.contains("win") && e.style.display !== "none"; })("%s")' % k): d.tap_el('#%s .pipmin' % k)
    ev("(() => { const l = NAPKIN_DEBUG.layout(); ['3d','chat'].forEach((k, i) => { l.win[k].e = 'r'; l.win[k].at = 0.7 + 0.3 * i; }); })()"); d.g.set_viewport_size({'width': d.w, 'height': d.h - 1}); d.g.wait_for_timeout(60); d.g.set_viewport_size({'width': d.w, 'height': d.h}); d.g.wait_for_timeout(80)
    if d.h < 460: ev("NAPKIN_DEBUG.setView && NAPKIN_DEBUG.setView(0.95, 60, 10)")
    else: ev("NAPKIN_DEBUG.setView(1.6, 40, 40)")
    for tool, opt, first, moves, want in TOOLS:
        if TOOL and tool not in TOOL.split(','): continue
        ev("NAPKIN_DEBUG.room().clear('s')"); ev("o => { Object.assign(NAPKIN_DEBUG.opts(), {len:'',w:'',h:'',dia:'',rad:'',across:'',slotW:'',space:'',angle:'',factor:'',flats:false}, o); }", opt)
        if first: ev("L => NAPKIN_DEBUG.room().group('setup', () => L.forEach(s => NAPKIN_DEBUG.room().addShape(s)))", first)
        s0 = ev(STATE); d.pick(tool); lit = ev('NAPKIN_DEBUG.tool()')
        if tool == 'hole': d.g.wait_for_timeout(30)
        n0 = ev("NAPKIN_DEBUG.room().steps()")
        for m in moves:
            if m == 'Done':
                if d.touch: d.tap_el('#oDone')
                else: d.g.keyboard.press('Enter')
            elif m.startswith('text:'): d.g.fill('#sheetText', m[5:]); d.tap_el('#sheetOk')
            elif m == 'key:OK': d.tap_el('#kok')
            elif '>' in m: a, b = [tuple(map(float, q.split(','))) for q in m.split('>')]; d.press(*d.at(*a), *d.at(*b))
            else: d.press(*d.at(*map(float, m.split(','))))
        ok = ev(cond(want)); s1 = ev(STATE); steps = ev("NAPKIN_DEBUG.room().steps()") - n0
        for _ in range(steps): ev("document.getElementById('undo').click()")
        back = ev(STATE) == s0
        for _ in range(steps): ev("document.getElementById('redo').click()")
        fw = ev(STATE) == s1
        d.check(lit == tool and ok and steps > 0 and back and fw, '%s %s%s: works; %d step%s, Undo exact, Redo exact%s' % (tool, ' '.join(moves).replace('\n', ' / '), ' ' + json.dumps(opt) if opt else '', steps, '' if steps == 1 else 's', '' if ok and back and fw and lit == tool else ' [lit=%s ok=%s back=%s fw=%s] %s' % (lit, ok, back, fw, s1[:500])))
        if d.name == 'desk' and tool in ('fillet', 'patC', 'mirror'): d.shot('tool_' + tool)
    d.g.keyboard.press('Escape'); d.g.keyboard.press('Escape')


def ui(d):
    g, ev = d.g, d.ev
    d.shot('1_start')
    # the box at the pointer
    BX = 560 if d.h > 460 else 240; X, Y = d.box(BX, 160); bx = g.locator('#sbox').bounding_box()
    d.check(bool(bx) and bx['x'] >= 0 and bx['y'] >= 0 and bx['x'] + bx['width'] <= d.w and bx['y'] + bx['height'] <= d.h + 1 and bx['x'] <= X <= bx['x'] + bx['width'] and bx['y'] <= Y <= bx['y'] + bx['height'], 'the toolbox opens at the %s, all on screen' % ('finger (press and hold)' if d.touch else 'pointer (S)'))
    d.check(ev('NAPKIN_DEBUG.room().strokeList().length') == 0, 'opening it leaves no ink'); d.shot('2_box')
    d.tap_el('#sbox [data-t="shCircle"]'); d.check(g.is_hidden('#sbox') and ev('NAPKIN_DEBUG.tool()') == 'shCircle', 'a tap on a tool picks it and closes the box')
    d.box(); d.tap_el('#sAll'); n = ev("document.querySelectorAll('#sbox [data-t]').length"); d.check(n >= 44, 'All tools: %d tools' % n); d.shot('3_all_tools')
    P = d.at(5, 5); d.press(d.w - 3, d.h - 3); d.check(g.is_hidden('#sbox') and ev('NAPKIN_DEBUG.room().shapeList().length') == 0, 'a tap beside it only closes it')
    # the editor
    d.box(); d.tap_el('#sEdit'); ids = lambda: ev("[...document.querySelectorAll('#eMine [data-t]')].map(b => b.dataset.t)"); a = ids()
    d.tap_el('[data-add="slot"]'); b = ids(); d.check(b == a + ['slot'], 'edit: Slot added at the end'); d.tap_el('#eLeft'); d.check(ids()[-2] == 'slot', 'edit: one step earlier'); d.shot('4_editor')
    d.tap_el('#eMine [data-t="hole"]'); d.tap_el('#eRemove'); d.check('hole' not in ids(), 'edit: Hole removed')
    r0, r1 = g.locator('#eMine [data-t="slot"]').bounding_box(), g.locator('#eMine [data-t="black"]').bounding_box(); g.locator('#eMine').scroll_into_view_if_needed(); r0, r1 = g.locator('#eMine [data-t="slot"]').bounding_box(), g.locator('#eMine [data-t="black"]').bounding_box()
    d.press(r0['x'] + 15, r0['y'] + 15, r1['x'] + 10, r1['y'] + 15); d.check(ids()[0] == 'slot', 'edit: dragged to the front'); d.tap_el('#sheetClose')
    d.check(ev("document.querySelector('#pens [data-t]').dataset.t") == 'slot' and not ev("!!document.getElementById('hole')"), 'the dock shows the same tools, in that order')
    # layouts
    d.box(); d.tap_el('#sEdit'); d.tap_el('[data-lay="in"]'); d.check(ev('NAPKIN_DEBUG.unit()') == 'in' and 'hole' in ids(), 'Mechanical (in): inches, its own tools'); d.tap_el('[data-lay="ft"]'); d.check(ev('NAPKIN_DEBUG.unit()') == 'in' and 'pline' in ids(), 'Room (ft)'); d.tap_el('[data-lay="my"]'); d.check(ev('NAPKIN_DEBUG.unit()') == 'in', 'My layout leaves the unit alone'); d.tap_el('[data-lay="mm"]'); d.check(ev('NAPKIN_DEBUG.unit()') == 'mm' and ids()[0] == 'slot', 'Mechanical (mm): mm, and my changes are still there')
    d.tap_el('#eReset'); d.check(ids() == a, 'Reset: the preset again'); d.tap_el('#sheetClose')
    # float, dock, fold
    e = lambda: ev('NAPKIN_DEBUG.tb().dock().tbx')
    def grip(tx, ty, s='#tbxGrip'):
        r = g.locator(s).bounding_box(); d.press(r['x'] + r['width'] / 2, r['y'] + r['height'] / 2, tx, ty, steps=8); g.wait_for_timeout(60)
    L = g.locator('#left').bounding_box(); cx, cy = L['x'] + L['width'] / 2, L['y'] + L['height'] / 2
    grip(L['x'] + 4, cy); tb = g.locator('#tbx').bounding_box(); d.check(e()['e'] == 'l' and tb['x'] <= L['x'] + 1, 'the toolbox docks left'); d.shot('5_dock_left')
    grip(cx, L['y'] + 3); tb = g.locator('#tbx').bounding_box(); d.check(e()['e'] == 't' and tb['width'] > tb['height'], 'docks along the top, as a strip'); d.shot('6_dock_top')
    grip(cx, L['y'] + L['height'] - 3); d.check(e()['e'] == 'b', 'docks along the bottom')
    grip(cx - 40, cy - 60 if d.h > 460 else cy - 75); d.check(e()['e'] == '', 'floats'); d.shot('7_float')
    tb = g.locator('#tbx').bounding_box(); d.check(tb['x'] >= L['x'] - 1 and tb['y'] >= L['y'] - 1 and tb['y'] + tb['height'] <= L['y'] + L['height'] + 1, 'floating, it stays inside the sketch')
    d.tap_el('#tbxMin'); d.check(g.is_hidden('#tbx') and g.is_visible('#tbxMini'), 'folds to one button'); d.shot('8_folded'); d.tap_el('#tbxMini'); d.check(g.is_visible('#tbx'), 'one tap opens it again')
    grip(L['x'] + L['width'] - 3, L['y'] + 30); d.check(e()['e'] == 'r', 'docks right')
    # tool options
    d.box(); d.tap_el('#sbox [data-t="shLine"]')
    if g.is_hidden('#topt'): d.tap_el('#toptMini')
    d.tap_el('#toptGen .ink[data-c="b"]'); d.tap_el('#toptGen [data-f="p"]'); d.shot('9_options')
    d.tap_el('#toptMin') if d.h < 460 else None; X0 = 420 if d.h > 460 else 80
    d.press(*d.at(X0, 160), *d.at(X0 + 120, 200)); s = ev('NAPKIN_DEBUG.room().shapeList().pop()'); d.check(s and s['c'] == 'b' and s['f'] == 'p', 'a blue phantom line: color and line font from Tool options')
    if g.is_hidden('#topt'): d.tap_el('#toptMini')
    o = lambda: ev('NAPKIN_DEBUG.tb().dock().opt.e'); grip(L['x'] + 3, cy + 20, '#toptGrip'); d.check(o() == 'l', 'Tool options docks left'); d.shot('10_options_left'); grip(cx, L['y'] + L['height'] - 3, '#toptGrip'); d.check(o() == 'b', 'and back to the bottom')
    ev("NAPKIN_DEBUG.opts().font = ''; NAPKIN_DEBUG.tb().refresh()"); d.tap_el('#toptGen .ink[data-c="k"]'); d.tap_el('#toptGen [data-f=""]')
    # Clear needs a hold
    if d.h < 460 and g.is_visible('#topt'): d.tap_el('#toptMin')
    d.tap_el('#clearHold'); d.check(ev('NAPKIN_DEBUG.room().shapeList().length') == 1, 'a tap on Clear does nothing'); r = g.locator('#clearHold').bounding_box(); d.press(r['x'] + 20, r['y'] + 15, hold=1100); d.check(ev('NAPKIN_DEBUG.room().shapeList().length') == 0, 'holding it clears'); d.tap_el('#undo'); d.check(ev('NAPKIN_DEBUG.room().shapeList().length') == 1, 'one Undo brings it all back')
    # layers
    d.box(); d.tap_el('#sAll'); d.tap_el('#sbox [data-t="layers"]'); d.tap_el('#layerAdd'); d.check(ev('NAPKIN_DEBUG.curLayer()') == 1, 'a new layer, in use'); d.tap_el('#sheetClose'); d.box(); d.tap_el('#sbox [data-t="shLine"]'); d.press(*d.at(X0, 200), *d.at(X0 + 120, 240)); d.check(ev('NAPKIN_DEBUG.room().shapeList().filter(s => s.k == "l").pop().L') == 1, 'a line lands on it')
    ev("NAPKIN_DEBUG.tb().layerSheet()"); d.tap_el('[data-l="0"] .luse'); d.tap_el('[data-l="1"] .lcol'); d.tap_el('[data-l="1"] .leye'); d.shot('11_layers'); d.check(ev('NAPKIN_DEBUG.shapes().length') == 1 and ev('NAPKIN_DEBUG.pay().length') == 1, 'hidden: not shown, not sent to the PC'); d.tap_el('[data-l="1"] .leye'); d.tap_el('[data-l="1"] .llock'); d.tap_el('#sheetClose'); d.pick('del'); d.press(*d.at(X0 + 60, 220)); d.check(ev('NAPKIN_DEBUG.shapes().length') == 2, 'locked: it cannot be deleted'); g.keyboard.press('Escape')
    # history
    n = ev('NAPKIN_DEBUG.room().shapeList().length'); g.click('#moreBtn'); g.click('#clear'); g.click('#cyes'); g.wait_for_timeout(250); d.check(ev('NAPKIN_DEBUG.shapes().length') == 0, 'Clear from the menu'); ev('NAPKIN_DEBUG.tb().histSheet()'); g.wait_for_selector('#sheetBody [data-h="1"]'); g.wait_for_timeout(150); d.shot('12_history'); d.tap_el('#sheetBody [data-h="1"]'); g.wait_for_timeout(300); d.check(ev('NAPKIN_DEBUG.room().shapeList().length') == n, 'History: Restore puts the sketch back'); d.tap_el('#sheetClose')
    # snaps
    ev('NAPKIN_DEBUG.tb().snapSheet()'); d.shot('13_snaps'); d.tap_el('[data-snap="ortho"] input'); d.tap_el('#sheetClose'); d.box(); d.tap_el('#sbox [data-t="shLine"]'); d.press(*d.at(X0, 80), *d.at(X0 + 100, 100)); s = ev('NAPKIN_DEBUG.room().shapeList().pop()'); d.check(abs(s['p'][0][1] - s['p'][1][1]) < 0.01, 'Ortho: the line is dead level'); ev("NAPKIN_DEBUG.opts().snaps.ortho = false")


def panels(d):
    g, ev = d.g, d.ev; st = lambda: ev('NAPKIN_DEBUG.stage()'); vis = lambda s: ev('(s => { const e = document.querySelector(s); return !!(e && e.offsetWidth); })("%s")' % s)
    d.check(st() == '2d' and g.is_visible('#stagebar'), '3 panels: the sketch fills the page, the control shows'); d.tap_el('#stageNext'); d.check(st() == 'chat' and g.is_visible('#cin'), 'next: Chat, ready to type'); d.shot('20_stage_chat'); d.tap_el('#stageNext'); d.check(st() == '3d', 'next: 3D'); d.shot('21_stage_3d'); d.tap_el('#stagebar [data-st="2d"]'); d.check(st() == '2d', 'a tap on 2D goes straight there')
    r = g.locator('#stagebar').bounding_box(); y = r['y'] + r['height'] / 2; d.press(r['x'] + r['width'] - 60, y, r['x'] + 40, y); d.check(st() == 'chat', 'a swipe on the control goes on'); d.press(r['x'] + 40, y, r['x'] + r['width'] - 60, y); d.check(st() == '2d', 'and back')
    if not d.touch: g.keyboard.press('Escape'); g.keyboard.press('q'); d.check(st() == 'chat', 'Q goes on too'); g.keyboard.press('Shift+Q'); d.check(st() == '2d', 'Shift Q goes back')
    for k, el in (('3d', '#right'), ('chat', '#chatpane')):
        if not vis(el): d.tap_el('#tab_' + k)
        d.check(vis(el), k + ': the window is open'); b = g.locator(el + ' .pipgrip').bounding_box(); M = g.locator('#main').bounding_box()
        d.press(b['x'] + 20, b['y'] + 12, M['x'] + M['width'] / 2, M['y'] + M['height'] - 40); w = g.locator(el).bounding_box(); d.check(abs(w['y'] + w['height'] - M['y'] - M['height']) < 2, k + ': dragged down, it snaps to the bottom edge')
        z = g.locator(el + ' .pipsize').bounding_box(); d.press(z['x'] + 10, z['y'] + 10, z['x'] - 30, z['y'] - 20); w2 = g.locator(el).bounding_box(); d.check(w2['width'] > w['width'] + 10, k + ': its corner makes it bigger')
        if k == 'chat': d.tap_el('#cin'); g.wait_for_timeout(120); g.keyboard.type('hello'); d.check(g.input_value('#cin') == 'hello', 'typing in the chat window'); g.fill('#cin', ''); ev('document.activeElement.blur()')
        if k == '3d': d.shot('22_windows')
        d.tap_el(el + ' .pipmin'); d.check(not vis(el) and g.is_visible('#tab_' + k), k + ': folds to a tab')
    t = g.locator('#tab_chat').bounding_box(); M = g.locator('#main').bounding_box(); d.press(t['x'] + 10, t['y'] + 10, M['x'] + M['width'] * 0.4, M['y'] + M['height'] - 5); t = g.locator('#tab_chat').bounding_box(); d.check(abs(t['y'] + t['height'] - M['y'] - M['height']) < 2 and g.is_visible('#tab_chat'), 'a tab slides to another edge'); d.shot('23_tabs')
    d.tap_el('#tab_3d'); d.tap_el('#right .pipbig'); d.check(st() == '3d', 'the window button fills the page with it'); lay = ev('localStorage.getItem("napkin_layout")'); d.check('"stage":"3d"' in lay and '"chat"' in lay, 'remembered on this device')
    g.click('#viewBtn'); g.click('#three'); d.check(ev('NAPKIN_DEBUG.stage()') is None and g.is_visible('#divider') and vis('#left') and vis('#right'), 'View: Split view is still there'); d.shot('24_split'); g.click('#viewBtn'); g.click('#three'); d.check(st() == '3d', 'and 3 panels again'); d.tap_el('#stagebar [data-st="2d"]')


def optkeys(d):
    g, ev = d.g, d.ev; ev("NAPKIN_DEBUG.tb().setLayout('mm', true)"); ev("NAPKIN_DEBUG.opts().fillet = ''")
    d.pick('fillet'); i = '#toptGen input[data-o="fillet"]'
    if not ev('document.getElementById("topt").hidden === false'): ev('NAPKIN_DEBUG.tb().options(true)')
    d.check(ev('document.querySelector(\'%s\').inputMode' % i) == 'none', 'option numbers never ask for the device keyboard (inputmode none)')
    if d.touch:
        d.tap_el(i); g.wait_for_timeout(150); d.shot('opt_keypad')
        r = ev("(() => { const b = document.querySelector('#kpad [data-k=\"5\"]').getBoundingClientRect(), e = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return !!(e && e.closest('#keys')); })()")
        d.check(r, 'the keypad is on top (not under the Tools window)')
        d.check(g.is_visible('#keys') and g.is_visible('#kok') and ev('document.activeElement.tagName') != 'INPUT', 'a finger on Fillet radius opens Napkin\'s keypad, not the device keyboard')
        for k in ('2', '.', '5'): d.tap_el('#kpad [data-k="%s"]' % k)
        d.check(abs((ev('NAPKIN_DEBUG.opts().fillet') or 0) - 2.5) < 1e-6 and g.input_value(i) == '2.5', 'each key sets the radius at once (2.5 mm) [%r %r %r]' % (ev('NAPKIN_DEBUG.opts().fillet'), g.input_value(i), ev("document.getElementById('kshow').textContent")))
        d.tap_el('#kok'); d.check(g.is_hidden('#keys') and abs(ev('NAPKIN_DEBUG.opts().fillet') - 2.5) < 1e-6, 'OK keeps it and closes the keypad')
        d.tap_el(i); d.tap_el('#kpad [data-k="9"]'); d.check(abs(ev('NAPKIN_DEBUG.opts().fillet') - 2.59) < 1e-6, 'it opens with the value there, and adds to it [%r %r %r]' % (ev('NAPKIN_DEBUG.opts().fillet'), g.is_visible('#keys'), ev("document.getElementById('kshow').textContent"))); ev("document.querySelector('#keys [data-k=\"close\"]').click()")
        d.check(abs(ev('NAPKIN_DEBUG.opts().fillet') - 2.5) < 1e-6 and g.is_hidden('#keys'), 'Close puts back what was there')
        d.tap_el(i); d.tap_el('#kpad [data-k="7"]'); ev("document.getElementById('unit').click()"); g.wait_for_timeout(100)
        d.check(g.is_hidden('#keys') and abs(ev('NAPKIN_DEBUG.opts().fillet') - 2.57) < 1e-6, 'changing the unit while typing closes the keypad and keeps what was typed (2.57 mm)')
        ev('NAPKIN_DEBUG.tb().options(true)'); g.wait_for_timeout(100)
        d.check(ev("document.querySelector('#toptGen label.onum').textContent").strip().endswith('in'), 'the in | mm toggle switches the box to inches')
        d.tap_el(i); d.check('(in)' in ev("document.getElementById('khint').textContent"), 'the keypad says the unit')
        for _ in range(8): ev("[...document.querySelectorAll('#kpad button')].find(b => b.dataset.k === '\\u232b').click()")
        d.tap_el('#kpad [data-k="1"]'); d.tap_el('#kok')
        d.check(abs(ev('NAPKIN_DEBUG.opts().fillet') - 25.4) < 1e-6, 'in inches: 1 on the keypad = 1 in (25.4 mm kept)')
        ev("document.getElementById('unit').click()")
    else:
        b = g.locator(i).bounding_box(); g.mouse.click(b['x'] + 8, b['y'] + b['height'] / 2); g.keyboard.press('Control+A'); g.keyboard.type('3')
        d.check(abs(ev('NAPKIN_DEBUG.opts().fillet') - 3) < 1e-6 and g.is_hidden('#keys'), 'with a mouse the box takes typing as before (no keypad)')
    ev("document.activeElement && document.activeElement.blur && document.activeElement.blur()"); g.keyboard.press('Escape')


PART = sys.argv[sys.argv.index('--part') + 1] if '--part' in sys.argv else ''; TOOL = sys.argv[sys.argv.index('--tools') + 1] if '--tools' in sys.argv else ''
with sync_playwright() as p:
    br = p.chromium.launch(args=['--mute-audio'])
    for name, w, h, touch in (('desk', 1180, 820, False), ('desktouch', 1180, 820, True), ('phone', 844, 390, False), ('phonetouch', 844, 390, True)):
        if ONLY and ONLY != name: continue
        for part in (ui, panels, tools, optkeys):
            if PART and PART != part.__name__: continue
            d = Dev(p, br, name, w, h, touch)
            try: part(d)
            except Exception as e: d.check(False, part.__name__ + ' stopped at line %d: ' % e.__traceback__.tb_next.tb_lineno + str(e)[:160]); d.shot('error_' + part.__name__)
            d.check(not d.problems, part.__name__ + ': no page errors, no console errors ' + '; '.join(d.problems[:3])); d.ctx.close()
    br.close()
print('live database requests:', len(LIVE)); print('%d PASS, %d FAIL' % (passes[0], len(fails)))
for f in fails: print('  FAILED ' + f[:300])
print('ALL PASSED' if not fails and not LIVE else 'FAILED %d' % len(fails)); print('DONE'); sys.exit(1 if fails or LIVE else 0)
