"""Napkin Sketch - send a cleaned-up model to a room (home PC helper). Python stdlib only.

    python post_model.py <CODE> <spec.json> [--db URL]

Writes the spec to napkin/rooms/<CODE>/model. Everyone in the room sees it in blue, with its "note".
Spec format (same as v1 model.json): {"name", "units": "mm", "note", "parts": [{"type": "extrude",
  "outline": [[x,y],...] or "circle": {"cx","cy","r"}, "holes": [...], "depth", "color", "z"}]}
Env NAPKIN_DB overrides the database address; NAPKIN_DB_AUTH (optional) is sent as ?auth=...
"""
import json, os, re, sys, time, urllib.parse, urllib.request

DEFAULT_DB = 'https://family-games-c7db4-default-rtdb.firebaseio.com'
CODE_RE = re.compile(r'^([A-Z]{4}|TEST[A-Z0-9]{2,12})$')


def log(msg):
    print(msg, flush=True)


def check_spec(spec):
    if not isinstance(spec, dict):
        return 'the file is not a JSON object'
    parts = spec.get('parts')
    if not isinstance(parts, list) or not parts:
        return 'no "parts" list'
    for i, p in enumerate(parts):
        if not isinstance(p, dict):
            return 'part %d is not an object' % i
        if 'outline' in p:
            o = p['outline']
            if not isinstance(o, list) or len(o) < 3 or not all(isinstance(q, list) and len(q) == 2 for q in o):
                return 'part %d: outline must be 3 or more [x, y] points' % i
        elif 'circle' in p:
            c = p['circle']
            if not isinstance(c, dict) or not all(isinstance(c.get(k), (int, float)) for k in ('cx', 'cy', 'r')):
                return 'part %d: circle needs cx, cy, r' % i
        else:
            return 'part %d has no outline or circle' % i
        if 'depth' in p and not isinstance(p['depth'], (int, float)):
            return 'part %d: depth must be a number' % i
    return None


def main(argv):
    db = os.environ.get('NAPKIN_DB', DEFAULT_DB)
    args = []
    i = 0
    while i < len(argv):
        if argv[i] == '--db':
            db = argv[i + 1]; i += 1
        else:
            args.append(argv[i])
        i += 1
    if len(args) != 2:
        log(__doc__); log('DONE (nothing sent)'); return 2
    code = re.sub(r'[^A-Z0-9]', '', args[0].upper())
    if not CODE_RE.match(code):
        log('ERROR not a room code: %s' % args[0]); log('DONE (nothing sent)'); return 2
    log('1/3 reading %s' % args[1])
    try:
        with open(args[1], encoding='utf-8') as f:
            spec = json.load(f)
    except Exception as e:
        log('ERROR could not read the spec: %s' % e); log('DONE (nothing sent)'); return 1
    bad = check_spec(spec)
    if bad:
        log('ERROR spec: %s' % bad); log('DONE (nothing sent)'); return 1
    spec['posted_at'] = int(time.time() * 1000)
    body = json.dumps(spec).encode('utf-8')
    auth = os.environ.get('NAPKIN_DB_AUTH')
    url = '%s/napkin/rooms/%s/model.json%s' % (db.rstrip('/'), code, ('?' + urllib.parse.urlencode({'auth': auth})) if auth else '')
    log('2/3 sending %d bytes to room %s' % (len(body), code))
    try:
        req = urllib.request.Request(url, data=body, method='PUT', headers={'Content-Type': 'application/json', 'User-Agent': 'napkin-sketch-poster'})
        with urllib.request.urlopen(req, timeout=20) as r:
            r.read()
    except Exception as e:
        log('ERROR sending: %s' % e); log('DONE (not sent)'); return 1
    log('3/3 sent: room %s now shows "%s" (%d parts)' % (code, spec.get('name', 'model'), len(spec['parts'])))
    log('DONE')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
