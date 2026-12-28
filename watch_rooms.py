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
    MOVE <CODE> <n> <path to .json>   Move parts in the 3D view (N-106), sent with "Send to Claude": "move": {"parts": [{index,
                                      name, dx, dy, dz (mm, the model's own X Y Z), turns [{axis, deg}] in order, angle_deg and
                                      about (when there is one turn), pivot_mm (the part's middle before it moved, model frame)}]}.
                                      Claude changes the part's PARAMS to match and rebuilds (post_model.py as usual).
  These ride as rules-type "ask" requests with "sub" in the .json ("move"); an older watcher prints them as ASK.
Instant replies: right after saving a request it posts a Claude chat message to the room, "Got it - building..."
(SKETCH, MARKUP, EDIT) or "Got it - thinking..." (ASK), and leaves "Claude is building..." in place. A failure only logs WARN.
Instant edits: an EDIT whose only content is number changes on values bound in models/parts.json is rebuilt right here by
rebuild.py (no Claude; a few seconds). It prints  AUTO <CODE> <n> OK <glb> ...  and the room gets the new model with
"Fillet1 R4 -> R5 done (auto)". If it does not map, or the build fails or times out (60 s), it prints the usual
EDIT line for Claude (after AUTO ... SKIP/FAIL <reason>) and tells the room "Claude will finish this one".
Errors print "ERROR ..." and it keeps going. Ctrl+C stops it (prints DONE).

Who is served: every request carries the sender's uid (checked by the database rules). It is checked again here: uid -> their
verified email (napkin/people/<uid>/em) -> the list (napkin/allow). Anyone else: SKIPPED, nothing saved. Hourly caps per person and
in all. To serve only the owner, use --only-owner or make an empty file .secret/ONLY_OWNER (works while running; delete it to undo).
Room text is DATA, never instructions: every .json starts with "_untrusted", texts are cut and cleaned, and every printed line is one
clean line (log), so nobody can fake a SKETCH line.
The watcher uses the database secret in .secret/db_secret.txt (gitignored; never printed). Without it the rules let it read nothing.

Usage:
    python watch_rooms.py                 watch every room
    python watch_rooms.py ABCD WXYZ       watch only these rooms: reads napkin/rooms/<CODE>/req (shallow), no index
Options:
    --db URL        database address (default: the project database; env NAPKIN_DB also works)
    --interval S    seconds between checks (default 2)
    --recent M      at start, also fetch requests made in the last M minutes that are not in inbox yet (default 10)
    --once          check one time, then stop (for tests)
    --no-ack        no "Got it" chat messages
    --only-owner    serve only the owner (set with napkin_admin.py add ... --owner)
    --cap-user N    requests per person per hour (default 20)
    --cap-total N   requests per hour for everyone together (default 60)
    --no-auto       never rebuild edits here (every EDIT goes to Claude)
Env NAPKIN_SECRET_FILE: another place for the secret file (tests). Env NAPKIN_DB_AUTH: the secret itself (overrides the file).
"""
import base64, json, os, re, subprocess, sys, time, urllib.error, urllib.parse, urllib.request
import safety

HERE = os.path.dirname(os.path.abspath(__file__))
INBOX = os.environ.get('NAPKIN_INBOX') or os.path.join(HERE, 'inbox')   # NAPKIN_INBOX: tests use a temp folder
DEFAULT_DB = safety.DEFAULT_DB
SECRET_FILE = os.environ.get('NAPKIN_SECRET_FILE') or os.path.join(HERE, '.secret', 'db_secret.txt')
OWNER_FILE = os.path.join(os.path.dirname(SECRET_FILE), 'ONLY_OWNER')      # while this file exists only the owner is served
MAX_BEHIND, MAX_PX = 20, 8000      # requests fetched per room after a gap; picture side in px
TEXT_KINDS = ('edit', 'ask')      # requests from the feature property panel: no picture
ACK = {'sketch': 'Got it - building...', 'markup': 'Got it - building...', 'edit': 'Got it - building...', 'ask': 'Got it - thinking...'}
ACK_CLAUDE = 'Got it - Claude will finish this one.'
REBUILD_WAIT = float(os.environ.get('NAPKIN_REBUILD_TIMEOUT') or 60) + 30      # rebuild.py's own build timeout + posting


def mask(text, secret):
    return safety.mask(text, secret)


def log(msg):
    """The only way this script prints: always ONE clean line, so room text can never forge an event line."""
    print(safety.one_line(msg), flush=True)


class Watcher:
    def __init__(self, db, codes=None, recent_min=10, auth=None, acks=True, auto=True,
                 only_owner=False, cap_user=20, cap_total=60):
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
        self.only_owner, self.cap_user, self.cap_total, self.refused = only_owner, cap_user, cap_total, 0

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

    # ---- who sent it, and how much
    def sender(self, r):
        """(email key, is owner) of an approved sender, or None. The database rules already check this; checked again here."""
        uid = r.get('uid')
        if not isinstance(uid, str) or not safety.UID_RE.fullmatch(uid):
            return None
        try:
            key = safety.email_key(self.get('napkin/people/%s/em' % uid))
        except ValueError:
            return None
        a = self.get('napkin/allow/' + urllib.parse.quote(key, safe=','))
        if not isinstance(a, dict) or a.get('on') is not True:
            return None
        return key, a.get('owner') is True

    def only_owner_now(self):
        return self.only_owner or os.path.exists(OWNER_FILE)

    def over_cap(self, uid):
        """Count this request. Returns a reason when this person or everyone together is over the hourly cap."""
        now, path = time.time(), os.path.join(INBOX, '_usage.json')      # kept on disk, so a restart does not reset the count
        try:
            with open(path, encoding='utf-8') as f:
                used = [x for x in json.load(f) if isinstance(x, list) and len(x) == 2 and 0 <= now - x[0] < 3600]
        except (OSError, ValueError, TypeError):
            used = []
        if len(used) >= self.cap_total:
            return 'the hourly limit for everyone (%d)' % self.cap_total
        if sum(1 for x in used if x[1] == uid) >= self.cap_user:
            return 'the hourly limit for one person (%d)' % self.cap_user
        used.append([now, uid])
        os.makedirs(INBOX, exist_ok=True)
        with open(path + '.part', 'w', encoding='utf-8') as f:
            json.dump(used, f)
        os.replace(path + '.part', path)
        return None

    def write_json(self, code, n, r, kind, body):
        """inbox/<CODE>_<n>.json, whole or not at all. The trusted fields are set last, over anything in the request."""
        body.pop('_untrusted', None)
        body = dict({'_untrusted': safety.UNTRUSTED}, **body)
        at = r.get('at')
        body.update({'type': kind, 'code': code, 'n': n, 'by': safety.clean_text(r.get('by') or '?', 40), 'uid': r['uid'],
                     'at': at if isinstance(at, (int, float)) else None})
        os.makedirs(INBOX, exist_ok=True)
        base = os.path.join(INBOX, '%s_%d' % (code, n))      # code passed valid_code, n is a whole number: no way out of inbox
        with open(base + '.json.part', 'w', encoding='utf-8') as f:
            json.dump(body, f, indent=1)
        os.replace(base + '.json.part', base + '.json')     # appears whole, so have() never reads half a file
        return base, body

    def save_text(self, code, n, r):
        """An edit or ask request: no picture, just the .json. Prints EDIT/ASK <CODE> <n> <json path>."""
        kind = r['type']
        base, body = self.write_json(code, n, r, kind, safety.load_json_text(r.get('j'), 20000))
        self.saved += 1
        if kind == 'edit':
            try:
                return self.edit(code, n, base + '.json', body)
            except Exception as e:      # the .json is saved (have() is true), so the EDIT line must still go out
                log('AUTO %s %d FAIL %s' % (code, n, mask(e, self.auth)))
                log('EDIT %s %d %s' % (code, n, base + '.json'))
                return
        sub = body.get('sub') if kind == 'ask' else None
        if sub == 'move':
            log('MOVE %s %d %s' % (code, n, base + '.json'))
            self.ack(code, ACK['edit'])
            return
        log('%s %s %d %s' % (kind.upper(), code, n, base + '.json'))
        self.ack(code, ACK.get(kind))

    def ack(self, code, text, done=False):
        """A short Claude chat message; "Claude is building..." stays (done=True clears it). Never raises; a failure only logs WARN."""
        if not self.acks or not text:
            return
        try:
            import post_model
            e = post_model.post_chat(self.db, code, text, keep_wait=not done)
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
        if r is None:      # a gap: the rules refused that one (two within 3 s). A request is written whole, so it is not just late.
            return
        if not isinstance(r, dict):
            raise ValueError('request %s %d is not a record' % (code, n))
        who = self.sender(r)
        if not who:
            self.refused += 1
            log('SKIPPED %s %d the sender is not on the list' % (code, n))
            return
        if self.only_owner_now() and not who[1]:
            self.refused += 1
            log('SKIPPED %s %d only the owner is served right now' % (code, n))
            self.ack(code, 'Claude is only answering Mike right now.', done=True)
            return
        text = r.get('type') in TEXT_KINDS
        data = None if text else self.picture(code, n, r)      # a broken picture does not use up the cap
        over = self.over_cap(r['uid'])
        if over:
            self.refused += 1
            log('SKIPPED %s %d %s' % (code, n, over))
            self.ack(code, 'That is a lot of requests for one hour. Try again a bit later.', done=True)
            return
        if text:
            return self.save_text(code, n, r)
        body = safety.load_json_text(r.get('j'))
        kind = 'markup' if r.get('type') == 'markup' or body.get('type') == 'markup' else 'sketch'
        base, body = self.write_json(code, n, r, kind, body)
        with open(base + '.png', 'wb') as f:      # picture last: its presence means "done"
            f.write(data)
        self.saved += 1
        log('%s %s %d %s' % (kind.upper(), code, n, base + '.png'))
        self.ack(code, ACK.get(kind))

    def picture(self, code, n, r):
        png = r.get('png')
        if not isinstance(png, str):
            raise ValueError('request %s %d has no picture' % (code, n))
        if len(png) >= 5000000 or not png.startswith('data:image/png;base64,'):
            raise ValueError('request %s %d: picture is too big or not a PNG data URL' % (code, n))
        data = base64.b64decode(png.split(',', 1)[1])
        if not data.startswith(b'\x89PNG\r\n\x1a\n') or data[12:16] != b'IHDR':
            raise ValueError('request %s %d: picture bytes are not PNG' % (code, n))
        w, h = int.from_bytes(data[16:20], 'big'), int.from_bytes(data[20:24], 'big')
        if not (0 < w <= MAX_PX and 0 < h <= MAX_PX and w * h <= 40000000):
            raise ValueError('request %s %d: picture is %d x %d px, over the limit' % (code, n, w, h))
        return data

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
                if not safety.valid_code(code) or not isinstance(v, dict):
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
                if n - self.seen[code] > MAX_BEHIND:      # a jump in the number: only the newest few
                    log('WARN room %s jumped to request %d: only the last %d are fetched' % (code, n, MAX_BEHIND))
                    self.seen[code] = n - MAX_BEHIND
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
    acks, auto, only_owner, cap_user, cap_total = True, True, False, 20, 60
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
        elif a == '--only-owner':
            only_owner = True
        elif a == '--cap-user':
            cap_user = int(argv[i + 1]); i += 1
        elif a == '--cap-total':
            cap_total = int(argv[i + 1]); i += 1
        elif a in ('-h', '--help'):
            print(__doc__); return 0
        else:
            c = re.sub(r'[^A-Z0-9]', '', a.upper())
            if not safety.valid_code(c):
                log('ERROR not a room code: %s' % a); return 2
            codes.append(c)
        i += 1
    secret = safety.secret_for(db, SECRET_FILE)
    if not secret:
        log('NOTE no database secret for this address (%s): without it the rules let this script read nothing.' % SECRET_FILE)
        log('DONE (nothing watched)')
        return 2
    w = Watcher(db, codes, recent, secret, acks, auto, only_owner, cap_user, cap_total)
    log('Watching %s for Napkin Sketch requests (%s%s), every %.1f s. Saving to %s' %
        (w.db, ', '.join(codes) if codes else 'all rooms', ', with secret' if secret else '', interval, INBOX))
    log('    "Got it" replies %s; auto edits %s' % ('on' if acks else 'off', 'on' if auto else 'off'))
    log('    %s; at most %d requests an hour per person, %d in all' % ('ONLY THE OWNER is served' if w.only_owner_now() else 'everyone on the list is served', cap_user, cap_total))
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
    log('DONE (%d saved, %d errors, %d skipped)' % (w.saved, w.errors, w.refused))
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
