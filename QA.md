# QA — PROJECT APEX v1.0.0

Automated: `npm test` — 8/8 pass (gearbox up/down/kickdown/reverse, 0–100,
braking, gears/top speed, tyre saturation, ABS).
Measured by the same physics model (`simulateLongitudinal`):
0–100 km/h **4.98 s**, braking 100–0 **35.8 m**, top speed **282 km/h**, gears 1–6.
Build: `npm run build` clean (tsc + vite). Headless Chromium screenshots:
menu + driving render correctly, no page console errors observed.

## Done-means table (Milestone 1)
| Item | Status | Evidence |
|---|---|---|
| 60 FPS at 1080p on test machine (RTX 5060) | **Untested** | No real GPU here; SwiftShader headless only. Needs Atharva playtest. |
| 0–100 km/h in 4–6 s | **Pass (model)** | Automated test: 4.98 s. In-game feel untested. |
| Braking 100–0 in 35–45 m | **Pass (model)** | Automated test: 35.8 m. |
| Full-throttle straight tracking, no wobble | **Untested** | Needs real-input playtest. |
| Handbrake drift hold + recover | **Untested** | Implemented (rear grip 0.38× + lock); feel untested. |
| Barrier/bump never launches or sinks car | **Untested** | CCD on, bump is 0.14 m; needs playtest. |
| 5 min driving, no console errors | **Untested** | Short headless runs clean; 5-min real session pending. |

## Manual checklist for Atharva (5 min)
1. DRIVE → full throttle down straight: stable? speed at bend?
2. Brake from 100: stops straight, ABS feel?
3. Hairpin handbrake: drift holds, counter-steer recovers?
4. Hit barrier + bump at speed: no launch/sink?
5. Sprint mode gates, drift score, rain grip, night, touch/gamepad.
6. FPS counter (browser) at 1080p High.

## v1.1.0 graphics pass (2026-12-25)
Automated: `npm test` 8/8 (physics untouched), `npm run build` clean.
Headless Chromium (SwiftShader, layout evidence only — ~1 fps software rendering,
NOT a performance measure): Medium day/sunset/night driving screenshots inspected
(`screenshot-v11-*.png`); High night at 320x180 rendered with GTAO + bloom + PCSS +
planar reflection all enabled, zero console errors. Ultra uses the same chain with
4096 shadow map / full-res GTAO / higher pixel ratio and was not screenshot-verified
headlessly. Real-GPU FPS (RTX 5060) and driving feel remain **untested** — needs
Atharva playtest: Ultra first, drop to High/Medium if it stutters.
Known visual limits: cliffs read wall-like at distance, light shafts are additive
volumes (not ray-marched), GTAO treats canopy cards as solid, car is still the
labelled procedural placeholder.

## v1.2.0 car-graphics pass (2026-12-25)
Automated: `npm test` 8/8 (physics untouched), `npm run build` clean.
Headless Chromium (SwiftShader, layout/state evidence only — NOT performance):
Medium driving screenshot inspected (`screenshot-v12-medium.png`; detailed
car, flake paint, road normal detail visible; road normal strength was
reduced after this shot because it read cobblestone-like). High at 480x270
ran with CSM (3 cascades) + cube reflections + POM + translucency + ripple
sim + smoke + god rays (0.19-0.35) + heat haze (0.42-0.58) + motion blur all
enabled in `window.__apex.graphics`, zero console errors; a High screenshot
could not be captured headlessly (SwiftShader frame + readback too slow),
same limitation as v1.1 Ultra. Real-GPU FPS (RTX 5060), paint/reflection
look in motion, and driving feel remain **untested** — needs Atharva
playtest: High first, drop to Medium if it stutters.
Known limits: car is detailed procedural, NOT photoscanned; smoke/haze/god
rays/translucency are labelled approximations (see README).
