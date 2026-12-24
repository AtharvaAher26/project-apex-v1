# Changelog

## v1.1.0 — 2026-12-25 (graphics pass, physics untouched)
- 11 techniques in `src/graphics.ts`, all procedural: displacement-mapped cracked
  cliffs, recursive fractal sakura, alpha-masked leaf/fern/vine cards, procedural
  wood/bark/moss, PCSS soft shadows, GTAO, planar-reflection pool + waterfall,
  flow-map sea/stream/pool, mist/spray/petal particles, volumetric light shafts,
  emissive lanterns + bloom. Torii gate at the start line.
- Quality Ultra/High/Medium/Low (heavy passes Ultra/High only; default High
  desktop, Medium mobile). Sunset/night sky + lantern/bloom/shaft grading.
- Cliff/pool/torii colliders added; driving physics and tests unchanged (8/8).

## v1.0.0 — 2026-12-23
- Rebuilt foundation: Three.js + Rapier + Vite + TypeScript (was single-file JS).
- Raycast-wheel RWD physics: torque curve, 6-speed auto, tyre slip, suspension,
  ABS, handbrake drift, reverse; automated physics tests (8/8).
- 2.13 km test circuit: straight, fast bend, hairpin, slalom cones, bump,
  barriers, skid pad; lap timing.
- Modes: Free Roam, Time Trial, Sprint Checkpoints, Drift Challenge.
- AI traffic (6 cars), garage (3 cars, 5 paints), credits/XP progression save.
- Day/Sunset/Night, Clear/Rain/Fog (rain reduces grip), engine sound.
- Chase/hood/top cameras, gamepad, mobile touch controls, tuning panel,
  quality presets.
- Known limits: placeholder car model, one circuit (not full open world),
  spline AI traffic, synthesized sound. See README/QA.
