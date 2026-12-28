"""Napkin Sketch - who may use it. Runs on this PC with the database secret (.secret/db_secret.txt). Python stdlib only.

    python napkin_admin.py list                            everyone on the list, and who has signed in
    python napkin_admin.py add someone@gmail.com           shows what it would do
    python napkin_admin.py add someone@gmail.com --yes     really does it
    python napkin_admin.py add me@gmail.com --owner --yes  the owner (for watch_rooms.py --only-owner)
    python napkin_admin.py remove someone@gmail.com --yes  off the list: refused from their next tap
    python napkin_admin.py feature someone@gmail.com room on --yes    switch a feature pack on for that account (off: off)
Feature packs (extra tools per account, e.g. room = Room: photo sphere -> floor plan) live in napkin/people/<uid>/fx/<name>.
The person must have signed in once (so the record exists). Only the secret can write fx; the page only reads its own.
Use the address shown on the person's "Ask Mike to add you" screen. Without --yes nothing is written.
The list is napkin/allow/<email key> = {on, owner?, at}; nobody can read or change it from the page.
Option: --db URL (default: the project database; env NAPKIN_DB). This file holds no names or addresses: the repo is public.
"""
import json, os, sys, time, urllib.error, urllib.parse, urllib.request
import safety

FEATURES = ('room', 'watch')   # the feature packs the page knows (js/users.js N.FEATURES)


def log(msg):
    print(safety.one_line(msg), flush=True)


def call(db, auth, method, path, body=None):
    url = '%s/%s.json?%s' % (db.rstrip('/'), urllib.parse.quote(path, safe='/,'), urllib.parse.urlencode({'auth': auth}))
    req = urllib.request.Request(url, method=method, data=None if body is None else json.dumps(body).encode('utf-8'),
                                 headers={'Content-Type': 'application/json', 'User-Agent': 'napkin-sketch-admin'})
    with urllib.request.urlopen(req, timeout=20) as r:
        return json.loads(r.read().decode('utf-8') or 'null')


def show(db, auth, allow):
    people = {}
    for p in (call(db, auth, 'GET', 'napkin/people') or {}).values():
        if isinstance(p, dict):
            people[str(p.get('em') or '').replace('.', ',')] = p
    log('%d on the list' % len(allow))
    for k, v in sorted(allow.items()):
        p, v = people.get(k), v if isinstance(v, dict) else {}
        fx = sorted(f for f, on in ((p or {}).get('fx') or {}).items() if on is True) if isinstance((p or {}).get('fx'), dict) else []
        log('    %s%s%s - %s%s' % (k.replace(',', '.'), ' (owner)' if v.get('owner') is True else '', '' if v.get('on') is True else ' (switched off)',
                                   'signed in as %s' % safety.clean_text(p.get('name'), 40) if p else 'has not signed in yet',
                                   ' - features: %s' % ', '.join(fx) if fx else ''))


def feature(db, auth, allow, key, name, on, yes):
    """Switch a feature pack on or off for every record signed in with that address. Returns an exit code."""
    who = key.replace(',', '.')
    if name not in FEATURES:
        log('ERROR unknown feature %s (known: %s)' % (safety.clean_text(name, 30), ', '.join(FEATURES))); return 2
    if not (isinstance(allow.get(key), dict) and allow[key].get('on') is True):
        log('%s is not on the list: add them first' % who); return 1
    uids = sorted(u for u, p in (call(db, auth, 'GET', 'napkin/people') or {}).items()
                  if isinstance(p, dict) and str(p.get('em') or '').lower() == who)
    if not uids:
        log('%s has not signed in yet: ask them to sign in once, then run this again' % who); return 1
    for u in uids:
        log('%s %s for %s (record %s...)' % ('switch on' if on else 'switch off', name, who, u[:6]))
        if yes:
            if on:
                call(db, auth, 'PUT', 'napkin/people/%s/fx/%s' % (u, name), True)
            else:
                call(db, auth, 'DELETE', 'napkin/people/%s/fx/%s' % (u, name))
    return 0


def main(argv):
    try:
        sys.stdout.reconfigure(errors='replace')
    except Exception:
        pass
    db, args, yes, owner, i = os.environ.get('NAPKIN_DB', safety.DEFAULT_DB), [], False, False, 0
    while i < len(argv):
        a = argv[i]
        if a == '--db' and i + 1 < len(argv):
            db = argv[i + 1]; i += 1
        elif a == '--yes':
            yes = True
        elif a == '--owner':
            owner = True
        else:
            args.append(a)
        i += 1
    if (not args or args[0] not in ('list', 'add', 'remove', 'feature')
            or len(args) != {'list': 1, 'feature': 4}.get(args[0], 2) or (args[0] == 'feature' and args[3] not in ('on', 'off'))):
        print(__doc__); print('DONE (nothing changed)'); return 2
    auth = safety.secret_for(db)
    if not auth:
        log('ERROR no database secret for this address (.secret/db_secret.txt)'); log('DONE (nothing changed)'); return 2
    try:
        key = None if args[0] == 'list' else safety.email_key(args[1])
    except ValueError as e:
        log('ERROR %s' % e); log('DONE (nothing changed)'); return 2
    try:
        allow = call(db, auth, 'GET', 'napkin/allow') or {}
        if key is None:
            show(db, auth, allow); log('DONE'); return 0
        who, was = key.replace(',', '.'), allow.get(key) if isinstance(allow.get(key), dict) else {}
        if args[0] == 'feature':
            rc = feature(db, auth, allow, key, args[2], args[3] == 'on', yes)
            log(('DONE' if yes else 'DONE (nothing changed: add --yes to really do it)') if rc == 0 else 'DONE (nothing changed)')
            return rc
        if args[0] == 'add':
            rec = {'on': True, 'at': int(time.time() * 1000)}
            if owner or was.get('owner') is True:
                rec['owner'] = True
            log('add %s%s%s' % (who, ' as owner' if rec.get('owner') else '', ' (already on the list)' if was.get('on') is True else ''))
            if yes:
                call(db, auth, 'PUT', 'napkin/allow/' + key, rec)
        else:
            if key not in allow:
                log('%s is not on the list' % who); log('DONE (nothing changed)'); return 1
            log('remove %s%s' % (who, ' (THE OWNER)' if was.get('owner') is True else ''))
            if yes:
                call(db, auth, 'DELETE', 'napkin/allow/' + key)
        log('DONE' if yes else 'DONE (nothing changed: add --yes to really do it)')
        return 0
    except urllib.error.HTTPError as e:
        log('ERROR HTTP %d %s' % (e.code, safety.mask(e.reason, auth)))
    except Exception as e:
        log('ERROR %s' % safety.mask(e, auth))
    log('DONE (failed)')
    return 1


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
