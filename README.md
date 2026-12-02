# Ember Ridge Grand Prix

[![make.fun](https://make.fun/badge/best-racing-game-20261202-2000.svg)](https://make.fun/bounty/best-racing-game-20261202-2000)
[![rank](https://make.fun/badge/best-racing-game-20261202-2000/Zaianlpfp/best-racing-game-20261202-2000/rank.svg)](https://make.fun/bounty/best-racing-game-20261202-2000)
[![reward](https://make.fun/badge/best-racing-game-20261202-2000/Zaianlpfp/best-racing-game-20261202-2000/reward.svg)](https://make.fun/bounty/best-racing-game-20261202-2000)

A top-down arcade racing game for the make.fun bounty
[best-racing-game-20261202-2000](https://make.fun/bounty/best-racing-game-20261202-2000)
— "Make the best racing game".

## The game

**Ember Ridge Grand Prix** — 3 laps around the original Ember Ridge Circuit:
a recognisable loop with a long main straight, a banked carousel, a set of
esses and a tight hairpin, drawn entirely in procedural canvas art (no
stock images, no copied assets).

- **You drive DAGLOG-7** (yellow #7) against three rivals — VEX, NOVA and
  JOLT — each with their own pace and racing line.
- **Lap counter, speed readout (km/h), live race position (P1–P4), lap
  times and best lap** on the HUD, plus a live minimap.
- **The checkered start/finish line means something**: you must pass all
  three checkpoints (CP1–CP3) in order for a lap to count, and crossing
  the line after lap 3 ends the race with your final position and total time.
- Off-track grass slows you down, hard cornering kicks up dust, and the
  wrong-way warning fires if you turn around.

## How to play

Open `game/index.html` in a desktop browser (or run `node main.ts --serve`
and open http://localhost:8080). No network needed — the game is fully static.

- **Arrows / WASD** — drive (up = accelerate, down = brake/reverse)
- **Enter / click START RACE** — start, **R** — restart, **T** — reset to track,
  **P** — pause, **M** — mute
- Race moments for screenshots: `?shot=start`, `?shot=mid`, `?shot=chase`,
  `?shot=finish`

## Verify

```sh
node main.ts           # verifies game files + runs the headless logic self-test
node main.ts --serve   # serve game/ on http://localhost:8080
```

## Files

- `main.ts` — entrypoint: verifies the entry and runs the logic self-test
- `game/index.html`, `game/racing.js`, `game/style.css` — the playable game
- `vendor/makefun-game.ts` — kit vendor file, copied unchanged
- `screenshots/` — real renders of the game's own code
- `.makefun/owner.json` — entry owner wallet
