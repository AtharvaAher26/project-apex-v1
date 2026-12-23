# PROJECT APEX v1.0.0 — Sakura Coast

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
- **Graphics:** PBR clearcoat paint, IBL environment, ACES tone mapping, dynamic
  shadows, procedural asphalt/grass, instanced trees (incl. sakura), mountains, sea.
  Quality High/Medium/Low.

## Honest limitations
- Car model is a **clearly labelled detailed procedural placeholder** (separate
  steering/spinning wheels, interior hints) — not a licensed realistic GLB yet.
  See `ASSETS.md` for 3 downloadable CC0 options.
- World is one 2.13 km circuit + skid pad, not a full open world city.
- AI traffic follows the spline; no racing AI/opponents yet.
- Engine sound is synthesized, not sampled.
- 60 FPS / driving feel on the RTX 5060 laptop is **untested** (headless
  SwiftShader here is far slower); physics targets are verified by automated
  tests instead. See `QA.md`.
