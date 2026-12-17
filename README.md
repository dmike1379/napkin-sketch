# Napkin Sketch v2 (online rooms)

Sketch together on grid paper (4 px = 1 mm, 10 mm squares), then "Make it 3D". Several people share one room by a 4-letter code. Only the pen holder draws; anyone can zoom their own sketch and turn their own 3D view.

## What is in it
1. Start screen: a name is required (remembered on the device). "Start a room" makes a 4-letter code; "Join" takes one. A link with `?room=CODE` fills in the code.
2. Live sync of lines, typed labels, moves, erases, Undo, Clear, thickness, the "Claude is building..." status and the model.
3. Pass the pen: tap the "Pen: ..." chip to see who is here by name; the pen holder taps a name to pass it. If the pen holder leaves, everyone else gets a "Take the pen" button.
   Request pen: anyone without the pen taps "Request pen" (stored as `rq/<id> = {n, at}`). The pen holder sees a small notice in the top-right corner, "<name> wants the pen", with "Pass pen" and "Not now"; several requests show as a short queue, oldest first. "Not now" shows "Not now" to the asker, who can ask again a few seconds later. Requests clear when the pen changes hands (pass or take) or when the asker leaves or drops out.
   Without the pen, the bar shows only Room, Pen, Request pen, Reset zoom, Save STL, Picture in picture, Full screen and Leave. The full toolbar appears with the pen and collapses again when it is passed.
4. Make it 3D goes to Claude first: no instant gray shape. The 1:1 sketch picture plus the lines, labels and the raw spec are saved under the room for the home PC, and the room gets `wait = {n, at, by}`. Every device then shows "Claude is building..." with an elapsed timer, centered in the 3D pane (an older model stays visible behind it), until the model arrives; after 5 min it says "Claude didn't answer. Is the home PC running?". Send (Freeze and draw) and Make it 3D over a drawing do the same. The old instant extrude is kept only as a hidden fallback (`showRawFallback` in `js/app.js`, not called).
5. The model (written by `post_model.py`) shows for everyone, with its note. Either a parts spec (blue) or a mesh: `{name, note, units: "mm", mesh: {format: "glb"|"stl", data: <base64>}}`. A GLB keeps its own colors (three.js GLTFLoader); an STL shows blue (STLLoader). Mesh numbers are taken as mm with Z up (what `cad_kit.py` writes); the model is centered on the grid and sits on it. Save STL exports whatever is shown.
5a. Feature tree: a see-through "Features" panel in the upper left of the 3D pane lists the model's features in order with a small glyph (e.g. "Revolve1 - profile, 360°", "Fillet1 - R2", "Hole1 - Ø6.4 THRU"). Data: the model's optional `features: [{id, type, name, detail, params}]` (type: revolve, extrude, cut, hole, fillet, chamfer, draft, pattern, boolean, other; id "f1", "f2"...; params flat: numbers, short text, true/false). A parts spec without it lists Extrude1..n from its parts (with depth/direction/end params). The header folds/unfolds it (remembered per device); each row is tappable; touches beside the tree go through to the 3D view. On narrow screens (under 600 px) it starts folded to a small "Features" tab. Hidden when there is no model.
5b. Property panel (like a CAD PropertyManager): tap a feature row and its panel opens docked beside the tree (see-through like it; the tree and panel always stop above the chat and the note; on a 3D pane under 560 px wide the panel takes the tree's place until closed, and the chat folds to its header and the note steps aside meanwhile). The row is highlighted. Title = glyph + name, then the detail and "on Revolve1" for profile features, then fields with units by type: Extrude/Cut: Depth (mm), Direction (Up/Down/Mid-plane), End condition (Blind/Through all); Revolve: Angle (°), Axis; Fillet: Radius (mm), Location; Chamfer: Distance (mm), Location; Draft: Angle (°), Faces; Hole: Diameter (mm), Depth (mm or "Thru all"), X, Y; Boolean: Operation. The pen holder can change values (changed fields get an orange outline) and tap "Ask Claude to apply"; everyone else sees the same values read-only ("View only"). The page never rebuilds the model itself: Apply sends an edit request to Claude and shows "Claude is building..." for everyone. A rebuilt model keeps the same feature picked and shows its new values.
5c. "Talk to Claude about Fillet1...": a chat box at the bottom of the panel (anyone in the room, Enter or Send). It sends a question with the feature as context and shows "Claude is thinking..." for everyone. If something is typed in the box when Apply is tapped, it goes along with the edit.
5e. Pick a surface: click a face of the 3D model (long-press on a phone or tablet; a drag still turns the view). The feature that made it opens in the property panel, its faces glow orange on the model, and the panel shows "This surface: (x, y, z) mm"; the chat box becomes "Talk to Claude about this surface of Fillet1..." and every edit or question sent from there carries `surface` {feature, point (mm, the part's own coordinates, as cad_kit built it), normal}. Picking a feature in the tree highlights its faces too. Data: a cad_kit GLB has `meshes[0].extras.napkin_faces` (base64, one little-endian uint16 per triangle: 1 = f1, 0 = unknown). A parts model counts part i as Extrude<i>. An STL or a GLB from another tool has no face data: a plain message says so.
5d. Chat with Claude: a small see-through panel at the bottom of the 3D pane, above the note, visible to everyone once there is a message. It shows the edits and questions (sender's name) and Claude's replies, each tagged with its feature. The header folds it (remembered per device). Start over clears it.
6. Pen color: Black or Red (red = redline, "change this"). Colors sync and show in the pictures sent to the home PC.
7. Freeze and draw: copies the current 3D view as a still into the left pane (the live 3D stays on the right). The pen holder draws, types, erases, moves and undoes on it; everyone sees it. Send makes a request of type "markup". Close still returns to the hand sketch exactly as it was.
8. Start over (pen holder): an in-page confirm, then the whole room goes blank for everyone: sketch, labels, the frozen still and its marks, the background, the gray shape, the model and any "Claude is building..." status. People, the pen, the thickness and the request history stay.
8a. Mark up a drawing (pen holder): put a picture or PDF drawing under the sketch, then draw, type or redline right on it.
   1. Photo: on a phone or tablet it opens the camera; on a computer it opens a picture file picker.
   2. Open: a PNG or JPG picture, or a PDF. A PDF shows page 1 (drawn by pdf.js 4.10.38 from jsdelivr, so the first PDF needs the internet); if it has more pages, a small box asks which page.
   3. Paste: Ctrl+V of a picture (a screen grab) while the page has focus. The Paste button reads the clipboard where the browser allows it; if the browser blocks it, the status line says to use Ctrl+V or Open.
   4. Set scale: tap 2 points on the drawing, type their real distance in mm on the keypad, OK (or Enter). The drawing grows or shrinks about the first point so the 10 mm grid is true on it. Without Set scale the drawing is fitted to what the screen shows.
   5. Remove background: takes the drawing away; the marks stay. Start over also removes it.
   6. The drawing is shared with everyone in the room, sits under the grid and the marks, zooms and pans with the sketch, and the eraser never touches it. It is stored as `bg` in the room: a JPEG (quality 0.8, long side at most 1600 px, under 4,500,000 characters).
   7. Make it 3D while a drawing is up sends the whole sheet (drawing + marks, or the drawing alone) as one PNG in the sketch frame, at least 1:1 (4 px = 1 mm). If the drawing is shown smaller than its own pixels, the sheet is made bigger (up to 4000 px) so its text stays readable; it is made smaller only if it would pass the 5,000,000-character rule. `png_px_per_mm` always gives the scale used. The request has type `markup` and `"over": "drawing"`, plus the marks, the frame (`origin_px`), the drawing's placement and `scale_set`. No gray 3D shape is made from redlines.
9. Toolbar: wraps to more rows instead of running off the side; the panes shrink to fit. Under 900 px wide some buttons use short labels (PiP, Full, STL, Reset, Freeze, Erase, mm, Scale, Remove bg). Set scale and Remove background show only while there is a drawing.
10. Layout: drag the divider to resize, or use picture in picture (one pane big, the other small and look-only) with Swap. Full screen button. On a phone, Add to Home Screen opens it full screen.

## Files
1. `index.html`, `style.css`, `js/app.js`: the page.
2. `js/logic.js`: geometry, sketch to 3D spec, room codes, names (no page; tested in Node).
3. `js/room.js`: the shared room on the Firebase Realtime Database (`napkin/rooms/<CODE>`).
4. `js/firebase_config.js`: the same public web config as the other family-games apps.
5. `js/fakedb.js`: an in-memory database for tests only (the page uses it only with `?fake=1`).
6. `sw.js` (VERSION `v6`; bump it on every change; it also keeps the pinned pdf.js once used), `manifest.webmanifest`, icons (`checks/make_icons.py`).
7. `watch_rooms.py`, `post_model.py`: home PC helpers (Python standard library only).
7a. `cad_kit.py`: helper library for building parts fast (manifold3d + numpy): `revolve` (profile X = radius, Y = height, about Z), `extrude` (with holes), `cylinder`, `box`, `sphere`, `hole`, profile `fillet` / `fillet_all` / `chamfer` / `draft`, `union` / `difference` / `intersection`, `move` / `turn`, `report`, `export_stl`, `export_glb` (small built-in GLB writer: positions, normals split at sharp edges, indices, one material). Every operation is recorded in a feature list (`features()`, auto-numbered names, ids f1, f2... in build order, and structured params: revolve {angle_deg, axis, profile_points, segments}, extrude {depth, direction, end, ...}, hole {dia, depth or "THRU", x, y}, fillet {radius, where}, chamfer {distance, where}, draft {angle_deg, where}, boolean {op}; profile features carry parent = the revolve/extrude they shape and are listed right after it); both exports write `<file>.features.json` beside the mesh. Face tags: every triangle carries the feature that made it (manifold3d face ids survive moves and booleans); profile fillets and chamfers are told apart from their revolve/extrude by where the triangle sits on the profile; a drafted wall stays with its revolve/extrude. `export_glb` writes them as `extras.napkin_faces`; `face_features(part)` gives them per triangle. `python cad_kit.py demo` builds a revolved stepped post (2° draft, R2 fillet, chamfer, Ø6.4 hole), writes `demo.glb` / `demo.stl` (gitignored) and prints DONE.
7b. `.secret/db_secret.txt` (gitignored, never pushed, never printed): the database secret `watch_rooms.py` uses to list `napkin/req`.
8. `_next/drawing.js`: parked groundwork for the 2D engineering drawing (not loaded by the page; in `.gitignore`, so it is not pushed).
9. Ideas and later versions: see `..\IDEA_LOG.md`.

## Deploy (needs approval; not done)
1. Add the database rules (below) in the Firebase console for project family-games-c7db4.
2. Create a public GitHub repo `napkin-sketch` under the same account as emberlight-hollow, push the contents of this `v2` folder to `main`, and turn on GitHub Pages (branch `main`, folder `/`).
3. The site is then at `https://<account>.github.io/napkin-sketch/`.
4. Do not push `inbox/` (it is in `.gitignore`).

## Database rules to ADD (merge beside the existing `emberlight` entry; do not replace it)
WARNING: `rules_proposed.json` holds ONLY the napkin part. Pasting it over the whole rules box would delete the `emberlight` entry and break the game. Paste only the `"napkin": {...}` block, next to `"emberlight"`, inside `"rules"`.
The live rules are not saved in any file here (only described in notes), so the code pattern below is reconstructed. Copy the exact `.matches(...)` text from the live emberlight entry if it differs.

```json
"napkin": {
  "rooms": {
    "$code": {
      ".read": "$code.matches(/^([A-Z]{4}|TEST[A-Z0-9]{2,12})$/)",
      ".write": "$code.matches(/^([A-Z]{4}|TEST[A-Z0-9]{2,12})$/)",
      "req": { "$n": { "png": { ".validate": "newData.isString() && newData.val().length < 5000000" } } }
    }
  },
  "req": {
    "$code": {
      ".write": "$code.matches(/^([A-Z]{4}|TEST[A-Z0-9]{2,12})$/)",
      ".validate": "newData.hasChildren(['n', 'at']) && newData.child('n').isNumber()"
    }
  }
}
```

`napkin/req/<CODE>` is WRITE-ONLY for the public: the page writes `{n, at}` there on every request, but nobody can list it without the database secret, so room codes stay private. Anyone with a code can still read and change that room's sketch and see the names in it.
`python watch_rooms.py` (all rooms) reads the index with the secret from `.secret/db_secret.txt`. Without that file: `python watch_rooms.py ABCD` (room code given), which reads `napkin/rooms/<CODE>/req` with `shallow=true` and never touches the index.

## Home PC: watch for sketches
1. `python watch_rooms.py` checks every 2 s. For each new "Make it 3D" it saves `inbox\<CODE>_<n>.png` and `.json` and prints `SKETCH <CODE> <n> <path>`. Errors print `ERROR ...` and it keeps going (a broken request is skipped after 3 tries). Ctrl+C prints `DONE`.
2. A Freeze-and-draw request prints `MARKUP <CODE> <n> <path>` instead, and its .json has `"type": "markup"` (marks, image size, which model it marks up).
   A marked-up drawing (Make it 3D with a background) also prints `MARKUP <CODE> <n> <path>`; its .json adds `"over": "drawing"`, `png_px_per_mm`, `origin_px` (sketch px of the picture's top-left corner) and `background` (`x`, `y`, `s`, `w`, `h`, `scale_set`). Only when `scale_set` is true do mm read off the picture match the real part.
3. `python watch_rooms.py ABCD` watches only that room (no secret needed). The secret is sent as `?auth=`; it is never printed, and any error text has it masked as `auth=***`. A missing secret file with no codes prints a clear message and DONE.
3a. From the property panel: "Ask Claude to apply" prints `EDIT <CODE> <n> <path to .json>` and a question prints `ASK <CODE> <n> <path to .json>`. No picture: only `inbox\<CODE>_<n>.json`, with `type`, `feature` {id, name, type, params}, `changes` {key: {old, new}} (edit), `text`, `surface` (if a face was picked), `model` {name, note}, `by`, `at`. The request is `rooms/<CODE>/req/<n> = {n, type, j, by, at}` plus the usual index `napkin/req/<CODE> = {n, at}`; the page also writes the sender's line to `rooms/<CODE>/chat`.
4. At start it skips requests older than 10 minutes (`--recent M` changes that). Files already in `inbox\` are never fetched again.
5. Send the model back: `python post_model.py ABCD spec.json` (same spec format as v1 `model.json`: parts with `outline` or `circle`, `holes`, `depth`, `color`, `z`, plus `note`), or a mesh: `python post_model.py ABCD --mesh part.glb --name "post" --note "read as 16 mm"` (.glb or .stl, under 3 MB). `--features F.json` adds a feature list; with `--mesh` it picks up `<mesh>.features.json` from `cad_kit` by itself. It writes the model and clears `wait` in one PATCH, so "Claude is building..." goes away for everyone.
6. Answer in the chat: `python post_model.py ABCD --reply "R3 fits; rebuilding now" [--feature f4] [--keep-wait]` posts a message from Claude (`rooms/ABCD/chat/<key> = {who: "Claude", text, at, feature}`) and clears "Claude is thinking/building..." (unless `--keep-wait`). A model post can carry `--reply "..." --feature f4` too (one PATCH).

## Checks (run from this folder)
1. `node checks/logic_test.js` - logic and a shared room with 3 simulated devices (in memory). `--next` also tests `_next/drawing.js`.
2. `python checks/py_check.py` - both helper scripts against a local stand-in for the database (no internet): spec and mesh posting (GLB, STL, size cap, features), the watcher with a FAKE secret (auth sent, never printed, masked in errors, 401 hint), room-code mode (shallow, never reads the index, works with no secret file), cad_kit demo is closed (every STL edge shared by exactly 2 triangles), feature list, feature ids and params, `--reply` chat posts, EDIT/ASK requests (including the exact records the page's room.js writes, run through the watcher), face tags (one per GLB triangle; fillet faces on the arc, hole faces on the bore, chamfer at the top; an extruded plate with 4 profile fillets stays closed with the right volume).
3. `python checks/page_check.py` - the page in a headless browser (Playwright) with the test database: start screen, sync with a second device, pen passing, Request pen (ask, queue, Not now, Pass pen), viewer-only bar, Start over, background drawing (Photo and Open through the file picker with test files made at run time: a noisy 2400 x 1800 PNG, a small PNG, a 1-page and a 2-page PDF; Ctrl+V; the Paste button blocked and allowed; Set scale; Make it 3D over a drawing; the size cap; Remove; Start over), toolbar fit at 1280, 800 and 390 px, Make it 3D ("Claude is building...", timer, the 5 min message), model display (parts, GLB with features, STL, a broken GLB, Save STL of each mesh), feature tree (position, see-through, fold remembered, rows tappable, touches beside it pass through, folded on a phone), property panel (fields per type for Fillet, Revolve, Hole, Draft, Chamfer, Extrude; docked and see-through; read-only for viewers; Apply writes an edit request; the chat box writes an ask; "Claude is building/thinking..."; chat panel with Claude's reply, fold remembered; typing in the box never types on the sketch; a rebuilt model keeps the pick; on a phone it takes the tree's place and its buttons stay reachable with the chat open), surface picking (click a fillet face: Fillet1 opens, its faces glow, the question carries the face point on the R2 arc and a unit normal; a drag does not pick; the body opens Revolve1; Save STL with a pick exports only the model; long-press on a phone through real touch events), layout, phone portrait, service worker. Needs the internet (three.js and pdf.js come from jsdelivr).

## Can only be tested after the rules are added and the site is hosted
1. Real Start and Join, and live sync between two real devices (phone + PC).
2. Presence when a phone locks or loses signal, and "Take the pen" after that.
3. "Make it 3D" picture upload from a phone (size and speed).
4. `watch_rooms.py` and `post_model.py` against the real database.
5. Add to Home Screen and full screen on Android and iPhone; the service worker on GitHub Pages.
6. Photo with a real phone camera (Android and iPhone), the Paste button on phones and Safari, and how big a real photo or drawing is once stored and sent.
There is no live-database check script yet, and the page cannot start a TEST room (only 4-letter codes).

## Known limits
1. The pen is a page rule only. There is no sign-in, so the database cannot enforce it.
2. Rooms and request pictures are never deleted. A code unused for 12 hours can be reused; starting a room with that code replaces the old sketch (request numbers keep counting up).
3. iPhone Safari has no full-screen button support; use Add to Home Screen.
4. The typing keypad sits over the 3D view (right side on wide screens, bottom on phones), not over the sketch.
5. Two-finger pinch zoom was not tested by the checks (mouse wheel zoom was).
7. A GLB from another tool that is Y-up (the glTF norm) shows lying on its side: the page takes mesh numbers as Z-up mm, like `cad_kit.py` writes them.
6. Two tabs in one browser are two people (each tab has its own id); the name is shared per browser.
