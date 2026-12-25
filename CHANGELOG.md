# Changelog

## v1.2.0 — 2026-12-25 (car-graphics pass: de-cartooning, physics untouched)
- 11 more techniques (`src/graphics2.ts` + CSM wiring in `src/graphics.ts`),
  prioritising realistic paint/reflections/shadows/car detail:
  1. detailed procedural car (arches, skirts, splitter, shut lines, handles,
     chrome trim, grille slats, DRL + rear light bar, tread bump, calipers,
     hood vents, fin, wing endplates) — still a labelled placeholder, NOT
     photoscanned (no licensed photoscanned car bundled; see ASSETS.md),
  2. clearcoat metal-flake paint shader (hashed micro-normal glints),
  3. dynamic cube-camera reflections on player paint/glass/chrome,
  4. parallax occlusion mapping (road aggregate + rock cliffs),
  5. leaf translucency (backlit foliage cards),
  6. cascaded shadow maps (three.js CSM, 3 cascades to 420 m, PCSS per cascade),
  7. GPU ripple-simulation water (wave-equation heightfield on the pool),
  8. volumetric-look smoke (drift/burnout tyre smoke + exhaust puffs,
     soft-sprite approximation), 9. heat-haze distortion (screen-space
     approximation), 10. god rays (luminance-threshold radial blur),
  11. per-object motion blur (velocity buffer for player + AI cars).
- Heavy passes Ultra/High only; Medium/Low (mobile default) unchanged path.
- Driving physics, modes and tests unchanged (8/8).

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
