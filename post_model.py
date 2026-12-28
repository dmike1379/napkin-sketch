"""Napkin Sketch - send a cleaned-up model to a room (home PC helper). Python stdlib only.

    python post_model.py <CODE> <spec.json> [--db URL]
    python post_model.py <CODE> --mesh part.glb|part.stl [--name NAME] [--note TEXT] [--features F.json] [--db URL]
    python post_model.py <CODE> --parts "Body=models/a.stl:#ffffff,Base=models/b.stl:#1f4fd8,Syringe=models/s.stl:#cfe8ff:0.4"
                         [--out models/x.glb] [--name NAME] [--note TEXT]   (one model, a named colored part per file: N-96)
    python post_model.py --parts "..." --out models/x.glb       (no room code: build the GLB only, nothing is sent)
    python post_model.py <CODE> --reply "text" [--feature f2] [--options "A text|B text"] [--keep-wait] [--db URL]
                                                                                      (a chat message, no model)
    python post_model.py --register <CODE> models/<code>_<n>.py [--name NAME] [--note TEXT]
                                    (no network) after building a part with the PARAMS convention: later number edits
                                    from the page are rebuilt by the watcher in seconds (rebuild.py). Run the script first.
    Any model post can also carry --reply "text" [--feature f2] [--options "..."].

Writes the model to napkin/rooms/<CODE>/model (and clears the room's "Claude is building..." marker). Everyone in the room sees it, with its "note".
Spec mode: the parts spec below, shown in blue. Mesh mode: {name, note, units: "mm", mesh: {format, data (base64)}};
a GLB keeps its own colors, an STL shows blue.
Parts (N-96): --parts "Name=file:#rrggbb[:opacity],..." (.stl or a single-part .glb each; opacity 0.05-1, under 1 = see-through)
writes ONE GLB (parts_glb.py: one named node, mesh and material per part, extras.napkin_part) to --out (default
models/<CODE>_parts.glb) and posts it like --mesh; the page lists the parts (swatch, name, eye; tap a name to show only it).
Parts keep their own coordinates (one shared frame, mm, Z up). Over the size limit, closed parts are decimated; if that is not
enough, it stops with an error and sends nothing. --parts needs numpy (and manifold3d for smooth shading and decimation).
A multi-part GLB built elsewhere posts with --mesh as it is (its top-level nodes are the parts).
Features (the feature tree + property panel in the page): --features F.json, a list of {id, type, name, detail, params}
(type: revolve|extrude|cut|hole|fillet|chamfer|draft|pattern|boolean|other; params: flat {key: number|text|true/false}).
--reply posts a message from Claude to the room's chat (napkin/rooms/<CODE>/chat/<key> = {who: "Claude", text, at, feature?})
and clears "Claude is building/thinking..." (unless --keep-wait).
--options "A text|B text" (with --reply) turns the question into answer buttons: the chat message gets options = ["A text",
"B text"] (split on |, blanks dropped, at most 8, each at most 200 characters). The pen holder taps one (or "Type your own");
the answer comes back as an ASK request whose .json has "answers": <the chat key of this message> and no feature.
Without --features, --mesh uses <mesh>.features.json
when cad_kit wrote one beside the mesh. Works in spec mode too (otherwise the page lists Extrude1..n from the parts). The file must be under 3 MB (about 4 MB as base64).
Spec format (same as v1 model.json): {"name", "units": "mm", "note", "parts": [{"type": "extrude",
  "outline": [[x,y],...] or "circle": {"cx","cy","r"}, "holes": [...], "depth", "color", "z"}]}
Env NAPKIN_DB overrides the database address; posting needs the database secret
(.secret/db_secret.txt or env NAPKIN_DB_AUTH; sent only to the project database, never printed).
"""
import base64, json, os, re, struct, sys, time, urllib.parse, urllib.request
import safety

DEFAULT_DB = safety.DEFAULT_DB
MESH_MAX_BYTES = 3 * 1024 * 1024      # base64 makes it 4/3 bigger: keeps the model node under ~4 MB


def log(msg):
    print(msg if msg is __doc__ else safety.one_line(msg), flush=True)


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


FEATURE_TYPES = ('revolve', 'extrude', 'cut', 'hole', 'fillet', 'chamfer', 'draft', 'pattern', 'boolean', 'other')


def clean_features(v):
    if not isinstance(v, list):
        raise ValueError('the features file must be a JSON list')
    out = []
    for i, f in enumerate(v[:80]):
        if not isinstance(f, dict):
            raise ValueError('feature %d is not an object' % i)
        t = str(f.get('type') or 'other').lower()
        o = {'id': re.sub(r'[^A-Za-z0-9_-]', '', str(f.get('id') or 'f%d' % (i + 1)))[:12] or 'f%d' % (i + 1),
             'type': t if t in FEATURE_TYPES else 'other', 'name': str(f.get('name') or 'Feature%d' % (i + 1))[:40],
             'detail': str(f.get('detail') or '')[:80]}
        p = clean_params(f.get('params'))
        if p:
            o['params'] = p
        out.append(o)
    return out


def clean_params(p):
    """Flat params only: up to 16 keys, values number / short text / true-false (lists and objects dropped)."""
    if not isinstance(p, dict):
        return {}
    out = {}
    for k, v in list(p.items())[:16]:
        k = re.sub(r'[^A-Za-z0-9_]', '', str(k))[:24]
        if not k:
            continue
        if isinstance(v, bool) or (isinstance(v, (int, float)) and v == v and abs(v) < 1e9):
            out[k] = v
        elif isinstance(v, str):
            out[k] = v[:80]
    return out


def chat_key():
    """A unique chat key that sorts by time and is never a plain number (the database would make a list of those)."""
    return 'c%013d%s' % (int(time.time() * 1000), os.urandom(3).hex())


MAX_OPTIONS = 8


def parse_options(text):
    """--options "A|B|C" -> ['A', 'B', 'C'] (blanks dropped, at most 8, each at most 200 characters)."""
    return [o.strip()[:200] for o in str(text or '').split('|') if o.strip()][:MAX_OPTIONS]


def chat_message(text, feature=None, options=None):
    m = {'who': 'Claude', 'text': str(text)[:2000], 'at': int(time.time() * 1000)}
    if feature:
        m['feature'] = re.sub(r'[^A-Za-z0-9_-]', '', str(feature))[:12]
    if options:
        m['options'] = list(options)
    return m


def mesh_model(path, name=None, note=None):
    """Read a .glb or .stl and make the mesh model node. Returns (model, error)."""
    ext = os.path.splitext(path)[1].lower()
    if ext not in ('.glb', '.stl'):
        return None, 'the mesh must be a .glb or .stl file'
    with open(path, 'rb') as f:
        data = f.read()
    if len(data) > MESH_MAX_BYTES:
        return None, 'the mesh file is %.1f MB; keep it under %d MB (fewer segments)' % (len(data) / 1e6, MESH_MAX_BYTES // (1024 * 1024))
    if ext == '.glb' and data[:4] != b'glTF':
        return None, 'the .glb file does not start with glTF'
    if ext == '.stl' and len(data) < 84 and not data.lstrip().lower().startswith(b'solid'):
        return None, 'the .stl file is too short'
    model = {'name': name or os.path.splitext(os.path.basename(path))[0], 'note': note or '', 'units': 'mm',
             'mesh': {'format': ext[1:], 'data': base64.b64encode(data).decode('ascii')}}
    return model, None


def glb_part_names(data):
    """The part names in GLB bytes (for the log): nodes with extras.napkin_part, else the scene's top-level nodes."""
    try:
        jl = struct.unpack_from('<I', data, 12)[0]
        g = json.loads(data[20:20 + jl].decode('utf-8'))
        nodes = g.get('nodes') or []
        tagged = [str(n.get('name') or '') for n in nodes if isinstance((n.get('extras') or {}).get('napkin_part'), dict)]
        if tagged:
            return tagged
        sc = (g.get('scenes') or [{}])[0]
        return [str(nodes[i].get('name') or 'Part %d' % (k + 1)) for k, i in enumerate(sc.get('nodes') or []) if isinstance(i, int) and 0 <= i < len(nodes)]
    except Exception:
        return []


def build_parts(text, out, log=log):
    """--parts: write the one multi-part GLB (parts_glb.py). Returns (path, error)."""
    try:
        import parts_glb
    except ImportError as e:
        return None, '--parts needs numpy (pip install numpy manifold3d): %s' % e
    try:
        parts = parts_glb.parse_parts(text)
        info = parts_glb.build(parts, out, MESH_MAX_BYTES, log=log)
    except parts_glb.PartsError as e:
        return None, str(e)
    except Exception as e:
        return None, 'could not build the parts GLB: %s' % e
    log('    wrote %s: %d parts, %d KB%s' % (out, len(info['parts']), info['bytes'] // 1024,
        (', decimated to %g %% of each part\'s size (%s)' % (info['decimated_pct'], ', '.join('%s %d -> %d triangles' % (p['name'], p['triangles_in'], p['triangles'])
                                                                       for p in info['parts'] if p['triangles'] != p['triangles_in']))) if info['decimated_pct'] else ''))
    return out, None


LAST_DIR = os.environ.get('NAPKIN_LAST_DIR') or os.path.join(os.environ.get('NAPKIN_INBOX') or os.path.join(os.path.dirname(os.path.abspath(__file__)), 'inbox'), 'last_posted')


def keep_last(code, model):
    """N-109: a copy of the model just posted to a room (inbox/last_posted/<CODE>.json: on this PC only, never in the repo),
    so "Bring back Claude's last model" (watch_rooms.py RESTORE) can post it again after a Start over. Quiet: never stops a post."""
    try:
        if not safety.valid_code(code) or not isinstance(model, dict):
            return
        os.makedirs(LAST_DIR, exist_ok=True)
        path = os.path.join(LAST_DIR, code + '.json')
        with open(path + '.part', 'w', encoding='utf-8') as f:
            json.dump(model, f)
        os.replace(path + '.part', path)
    except Exception:
        pass


def last_posted(code):
    """The model last posted to this room from this PC (see keep_last), or None."""
    try:
        if not safety.valid_code(code):
            return None
        with open(os.path.join(LAST_DIR, code + '.json'), encoding='utf-8') as f:
            m = json.load(f)
        return m if isinstance(m, dict) else None
    except (OSError, ValueError):
        return None


def patch_room(db, code, patch, auth=None, timeout=20):
    """One PATCH on napkin/rooms/<CODE> (keys may be paths like chat/<key>). Quiet: returns None, or the error text
    (the auth value hidden). auth=None uses the database secret: the rules let only the secret post models and Claude's messages."""
    auth = safety.secret_for(db) if auth is None else auth
    url = '%s/napkin/rooms/%s.json%s' % (db.rstrip('/'), code, ('?' + urllib.parse.urlencode({'auth': auth})) if auth else '')
    try:
        req = urllib.request.Request(url, data=json.dumps(patch).encode('utf-8'), method='PATCH',
                                     headers={'Content-Type': 'application/json', 'User-Agent': 'napkin-sketch-poster'})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            r.read()
    except Exception as e:
        return safety.mask(e, auth)
    if isinstance(patch.get('model'), dict):
        keep_last(code, patch['model'])
    return None


def post_chat(db, code, text, keep_wait=True, feature=None, timeout=5):
    """A short Claude chat message (the watcher's "Got it - building..."). Never raises: returns None or the error text."""
    try:
        patch = {'chat/' + chat_key(): chat_message(text, feature)}
        if not keep_wait:
            patch['wait'] = None
        return patch_room(db, code, patch, timeout=timeout)
    except Exception as e:
        return str(e)


def mesh_patch(mesh, name=None, note=None, reply=None, feature=None, feats=None):
    """The room PATCH for a mesh post (model + wait cleared + optional chat). Returns (patch, error)."""
    model, bad = mesh_model(mesh, name, note)
    if bad:
        return None, bad
    feats = feats or (mesh + '.features.json' if os.path.exists(mesh + '.features.json') else None)
    if feats:
        with open(feats, encoding='utf-8') as f:
            model['features'] = clean_features(json.load(f))
    model['posted_at'] = int(time.time() * 1000)
    patch = {'model': model, 'wait': None}
    if reply is not None:
        patch['chat/' + chat_key()] = chat_message(reply, feature)
    return patch, None


def register_main(argv):
    """post_model.py --register CODE script.py [--name NAME] [--note TEXT]"""
    import rebuild
    args, name, note, i = [], None, None, 0
    while i < len(argv):
        if argv[i] == '--name':
            name = argv[i + 1]; i += 1
        elif argv[i] == '--note':
            note = argv[i + 1]; i += 1
        elif argv[i] != '--register':
            args.append(argv[i])
        i += 1
    if len(args) != 2:
        log('usage: python post_model.py --register <CODE> models/<code>_<n>.py [--name NAME] [--note TEXT]'); log('DONE (nothing registered)'); return 2
    try:
        code, e = rebuild.register(args[0], args[1], name, note)
    except Exception as ex:
        log('ERROR register: %s' % ex); log('DONE (nothing registered)'); return 1
    n = sum(len(v) for v in e['params'].values())
    log('registered %s -> %s (%s), %d editable value%s on %d feature%s in %s' % (code, e['script'], e['glb'], n, '' if n == 1 else 's',
        len(e['params']), '' if len(e['params']) == 1 else 's', rebuild.registry_path()))
    for fid, m in sorted(e['params'].items()):
        log('    %s: %s' % (fid, ', '.join('%s=%s' % kv for kv in sorted(m.items()))))
    log('DONE')
    return 0


def main(argv):
    if '--register' in argv:
        return register_main(argv)
    db = os.environ.get('NAPKIN_DB', DEFAULT_DB)
    args, mesh, name, note, feats, reply, feature, keep_wait, options = [], None, None, None, None, None, None, False, None
    parts, out = None, None
    i = 0
    while i < len(argv):
        if argv[i] == '--parts':
            parts = argv[i + 1]; i += 1
        elif argv[i] == '--out':
            out = argv[i + 1]; i += 1
        elif argv[i] == '--reply':
            reply = argv[i + 1]; i += 1
        elif argv[i] == '--options':
            options = argv[i + 1]; i += 1
        elif argv[i] == '--feature':
            feature = argv[i + 1]; i += 1
        elif argv[i] == '--keep-wait':
            keep_wait = True
        elif argv[i] == '--db':
            db = argv[i + 1]; i += 1
        elif argv[i] == '--mesh':
            mesh = argv[i + 1]; i += 1
        elif argv[i] == '--name':
            name = argv[i + 1]; i += 1
        elif argv[i] == '--features':
            feats = argv[i + 1]; i += 1
        elif argv[i] == '--note':
            note = argv[i + 1]; i += 1
        else:
            args.append(argv[i])
        i += 1
    if parts is not None:
        if mesh:
            log('ERROR use --parts or --mesh, not both'); log('DONE (nothing sent)'); return 2
        if len(args) > 1 or (not args and not out):
            log('ERROR --parts needs a room code, or --out FILE.glb to build only'); log('DONE (nothing sent)'); return 2
        pcode = re.sub(r'[^A-Z0-9]', '', args[0].upper()) if args else None
        if pcode is not None and not safety.valid_code(pcode):
            log('ERROR not a room code: %s' % args[0]); log('DONE (nothing sent)'); return 2
        out = out or os.path.join('models', '%s_parts.glb' % pcode)
        if not out.lower().endswith('.glb'):
            log('ERROR --out must be a .glb file'); log('DONE (nothing sent)'); return 2
        log('0/3 building the parts GLB %s' % out)
        mesh, bad = build_parts(parts, out)
        if bad:
            log('ERROR parts: %s' % bad); log('DONE (nothing sent)'); return 1
        if pcode is None:
            log('DONE (built %s; not sent: no room code)' % out); return 0
    reply_only = reply is not None and not mesh and len(args) == 1
    if reply is not None and not str(reply).strip():
        log('ERROR --reply needs some text'); log('DONE (nothing sent)'); return 2
    if options is not None:
        if reply is None:
            log('ERROR --options goes with --reply "question" (the buttons answer that message)'); log('DONE (nothing sent)'); return 2
        options = parse_options(options)
        if not options:
            log('ERROR --options needs at least one answer, like "Thicker wall|Bigger fillet"'); log('DONE (nothing sent)'); return 2
    if not reply_only and len(args) != (1 if mesh else 2):
        log(__doc__); log('DONE (nothing sent)'); return 2
    code = re.sub(r'[^A-Z0-9]', '', args[0].upper())
    if not safety.valid_code(code):
        log('ERROR not a room code: %s' % args[0]); log('DONE (nothing sent)'); return 2
    if reply_only:
        log('1/3 a chat reply from Claude%s%s' % (' about %s' % feature if feature else '', ' with %d answer buttons' % len(options) if options else ''))
        return send(db, code, {'chat/' + chat_key(): chat_message(reply, feature, options)} if keep_wait else
                    {'chat/' + chat_key(): chat_message(reply, feature, options), 'wait': None}, 'a chat reply (%d characters)' % len(reply))
    src = mesh or args[1]
    log('1/3 reading %s' % src)
    if mesh:
        try:
            spec, bad = mesh_model(mesh, name, note)
        except Exception as e:
            log('ERROR could not read the mesh: %s' % e); log('DONE (nothing sent)'); return 1
        if bad:
            log('ERROR mesh: %s' % bad); log('DONE (nothing sent)'); return 1
        names = glb_part_names(base64.b64decode(spec['mesh']['data'])) if spec['mesh']['format'] == 'glb' else []
        if len(names) > 1:
            log('    %d parts: %s' % (len(names), ', '.join(safety.one_line(n)[:40] for n in names[:12]) + (' ...' if len(names) > 12 else '')))
        if parts is not None and not name:
            spec['name'] = 'Parts (%d)' % len(names)
    else:
        try:
            with open(src, encoding='utf-8') as f:
                spec = json.load(f)
        except Exception as e:
            log('ERROR could not read the spec: %s' % e); log('DONE (nothing sent)'); return 1
        bad = check_spec(spec)
        if bad:
            log('ERROR spec: %s' % bad); log('DONE (nothing sent)'); return 1
        if name: spec['name'] = name
        if note: spec['note'] = note
    if feats is None and mesh and os.path.exists(mesh + '.features.json'):
        feats = mesh + '.features.json'
    if feats:
        try:
            with open(feats, encoding='utf-8') as f:
                fl = clean_features(json.load(f))
        except Exception as e:
            log('ERROR features: %s' % e); log('DONE (nothing sent)'); return 1
        spec['features'] = fl
        log('    with %d features from %s' % (len(fl), feats))
    spec['posted_at'] = int(time.time() * 1000)
    # one PATCH on the room: the model, and the "Claude is building..." marker (wait) cleared in the same write
    patch = {'model': spec, 'wait': None}
    if reply is not None:
        patch['chat/' + chat_key()] = chat_message(reply, feature, options)
    what = ('%s mesh, %d KB' % (spec['mesh']['format'].upper(), len(spec['mesh']['data']) // 1024)) if mesh else '%d parts' % len(spec['parts'])
    return send(db, code, patch, '"%s" (%s)%s' % (spec.get('name', 'model'), what, ' with a chat reply' if reply is not None else ''))


def send(db, code, patch, what):
    """One PATCH on napkin/rooms/<CODE> (keys may be paths like chat/<key>)."""
    log('2/3 sending %d bytes to room %s' % (len(json.dumps(patch).encode('utf-8')), code))
    err = patch_room(db, code, patch)
    if err is not None:
        log('ERROR sending: %s' % err); log('DONE (not sent)'); return 1
    log('3/3 sent: room %s now shows %s' % (code, what))
    log('DONE')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
