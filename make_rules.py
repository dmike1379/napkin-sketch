"""Napkin Sketch - writes rules_full.json: the COMPLETE database rules (this app + Emberlight Hollow), ready to paste.

    python make_rules.py            write rules_full.json
    python make_rules.py --check    only say whether rules_full.json is up to date (no write)
No network. The rules language has no functions, so the "approved person" test is repeated by this script instead of by hand.

Who is approved: napkin/allow/<email key> = {on: true, owner?: true, at}. The key is the Google email in lower case with every
"." written as "," (the database does not allow dots in keys). No rule lets anyone read or write napkin/allow: only the
database secret can (napkin_admin.py). Nothing that is not listed below can be read or written by the public.
"""
import json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'rules_full.json')

# Emberlight Hollow, exactly as it was live on 2026-12-18. Do not change it here: it is another app.
EMBERLIGHT = {"rooms": {"$code": {".read": True, ".write": True, ".validate": "$code.matches(/^([A-Z]{4}|TEST[A-Z0-9]{2,12})$/)"}}}

CODE = "$code.matches(/^([A-Z]{4}|TEST[A-Z0-9]{2,12})$/)"
EMAIL = "auth.token.email.toLowerCase()"
# signed in with Google, the email is verified, its shape is plain (no "/" or ","), and Mike has put it on the list
OK = ("auth != null && auth.token.email_verified === true && auth.token.firebase.sign_in_provider === 'google.com'"
      " && auth.token.email.matches(/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+$/)"
      " && root.child('napkin/allow/' + " + EMAIL + ".replace('.', ',') + '/on').val() === true")
MY_NAME = "root.child('napkin/people/' + auth.uid + '/name').val()"
ROOM = "root.child('napkin/rooms/' + $code + '/h').exists()"
IN_ROOM = OK + " && " + ROOM                       # writes inside a room that exists
GONE = IN_ROOM + " && !newData.exists()"           # may only be deleted (only the home PC writes it)
NO = {".validate": False}


def text(n, low=0):
    return {".validate": "newData.isString() && newData.val().length <= %d%s" % (n, " && newData.val().length >= %d" % low if low else "")}


NUM = {".validate": "newData.isNumber()"}
NOW = {".validate": "newData.isNumber() && newData.val() === now"}
NAME = {".validate": "newData.isString() && newData.val() === " + MY_NAME}
UID = {".validate": "newData.isString() && newData.val() === auth.uid"}
RED = {".validate": "newData.val() === 'r'"}


def node(fields, need=None, write=None, extra=None):
    """A record: only the named fields; need = fields that must be there."""
    o = {}
    if write: o[".write"] = write
    if need: o[".validate"] = "newData.hasChildren([%s])" % ", ".join("'%s'" % k for k in need) + (" && " + extra if extra else "")
    o.update(fields)
    o["$other"] = NO
    return o


def many(rec, key="$id", write=IN_ROOM):
    """A list of records, changed only by approved people."""
    rec = dict(rec)
    rec[".validate"] = key + ".length <= 60" + (" && " + rec[".validate"] if ".validate" in rec else "")
    return {".write": write, key: rec}


STROKE = node({"p": text(400000), "t": NUM, "c": RED}, ["p"])
LABEL = node({"x": NUM, "y": NUM, "z": NUM, "w": text(160), "t": NUM, "c": RED}, ["w"])

# napkin/last/<uid> = {at, r: "<CODE>/<n>", c: chat key} must be stamped in the SAME write as the request. It names exactly one
# request (and its chat line), and its own rule allows one stamp every 3 s, so nobody can send a pile of requests at once.
LAST = "newData.parent().parent().parent().parent().child('last').child(auth.uid)"
REQ_STAMP = LAST + ".child('at').val() === now && " + LAST + ".child('r').val() === $code + '/' + $n"
CHAT_STAMP = LAST + ".child('at').val() === now && " + LAST + ".child('c').val() === $k"
TEXT_KIND = "(newData.parent().child('type').val() === 'edit' || newData.parent().child('type').val() === 'ask')"

room = {
    ".read": OK + " && " + CODE,
    # create only: a whole new room, owned by the person making it, with nothing smuggled in
    ".write": (OK + " && " + CODE + " && !data.exists() && newData.hasChildren(['h', 'owner', 'pen', 'pn', 'd'])"
               " && newData.child('owner').val() === auth.uid"
               " && !newData.child('req').exists() && !newData.child('reqn').exists() && !newData.child('model').exists()"
               " && !newData.child('chat').exists() && !newData.child('raw').exists() && !newData.child('wait').exists()"),
    ".validate": CODE,
    "owner": {".validate": "newData.isString() && newData.val() === auth.uid"},          # never changed later: no .write here
    "h": node({"at": NOW, "v": NUM}, ["at"], IN_ROOM + " && newData.exists()"),
    "mb": {"$u": dict(node({"n": NAME, "at": NOW}, ["n", "at"], IN_ROOM + " && $u === auth.uid"))},
    "p": {"$id": node({"n": NAME, "at": NOW, "u": UID}, ["n", "at", "u"], IN_ROOM + " && $id.length <= 60")},
    "pen": {".write": IN_ROOM, ".validate": "newData.isString() && newData.val().length <= 60"},
    "pn": {".write": IN_ROOM, ".validate": "newData.isString() && newData.val().length <= 40"},
    "rq": {".write": GONE, "$id": node({"n": text(40, 1), "at": NUM, "no": NUM}, ["n", "at"], IN_ROOM + " && $id.length <= 60")},
    "d": {".write": IN_ROOM, ".validate": "newData.isNumber() && newData.val() > 0 && newData.val() <= 100000"},
    "s": many(STROKE), "fs": many(STROKE), "l": many(LABEL), "fl": many(LABEL),
    "dm": many(node({"k": text(1, 1), "p": text(400), "q": text(60), "z": NUM, "t": NUM, "v": text(80), "u": text(2)}, ["k", "p", "q"])),
    "ho": many(node({"k": text(1, 1), "s": text(10), "f": text(4), "d": text(20), "x": NUM, "y": NUM, "g": text(40), "t": NUM}, ["k", "s", "x", "y"])),
    "sh": many(node({"k": text(1, 1), "p": text(100), "c": RED, "t": NUM}, ["k", "p"])),
    "bg": node({"src": {".validate": "newData.isString() && newData.val().length < 4500000 && newData.val().beginsWith('data:image/')"},
                "x": NUM, "y": NUM, "s": NUM, "w": NUM, "h": NUM, "sc": NUM, "at": NUM}, ["src", "s"], IN_ROOM),
    "fz": node({"src": {".validate": "newData.isString() && newData.val().length < 4500000 && newData.val().beginsWith('data:image/')"},
                "w": NUM, "h": NUM, "by": text(40), "at": NUM}, ["src", "w", "h"], IN_ROOM),
    "raw": {".write": GONE}, "model": {".write": GONE},
    "wait": node({"n": NUM, "at": NOW, "by": NAME, "k": {".validate": "newData.val() === 'ask' || newData.val() === 'edit'"}}, ["n", "at", "by"], IN_ROOM),
    "chat": {".write": GONE,                                                                # Start over clears it; a line never changes
             "$k": node({"who": NAME, "text": text(1000, 1), "at": NOW, "uid": UID, "feature": text(12), "answers": text(40),
                         "k": {".validate": "newData.val() === 'ask' || newData.val() === 'edit'"}},
                        ["who", "text", "at", "uid", "k"], IN_ROOM + " && !data.exists() && $k.length <= 60 && " + CHAT_STAMP)},
    "reqn": {".write": IN_ROOM + " && newData.exists()",
             ".validate": "newData.isNumber() && newData.val() === (data.exists() ? data.val() : 0) + 1"},
    "req": {"$n": node({
        "n": {".validate": "newData.isNumber() && '' + newData.val() === $n && newData.val() <= root.child('napkin/rooms/' + $code + '/reqn').val()"},
        "type": {".validate": "newData.isString() && newData.val().matches(/^(sketch|markup|edit|ask)$/)"},
        "png": {".validate": "newData.isString() && newData.val().length < 5000000 && newData.val().beginsWith('data:image/png;base64,') && !" + TEXT_KIND},
        "j": {".validate": "newData.isString() && newData.val().length <= (" + TEXT_KIND + " ? 20000 : 1000000)"},
        "by": NAME, "at": NOW, "uid": UID}, ["n", "type", "j", "by", "at", "uid"],
        IN_ROOM + " && !data.exists() && newData.exists() && " + REQ_STAMP,                   # added once, never changed or deleted
        "(newData.child('png').exists() || newData.child('type').val() === 'edit' || newData.child('type').val() === 'ask')")},
    "$other": NO,
}

napkin = {
    "rooms": {"$code": room},
    # the watcher's index: {n, at}, only after the request itself
    "req": {"$code": node({"n": {".validate": "newData.isNumber() && newData.val() >= 1 && newData.val() <= root.child('napkin/rooms/' + $code + '/reqn').val()"}, "at": NOW},
                          ["n", "at"], IN_ROOM + " && newData.exists()")},
    "last": {"$uid": node({"at": NOW, "r": text(40, 1), "c": text(60, 1)}, ["at", "r"], OK + " && $uid === auth.uid && newData.exists()",
                          "(!data.exists() || now - data.child('at').val() >= 3000)")},
    # my own record; em is the verified email of the signed-in person, so the watcher can trust uid -> email
    "people": {"$uid": node({
        "em": {".validate": "newData.isString() && newData.val() === " + EMAIL},
        "name": {".validate": "newData.isString() && newData.val().length >= 1 && newData.val().length <= 40 && !newData.val().matches(/claude/i)"},
        "created": NUM,
        "prefs": {"$p": {".validate": "$p.matches(/^[A-Za-z0-9_]{1,30}$/) && (newData.isNumber() || newData.isBoolean() || (newData.isString() && newData.val().length <= 200))"}},
        "rooms": {"$code": node({"last": NUM, "name": text(60)}, ["last"], None, CODE)},
    }, ["em", "name"], OK + " && $uid === auth.uid && newData.exists()")},
}
napkin["people"]["$uid"][".read"] = OK + " && $uid === auth.uid"

RULES = {"rules": {".read": False, ".write": False, "emberlight": EMBERLIGHT, "napkin": napkin}}


def main(argv):
    body = json.dumps(RULES, indent=2) + '\n'
    if '--check' in argv:
        same = os.path.exists(OUT) and open(OUT, encoding='utf-8').read() == body
        print('rules_full.json is %s' % ('up to date' if same else 'OUT OF DATE: run python make_rules.py')); print('DONE')
        return 0 if same else 1
    with open(OUT, 'w', encoding='utf-8', newline='\n') as f:
        f.write(body)
    print('wrote rules_full.json (%d KB): %s' % (len(body) // 1024, ', '.join(sorted(RULES['rules'])))); print('DONE')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
