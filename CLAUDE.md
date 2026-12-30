# Waterloo 1815 — handoff notes for Claude

A browser 3D real-time tactical game of moments from Waterloo, each at its own scale. The engine was copied from `khyber-1879` at 2326adb (2026-12-30); the two repositories share nothing now. First moment: **La Haye Sainte**, about one figure to a man.

## Plan (owner, 2026-12-30)
Waterloo as a chain of moments: Hougoumont, d'Erlon, the cavalry, La Haye Sainte, the Guard. Results to carry forward later. This is a rough first version to see whether it plays well. Ask before large additions.

## Carried over from Khyber
- Historically grounded but playable; fair to both sides. Real time, no pause; fixed 30 Hz simulation.
- Orders by messenger, and seeing only what the men see, are settings: with them off, orders are direct.
- Replies are read on a phone: lead with the answer, keep it short.
- No balance passes (computer against computer) unless the owner asks; a run to check that a change works is fine.

## Build and test
- `node scripts/build.mjs` → `dist/` (committed). `node scripts/serve.mjs 8080`. `npx tsc --noEmit -p .`
- Whole battle, computer on both sides: bundle `tests/battle.ts` with esbuild (loaders `.md` text, `.webp` empty), then `node battle.js [seed] [minutes]`; `C=1` prints events, `V=1` every unit. A run takes 3–8 minutes.

## What is new here
- `scenario/farmMap.ts` the farm and ground, 2 m grid (Khyber's was 4 m); `scenario/haieSainte.ts` forces, timings, rules.
- `ai/storm.ts` the attacker's infantry: stations round the farm, orchard first, then assaults in waves through the `storm.entries`.
- `sim/gates.ts` closed gates broken in by men working at them. `World.arrivals` units that come up later (`UnitSpawn.arriveT`).
- `World.strongpoint` / `locked`: the garrison inside the yard fights harder, keeps firing while a few men are hand to hand, and stands longer.
- `Terrain.topNear`: men at a wall see and fire over it (or through loopholes in a building).
- `ScenarioDef.tempo` faster firing for a compressed fight; `VictoryRules.holdUntilS` time limit; `UnitTypeDef.noResupply` (Baker rifles), `ranks`, `sappers`.
- Sides are `british` (shown as Allied) and `french`.

## Known gaps
- The barn cannot burn; its doorway is a gap beside it. French stand in two-company blocks. No Luneburg battalion, no allied cavalry.
- Uniforms are first guesses on Khyber's bodies (shako, bicorne, helmet). No front-page picture.
- Tribal and convoy code from Khyber is still in `sim/operations.ts`, `ai/envelop.ts`, `ai/enemyAI.ts` but unused.
- `docs/notes/` describes the engine as it was in Khyber.

## Publishing
Update the artifact https://claude.ai/artifact/1U4mf1BSz5KwwcWY67HuAS (slug 03c767b3-9b1e-4d90-8f4d-ff471f35a3b3) with `dist/index.html`, `main.js`, `styles.css`; its other files are kept. Say "updated", not "published".
