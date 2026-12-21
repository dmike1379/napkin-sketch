"""Make synthetic equirectangular 'photo spheres' of rooms with known sizes.

Convention (same as index.html): image column x -> lon = (x+0.5)/W*2pi - pi (image centre = lon 0),
row y -> lat = pi/2 - (y+0.5)/H*pi. Direction = (cos lat sin lon, sin lat, cos lat cos lon).
Plan coords (X, Z) in feet, Y up. The picture's lon 0 is rotated by yaw0 from plan +Z, so the app
must recover the room up to a rotation + shift (a mirror is a failure).

Each floor corner gets a small unique-colour blob so the browser test can find and click it.
Writes JPEGs + rooms.json (truth) next to this script; (In v2 the page's Sample room is room/sample_room.jpg = the box; this copy does not overwrite it.)
"""
import json, math, os, sys, shutil
import numpy as np
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
W, H = 4096, 2048
CEIL = 8.0
BLOB_COLORS = [(255, 0, 255), (0, 255, 255), (255, 255, 0), (0, 255, 0), (255, 0, 0), (0, 0, 255), (255, 128, 0), (128, 0, 255)]

ROOMS = {
    "box_12x15": dict(poly=[(0, 0), (12, 0), (12, 15), (0, 15)], cam=(4.3, 6.1), h=5.0, yaw0=37.0),
    "L_room": dict(poly=[(0, 0), (20, 0), (20, 10), (10, 10), (10, 18), (0, 18)], cam=(5.0, 5.0), h=4.75, yaw0=-112.0),
}


def text_img(txt):
    f = ImageFont.truetype("C:/Windows/Fonts/arialbd.ttf", 90)
    im = Image.new("L", (520, 120), 0)
    ImageDraw.Draw(im).text((10, 5), txt, fill=255, font=f)
    return np.array(im) > 128


def render(room, crop=None):
    poly = np.array(room["poly"], float)
    cx, cz = room["cam"]
    h = room["h"]
    yaw0 = math.radians(room["yaw0"])
    xs = (np.arange(W) + 0.5) / W * 2 * math.pi - math.pi
    ys = math.pi / 2 - (np.arange(H) + 0.5) / H * math.pi
    lon, lat = np.meshgrid(xs + yaw0, ys)
    dx = np.cos(lat) * np.sin(lon)
    dy = np.sin(lat)
    dz = np.cos(lat) * np.cos(lon)
    img = np.zeros((H, W, 3), np.float32)
    best_t = np.full((H, W), np.inf)
    n = len(poly)
    label = text_img("FRONT WALL")
    wall_cols = [(200, 170, 140), (150, 185, 210), (190, 210, 160), (215, 180, 200), (210, 200, 150), (170, 160, 210)]
    for i in range(n):
        p0, p1 = poly[i], poly[(i + 1) % n]
        e = p1 - p0
        # C + t*d = p0 + s*e  -> solve 2x2
        den = dx * (-e[1]) - dz * (-e[0])
        with np.errstate(divide="ignore", invalid="ignore"):
            rx, rz = p0[0] - cx, p0[1] - cz
            t = (rx * (-e[1]) - rz * (-e[0])) / den
            s = (dx * rz - dz * rx) / den
        y = h + t * dy  # height above floor
        L = float(np.hypot(*e))
        hit = (t > 1e-6) & (s >= 0) & (s <= 1) & (y >= 0) & (y <= CEIL) & (t < best_t)
        col = np.array(wall_cols[i % len(wall_cols)], np.float32)
        img[hit] = col
        # corner verticals + floor/ceiling edges dark
        sd = s * L
        edge = hit & ((sd < 0.06) | (sd > L - 0.06) | (y < 0.06) | (y > CEIL - 0.06))
        img[edge] = (40, 40, 40)
        if i == 0:  # readable text on wall 0 (to spot a mirrored viewer)
            u = ((8.0 - sd) / 6.0 * label.shape[1]).astype(int)  # seen from inside, +x runs to the viewer's left
            v = ((6.0 - y) / 1.4 * label.shape[0]).astype(int)
            ok = hit & (u >= 0) & (u < label.shape[1]) & (v >= 0) & (v < label.shape[0])
            uu, vv = np.clip(u, 0, label.shape[1] - 1), np.clip(v, 0, label.shape[0] - 1)
            txt = ok & label[vv, uu]
            img[txt] = (20, 20, 120)
        best_t = np.where(hit, t, best_t)
    # floor and ceiling where no wall is nearer
    with np.errstate(divide="ignore", invalid="ignore"):
        tf = np.where(dy < 0, h / -dy, np.inf)
        tc = np.where(dy > 0, (CEIL - h) / dy, np.inf)
    fl = tf < best_t
    fx, fz = cx + tf * dx, cz + tf * dz
    checker = np.nan_to_num((np.floor(fx / 2) + np.floor(fz / 2)) % 2) == 0
    img[fl & checker] = (176, 140, 100)
    img[fl & ~checker] = (160, 126, 90)
    ce = tc < best_t
    img[ce] = (245, 245, 240)
    # unique blobs on floor corners (angular radius 0.6 deg)
    truth = []
    for i, (px, pz) in enumerate(poly):
        vx, vz = px - cx, pz - cz
        d = math.hypot(vx, vz)
        clon = math.atan2(vx, vz) - yaw0
        clat = -math.atan2(h, d)
        cd = np.array([math.cos(clat) * math.sin(clon + yaw0), math.sin(clat), math.cos(clat) * math.cos(clon + yaw0)])
        dot = dx * cd[0] + dy * cd[1] + dz * cd[2]
        img[dot > math.cos(math.radians(0.6))] = BLOB_COLORS[i]
        truth.append(dict(lon_deg=math.degrees((clon + math.pi) % (2 * math.pi) - math.pi), lat_deg=math.degrees(clat), color=BLOB_COLORS[i]))
    out = Image.fromarray(img.clip(0, 255).astype(np.uint8))
    return out, truth


def jpeg_with_xmp(img, path, xmp):
    import io
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=93)
    data = buf.getvalue()
    head = b"http://ns.adobe.com/xap/1.0/\x00"
    payload = head + xmp.encode("utf-8")
    seg = b"\xff\xe1" + (len(payload) + 2).to_bytes(2, "big") + payload
    with open(path, "wb") as f:
        f.write(data[:2] + seg + data[2:])


def main():
    out = {}
    for name, room in ROOMS.items():
        print("rendering", name, flush=True)
        img, truth = render(room)
        p = os.path.join(HERE, name + ".jpg")
        img.save(p, "JPEG", quality=93)
        poly = room["poly"]
        n = len(poly)
        walls = [math.dist(poly[i], poly[(i + 1) % n]) for i in range(n)]
        area = 0.5 * abs(sum(poly[i][0] * poly[(i + 1) % n][1] - poly[(i + 1) % n][0] * poly[i][1] for i in range(n)))
        out[name] = dict(file=name + ".jpg", corners=truth, walls_ft=walls, area_sqft=area, poly=poly, cam=room["cam"], h=room["h"], yaw0=room["yaw0"])
    # partial sphere with GPano XMP: crop the box image to lat +50..-70 and lon full, then halve it
    print("rendering cropped GPano version", flush=True)
    img, truth = render(ROOMS["box_12x15"])
    top = int(round((90 - 50) / 180 * H)); bot = int(round((90 + 70) / 180 * H))
    crop = img.crop((0, top, W, bot)).resize((W // 2, (bot - top) // 2), Image.LANCZOS)
    xmp = ('<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
           '<rdf:Description rdf:about="" xmlns:GPano="http://ns.google.com/photos/1.0/panorama/" '
           f'GPano:ProjectionType="equirectangular" GPano:FullPanoWidthPixels="{W}" GPano:FullPanoHeightPixels="{H}" '
           f'GPano:CroppedAreaLeftPixels="0" GPano:CroppedAreaTopPixels="{top}" '
           f'GPano:CroppedAreaImageWidthPixels="{W}" GPano:CroppedAreaImageHeightPixels="{bot - top}"/>'
           '</rdf:RDF></x:xmpmeta>')
    jpeg_with_xmp(crop, os.path.join(HERE, "box_cropped_gpano.jpg"), xmp)
    out["box_cropped_gpano"] = dict(out["box_12x15"], file="box_cropped_gpano.jpg")
    # big (10240 x 5120) full sphere with ELEMENT-form GPano tags: exercises the phone downscale path
    print("making big element-XMP version", flush=True)
    big = Image.open(os.path.join(HERE, "box_12x15.jpg")).resize((10240, 5120), Image.BICUBIC)
    xmp2 = ('<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
            '<rdf:Description rdf:about="" xmlns:GPano="http://ns.google.com/photos/1.0/panorama/">'
            '<GPano:ProjectionType>equirectangular</GPano:ProjectionType><GPano:FullPanoWidthPixels>10240</GPano:FullPanoWidthPixels>'
            '<GPano:FullPanoHeightPixels>5120</GPano:FullPanoHeightPixels><GPano:CroppedAreaLeftPixels>0</GPano:CroppedAreaLeftPixels>'
            '<GPano:CroppedAreaTopPixels>0</GPano:CroppedAreaTopPixels><GPano:CroppedAreaImageWidthPixels>10240</GPano:CroppedAreaImageWidthPixels>'
            '<GPano:CroppedAreaImageHeightPixels>5120</GPano:CroppedAreaImageHeightPixels></rdf:Description></rdf:RDF></x:xmpmeta>')
    jpeg_with_xmp(big, os.path.join(HERE, "box_big_xmp_elements.jpg"), xmp2)
    out["box_big_xmp_elements"] = dict(out["box_12x15"], file="box_big_xmp_elements.jpg")
    with open(os.path.join(HERE, "rooms.json"), "w") as f:
        json.dump(out, f, indent=1)
    pass  # v2: room/sample_room.jpg is kept in the repo; nothing copied
    print("DONE make_rooms", flush=True)


if __name__ == "__main__":
    main()
