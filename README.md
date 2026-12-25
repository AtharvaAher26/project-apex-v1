# PROJECT APEX v1.2.0 — Sakura Coast

Browser open-world-style racing game foundation: handling-first raycast-wheel physics
on a 2.13 km Japanese-coast-inspired test circuit (straight, fast bend, hairpin,
slalom, bump, barriers, open skid pad).

## Stack change (explained)
Previous PROJECT APEX was single-file vanilla JS + vendored Three.js, no physics
engine and no tests. v1.0 rebuilds the foundation as **Three.js + Rapier (WASM
physics) + Vite + TypeScript**, keeping the Sakura Coast identity and feature set
(modes/garage/progression) but with a testable physics core (`src/physics.ts`).

## Run
```bash
npm install
npm run dev      # http://127.0.0.1:5173
npm test         # gearbox / acceleration / braking / tyre tests
npm run build    # production build into dist/
npm run preview  # serve the build
```
Test machine target: Lenovo LOQ, RTX 5060, Chrome/Edge.

## Features (all functional, no stub buttons)
- **Physics:** RWD raycast wheels, torque curve, RPM, 6-speed automatic + reverse,
  tyre slip (longitudinal + lateral, friction circle), suspension springs/dampers,
  weight transfer via contact-point forces, ABS, handbrake drift, aero drag.
- **Modes:** Free Roam, Time Trial (lap + best), Sprint Checkpoints (6 gates,
  rewards), Drift Challenge (score).
- **AI traffic:** 6 kinematic cars circulating in offset lanes with colliders.
- **Garage/progression:** 3 cars with different power/grip/brakes, 5 paints,
  credits/XP/level/best lap saved in localStorage.
- **Conditions:** Day/Sunset/Night, Clear/Rain (grip 0.74× + rain particles)/Fog.
- **Cameras:** chase / hood / top (C). **Sound:** WebAudio engine tone by RPM.
- **Controls:** WASD/arrows, Space handbrake, C camera, R reset, M menu,
  gamepad (stick + triggers), mobile touch buttons.
- **Tuning panel:** live grip / power / suspension / brakes sliders.
- **Graphics (v1.1, `src/graphics.ts`, all procedural — no external assets):**
  1. displacement-mapped cracked rock cliffs (height + normal maps from fbm noise),
  2. recursive fractal sakura/green hero trees, 3. alpha-masked leaf/fern/vine cards,
  4. procedural wood/bark/moss textures, 5. PCSS soft shadows (blocker search +
  penumbra + variable PCF, shader-chunk patch), 6. GTAO ambient occlusion,
  7. planar-reflection mirror pool (Reflector) with waterfall, 8. flow-map water
  (sea, stream, pool sheen), 9. mist / waterfall spray / falling sakura petals,
  10. volumetric light shafts + haze, 11. emissive lanterns + Unreal bloom.
  PBR clearcoat paint, IBL, ACES tone mapping. Quality **Ultra/High/Medium/Low**:
  GTAO, bloom, planar reflection and PCSS run only on Ultra/High; default is High
  on desktop and Medium on coarse-pointer/mobile. QA view params:
  `?quality=Ultra&time=Night&weather=Fog&drive=1`.
- **Graphics (v1.2, `src/graphics2.ts`, de-cartooning the cars):** detailed
  procedural car (arches/skirts/splitter/shut lines/trim/tread/calipers),
  clearcoat metal-flake paint shader, dynamic cube-camera reflections on the
  player car, parallax occlusion mapping (road + rock), backlit leaf
  translucency, cascaded shadow maps (3 cascades to 420 m, PCSS per cascade),
  GPU ripple-simulation pool water, drift/exhaust smoke, heat haze, god rays,
  per-object motion blur (velocity buffer for the cars). All heavy passes run
  only on Ultra/High; Medium/Low keep the v1.1 path.

## Honest limitations
- Car model is a **clearly labelled detailed procedural placeholder** (separate
  steering/spinning wheels, interior hints) — not a licensed realistic GLB yet.
  See `ASSETS.md` for 3 downloadable CC0 options.
- World is one 2.13 km circuit + skid pad, not a full open world city.
- AI traffic follows the spline; no racing AI/opponents yet.
- Engine sound is synthesized, not sampled.
- 60 FPS / driving feel on the RTX 5060 laptop is **untested**, and Ultra
  (4096 shadow map + GTAO + planar reflection + bloom) is aimed at that class of
  GPU — drop to High/Medium if it stutters (headless SwiftShader here is far
  slower and is layout evidence only); physics targets are verified by automated
  tests instead. See `QA.md`.
- Light shafts are the standard real-time approximation (additive slanted
  volumes), not true volumetric ray-marching; GTAO treats alpha-cutout canopy
  cards as solid quads, so AO inside canopies is approximate.
- v1.2 approximations, labelled: car is detailed procedural, **not
  photoscanned**; smoke is shaded soft sprites (not ray-marched volumetrics);
  heat haze is screen-space (not depth-masked); god rays are a
  luminance-threshold radial blur (not depth-occluded); motion blur covers
  the cars (player + AI), not every moving prop; leaf translucency has no
  thickness map. CSM + cube reflections + velocity/depth prepasses make
  Ultra/High heavier than v1.1 — real-GPU FPS still untested.
