"""Napkin Sketch - instant number edits (home PC helper). Python stdlib only (the part script itself uses cad_kit).

When someone changes a number in the page's feature panel ("Ask Claude to apply"), the watcher saves inbox/<CODE>_<n>.json
(type edit). If that room's part is registered in models/parts.json and every changed number is bound to a PARAMS value
of its script, this rebuilds it with no Claude in the loop, in a few seconds:
    1. copies models/<code>_<v>.py to models/<code>_<v+1>.py with the new values written into PARAMS
    2. runs it (PYTHONPATH=., timeout 60 s): cad_kit.finish() writes <CODE>_<v+1>.glb/.stl and prints REPORT
    3. posts the mesh to the room with the chat reply "Fillet1 R4 -> R5 done (auto)" and updates parts.json
It prints one line:  AUTO <CODE> <n> OK <glb> <seconds>   or   AUTO <CODE> <n> SKIP|FAIL <reason>   then DONE.
SKIP (exit 3): the edit does not map (text typed, a value not bound, a stale old value, part not registered).
FAIL (exit 1): the build broke, timed out, or the part is not closed; the new files are removed. Either way Claude takes it.

Registry models/parts.json (env NAPKIN_MODELS: another models folder, for tests):
    {CODE: {script, glb, name, note, version, params: {feature_id: {page_param: PARAMS_NAME}}, updated}}
    script/glb are relative to this folder when inside it. params comes from the "bind" entries cad_kit writes to
    <glb>.features.json (k.bind), so registering needs no hand-written map.
Register after building:  python post_model.py --register <CODE> models/<code>_<n>.py --name "<CODE> - part" --note "..."

Usage:
    python rebuild.py inbox/<CODE>_<n>.json [--db URL] [--timeout S] [--check]
    --check   only say whether it would run (SKIP reason or "OK would build"), no files, no network
Room data only ever supplies numbers: names come from the registered part, and the new script must be the same program as the
old one apart from the numbers in PARAMS (same_code), or it is not run.
Env: NAPKIN_DB (database), NAPKIN_DB_AUTH (as post_model), NAPKIN_REBUILD_TIMEOUT (seconds, default 60).
"""
import ast, json, math, os, re, subprocess, sys, time
import safety

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_DB = safety.DEFAULT_DB
MAX_VALUE = 10000      # mm or degrees: a bigger number goes to Claude


def log(msg):
    print(safety.one_line(msg), flush=True)


class Skip(Exception):
    """The edit does not map to a registered PARAMS value: Claude does it."""


# ---------------------------------------------------------------- registry
def models_dir():
    return os.environ.get('NAPKIN_MODELS') or os.path.join(HERE, 'models')


def registry_path():
    return os.path.join(models_dir(), 'parts.json')


def load_registry():
    p = registry_path()
    if not os.path.exists(p):
        return {}
    with open(p, encoding='utf-8') as f:
        v = json.load(f)
    if not isinstance(v, dict):
        raise ValueError('%s is not a JSON object' % p)
    return v


def save_registry(reg):
    p = registry_path()
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p + '.part', 'w', encoding='utf-8') as f:
        json.dump(reg, f, indent=1, sort_keys=True)
    os.replace(p + '.part', p)


def rel(path):
    """Relative to this folder when inside it (forward slashes), else absolute."""
    a = os.path.abspath(path)
    try:
        r = os.path.relpath(a, HERE)
    except ValueError:
        return a
    return a if r.startswith('..') else r.replace('\\', '/')


def full(path):
    return path if os.path.isabs(path) else os.path.join(HERE, path)


# ---------------------------------------------------------------- PARAMS in a script
def read_params(src):
    """(PARAMS dict, first line, last line) of the top-level PARAMS = {...} literal. ValueError when there is none."""
    tree = ast.parse(src)
    for node in tree.body:
        if isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and t.id == 'PARAMS' for t in node.targets):
            v = ast.literal_eval(node.value)
            if not isinstance(v, dict):
                raise ValueError('PARAMS is not a dict')
            for k, x in v.items():
                if not isinstance(k, str) or isinstance(x, bool) or not isinstance(x, (int, float)):
                    raise ValueError('PARAMS must be {"NAME": number}; %r is not' % (k,))
            return v, node.lineno, node.end_lineno
    raise ValueError('no PARAMS = {...} at the top of the script')


def _numtext(v):
    if isinstance(v, int):
        return str(v)
    return repr(float(v))


def set_params(src, new):
    """The script text with PARAMS values replaced (comments and layout kept). Checked by reading it back."""
    old, a, b = read_params(src)
    lines = src.splitlines(True)
    block = ''.join(lines[a - 1:b])
    for name, v in new.items():
        if name not in old:
            raise ValueError('%s is not in PARAMS' % name)
        if isinstance(old[name], float):
            v = float(v)          # a float stays a float (12 -> 12.0), so later edits are not forced to whole numbers
        pat = re.compile(r'''((["'])%s\2\s*:\s*)([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)''' % re.escape(name))
        block, k = pat.subn(lambda m: m.group(1) + _numtext(v), block, count=1)
        if k != 1:
            raise ValueError('could not find the number for %s in PARAMS' % name)
    out = ''.join(lines[:a - 1]) + block + ''.join(lines[b:])
    got = read_params(out)[0]
    want = dict(old, **new)
    if any(not close(got[k], want[k]) for k in want):
        raise ValueError('PARAMS did not read back as written')
    return out


def close(a, b):
    return abs(float(a) - float(b)) <= 1e-3 + 1e-6 * abs(float(b))


# ---------------------------------------------------------------- register
def binds_from_features(path):
    """{feature_id: {page_param: PARAMS_NAME}} from the "bind" entries cad_kit wrote, plus the shown values."""
    with open(path, encoding='utf-8') as f:
        feats = json.load(f)
    binds, shown = {}, {}
    for ft in feats if isinstance(feats, list) else []:
        if isinstance(ft, dict) and isinstance(ft.get('bind'), dict) and ft['bind']:
            binds[str(ft.get('id'))] = {str(k): str(v) for k, v in ft['bind'].items()}
            shown[str(ft.get('id'))] = ft.get('params') or {}
    return binds, shown


def out_glb(script):
    """cad_kit.finish(part, __file__): models/zrsm_3.py -> models/ZRSM_3.glb"""
    return os.path.join(os.path.dirname(os.path.abspath(script)), os.path.splitext(os.path.basename(script))[0].upper() + '.glb')


def register(code, script, name=None, note=None, reg=None):
    """Add or update CODE in parts.json. Returns (code, entry). Raises ValueError with a plain reason."""
    code = re.sub(r'[^A-Z0-9]', '', str(code).upper())
    if not safety.valid_code(code):
        raise ValueError('not a room code: %s' % code)
    script = full(script)
    if not os.path.exists(script):
        raise ValueError('no such script: %s' % script)
    with open(script, encoding='utf-8') as f:
        P = read_params(f.read())[0]
    glb = out_glb(script)
    if not os.path.exists(glb + '.features.json'):
        raise ValueError('%s is missing: run the script first (PYTHONPATH=. python %s); it must end with k.finish(part, __file__)'
                         % (rel(glb) + '.features.json', rel(script)))
    binds, shown = binds_from_features(glb + '.features.json')
    if not binds:
        raise ValueError('no k.bind(...) in the features: bind feature values to PARAMS so edits can map')
    for fid, m in binds.items():
        for key, var in m.items():
            if var not in P:
                raise ValueError('%s %s is bound to %s, which is not in PARAMS' % (fid, key, var))
            if not isinstance(shown[fid].get(key), (int, float)) or not close(shown[fid][key], P[var]):
                raise ValueError('%s %s shows %r but PARAMS %s is %r: run the script again' % (fid, key, shown[fid].get(key), var, P[var]))
    reg = load_registry() if reg is None else reg
    old = reg.get(code) or {}
    m = re.search(r'_(\d+)$', os.path.splitext(os.path.basename(script))[0])
    entry = {'script': rel(script), 'glb': rel(glb), 'name': name or old.get('name') or '%s part' % code,
             'note': note if note is not None else old.get('note', ''), 'version': int(m.group(1)) if m else 1,
             'params': binds, 'updated': time.strftime('%Y-%m-%d %H:%M:%S')}
    reg[code] = entry
    save_registry(reg)
    return code, entry


# ---------------------------------------------------------------- plan an edit
def _isnum(v):
    return not isinstance(v, bool) and isinstance(v, (int, float)) and math.isfinite(v)


def plan(edit, reg=None):
    """(code, entry, script text, {PARAMS_NAME: new}, [(page_param, old, new)]) or raise Skip(reason)."""
    if not isinstance(edit, dict) or edit.get('type') != 'edit':
        raise Skip('not an edit request')
    code = str(edit.get('code') or '')
    if not safety.valid_code(code) or type(edit.get('n')) is not int:
        raise Skip('bad room code or request number')
    if str(edit.get('text') or '').strip():
        raise Skip('the edit has typed words')
    ch = edit.get('changes')
    if not isinstance(ch, dict) or not ch:
        raise Skip('no number changes')
    reg = load_registry() if reg is None else reg
    entry = reg.get(code)
    if not isinstance(entry, dict):
        raise Skip('part %s is not registered' % code)
    fid = str((edit.get('feature') or {}).get('id') or '')
    fmap = (entry.get('params') or {}).get(fid)
    if not fmap:
        raise Skip('no editable values on that feature')      # never repeat room text here
    script = full(entry.get('script') or '')
    try:
        with open(script, encoding='utf-8') as f:
            src = f.read()
        P = read_params(src)[0]
    except (OSError, ValueError, SyntaxError) as e:
        raise Skip('script %s: %s' % (entry.get('script'), e))
    newest = next_version(script, code) - 1
    if newest > int(entry.get('version') or 0):
        raise Skip('version %d of %s is newer than the registered %s (register it first)' % (newest, code, entry.get('version')))
    new, rows = {}, []
    for key, c in ch.items():
        var = fmap.get(key)
        if not var or var not in P:
            raise Skip('a changed value is not bound to a PARAMS value')
        if not isinstance(c, dict) or not _isnum(c.get('new')) or not _isnum(c.get('old')):
            raise Skip('%s: old/new are not plain numbers' % key)
        if not close(c['old'], P[var]):
            raise Skip('%s was %r on the page but the registered part has %r (a newer build is not registered)' % (key, c['old'], P[var]))
        v = c['new']
        if abs(v) > MAX_VALUE:
            raise Skip('%s is out of range' % key)
        if isinstance(P[var], int):
            if v != int(v):
                raise Skip('%s must be a whole number' % key)
            v = int(v)
        if var in new and not close(new[var], v):
            raise Skip('two values for %s' % var)
        new[var] = v
        rows.append((key, c['old'], v))
    return code, entry, src, new, rows


def _g(v):
    return ('%.4f' % float(v)).rstrip('0').rstrip('.')


def say_change(fname, rows):
    """'Fillet1 R4 -> R5', 'Hole1 Ø5.5 -> Ø6.4', 'Extrude1 depth 20 -> 25'"""
    out = []
    for key, old, new in rows:
        if key == 'radius':
            out.append('R%s -> R%s' % (_g(old), _g(new)))
        elif key == 'dia':
            out.append('Ø%s -> Ø%s' % (_g(old), _g(new)))
        else:
            out.append('%s %s -> %s' % (key, _g(old), _g(new)))
    return '%s %s' % (fname, ', '.join(out))


def feature_name(entry, fid):
    """The feature's name from the registered part's own file. Never from the request: that text is written by someone else, and
    what is said here goes into a script that is run, the log and the chat."""
    try:
        with open(full(entry['glb']) + '.features.json', encoding='utf-8') as f:
            for ft in json.load(f):
                if str(ft.get('id')) == fid:
                    return re.sub(r'[^A-Za-z0-9 _-]', '', str(ft.get('name')))[:40] or fid
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        pass
    return re.sub(r'[^A-Za-z0-9_-]', '', fid)[:12]


def same_code(a, b):
    """True when two scripts are the same program apart from the numbers in PARAMS."""
    def rest(src):
        t = ast.parse(src)
        t.body = [n for n in t.body if not (isinstance(n, ast.Assign) and any(isinstance(x, ast.Name) and x.id == 'PARAMS' for x in n.targets))]
        return ast.dump(t)
    return list(read_params(a)[0]) == list(read_params(b)[0]) and rest(a) == rest(b)


def next_version(script, code):
    d = os.path.dirname(os.path.abspath(script))
    rx = re.compile(r'^%s_(\d+)' % re.escape(code), re.I)
    nums = [int(m.group(1)) for m in (rx.match(f) for f in os.listdir(d)) if m]
    return max(nums + [0]) + 1


# ---------------------------------------------------------------- build and post
def build(edit, db, timeout, reg=None):
    """Returns (code, glb, reply). Raises Skip (no mapping) or RuntimeError (build/post failed; new files removed)."""
    import post_model
    code, entry, src, new, rows = plan(edit, reg)
    script = full(entry['script'])
    v = next_version(script, code)
    new_script = os.path.join(os.path.dirname(script), '%s_%d.py' % (code.lower(), v))
    glb = out_glb(new_script)
    outs = [new_script, glb, glb + '.features.json', glb[:-4] + '.stl', glb[:-4] + '.stl.features.json']
    if any(os.path.exists(p) for p in outs):
        raise Skip('%s already exists' % rel(new_script))
    fid = str((edit.get('feature') or {}).get('id') or '')      # plan() found it in the registry
    what = say_change(feature_name(entry, fid), rows)
    body = set_params(src, new)
    head = '# AUTO (rebuild.py %s): %s, from %s (request %s %s)\n' % (time.strftime('%Y-%m-%d %H:%M'), what, os.path.basename(script), code, edit.get('n'))
    if len(head.splitlines()) != 1 or not same_code(src, head + body):
        raise RuntimeError('the new script would differ in more than its numbers')
    try:
        with open(new_script, 'w', encoding='utf-8') as f:
            f.write(head + body)
        env = dict(os.environ, PYTHONPATH=HERE + os.pathsep + os.environ.get('PYTHONPATH', ''), PYTHONIOENCODING='utf-8')
        env.pop('NAPKIN_DB_AUTH', None)         # the part script never needs the secret
        env.pop('NAPKIN_PARAMS', None)          # the new values are written into the script itself
        try:
            p = subprocess.run([sys.executable, new_script], cwd=HERE, env=env, capture_output=True, text=True,
                               encoding='utf-8', errors='replace', timeout=timeout)
        except subprocess.TimeoutExpired:
            raise RuntimeError('the build took over %g s' % timeout)
        rep = None
        for line in (p.stdout or '').splitlines():
            if line.startswith('REPORT '):
                try:
                    rep = json.loads(line[7:])
                except ValueError:
                    pass
        if rep and not (rep.get('closed') and rep.get('triangles') and rep.get('volume_mm3', 0) > 0):
            raise RuntimeError('the part is not closed or is empty')
        if p.returncode != 0 or not rep or not os.path.exists(glb):
            tail = ((p.stderr or '').strip().splitlines() or (p.stdout or '').strip().splitlines() or ['no output'])[-1]
            raise RuntimeError('the build failed (%s)' % tail[:200])
        reply = '%s done (auto)' % what
        note = ((entry.get('note') or '').strip() + ' Last change: %s (auto).' % what).strip()
        patch, bad = post_model.mesh_patch(glb, entry.get('name'), note, reply, fid)
        if bad:
            raise RuntimeError('mesh: %s' % bad)
        err = post_model.patch_room(db, code, patch)
        if err:
            raise RuntimeError('posting: %s' % err)
    except BaseException:
        for f in outs:
            try:
                os.remove(f)
            except OSError:
                pass
        raise
    try:      # the room already has the model: a registry problem is only a warning
        reg = load_registry()
        old = reg.get(code) or entry
        register(code, new_script, old.get('name'), old.get('note'), reg)
    except Exception as e:
        log('WARN posted, but parts.json was not updated (%s): register %s by hand' % (e, rel(new_script)))
    return code, glb, reply


def main(argv):
    try:
        sys.stdout.reconfigure(errors='replace')
    except Exception:
        pass
    db, timeout, check, args, i = os.environ.get('NAPKIN_DB', DEFAULT_DB), float(os.environ.get('NAPKIN_REBUILD_TIMEOUT') or 60), False, [], 0
    while i < len(argv):
        if argv[i] == '--db':
            db = argv[i + 1]; i += 1
        elif argv[i] == '--timeout':
            timeout = float(argv[i + 1]); i += 1
        elif argv[i] == '--check':
            check = True
        elif argv[i] in ('-h', '--help'):
            print(__doc__); return 0
        else:
            args.append(argv[i])
        i += 1
    if len(args) != 1:
        print(__doc__); return 2
    t0 = time.time()
    try:
        with open(args[0], encoding='utf-8') as f:
            edit = json.load(f)
    except Exception as e:
        log('AUTO ? ? SKIP cannot read %s: %s' % (args[0], e)); log('DONE'); return 3
    tag = 'AUTO %s %s' % (edit.get('code') if isinstance(edit, dict) else '?', edit.get('n') if isinstance(edit, dict) else '?')
    try:
        if check:
            code, entry, src, new, rows = plan(edit)
            log('%s OK would build: %s' % (tag, ', '.join('%s=%s' % kv for kv in sorted(new.items())))); log('DONE'); return 0
        code, glb, reply = build(edit, db, timeout)
    except Skip as e:
        log('%s SKIP %s' % (tag, e)); log('DONE'); return 3
    except Exception as e:
        log('%s FAIL %s' % (tag, e)); log('DONE'); return 1
    log('%s OK %s %.1f s (%s)' % (tag, rel(glb), time.time() - t0, reply))
    log('DONE')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
