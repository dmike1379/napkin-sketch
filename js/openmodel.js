/* Napkin Sketch - js/openmodel.js: File > Open a model (N-103). Reads an STL, 3MF or GLB file picked from this device and
   gives back one three.js group to show in the 3D view, on this device only (the room's database rules let only Claude post
   a model, so nothing here goes to the room).
   Called by: js/app.js (openModel), and the checks through it (checks/open_check.py).

   The file is untrusted, so:
   1. It is read by what is inside it, never by its name: phone pickers often drop or change the extension.
   2. Sizes are checked before memory is spent: the file (50 MB), every packed part of a 3MF and all of them together
      (200 MB unpacked), a 3MF's model text (100 MB), the triangles and points (1 million; 3 million), the pieces three.js
      would build (50,000: a small 3MF can nest objects so they double at every level, a small GLB can give one mesh to
      many nodes), and the memory a GLB asks for beyond what it holds. A 3MF part is unpacked in small steps and stopped
      the moment it grows past the size it declared, so a lying header cannot fill the memory or hang the page. XML with
      a DOCTYPE (entities) is refused, and so is a 3MF whose objects, components or items sit anywhere but their own place
      (three's loader would find them, the counts here would not).
   3. Nothing the file names outside itself is fetched: a GLB whose data lives in another file is refused; a GLB's
      pictures are taken out before it is read, so none is fetched or unpacked (one inside the file could unpack to
      gigabytes) and the shapes show in their plain colors; a 3MF's pictures are left out; XML never runs code and
      loads no outside files. A GLB's lights and shape-morphs are left out: only shapes come in
      (lights would light or blind Napkin's own view; morphs can need gigabytes to draw).
   4. Any failure becomes an OpenError with a short code; js/app.js says it in plain words.

   How each kind is read (all end Z up, in mm, the middle over the origin, resting on z = 0, like Claude's models):
   - STL: three's STLLoader (binary when its triangle count matches the file size, else text).
   - GLB (or a glTF text file with everything inside it): three's GLTFLoader. One from Napkin (generator "napkin ...") is
     already Z up in mm; any other follows the glTF rule, Y up in metres, and is turned and scaled (a model that would then
     be over 20 m was drawn in mm, so it is only turned).
   - 3MF: three's 3MFLoader. It reads only one model file, so first this file joins every part into one: Bambu Studio and
     MakerWorld keep each object in its own 3D/Objects/*.model and point at it from the main one (the 3MF production
     extension, p:path). Each object brought in gets a new id (2 files may both use id 1); a Bambu project also gives
     each object its name and filament color (Metadata/model_settings.config, project_settings.config), and leaves out
     modifier, negative and support-blocker volumes. The joined model goes to the 3MFLoader in a new small zip.
   Each build item (3MF) or top-level node (GLB) is a part for the Parts view; a file with no colors gets a few plain ones. */
import * as THREE from 'three';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export const LIMITS = { file: 50 * 1024 * 1024, unzip: 200 * 1024 * 1024, xml: 100 * 1024 * 1024, small: 16 * 1024 * 1024, entries: 5000, tris: 1000000, pieces: 50000, depth: 16 };
const P_NS = 'http://schemas.microsoft.com/3dmanufacturing/production/2015/06';
const UNIT_MM = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };
const PALETTE = ['#3d8ef0', '#f0a23d', '#4cc38a', '#c46ad8', '#e0605a', '#8a9bb0'];   // parts of a file with no colors
const BLANK_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
const STEP = 32 * 1024;                     // a 3MF part is unpacked this many packed bytes at a time
const MAX_PARTS = 64;                       // the Parts view lists up to this many (more: shown as one model)

export class OpenError extends Error {
  constructor(code) { super(code); this.code = code; }
}
const fail = code => { throw new OpenError(code); };

// =====================================================================
// the one entry: a File (or Blob with a name) -> { group, kind, parts, tris, size, name }
// =====================================================================
export async function readModel(file) {
  if (!file || !file.size) fail('empty');
  if (file.size > LIMITS.file) fail('big');
  const buf = await file.arrayBuffer(), u8 = new Uint8Array(buf);
  const kind = sniff(u8);
  if (!kind) fail('kind');
  let obj, label;
  try {
    if (kind === 'stlb' || kind === 'stla') { obj = readStl(buf, u8, kind); label = 'STL'; }
    else if (kind === 'glb' || kind === 'gltf') { obj = await readGltf(buf, u8, kind); label = 'GLB'; }
    else { obj = await read3mf(u8); label = '3MF'; }
  } catch (e) {
    if (e instanceof OpenError) throw e;
    fail('corrupt');                         // anything a loader threw on a broken file
  }
  return finish(obj, label, file.name);
}

// what kind of file this is, from its first bytes (and its size, for a binary STL)
export function sniff(u8) {
  const n = u8.length;
  if (n >= 4 && u8[0] === 0x50 && u8[1] === 0x4b && (u8[2] === 3 || u8[2] === 5) && (u8[3] === 4 || u8[3] === 6)) return 'zip';
  if (n >= 12 && u8[0] === 0x67 && u8[1] === 0x6c && u8[2] === 0x54 && u8[3] === 0x46) return 'glb';      // "glTF"
  const tris = n >= 84 ? new DataView(u8.buffer, u8.byteOffset, n).getUint32(80, true) : 0;
  if (tris > 0 && 84 + 50 * tris === n) return 'stlb';
  const head = ascii(u8, 0, Math.min(n, 1024)).replace(/^\uFEFF/, '').trimStart().toLowerCase();
  if (head.startsWith('solid') && ascii(u8, 0, Math.min(n, 65536)).toLowerCase().includes('facet')) return 'stla';
  if (head.startsWith('{') && /"asset"/.test(ascii(u8, 0, Math.min(n, 65536)))) return 'gltf';
  if (tris > 0 && n > 84 + 50 * tris && !head.startsWith('solid')) return 'stlb';   // a binary STL with extra bytes at the end
  return null;
}
function ascii(u8, a, b) { let s = ''; for (let i = a; i < b; i++) s += String.fromCharCode(u8[i]); return s; }
function count(text, word) { let k = 0; for (let i = text.indexOf(word); i >= 0; i = text.indexOf(word, i + word.length)) k++; return k; }
// a 3MF model text's triangles and points, with or without a prefix ("<m:triangle"), before it is parsed
function countXml(t) {
  const re = /<(?:[^\s<>\/:!?=]+:)?(triangle|vertex)[\s\/>]/g;
  let tri = 0, vert = 0, m;
  while ((m = re.exec(t))) { if (m[1] === 'triangle') tri++; else vert++; }
  return { tri, vert };
}

// =====================================================================
// STL
// =====================================================================
function readStl(buf, u8, kind) {
  let data = buf;
  if (kind === 'stlb') {
    const tris = new DataView(buf).getUint32(80, true);
    if (tris > LIMITS.tris) fail('detail');
    if (u8.length > 84 + 50 * tris) data = buf.slice(0, 84 + 50 * tris);
  } else {
    data = new TextDecoder().decode(u8);
    const tris = count(data, 'endfacet');
    if (!tris) fail('empty');
    if (tris > LIMITS.tris) fail('detail');
  }
  const geo = new STLLoader().parse(data);
  if (!geo.attributes.position || !geo.attributes.position.count) fail('empty');
  if (!geo.attributes.normal) geo.computeVertexNormals();
  const g = new THREE.Group();
  g.add(new THREE.Mesh(geo, plain(PALETTE[0], !!geo.hasColors)));
  return g;
}
function plain(color, vertexColors) {
  return new THREE.MeshStandardMaterial({ color, roughness: .55, metalness: .1, vertexColors: !!vertexColors });
}

// =====================================================================
// GLB / glTF
// =====================================================================
async function readGltf(buf, u8, kind) {
  let json;
  try {
    if (kind === 'glb') {
      const dv = new DataView(buf), len = dv.getUint32(8, true), jlen = dv.getUint32(12, true);
      if (dv.getUint32(4, true) !== 2 || len > u8.length || dv.getUint32(16, true) !== 0x4E4F534A || 20 + jlen > len) fail('corrupt');
      json = JSON.parse(new TextDecoder().decode(u8.subarray(20, 20 + jlen)));
    } else json = JSON.parse(new TextDecoder().decode(u8));
  } catch (e) { if (e instanceof OpenError) throw e; fail('corrupt'); }
  if (!json || typeof json !== 'object' || !json.asset) fail('corrupt');
  const outside = u => typeof u === 'string' && !/^data:/i.test(u);
  const buffers = Array.isArray(json.buffers) ? json.buffers : [];
  if (buffers.some(b => b && outside(b.uri))) fail('external');
  if (buffers.some((b, i) => !b || (b.uri === undefined && !(kind === 'glb' && i === 0)))) fail('corrupt');   // only a GLB's own first one has no address
  if ((Array.isArray(json.extensionsRequired) ? json.extensionsRequired : []).some(x => /draco|meshopt/i.test(String(x)))) fail('packed');
  gltfSizes(json, u8.length);
  const mine = /^napkin /.test(String(json.asset.generator || ''));
  let data = buf;
  if (noPictures(json)) data = kind === 'glb' ? glbWithJson(u8, json) : json;
  const manager = new THREE.LoadingManager();
  manager.setURLModifier(u => /^data:/i.test(u) ? u : BLANK_PNG);   // never the network (only data: buffers are left by now)
  const gltf = await new Promise((ok, no) => new GLTFLoader(manager).parse(data, '', ok, no));
  data = null;
  const scene = gltf.scene || (gltf.scenes && gltf.scenes[0]);
  if (!scene) fail('empty');
  const done = new Set();                    // many nodes may share one geometry: each is measured once
  scene.traverse(o => {                       // no shape-morphs; sizes from the points themselves, not the min/max the file states
    if (!o.isMesh) return;
    o.morphTargetInfluences = undefined; o.morphTargetDictionary = undefined;
    if (!done.has(o.geometry)) { done.add(o.geometry); o.geometry.morphAttributes = {}; o.geometry.computeBoundingBox(); o.geometry.computeBoundingSphere(); }
    if (o.isInstancedMesh) { o.computeBoundingBox(); o.computeBoundingSphere(); }
  });
  const lights = []; scene.traverse(o => { if (o.isLight) lights.push(o); });
  for (const L of lights) {                   // each light becomes a plain node in its place, keeping what hangs under it
    const p = new THREE.Object3D(), up = L.parent;
    p.name = L.name; Object.assign(p.userData, L.userData);
    p.position.copy(L.position); p.quaternion.copy(L.quaternion); p.scale.copy(L.scale);
    for (const c of [...L.children]) if (c !== L.target) p.add(c);
    if (up) { up.children[up.children.indexOf(L)] = p; p.parent = up; L.parent = null; }
  }
  let tagged = false;
  scene.traverse(o => { if (o.userData && o.userData.napkin_part) tagged = true; });
  if (!tagged) {                              // another tool's GLB: its top-level nodes are the parts (as the N-96 view lists them)
    const top = scene.children.filter(hasMesh);
    if (top.length > 1 && top.length <= MAX_PARTS) top.forEach((o, i) => { o.userData.napkin_part = { name: o.userData.name || o.name || 'Part ' + (i + 1) }; });
  }
  const g = new THREE.Group(); g.add(scene);
  if (!mine) {                                // glTF: Y up, metres -> Z up, mm
    scene.rotation.x = Math.PI / 2;
    const s = new THREE.Box3().setFromObject(g).getSize(new THREE.Vector3());
    scene.scale.setScalar(Math.max(s.x, s.y, s.z) * 1000 > 20000 ? 1 : 1000);
  }
  return g;
}
const hasMesh = o => { let f = false; o.traverse(c => { if (c.isMesh) f = true; }); return f; };
// a GLB's pictures out of its JSON before three.js reads it: images, textures, and every "...Texture" a material names
function noPictures(json) {
  if (!json.images && !json.textures) return false;
  delete json.images; delete json.textures; delete json.samplers;
  const walk = o => { if (!o || typeof o !== 'object') return; for (const k of Object.keys(o)) { if (/Texture$/.test(k)) delete o[k]; else walk(o[k]); } };
  walk(json.materials);
  for (const k of ['extensionsUsed', 'extensionsRequired']) if (Array.isArray(json[k])) json[k] = json[k].filter(x => !/texture/i.test(String(x)));
  return true;
}
// the same GLB with a new JSON part: the binary part after it is copied as it is
function glbWithJson(u8, json) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.length), len = dv.getUint32(8, true), jlen = dv.getUint32(12, true);
  const j = new TextEncoder().encode(JSON.stringify(json)), pad = (4 - j.length % 4) % 4, rest = u8.subarray(20 + jlen, len);
  const out = new Uint8Array(20 + j.length + pad + rest.length), o = new DataView(out.buffer);
  o.setUint32(0, 0x46546C67, true); o.setUint32(4, 2, true); o.setUint32(8, out.length, true);
  o.setUint32(12, j.length + pad, true); o.setUint32(16, 0x4E4F534A, true);
  out.set(j, 20); out.fill(0x20, 20 + j.length, 20 + j.length + pad); out.set(rest, 20 + j.length + pad);
  return out.buffer;
}
// before three.js reads a GLB: what it will build must fit. An accessor states how many values it holds, and one with no
// data in the file is made as a block of zeros that size, so a 1 KB file could ask for gigabytes. All the accessors
// together may not ask for much more than the file holds (an instanced node also gets a 64-byte matrix per copy). Every
// node that uses a mesh gets its own copy of it, one Mesh per primitive: those count as pieces. Nodes must form a tree
// (a loop would leave the loader waiting).
const GL_ITEM = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const GL_BYTES = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
function gltfSizes(json, fileBytes) {
  const list = k => Array.isArray(json[k]) ? json[k] : [];
  let asked = 0;
  for (const a of list('accessors')) {
    const per = a ? (GL_ITEM[a.type] || 0) * (GL_BYTES[a.componentType] || 0) : 0;
    if (!per || !Number.isInteger(a.count) || a.count < 0) fail('corrupt');
    asked += a.count * per;
  }
  const nodes = list('nodes'), meshes = list('meshes'), accessors = list('accessors');
  let pieces = 0;
  for (const nd of nodes) {
    const m = nd && Number.isInteger(nd.mesh) ? meshes[nd.mesh] : null, prims = m && Array.isArray(m.primitives) ? m.primitives.length : 0;
    pieces += 1 + prims;
    const ins = nd && nd.extensions && nd.extensions.EXT_mesh_gpu_instancing;
    let copies = 0;
    if (ins && ins.attributes && typeof ins.attributes === 'object') for (const k in ins.attributes) { const a = accessors[ins.attributes[k]]; if (a) copies = Math.max(copies, a.count); }
    if (copies > LIMITS.tris) fail('detail');
    asked += copies * 64 * Math.max(1, prims);   // one instanced mesh, with its own matrices, per primitive
  }
  if (pieces > LIMITS.pieces || asked > 4 * fileBytes + (1 << 20)) fail('detail');
  const up = new Int32Array(nodes.length).fill(-1);
  nodes.forEach((nd, i) => {
    for (const c of (nd && Array.isArray(nd.children) ? nd.children : [])) {
      if (!Number.isInteger(c) || c < 0 || c >= nodes.length || c === i || up[c] !== -1) fail('corrupt');   // a node with 2 parents
      up[c] = i;
    }
  });
  const ok = new Uint8Array(nodes.length), walk = new Int32Array(nodes.length);
  for (let i = 0; i < nodes.length; i++) {         // every node reaches a top one going up; each step at most once in all
    let j = i;
    while (j !== -1 && !ok[j]) { if (walk[j] === i + 1) fail('corrupt'); walk[j] = i + 1; j = up[j]; }
    for (j = i; j !== -1 && !ok[j]; j = up[j]) ok[j] = 1;
  }
}

// =====================================================================
// 3MF: the zip's list, careful unpacking, joining the parts, the Bambu names and colors, three's 3MFLoader
// =====================================================================
async function read3mf(u8) {
  const fflate = await import('three/addons/libs/fflate.module.js');
  const { ThreeMFLoader } = await import('three/addons/loaders/3MFLoader.js');
  const j = join3mf(u8, fflate);          // the joined model as bytes; the parsed files are gone once it returns
  let zip = fflate.zipSync({ '_rels/.rels': new TextEncoder().encode(RELS), '3D/3dmodel.model': j.bytes }, { level: 0 });
  j.bytes = null;
  const group = new ThreeMFLoader().parse(zip.buffer);
  zip = null;
  if (!group) fail('corrupt');
  group.scale.setScalar(j.unit);
  // one part per build item; three's materials become Napkin's (the file's colors kept, flat faces)
  group.children.forEach((item, i) => {
    if (group.children.length > 1 && group.children.length <= MAX_PARTS) item.userData.napkin_part = { name: cleanName(item.name) || 'Part ' + (i + 1) };
    item.traverse(o => {
      if (!o.isMesh) return;
      const m = Array.isArray(o.material) ? o.material[0] : o.material, op = m.opacity === undefined ? 1 : m.opacity;
      const nm = new THREE.MeshStandardMaterial({ color: j.colored && m.color ? m.color : PALETTE[i % PALETTE.length],
        vertexColors: !!m.vertexColors, flatShading: true, roughness: .55, metalness: .1, transparent: op < 1, opacity: op });
      for (const x of Array.isArray(o.material) ? o.material : [o.material]) if (x && x.dispose) x.dispose();
      o.material = nm;
      if (!o.geometry.attributes.normal) o.geometry.computeVertexNormals();
    });
  });
  const g = new THREE.Group(); g.add(group);
  return g;
}
// every model file of the 3MF joined into one model text (see the top of this file), checked for what three.js would build
function join3mf(u8, fflate) {
  const dir = zipList(u8), take = unpacker(u8, dir, fflate);
  const text = name => { const b = take(name); return b ? new TextDecoder().decode(b) : null; };
  const small = name => { const en = dir.get(String(name).toLowerCase()); return en && en.usize <= LIMITS.small ? text(name) : null; };   // a list or settings file: a big one is skipped
  let rootName = '3D/3dmodel.model';
  const rels = small('_rels/.rels'), rd = rels && parseXml(rels, false);
  if (rd) for (const r of rd.getElementsByTagNameNS('*', 'Relationship')) {
    if (/\/3dmodel$/i.test(r.getAttribute('Type') || '')) { rootName = partName(r.getAttribute('Target') || '') || rootName; break; }
  }
  if (!dir.has(rootName.toLowerCase())) fail('no3d');
  const docs = new Map(), ids = new Map();
  let tris = 0, verts = 0, chars = 0;
  const doc = name => {
    const k = name.toLowerCase();
    if (!docs.has(k)) {
      const t = text(name);
      if (t === null) fail('corrupt');
      chars += t.length;
      if (chars > LIMITS.xml) fail('large');
      const c = countXml(t); tris += c.tri; verts += c.vert;
      if (tris > LIMITS.tris || verts > 3 * LIMITS.tris) fail('detail');
      const d = parseXml(t, true);
      if (!d.documentElement || d.documentElement.localName !== 'model') fail('corrupt');
      docs.set(k, d);
      const m = new Map(), res = resourcesOf(d);
      if (res) for (const c of res.children) { const id = c.getAttribute('id'); if (id !== null) m.set(id, c); }
      ids.set(k, m);
    }
    return docs.get(k);
  };
  const byId = name => { doc(name); return ids.get(name.toLowerCase()); };
  const root = doc(rootName), rootRes = resourcesOf(root);
  if (!rootRes) fail('empty');
  const core = root.documentElement.namespaceURI;
  const bambu = bambuInfo(small);
  let next = 1;
  for (const k of byId(rootName).keys()) { const n = parseInt(k, 10); if (n >= next) next = n + 1; }
  let pieces = 0, bambuMat = null;
  const imported = new Map();
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  const filament = i => {                     // a Bambu filament number (1 = the first) -> the basematerials index
    if (!bambu || !bambu.colors.length || !(i >= 1 && i <= bambu.colors.length)) return null;
    if (!bambuMat) {
      bambuMat = String(next++);
      const bm = root.createElementNS(core, 'basematerials'); bm.setAttribute('id', bambuMat);
      bambu.colors.forEach((c, k) => { const b = root.createElementNS(core, 'base'); b.setAttribute('name', 'Filament ' + (k + 1)); b.setAttribute('displaycolor', c + 'FF'); bm.appendChild(b); });
      rootRes.insertBefore(bm, rootRes.firstChild);
    }
    return String(i - 1);
  };
  const paint = (el, color) => {              // a Bambu color on an object with a mesh and none of its own
    if (color !== null && !el.getAttribute('pid') && kids(el, 'mesh').length) { el.setAttribute('pid', bambuMat); el.setAttribute('pindex', color); }
  };
  // a resource (material, color group) from another model file, copied in under a new id
  const importRes = (from, pid) => {
    const key = from.toLowerCase() + '#r' + pid;
    if (imported.has(key)) return imported.get(key);
    const el = byId(from).get(pid);
    let nid = null;
    if (el && el.localName !== 'object') {
      const c = root.importNode(el, true); nid = String(next++); c.setAttribute('id', nid);
      rootRes.insertBefore(c, rootRes.firstChild);
    }
    imported.set(key, nid);
    return nid;
  };
  // an object from another model file, moved in (not copied: a big mesh is never held twice) under a new id, with what it
  // points at. The same object again in another filament color: a copy of the one already moved in.
  const origin = new Map();
  const importObj = (from, oid, color, depth) => {
    if (depth > LIMITS.depth) fail('corrupt');
    const okey = from.toLowerCase() + '#' + oid, key = okey + '#' + color;
    if (imported.has(key)) return imported.get(key);
    const nid = String(next++); imported.set(key, nid);
    let c;
    if (origin.has(okey)) {
      const o = origin.get(okey);
      c = o.el.cloneNode(true); c.setAttribute('id', nid);
      if (!o.ownPid) { c.removeAttribute('pid'); c.removeAttribute('pindex'); paint(c, color); }
    } else {
      const el = byId(from).get(oid);
      if (!el || el.localName !== 'object') fail('corrupt');
      const ownPid = el.getAttribute('pid') !== null;
      c = root.adoptNode(el); c.setAttribute('id', nid);
      const fix = (node, attr) => { const v = node.getAttribute(attr); if (v === null) return; const n = importRes(from, v); if (n === null) node.removeAttribute(attr); else node.setAttribute(attr, n); };
      fix(c, 'pid');
      if ([...byId(from).values()].some(x => x.localName !== 'object')) for (const t of c.getElementsByTagNameNS('*', 'triangle')) fix(t, 'pid');
      paint(c, color);
      origin.set(okey, { el: c, ownPid });
      joinComponents(c, from, () => color, depth);
    }
    rootRes.appendChild(c);
    return nid;
  };
  // the components of an object: each one that points into another file brings that object in
  const joinComponents = (obj, from, colorOf, depth) => {
    for (const comps of kids(obj, 'components')) for (const k of kids(comps, 'component')) {
      if (++pieces > LIMITS.pieces) fail('detail');
      const path = k.getAttributeNS(P_NS, 'path'), target = path ? partName(path) : from, oid = k.getAttribute('objectid');
      const color = colorOf(oid, k);
      if (color === false) { k.remove(); continue; }               // a Bambu modifier or negative volume: not a solid
      if (!same(target, rootName)) k.setAttribute('objectid', importObj(target, oid, color, depth + 1));   // the main file's own: as it is
      k.removeAttributeNS(P_NS, 'path');
    }
  };
  for (const obj of [...byId(rootName).values()]) {
    if (obj.localName !== 'object') continue;
    const bo = bambu && bambu.objects.get(obj.getAttribute('id'));
    if (bo && bo.name && !obj.getAttribute('name')) obj.setAttribute('name', bo.name);
    const own = bo ? filament(bo.extruder) : null;
    paint(obj, own);
    joinComponents(obj, rootName, oid => {
      const bp = bo && bo.parts.get(oid);
      if (bp && bp.subtype && bp.subtype !== 'normal_part') return false;
      const c = bp ? filament(bp.extruder) : null;
      return c !== null ? c : own;
    }, 0);
  }
  for (const b of root.getElementsByTagNameNS('*', 'build')) for (const it of kids(b, 'item')) {
    if (++pieces > LIMITS.pieces) fail('detail');
    const path = it.getAttributeNS(P_NS, 'path');
    if (path && !same(partName(path), rootName)) it.setAttribute('objectid', importObj(partName(path), it.getAttribute('objectid'), null, 1));
    it.removeAttributeNS(P_NS, 'path');
  }
  for (const t of [...rootRes.children]) if (t.localName === 'texture2d') t.remove();    // pictures inside a model are not read
  // a color three.js cannot read (multiproperties, composite or PBR materials, or a missing id) is dropped, not the part
  const known = new Set();
  for (const c of rootRes.children) if (/^(basematerials|colorgroup|texture2dgroup)$/.test(c.localName)) known.add(c.getAttribute('id'));
  for (const o of kids(rootRes, 'object')) if (o.hasAttribute('pid') && !known.has(o.getAttribute('pid'))) { o.removeAttribute('pid'); o.removeAttribute('pindex'); }
  inPlace(root);
  for (const t of root.getElementsByTagNameNS('*', 'triangle')) {
    const p = t.getAttribute('pid');
    if (p !== null && !known.has(p)) for (const a of ['pid', 'p1', 'p2', 'p3']) t.removeAttribute(a);
  }
  buildCost(rootRes, root);
  const colored = known.size > 0;
  const unit = UNIT_MM[String(root.documentElement.getAttribute('unit') || 'millimeter').toLowerCase()] || 1;
  docs.clear(); ids.clear(); origin.clear();
  return { bytes: new TextEncoder().encode(new XMLSerializer().serializeToString(root)), colored, unit };
}
// three's 3MFLoader finds these at any depth; the counts here read each from its own place only, so anything elsewhere
// (a component wrapped in an unknown tag, a second resources) is a broken file. Points and triangles may sit anywhere
// (the 3MF slice and displacement extensions have their own); countXml has counted them all already.
const PLACE = { resources: 'model', build: 'model', object: 'resources', mesh: 'object', components: 'object', component: 'components', item: 'build' };
function inPlace(root) {
  for (const name in PLACE) for (const el of root.getElementsByTagNameNS('*', name)) if (!el.parentNode || el.parentNode.localName !== PLACE[name]) fail('corrupt');
  const top = root.documentElement;
  if (kids(top, 'resources').length !== 1 || kids(top, 'build').length > 1) fail('corrupt');
}
// what three's 3MFLoader would build from the joined model, counted before it builds anything. It builds every object
// (used or not) and copies each component's whole object, so an object made of 2 copies of one made of 2 copies ...
// doubles at every level: a few KB could ask for millions of pieces. Pieces and the triangles shown must fit; a loop of
// objects is a broken file.
function buildCost(rootRes, root) {
  const objs = new Map();
  for (const o of kids(rootRes, 'object')) objs.set(o.getAttribute('id'), o);
  const memo = new Map();                     // id -> [pieces, triangles]; null while it is being counted (a loop)
  const cost = id => {
    if (memo.has(id)) { const r = memo.get(id); if (!r) fail('corrupt'); return r; }
    const o = objs.get(id);
    if (!o) fail('corrupt');
    memo.set(id, null);
    const mesh = kids(o, 'mesh')[0];
    let r;
    if (mesh) r = [1, mesh.getElementsByTagNameNS('*', 'triangle').length];   // at any depth, as three's loader finds them
    else {
      r = [1, 0];
      for (const cs of kids(o, 'components')) for (const k of kids(cs, 'component')) {
        const s = cost(k.getAttribute('objectid'));
        r[0] += s[0]; r[1] += s[1];
        if (r[0] > LIMITS.pieces) fail('detail');
      }
    }
    memo.set(id, r);
    return r;
  };
  let pieces = 0, shown = 0;
  for (const id of objs.keys()) { pieces += cost(id)[0]; if (pieces > LIMITS.pieces) fail('detail'); }
  for (const b of root.getElementsByTagNameNS('*', 'build')) for (const it of kids(b, 'item')) {
    const r = cost(it.getAttribute('objectid'));
    pieces += r[0]; shown += r[1];
    if (pieces > LIMITS.pieces || shown > LIMITS.tris) fail('detail');
  }
}
const RELS = '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  '<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>';
const kids = (el, name) => [...el.children].filter(c => c.localName === name);
const resourcesOf = d => (d.documentElement ? kids(d.documentElement, 'resources')[0] : null) || null;
// a part name from a path in the file ("/3D/Objects/object_1.model", maybe %-escaped) -> the zip entry name
function partName(p) {
  let s = String(p || '').replace(/\\/g, '/').replace(/^\/+/, '');
  try { s = decodeURIComponent(s); } catch (e) { /* keep it as written */ }
  return s;
}
function parseXml(t, strict) {
  if (/<!(DOCTYPE|ENTITY)/i.test(t)) { if (strict) fail('corrupt'); return null; }   // no entities: a few lines could grow to gigabytes
  const d = new DOMParser().parseFromString(t, 'application/xml');
  if (d.getElementsByTagName('parsererror').length) { if (strict) fail('corrupt'); return null; }
  return d;
}
// a Bambu Studio project: each object's (and part's) name and filament, and the filament colors
function bambuInfo(text) {
  let ms = null;
  try { ms = text('Metadata/model_settings.config'); } catch (e) { if (e instanceof OpenError && e.code !== 'corrupt') throw e; }
  const d = ms && parseXml(ms, false);
  if (!d) return null;
  const meta = el => { const o = {}; for (const m of kids(el, 'metadata')) { const k = m.getAttribute('key'); if (k) o[k] = m.getAttribute('value') || ''; } return o; };
  const num = v => { const n = parseInt(v, 10); return n >= 1 && n <= 64 ? n : null; };
  const objects = new Map();
  for (const o of d.getElementsByTagName('object')) {
    const m = meta(o), parts = new Map();
    for (const p of kids(o, 'part')) { const pm = meta(p); parts.set(p.getAttribute('id'), { name: pm.name || '', extruder: num(pm.extruder), subtype: p.getAttribute('subtype') || '' }); }
    objects.set(o.getAttribute('id'), { name: m.name || '', extruder: num(m.extruder), parts });
  }
  let colors = [];
  try {
    const ps = text('Metadata/project_settings.config'), j = ps ? JSON.parse(ps) : null;
    if (j && Array.isArray(j.filament_colour)) colors = j.filament_colour.slice(0, 64).map(c => /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(String(c)) ? String(c).slice(0, 7) : '#9aa3ad');
  } catch (e) { if (e instanceof OpenError && e.code !== 'corrupt') throw e; }
  return { objects, colors };
}

// the zip's own list (central directory, zip64 too): name -> where its bytes are and the sizes it declares
export function zipList(u8) {
  const L = u8.length, dv = new DataView(u8.buffer, u8.byteOffset, L);
  const u32 = i => { if (i < 0 || i + 4 > L) fail('corrupt'); return dv.getUint32(i, true); };
  const u16 = i => { if (i < 0 || i + 2 > L) fail('corrupt'); return dv.getUint16(i, true); };
  const u64 = i => u32(i) + u32(i + 4) * 4294967296;
  let e = -1;
  for (let i = L - 22; i >= Math.max(0, L - 22 - 65535); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) fail('corrupt');
  let n = u16(e + 10), size = u32(e + 12), at = u32(e + 16);
  if (n === 0xffff || size === 0xffffffff || at === 0xffffffff) {
    if (u32(e - 20) !== 0x07064b50) fail('corrupt');
    const z = u64(e - 12);
    if (u32(z) !== 0x06064b50) fail('corrupt');
    n = u64(z + 32); size = u64(z + 40); at = u64(z + 48);
  }
  if (n > LIMITS.entries) fail('bomb');
  if (at + size > L) fail('corrupt');
  const list = new Map();
  let p = at;
  const dec = new TextDecoder();
  for (let i = 0; i < n; i++) {
    if (u32(p) !== 0x02014b50) fail('corrupt');
    const flags = u16(p + 8), method = u16(p + 10), nl = u16(p + 28), xl = u16(p + 30), cl = u16(p + 32);
    let csize = u32(p + 20), usize = u32(p + 24), off = u32(p + 42);
    if (p + 46 + nl + xl + cl > L) fail('corrupt');
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nl));
    if (usize === 0xffffffff || csize === 0xffffffff || off === 0xffffffff) {      // zip64: the real sizes are in an extra field
      for (let q = p + 46 + nl, end = q + xl; q + 4 <= end; q += 4 + u16(q + 2)) {
        if (u16(q) !== 1) continue;
        let r = q + 4;
        if (usize === 0xffffffff) { usize = u64(r); r += 8; }
        if (csize === 0xffffffff) { csize = u64(r); r += 8; }
        if (off === 0xffffffff) { off = u64(r); r += 8; }
        if (r > end) fail('corrupt');
        break;
      }
    }
    list.set(name.toLowerCase(), { name, flags, method, csize, usize, off });
    p += 46 + nl + xl + cl;
  }
  return list;
}
// unpacks one entry at a time, all of them together under LIMITS.unzip; stops an entry that grows past its declared size
function unpacker(u8, list, fflate) {
  const L = u8.length, dv = new DataView(u8.buffer, u8.byteOffset, L);
  let used = 0;
  return name => {
    const en = list.get(String(name).toLowerCase());
    if (!en) return null;
    if (en.flags & 1) fail('corrupt');                       // a locked (encrypted) zip
    if (en.usize > LIMITS.unzip - used) fail('bomb');
    used += en.usize;
    if (en.off + 30 > L || dv.getUint32(en.off, true) !== 0x04034b50) fail('corrupt');
    const start = en.off + 30 + dv.getUint16(en.off + 26, true) + dv.getUint16(en.off + 28, true);
    if (start + en.csize > L) fail('corrupt');
    const raw = u8.subarray(start, start + en.csize);
    if (en.method === 0) { if (en.csize !== en.usize) fail('corrupt'); return raw; }
    if (en.method !== 8) fail('corrupt');
    const out = new Uint8Array(en.usize);
    let got = 0;
    const inf = new fflate.Inflate((chunk) => {
      if (got + chunk.length > out.length) fail('corrupt');   // more than it said (a lying header): stop now
      out.set(chunk, got); got += chunk.length;
    });
    try {
      for (let i = 0; i < raw.length; i += STEP) inf.push(raw.subarray(i, Math.min(raw.length, i + STEP)), i + STEP >= raw.length);
      if (!raw.length) inf.push(raw, true);
    } catch (e) { if (e instanceof OpenError) throw e; fail('corrupt'); }
    if (got !== out.length) fail('corrupt');
    return out;
  };
}

// =====================================================================
// the end of every kind: Z up, mm, centered on the origin, resting on z = 0; counts for the status line
// =====================================================================
function finish(obj, label, fileName) {
  obj.updateMatrixWorld(true);
  let tris = 0, meshes = 0;
  obj.traverse(o => { if (o.isMesh) { meshes++; const g = o.geometry; tris += (g.index ? g.index.count : g.attributes.position ? g.attributes.position.count : 0) / 3 * (o.isInstancedMesh ? o.count : 1); } });
  if (!meshes || !tris) fail('empty');
  if (tris > LIMITS.tris) fail('detail');
  const box = new THREE.Box3().setFromObject(obj);
  if (box.isEmpty() || ![box.min.x, box.min.y, box.min.z, box.max.x, box.max.y, box.max.z].every(Number.isFinite)) fail('empty');
  const c = box.getCenter(new THREE.Vector3());
  obj.position.x -= c.x; obj.position.y -= c.y; obj.position.z -= box.min.z;
  obj.updateMatrixWorld(true);
  let parts = 0;
  obj.traverse(o => { if (o.userData && o.userData.napkin_part) parts++; });
  const s = box.getSize(new THREE.Vector3());
  return { group: obj, kind: label, parts: Math.max(1, parts), tris: Math.round(tris), size: [s.x, s.y, s.z], name: cleanName(fileName) || 'your file' };
}
// a name for the screen: no control characters, no folders, a known model ending dropped, 60 characters at most
export function cleanName(s) {
  return String(s || '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/^.*[\\/]/, '').replace(/\.(stl|3mf|glb|gltf|step|stp|obj)$/i, '').trim().slice(0, 60);
}
