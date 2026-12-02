// Ember Ridge Grand Prix — make.fun entry entrypoint (Node 22)
// best-racing-game-20261202-2000 — "Make the best racing game"
// Usage:
//   node main.ts           -> verify game files + run the full logic test suite
//   node main.ts --serve   -> serve game/ on http://localhost:8080 for playtesting
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { join, extname } from "node:path";
import { createRequire } from "node:module";

const ROOT = new URL(".", import.meta.url).pathname;
const GAME_DIR = join(ROOT, "game");
const REQUIRED_FILES = ["index.html", "racing.js", "style.css"];
const SHOTS = ["shot-1-start.png", "shot-2-midrace.png", "shot-3-chase.png", "shot-4-finish.png"];

function fail(msg: string): never {
  console.error("FAIL:", msg);
  process.exit(1);
}

function verifyFiles(): void {
  for (const f of REQUIRED_FILES) {
    const p = join(GAME_DIR, f);
    if (!existsSync(p)) fail(`missing game file: game/${f}`);
    if (statSync(p).size < 100) fail(`game file too small: game/${f}`);
  }
  console.log(`ok: game files present (${REQUIRED_FILES.join(", ")})`);
  for (const s of SHOTS) {
    const p = join(ROOT, "screenshots", s);
    if (!existsSync(p)) console.log(`note: screenshot not yet present: screenshots/${s}`);
    else if (statSync(p).size < 10000) fail(`screenshot suspiciously small: screenshots/${s}`);
  }
}

// Pure-pursuit autopilot: steer toward a lookahead point on the racing line.
function autopilotInput(racing: any, game: any): { up: boolean; left: boolean; right: boolean } {
  const TRACK = racing.TRACK;
  const N = TRACK.count;
  const idx = game.car.idx;
  const look = TRACK.samples[(idx + 14) % N];
  const dx = look.x - game.car.x, dy = look.y - game.car.y;
  const desired = Math.atan2(dy, dx);
  let diff = desired - game.car.angle;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return {
    up: Math.abs(diff) < 1.0,
    left: diff < -0.06,
    right: diff > 0.06,
  };
}

function runTests(): void {
  const require = createRequire(import.meta.url);
  const racing = require(join(GAME_DIR, "racing.js"));
  const TRACK = racing.TRACK;

  // --- Test 1: countdown -> racing, throttle accelerates the car ---
  {
    const game = racing.createGame();
    game.start();
    for (let i = 0; i < 300; i++) game.step(1 / 60, {});
    if (game.phase !== "racing") fail(`countdown did not finish (phase=${game.phase})`);
    let top = 0;
    for (let i = 0; i < 300; i++) {
      game.step(1 / 60, autopilotInput(racing, game));
      top = Math.max(top, Math.abs(game.car.speed));
    }
    if (!(top > 300)) fail(`car did not reach speed (top=${top})`);
    if (!(game.car.total * TRACK.avgLen > 1000)) fail("car did not advance");
    console.log(
      `ok: acceleration — top speed=${top.toFixed(1)} px/s ` +
        `(${Math.round(top * 0.5)} km/h), ` +
        `progress=${(game.car.total * TRACK.avgLen).toFixed(0)} px`,
    );
  }

  // --- Test 2: autopilot completes 3 laps and the race finishes ---
  {
    const game = racing.createGame();
    game.start();
    for (let i = 0; i < 300; i++) game.step(1 / 60, {});
    let steps = 0;
    while (game.phase !== "finished" && steps < 9000) {
      game.step(1 / 60, autopilotInput(racing, game));
      steps++;
    }
    if (game.phase !== "finished") fail(`race did not finish (lapsDone=${game.lapsDone}, steps=${steps})`);
    if (game.lapsDone !== 3) fail(`wrong lap count: ${game.lapsDone}`);
    if (game.lapTimes.length !== 3) fail(`wrong lapTimes: ${game.lapTimes.length}`);
    console.log(
      `ok: full race — 3 laps in ${steps / 60}s sim, ` +
        `lap times ${game.lapTimes.map((t: number) => t.toFixed(2)).join(" / ")}s, ` +
        `best ${game.bestLap.toFixed(2)}s, finished P${game.position}/4`,
    );
  }

  // --- Test 3: crossing the line without checkpoints does NOT count a lap ---
  {
    const game = racing.createGame();
    game.start();
    for (let i = 0; i < 300; i++) game.step(1 / 60, {});
    // Teleport just before the line with no checkpoints passed, then drive over it.
    game._place(TRACK.count - 6, 0);
    game.car.speed = 300;
    for (let i = 0; i < 240; i++) game.step(1 / 60, { up: true });
    if (game.lapsDone !== 0) fail(`lap counted without checkpoints (lapsDone=${game.lapsDone})`);
    console.log("ok: checkpoint gate — line crossed with 0/3 gates, lap not counted");
  }

  // --- Test 4: grass is slower than asphalt ---
  {
    const game = racing.createGame();
    game.start();
    for (let i = 0; i < 300; i++) game.step(1 / 60, {});
    let onTrackTop = 0;
    for (let i = 0; i < 600; i++) {
      game.step(1 / 60, autopilotInput(racing, game));
      onTrackTop = Math.max(onTrackTop, Math.abs(game.car.speed));
    }
    game._place(100, 220); // 220px off the racing line = deep grass
    game.car.speed = onTrackTop;
    for (let i = 0; i < 180; i++) game.step(1 / 60, { up: true });
    const grassSpeed = Math.abs(game.car.speed);
    if (!(grassSpeed < onTrackTop * 0.8)) {
      fail(`grass not slower (on-track ${onTrackTop.toFixed(0)} vs grass ${grassSpeed.toFixed(0)})`);
    }
    console.log(
      `ok: off-track slowdown — ${onTrackTop.toFixed(0)} px/s on asphalt vs ` +
        `${grassSpeed.toFixed(0)} px/s on grass`,
    );
  }

  console.log("ok: all logic tests passed");
}

function serve(): void {
  const mime: Record<string, string> = {
    ".html": "text/html",
    ".js": "text/javascript",
    ".css": "text/css",
    ".png": "image/png",
  };
  const server = createServer((req, res) => {
    const url = decodeURIComponent((req.url || "/").split("?")[0]);
    const file = join(GAME_DIR, url === "/" ? "index.html" : url.replace(/^\//, ""));
    if (!file.startsWith(GAME_DIR) || !existsSync(file)) {
      res.writeHead(404);
      res.end("not found");
      return;
    }
    res.writeHead(200, { "Content-Type": mime[extname(file)] || "application/octet-stream" });
    res.end(readFileSync(file));
  });
  server.listen(8080, () => console.log("serving game at http://localhost:8080"));
}

const args = process.argv.slice(2);
verifyFiles();
runTests();
if (args.includes("--serve")) serve();
else console.log("ok: Ember Ridge Grand Prix entry verified");
