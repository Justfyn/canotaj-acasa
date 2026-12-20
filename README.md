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
For the Romanian voice: Android Settings › Text-to-speech › Google engine › install Romanian.

## Coaching rules
- Each step sets resistance and speaks its cue; 10 s before the end it announces the next step.
- Heart rate above the limit (Settings, default 70% of 220 - age): resistance -2, at most once a minute.
  15 above the limit: the workout pauses and asks them to rest.
- Stroke rate outside the step's range, or no strokes for 20 s: a spoken hint (at most every 25 s).
- Stop or finish: resistance goes back to 1.
