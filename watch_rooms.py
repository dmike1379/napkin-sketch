"""Napkin Sketch - watch for "Make it 3D" requests in any room (home PC helper). Python stdlib only.

Every ~2 s it reads the small index napkin/req (one {n, at} per room code; no pictures), and for each new request
downloads napkin/rooms/<CODE>/req/<n>, then saves
    inbox/<CODE>_<n>.png   the sketch picture at 1:1 (4 px = 1 mm unless the .json says png_px_per_mm)
    inbox/<CODE>_<n>.json  strokes, labels, thickness, raw spec, who sent it
and prints one line:  SKETCH <CODE> <n> <path to .png>
A "Freeze and draw" request (marks drawn on a still of the 3D view; "type": "markup" in the .json) prints
                       MARKUP <CODE> <n> <path to .png>
Marks over a background drawing (Make it 3D with a picture or PDF under the sketch) also print MARKUP;
their .json has "over": "drawing", png_px_per_mm, origin_px and background {x, y, s, w, h, scale_set}.
Sketch and over-drawing .json files also carry "dims": [{type (horizontal|vertical|aligned|radius|diameter|angle),
value_typed (text or null; typed values are exact), value (its number), measured_mm (measured_deg for an angle), p1, p2,
center (radius/diameter), vertex (angle), text_at, shown}], points in sketch px like the strokes.
From the feature property panel (no picture; only inbox/<CODE>_<n>.json is saved):
    EDIT <CODE> <n> <path to .json>   "Ask Claude to apply": feature {id, name, type, params}, changes {key: {old, new}}, text
    ASK <CODE> <n> <path to .json>    a question about a feature: feature, text, surface (face point/normal) if picked
                                      or a plain reply from the chat box: no feature; "answers" = the chat key of the
                                      Claude message it answers (an option button or "Type your own")
  Both .json files also carry by, at and model {name, note}. Answer with post_model.py (--reply "text" for a chat message).
Instant replies: right after saving a request it posts a Claude chat message to the room, "Got it - building..."
(SKETCH, MARKUP, EDIT) or "Got it - thinking..." (ASK), and leaves "Claude is building..." in place. A failure only logs WARN.
Instant edits: an EDIT whose only content is number changes on values bound in models/parts.json is rebuilt right here by
rebuild.py (no Claude; a few seconds). It prints  AUTO <CODE> <n> OK <glb> ...  and the room gets the new model with
"Fillet1 R4 -> R5 done (auto)". If it does not map, or the build fails or times out (60 s), it prints the usual
EDIT line for Claude (after AUTO ... SKIP/FAIL <reason>) and tells the room "Claude will finish this one".
Errors print "ERROR ..." and it keeps going. Ctrl+C stops it (prints DONE).

The index napkin/req is write-only for the public. To list it the watcher uses the database secret in
.secret/db_secret.txt (gitignored; never printed). Without that file it can only watch rooms given by code.

Usage:
    python watch_rooms.py                 watch every room (needs .secret/db_secret.txt)
    python watch_rooms.py ABCD WXYZ       watch only these rooms: reads napkin/rooms/<CODE>/req (shallow), no index
Options:
    --db URL        database address (default: the project database; env NAPKIN_DB also works)
    --interval S    seconds between checks (default 2)
    --recent M      at start, also fetch requests made in the last M minutes that are not in inbox yet (default 10)
    --once          check one time, then stop (for tests)
    --no-ack        no "Got it" chat messages
    --no-auto       never rebuild edits here (every EDIT goes to Claude)
Env NAPKIN_SECRET_FILE: another place for the secret file (tests). Env NAPKIN_DB_AUTH: the secret itself (overrides the file).
"""
import base64, json, os, re, subprocess, sys, time, urllib.error, urllib.parse, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
INBOX = os.environ.get('NAPKIN_INBOX') or os.path.join(HERE, 'inbox')   # NAPKIN_INBOX: tests use a temp folder
DEFAULT_DB = 'https://family-games-c7db4-default-rtdb.firebaseio.com'
CODE_RE = re.compile(r'^([A-Z]{4}|TEST[A-Z0-9]{2,12})$')
SECRET_FILE = os.environ.get('NAPKIN_SECRET_FILE') or os.path.join(HERE, '.secret', 'db_secret.txt')
TEXT_KINDS = ('edit', 'ask')      # requests from the feature property panel: no picture
ACK = {'sketch': 'Got it - building...', 'markup': 'Got it - building...', 'edit': 'Got it - building...', 'ask': 'Got it - thinking...'}
ACK_CLAUDE = 'Got it - Claude will finish this one.'
REBUILD_WAIT = float(os.environ.get('NAPKIN_REBUILD_TIMEOUT') or 60) + 30      # rebuild.py's own build timeout + posting


def load_secret(path=None):
    """The database secret, or None. Never printed."""
    v = os.environ.get('NAPKIN_DB_AUTH')
    if v:
        return v.strip() or None
    try:
        with open(path or SECRET_FILE, encoding='utf-8-sig') as f:   # utf-8-sig: a Notepad BOM is dropped
            return f.read().strip() or None
    except OSError:
        return None


def mask(text, secret):
    """Hide the secret (and its URL-encoded form) in any text that might be printed."""
    text = str(text)
    if secret:
        for s in {secret, urllib.parse.quote(secret, safe=''), urllib.parse.quote_plus(secret)}:
            text = text.replace(s, '***')
    return re.sub(r'([?&]auth=)[^&\s\'"]+', r'\1***', text)


def log(msg):
    print(msg, flush=True)


class Watcher:
    def __init__(self, db, codes=None, recent_min=10, auth=None, acks=True, auto=True):
        self.db = db.rstrip('/')
        self.codes = codes or None
        self.recent_ms = recent_min * 60 * 1000
        self.auth = auth
        self.seen = {}          # code -> highest request number handled
        self.first = True
        self.saved = 0
        self.errors = 0
        self.fails = {}         # (code, n) -> failed tries
        self.acks, self.auto = acks, auto

    def get(self, path, shallow=False):
        q = {'auth': self.auth} if self.auth else {}
        if shallow:
            q['shallow'] = 'true'
        url = '%s/%s.json%s' % (self.db, path, ('?' + urllib.parse.urlencode(q)) if q else '')
        req = urllib.request.Request(url, headers={'User-Agent': 'napkin-sketch-watcher'})
        with urllib.request.urlopen(req, timeout=20) as r:
            return json.loads(r.read().decode('utf-8') or 'null')

    def index(self):
        if self.codes:
            # single-room mode: the room's own request list (shallow = keys only, no pictures); no index needed
            out = {}
            for c in self.codes:
                try:
                    v = self.get('napkin/rooms/%s/req' % c, shallow=True)
                except Exception as e:
                    self.err('reading requests of room %s: %s' % (c, e))
                    continue
                if isinstance(v, list):      # the REST API may give a list for number keys
                    v = {str(i): True for i, x in enumerate(v) if x is not None}
                nums = [int(k) for k in (v or {}) if str(k).isdigit()]
                if nums:
                    out[c] = {'n': max(nums), 'at': None}
            return out
        v = self.get('napkin/req')
        return v if isinstance(v, dict) else {}

    def err(self, msg):
        self.errors += 1
        log('ERROR ' + mask(msg, self.auth))

    def have(self, code, n):
        base = os.path.join(INBOX, '%s_%d' % (code, n))
        if os.path.exists(base + '.png'):
            return True
        # an edit/ask request has no picture: its .json (written in one go) is the "done" marker
        try:
            with open(base + '.json', encoding='utf-8') as f:
                return json.load(f).get('type') in TEXT_KINDS
        except (OSError, ValueError, AttributeError):
            return False

    def save_text(self, code, n, r):
        """An edit or ask request: no picture, just the .json. Prints EDIT/ASK <CODE> <n> <json path>."""
        try:
            body = json.loads(r.get('j') or '{}')
        except ValueError:
            body = {'bad_json_text': r.get('j')}
        if not isinstance(body, dict):
            body = {'value': body}
        kind = r.get('type')
        body.update({'type': kind, 'code': code, 'n': n, 'by': r.get('by'), 'at': r.get('at')})
        os.makedirs(INBOX, exist_ok=True)
        base = os.path.join(INBOX, '%s_%d' % (code, n))
        with open(base + '.json.part', 'w', encoding='utf-8') as f:
            json.dump(body, f, indent=1)
        os.replace(base + '.json.part', base + '.json')     # appears whole, so have() never reads half a file
        self.saved += 1
        if kind == 'edit':
            try:
                return self.edit(code, n, base + '.json', body)
            except Exception as e:      # the .json is saved (have() is true), so the EDIT line must still go out
                log('AUTO %s %d FAIL %s' % (code, n, mask(e, self.auth)))
                log('EDIT %s %d %s' % (code, n, base + '.json'))
                return
        log('%s %s %d %s' % (kind.upper(), code, n, base + '.json'))
        self.ack(code, ACK.get(kind))

    def ack(self, code, text):
        """A short Claude chat message; "Claude is building..." stays. Never raises; a failure only logs WARN."""
        if not self.acks or not text:
            return
        try:
            import post_model
            e = post_model.post_chat(self.db, code, text)
        except Exception as ex:
            e = str(ex)
        if e:
            log('WARN could not post "%s" to room %s: %s' % (text, code, mask(e, self.auth)))

    def edit(self, code, n, path, body):
        """An EDIT: rebuild it here when it maps (rebuild.py), else hand it to Claude (the EDIT line). Never raises."""
        line = 'EDIT %s %d %s' % (code, n, path)
        reason = None
        if not self.auto:
            reason = 'auto edits are off'
        else:
            try:
                import rebuild
                rebuild.plan(body)
            except Exception as e:      # rebuild.Skip or a broken registry: Claude does it
                reason = str(e) or e.__class__.__name__
        if reason:
            log(line)
            self.ack(code, ACK_CLAUDE)
            return
        self.ack(code, ACK['edit'])
        ok, why = False, 'no AUTO line'
        try:
            p = subprocess.run([sys.executable, os.path.join(HERE, 'rebuild.py'), path, '--db', self.db], cwd=HERE,
                               env=dict(os.environ, PYTHONIOENCODING='utf-8'),
                               capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=REBUILD_WAIT)
            for l in (p.stdout or '').splitlines():
                if l.startswith('AUTO '):
                    log(mask(l, self.auth))
                    ok = p.returncode == 0 and ' OK ' in l
                    why = l.split(' ', 3)[-1]
            if p.returncode != 0 and 'Traceback' in (p.stderr or ''):
                why = (p.stderr.strip().splitlines() or ['?'])[-1]
        except subprocess.TimeoutExpired:
            why = 'rebuild.py took over %g s' % REBUILD_WAIT
        except Exception as e:
            why = str(e)
        if ok:
            return
        if not why.startswith(('SKIP', 'FAIL')):
            log('AUTO %s %d FAIL %s' % (code, n, mask(why, self.auth)))
        log(line)
        self.ack(code, 'The quick rebuild did not work - Claude will finish this one.')

    def save(self, code, n):
        r = self.get('napkin/rooms/%s/req/%d' % (code, n))
        if isinstance(r, dict) and r.get('type') in TEXT_KINDS:
            return self.save_text(code, n, r)
        if not isinstance(r, dict) or not isinstance(r.get('png'), str):
            raise ValueError('request %s %d is missing or has no picture' % (code, n))
        png = r['png']
        if ',' not in png or not png.startswith('data:image/png;base64,'):
            raise ValueError('request %s %d: picture is not a PNG data URL' % (code, n))
        data = base64.b64decode(png.split(',', 1)[1])
        if not data.startswith(b'\x89PNG'):
            raise ValueError('request %s %d: picture bytes are not PNG' % (code, n))
        try:
            body = json.loads(r.get('j') or '{}')
        except ValueError:
            body = {'bad_json_text': r.get('j')}
        kind = 'markup' if r.get('type') == 'markup' or body.get('type') == 'markup' else 'sketch'
        body.update({'type': kind, 'code': code, 'n': n, 'by': r.get('by'), 'at': r.get('at')})
        os.makedirs(INBOX, exist_ok=True)
        base = os.path.join(INBOX, '%s_%d' % (code, n))
        with open(base + '.json', 'w', encoding='utf-8') as f:
            json.dump(body, f, indent=1)
        with open(base + '.png', 'wb') as f:      # picture last: its presence means "done"
            f.write(data)
        self.saved += 1
        log('%s %s %d %s' % (kind.upper(), code, n, base + '.png'))
        self.ack(code, ACK.get(kind))

    def req_time(self, code, n):
        try:
            v = self.get('napkin/rooms/%s/req/%d/at' % (code, n))
            return v if isinstance(v, (int, float)) else 0
        except Exception:
            return 0

    def poll(self):
        try:
            idx = self.index()
        except urllib.error.HTTPError as e:
            self.err('reading the index: HTTP %d %s%s' % (e.code, e.reason,
                     ' (is the secret in .secret/db_secret.txt right? or pass room codes)' if e.code in (401, 403) else ''))
            return
        except Exception as e:
            self.err('reading the index: %s' % e)
            return
        now_ms = time.time() * 1000
        for code, v in sorted(idx.items()):
            try:
                if not CODE_RE.match(code) or not isinstance(v, dict):
                    continue
                n = int(v.get('n') or 0)
                at = v.get('at')
                if n <= 0:
                    continue
                if code not in self.seen:
                    # first look at this room: old requests are skipped, a recent one is fetched if missing
                    if at is None and self.first:      # single-room mode has no time: look at the newest request
                        at = self.req_time(code, n)
                    fresh = isinstance(at, (int, float)) and now_ms - at < self.recent_ms
                    if self.first and not fresh:
                        self.seen[code] = n
                        continue
                    self.seen[code] = n - 1 if self.first else 0
                for k in range(self.seen[code] + 1, n + 1):
                    if not self.have(code, k):
                        try:
                            self.save(code, k)
                        except Exception as e:
                            key = (code, k)
                            self.fails[key] = self.fails.get(key, 0) + 1
                            if self.fails[key] < 3:
                                raise
                            self.err('room %s: %s (tried 3 times, skipping request %d)' % (code, e, k))
                    self.seen[code] = k
            except Exception as e:
                self.err('room %s: %s' % (code, e))
        self.first = False


def main(argv):
    db, interval, once, recent, codes = os.environ.get('NAPKIN_DB', DEFAULT_DB), 2.0, False, 10, []
    acks, auto = True, True
    try:
        sys.stdout.reconfigure(errors='replace')     # a diameter sign in an AUTO line on an old Windows console
    except Exception:
        pass
    i = 0
    while i < len(argv):
        a = argv[i]
        if a == '--db':
            db = argv[i + 1]; i += 1
        elif a == '--interval':
            interval = float(argv[i + 1]); i += 1
        elif a == '--recent':
            recent = float(argv[i + 1]); i += 1
        elif a == '--once':
            once = True
        elif a == '--no-ack':
            acks = False
        elif a == '--no-auto':
            auto = False
        elif a in ('-h', '--help'):
            print(__doc__); return 0
        else:
            c = re.sub(r'[^A-Z0-9]', '', a.upper())
            if not CODE_RE.match(c):
                log('ERROR not a room code: %s' % a); return 2
            codes.append(c)
        i += 1
    secret = load_secret()
    if not codes and not secret:
        log('NOTE no database secret (%s is missing), so the list of all rooms cannot be read.' % SECRET_FILE)
        log('     Give the room code(s) instead:  python watch_rooms.py ABCD')
        log('DONE (nothing watched)')
        return 2
    w = Watcher(db, codes, recent, secret, acks, auto)
    log('Watching %s for Napkin Sketch requests (%s%s), every %.1f s. Saving to %s' %
        (w.db, ', '.join(codes) if codes else 'all rooms', ', with secret' if secret else '', interval, INBOX))
    log('    "Got it" replies %s; auto edits %s' % ('on' if acks else 'off', 'on' if auto else 'off'))
    last_note = time.time()
    try:
        while True:
            w.poll()
            if once:
                break
            if time.time() - last_note > 60:
                log('... still watching (%d saved, %d errors so far) %s' % (w.saved, w.errors, time.strftime('%H:%M:%S')))
                last_note = time.time()
            time.sleep(interval)
    except KeyboardInterrupt:
        log('Stopped.')
    log('DONE (%d saved, %d errors)' % (w.saved, w.errors))
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
