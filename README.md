# Canotaj acasă

Romanian web app for the Domyos Rower 500B: voice coach, workouts for beginners around 60,
an animated technique lesson, and history. No accounts, no server; data stays on the device.
Bluetooth protocol (Domyos UART service, data packet, resistance command): see the comments in `js/ble.js`.

## Files
| File | What |
|---|---|
| `js/ble.js` | Rower over Web Bluetooth (data, handshake, resistance) + demo simulator |
| `js/workouts.js` | Workouts, the off-rower routine, and the technique lesson text |
| `js/coach.js` | Romanian voice and the workout engine (steps, cues, heart-rate safety) |
| `js/anim.js` | Animated rowing figure |
| `js/app.js` | Screens, settings, history |
| `sw.js`, `manifest.webmanifest` | Installable, works offline. Bump `VERSION` in `sw.js` after changes |

## Run on this PC
`python -m http.server 8642 --directory Domyos_Rower/app`, then open http://localhost:8642 in Chrome or Edge.
Bluetooth works on localhost too, so the real rower can be tested from the PC.

## Put it on the Android device
Web Bluetooth needs HTTPS, so the folder must be hosted (e.g. GitHub Pages). Then on the device:
open the link in Chrome, menu (⋮) › Add to Home screen.
For the Romanian voice: Android Settings, search "Text-to-speech", Google engine, install Romanian.
If Chrome asks for "Nearby devices" (Bluetooth) permission, allow it.

## People
First launch asks for one or two people (name, age). Each has a heart-rate limit (default 70% of 220 - age,
or one set by their doctor) and their own history. Pick who trains on the home screen.
History stays on the device (localStorage, persistent storage requested). Demo runs and runs under a minute are not saved.

## Screen
- Made for a phone in portrait (the parents have no tablet). Installed from "Add to Home screen" it stays in portrait.
- The workout screen is exactly one screen high: no scrolling while rowing, numbers grow with the space.
  During an alert the small lines are hidden so the pulse stays visible. Turned sideways it switches to two columns.
- Checked at 360x680 (Chrome), 360x740 (installed), 360x680 with "Text mai mare", and 760x290 (landscape).

## 8-week plan and "Cum a fost?"
- `PLAN` in `js/workouts.js`: 8 weeks x 3 sessions (technique, then easy, intervals, endurance; mobility weekly; strength in week 8).
  After week 8, weeks 6-8 repeat. The home screen shows "Antrenamentul de azi" for the chosen person.
- A plan session counts when finished or 80% done; the next one is suggested for the next day or the day after.
- After each workout of a minute or more: "Cum a fost?" Ușor = resistance +1 for that person from now on (max +2),
  Greu = -1 (min -2) and a plan session is repeated. Not answering = Potrivit.
- A heart-rate stop during the workout counts as Greu automatically (no question).
- Demo mode never changes the plan or the level.

## Coaching and safety rules
- Each step sets resistance and speaks its cue; 10 s before the end it announces the next step.
  While the pulse is high (or was just high), a harder step is announced as staying easy, and the coach never asks
  for faster or stronger strokes.
- Personal level ("Cum a fost?") and "Mai greu" never make warm-up, rest or cool-down steps harder.
- Heart rate = median of the last 5 s (one odd reading is ignored).
- Above the limit: resistance ceiling = current level - 2, again every 45 s while it stays high.
  The ceiling is kept across steps and rises one level per minute once heart rate is 5 below the limit.
- 10 above the limit, or above it for 2 minutes: the workout pauses at level 1 and asks them to rest.
  "Continuă" works only once the pulse is under the limit (or there is no pulse signal).
- No heart rate for 30 s: says so (check the strap), uses the talk test, and caps resistance at 4.
  The cap stays until the pulse has been steady for 15 s (one stray reading doesn't lift it).
- No data for 15 s or Bluetooth lost: the workout pauses and reconnects by itself (about 1.5 minutes of retries);
  after a reconnect it sends the start commands and the level again, then continues. A "Reconectează" button appears.
  A rower that is connected but silent is reconnected too (every 30 s while paused).
- "Mai ușor" / "Mai greu" change the level from the one asked last and stay for the whole session.
  "Mai greu" does nothing while paused.
- The console reports a new level ~6.5 s late. If it still differs after 10 s: a change on the console's own
  buttons is kept (within the ceiling), otherwise the command is sent again twice, then they are told.
- Stroke rate outside the step's range, or no strokes for 20 s: a spoken hint (at most every 25 s).
- "Oprește" (or the Android back button) eases the machine to level 1 at once, then asks to confirm. While it asks,
  nothing runs: no timer, no higher level, no automatic resume when the link comes back.
- Stop, finish or closing the app: level 1 is always sent, even if the rower already looked to be at 1.
- Bluetooth: once a command is sent the level counts as unknown until the console echoes one.

## Tests
Node checks for the Bluetooth layer (split packets, failed writes, echoes) and the engine (the safety cases above)
were run on 2026-12-20 with a fake console. The scripts are kept privately next to this folder (`../tests`):
from this folder run `node ../tests/ble_test.js js/ble.js` and `node ../tests/engine_test.js`, `node ../tests/review2_test.js`, `node ../tests/sw_test.js`.
