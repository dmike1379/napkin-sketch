"""Napkin Sketch - parts_glb: build ONE GLB from several part files, each its own named, colored part (N-96 Parts view).

Called by post_model.py --parts (imported only then, so post_model.py itself stays Python stdlib only); the checks
(checks/py_check.py, checks/parts_check.py) call it too. Needs numpy; manifold3d (cad_kit's) for smooth normals and decimation.

    parse_parts('Body=models/a.stl:#ffffff,Base=models/b.stl:#1f4fd8,Syringe=models/s.stl:#cfe8ff:0.4')
        -> [{name, path, color, opacity}]   (read from the right, so C:\\ paths work; a comma separates parts)
    build(parts, out_path, max_bytes) -> info dict (bytes, triangles per part, decimated?, notes)   raises PartsError

The GLB (glTF 2.0, binary): one scene node per part, in the order given, named after the part, with its own mesh and
material (the color as typed, opacity under 1 = see-through) and extras.napkin_part = {name, color, opacity}, which the
page reads to list the parts. Every part keeps its own coordinates (mm, Z up, one shared frame): nothing is moved or
centered here; the page centers the whole model. Inputs: .stl (binary or ASCII) or a single-part .glb (cad_kit's;
its normals and face tags are kept; only the first such part keeps face tags, since each numbers its features from f1).
Over max_bytes: closed parts (STL or GLB) are simplified (manifold3d) with a tolerance that grows from 0.01 % to 1 % of
each part's own size; no part is ever simplified away. If that is not enough, or no part is closed, the build stops
with a plain error.
"""
import base64, json, os, re, struct

import numpy as np

MAX_PARTS = 32
SHARP_DEG = 30.0                      # same as cad_kit: normals split where faces turn more than this (crisp CAD edges)
PART_RE = re.compile(r'^\s*([^=]+?)\s*=\s*(.+?)\s*:\s*(#[0-9a-fA-F]{6}|#[0-9a-fA-F]{3})\s*(?::\s*([0-9]*\.?[0-9]+)\s*)?$')


class PartsError(Exception):
    pass


def clean_name(s):
    """Plain text for a part name: no control or markup characters, at most 40 characters."""
    s = re.sub(r'[\x00-\x1f\x7f<>"`]', ' ', str(s or '')).strip()
    return re.sub(r'\s+', ' ', s)[:40]


def parse_parts(text):
    out = []
    for item in [s for s in str(text or '').split(',') if s.strip()]:
        m = PART_RE.match(item)
        if not m:
            raise PartsError('cannot read part "%s": write it as Name=file.stl:#rrggbb or Name=file.stl:#rrggbb:0.4' % item.strip()[:80])
        name, path, color, op = clean_name(m.group(1)), m.group(2), m.group(3).lower(), m.group(4)
        if not name:
            raise PartsError('a part has no name: %s' % item.strip()[:80])
        if len(color) == 4:
            color = '#' + ''.join(ch * 2 for ch in color[1:])
        opacity = 1.0 if op is None else float(op)
        if not 0.05 <= opacity <= 1.0:
            raise PartsError('part "%s": opacity must be from 0.05 to 1 (got %s)' % (name, op))
        out.append({'name': name, 'path': path, 'color': color, 'opacity': opacity})
    if len(out) < 1:
        raise PartsError('no parts given')
    if len(out) > MAX_PARTS:
        raise PartsError('%d parts; at most %d' % (len(out), MAX_PARTS))
    names = [p['name'].lower() for p in out]
    if len(set(names)) != len(names):
        raise PartsError('two parts have the same name; give each its own')
    return out


def srgb_to_linear(hex_color):
    """'#1f4fd8' -> linear [r, g, b]: glTF colors are linear; three.js shows them back as the same sRGB hex."""
    out = []
    for i in (1, 3, 5):
        c = int(hex_color[i:i + 2], 16) / 255.0
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return out


# ---------------------------------------------------------------- reading
def read_stl(path):
    """-> (positions (n,3) float32, triangles (m,3) uint32), vertices welded (STL repeats them per triangle)."""
    with open(path, 'rb') as f:
        data = f.read()
    tri = None
    ascii_ = data[:5].lower() == b'solid' and b'facet' in data[:4096].lower()   # some binary headers also start "solid"
    if len(data) >= 84 and not ascii_:
        n = struct.unpack_from('<I', data, 80)[0]
        if n > 0 and len(data) >= 84 + 50 * n:            # extra bytes at the end are fine (three.js reads those too)
            rec = np.frombuffer(data, dtype=np.dtype([('n', '<f4', 3), ('v', '<f4', (3, 3)), ('a', '<u2')]), count=n, offset=84)
            tri = np.array(rec['v'], dtype=np.float32)
    if tri is None:
        txt = data.decode('ascii', 'replace')
        if not txt.lstrip().lower().startswith('solid'):
            raise PartsError('%s is not an STL file' % os.path.basename(path))
        nums = re.findall(r'vertex\s+(\S+)\s+(\S+)\s+(\S+)', txt)
        if not nums or len(nums) % 3:
            raise PartsError('%s: no triangles found' % os.path.basename(path))
        tri = np.array(nums, dtype=np.float32).reshape(-1, 3, 3)
    if not len(tri):
        raise PartsError('%s has no triangles' % os.path.basename(path))
    if not np.isfinite(tri).all():
        raise PartsError('%s has broken numbers (NaN or infinite)' % os.path.basename(path))
    pos, inv = np.unique(tri.reshape(-1, 3), axis=0, return_inverse=True)
    t = inv.reshape(-1, 3).astype(np.uint32)
    t = t[(t[:, 0] != t[:, 1]) & (t[:, 1] != t[:, 2]) & (t[:, 0] != t[:, 2])]   # drop triangles with no area
    return pos.astype(np.float32), t


_COMP = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
_NCOMP = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}


def _accessor(gltf, binc, i):
    a = gltf['accessors'][i]
    bv = gltf['bufferViews'][a['bufferView']]
    dt, nc, count = np.dtype(_COMP[a['componentType']]), _NCOMP[a['type']], a['count']
    start = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
    stride = bv.get('byteStride') or dt.itemsize * nc
    raw = np.frombuffer(binc, dtype=np.uint8, count=stride * (count - 1) + dt.itemsize * nc, offset=start)
    rows = np.lib.stride_tricks.as_strided(raw, shape=(count, dt.itemsize * nc), strides=(stride, 1))
    return np.ascontiguousarray(rows).view(dt).reshape(count, nc)


def read_glb(path):
    """A single-part GLB (cad_kit's): -> (positions, normals or None, triangles, napkin_faces b64 or None).
    Several meshes or primitives are joined into one part; node moves are not supported (an error says so)."""
    with open(path, 'rb') as f:
        data = f.read()
    if data[:4] != b'glTF' or len(data) < 20:
        raise PartsError('%s does not start with glTF' % os.path.basename(path))
    jl = struct.unpack_from('<I', data, 12)[0]
    gltf = json.loads(data[20:20 + jl].decode('utf-8'))
    binc = b''
    if len(data) > 20 + jl + 8:
        bl = struct.unpack_from('<I', data, 20 + jl)[0]
        binc = data[28 + jl:28 + jl + bl]
    for nd in gltf.get('nodes', []):
        if any(k in nd for k in ('matrix', 'translation', 'rotation', 'scale')):
            raise PartsError('%s moves its nodes (translation/rotation/scale); export it as STL instead' % os.path.basename(path))
    P, N, T, faces, base, prims = [], [], [], None, 0, 0
    for mesh in gltf.get('meshes', []):
        for pr in mesh.get('primitives', []):
            if pr.get('mode', 4) != 4:
                continue
            prims += 1
            pos = _accessor(gltf, binc, pr['attributes']['POSITION']).astype(np.float32)
            nrm = _accessor(gltf, binc, pr['attributes']['NORMAL']).astype(np.float32) if 'NORMAL' in pr['attributes'] else None
            idx = (_accessor(gltf, binc, pr['indices']).reshape(-1) if 'indices' in pr else np.arange(len(pos))).astype(np.uint32)
            P.append(pos); N.append(nrm); T.append(idx.reshape(-1, 3) + base); base += len(pos)
        faces = (mesh.get('extras') or {}).get('napkin_faces') if len(gltf.get('meshes', [])) == 1 else None
    if not P:
        raise PartsError('%s has no triangles' % os.path.basename(path))
    nrm = np.concatenate(N) if all(n is not None for n in N) else None
    tri = np.concatenate(T).astype(np.uint32)
    if prims != 1 or not isinstance(faces, str):
        faces = None
    return np.concatenate(P), nrm, tri, faces


# ---------------------------------------------------------------- shaping
def _manifold(pos, tri):
    """A closed manifold3d solid from a welded mesh, or None (not closed, or manifold3d missing)."""
    try:
        import manifold3d as m3
        man = m3.Manifold(m3.Mesh(vert_properties=np.ascontiguousarray(pos, dtype=np.float32),
                                  tri_verts=np.ascontiguousarray(tri, dtype=np.uint32)))
        if man.status() != m3.Error.NoError or man.is_empty():
            return None
        return man
    except Exception:
        return None


def _arrays(man):
    """positions, normals (split at sharp edges), triangles from a manifold3d solid (as cad_kit._arrays)."""
    mesh = man.calculate_normals(0, SHARP_DEG).to_mesh()
    vp = np.asarray(mesh.vert_properties, dtype=np.float64)
    nrm = vp[:, 3:6] if vp.shape[1] >= 6 else np.zeros_like(vp[:, :3])
    ln = np.linalg.norm(nrm, axis=1, keepdims=True); ln[ln == 0] = 1
    return vp[:, :3].astype(np.float32), (nrm / ln).astype(np.float32), np.asarray(mesh.tri_verts, dtype=np.uint32)


def load_part(p):
    """Read one part file -> the part dict plus pos, nrm (None = flat shading in the page), tri, faces, man, note."""
    path = p['path']
    if not os.path.isfile(path):
        raise PartsError('part "%s": file not found: %s' % (p['name'], path))
    ext = os.path.splitext(path)[1].lower()
    q = dict(p, faces=None, man=None, note='')
    if ext == '.stl':
        pos, tri = read_stl(path)
        man = _manifold(pos, tri)
        if man is not None:
            q['pos'], q['nrm'], q['tri'] = _arrays(man)
            q['man'] = man
        else:
            q['pos'], q['nrm'], q['tri'] = pos, None, tri
            q['note'] = 'not closed: flat shading, cannot be decimated'
    elif ext == '.glb':
        q['pos'], q['nrm'], q['tri'], q['faces'] = read_glb(path)
        # its vertices are split at sharp edges (normals): weld them to get a closed solid for decimation, if needed later
        w, inv = np.unique(q['pos'], axis=0, return_inverse=True)
        t = inv.reshape(-1)[q['tri']].astype(np.uint32)
        q['man'] = _manifold(w.astype(np.float32), t[(t[:, 0] != t[:, 1]) & (t[:, 1] != t[:, 2]) & (t[:, 0] != t[:, 2])])
        q['note'] = 'face tags kept' if q['faces'] else ''
        if q['man'] is None:
            q['note'] = (q['note'] + ', ' if q['note'] else '') + 'not closed: cannot be decimated'
    else:
        raise PartsError('part "%s": the file must be .stl or .glb' % p['name'])
    q['tris0'] = len(q['tri'])
    return q


# ---------------------------------------------------------------- writing
def _pad4(b, fill=b'\x00'):
    return b + fill * ((4 - len(b) % 4) % 4)


def glb_bytes(parts):
    """The GLB file for the loaded parts (each with pos, nrm, tri, faces)."""
    blob, views, accs, meshes, nodes, mats = b'', [], [], [], [], []

    def add(arr, target, comp, typ, minmax=False):
        nonlocal blob
        b = arr.tobytes()
        views.append({'buffer': 0, 'byteOffset': len(blob), 'byteLength': len(b), 'target': target})
        a = {'bufferView': len(views) - 1, 'componentType': comp, 'count': int(arr.shape[0]) if typ != 'SCALAR' else int(arr.size), 'type': typ}
        if minmax:
            a['min'], a['max'] = arr.min(axis=0).tolist(), arr.max(axis=0).tolist()
        accs.append(a)
        blob = _pad4(blob + b)
        return len(accs) - 1

    for i, p in enumerate(parts):
        attrs = {'POSITION': add(np.ascontiguousarray(p['pos'], dtype='<f4'), 34962, 5126, 'VEC3', True)}
        if p['nrm'] is not None:
            attrs['NORMAL'] = add(np.ascontiguousarray(p['nrm'], dtype='<f4'), 34962, 5126, 'VEC3')
        small = len(p['pos']) < 65536            # 2-byte indices when they fit: a third smaller
        idx = add(np.ascontiguousarray(p['tri'].reshape(-1), dtype='<u2' if small else '<u4'), 34963, 5123 if small else 5125, 'SCALAR')
        mesh = {'name': p['name'], 'primitives': [{'attributes': attrs, 'indices': idx, 'material': i}]}
        if p.get('faces'):
            mesh['extras'] = {'napkin_faces': p['faces']}
        meshes.append(mesh)
        m = {'name': p['name'], 'pbrMetallicRoughness': {'baseColorFactor': srgb_to_linear(p['color']) + [round(p['opacity'], 3)],
                                                        'metallicFactor': 0.0, 'roughnessFactor': 0.6}}
        if p['opacity'] < 1:
            m['alphaMode'] = 'BLEND'
        mats.append(m)
        nodes.append({'name': p['name'], 'mesh': i, 'extras': {'napkin_part': {'name': p['name'], 'color': p['color'], 'opacity': round(p['opacity'], 3)}}})
    gltf = {'asset': {'version': '2.0', 'generator': 'napkin parts_glb'}, 'scene': 0,
            'scenes': [{'name': 'parts', 'nodes': list(range(len(nodes)))}], 'nodes': nodes, 'meshes': meshes, 'materials': mats,
            'buffers': [{'byteLength': len(blob)}], 'bufferViews': views, 'accessors': accs}
    js = _pad4(json.dumps(gltf, separators=(',', ':')).encode('utf-8'), b' ')
    head = struct.pack('<4sII', b'glTF', 2, 12 + 8 + len(js) + 8 + len(blob))
    return head + struct.pack('<I4s', len(js), b'JSON') + js + struct.pack('<I4s', len(blob), b'BIN\x00') + blob


def build(parts, out_path, max_bytes, log=print):
    """Read every part, write the GLB to out_path (decimating closed parts if it would pass max_bytes). -> info dict."""
    loaded = []
    for i, p in enumerate(parts):
        q = load_part(p)
        if q['faces'] and any(o['faces'] for o in loaded):     # every cad_kit GLB numbers its features from f1: one set only
            q['faces'], q['note'] = None, 'face tags dropped (only the first GLB part keeps them)'
        log('    part %d/%d %s: %d triangles, %s%s%s' % (i + 1, len(parts), q['name'], q['tris0'], q['color'],
            '' if q['opacity'] >= 1 else ', opacity %g' % q['opacity'], (', ' + q['note']) if q['note'] else ''))
        loaded.append(q)
    data, k = glb_bytes(loaded), 0.0
    if len(data) > max_bytes:
        can = [q for q in loaded if q['man'] is not None]
        if not can:
            raise PartsError('the GLB would be %.2f MB (limit %g MB) and no part is closed, so none can be decimated: '
                             'export with fewer segments' % (len(data) / 2 ** 20, round(max_bytes / 2 ** 20, 2)))
        for q in can:      # each part's tolerance comes from its OWN size, so a small pin keeps its shape beside a big body
            q['diag'] = float(np.linalg.norm(q['pos'].max(axis=0) - q['pos'].min(axis=0))) or 1.0
        k = 1e-4
        while len(data) > max_bytes and k <= 0.01:
            for q in can:
                pos, nrm, tri = _arrays(q['man'].simplify(q['diag'] * k))
                if len(tri) >= 4:          # never let a part vanish: keep its last good mesh
                    q['pos'], q['nrm'], q['tri'], q['faces'] = pos, nrm, tri, None
            data = glb_bytes(loaded)
            log('    decimated to %g %% of each part\'s size: %.2f MB' % (k * 100, len(data) / 2 ** 20))
            if len(data) > max_bytes:
                k *= 2
        if len(data) > max_bytes:
            raise PartsError('the GLB is still %.2f MB after decimating to 1%% of each part\'s size; limit %g MB: '
                             'export with fewer segments' % (len(data) / 2 ** 20, round(max_bytes / 2 ** 20, 2)))
    if os.path.dirname(out_path):
        os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, 'wb') as f:
        f.write(data)
    return {'path': out_path, 'bytes': len(data), 'decimated_pct': round(k * 100, 4) if k else None,
            'parts': [{'name': q['name'], 'color': q['color'], 'opacity': q['opacity'], 'triangles': len(q['tri']),
                       'triangles_in': q['tris0'], 'smooth': q['nrm'] is not None} for q in loaded]}

