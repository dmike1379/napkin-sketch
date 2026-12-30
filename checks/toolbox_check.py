"""Napkin Sketch - browser check of the toolbox, every 2D drafting tool and the 3 panels, served locally with the in-memory test database (?fake=1).
Every tool is picked in the page (S and All tools; press and hold on touch), used with a real mouse or real touch events, and taken back and
put back with Undo and Redo, at 1180 x 820 (mouse, touch) and 844 x 390 (mouse, touch).
Also: Move (N-97: inside a shape, a wider reach for a finger, the dots move one point; N-100: the turn handle, 15 degree steps, one Undo),
the + that puts a tool on your toolbox and Done after a drag in the editor (N-98), and the floating Layers window (N-99).
Prints PASS/FAIL lines and DONE.   Run from the repo:  python checks/toolbox_check.py [--only desk|desktouch|phone|phonetouch] [--part ui|panels|tools|optkeys|moves|boxes] [--shots DIR]"""
import time, functools, http.server, json, math, os, re, sys, threading
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ONLY = sys.argv[sys.argv.index('--only') + 1] if '--only' in sys.argv else None
SHOTS = sys.argv[sys.argv.index('--shots') + 1] if '--shots' in sys.argv else None
passes, fails, LIVE = [0], [], []


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass


http.server.ThreadingHTTPServer.request_queue_size = 128   # see checks/serve.py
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
        g.evaluate("NAPKIN_DEBUG.paneLayout({one: '2d'})")   # the tools draw on the whole page, as before N-107 (the panes have checks/panes_check.py)
        g.wait_for_timeout(200)

    def menu2d(self, item):
        """An item of the 2D menu (N-107: under the 2D pane's name)"""
        if self.ev('document.getElementById("menu2d").hidden'): self.tap_el('#left > .pipbar .pname')
        self.tap_el(item)

    def hold_clear(self):
        """Clear sketch in the 2D menu: press and hold until it fills (no question; Undo brings it back)"""
        if self.ev('document.getElementById("menu2d").hidden'): self.tap_el('#left > .pipbar .pname')
        r = self.g.locator('#clear').bounding_box(); self.press(r['x'] + 20, r['y'] + 12, hold=1100); self.g.wait_for_timeout(250)

    def check(self, ok, msg):
        print(('  PASS ' if ok else '  FAIL ') + self.name + ': ' + msg, flush=True)
        if ok: passes[0] += 1
        else: fails.append(self.name + ': ' + msg)
        return ok

    def ev(self, js, *a): return self.g.evaluate(js, *a)
    def at(self, x, y): s = self.ev('NAPKIN_DEBUG.toScreen(%f, %f)' % (x, y)); return s['x'], s['y']

    def px(self, x, y):   # the screen color at a page point (r, g, b)
        import io
        from PIL import Image
        return Image.open(io.BytesIO(self.g.screenshot(clip={'x': x - 1, 'y': y - 1, 'width': 3, 'height': 3}))).convert('RGB').getpixel((1, 1))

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


def clear_room(d):
    """room for the drawing: the toolbox folded, the windows folded to tabs at the bottom right, a set zoom"""
    ev = d.ev; ev("NAPKIN_DEBUG.tb().setLayout('mm', true)")
    if not ev('document.getElementById("tbx").hidden'): d.tap_el('#tbxMin')
    ev("NAPKIN_DEBUG.paneLayout({one: '2d'})"); ev("NAPKIN_DEBUG.paneTab('3d', 'r', 0.7)"); ev("NAPKIN_DEBUG.paneTab('chat', 'r', 1)")   # N-107: 2D fills, the other two wait as tabs low on the right
    d.g.set_viewport_size({'width': d.w, 'height': d.h - 1}); d.g.wait_for_timeout(60); d.g.set_viewport_size({'width': d.w, 'height': d.h}); d.g.wait_for_timeout(80)
    if d.h < 460: ev("NAPKIN_DEBUG.setView && NAPKIN_DEBUG.setView(0.95, 60, 10)")
    else: ev("NAPKIN_DEBUG.setView(1.6, 40, 40)")


def tools(d):
    ev = d.ev; clear_room(d)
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
    tabs = ev("Math.max(0, ...[...document.querySelectorAll('.wtab')].filter(t => t.offsetWidth && t.dataset.e === 'l').map(t => t.getBoundingClientRect().right))")   # N-107: beside the dock tabs on that edge
    grip(L['x'] + 4, cy); tb = g.locator('#tbx').bounding_box(); d.check(e()['e'] == 'l' and tb['x'] <= max(L['x'], tabs) + 1, 'the toolbox docks left (beside any dock tabs there, x %d)' % tb['x']); d.shot('5_dock_left')
    grip(cx, L['y'] + 3); tb = g.locator('#tbx').bounding_box(); d.check(e()['e'] == 't' and tb['width'] > tb['height'], 'docks along the top, as a strip'); d.shot('6_dock_top')
    grip(cx, L['y'] + L['height'] - 3); d.check(e()['e'] == 'b', 'docks along the bottom')
    grip(cx - 40, cy - 60 if d.h > 460 else cy - 75); d.check(e()['e'] == '', 'floats'); d.shot('7_float')
    tb = g.locator('#tbx').bounding_box(); d.check(tb['x'] >= L['x'] - 1 and tb['y'] >= L['y'] - 1 and tb['y'] + tb['height'] <= L['y'] + L['height'] + 1, 'floating, it stays inside the sketch')
    # a finger's click comes as its own task after the touch ends, so the check waits for it (up to 2 s) instead of racing it
    def soon(js):
        try: g.wait_for_function(js, timeout=2000); return True
        except Exception: return False
    at_min = ev('''(() => { const b = document.getElementById('tbxMin').getBoundingClientRect(), e = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return e ? (e.id || e.className || e.tagName) + ' at ' + Math.round(b.x) + ',' + Math.round(b.y) : 'nothing'; })()''')
    ev("(() => { window.__minEv = []; for (const t of ['pointerdown', 'pointerup', 'click', 'touchstart', 'touchend']) document.getElementById('tbxMin').addEventListener(t, e => window.__minEv.push(t + (e.defaultPrevented ? '!' : '')), true); })()")
    FOLDED = '() => { const m = document.getElementById("tbxMini"); return document.getElementById("tbx").hidden && m && !m.hidden && m.offsetWidth > 0; }'
    d.tap_el('#tbxMin'); ok_fold = soon(FOLDED); evs = ev('window.__minEv'); again = ''
    # OPEN: the test's synthetic touch tap on Fold right after the drag sometimes gets no click (about half the targeted phonetouch
    # runs on 12/30; cause not found; also seen with this branch's toolbox.js from before the review fixes); one more tap, said in the message
    if not ok_fold and 'click' not in evs: d.tap_el('#tbxMin'); ok_fold = soon(FOLDED); again = '; no click on the first tap, folded on the second'
    d.check(ok_fold, 'folds to one button (under the finger: %s; events %s; shut %s%s)' % (at_min, evs, ev('NAPKIN_DEBUG.tb().dock().tbx.shut'), again)); d.shot('8_folded')
    d.tap_el('#tbxMini'); d.check(soon('() => !document.getElementById("tbx").hidden && document.getElementById("tbx").offsetWidth > 0'), 'one tap opens it again')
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
    d.check(g.is_hidden('#clearHold'), 'no Clear in the toolbar (N-107: it is the last item of the 2D menu)')
    d.menu2d('#clear'); d.check(ev('NAPKIN_DEBUG.room().shapeList().length') == 1 and g.is_visible('#clear'), 'a tap on Clear does nothing (the menu stays open)'); d.hold_clear(); d.check(ev('NAPKIN_DEBUG.room().shapeList().length') == 0 and ev('document.getElementById("menu2d").hidden'), 'holding it clears, no question, and the menu closes'); d.tap_el('#undo'); d.check(ev('NAPKIN_DEBUG.room().shapeList().length') == 1, 'one Undo brings it all back')
    # layers
    d.menu2d('#layersBtn'); d.tap_el('#layerAdd'); d.check(ev('NAPKIN_DEBUG.curLayer()') == 1, 'a new layer, in use'); d.tap_el('#lwinClose'); d.box(); d.tap_el('#sbox [data-t="shLine"]'); d.press(*d.at(X0, 200), *d.at(X0 + 120, 240)); d.check(ev('NAPKIN_DEBUG.room().shapeList().filter(s => s.k == "l").pop().L') == 1, 'a line lands on it')
    ev("NAPKIN_DEBUG.tb().layerSheet()"); d.tap_el('[data-l="0"] .luse'); d.tap_el('[data-l="1"] .lcol'); d.tap_el('[data-l="1"] .leye'); d.shot('11_layers'); d.check(ev('NAPKIN_DEBUG.shapes().length') == 1 and ev('NAPKIN_DEBUG.pay().length') == 1, 'hidden: not shown, not sent to the PC'); d.tap_el('[data-l="1"] .leye'); d.tap_el('[data-l="1"] .llock'); d.tap_el('#lwinClose'); d.pick('del'); d.press(*d.at(X0 + 60, 220)); d.check(ev('NAPKIN_DEBUG.shapes().length') == 2, 'locked: it cannot be deleted'); g.keyboard.press('Escape')
    # history
    n = ev('NAPKIN_DEBUG.room().shapeList().length'); d.hold_clear(); d.check(ev('NAPKIN_DEBUG.shapes().length') == 0, 'Clear from the 2D menu'); ev('NAPKIN_DEBUG.tb().histSheet()'); g.wait_for_selector('#sheetBody [data-h="1"]'); g.wait_for_timeout(150); d.shot('12_history'); d.tap_el('#sheetBody [data-h="1"]'); g.wait_for_timeout(300); d.check(ev('NAPKIN_DEBUG.room().shapeList().length') == n, 'History: Restore puts the sketch back'); d.tap_el('#sheetClose')
    # snaps
    ev('NAPKIN_DEBUG.tb().snapSheet()'); d.shot('13_snaps'); d.tap_el('[data-snap="ortho"] input'); d.tap_el('#sheetClose'); d.box(); d.tap_el('#sbox [data-t="shLine"]'); d.press(*d.at(X0, 80), *d.at(X0 + 100, 100)); s = ev('NAPKIN_DEBUG.room().shapeList().pop()'); d.check(abs(s['p'][0][1] - s['p'][1][1]) < 0.01, 'Ortho: the line is dead level'); ev("NAPKIN_DEBUG.opts().snaps.ortho = false")


def panels(d):
    """N-107 panes on this device: the strip's switch, Full screen, minimize to a tab and back, a swipe across a strip, Q,
    a window floating and its corner (the full set at 4 sizes: checks/panes_check.py)"""
    g, ev = d.g, d.ev; P = lambda: ev('NAPKIN_DEBUG.panes()'); vis = lambda s: ev('(s => { const e = document.querySelector(s); return !!(e && e.offsetWidth); })("%s")' % s)
    ev("NAPKIN_DEBUG.paneLayout({a: '2d', b: '3d', sw: 'b', split: 50})"); g.wait_for_timeout(150)
    d.check(vis('#left') and vis('#right') and not vis('#chatpane') and vis('#tab_chat'), 'halves: 2D and 3D side by side, Chat waits as a tab')
    d.tap_el('#right .pswitch [data-pane="chat"]'); d.check(P()['b'] == 'chat' and g.is_visible('#cin'), 'the switch on the right half: Chat, ready to type'); d.shot('20_half_chat')
    d.tap_el('#chatpane .pswitch [data-pane="3d"]'); d.check(P()['b'] == '3d', 'and back to 3D')
    r = g.locator('#right > .pipbar').bounding_box(); y = r['y'] + r['height'] / 2; d.press(r['x'] + r['width'] - 60, y, r['x'] + 60, y); d.check(P()['b'] == 'chat', 'a swipe across the 3D strip goes on to Chat')
    r = g.locator('#chatpane > .pipbar').bounding_box(); d.press(r['x'] + 60, y, r['x'] + r['width'] - 60, y); d.check(P()['b'] == '3d', 'and a swipe back')
    if not d.touch: g.keyboard.press('Escape'); g.mouse.click(r['x'] + r['width'] / 2, r['y'] + 200); g.keyboard.press('q'); d.check(P()['b'] == 'chat', 'Q: the next pane in the half in use'); g.keyboard.press('Shift+Q'); d.check(P()['b'] == '3d', 'Shift Q goes back')
    d.tap_el('#right .pipbig'); d.check(P()['full'] == '3d' and vis('#right') and not vis('#left'), 'Full screen: 3D fills the page'); d.shot('21_full_3d')
    d.tap_el('#right .pipbig'); d.check(P()['a'] == '2d' and P()['b'] == '3d' and not P()['full'], 'Full screen again: the halves as before')
    d.tap_el('#right .pipmin'); d.check(P()['one'] == '2d' and vis('#tab_3d'), '3D minimized: 2D fills, 3D is a tab')
    d.tap_el('#tab_3d'); d.check(P()['b'] == '3d', 'its tab brings it back to its half')
    ev("NAPKIN_DEBUG.paneOp('Float', 'chat')"); g.wait_for_timeout(150); d.check(vis('#chatpane') and ev('document.getElementById("chatpane").classList.contains("win")'), 'Chat floats as a window')
    w = g.locator('#chatpane').bounding_box(); z = g.locator('#chatpane .pipsize').bounding_box(); d.press(z['x'] + 10, z['y'] + 10, z['x'] - 40, z['y'] - 20); w2 = g.locator('#chatpane').bounding_box(); d.check(w2['width'] > w['width'] + 10, 'its corner makes it bigger')
    d.tap_el('#cin'); g.wait_for_timeout(120); g.keyboard.type('hello'); d.check(g.input_value('#cin') == 'hello', 'typing in the chat window'); g.fill('#cin', ''); ev('document.activeElement.blur()'); d.shot('22_windows')
    d.tap_el('#chatpane .pipmin'); d.check(not vis('#chatpane') and g.is_visible('#tab_chat'), 'Chat folds to a tab')
    t = g.locator('#tab_chat').bounding_box(); M = g.locator('#main').bounding_box(); d.press(t['x'] + 10, t['y'] + 10, M['x'] + M['width'] * 0.4, M['y'] + M['height'] - 5); t = g.locator('#tab_chat').bounding_box(); d.check(abs(t['y'] + t['height'] - M['y'] - M['height']) < 2 and g.is_visible('#tab_chat'), 'a tab slides to another edge'); d.shot('23_tabs')
    kept = ev('localStorage.getItem("napkin_panes") || ""'); d.check('"a":"2d"' in kept and '"b":"3d"' in kept, 'the layout is kept on this device')
    ev("NAPKIN_DEBUG.paneLayout({one: '2d'})")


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


CORNERS = 'const C = NAPKIN.corners4(s), m = [(C[0][0] + C[2][0]) / 2, (C[0][1] + C[2][1]) / 2]'


def moves(d):
    """N-97 easy Move and N-100 the turn handle, with this device's mouse or finger"""
    g, ev = d.g, d.ev; clear_room(d); s = ev('NAPKIN_DEBUG.view().s'); mouse = not d.touch
    S = lambda: ev('NAPKIN_DEBUG.room().shapeList()'); steps = lambda: ev('NAPKIN_DEBUG.room().steps()')

    def fresh(*L):
        ev("NAPKIN_DEBUG.room().clear('s')"); ev("L => NAPKIN_DEBUG.room().group('setup', () => L.forEach(s => NAPKIN_DEBUG.room().addShape(s)))", list(L)); g.wait_for_timeout(30); return steps()

    def drag(a, b): d.press(*d.at(*a), *d.at(*b))

    def undo_redo(n, before, after, what):
        for _ in range(n): ev("document.getElementById('undo').click()")
        back = S() == before
        for _ in range(n): ev("document.getElementById('redo').click()")
        d.check(back and S() == after, what + ': Undo puts it back exactly, Redo again')
    fresh(R1); d.pick('shLine'); g.wait_for_timeout(80); cx_, cy_ = d.at(260, 220); px_a = d.px(cx_, cy_)
    d.pick('move'); d.check(ev('NAPKIN_DEBUG.tool()') == 'move' and 'inside' in ev('NAPKIN_DEBUG.status()'), 'Move: picked, and its hint says a press inside a shape takes it')
    g.wait_for_timeout(80); px_b = d.px(cx_, cy_)
    d.check(min(px_b) > 200 and sum(abs(a - b) for a, b in zip(px_a, px_b)) > 60, 'N-97: picking Move shows the corner dots at once, before any touch (%s -> %s)' % (px_a, px_b))
    # 1. inside a rectangle (its middle has no dot in Move: the side and center dots are Drag ends only)
    n0 = fresh(R1); b0 = S(); drag((180, 160), (220, 200)); x = S()[0]; n = steps() - n0
    d.check(x['k'] == 'r' and abs(min(x['p'][0][0], x['p'][1][0]) - 140) < 1 and abs(min(x['p'][0][1], x['p'][1][1]) - 140) < 1 and abs(abs(x['p'][1][0] - x['p'][0][0]) - 160) < 0.01 and n == 1,
            'N-97: a drag from inside a rectangle moves all of it (%d step)' % n)
    undo_redo(n, b0, S(), 'inside move'); d.check(ev('NAPKIN_DEBUG.turning()') == x['id'] and ev('NAPKIN_DEBUG.turnAt()') is not None, 'N-100: the rectangle Move took shows its turn handle')
    # 2. inside a circle, away from its center and quadrant dots: no turn handle (a circle looks the same turned)
    fresh(C1); drag((210, 180), (250, 180)); x = S()[0]
    d.check(abs(x['p'][0][0] - 220) < 1 and abs(x['p'][0][1] - 160) < 1 and abs(math.hypot(x['p'][1][0] - x['p'][0][0], x['p'][1][1] - x['p'][0][1]) - 60) < 0.01, 'N-97: a drag from inside a circle moves it, same size')
    d.check(ev('NAPKIN_DEBUG.turning()') is None, 'N-100: a circle gets no turn handle')
    # 2b. no dot at a circle's or a polygon's center: a press there moves all of it exactly as dragged (no snapping), same size
    fresh(C1); drag((180, 160), (213, 171)); x = S()[0]
    d.check(abs(x['p'][0][0] - 213) < 0.01 and abs(x['p'][0][1] - 171) < 0.01 and abs(math.hypot(x['p'][1][0] - x['p'][0][0], x['p'][1][1] - x['p'][0][1]) - 60) < 0.01, 'N-97: a press on a circle\'s center moves all of it, as dragged (%s)' % x['p'][0])
    G6 = {'k': 'g', 'p': [[180, 160], [230, 160]], 'n': 6}; fresh(G6); drag((180, 160), (213, 171)); x = S()[0]
    d.check(x['k'] == 'g' and abs(x['p'][0][0] - 213) < 0.01 and abs(x['p'][0][1] - 171) < 0.01 and abs(x['p'][1][0] - 263) < 0.01, 'N-97: a press on a polygon\'s center moves all of it, as dragged')
    # 3. inside a closed outline (a triangle)
    T3 = {'k': 'P', 'p': [[100, 100], [260, 100], [260, 220]], 'z': 1}; fresh(T3); drag((220, 150), (260, 150)); x = S()[0]
    d.check(x['k'] == 'P' and x.get('z') and all(abs(q[0] - p0[0] - 40) < 1 and abs(q[1] - p0[1]) < 1 for q, p0 in zip(x['p'], T3['p'])), 'N-97: a drag from inside a closed outline moves every corner the same')
    # 4. a circle inside a plate: the smaller one is taken, the plate stays
    fresh(R1, {'k': 'c', 'p': [[150, 140], [180, 140]]}); drag((165, 150), (185, 150)); A_ = S(); r = [q for q in A_ if q['k'] == 'r'][0]; c = [q for q in A_ if q['k'] == 'c'][0]
    d.check(r['p'] == R1['p'] and abs(c['p'][0][0] - 170) < 1, 'N-97: a press inside a circle inside a plate takes the circle, the plate stays')
    # 5. a dot: just that corner moves, snapped to the grid (the Drag ends code)
    n0 = fresh(R1); b0 = S(); drag((260, 220), (299, 241)); x = S()[0]; n = steps() - n0
    d.check(x['k'] == 'r' and sorted([x['p'][0][0], x['p'][1][0]]) == [100, 300] and sorted([x['p'][0][1], x['p'][1][1]]) == [100, 240] and n == 1, 'N-97: dragging a corner dot moves just that corner, snapped (%s)' % x['p'])
    undo_redo(n, b0, S(), 'corner dot')
    # 6. the reach beside a line: 20 screen px off the top side (outside the shape) takes it with a finger, not with a mouse; 10 px takes it with both
    fresh(R1); y20 = 100 - 20 / s; drag((180, y20), (220, y20)); x = S()[0]; moved = abs(min(x['p'][0][0], x['p'][1][0]) - 140) < 1
    d.check(moved == (not mouse), 'N-97: 20 screen px beside a line: %s' % ('a mouse misses (tight)' if mouse else 'a finger still takes the shape'))
    fresh(R1); y10 = 100 - 10 / s; drag((180, y10), (220, y10)); x = S()[0]
    d.check(abs(min(x['p'][0][0], x['p'][1][0]) - 140) < 1, 'N-97: 10 screen px beside a line takes it with a %s' % ('mouse' if mouse else 'finger'))
    # 6b. small shapes: their dots reach less (0.3 of the shape on screen), so a press on a 20 px box, a 30 px line or a 40 px circle moves all of it
    k = 1 / s; fresh({'k': 'r', 'p': [[170, 150], [170 + 20 * k, 150 + 20 * k]]}); drag((170 + 10 * k, 150 + 10 * k), (170 + 50 * k, 150 + 10 * k)); x = S()[0]
    d.check(abs(min(x['p'][0][0], x['p'][1][0]) - (170 + 40 * k)) < 0.5 and abs(abs(x['p'][1][0] - x['p'][0][0]) - 20 * k) < 0.01 and abs(abs(x['p'][1][1] - x['p'][0][1]) - 20 * k) < 0.01, 'N-97: a press in the middle of a 20 px box moves all of it, same size')
    fresh({'k': 'l', 'p': [[170, 150], [170 + 30 * k, 150]]}); drag((170 + 15 * k, 150), (170 + 15 * k, 150 + 40 * k)); x = S()[0]
    d.check(abs(x['p'][0][1] - (150 + 40 * k)) < 0.5 and abs(x['p'][1][1] - (150 + 40 * k)) < 0.5 and abs(abs(x['p'][1][0] - x['p'][0][0]) - 30 * k) < 0.01, 'N-97: a press in the middle of a 30 px line moves all of it, same length')
    fresh({'k': 'c', 'p': [[180, 160], [180 + 20 * k, 160]]}); drag((180 + 7 * k, 160 + 7 * k), (180 + 47 * k, 160 + 7 * k)); x = S()[0]
    d.check(abs(math.hypot(x['p'][1][0] - x['p'][0][0], x['p'][1][1] - x['p'][0][1]) - 20 * k) < 0.01 and x['p'][0][0] - 180 > 20 * k, 'N-97: a press inside a 40 px circle moves it, same size')
    # 7. the turn handle: take the rectangle with a tap inside (no step), drag the handle about 47 degrees round its middle: 45, one step
    n0 = fresh(R1); b0 = S(); d.press(*d.at(180, 160)); d.check(steps() == n0 and ev('NAPKIN_DEBUG.turning()') == b0[0]['id'], 'N-100: a tap inside takes the shape (turn handle on), changes nothing')
    h = ev('NAPKIN_DEBUG.turnAt()'); R = math.hypot(h[0] - 180, h[1] - 160); A0 = math.atan2(h[1] - 160, h[0] - 180); A1 = A0 + math.radians(47)
    d.shot('30_turn_handle'); d.press(*d.at(*h), *d.at(180 + R * math.cos(A1), 160 + R * math.sin(A1)), steps=10); x = S()[0]; n = steps() - n0
    ok = ev("s => { " + CORNERS + ", L1 = Math.hypot(C[1][0]-C[0][0], C[1][1]-C[0][1]), L2 = Math.hypot(C[2][0]-C[1][0], C[2][1]-C[1][1]), a = Math.atan2(C[1][1]-C[0][1], C[1][0]-C[0][0]) * 180 / Math.PI; "
            "return Math.abs(m[0]-180) < 0.01 && Math.abs(m[1]-160) < 0.01 && Math.abs(L1*L2 - 160*120) < 0.5 && Math.abs(((a % 90) + 90) % 90 - 45) < 0.01; }", x)
    d.check(x['k'] == 'q' and ok and n == 1 and '45' in ev('NAPKIN_DEBUG.status()'), 'N-100: the turn handle turns it 45 degrees (snapped from 47) about its own middle, one step [%s]' % ev('NAPKIN_DEBUG.status()'))
    undo_redo(n, b0, S(), 'turn')
    # 8. Freeform: no 15 degree steps
    ev("document.getElementById('snap').click()"); fresh(R1); d.press(*d.at(180, 160)); h = ev('NAPKIN_DEBUG.turnAt()'); d.press(*d.at(*h), *d.at(180 + R * math.cos(A1), 160 + R * math.sin(A1)), steps=10); x = S()[0]
    a = ev("s => { const C = NAPKIN.corners4(s); return Math.atan2(C[1][1]-C[0][1], C[1][0]-C[0][0]) * 180 / Math.PI; }", x); ev("document.getElementById('snap').click()")
    d.check(abs(abs(a) - 45) > 0.5 and abs(abs(a) - 47) < 2.5, 'N-100: with Freeform it turns as dragged (%.1f degrees, no 15 degree steps)' % abs(a))
    # 9. a tap on empty paper puts the turn handle away
    d.press(*d.at(420 if d.h > 460 else 330, 60)); d.check(ev('NAPKIN_DEBUG.turning()') is None, 'N-100: a tap on empty paper puts the turn handle away')
    g.keyboard.press('Escape')


def boxes(d):
    """N-98 the + that puts a tool on your toolbox, and Done after a drag in the editor; N-99 the floating Layers window"""
    g, ev = d.g, d.ev; ev("NAPKIN_DEBUG.tb().setLayout('mm', true)")
    dock = lambda: ev("[...document.querySelectorAll('#pens [data-t]')].map(b => b.dataset.t)"); a0 = dock()
    has = lambda sel: ev("s => !!document.querySelector(s)", sel)
    d.box(); d.tap_el('#sAll')
    d.check(has('#sbox [data-addt="slot"]') and not has('#sbox [data-addt="shLine"]') and ev("document.querySelectorAll('#sbox [data-t]').length") >= 44,
            'N-98: All tools shows a + on a tool not in your toolbox (Slot), none on one that is (Line)')
    d.shot('31_all_tools_plus'); d.tap_el('#sbox [data-addt="slot"]')
    mine = lambda L: [t for t in L if t != 'hand']          # Hand keeps its fixed spot after your tools (N-108)
    d.check(mine(dock()) == mine(a0) + ['slot'] and dock()[-1:] == a0[-1:] and g.is_visible('#sbox') and not has('#sbox [data-addt="slot"]') and 'toolbox' in ev('NAPKIN_DEBUG.status()'), 'N-98: one tap on + puts Slot at the end of the toolbox; All tools stays open')
    d.tap_el('#sbox [data-t="slot"]'); d.check(ev('NAPKIN_DEBUG.tool()') == 'slot' and g.is_hidden('#sbox'), 'N-98: the tool itself still picks it')
    d.box(); d.tap_el('#sEdit'); badge = lambda t: ev("t => document.querySelector('[data-add=\"' + t + '\"] .ebadge').textContent", t)
    d.check(badge('slot') == '\u2713' and badge('polygon') == '+', 'N-98: in Your toolbox the list marks what is in it (check) and what can go in (+)')
    d.tap_el('[data-add="polygon"]'); ids = lambda: ev("[...document.querySelectorAll('#eMine [data-t]')].map(b => b.dataset.t)")
    d.check(ids()[-1] == 'polygon' and badge('polygon') == '\u2713', 'N-98: a tap on + puts Polygon on the toolbox')
    for i in range(3):   # drag a tool to the front, then Done, three times over: the sheet must close every time
        if i: d.box(); d.tap_el('#sEdit')
        g.locator('#eMine').scroll_into_view_if_needed(); last = ids()[-1]; r0, r1 = g.locator('#eMine [data-t="%s"]' % last).bounding_box(), g.locator('#eMine [data-t]').first.bounding_box()
        d.press(r0['x'] + 15, r0['y'] + 15, r1['x'] + 10, r1['y'] + 15); front = ids()[0] == last; st0 = ev('NAPKIN_DEBUG.status()'); d.tap_el('#sheetClose'); g.wait_for_timeout(450)
        under = ev('NAPKIN_DEBUG.status()') == st0 and not ev('NAPKIN_DEBUG.working().go') and g.is_hidden('#sbox') and ev("[...document.querySelectorAll('.menu')].every(m => m.hidden)")
        d.check(front and g.is_hidden('#sheet') and under, 'N-98: a drag in the editor, then Done closes it and touches nothing under it (%d of 3)' % (i + 1))
    d.box(); d.tap_el('#sEdit'); d.tap_el('#eReset'); d.tap_el('#sheetClose'); d.check(dock() == a0, 'Reset: the preset again')
    # N-99: Layers floats
    if not ev('document.getElementById("tbx").hidden'): d.tap_el('#tbxMin')
    d.menu2d('#layersBtn')
    d.check(g.is_visible('#lwin') and g.is_hidden('#sheet') and ev("document.querySelectorAll('#lwinBody .lrow').length") == 1, 'N-99: Layers opens as a floating window, no dimmed page behind it'); d.shot('32_layers_float')
    L = g.locator('#left').bounding_box(); W = g.locator('#lwin').bounding_box()
    gx, gy = (L['x'] + L['width'] * 0.8, L['y'] + L['height'] * 0.55) if W['x'] < L['x'] + L['width'] * 0.5 else (L['x'] + L['width'] * 0.2, L['y'] + L['height'] * 0.55)
    if d.touch: d.press(gx, gy, hold=700)   # the toolbox at a spot clear of the window (on a phone the usual spot is under it)
    else: g.mouse.move(gx, gy); g.keyboard.press('s')
    d.tap_el('#sbox [data-t="shLine"]'); n0 = len(ev('NAPKIN_DEBUG.room().shapeList()')); ev("document.querySelector('#lwinBody .lrow').dataset.mark = '1'"); d.press(gx - 40, gy, gx + 40, gy + 20)
    d.check(len(ev('NAPKIN_DEBUG.room().shapeList()')) == n0 + 1 and g.is_visible('#lwin'), 'N-99: a line drawn with Layers open; it stays open')
    d.check(ev("!!document.querySelector('#lwinBody .lrow[data-mark]')"), 'N-99: a new line does not rebuild the window (its rows, scroll and focus stay)')
    gr = g.locator('#lgrip').bounding_box(); x0, y0 = W['x'], W['y']; dx, dy = (120, 40) if d.h > 460 else (90, 20)
    d.press(gr['x'] + gr['width'] / 2, gr['y'] + gr['height'] / 2, gr['x'] + gr['width'] / 2 + dx, gr['y'] + gr['height'] / 2 + dy, steps=8); W2 = g.locator('#lwin').bounding_box()
    d.check(abs(W2['x'] - x0 - dx) < 2 and abs(W2['y'] - y0 - dy) < 2, 'N-99: its grip drags it (%d, %d) -> (%d, %d)' % (x0, y0, W2['x'], W2['y']))
    kept = json.loads(ev("localStorage.getItem('napkin_lwin') || 'null'") or 'null')
    d.check(bool(kept) and abs(kept['x'] - W2['x']) < 2 and abs(kept['y'] - W2['y']) < 2, 'N-99: where it sits is kept on this device')
    d.tap_el('#layerAdd'); d.check(ev("document.querySelectorAll('#lwinBody .lrow').length") == 2, 'N-99: Add a layer works in the floating window')
    d.tap_el('#lwinBody .lrow:nth-child(3) input'); d.tap_el('#layerAdd'); n3 = ev("document.querySelectorAll('#lwinBody .lrow').length")
    d.check(n3 == 3, 'N-99: with a name box tapped first, Add a layer still shows the new layer (%d rows)' % n3)
    ev("document.activeElement && document.activeElement.blur && document.activeElement.blur()")
    L2 = g.locator('#lwin').bounding_box(); d.check(L2['y'] + L2['height'] <= d.h + 1, 'N-99: with 3 layers it still fits on the screen (bottom %d of %d)' % (L2['y'] + L2['height'], d.h))
    d.tap_el('#lwinClose'); d.check(g.is_hidden('#lwin'), 'N-99: the X closes it')
    ev("NAPKIN_DEBUG.tb().layerSheet()"); W3 = g.locator('#lwin').bounding_box(); d.check(abs(W3['x'] - L2['x']) < 2 and abs(W3['y'] - L2['y']) < 2, 'N-99: it opens again where it was left (kept on the screen whole)')
    d.tap_el('#lwinClose'); ev("NAPKIN_DEBUG.tb().layerSheet()"); d.check(g.is_visible('#lwin'), 'N-99: the 2D menu\'s Layers... and the toolbox open the same window')
    ev("document.activeElement && document.activeElement.blur && document.activeElement.blur()"); g.keyboard.press('Escape'); d.check(g.is_hidden('#lwin'), 'N-99: Esc closes it')
    g.keyboard.press('Escape')


PART = sys.argv[sys.argv.index('--part') + 1] if '--part' in sys.argv else ''; TOOL = sys.argv[sys.argv.index('--tools') + 1] if '--tools' in sys.argv else ''
with sync_playwright() as p:
    br = p.chromium.launch(args=['--mute-audio'])
    for name, w, h, touch in (('desk', 1180, 820, False), ('desktouch', 1180, 820, True), ('phone', 844, 390, False), ('phonetouch', 844, 390, True)):
        if ONLY and ONLY != name: continue
        for part in (ui, panels, tools, optkeys, moves, boxes):
            if PART and PART != part.__name__: continue
            d = Dev(p, br, name, w, h, touch)
            try: part(d)
            except Exception as e: d.check(False, part.__name__ + ' stopped at line %d: ' % e.__traceback__.tb_next.tb_lineno + str(e)[:160]); d.shot('error_' + part.__name__)
            d.check(not d.problems, part.__name__ + ': no page errors, no console errors ' + '; '.join(d.problems[:3])); d.ctx.close()
    br.close()
print('live database requests:', len(LIVE)); print('%d PASS, %d FAIL' % (passes[0], len(fails)))
for f in fails: print('  FAILED ' + f[:300])
print('ALL PASSED' if not fails and not LIVE else 'FAILED %d' % len(fails)); print('DONE'); sys.exit(1 if fails or LIVE else 0)
