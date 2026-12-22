"""A synthetic photo sphere of a 7-corner room with five square corners (one of them inside) and two 45-degree turns
(the corner-angle picker check). Uses make_rooms.render; writes angled_room.jpg and angled_room.json next to this script
(it does not touch rooms.json or the other pictures).   Run from v2:  python checks/room/make_angle_room.py"""
import json, math, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import make_rooms as mr

ROOM = dict(poly=[(0, 0), (16, 0), (16, 9), (13, 12), (6, 12), (6, 16), (0, 16)], cam=(5.0, 5.0), h=5.0, yaw0=21.0)
ANGLES = [90, 90, 135, 135, 270, 90, 90]


def main():
    print('rendering angled_room', flush=True)
    img, truth = mr.render(ROOM)
    img.save(os.path.join(HERE, 'angled_room.jpg'), 'JPEG', quality=93)
    poly = ROOM['poly']; n = len(poly)
    walls = [math.dist(poly[i], poly[(i + 1) % n]) for i in range(n)]
    area = 0.5 * abs(sum(poly[i][0] * poly[(i + 1) % n][1] - poly[(i + 1) % n][0] * poly[i][1] for i in range(n)))
    json.dump(dict(file='angled_room.jpg', corners=truth, walls_ft=walls, area_sqft=area, poly=poly, cam=ROOM['cam'], h=ROOM['h'], yaw0=ROOM['yaw0'], angles=ANGLES),
              open(os.path.join(HERE, 'angled_room.json'), 'w'), indent=1)
    print('DONE')


if __name__ == '__main__':
    main()
