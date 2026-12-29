"""run_suites.py - runs every Napkin check suite in one checkout, one after another, gently, so the PC stays usable.
Who calls it: a person or a builder chat, by hand:
    python checks/run_suites.py [--logs DIR] [--runs FILE] [--cores N] [suite,suite,...]
It runs from the checkout it sits in (a worktree works). Why it is gentle (OneDesign 12/29: a full run at normal priority held
the PC near 100% for 25 minutes and knocked a phone link offline):
  1. This script drops itself to below-normal priority and to N CPU cores (default 2) before it starts anything, so every
     suite and every browser it opens inherits both. A guard thread puts back any child that raises itself (headless Chrome
     lifts its GPU process to above normal) every 15 s.
  2. Before each browser suite it asks the main checkout's napkin_activity.py --check; while someone is in Napkin (exit 1)
     it waits, asking again every 3 minutes.
  3. Before the first browser suite it waits until the whole PC has stayed under 70% CPU for 5 minutes, so a helper from
     another chat waiting in line goes first; before each later browser suite, 30 s.
Each suite's output goes to <logs>/<suite>.log; its PASS/FAIL count prints as it ends. With --runs, each heavy run's start
time is written as one line to that file. Prints a one-line TABLE and DONE at the end."""
import os, re, subprocess, sys, threading, time
import psutil

HERE = os.path.dirname(os.path.abspath(__file__))
WT = os.path.dirname(HERE)
arg = lambda k, d: sys.argv[sys.argv.index(k) + 1] if k in sys.argv else d
LOGS = os.path.abspath(arg('--logs', os.path.join(WT, 'checks', 'shots', 'logs')))
RUNS = arg('--runs', None)
CORES = max(1, int(arg('--cores', '2')))
flags = {'--logs', '--runs', '--cores'}
rest = [a for i, a in enumerate(sys.argv[1:], 1) if a not in flags and sys.argv[i - 1] not in flags]
want = rest[0].split(',') if rest else None
BELOW = psutil.BELOW_NORMAL_PRIORITY_CLASS if os.name == 'nt' else 10
SUITES = [  # name, command, uses a browser
    ('logic', ['node', 'checks/logic_test.js'], False),
    ('sketch2d', ['node', 'checks/sketch2d_test.js'], False),
    ('room_math', ['node', 'checks/room_math_test.js'], False),
    ('py_check', [sys.executable, 'checks/py_check.py'], False),
    ('update_marks', [sys.executable, 'checks/update_check.py', '--marks'], False),
    ('update', [sys.executable, 'checks/update_check.py'], True),
    ('page', [sys.executable, 'checks/page_check.py'], True),
    ('toolbox', [sys.executable, 'checks/toolbox_check.py'], True),
    ('panes', [sys.executable, 'checks/panes_check.py'], True),
    ('kid', [sys.executable, 'checks/kid_check.py'], True),
    ('edges', [sys.executable, 'checks/edges_check.py'], True),
    ('section', [sys.executable, 'checks/section_check.py'], True),
    ('parts', [sys.executable, 'checks/parts_check.py'], True),
    ('open', [sys.executable, 'checks/open_check.py'], True),
    ('room', [sys.executable, 'checks/room_check.py'], True),
    ('room_angles', [sys.executable, 'checks/room_angles_check.py'], True),
    ('room_guides', [sys.executable, 'checks/room_guides_check.py'], True),
    ('matrix', [sys.executable, 'checks/interface_matrix.py'], True),
]


def main_checkout():
    """The main checkout (where napkin_activity.json is written): the first entry of git worktree list."""
    try:
        out = subprocess.run(['git', 'worktree', 'list', '--porcelain'], cwd=WT, capture_output=True, text=True).stdout
        first = next(l[9:] for l in out.splitlines() if l.startswith('worktree '))
        return os.path.normpath(first)
    except Exception:
        return WT


MAIN = main_checkout()
ME = psutil.Process()
MASK = list(range(min(CORES, psutil.cpu_count() or CORES)))


def gentle(p):
    try:
        if p.nice() not in (BELOW, psutil.IDLE_PRIORITY_CLASS if os.name == 'nt' else 19): p.nice(BELOW)
        if p.cpu_affinity() != MASK: p.cpu_affinity(MASK)
    except (psutil.Error, OSError):
        pass


def guard():
    while True:
        for p in ME.children(recursive=True): gentle(p)
        time.sleep(15)


def quiet():
    while True:
        r = subprocess.run([sys.executable, 'napkin_activity.py', '--check'], cwd=MAIN, capture_output=True, text=True)
        if r.returncode == 0: return
        print('   Napkin busy (%s): waiting 3 min' % r.stdout.strip(), flush=True); time.sleep(180)


def calm(secs, cap=70):
    """Wait until the whole PC has stayed under cap % CPU for secs seconds in a row (checked every 15 s)."""
    ok_since = None
    while True:
        c = psutil.cpu_percent(interval=15)
        now = time.time()
        if c < cap:
            ok_since = ok_since or now - 15
            if now - ok_since >= secs: return
        else:
            ok_since = None
            print('   CPU %d%% (cap %d%%): waiting for %d calm s' % (c, cap, secs), flush=True)


def count(txt):
    return len(re.findall(r'^\s*(?:\d+\.\s*)?PASS\b', txt, re.M)), len(re.findall(r'^\s*(?:\d+\.\s*)?FAIL\b', txt, re.M))


if __name__ == '__main__':
    gentle(ME)
    print('below-normal priority, cores %s; main checkout %s' % (ME.cpu_affinity(), MAIN), flush=True)
    threading.Thread(target=guard, daemon=True).start()
    os.makedirs(LOGS, exist_ok=True)
    first_heavy, table = True, []
    for name, cmd, browser in SUITES:
        if want and name not in want: continue
        if not os.path.exists(os.path.join(WT, cmd[1])):
            print('-- %s: no %s here, skipped' % (name, cmd[1]), flush=True); continue
        if browser:
            quiet(); calm(300 if first_heavy else 30)
            if first_heavy and RUNS:
                with open(RUNS, 'a', encoding='utf-8') as f:
                    f.write('%s  heavy run started: %s (%s), below normal, %d cores\n' % (time.strftime('%Y-%m-%d %H:%M'), ','.join(want) if want else 'all suites', os.path.basename(WT), len(MASK)))
            first_heavy = False
        t0 = time.time(); print('-- %s: %s' % (name, ' '.join(cmd[1:])), flush=True)
        log = os.path.join(LOGS, name + '.log')
        with open(log, 'w', encoding='utf-8', errors='replace') as f:
            p = subprocess.run(cmd, cwd=WT, stdout=f, stderr=subprocess.STDOUT)
        txt = open(log, encoding='utf-8', errors='replace').read()
        ps, fs = count(txt)
        done = 'DONE' in txt[-400:]
        table.append('%s %d/%d%s' % (name, ps, fs, '' if done else ' (no DONE, exit %d)' % p.returncode))
        print('   %s: %d pass, %d fail, exit %d, %s, %.0f s' % (name, ps, fs, p.returncode, 'DONE seen' if done else 'NO DONE', time.time() - t0), flush=True)
    print('TABLE: ' + ' | '.join(table), flush=True)
    print('DONE', flush=True)
