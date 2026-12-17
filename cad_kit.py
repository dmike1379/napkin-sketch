"""Napkin Sketch - cad_kit: a small helper library for building solid parts fast (home PC side).

Built on manifold3d (always closed, manifold solids) + numpy. Units are mm, Z is up.

Shapes
    revolve(profile, segments=96, degrees=360)   profile = [(radius, height), ...] in the X-Y plane, turned about Z
    extrude(polygon, height, holes=None, z=0)    polygon = [(x, y), ...]; holes = list of polygons
    cylinder(r, h, segments=96, center=False, r_top=None)
    box(x, y, z, center=False)
    sphere(r, segments=64)
Profile helpers (2D point lists, before revolve or extrude)
    fillet(points, index, r, steps=None)          round one corner (convex or concave) with radius r
    fillet_all(points, r, indices=None)           round several corners (default: all)
    chamfer(points, index, d)                     cut one corner, d along each edge
    draft(x, h, deg)                              how far a wall moves in over height h at a draft angle (h * tan(deg))
Booleans and moves
    union(*parts), difference(base, *cutters), intersection(*parts), move(part, x, y, z), turn(part, rx, ry, rz)
Feature tree (shown read-only in the page's "Features" panel, SolidWorks-style)
    Every shape and profile helper records a feature as it runs (Revolve1, Extrude1, Cut1, Hole1, Fillet1, ...).
    Profile helpers (fillet, chamfer, draft) are listed right after the revolve/extrude that uses that profile.
    A cylinder or box used as a cutter in difference() becomes a Cut. hole() records a Hole.
    features() -> [{id, type, name, detail, params}]   reset_features()   note(type, detail, **params) adds one by hand
    id: "f1", "f2"... in list (build) order; the same script gives the same ids. params: structured values the page's
    property panel shows and edits, e.g. revolve {angle_deg, axis, profile_points}, extrude {depth, direction, end},
    hole {dia, depth (mm or "THRU"), x, y}, fillet {radius, where}, chamfer {distance, where}, draft {angle_deg, where},
    boolean {op}. Profile features also get parent: the id of the revolve/extrude they shape.
    export_glb/export_stl also write <file>.features.json beside the file; post_model.py --mesh picks it up.
Face tags (pick a surface in the page)
    Every triangle carries the feature that made it (face ids; they survive moves and booleans). Profile fillets/chamfers
    get their own tag; a drafted wall stays with its revolve/extrude. export_glb writes them as mesh extras
    napkin_faces (base64 uint16 per triangle, 1 = f1, 0 = unknown). face_features(part) -> per-triangle feature index.
Live-editable numbers (PARAMS convention; rebuild.py re-runs the script when a feature value is edited in the page)
    P = params(PARAMS)                            PARAMS = {name: number in mm} at the top of the script; env NAPKIN_PARAMS
                                                  (JSON) overrides known keys (unknown keys or non-numbers: ValueError)
    bind(**{param_key: 'PARAMS_NAME'})            right after the call that made a feature: that feature's page param
                                                  param_key IS PARAMS[name] (sets the value, adds the key if new) and is
                                                  written as "bind" in <file>.features.json (post_model drops it from the page)
    finish(part, __file__)                        exports <script dir>/<STEM IN CAPS>.glb + .stl, prints REPORT {json} and DONE;
                                                  exits 1 when the part is not closed or empty (so zrsm_3.py -> ZRSM_3.glb)
Output
    export_stl(part, path)                        binary STL
    export_glb(part, path, color=(0.25, 0.5, 0.9))  GLB: positions, normals (sharp edges kept), indices, one material
    report(part)                                  dict: closed, volume, triangles, bounds, genus

    python cad_kit.py demo    builds a revolved stepped post (2 deg draft, a fillet), writes demo.glb and demo.stl, prints DONE
"""
import base64, json, math, os, struct, sys

import numpy as np
import manifold3d as m3

Manifold, CrossSection = m3.Manifold, m3.CrossSection


# ---------------------------------------------------------------- feature tree
_feats = []          # [{'type', 'detail'}]; names are given in features()
_pending = []        # profile features waiting for the revolve/extrude that uses them
_owner = []          # [(part, index into _feats)]: which feature made which part (refs kept so ids stay unique)
_last = [None]       # the feature dict made last (bind() adds to it)
_P = {}              # the PARAMS in force (params() sets it)
TYPES = ('revolve', 'extrude', 'cut', 'hole', 'fillet', 'chamfer', 'draft', 'pattern', 'boolean', 'other')


def reset_features():
    del _feats[:], _pending[:], _owner[:]
    _last[0] = None


def note(type, detail='', **params):
    """Add a feature by hand (e.g. note('pattern', '6 x 60 deg', count=6, angle_deg=60))."""
    _feats.append({'type': type if type in TYPES else 'other', 'detail': str(detail), 'params': dict(params)})
    _last[0] = _feats[-1]


def params(defaults):
    """PARAMS with env NAPKIN_PARAMS (JSON {name: number}) laid over it. Unknown names or non-numbers raise ValueError."""
    out = dict(defaults)
    raw = os.environ.get('NAPKIN_PARAMS')
    if raw:
        over = json.loads(raw)
        if not isinstance(over, dict):
            raise ValueError('NAPKIN_PARAMS must be a JSON object')
        for key, v in over.items():
            if key not in defaults:
                raise ValueError('NAPKIN_PARAMS: %s is not in PARAMS' % key)
            if isinstance(v, bool) or not isinstance(v, (int, float)) or v != v or abs(v) == float('inf'):
                raise ValueError('NAPKIN_PARAMS: %s must be a number' % key)
            out[key] = v
    _P.clear(); _P.update(out)
    return out


def bind(**pairs):
    """Tie params of the feature made last to PARAMS names: bind(radius='COVE_R'). Sets the shown value from PARAMS."""
    f = _last[0]
    if f is None:
        raise ValueError('bind() comes right after the call that made a feature')
    for key, name in pairs.items():
        if name not in _P:
            raise ValueError('bind: %s is not in PARAMS (call params(PARAMS) first)' % name)
        f['params'][key] = _num(_P[name]) if not isinstance(_P[name], bool) else _P[name]
        f.setdefault('bind', {})[key] = name


def _num(v):
    v = float(v)
    return int(v) if v == int(v) else round(v, 4)


def _rec(type, detail, part=None, params=None):
    _feats.append({'type': type, 'detail': detail, 'params': dict(params or {})})
    _last[0] = _feats[-1]
    me = len(_feats) - 1
    if part is not None:
        part = _tag(part, me, [(me + 1 + k, f.get('_geo')) for k, f in enumerate(_pending)], type)
        _owner.append((part, me))
    for f in _pending:
        f.pop('_geo', None)
        f['params']['parent'] = me      # an index for now; features() turns it into the parent's id
    _feats.extend(_pending); del _pending[:]
    return part


# ---------------------------------------------------------------- face tags (which feature made each triangle)
# Every triangle of a shape gets face_id = FACE_BASE + feature index; manifold3d carries face ids through moves and
# booleans, so the final mesh says which feature made each face. Profile fillets/chamfers of a revolve or extrude are
# found by where the triangle sits in the profile plane (revolve: (radius, z); extrude: side walls at (x, y)).
# A drafted wall stays with its revolve/extrude (draft() does not know which wall it is).
FACE_BASE = 1000000


def _seg_dist(p, a, b):
    """Distance from points p (N,2) to the segment a-b."""
    a, b = np.asarray(a, float), np.asarray(b, float)
    ab = b - a
    L = float(ab @ ab)
    t = np.clip(((p - a) @ ab) / L, 0, 1) if L > 0 else np.zeros(len(p))
    return np.linalg.norm(p - (a + t[:, None] * ab), axis=1)


def _revolve_segments(v):
    """How many steps a revolve used (from the distinct angles of its vertices off the axis)."""
    r = np.hypot(v[:, 0], v[:, 1])
    off = r > 1e-6
    if not off.any():
        return 96
    ang = np.round(np.degrees(np.arctan2(v[off, 1], v[off, 0])) % 360, 3)
    return max(3, len(np.unique(ang)))


def _tag(part, idx, profile_feats=(), kind=None):
    """part with every triangle tagged as feature idx (profile fillets/chamfers: their own index)."""
    m = part.to_mesh()
    vp = np.array(m.vert_properties, dtype=np.float32, copy=True)
    tv = np.array(m.tri_verts, dtype=np.uint32, copy=True)
    tags = np.full(len(tv), FACE_BASE + idx, dtype=np.uint32)
    geos = [(i, g) for i, g in profile_feats if g and len(g) >= 2]
    if geos and len(tv) and kind in ('revolve', 'extrude'):
        v = vp[:, :3].astype(np.float64)
        a, b, c = v[tv[:, 0]], v[tv[:, 1]], v[tv[:, 2]]
        cen = (a + b + c) / 3
        if kind == 'revolve':
            p2 = np.stack([np.hypot(cen[:, 0], cen[:, 1]), cen[:, 2]], axis=1)
            rmax = float(np.max(np.hypot(v[:, 0], v[:, 1])))
            tol = 0.02 + rmax * (1 - math.cos(math.pi / _revolve_segments(v))) * 1.5   # a flat facet sits a bit inside the circle
            mask = np.ones(len(tv), bool)
        else:
            n = np.cross(b - a, c - a)
            nz = np.abs(n[:, 2]) / np.maximum(np.linalg.norm(n, axis=1), 1e-12)
            p2, tol, mask = cen[:, :2], 0.02, nz < 0.5          # side walls only
        for i, g in geos:
            d = np.min(np.stack([_seg_dist(p2, g[k], g[k + 1]) for k in range(len(g) - 1)]), axis=0)
            tags[mask & (d < tol)] = FACE_BASE + i
    return Manifold(m3.Mesh(vert_properties=vp, tri_verts=tv, face_id=tags))


def face_features(part):
    """Per triangle (in part.to_mesh() order): the index of the feature that made it, or -1."""
    f = np.asarray(part.to_mesh().face_id, dtype=np.int64) - FACE_BASE
    f[(f < 0) | (f >= len(_feats) + len(_pending))] = -1
    return f


def _fmt(v):
    return ('%.2f' % float(v)).rstrip('0').rstrip('.')


def features():
    """The feature list in order, numbered per type: [{'type': 'revolve', 'name': 'Revolve1', 'detail': '...'}]."""
    count, out = {}, []
    for i, f in enumerate(_feats + _pending):
        count[f['type']] = count.get(f['type'], 0) + 1
        params = dict(f.get('params') or {})
        if isinstance(params.get('parent'), int):
            params['parent'] = 'f%d' % (params['parent'] + 1)
        o = {'id': 'f%d' % (i + 1), 'type': f['type'], 'name': '%s%d' % (f['type'].capitalize(), count[f['type']]),
             'detail': f['detail'], 'params': params}
        if f.get('bind'):
            o['bind'] = dict(f['bind'])      # page param -> PARAMS name (for rebuild.py; post_model leaves it out)
        out.append(o)
    return out


def save_features(path):
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(features(), f, indent=1)
    return path


# ---------------------------------------------------------------- shapes
def _cs(polygon, holes=None):
    loops = [[(float(x), float(y)) for x, y in polygon]]
    for h in holes or []:
        loops.append([(float(x), float(y)) for x, y in h])
    # EvenOdd: holes are holes whatever way their points run
    return CrossSection(loops, m3.FillRule.EvenOdd)


def revolve(profile, segments=96, degrees=360.0):
    """Turn a 2D profile about the Z axis. Profile X = radius (>= 0), Y = height."""
    pts = [(max(0.0, float(x)), float(y)) for x, y in profile]
    part = Manifold.revolve(_cs(pts), int(segments), float(degrees))
    return _rec('revolve', 'profile, %s\u00b0' % _fmt(degrees), part,
                {'angle_deg': _num(degrees), 'axis': 'Z', 'profile_points': len(pts), 'segments': int(segments)})


def extrude(polygon, height, holes=None, z=0.0):
    part = Manifold.extrude(_cs(polygon, holes), float(height)).translate((0, 0, float(z)))
    return _rec('extrude', '%s mm' % _fmt(height) + (', %d hole%s' % (len(holes), 's' if len(holes) > 1 else '') if holes else ''), part,
                {'depth': _num(height), 'direction': '+Z', 'end': 'blind', 'z': _num(z), 'profile_points': len(polygon), 'holes': len(holes or [])})


def cylinder(r, h, segments=96, center=False, r_top=None):
    part = Manifold.cylinder(float(h), float(r), float(r if r_top is None else r_top), int(segments), bool(center))
    return _rec('extrude', '\u00d8%s x %s mm' % (_fmt(2 * r), _fmt(h)), part,
                {'depth': _num(h), 'direction': 'mid-plane' if center else '+Z', 'end': 'blind', 'dia': _num(2 * r)})


def box(x, y, z, center=False):
    return _rec('extrude', '%s x %s x %s mm' % (_fmt(x), _fmt(y), _fmt(z)), Manifold.cube((float(x), float(y), float(z)), bool(center)),
                {'depth': _num(z), 'direction': 'mid-plane' if center else '+Z', 'end': 'blind', 'x': _num(x), 'y': _num(y)})


def sphere(r, segments=64):
    return _rec('other', 'sphere \u00d8%s' % _fmt(2 * r), Manifold.sphere(float(r), int(segments)), {'dia': _num(2 * r)})


def hole(part, x, y, d, depth=None, z_top=None, segments=64):
    """Drill a hole down from the top (THRU when depth is None). Records Hole: \u00d8d THRU or \u00d8d x depth."""
    lo = part.bounding_box()
    top = lo[5] if z_top is None else float(z_top)
    h = (top - lo[2] + 2) if depth is None else float(depth)
    cut = _tag(Manifold.cylinder(h + 1, d / 2.0, d / 2.0, int(segments)), len(_feats)).translate((float(x), float(y), top - h))
    out = part - cut
    _feats.append({'type': 'hole', 'detail': '\u00d8%s %s' % (_fmt(d), 'THRU' if depth is None else 'x %s mm' % _fmt(depth)),
                   'params': {'dia': _num(d), 'depth': 'THRU' if depth is None else _num(depth), 'x': _num(x), 'y': _num(y)}})
    _last[0] = _feats[-1]
    return out


def holes(part, pts, d, depth=None, z_top=None, thread=None, segments=64):
    """Several identical holes as ONE feature (like a Hole Wizard pattern): 'NX M6x1 tapped THRU'.
    pts = [(x, y), ...]; d = drill (tap drill when thread is given)."""
    lo = part.bounding_box()
    top = lo[5] if z_top is None else float(z_top)
    h = (top - lo[2] + 2) if depth is None else float(depth)
    idx = len(_feats)
    out = part
    for x, y in pts:
        out = out - _tag(Manifold.cylinder(h + 1, d / 2.0, d / 2.0, int(segments)), idx).translate((float(x), float(y), top - h))
    n = len(pts)
    dep = 'THRU' if depth is None else 'x %s mm deep' % _fmt(depth)
    what = ('%s tapped %s (tap drill Ø%s)' % (thread, dep, _fmt(d))) if thread else ('Ø%s %s' % (_fmt(d), dep))
    _feats.append({'type': 'hole', 'detail': ('%dX ' % n if n > 1 else '') + what,
                   'params': {'dia': _num(d), 'depth': 'THRU' if depth is None else _num(depth), 'count': n,
                              **({'thread': thread} if thread else {})}})
    _last[0] = _feats[-1]
    return out


# ---------------------------------------------------------------- profile helpers
def draft(h, deg):
    """How far a wall moves in over height h at a draft angle of deg degrees (records Draft)."""
    _pending.append({'type': 'draft', 'detail': '%s\u00b0' % _fmt(deg),
                     'params': {'angle_deg': _num(deg), 'where': 'walls over %s mm of height' % _fmt(h)}})
    _last[0] = _pending[-1]
    return float(h) * math.tan(math.radians(deg))


def fillet(points, index, r, steps=None):
    """Round corner `index` of a 2D polygon/profile with radius r. Works for convex and concave corners.
    Returns a new point list. The corner must have room: r / tan(angle/2) must fit on both edges."""
    pts = [tuple(map(float, p)) for p in points]
    n = len(pts)
    P = np.array(pts[index]); A = np.array(pts[(index - 1) % n]); B = np.array(pts[(index + 1) % n])
    u, v = A - P, B - P
    la, lb = np.linalg.norm(u), np.linalg.norm(v)
    if la == 0 or lb == 0 or r <= 0:
        return pts
    u, v = u / la, v / lb
    theta = math.acos(max(-1.0, min(1.0, float(np.dot(u, v)))))   # inside angle between the two edges
    if theta < 1e-6 or abs(theta - math.pi) < 1e-6:
        return pts                                                   # straight or folded back: nothing to round
    d = r / math.tan(theta / 2)
    if d > la + 1e-9 or d > lb + 1e-9:
        raise ValueError('fillet r=%g does not fit at corner %d (needs %.3f mm on each edge)' % (r, index, d))
    T1, T2 = P + u * d, P + v * d
    bis = (u + v) / np.linalg.norm(u + v)
    C = P + bis * (r / math.sin(theta / 2))
    a1 = math.atan2(*(T1 - C)[::-1]); a2 = math.atan2(*(T2 - C)[::-1])
    da = (a2 - a1 + math.pi) % (2 * math.pi) - math.pi              # the short way round
    steps = steps or max(4, int(math.ceil(abs(da) / math.radians(7.5))))
    _pending.append({'type': 'fillet', 'detail': 'R%s' % _fmt(r),
                     'params': {'radius': _num(r), 'where': 'profile corner %d at (%s, %s)' % (index, _fmt(P[0]), _fmt(P[1]))}})
    arc = [tuple(C + r * np.array([math.cos(a1 + da * k / steps), math.sin(a1 + da * k / steps)])) for k in range(steps + 1)]
    _pending[-1]['_geo'] = [tuple(map(float, q)) for q in arc]      # the profile polyline it made (for face tags)
    _last[0] = _pending[-1]
    return pts[:index] + arc + pts[index + 1:]


def fillet_all(points, r, indices=None):
    """Round several corners (indices into the ORIGINAL list; default all)."""
    pts = [tuple(map(float, p)) for p in points]
    idx = sorted(range(len(pts)) if indices is None else indices, reverse=True)   # from the end so indices stay valid
    for i in idx:
        pts = fillet(pts, i, r)
    return pts


def chamfer(points, index, d):
    pts = [tuple(map(float, p)) for p in points]
    n = len(pts)
    P = np.array(pts[index]); A = np.array(pts[(index - 1) % n]); B = np.array(pts[(index + 1) % n])
    la, lb = np.linalg.norm(A - P), np.linalg.norm(B - P)
    if d > la or d > lb:
        raise ValueError('chamfer d=%g does not fit at corner %d' % (d, index))
    _pending.append({'type': 'chamfer', 'detail': '%s mm' % _fmt(d),
                     'params': {'distance': _num(d), 'where': 'profile corner %d at (%s, %s)' % (index, _fmt(P[0]), _fmt(P[1]))}})
    c1, c2 = tuple(map(float, P + (A - P) / la * d)), tuple(map(float, P + (B - P) / lb * d))
    _pending[-1]['_geo'] = [c1, c2]
    _last[0] = _pending[-1]
    return pts[:index] + [c1, c2] + pts[index + 1:]


# ---------------------------------------------------------------- booleans and moves
def union(*parts):
    if len(parts) < 2:
        return parts[0]
    _feats.append({'type': 'boolean', 'detail': 'union of %d bodies' % len(parts), 'params': {'op': 'union', 'bodies': len(parts)}})
    _last[0] = _feats[-1]
    return Manifold.batch_boolean(list(parts), m3.OpType.Add)


def difference(base, *cutters):
    """base minus the cutters. A cutter made by cylinder/box/extrude/revolve is listed as a Cut, not a boss."""
    if not cutters:
        return base
    marked = False
    for c in cutters:
        for p, i in _owner:
            if p is c and _feats[i]['type'] in ('extrude', 'revolve'):
                _feats[i]['type'] = 'cut'          # changed in place: a bind() on it stays
                _feats[i]['params'] = dict(_feats[i].get('params') or {}, op='subtract')
                marked = True
    if not marked:
        _feats.append({'type': 'cut', 'detail': '%d bod%s' % (len(cutters), 'ies' if len(cutters) > 1 else 'y'),
                       'params': {'op': 'subtract', 'bodies': len(cutters)}})
    return base - (Manifold.batch_boolean(list(cutters), m3.OpType.Add) if len(cutters) > 1 else cutters[0])


def intersection(*parts):
    if len(parts) < 2:
        return parts[0]
    _feats.append({'type': 'boolean', 'detail': 'intersection of %d bodies' % len(parts), 'params': {'op': 'intersect', 'bodies': len(parts)}})
    return Manifold.batch_boolean(list(parts), m3.OpType.Intersect)


def _carry(old, new):
    """A moved/turned part keeps the feature that made it (so difference() can still call it a Cut)."""
    for p, i in list(_owner):
        if p is old:
            _owner.append((new, i))
    return new


def move(part, x=0, y=0, z=0):
    return _carry(part, part.translate((float(x), float(y), float(z))))


def turn(part, rx=0, ry=0, rz=0):
    return _carry(part, part.rotate((float(rx), float(ry), float(rz))))


# ---------------------------------------------------------------- output
def report(part):
    lo = part.bounding_box()
    return {'closed': part.status() == m3.Error.NoError and not part.is_empty(), 'volume_mm3': round(part.volume(), 3),
            'triangles': part.num_tri(), 'genus': part.genus(), 'bounds': [round(v, 3) for v in lo]}


def _arrays(part, sharp_deg=30.0):
    """positions (N,3) float32, normals (N,3) float32, indices (M,3) uint32. Vertices split at sharp edges."""
    withn = part.calculate_normals(0, float(sharp_deg))   # normals go in the first 3 extra properties (columns 3-5)
    mesh = withn.to_mesh()
    vp = np.asarray(mesh.vert_properties, dtype=np.float64)
    pos = vp[:, :3].astype(np.float32)
    nrm = vp[:, 3:6] if vp.shape[1] >= 6 else np.zeros_like(vp[:, :3])
    ln = np.linalg.norm(nrm, axis=1, keepdims=True); ln[ln == 0] = 1
    return pos, (nrm / ln).astype(np.float32), np.asarray(mesh.tri_verts, dtype=np.uint32)


def face_tags(part, sharp_deg=30.0):
    """Per GLB triangle (same order as export_glb): 1-based feature number (1 = f1, ...), 0 = unknown."""
    f = np.asarray(part.calculate_normals(0, float(sharp_deg)).to_mesh().face_id, dtype=np.int64) - FACE_BASE
    f[(f < 0) | (f >= len(_feats) + len(_pending))] = -1
    return (f + 1).astype(np.uint16)


def export_stl(part, path):
    mesh = part.to_mesh()
    v = np.asarray(mesh.vert_properties, dtype=np.float64)[:, :3]
    t = np.asarray(mesh.tri_verts, dtype=np.int64)
    a, b, c = v[t[:, 0]], v[t[:, 1]], v[t[:, 2]]
    n = np.cross(b - a, c - a); ln = np.linalg.norm(n, axis=1, keepdims=True); ln[ln == 0] = 1; n = n / ln
    rec = np.zeros(len(t), dtype=[('n', '<f4', 3), ('a', '<f4', 3), ('b', '<f4', 3), ('c', '<f4', 3), ('x', '<u2')])
    rec['n'], rec['a'], rec['b'], rec['c'] = n, a, b, c
    with open(path, 'wb') as f:
        f.write(b'napkin cad_kit'.ljust(80, b' '))
        f.write(struct.pack('<I', len(t)))
        f.write(rec.tobytes())
    save_features(path + '.features.json')
    return path


def export_glb(part, path, color=(0.25, 0.5, 0.9), name='part'):
    pos, nrm, idx = _arrays(part)
    bpos, bnrm, bidx = pos.tobytes(), nrm.tobytes(), idx.reshape(-1).tobytes()
    blob = bpos + bnrm + bidx
    blob += b'\x00' * ((4 - len(blob) % 4) % 4)
    col = [float(c) for c in color][:3] + [1.0]
    gltf = {
        'asset': {'version': '2.0', 'generator': 'napkin cad_kit'},
        'scene': 0, 'scenes': [{'nodes': [0]}], 'nodes': [{'mesh': 0, 'name': name}],
        # extras.napkin_faces: base64 uint16 per triangle, the feature that made it (1 = f1, 0 = unknown); three.js puts it in userData
        'meshes': [{'name': name, 'primitives': [{'attributes': {'POSITION': 0, 'NORMAL': 1}, 'indices': 2, 'material': 0}],
                    'extras': {'napkin_faces': base64.b64encode(face_tags(part).astype('<u2').tobytes()).decode('ascii')}}],
        'materials': [{'name': 'body', 'pbrMetallicRoughness': {'baseColorFactor': col, 'metallicFactor': 0.0, 'roughnessFactor': 0.6}}],
        'buffers': [{'byteLength': len(blob)}],
        'bufferViews': [
            {'buffer': 0, 'byteOffset': 0, 'byteLength': len(bpos), 'target': 34962},
            {'buffer': 0, 'byteOffset': len(bpos), 'byteLength': len(bnrm), 'target': 34962},
            {'buffer': 0, 'byteOffset': len(bpos) + len(bnrm), 'byteLength': len(bidx), 'target': 34963}],
        'accessors': [
            {'bufferView': 0, 'componentType': 5126, 'count': len(pos), 'type': 'VEC3',
             'min': pos.min(axis=0).tolist(), 'max': pos.max(axis=0).tolist()},
            {'bufferView': 1, 'componentType': 5126, 'count': len(nrm), 'type': 'VEC3'},
            {'bufferView': 2, 'componentType': 5125, 'count': int(idx.size), 'type': 'SCALAR'}],
    }
    js = json.dumps(gltf, separators=(',', ':')).encode('utf-8')
    js += b' ' * ((4 - len(js) % 4) % 4)
    total = 12 + 8 + len(js) + 8 + len(blob)
    with open(path, 'wb') as f:
        f.write(struct.pack('<4sII', b'glTF', 2, total))
        f.write(struct.pack('<I4s', len(js), b'JSON')); f.write(js)
        f.write(struct.pack('<I4s', len(blob), b'BIN\x00')); f.write(blob)
    save_features(path + '.features.json')
    return path


def finish(part, script, color=(0.25, 0.5, 0.9)):
    """The end of a part script: <script dir>/<STEM>.glb and .stl (+ features.json), REPORT {json}, DONE.
    Exits 1 if the part is not closed or is empty (rebuild.py then hands the edit to Claude)."""
    base = os.path.join(os.path.dirname(os.path.abspath(script)), os.path.splitext(os.path.basename(script))[0].upper())
    r = report(part)
    ok = r['closed'] and r['triangles'] > 0 and r['volume_mm3'] > 0
    if ok:
        export_glb(part, base + '.glb', color)
        export_stl(part, base + '.stl')
    r['glb'] = base + '.glb'
    try:
        sys.stdout.reconfigure(errors='replace')
    except Exception:
        pass
    print('REPORT ' + json.dumps(r), flush=True)
    print('DONE' if ok else 'DONE (FAILED: the part is not closed or is empty; nothing written)', flush=True)
    if not ok:
        sys.exit(1)
    return r


# ---------------------------------------------------------------- demo
def demo_part():
    """A stepped post: a 40 mm flange 5 mm thick, a 16 mm post 25 mm tall with a 2 deg draft,
    a 2 mm fillet where the post meets the flange, a 0.5 mm chamfer on the top edge, a 6.4 mm hole through."""
    reset_features()
    top_r = 8.0 - draft(25.0, 2.0)
    profile = [(0, 0), (20, 0), (20, 5), (8, 5), (top_r, 30), (0, 30)]
    profile = chamfer(profile, 4, 0.5)        # top outer edge (index 4 = (top_r, 30))
    profile = fillet(profile, 3, 2.0)         # inside corner post/flange (index 3 = (8, 5))
    return hole(revolve(profile, 128), 0, 0, 6.4)


def main(argv):
    try:
        sys.stdout.reconfigure(errors='replace')   # degree and diameter signs on an old Windows console
    except Exception:
        pass
    if not argv or argv[0] != 'demo':
        print(__doc__); return 0
    out = os.path.dirname(os.path.abspath(__file__)) if len(argv) < 2 else argv[1]
    print('1/3 building the demo post', flush=True)
    part = demo_part()
    r = report(part)
    print('2/3 %s' % json.dumps(r), flush=True)
    print('    features: ' + ', '.join('%s - %s' % (f['name'], f['detail']) for f in features()), flush=True)
    g = export_glb(part, os.path.join(out, 'demo.glb'))
    s = export_stl(part, os.path.join(out, 'demo.stl'))
    print('3/3 wrote %s (%d bytes) and %s (%d bytes)' % (g, os.path.getsize(g), s, os.path.getsize(s)), flush=True)
    print('DONE' if r['closed'] else 'DONE (WARNING: not closed)')
    return 0 if r['closed'] else 1


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
