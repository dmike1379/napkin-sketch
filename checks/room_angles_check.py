"""Napkin Sketch - browser check of Room's corner angle picker (Mike 12/21: "click on that corner and say 90 ... and say
45"), with the in-memory test database (?fake=1&fx=room). Phone 412 x 892 with touch, on a synthetic photo sphere of a
7-corner room: five square corners (one inside) and two 45-degree turns (checks/room/make_angle_room.py).
1. Tap each corner on the photo, Done, tape the longest wall (the same steps as room_check.py).
2. Tap a corner on the plan: the picker opens (a wall label still opens the length box). 90 / 45 turn on every corner:
   the plan keeps every set angle exactly (the inside corner = 270), the taped wall exact, the walls match the true room.
3. Custom: a 120 that cannot add up says so and shows the room as tapped; "As tapped" clears a corner; bad input is refused.
4. Square up still works with angles set; Edit keeps them; Put on napkin draws the solved plan; a new photo clears them.
Every request to the real database is stopped and counted (must be 0).
Run from v2:  python checks/room_angles_check.py [--shots room_shots]"""
import json, math, os, subprocess, sys, time
from playwright.sync_api import sync_playwright
import room_check as rc

check, log, wait_until = rc.check, rc.log, rc.wait_until
if not os.path.exists(os.path.join(rc.RDIR, 'angled_room.jpg')):   # the test pictures are not in git (checks/room/*.jpg): make it
    subprocess.run([sys.executable, os.path.join(rc.RDIR, 'make_angle_room.py')], check=True)
ROOM = json.load(open(os.path.join(rc.RDIR, 'angled_room.json')))
NAME = 'angled_room'


def tap_paper(pg, x, y):
    pb = pg.locator('#rtPaper').bounding_box()
    pg.touchscreen.tap(pb['x'] + x, pb['y'] + y); pg.wait_for_timeout(120)


def tap_corner(pg, i):
    pg.wait_for_timeout(150)   # the picker / length rows change the plan's size: let it redraw first
    h = [c for c in pg.evaluate('RD.cornerHits()') if c['i'] == i][0]
    tap_paper(pg, h['x'], h['y'])
    return pg.is_visible('#rtAng')


def main():
    port = rc.free_port(); base = 'http://127.0.0.1:%d/' % port
    srv = subprocess.Popen([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'serve.py'), str(port)], cwd=rc.ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1.0)
    try:
        with sync_playwright() as p:
            b = p.chromium.launch()
            c = b.new_context(service_workers='block', viewport={'width': 412, 'height': 892}, device_scale_factor=2.625, is_mobile=True, has_touch=True)
            def stop(route):
                rc.LIVE.append(route.request.url); route.abort()
            for pat in ('**/*firebaseio.com/**', '**/*firebasedatabase.app/**', '**/identitytoolkit.googleapis.com/**', '**/securetoken.googleapis.com/**'):
                c.route(pat, stop)
            pg = c.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
            check(rc.sign_in_new_room(pg, base, 'fake=1&fx=room', 'Mike Test'), 'signed in (Room on in the test database), new room')
            wait_until(pg, '!!document.getElementById("roomTool")', 5)
            log('1. tap the 7 corners on the photo, Done, tape a wall')
            r = rc.run_room(pg, NAME, ROOM, True, 'phone')
            if r is None: raise SystemExit('corners not found')
            n, truth, wi = len(ROOM['walls_ft']), ROOM['angles'], ROOM['walls_ft'].index(max(ROOM['walls_ft']))
            check(pg.evaluate('RD.result().closed && !RD.S.square && RD.S.scale.kind === "wall"'), 'closed, taped, not squared')
            log('2. the corner picker')
            check(pg.is_hidden('#rtAng') and len(pg.evaluate('RD.cornerHits()')) == n, 'the plan shows %d tappable corners; the picker is closed' % n)
            hit = [h for h in pg.evaluate('RD.hits()') if h['i'] == 1][0]
            tap_paper(pg, hit['x'], hit['y'])
            check(pg.is_visible('#rtAsk') and pg.is_hidden('#rtAng'), 'a wall label still opens the length box')
            pg.tap('#rtLenNo')
            check(tap_corner(pg, 2) and 'Corner 3' in pg.text_content('#rtAngLbl'), 'tapping corner 3 on the plan opens the picker: "%s"' % pg.text_content('#rtAngLbl'))
            pg.tap('#rtAngNo'); check(pg.is_hidden('#rtAng') and pg.evaluate('JSON.stringify(RD.S.angles)') == '{}', 'Cancel closes it, nothing set')
            for i, a in enumerate(truth):
                check(tap_corner(pg, i), 'corner %d: the picker opens' % (i + 1))
                pg.tap('#rtA135' if a == 135 else '#rtA90', timeout=5000)
            res = pg.evaluate('RD.result()')
            worst = max(abs(a - t) for a, t in zip(res['cornerAngles'], truth))
            check(not res['angErr'] and res['solved'] and worst < 1e-6, '90, 90, 45 turn, 45 turn, 90 (inside), 90, 90: every corner held exactly (worst %.1e deg; inside corner %.1f)' % (worst, res['cornerAngles'][4]))
            check(res['angles'] == {str(i): (135 if a == 135 else 90) for i, a in enumerate(truth)}, 'the set angles: %s' % res['angles'])
            we = max(abs(w - t) / t * 100 for w, t in zip(res['walls'], ROOM['walls_ft']))
            check(abs(res['walls'][wi] - ROOM['walls_ft'][wi]) < 1e-6 and we < 1.0, 'the taped wall exact, every wall within 1%% of the true room (worst %.2f%%): %s' % (we, [round(w, 2) for w in res['walls']]))
            check(abs(res['area'] - ROOM['area_sqft']) / ROOM['area_sqft'] < 0.01, 'area %.1f sq ft (true %s)' % (res['area'], ROOM['area_sqft']))
            green = pg.evaluate('''() => { const c = document.getElementById("rtPaper"), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let k = 0;
                for (let i = 0; i < d.length; i += 4) if (d[i] < 60 && d[i + 1] > 90 && d[i + 1] < 170 && d[i + 2] < 110 && d[i + 2] > 40) k++; return k; }''')
            check(green > 300 and 'corner angles set' in pg.text_content('#rtTotals'), 'set corners show green with their angle on the plan (%d px); totals: %s' % (green, pg.text_content('#rtTotals')))
            if rc.MIKE:
                pg.evaluate('window.RD.setView(%r, -30, 100)' % ROOM['corners'][2]['lon_deg']); pg.wait_for_timeout(200)
                pg.screenshot(path=os.path.join(rc.MIKE, '5_angles.png')); log('  screenshot %s' % os.path.join(rc.MIKE, '5_angles.png'))
            pg.screenshot(path=os.path.join(rc.SHOTS, 'room_phone_angles.png'))
            log('3. custom, impossible, clear, bad input')
            tap_corner(pg, 2); pg.fill('#rtAngIn', '120'); pg.tap('#rtAngSet'); pg.wait_for_timeout(100)
            res = pg.evaluate('RD.result()'); msg = pg.text_content('#rtMsg')
            check(res['angErr'] and 'do not add up' in msg and not res['adjusted'] and pg.evaluate('document.getElementById("rtMsg").classList.contains("bad")'),
                  'every corner set and corner 3 typed 120: says so plainly and shows as tapped: "%s"' % msg)
            tap_corner(pg, 2); check(pg.input_value('#rtAngIn') == '120' and pg.is_enabled('#rtAngClr'), 'the picker shows the custom 120')
            pg.tap('#rtAngClr'); res = pg.evaluate('RD.result()')
            check('2' not in res['angles'] and not res['angErr'] and res['solved'] and abs(res['cornerAngles'][2] - 135) < 1.0, '"As tapped" clears corner 3; the rest still hold (corner 3 now %.2f)' % res['cornerAngles'][2])
            tap_corner(pg, 3); pg.fill('#rtAngIn', 'abc'); pg.tap('#rtAngSet')
            check(pg.is_visible('#rtAng') and 'inside angle in degrees' in pg.text_content('#rtMsg') and pg.evaluate('RD.S.angles[3]') == 135, 'bad input is refused, the picker stays open')
            pg.fill('#rtAngIn', '180'); pg.tap('#rtAngSet'); check(pg.is_visible('#rtAng') and pg.evaluate('RD.S.angles[3]') == 135, '180 is refused')
            pg.fill('#rtAngIn', '136.5\u00b0'); pg.tap('#rtAngSet')
            check(pg.evaluate('RD.S.angles[3]') == 136.5 and pg.is_hidden('#rtAng'), 'custom 136.5\u00b0 (with the degree sign) is set')
            r2 = pg.evaluate('RD.result()')
            check(not r2['angErr'] and abs(r2['cornerAngles'][3] - 136.5) < 1e-6, 'custom corner held exactly: %.4f' % r2['cornerAngles'][3])
            tap_corner(pg, 3); pg.tap('#rtA135'); tap_corner(pg, 2); pg.tap('#rtA135')
            log('4. Square up, Edit, Put on napkin, a new photo')
            base_res = pg.evaluate('RD.result()')
            pg.tap('#rtSquare'); rs = pg.evaluate('RD.result()')
            check(not rs['angErr'] and max(abs(a - t) for a, t in zip(rs['cornerAngles'], truth)) < 1e-6, 'Square up with angles set: still every corner exact')
            pg.tap('#rtSquare')
            pg.tap('#rtDone'); check(pg.evaluate('!RD.S.closed && Object.keys(RD.S.angles).length') == n and pg.is_hidden('#rtAng'), 'Edit keeps the angles')
            pg.tap('#rtDone'); check(pg.evaluate('JSON.stringify(RD.result().walls)') == json.dumps(base_res['walls'], separators=(',', ':')) or
                                     max(abs(a - b2) for a, b2 in zip(pg.evaluate('RD.result().walls'), base_res['walls'])) < 1e-9, 'Done again: the same solved plan')
            rc.place_and_check(pg, ROOM, True, 'phone', NAME, dev_b=False, tol=0.05)   # 45-degree walls: whole-px ends
            pg.tap('#roomTool'); wait_until(pg, 'NapkinRoomTool.isOpen()', 5)
            pg.tap('#rtSample'); wait_until(pg, 'RD.S.img && RD.S.img.name === "sample room"', 10)
            check(pg.evaluate('JSON.stringify(RD.S.angles)') == '{}', 'a new photo clears the angles')
            check(not errs, 'no JavaScript errors %s' % errs[:2])
            c.close(); b.close()
    finally:
        srv.terminate()
    check(not rc.LIVE, 'no request reached the real database (%d stopped)' % len(rc.LIVE))
    log('%d PASS, %d FAIL' % (rc.PASSES[0], len(rc.FAIL)))
    for f in rc.FAIL: log('  - ' + f)
    log('ALL PASSED' if not rc.FAIL else 'FAILED %d' % len(rc.FAIL))
    log('DONE')
    sys.exit(1 if rc.FAIL else 0)


if __name__ == '__main__':
    main()
