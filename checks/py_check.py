"""Napkin Sketch - checks for watch_rooms.py and post_model.py against a LOCAL stand-in for the database REST API.
Nothing goes to the internet. Prints PASS/FAIL lines and DONE.   Run from v2:  python checks/py_check.py"""
import base64, json, os, shutil, struct, subprocess, sys, tempfile, threading, time, zlib
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
passes, fails = [0], []


def log(m): print(m, flush=True)
def check(ok, msg):
    log(('  PASS ' if ok else '  FAIL ') + msg)
    if ok: passes[0] += 1
    else: fails.append(msg)


def tiny_png():
    raw = b'\x00\xff\xff\xff'
    def chunk(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', 1, 1, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b'')


class Stub:
    """Firebase-REST-like: GET/PUT <path>.json on one JSON tree. mode: ok | 500 | badjson"""
    def __init__(self):
        self.tree, self.mode, self.hits = {}, 'ok', 0
        stub = self
        class H(BaseHTTPRequestHandler):
            def log_message(self, *a): pass
            def path_keys(self):
                p = self.path.split('?')[0]
                assert p.endswith('.json')
                return [k for k in p[:-5].split('/') if k]
            def reply(self, code, body):
                b = body.encode()
                self.send_response(code); self.send_header('Content-Type', 'application/json'); self.send_header('Content-Length', str(len(b))); self.end_headers(); self.wfile.write(b)
            def do_GET(self):
                stub.hits += 1
                if stub.mode == '500': return self.reply(500, '{"error":"boom"}')
                if stub.mode == 'badjson': return self.reply(200, '{not json')
                v = stub.tree
                for k in self.path_keys():
                    v = v.get(k) if isinstance(v, dict) else None
                self.reply(200, json.dumps(v))
            def do_PUT(self):
                stub.hits += 1
                if stub.mode == '500': return self.reply(500, '{"error":"boom"}')
                data = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
                ks = self.path_keys(); o = stub.tree
                for k in ks[:-1]: o = o.setdefault(k, {})
                o[ks[-1]] = data
                self.reply(200, json.dumps(data))
        self.srv = ThreadingHTTPServer(('127.0.0.1', 0), H)
        self.url = 'http://127.0.0.1:%d' % self.srv.server_address[1]
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()

    def add_request(self, code, n, png=None, at=None, kind=None, body=None):
        at = at or int(time.time() * 1000)
        png = png if png is not None else 'data:image/png;base64,' + base64.b64encode(tiny_png()).decode()
        room = self.tree.setdefault('napkin', {}).setdefault('rooms', {}).setdefault(code, {})
        body = body or {'px_per_mm': 4, 'depth': 10, 'strokes': [[[0, 0], [40, 0], [40, 40]]], 'labels': [], 'raw_spec': {'parts': []}}
        room.setdefault('req', {})[str(n)] = {'n': n, 'png': png, 'j': json.dumps(body), 'by': 'Tester', 'at': at}
        if kind: room['req'][str(n)]['type'] = kind
        self.tree['napkin'].setdefault('req', {})[code] = {'n': n, 'at': at}


def run(args, inbox, env_extra=None, timeout=60):
    env = dict(os.environ, NAPKIN_INBOX=inbox, PYTHONIOENCODING='utf-8')
    env.update(env_extra or {})
    p = subprocess.run([sys.executable] + args, cwd=ROOT, env=env, capture_output=True, text=True, timeout=timeout)
    return p.returncode, p.stdout + p.stderr


stub = Stub()
tmp = tempfile.mkdtemp(prefix='napkin_check_')
inbox = os.path.join(tmp, 'inbox')
try:
    log('1. post_model.py')
    spec_path = os.path.join(tmp, 'spec.json')
    with open(spec_path, 'w') as f:
        json.dump({'name': 'round spacer', 'units': 'mm', 'note': 'read as 20 mm across', 'parts': [{'type': 'extrude', 'circle': {'cx': 0, 'cy': 0, 'r': 10}, 'holes': [{'cx': 0, 'cy': 0, 'r': 3.2}], 'depth': 30}]}, f)
    rc, out = run(['post_model.py', 'testab', spec_path, '--db', stub.url], inbox)
    m = stub.tree.get('napkin', {}).get('rooms', {}).get('TESTAB', {}).get('model')
    check(rc == 0 and 'DONE' in out and m and m['note'] == 'read as 20 mm across' and isinstance(m.get('posted_at'), int), 'spec written to napkin/rooms/TESTAB/model (code typed small), DONE printed')
    bad_path = os.path.join(tmp, 'bad.json')
    with open(bad_path, 'w') as f: json.dump({'parts': [{'outline': [[0, 0]]}]}, f)
    before = stub.hits
    rc, out = run(['post_model.py', 'TESTAB', bad_path, '--db', stub.url], inbox)
    check(rc == 1 and 'ERROR spec' in out and stub.hits == before, 'bad spec refused before sending')
    rc, out = run(['post_model.py', 'AB', spec_path, '--db', stub.url], inbox)
    check(rc == 2 and 'ERROR not a room code' in out, 'bad room code refused')
    stub.mode = '500'
    rc, out = run(['post_model.py', 'TESTAB', spec_path, '--db', stub.url], inbox)
    check(rc == 1 and 'ERROR sending' in out and 'DONE' in out, 'server error reported, DONE still printed')
    stub.mode = 'ok'

    log('2. watch_rooms.py: picks up requests')
    stub.add_request('TESTAB', 1)
    stub.add_request('QWER', 2)
    stub.add_request('OLDX', 1, at=int(time.time() * 1000) - 3600 * 1000)   # an hour old: skipped at start
    rc, out = run(['watch_rooms.py', '--once', '--db', stub.url], inbox)
    lines = [l for l in out.splitlines() if l.startswith('SKETCH ')]
    check(rc == 0 and len(lines) == 2, 'two recent requests picked up (%d SKETCH lines)' % len(lines))
    check(any(l.startswith('SKETCH TESTAB 1 ') and l.endswith('TESTAB_1.png') for l in lines), 'line format: SKETCH <CODE> <n> <path>')
    p1 = os.path.join(inbox, 'TESTAB_1.png')
    check(os.path.exists(p1) and open(p1, 'rb').read() == tiny_png(), 'PNG saved byte for byte')
    j = json.load(open(os.path.join(inbox, 'QWER_2.json')))
    check(j['code'] == 'QWER' and j['n'] == 2 and j['by'] == 'Tester' and j['px_per_mm'] == 4 and j['strokes'], 'JSON saved with code, number, sender, strokes')
    check(not os.path.exists(os.path.join(inbox, 'OLDX_1.png')), 'an hour-old request is not fetched at start')
    check('DONE' in out, 'DONE printed')
    rc, out = run(['watch_rooms.py', '--once', '--db', stub.url], inbox)
    check(rc == 0 and 'SKETCH' not in out, 'restart: nothing downloaded twice')
    rc, out = run(['watch_rooms.py', '--once', '--db', stub.url, 'testab'], inbox)
    check(rc == 0 and 'TESTAB' in out and 'ERROR' not in out, 'room-code mode works (only the named room)')

    stub.add_request('TESTAB', 2, kind='markup')
    rc, out = run(['watch_rooms.py', '--once', '--db', stub.url, '--recent', '1'], inbox)
    j2 = json.load(open(os.path.join(inbox, 'TESTAB_2.json')))
    check(rc == 0 and any(l.startswith('MARKUP TESTAB 2 ') for l in out.splitlines()) and j2['type'] == 'markup', 'a "Freeze and draw" request prints MARKUP and is saved as type markup')
    check(json.load(open(os.path.join(inbox, 'TESTAB_1.json')))['type'] == 'sketch', 'a normal request is saved as type sketch')
    stub.add_request('TESTAB', 3, kind='markup', body={'type': 'markup', 'over': 'drawing', 'px_per_mm': 4, 'png_px_per_mm': 4, 'origin_px': [-40, -40],
                     'image_w': 400, 'image_h': 300, 'strokes': [{'c': 'r', 'pts': [[0, 0], [40, 40]]}], 'labels': [],
                     'background': {'x': 0, 'y': 0, 's': 0.5, 'w': 800, 'h': 600, 'scale_set': True}})
    rc, out = run(['watch_rooms.py', '--once', '--db', stub.url, '--recent', '1'], inbox)
    j3 = json.load(open(os.path.join(inbox, 'TESTAB_3.json')))
    check(rc == 0 and any(l.startswith('MARKUP TESTAB 3 ') and l.endswith('TESTAB_3.png') for l in out.splitlines()), 'a marked-up drawing prints MARKUP with the picture path')
    check(j3['type'] == 'markup' and j3['over'] == 'drawing' and j3['background']['scale_set'] is True, 'its .json keeps the "markup over drawing" flag and the scale')

    log('3. watch_rooms.py: keeps going through errors')
    stub.add_request('BADP', 1, png='data:image/png;base64,' + base64.b64encode(b'not a png').decode())
    rc, out = run(['watch_rooms.py', '--once', '--db', stub.url], inbox)
    check(rc == 0 and 'ERROR room BADP' in out and 'DONE' in out, 'bad picture: ERROR line, no crash')
    env = dict(os.environ, NAPKIN_INBOX=inbox, PYTHONIOENCODING='utf-8')
    proc = subprocess.Popen([sys.executable, 'watch_rooms.py', '--db', stub.url, '--interval', '0.2'], cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    time.sleep(3.0); proc.terminate(); out = proc.communicate(timeout=10)[0]
    check(out.count('ERROR room BADP') == 3 and 'skipping request 1' in out, 'a broken request is tried 3 times, then skipped (%d ERROR lines)' % out.count('ERROR room BADP'))
    rc, out = run(['watch_rooms.py', '--once', '--db', 'http://127.0.0.1:9'], inbox)
    check(rc == 0 and 'ERROR reading the index' in out and 'DONE' in out, 'database unreachable: ERROR line, no crash')
    stub.mode = 'badjson'
    rc, out = run(['watch_rooms.py', '--once', '--db', stub.url], inbox)
    check(rc == 0 and 'ERROR' in out and 'Traceback' not in out, 'garbled reply: ERROR line, no crash')
    # a long run: server fails for a while, then recovers and a new request arrives
    stub.mode = '500'
    env = dict(os.environ, NAPKIN_INBOX=inbox, PYTHONIOENCODING='utf-8')
    proc = subprocess.Popen([sys.executable, 'watch_rooms.py', '--db', stub.url, '--interval', '0.3'], cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    time.sleep(2.0)
    stub.mode = 'ok'
    time.sleep(1.0)
    stub.add_request('ZXCV', 1)
    got = False
    t0 = time.time()
    while time.time() - t0 < 10:
        if os.path.exists(os.path.join(inbox, 'ZXCV_1.png')): got = True; break
        time.sleep(0.2)
    proc.terminate()
    out = proc.communicate(timeout=10)[0]
    check(out.count('ERROR') >= 2 and got and 'SKETCH ZXCV 1' in out, 'server down then back: kept watching and caught the new request (%d ERROR lines)' % out.count('ERROR'))
finally:
    stub.srv.shutdown()
    shutil.rmtree(tmp, ignore_errors=True)

log('%d PASS, %d FAIL' % (passes[0], len(fails)))
log('ALL PASSED' if not fails else 'FAILED %d' % len(fails))
log('DONE')
sys.exit(1 if fails else 0)
