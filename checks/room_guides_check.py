"""Napkin Sketch - browser check of Room's guide lines (Mike 12/21: a faint line at 90 degrees to the corner, for corners
hidden by furniture), with the in-memory test database (?fake=1&fx=room). Phone 412 x 892 with touch.
1. With 2+ corners the guides draw on the photo; with 0-1 corners there are none.
2. Math: in floor coordinates each 90-degree guide is perpendicular to its wall (last wall and first wall), the straight one
   carries the last wall on, every guide starts at its corner and is 40 ft long.
3. The Guides button turns them off and on, is kept after a reload (localStorage), hides on Done and comes back on Edit.
4. The computed plan is exactly the same with the guides on or off.
Every request to the real database is stopped and counted (must be 0).
Run from v2:  python checks/room_guides_check.py [--shots room_shots]"""
import json, math, os, subprocess, sys, time
from playwright.sync_api import sync_playwright
import room_check as rc

check, log, wait_until, ROOMS = rc.check, rc.log, rc.wait_until, rc.ROOMS


def ov_ink(pg):
    """Pixels of the guide colour (cyan-ish) on the photo's overlay canvas."""
    return pg.evaluate('''() => { const c = document.getElementById("rtOv"), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let n = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 20 && d[i + 2] > 120 && d[i + 1] > 100 && d[i] < 90) n++; return n; }''')


def mark(pg, cs, k):
    for cc in cs[:k]:
        pg.evaluate('window.RD.setView(%r, %r, 40)' % (cc['lon_deg'], cc['lat_deg'])); pg.tap('#rtMark')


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
            log('1. guides draw with 2+ corners')
            check(rc.sign_in_new_room(pg, base, 'fake=1&fx=room', 'Mike Test'), 'signed in (Room on in the test database), new room')
            wait_until(pg, '!!document.getElementById("roomTool")', 5)
            pg.tap('#roomTool'); check(wait_until(pg, 'window.RD && NapkinRoomTool.isOpen()', 10), 'Room opens')
            check(pg.evaluate('RD.guidesOn()') and pg.is_visible('#rtGuides') and 'on' in pg.get_attribute('#rtGuides', 'class'), 'Guides is on by default; the button shows it')
            pg.tap('#rtSample'); wait_until(pg, 'RD.S.img && RD.S.img.name === "sample room"', 10)
            cs = ROOMS['box_12x15']['corners']
            mark(pg, cs, 1)
            check(pg.evaluate('RD.guides().length') == 0, '1 corner: no guides yet')
            mark(pg, cs[1:], 1)
            check(pg.evaluate('RD.guides().length') == 5, '2 corners: 5 guides (last: 2 at 90 degrees + straight on; first: 2 at 90 degrees)')
            mark(pg, cs[2:], 1)
            g = pg.evaluate('RD.guides()')
            check(len(g) == 5, '3 corners: 5 guides')
            pg.evaluate('window.RD.setView(%r, -35, 100)' % cs[2]['lon_deg']); pg.wait_for_timeout(150)
            ink_on = ov_ink(pg)
            check(ink_on > 200, 'the guides are on the photo (%d guide-coloured pixels)' % ink_on)
            log('2. the math, in floor coordinates')
            P = pg.evaluate('RD.S.corners.map(NAPKIN.RoomMath.floorPt)'); k = pg.evaluate('RD.result().k')
            def unit(a, bb):
                dx, dz = bb[0] - a[0], bb[1] - a[1]; L = math.hypot(dx, dz); return dx / L, dz / L
            wl, wf = unit(P[-2], P[-1]), unit(P[0], P[1])
            worst_perp, worst_len, starts_ok, straight = 0.0, 0.0, True, None
            for s in g:
                d = unit(s['a'], s['b']); L = math.hypot(s['b'][0] - s['a'][0], s['b'][1] - s['a'][1]) * k
                worst_len = max(worst_len, abs(L - 40))
                corner = P[-1] if s['from'] == 'last' else P[0]
                starts_ok = starts_ok and math.hypot(s['a'][0] - corner[0], s['a'][1] - corner[1]) < 1e-9
                w = wl if s['from'] == 'last' else wf
                if s['kind'] == 'perp': worst_perp = max(worst_perp, abs(d[0] * w[0] + d[1] * w[1]))
                else: straight = d[0] * w[0] + d[1] * w[1]
            perps = [s for s in g if s['kind'] == 'perp']
            check(worst_perp < 1e-9 and len(perps) == 4, '4 guides at 90 degrees to their wall (worst |cos| %.1e)' % worst_perp)
            pairs_ok = all(abs((x['b'][0] - x['a'][0]) + (y['b'][0] - y['a'][0])) < 1e-9 and abs((x['b'][1] - x['a'][1]) + (y['b'][1] - y['a'][1])) < 1e-9
                           for x, y in [(perps[0], perps[1]), (perps[2], perps[3])])
            check(pairs_ok, 'each corner has both turns (left and right): the two 90-degree guides point opposite ways')
            check(straight is not None and abs(straight - 1) < 1e-9, 'the straight guide carries the last wall on (cos %.9f)' % (straight or 0))
            check(starts_ok and worst_len < 1e-6, 'every guide starts at its corner and is 40 ft long on the floor (worst %.1e ft)' % worst_len)
            log('3. the button')
            res_on = pg.evaluate('JSON.stringify(RD.result())')
            pg.tap('#rtGuides'); pg.wait_for_timeout(150)
            check(not pg.evaluate('RD.guidesOn()') and pg.evaluate('RD.guides().length') == 0 and ov_ink(pg) < 5 and pg.evaluate('localStorage.getItem("napkin.room.guides")') == '0',
                  'Guides off: none drawn (%d px), kept in localStorage' % ov_ink(pg))
            check(pg.evaluate('JSON.stringify(RD.result())') == res_on, 'the computed plan is exactly the same with guides off')
            pg.tap('#rtGuides'); pg.wait_for_timeout(150)
            check(pg.evaluate('RD.guidesOn()') and ov_ink(pg) > 200 and pg.evaluate('localStorage.getItem("napkin.room.guides")') == '1', 'Guides on again')
            if rc.MIKE:
                pg.screenshot(path=os.path.join(rc.MIKE, '4_guides.png')); log('  screenshot %s' % os.path.join(rc.MIKE, '4_guides.png'))
            pg.screenshot(path=os.path.join(rc.SHOTS, 'room_phone_guides.png'))
            mark(pg, cs[3:], 1); pg.tap('#rtDone')
            check(pg.is_hidden('#rtGuides') and pg.evaluate('RD.guides().length') == 0, 'Done: the Guides button and the guides are hidden')
            pg.tap('#rtDone')
            check(pg.is_visible('#rtGuides') and pg.evaluate('RD.guides().length') == 5, 'Edit: the Guides button and the guides are back')
            pg.tap('#rtGuides'); pg.wait_for_timeout(100)
            pg.reload(); wait_until(pg, '!document.getElementById("gBtn").disabled || !!window.__napkinRoom', 15)
            check(rc.sign_in_new_room(pg, base, 'fake=1&fx=room', 'Mike Test'), 'reloaded and signed in again')
            wait_until(pg, '!!document.getElementById("roomTool")', 5); pg.tap('#roomTool'); wait_until(pg, 'window.RD && NapkinRoomTool.isOpen()', 10)
            check(not pg.evaluate('RD.guidesOn()') and 'on' not in (pg.get_attribute('#rtGuides', 'class') or ''), 'after a reload Guides stays off')
            pg.tap('#rtGuides')
            check(pg.evaluate('localStorage.getItem("napkin.room.guides")') == '1', 'back on (left on for the next run)')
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
