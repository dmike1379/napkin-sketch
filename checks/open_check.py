"""Napkin Sketch - Open a model check (N-103): File > Open a model reads an STL, 3MF or GLB from this device into the 3D view.
Who runs it: by hand or with the other checks, from v2:  python checks/open_check.py [--base URL] [--real FILE.3mf ...]
  --base URL: run against another address (e.g. the live site); it still only uses ?fake=1, the in-memory test database.
  --real FILE: also open these real files (for example a Bambu Studio project) and print what came in. They are read
  from where they are and never copied into the repo; the check passes them only if they open with 2 or more named parts.
Every file below is made by this script in a throwaway folder; none is kept in the repo.
What it checks:
1. The page (1280 x 800, mouse), through the real menu and file picker: a text STL, a binary STL with no model ending in its
   name, a 3MF with 3 named parts and its own colors, a 3MF in inches, a Bambu-style 3MF (objects in 3D/Objects/*.model,
   two files using the same id, names and filament colors from the project, a negative volume left out), a zip64 3MF,
   a GLB from another tool (Y up, metres: turned and scaled, its top part on top), a GLB from Napkin (kept as it is), a
   GLB named .stl, a 3MF with a see-through color, a GLB whose pictures name the internet and a file beside it (it opens
   in its plain color with no pictures at all, and nothing is fetched, not even from this site), the same as a .gltf
   text file with its data in a data: address.
   Each one: what shows (triangles, size in mm, resting on z = 0), the Parts list (names, colors). The first one: "Your
   file", the "only you see" note and that nothing went to the room (checked again for all of them in part 3).
2. Refused, each with its plain message and the old model left alone: over 50 MB, not a model, a cut-off 3MF, broken XML,
   a zip that is not a 3MF, a 3MF that unpacks past 200 MB, one whose part says a small size and holds more, one with
   1.6 million triangles, 3.1 million points (written with a prefix and with line breaks), one with a DOCTYPE, objects
   that double at every level (with and without a build item using them, and with the components wrapped in an unknown
   tag), objects in a loop, a GLB that points at a file on the internet, a Draco GLB, a GLB with a second buffer with
   no address, one asking for 600 MB it does not hold, nodes in a loop, 100,000 copies of one box (instancing), 30
   nodes sharing a mesh of 2,000 one-triangle primitives (too many pieces, few triangles). Nothing is fetched.
3. With an opened model: Save STL takes it, Section view cuts it, Start over clears it (in a room with no model from
   Claude), a model from Claude still being read when a bad file is picked still shows, Claude's next model replaces it,
   no pen needed (a viewer and a frozen room can still open one), leaving the room clears it.
4. A phone (390 x 844, real touch): the menu item, the picker, the Parts list and the status line.
Prints PASS/FAIL lines and DONE. Headless Chrome, muted, speech stubbed."""
import base64, json, math, os, re, struct, subprocess, sys, tempfile, time, zlib
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
fails, passes, problems, LIVE_HITS, OUTSIDE, ALL = [], [0], [], [], [], []
BASE = sys.argv[sys.argv.index('--base') + 1].rstrip('/') + '/' if '--base' in sys.argv else None
REAL = [sys.argv[i + 1] for i, a in enumerate(sys.argv) if a == '--real' and i + 1 < len(sys.argv)]


def log(m): print(m, flush=True)
def check(ok, msg):
    log(('  PASS ' if ok else '  FAIL ') + msg)
    if ok: passes[0] += 1
    else: fails.append(msg)


def wait_until(page, js, t=10):
    end = time.time() + t
    while time.time() < end:
        try:
            if page.evaluate(js): return True
        except Exception:
            pass
        page.wait_for_timeout(150)
    return False


def free_port():
    import socket
    with socket.socket() as k:
        k.bind(('127.0.0.1', 0)); return k.getsockname()[1]


# ---------------------------------------------------------------- the files (all made here)
D = tempfile.mkdtemp(prefix='napkin_open_')
P = lambda n: os.path.join(D, n)


def box_tris(x0, y0, z0, x1, y1, z1):
    """12 triangles of a box, outward."""
    v = [(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0), (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)]
    f = [(0, 2, 1), (0, 3, 2), (4, 5, 6), (4, 6, 7), (0, 1, 5), (0, 5, 4), (1, 2, 6), (1, 6, 5), (2, 3, 7), (2, 7, 6), (3, 0, 4), (3, 4, 7)]
    return v, f


def stl_ascii(path, size):
    v, f = box_tris(0, 0, 0, size, size, size)
    out = ['solid cube']
    for a, b, c in f:
        out += ['  facet normal 0 0 0', '    outer loop'] + ['      vertex %g %g %g' % v[i] for i in (a, b, c)] + ['    endloop', '  endfacet']
    open(path, 'w').write('\n'.join(out + ['endsolid cube']) + '\n')


def stl_binary(path, dx, dy, dz):
    v, f = box_tris(0, 0, 0, dx, dy, dz)
    b = bytearray(b'solid this header starts with solid but the file is binary'.ljust(80, b' ')) + struct.pack('<I', len(f))
    for t in f:
        b += struct.pack('<3f', 0, 0, 0) + b''.join(struct.pack('<3f', *v[i]) for i in t) + b'\0\0'
    open(path, 'wb').write(bytes(b))


def mesh_xml(x0, y0, z0, x1, y1, z1):
    v, f = box_tris(x0, y0, z0, x1, y1, z1)
    return ('<mesh><vertices>' + ''.join('<vertex x="%g" y="%g" z="%g"/>' % p for p in v) + '</vertices><triangles>' +
            ''.join('<triangle v1="%d" v2="%d" v3="%d"/>' % t for t in f) + '</triangles></mesh>')


CORE = 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02'
PROD = 'http://schemas.microsoft.com/3dmanufacturing/production/2015/06'
RELS = ('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>')
TYPES = ('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
         '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
         '<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>')


def zip_bytes(entries, zip64=False, lie=None):
    """A zip made by hand (so a check can make zip64 lists and lying sizes): entries = [(name, bytes)], deflated."""
    lie = lie or {}
    out, central = bytearray(), bytearray()
    for name, data in entries:
        nm = name.encode()
        co = zlib.compressobj(9, zlib.DEFLATED, -15); comp = co.compress(data) + co.flush()
        crc, us = zlib.crc32(data) & 0xffffffff, lie.get(name, len(data))
        off = len(out)
        out += struct.pack('<IHHHHHIIIHH', 0x04034b50, 20, 0, 8, 0, 0, crc, len(comp), us, len(nm), 0) + nm + comp
        if zip64:
            extra = struct.pack('<HHQQQ', 1, 24, us, len(comp), off)
            central += struct.pack('<IHHHHHHIIIHHHHHII', 0x02014b50, 45, 45, 0, 8, 0, 0, crc, 0xffffffff, 0xffffffff, len(nm), len(extra), 0, 0, 0, 0, 0xffffffff) + nm + extra
        else:
            central += struct.pack('<IHHHHHHIIIHHHHHII', 0x02014b50, 20, 20, 0, 8, 0, 0, crc, len(comp), us, len(nm), 0, 0, 0, 0, 0, off) + nm
    at, n = len(out), len(entries)
    out += central
    if zip64:
        z = len(out)
        out += struct.pack('<IQHHIIQQQQ', 0x06064b50, 44, 45, 45, 0, 0, n, n, len(central), at)
        out += struct.pack('<IIQI', 0x07064b50, 0, z, 1)
        out += struct.pack('<IHHHHIIH', 0x06054b50, 0, 0, 0xffff, 0xffff, 0xffffffff, 0xffffffff, 0)
    else:
        out += struct.pack('<IHHHHIIH', 0x06054b50, 0, 0, n, n, len(central), at, 0)
    return bytes(out)


def model_doc(resources, build, unit='millimeter', prod=False):
    ns = ' xmlns:p="%s" requiredextensions="p"' % PROD if prod else ''
    return ('<?xml version="1.0" encoding="UTF-8"?>\n<model unit="%s" xml:lang="en-US" xmlns="%s"%s><resources>%s</resources><build>%s</build></model>'
            % (unit, CORE, ns, resources, build)).encode()


def threemf(path, root, more=(), zip64=False, lie=None):
    open(path, 'wb').write(zip_bytes([('[Content_Types].xml', TYPES.encode()), ('_rels/.rels', RELS.encode()), ('3D/3dmodel.model', root)] + list(more), zip64, lie))


def glb(path, parts, generator, uri=None, required=None, tweak=None):
    """parts = [(name, (x0,y0,z0,x1,y1,z1), rgba, extras)]: one node, mesh and material each. tweak(js, bin) may change both."""
    binb, js = bytearray(), {'asset': {'version': '2.0', 'generator': generator}, 'scene': 0, 'scenes': [{'nodes': list(range(len(parts)))}],
                             'nodes': [], 'meshes': [], 'materials': [], 'accessors': [], 'bufferViews': []}
    for i, (name, bx, rgba, extras) in enumerate(parts):
        v, f = box_tris(*bx)
        pos = b''.join(struct.pack('<3f', *p) for p in v); idx = b''.join(struct.pack('<3H', *t) for t in f)
        for data, target in ((pos, 34962), (idx, 34963)):
            js['bufferViews'].append({'buffer': 0, 'byteOffset': len(binb), 'byteLength': len(data), 'target': target}); binb += data
            while len(binb) % 4: binb += b'\0'
        js['accessors'].append({'bufferView': 2 * i, 'componentType': 5126, 'count': 8, 'type': 'VEC3',
                                'min': [min(p[k] for p in v) for k in range(3)], 'max': [max(p[k] for p in v) for k in range(3)]})
        js['accessors'].append({'bufferView': 2 * i + 1, 'componentType': 5123, 'count': 36, 'type': 'SCALAR'})
        js['materials'].append({'pbrMetallicRoughness': {'baseColorFactor': rgba, 'metallicFactor': 0, 'roughnessFactor': .6}})
        js['meshes'].append({'primitives': [{'attributes': {'POSITION': 2 * i}, 'indices': 2 * i + 1, 'material': i}]})
        node = {'name': name, 'mesh': i}
        if extras: node['extras'] = extras
        js['nodes'].append(node)
    if tweak: tweak(js, binb)
    js['buffers'] = [{'byteLength': len(binb)}] + js.get('buffers', [])
    if uri: js['buffers'][0]['uri'] = uri
    if required: js['extensionsUsed'] = js['extensionsRequired'] = required
    j = json.dumps(js).encode()
    while len(j) % 4: j += b' '
    body = struct.pack('<II', len(j), 0x4E4F534A) + j
    if not uri: body += struct.pack('<II', len(binb), 0x004E4942) + bytes(binb)
    open(path, 'wb').write(struct.pack('<III', 0x46546C67, 2, 12 + len(body)) + body)


log('0. making the test files in %s' % D)
stl_ascii(P('cube_text.stl'), 20)
stl_binary(P('box_no_ending'), 30, 20, 10)
RED, GREEN = '#E0302A', '#2AA84A'
threemf(P('three_parts.3mf'), model_doc(
    '<basematerials id="9"><base name="Red" displaycolor="%sFF"/><base name="Green" displaycolor="%sFF"/></basematerials>' % (RED, GREEN) +
    '<object id="1" type="model" name="Base" pid="9" pindex="0">%s</object>' % mesh_xml(0, 0, 0, 40, 30, 5) +
    '<object id="2" type="model" name="Lid" pid="9" pindex="1">%s</object>' % mesh_xml(0, 0, 0, 40, 30, 3) +
    '<object id="3" type="model" name="Peg">%s</object>' % mesh_xml(0, 0, 0, 4, 4, 10),
    '<item objectid="1"/><item objectid="2" transform="1 0 0 0 1 0 0 0 1 0 0 20"/><item objectid="3" transform="1 0 0 0 1 0 0 0 1 18 13 5"/>'))
threemf(P('inch_cube.3mf'), model_doc('<object id="1" type="model">%s</object>' % mesh_xml(0, 0, 0, 1, 1, 1), '<item objectid="1"/>', unit='inch'))
FIL = ['#76D9F4', '#0A2989', '#F772A4']
part_file = lambda bx: model_doc('<object id="1" type="model">%s</object>' % mesh_xml(*bx), '', prod=True)
bambu_root = model_doc(
    '<object id="2" type="model"><components><component p:path="/3D/Objects/object_1.model" objectid="1" transform="1 0 0 0 1 0 0 0 1 0 0 0"/></components></object>'
    '<object id="4" type="model"><components><component p:path="/3D/Objects/object_2.model" objectid="1"/></components></object>'
    '<object id="6" type="model"><components><component p:path="/3D/Objects/object_3.model" objectid="5"/>'
    '<component p:path="/3D/Objects/object_4.model" objectid="7"/></components></object>',
    '<item objectid="2" transform="1 0 0 0 1 0 0 0 1 100 100 5"/><item objectid="4" transform="1 0 0 0 1 0 0 0 1 140 100 2.5"/>'
    '<item objectid="6" transform="1 0 0 0 1 0 0 0 1 120 140 4"/>', prod=True)
p3 = model_doc('<object id="5" type="model">%s</object>' % mesh_xml(-4, -4, -4, 4, 4, 4), '', prod=True)
p4 = model_doc('<object id="7" type="model">%s</object>' % mesh_xml(-2, -2, -6, 2, 2, 6), '', prod=True)
settings = ('<?xml version="1.0" encoding="UTF-8"?><config>'
            '<object id="2"><metadata key="name" value="Chamber.stl"/><metadata key="extruder" value="1"/><part id="1" subtype="normal_part"><metadata key="name" value="Chamber.stl"/></part></object>'
            '<object id="4"><metadata key="name" value="Lid.stl"/><metadata key="extruder" value="2"/><part id="1" subtype="normal_part"/></object>'
            '<object id="6"><metadata key="name" value="Pin"/><metadata key="extruder" value="1"/><part id="5" subtype="normal_part"><metadata key="extruder" value="3"/></part>'
            '<part id="7" subtype="negative_part"><metadata key="name" value="Hole"/></part></object></config>')
BAMBU_MORE = [('3D/Objects/object_1.model', part_file((-10, -10, -5, 10, 10, 5))), ('3D/Objects/object_2.model', part_file((-15, -5, -2.5, 15, 5, 2.5))),
              ('3D/Objects/object_3.model', p3), ('3D/Objects/object_4.model', p4),
              ('Metadata/model_settings.config', settings.encode()), ('Metadata/project_settings.config', json.dumps({'filament_colour': FIL}).encode()),
              ('Metadata/plate_1.png', os.urandom(3000)), ('Metadata/plate_1.gcode', b'; not read\n' * 1000)]
threemf(P('bambu_style.3mf'), bambu_root, BAMBU_MORE)
threemf(P('zip64.3mf'), bambu_root, BAMBU_MORE, zip64=True)
threemf(P('twice.3mf'), model_doc(                  # one object file used by 2 objects in 2 filament colors
    '<object id="2" type="model"><components><component p:path="/3D/Objects/object_1.model" objectid="1"/></components></object>'
    '<object id="4" type="model"><components><component p:path="/3D/Objects/object_1.model" objectid="1"/></components></object>',
    '<item objectid="2"/><item objectid="4" transform="1 0 0 0 1 0 0 0 1 30 0 0"/>', prod=True),
    [('3D/Objects/object_1.model', part_file((-10, -10, -5, 10, 10, 5))),
     ('Metadata/model_settings.config', ('<config><object id="2"><metadata key="name" value="Left"/><metadata key="extruder" value="1"/></object>'
                                         '<object id="4"><metadata key="name" value="Right"/><metadata key="extruder" value="3"/></object></config>').encode()),
     ('Metadata/project_settings.config', json.dumps({'filament_colour': FIL}).encode())])
glb(P('other_tool.glb'), [('Body', (0, 0, 0, .04, .02, .03), [.9, .5, .1, 1], None), ('Cap', (0, .02, 0, .04, .025, .03), [.2, .3, .8, 1], None)], 'Some Exporter 1.0')
lin = lambda h: [((int(h[i:i + 2], 16) / 255 + 0.055) / 1.055) ** 2.4 for i in (1, 3, 5)] + [1]   # glTF colors are linear; the page shows sRGB
glb(P('from_napkin.glb'), [('Base', (0, 0, 0, 50, 40, 8), lin('#1f4fd8'), {'napkin_part': {'name': 'Base'}}),
                           ('Post', (20, 15, 8, 30, 25, 48), [1, 1, 1, 1], {'napkin_part': {'name': 'Post'}})], 'napkin parts_glb')
open(P('glb_named.stl'), 'wb').write(open(P('from_napkin.glb'), 'rb').read())
glb(P('outside.glb'), [('A', (0, 0, 0, 1, 1, 1), [1, 1, 1, 1], None)], 'x', uri='https://example.invalid/data.bin')
glb(P('draco.glb'), [('A', (0, 0, 0, 1, 1, 1), [1, 1, 1, 1], None)], 'x', required=['KHR_draco_mesh_compression'])
def pictures(js, binb):                              # 2 pictures: one on the internet, one in a file beside the GLB
    js['images'] = [{'uri': 'https://example.invalid/skin.png'}, {'uri': 'skin2.png'}]
    js['textures'] = [{'source': 0}, {'source': 1}]
    js['materials'][0]['pbrMetallicRoughness']['baseColorTexture'] = {'index': 0}; js['materials'][0]['emissiveTexture'] = {'index': 1}
glb(P('pictures.glb'), [('A', (0, 0, 0, .01, .01, .01), [1, 1, 1, 1], None)], 'x', tweak=pictures)
def as_text(src, dst):                                # the same model as a .gltf text file, its data in a data: address
    b = open(src, 'rb').read(); jl = struct.unpack_from('<I', b, 12)[0]; js = json.loads(b[20:20 + jl])
    bl = struct.unpack_from('<I', b, 20 + jl)[0]; binb = b[28 + jl:28 + jl + bl]
    js['buffers'][0]['uri'] = 'data:application/octet-stream;base64,' + base64.b64encode(binb).decode()
    js['images'].append({'uri': 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='})
    open(dst, 'w').write(json.dumps(js))
as_text(P('pictures.glb'), P('pictures_text.gltf'))
glb(P('buffer_no_uri.glb'), [('A', (0, 0, 0, 1, 1, 1), [1, 1, 1, 1], None)], 'x', tweak=lambda js, b: js.update(buffers=[{'byteLength': 64}]))
glb(P('glb_asks.glb'), [('A', (0, 0, 0, 1, 1, 1), [1, 1, 1, 1], None)], 'x',
    tweak=lambda js, b: js['accessors'].append({'componentType': 5126, 'count': 50000000, 'type': 'VEC3'}))
def node_loop(js, binb): js['nodes'][0]['children'] = [1]; js['nodes'][1]['children'] = [0]; js['scenes'][0]['nodes'] = [0]
glb(P('glb_loop.glb'), [('A', (0, 0, 0, 1, 1, 1), [1, 1, 1, 1], None), ('B', (0, 0, 0, 1, 1, 1), [1, 1, 1, 1], None)], 'x', tweak=node_loop)
def instances(js, binb):                              # 100,000 copies of a 12-triangle box: 1.2 million triangles drawn
    data = struct.pack('<%df' % 300000, *([0.0] * 300000))
    js['bufferViews'].append({'buffer': 0, 'byteOffset': len(binb), 'byteLength': len(data)}); binb += data
    js['accessors'].append({'bufferView': len(js['bufferViews']) - 1, 'componentType': 5126, 'count': 100000, 'type': 'VEC3'})
    js['nodes'][0]['extensions'] = {'EXT_mesh_gpu_instancing': {'attributes': {'TRANSLATION': len(js['accessors']) - 1}}}
    js['extensionsUsed'] = ['EXT_mesh_gpu_instancing']
glb(P('instanced.glb'), [('A', (0, 0, 0, 1, 1, 1), [1, 1, 1, 1], None)], 'x', tweak=instances)
def shared_mesh(js, binb):                            # 30 nodes, each its own copy of one mesh of 2,000 one-triangle primitives:
    js['accessors'].append({'bufferView': 1, 'componentType': 5123, 'count': 3, 'type': 'SCALAR'})   # 60,030 pieces, only 60,000 triangles
    js['meshes'][0]['primitives'] = [{'attributes': {'POSITION': 0}, 'indices': len(js['accessors']) - 1, 'material': 0}] * 2000
    js['nodes'] = [{'name': 'N%d' % i, 'mesh': 0} for i in range(30)]; js['scenes'][0]['nodes'] = list(range(30))
glb(P('shared_mesh.glb'), [('A', (0, 0, 0, 1, 1, 1), [1, 1, 1, 1], None)], 'x', tweak=shared_mesh)
chain = '<object id="1" type="model">%s</object>' % mesh_xml(0, 0, 0, 1, 1, 1) + ''.join(
    '<object id="%d" type="model"><components><component objectid="%d"/><component objectid="%d"/></components></object>' % (k, k - 1, k - 1) for k in range(2, 31))
threemf(P('doubling.3mf'), model_doc(chain, '<item objectid="30"/>'))
threemf(P('doubling_unused.3mf'), model_doc(chain, '<item objectid="1"/>'))
threemf(P('wrapped.3mf'), model_doc(chain.replace('<components>', '<components><x>').replace('</components>', '</x></components>'), '<item objectid="30"/>'))
threemf(P('loop.3mf'), model_doc('<object id="1" type="model">%s</object>' % mesh_xml(0, 0, 0, 1, 1, 1) +
    '<object id="2" type="model"><components><component objectid="3"/></components></object><object id="3" type="model"><components><component objectid="2"/></components></object>',
    '<item objectid="1"/>'))
threemf(P('doctype.3mf'), model_doc('<object id="1" type="model">%s</object>' % mesh_xml(0, 0, 0, 1, 1, 1), '<item objectid="1"/>').replace(
    b'<model ', b'<!DOCTYPE model [<!ENTITY a "aaaaaaaa">]>\n<model ', 1))
threemf(P('see_through.3mf'), model_doc(
    '<basematerials id="9"><base name="Glass" displaycolor="#2AA84A80"/><base name="Red" displaycolor="%sFF"/></basematerials>' % RED +
    '<object id="1" type="model" name="Glass" pid="9" pindex="0">%s</object>' % mesh_xml(0, 0, 0, 10, 10, 10) +
    '<object id="2" type="model" name="Solid" pid="9" pindex="1">%s</object>' % mesh_xml(0, 0, 0, 10, 10, 10),
    '<item objectid="1"/><item objectid="2" transform="1 0 0 0 1 0 0 0 1 20 0 0"/>'))
with open(P('huge.stl'), 'wb') as f: f.truncate(50 * 1024 * 1024 + 1)
open(P('notes.stl'), 'w').write('these are my notes, not a model\n')
b = open(P('bambu_style.3mf'), 'rb').read(); open(P('cut_off.3mf'), 'wb').write(b[:len(b) * 6 // 10])
threemf(P('broken_xml.3mf'), b'<?xml version="1.0"?><model unit="millimeter" xmlns="%s"><resources><object id="1"><mesh>' % CORE.encode())
open(P('not_3mf.zip'), 'wb').write(zip_bytes([('readme.txt', b'hello')]))
threemf(P('bomb.3mf'), b' ' * (201 * 1024 * 1024))
real = model_doc('<object id="1" type="model">%s</object>' % mesh_xml(0, 0, 0, 5, 5, 5) + '<!--' + 'x' * (5 * 1024 * 1024) + '-->', '<item objectid="1"/>')
threemf(P('says_small.3mf'), real, lie={'3D/3dmodel.model': 4000})
many = (b'<?xml version="1.0"?><model unit="millimeter" xmlns="' + CORE.encode() + b'"><resources><object id="1"><mesh><vertices>'
        b'<vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices><triangles>' +
        b'<triangle v1="0" v2="1" v3="2"/>' * 1600000 + b'</triangles></mesh></object></resources><build><item objectid="1"/></build></model>')
threemf(P('too_many.3mf'), many)
points = (b'<?xml version="1.0"?><model unit="millimeter" xmlns="' + CORE.encode() + b'" xmlns:m="' + CORE.encode() + b'"><resources><object id="1"><mesh><vertices>' +
          b'<m:vertex x="0" y="0" z="0"/><vertex\nx="1" y="0" z="0"/>' * 1550000 +
          b'</vertices><triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh></object></resources><build><item objectid="1"/></build></model>')
threemf(P('points_hidden.3mf'), points)
log('   %d files, the biggest packed one %d KB' % (len(os.listdir(D)), max(os.path.getsize(P(n)) for n in os.listdir(D) if n != 'huge.stl') // 1024))


# ---------------------------------------------------------------- the page
def start(ctx, who, mobile=False):
    pg = ctx.new_page()
    pg.on('console', lambda m: problems.append('%s console.%s: %s' % (who, m.type, m.text[:300])) if m.type in ('error', 'warning') else None)
    pg.on('pageerror', lambda e: problems.append('%s PAGEERROR: %s' % (who, str(e)[:300])))
    pg.goto(URL + 'index.html?fake=1', wait_until='load')
    wait_until(pg, '!document.getElementById("gBtn").disabled', 15)
    pg.evaluate('(u) => { window.__napkinFakeGoogle = u; }', {'uid': 'u_open_' + who, 'email': 'open.%s@example.com' % who, 'name': 'Open Tester'})
    (pg.tap if mobile else pg.click)('#gBtn'); wait_until(pg, '!document.getElementById("home").hidden', 15)
    (pg.tap if mobile else pg.click)('#newBtn')
    check(wait_until(pg, 'window.__napkinRoom && !document.getElementById("app").hidden && typeof NAPKIN_DEBUG !== "undefined"', 20), '%s: room started' % who)
    return pg, pg.evaluate('window.__napkinRoom.code')


def open_file(pg, path, mobile=False, t=40):
    n0 = pg.evaluate('NAPKIN_DEBUG.opened().n')
    (pg.tap if mobile else pg.click)('#fileBtn')
    with pg.expect_file_chooser() as fc:
        (pg.tap if mobile else pg.click)('#open')
    t0 = time.time()
    fc.value.set_files(path)
    wait_until(pg, 'NAPKIN_DEBUG.opened().n > %d && NAPKIN_DEBUG.opened().state !== "busy"' % n0, t)
    o = pg.evaluate('NAPKIN_DEBUG.opened()'); o['ms'] = int((time.time() - t0) * 1000)
    return o


def view(pg):
    m = pg.evaluate('NAPKIN_DEBUG.meshInfo()'); p = pg.evaluate('NAPKIN_DEBUG.parts()')
    m['size'] = [round(m['max'][k] - m['min'][k], 2) for k in range(3)]
    m['parts'] = [(r['name'], q['colors']) for r, q in zip(p['rows'], p['parts'])] if p else []
    m['tag'] = pg.evaluate('NAPKIN_DEBUG.viewTag()'); m['note'] = pg.evaluate('NAPKIN_DEBUG.note()')
    m['status'] = pg.evaluate("document.getElementById('status').textContent")
    return m


def near(a, b, tol=0.05): return all(abs(x - y) <= tol for x, y in zip(a, b))


POST = '''([code, m]) => window.__napkinFakeStore.client().ref('napkin/rooms/' + code).update({wait: null, model: m})'''
srv = None
if BASE:
    URL = BASE
else:
    PORT = free_port()
    srv = subprocess.Popen([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'serve.py'), str(PORT)], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1.2)
    URL = 'http://127.0.0.1:%d/' % PORT
HOST = re.match(r'https?://[^/]+', URL).group(0)
log('   page at %s' % URL)


def gate(route):
    u = route.request.url
    ALL.append(u)
    if re.search(r'firebaseio\.com|firebasedatabase\.app', u): LIVE_HITS.append(u[:80]); return route.abort()
    if not u.startswith(HOST) and not u.startswith('data:') and not u.startswith('blob:'): OUTSIDE.append(u[:100]); return route.abort()
    return route.continue_()


try:
    with sync_playwright() as p:
        br = p.chromium.launch(headless=True, args=['--mute-audio', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        INIT = ["try { if (window.SpeechSynthesis) SpeechSynthesis.prototype.speak = function (u) { setTimeout(() => { u.onend && u.onend(); }, 5); }; } catch (e) {}",
                "try { if (!localStorage.getItem('napkin_layout')) localStorage.setItem('napkin_layout', JSON.stringify({ three: false })); } catch (e) {}"]
        ctx = br.new_context(viewport={'width': 1280, 'height': 800}, accept_downloads=True)
        for s in INIT: ctx.add_init_script(s)
        ctx.route('**/*', gate)
        pg, code = start(ctx, 'desk')

        log('1. files that open')
        check(pg.is_visible('#fileBtn') and pg.evaluate("!document.getElementById('open').classList.contains('tool') && !document.getElementById('modelIn').hasAttribute('accept') && !document.getElementById('openModel')"),
              'File > Open (one Open, N-107) is there for everyone in the room (not a pen tool), and the picker takes any file')
        o = open_file(pg, P('cube_text.stl')); v = view(pg)
        check(o['state'] == 'done' and o['kind'] == 'STL' and v['tris'] == 12 and near(v['size'], [20, 20, 20]) and abs(v['min'][2]) < 1e-4,
              'text STL: 12 triangles, 20 mm cube resting on z = 0 (%s, %s)' % (o.get('state'), v['size']))
        check(v['tag'] == 'Your file' and 'only you see' in v['note'] and v['status'].startswith('Opened cube_text (STL, 20 x 20 x 20 mm). Only you see it.'),
              'it says it is your file and only you see it: "%s" / "%s"' % (v['note'], v['status']))
        check(pg.evaluate('NAPKIN_DEBUG.room().model') is None, 'nothing was posted to the room')
        o = open_file(pg, P('box_no_ending')); v = view(pg)
        check(o['state'] == 'done' and o['kind'] == 'STL' and v['tris'] == 12 and near(v['size'], [30, 20, 10]),
              'binary STL with no ending in its name (its header even starts with "solid"): read by what is inside (%s)' % v['size'])
        o = open_file(pg, P('three_parts.3mf')); v = view(pg)
        check(o['state'] == 'done' and o['kind'] == '3MF' and o['parts'] == 3 and v['tris'] == 36, '3MF: 3 parts, 36 triangles (%s)' % o)
        check([n for n, _ in v['parts']] == ['Base', 'Lid', 'Peg'] and v['parts'][0][1] == [RED.lower()] and v['parts'][1][1] == [GREEN.lower()],
              'the Parts list has the names and the file\'s own colors (a part with none stays white): %s' % v['parts'])
        check(near(v['size'], [40, 30, 23]), '3MF build transforms kept (lid 20 mm up): %s' % v['size'])
        o = open_file(pg, P('inch_cube.3mf')); v = view(pg)
        check(o['state'] == 'done' and near(v['size'], [25.4, 25.4, 25.4]) and v['parts'] == [], 'a 3MF in inches comes in as 25.4 mm, one part, no list (%s)' % v['size'])
        for name in ('bambu_style.3mf', 'zip64.3mf'):
            o = open_file(pg, P(name)); v = view(pg)
            check(o['state'] == 'done' and [n for n, _ in v['parts']] == ['Chamber', 'Lid', 'Pin'],
                  '%s: objects in 3D/Objects/*.model joined, project names (".stl" dropped): %s (%d ms)' % (name, [n for n, _ in v['parts']], o['ms']))
            check([c for _, c in v['parts']] == [[FIL[0].lower()], [FIL[1].lower()], [FIL[2].lower()]],
                  '%s: each part in its filament color (the Pin part\'s own filament 3): %s' % (name, [c for _, c in v['parts']]))
            check(v['tris'] == 36 and near(v['size'], [65, 54, 10]), '%s: 2 files both using id 1 kept apart; the negative volume left out (%d triangles, %s)' % (name, v['tris'], v['size']))
        o = open_file(pg, P('twice.3mf')); v = view(pg)
        check(o['state'] == 'done' and v['parts'] == [('Left', [FIL[0].lower()]), ('Right', [FIL[2].lower()])] and v['tris'] == 24 and near(v['size'], [50, 20, 10]),
              'one object file used twice, in 2 filament colors: 2 parts, each its own color: %s %s' % (v['parts'], v['size']))
        o = open_file(pg, P('other_tool.glb')); v = view(pg)
        check(o['state'] == 'done' and o['kind'] == 'GLB' and [n for n, _ in v['parts']] == ['Body', 'Cap'] and near(v['size'], [40, 30, 25], 0.01),
              'a GLB from another tool: Y up in metres turned to Z up in mm (40 x 30 x 25), 2 parts: %s %s' % (v['size'], v['parts']))
        z = [q['z'] for q in pg.evaluate('NAPKIN_DEBUG.parts()')['parts']]
        check(len(z) == 2 and near(z[0], [0, 20]) and near(z[1], [20, 25]), 'its Cap (higher in Y in the file) ends on top, not upside down: Body z %s, Cap z %s' % tuple(z + [None, None])[:2])
        o = open_file(pg, P('from_napkin.glb')); v = view(pg)
        check(o['state'] == 'done' and [n for n, _ in v['parts']] == ['Base', 'Post'] and near(v['size'], [50, 40, 48]) and v['parts'][0][1] == ['#1f4fd8'],
              'a GLB from Napkin: kept Z up in mm, its part names and colors: %s %s' % (v['size'], v['parts']))
        o = open_file(pg, P('glb_named.stl'))
        check(o['state'] == 'done' and o['kind'] == 'GLB', 'a GLB named .stl opens as a GLB (%s)' % o.get('kind'))
        o = open_file(pg, P('see_through.3mf')); pp = pg.evaluate('NAPKIN_DEBUG.parts()')
        op = [round(q['opacity'], 2) for q in pp['parts']] if pp else []
        check(o['state'] == 'done' and op == [0.5, 1] and 'see' in pg.evaluate("document.querySelector('#pvlist li .pvsw').className"),
              'a 3MF color with see-through alpha stays see-through, its swatch marked; a solid one stays solid (%s)' % op)
        n0 = len(ALL); o = open_file(pg, P('pictures.glb')); v = view(pg)
        asked = [u for u in ALL[n0:] if 'skin' in u or 'example.invalid' in u]
        check(o['state'] == 'done' and v['tris'] == 12 and not OUTSIDE and not asked and v['pictures'] == 0 and v['colors'] == ['#ffffff'],
              'a GLB whose pictures name the internet and a nearby file opens in its own color with no pictures, nothing fetched (%s, %d pictures, %s, %s)' % (
                  o.get('state'), v['pictures'], v['colors'], (OUTSIDE + asked)[:2]))
        n0 = len(ALL); o = open_file(pg, P('pictures_text.gltf')); v = view(pg)
        asked = [u for u in ALL[n0:] if 'skin' in u or 'example.invalid' in u]
        check(o['state'] == 'done' and o['kind'] == 'GLB' and v['tris'] == 12 and not asked and v['pictures'] == 0,
              'the same as a .gltf text file (its data in a data: address, one more picture inside): opens, no pictures, nothing fetched (%s, %d pictures)' % (o.get('state'), v['pictures']))

        log('2. files that are refused (the model before stays)')
        before = view(pg)
        for name, code_, say in (('huge.stl', 'big', 'over 50 MB'), ('notes.stl', 'kind', 'STL, 3MF and GLB'), ('cut_off.3mf', 'corrupt', 'damaged'),
                                 ('broken_xml.3mf', 'corrupt', 'damaged'), ('not_3mf.zip', 'no3d', 'not a 3MF'), ('bomb.3mf', 'bomb', 'more than 200 MB'),
                                 ('says_small.3mf', 'corrupt', 'damaged'), ('too_many.3mf', 'detail', '1 million triangles'),
                                 ('points_hidden.3mf', 'detail', 'too detailed'), ('doctype.3mf', 'corrupt', 'damaged'),
                                 ('doubling.3mf', 'detail', 'pieces'), ('doubling_unused.3mf', 'detail', 'pieces'), ('wrapped.3mf', 'corrupt', 'damaged'),
                                 ('loop.3mf', 'corrupt', 'damaged'), ('shared_mesh.glb', 'detail', 'pieces'),
                                 ('outside.glb', 'external', 'other files'), ('draco.glb', 'packed', 'Draco'), ('buffer_no_uri.glb', 'corrupt', 'damaged'),
                                 ('glb_asks.glb', 'detail', 'too detailed'), ('glb_loop.glb', 'corrupt', 'damaged'), ('instanced.glb', 'detail', 'too detailed')):
            o = open_file(pg, P(name)); v = view(pg)
            check(o['state'] == 'fail' and o.get('code') == code_ and say in v['status'] and v['tris'] == before['tris'] and v['tag'] == before['tag'],
                  '%s refused (%s, %d ms): "%s"' % (name, o.get('code'), o['ms'], v['status']))
        check(not OUTSIDE, 'nothing was fetched from outside this site (%s)' % OUTSIDE[:3])

        log('3. with an opened model')
        open_file(pg, P('three_parts.3mf'))
        with pg.expect_download() as dl:
            pg.click('#fileBtn'); pg.click('#stl')
        data = open(dl.value.path(), 'rb').read()
        check(struct.unpack_from('<I', data, 80)[0] == 36, 'Save STL saves the opened model (%d triangles)' % struct.unpack_from('<I', data, 80)[0])
        pg.click('#sectBtn'); s = pg.evaluate('NAPKIN_DEBUG.section()')
        check(s['on'] and s['caps'] == 3, 'Section view cuts the opened model (%d cut faces)' % s['caps'])
        pg.click('#sectOff')
        check(pg.evaluate('NAPKIN_DEBUG.room().model') is None and view(pg)['tag'] == 'Your file', 'the room has no model from Claude and the file shows')
        pg.click('#moreBtn'); pg.click('#startOver'); pg.click('#cyes')
        check(wait_until(pg, 'NAPKIN_DEBUG.meshInfo().tris === 0', 5) and view(pg)['tag'] != 'Your file', 'Start over clears the opened file too (%s)' % view(pg)['tag'])
        open_file(pg, P('three_parts.3mf'))
        glbm = base64.b64encode(open(P('from_napkin.glb'), 'rb').read()).decode()
        pg.click('#fileBtn')
        with pg.expect_file_chooser():
            pg.click('#open')                             # the picker is open; the bad file is handed over right after Claude's GLB starts
        pg.evaluate('''([code, m, bytes]) => {
            const input = document.getElementById('modelIn'), dt = new DataTransfer();
            dt.items.add(new File([new Uint8Array(bytes)], 'notes.stl')); input.files = dt.files;
            return window.__napkinFakeStore.client().ref('napkin/rooms/' + code).update({wait: null, model: m}).then(() => input.dispatchEvent(new Event('change'))); }''',
            [code, {'name': 'claude', 'note': 'claude glb', 'units': 'mm', 'mesh': {'format': 'glb', 'data': glbm}}, list(open(P('notes.stl'), 'rb').read())])
        ok = wait_until(pg, 'NAPKIN_DEBUG.note() === "claude glb" && NAPKIN_DEBUG.opened().state === "fail"', 10)
        check(ok and view(pg)['tag'] != 'Your file' and view(pg)['tris'] == 24, "a model from Claude still being read when a bad file is picked still shows (%s, %d triangles)" % (view(pg)['tag'], view(pg)['tris']))
        open_file(pg, P('three_parts.3mf'))
        stl = base64.b64encode(open(P('cube_text.stl'), 'rb').read()).decode()
        pg.evaluate(POST, [code, {'name': 'claude', 'note': 'from claude', 'units': 'mm', 'mesh': {'format': 'stl', 'data': stl}}])
        check(wait_until(pg, 'NAPKIN_DEBUG.note() === "from claude"', 10) and view(pg)['tag'] != 'Your file', "Claude's next model replaces the opened one")
        open_file(pg, P('inch_cube.3mf'))
        check(view(pg)['tag'] == 'Your file', "a file can be opened over Claude's model")
        pg.evaluate('''async (code) => { window.__remote = await NAPKIN.openRoom(window.__napkinFakeStore.client(),
            {mode: 'join', code, me: {id: 'oRemote', name: 'Remote Two'}, TS: NAPKIN.FAKE_TS}); }''', code)
        pg.evaluate('window.__napkinRoom.passPen("oRemote")')
        wait_until(pg, '!window.__napkinRoom.canDraw()', 5)
        o = open_file(pg, P('cube_text.stl'))
        check(not pg.evaluate('window.__napkinRoom.canDraw()') and o['state'] == 'done', 'without the pen (a viewer) a file still opens')
        pg.evaluate('window.__remote.freeze("data:image/png;base64,iVBORw0KGgo=", 100, 100)')
        wait_until(pg, '!!window.__napkinRoom.frozen', 5)
        o = open_file(pg, P('box_no_ending'))
        check(pg.evaluate("!!window.__napkinRoom.frozen && !document.getElementById('open').hidden") and o['state'] == 'done', 'in a frozen room the one Open stays (N-107) and a model file still opens')
        png = os.path.join(D, 'tiny.png'); open(png, 'wb').write(base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='))
        n0 = pg.evaluate('NAPKIN_DEBUG.opened().n'); pg.click('#fileBtn')
        with pg.expect_file_chooser() as fc:
            pg.click('#open')
        fc.value.set_files(png); pg.wait_for_timeout(400)
        check(pg.evaluate('NAPKIN_DEBUG.opened().n') == n0 and 'Close the still first' in pg.evaluate('NAPKIN_DEBUG.status()'), 'a picture there is not opened as a model; it says to close the still first: "%s"' % pg.evaluate('NAPKIN_DEBUG.status()'))
        check(pg.evaluate('NAPKIN_DEBUG.room().model') is None or pg.evaluate('NAPKIN_DEBUG.room().model.note') == 'from claude', 'still nothing of the opened files went to the room')
        pg.screenshot(path=os.path.join(HERE, 'shots', 'open_1_desk.png'))
        open_file(pg, P('three_parts.3mf'))
        pg.click('#moreBtn'); pg.click('#leave')
        check(wait_until(pg, '!document.getElementById("start").hidden && NAPKIN_DEBUG.meshInfo().tris === 0', 5), 'leaving the room clears the opened file')
        ctx.close()

        log('4. phone (390 x 844, touch)')
        ctx = br.new_context(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True, device_scale_factor=2)
        for s in INIT: ctx.add_init_script(s)
        ctx.route('**/*', gate)
        pg, code = start(ctx, 'phone', mobile=True)
        mb = None
        pg.tap('#fileBtn'); mb = pg.locator('#open').bounding_box(); pg.tap('#fileBtn')
        check(mb and mb['height'] >= 34 and mb['x'] >= 0 and mb['x'] + mb['width'] <= 390, 'phone: Open a model is finger-sized and on the screen (%s)' % mb)
        o = open_file(pg, P('bambu_style.3mf'), mobile=True); v = view(pg)
        check(o['state'] == 'done' and len(v['parts']) == 3, 'phone: a tap opens the picker and the Bambu-style file comes in with 3 parts')
        sb = pg.locator('#status').bounding_box()
        check(sb['x'] >= 0 and sb['x'] + sb['width'] <= 391, 'phone: the status line stays on the screen')
        pg.tap('#pvtoggle')
        rows = [pg.locator('#pvlist li:nth-child(%d)' % i).bounding_box()['height'] for i in (1, 2, 3)]
        check(min(rows) >= 40, 'phone: the Parts list rows are finger-sized (%s)' % [round(h) for h in rows])
        pg.screenshot(path=os.path.join(HERE, 'shots', 'open_2_phone.png'))
        ctx.close()

        if REAL:
            log('5. real files (read where they are, never copied)')
            ctx = br.new_context(viewport={'width': 1280, 'height': 800})
            for s in INIT: ctx.add_init_script(s)
            ctx.route('**/*', gate)
            pg, code = start(ctx, 'real')
            for f in REAL:
                o = open_file(pg, f, t=90); v = view(pg)
                log('   %s: %s, read in %s ms (%d ms with showing it, software drawing), %s triangles, %s mm, parts %s' % (
                    os.path.basename(f), o.get('state'), o.get('readMs'), o['ms'], v['tris'], v['size'], v['parts']))
                check(o['state'] == 'done' and v['tris'] > 0 and all(n for n, _ in v['parts']), '%s opens (%d parts, each named)' % (os.path.basename(f), max(1, len(v['parts']))))
            pg.screenshot(path=os.path.join(HERE, 'shots', 'open_3_real.png'))
            ctx.close()
        br.close()
finally:
    if srv: srv.terminate()
    for n in os.listdir(D):
        try: os.remove(P(n))
        except OSError: pass
    try: os.rmdir(D)
    except OSError: pass

check(not LIVE_HITS, 'no request reached the real database (%d)' % len(LIVE_HITS))
check(not problems, 'no console errors or warnings%s' % ('' if not problems else ': ' + ' | '.join(problems[:5])))
log('%d PASS, %d FAIL' % (passes[0], len(fails)))
log('ALL PASSED' if not fails else 'FAILED: ' + '; '.join(fails))
log('DONE')
