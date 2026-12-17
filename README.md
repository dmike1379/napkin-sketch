# Napkin Sketch v2 (online rooms)

Sketch together on grid paper (4 px = 1 mm, 10 mm squares), then "Make it 3D". Several people share one room by a 4-letter code. Only the pen holder draws; anyone can zoom their own sketch and turn their own 3D view.

## What is in it
1. Start screen: a name is required (remembered on the device). "Start a room" makes a 4-letter code; "Join" takes one. A link with `?room=CODE` fills in the code.
2. Live sync of lines, typed labels, moves, erases, Undo, Clear, thickness, the raw 3D shape and the cleaned-up model.
3. Pass the pen: tap the "Pen: ..." chip to see who is here by name; the pen holder taps a name to pass it. If the pen holder leaves, everyone else gets a "Take the pen" button.
   Request pen: anyone without the pen taps "Request pen" (stored as `rq/<id> = {n, at}`). The pen holder sees a small notice in the top-right corner, "<name> wants the pen", with "Pass pen" and "Not now"; several requests show as a short queue, oldest first. "Not now" shows "Not now" to the asker, who can ask again a few seconds later. Requests clear when the pen changes hands (pass or take) or when the asker leaves or drops out.
   Without the pen, the bar shows only Room, Pen, Request pen, Reset zoom, Save STL, Picture in picture, Full screen and Leave. The full toolbar appears with the pen and collapses again when it is passed.
4. Make it 3D: the gray raw shape shows for everyone at once. The 1:1 sketch picture plus the lines and labels are saved under the room for the home PC.
5. The cleaned-up model (written by `post_model.py`) shows in blue for everyone, with its note.
6. Pen color: Black or Red (red = redline, "change this"). Colors sync and show in the pictures sent to the home PC.
7. Freeze and draw: copies the current 3D view as a still into the left pane (the live 3D stays on the right). The pen holder draws, types, erases, moves and undoes on it; everyone sees it. Send makes a request of type "markup". Close still returns to the hand sketch exactly as it was.
8. Start over (pen holder): an in-page confirm, then the whole room goes blank for everyone: sketch, labels, the frozen still and its marks, the background, the gray shape and the model. People, the pen, the thickness and the request history stay.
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
6. `sw.js` (VERSION `v3`; bump it on every change; it also keeps the pinned pdf.js once used), `manifest.webmanifest`, icons (`checks/make_icons.py`).
7. `watch_rooms.py`, `post_model.py`: home PC helpers (Python standard library only).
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
    ".read": true,
    "$code": {
      ".write": "$code.matches(/^([A-Z]{4}|TEST[A-Z0-9]{2,12})$/)",
      ".validate": "newData.hasChildren(['n', 'at']) && newData.child('n').isNumber()"
    }
  }
}
```

One difference from emberlight: `napkin/req` can be listed (`".read": true`). It holds only `{n, at}` per room code, and it lets `watch_rooms.py` find new requests in any room.
The cost: anyone who knows the database address can list the codes of rooms that used "Make it 3D", and anyone with a code can read and change that room's sketch and see the names in it.
Two choices:
1. With the index (as above): `python watch_rooms.py` sees every room.
2. Rooms only (drop the `"req"` part): the codes stay private, and the watcher needs the code: `python watch_rooms.py ABCD`. The page handles the refused index write quietly.

## Home PC: watch for sketches
1. `python watch_rooms.py` checks every 2 s. For each new "Make it 3D" it saves `inbox\<CODE>_<n>.png` and `.json` and prints `SKETCH <CODE> <n> <path>`. Errors print `ERROR ...` and it keeps going (a broken request is skipped after 3 tries). Ctrl+C prints `DONE`.
2. A Freeze-and-draw request prints `MARKUP <CODE> <n> <path>` instead, and its .json has `"type": "markup"` (marks, image size, which model it marks up).
   A marked-up drawing (Make it 3D with a background) also prints `MARKUP <CODE> <n> <path>`; its .json adds `"over": "drawing"`, `png_px_per_mm`, `origin_px` (sketch px of the picture's top-left corner) and `background` (`x`, `y`, `s`, `w`, `h`, `scale_set`). Only when `scale_set` is true do mm read off the picture match the real part.
3. `python watch_rooms.py ABCD` watches only that room.
4. At start it skips requests older than 10 minutes (`--recent M` changes that). Files already in `inbox\` are never fetched again.
5. Send the cleaned-up model back: `python post_model.py ABCD spec.json`. Same spec format as v1 `model.json` (parts with `outline` or `circle`, `holes`, `depth`, `color`, `z`, plus `note`).

## Checks (run from this folder)
1. `node checks/logic_test.js` - logic and a shared room with 3 simulated devices (in memory). `--next` also tests `_next/drawing.js`.
2. `python checks/py_check.py` - both helper scripts against a local stand-in for the database (no internet).
3. `python checks/page_check.py` - the page in a headless browser (Playwright) with the test database: start screen, sync with a second device, pen passing, Request pen (ask, queue, Not now, Pass pen), viewer-only bar, Start over, background drawing (Photo and Open through the file picker with test files made at run time: a noisy 2400 x 1800 PNG, a small PNG, a 1-page and a 2-page PDF; Ctrl+V; the Paste button blocked and allowed; Set scale; Make it 3D over a drawing; the size cap; Remove; Start over), toolbar fit at 1280, 800 and 390 px, Make it 3D, model display, layout, phone portrait, service worker. Needs the internet (three.js and pdf.js come from jsdelivr).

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
5. Two-finger pinch zoom and Save STL were not tested by the checks (mouse wheel zoom was).
6. Two tabs in one browser are two people (each tab has its own id); the name is shared per browser.
