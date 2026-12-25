# Contributing to PROJECT APEX

PROJECT APEX is a browser racing-game foundation built on Three.js, Rapier
(WASM physics), Vite and TypeScript. Handling comes first: the physics core in
`src/physics.ts` is testable on purpose, so changes there need tests.

## Run it

```bash
npm install
npm run dev        # http://127.0.0.1:5173
npm test           # gearbox / acceleration / braking / tyre tests
npm run build      # production build into dist/
npm run preview    # serve the build
```

## Before you commit

```bash
npm test
npm run build
```

Both must pass. If you change physics or handling (raycast wheels, tyre slip,
gearbox, ABS, drift), add or update a test in `tests/` that pins the behaviour
you changed — feel alone is not a regression check.

## Ground rules

- The car is a clearly labelled detailed procedural placeholder, not a licensed
  model. Only add car/world assets that are original or CC0/CC-BY with credits
  recorded in `ASSETS.md`; never commit licensed or ripped game assets.
- Heavy graphics passes (GTAO, bloom, planar reflection, PCSS, cascaded
  shadows, cube reflections) run only on Ultra/High. Keep Medium/Low and
  mobile working when you touch `src/graphics.ts` or `src/graphics2.ts`.
- Label approximations honestly in the README/QA notes, the way the existing
  limitations section does — do not describe an approximation as the real
  technique.
- Progression and settings stay in `localStorage`; no accounts or tracking.
- One change per pull request, noting the quality preset, time of day, weather
  and device you tested on. `QA.md` lists the current checks and known limits.
