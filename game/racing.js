// Ember Ridge Grand Prix — core game logic + canvas renderer.
// Original top-down arcade racer. Works in the browser (window.RacingGame)
// and in Node (module.exports) for headless logic tests.
// No network, no external assets: everything is drawn procedurally.
(function (root, factory) {
  var api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.RacingGame = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var TOTAL_LAPS = 3;
  var WORLD_W = 2600;
  var WORLD_H = 1700;
  var HALF_WIDTH = 64; // half track width in px
  var MAX_SPEED = 520; // px/s
  var CP_FRAC = [0.25, 0.5, 0.75];

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function wrapAngle(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }
  function mulberry32(seed) {
    return function () {
      seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
      var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function fmtTime(t) {
    if (t == null || !isFinite(t)) return "--:--.--";
    var m = Math.floor(t / 60);
    var s = t - m * 60;
    return m + ":" + (s < 10 ? "0" : "") + s.toFixed(2);
  }

  // ---------------- track ----------------
  // Ember Ridge Circuit: main straight, carousel, esses, hairpin. Original layout.
  var CTRL = [
    [400, 1350], [1300, 1350], [2000, 1300], [2350, 1050],
    [2250, 650], [1900, 500], [1400, 480], [1100, 650],
    [1250, 950], [950, 1150], [600, 1050], [380, 950],
  ];

  function catmull(p0, p1, p2, p3, t) {
    var t2 = t * t, t3 = t2 * t;
    return [
      0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
      0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
    ];
  }

  function buildTrack() {
    var pts = [];
    var n = CTRL.length, SEG = 50;
    for (var i = 0; i < n; i++) {
      var p0 = CTRL[(i - 1 + n) % n], p1 = CTRL[i];
      var p2 = CTRL[(i + 1) % n], p3 = CTRL[(i + 2) % n];
      for (var j = 0; j < SEG; j++) pts.push(catmull(p0, p1, p2, p3, j / SEG));
    }
    var samples = [], total = 0;
    for (var k = 0; k < pts.length; k++) {
      var a = pts[k], b = pts[(k + 1) % pts.length];
      var dx = b[0] - a[0], dy = b[1] - a[1];
      var len = Math.hypot(dx, dy);
      samples.push({ x: a[0], y: a[1], angle: Math.atan2(dy, dx), dist: total, segLen: len });
      total += len;
    }
    var N = samples.length;
    for (var k2 = 0; k2 < N; k2++) {
      var prev = samples[(k2 - 2 + N) % N], next = samples[(k2 + 2) % N];
      samples[k2].curv = Math.abs(wrapAngle(next.angle - prev.angle));
    }
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    samples.forEach(function (s) {
      if (s.x < minX) minX = s.x; if (s.x > maxX) maxX = s.x;
      if (s.y < minY) minY = s.y; if (s.y > maxY) maxY = s.y;
    });
    return {
      samples: samples, length: total, count: N, avgLen: total / N,
      bounds: { minX: minX, minY: minY, maxX: maxX, maxY: maxY },
    };
  }

  var TRACK = buildTrack();
  var S = TRACK.samples, N = TRACK.count;

  function sampleAtDistance(d) {
    d = ((d % TRACK.length) + TRACK.length) % TRACK.length;
    var lo = 0, hi = N - 1;
    while (lo < hi) {
      var mid = (lo + hi + 1) >> 1;
      if (S[mid].dist <= d) lo = mid; else hi = mid - 1;
    }
    return S[lo];
  }
  function findNearest(x, y, hint) {
    var best = -1, bestD = Infinity;
    var start, end;
    if (hint == null) { start = 0; end = N - 1; }
    else { start = hint - 40; end = hint + 40; }
    for (var k = start; k <= end; k++) {
      var i = ((k % N) + N) % N;
      var dx = x - S[i].x, dy = y - S[i].y, d = dx * dx + dy * dy;
      if (d < bestD) { bestD = d; best = i; }
    }
    return { idx: best, dist: Math.sqrt(bestD) };
  }
  function pointAt(idx, lateral) {
    var s = S[((idx % N) + N) % N];
    var nx = -Math.sin(s.angle), ny = Math.cos(s.angle);
    return { x: s.x + nx * lateral, y: s.y + ny * lateral, angle: s.angle };
  }

  // ---------------- decorations (seeded, deterministic) ----------------
  var decor = (function () {
    var rnd = mulberry32(20261203);
    var trees = [], speckles = [], tires = [];
    var guard = 0;
    while (trees.length < 46 && guard++ < 800) {
      var x = 80 + rnd() * (WORLD_W - 160), y = 80 + rnd() * (WORLD_H - 160);
      var near = findNearest(x, y, null);
      if (near.dist > HALF_WIDTH + 55) trees.push({ x: x, y: y, r: 16 + rnd() * 14 });
    }
    for (var i = 0; i < 260; i++) {
      speckles.push({ x: rnd() * WORLD_W, y: rnd() * WORLD_H, r: 1 + rnd() * 2.2, a: 0.05 + rnd() * 0.08 });
    }
    // tire stacks near high-curvature samples (corners), outside the track
    for (var k = 0; k < N; k += 7) {
      if (S[k].curv > 0.055 && rnd() < 0.75) {
        var p = pointAt(k, (rnd() < 0.5 ? -1 : 1) * (HALF_WIDTH + 26));
        tires.push({ x: p.x, y: p.y });
      }
    }
    return { trees: trees, speckles: speckles, tires: tires };
  })();

  // ---------------- game ----------------
  var AI_DEFS = [
    { name: "VEX", color: "#e23b3b", base: 398, lat: -26 },
    { name: "NOVA", color: "#2f7fe0", base: 412, lat: 22 },
    { name: "JOLT", color: "#f2b705", base: 426, lat: 6 },
  ];

  function makeAi(def, i) {
    return {
      name: def.name, color: def.color, base: def.base, latBase: def.lat,
      s: 40 + i * 55, speed: 0, lapsDone: 0, finished: false, finishTime: null,
      x: 0, y: 0, angle: 0, phase: i * 2.1,
    };
  }

  function createGame() {
    var start = pointAt(0, 0);
    var game = {
      phase: "ready", // ready | countdown | racing | paused | finished
      countT: 0,
      raceTime: 0,
      lapStartTime: 0,
      bestLap: null,
      lapTimes: [],
      lapsDone: 0,
      finishTime: null,
      position: 4,
      muted: false,
      car: {
        x: start.x, y: start.y - 0, angle: start.angle, speed: 0,
        idx: 0, total: 0, nextCp: 0, lapStart: 0,
        offTrack: false, wrongWay: false, wrongTimer: 0,
      },
      ai: AI_DEFS.map(makeAi),
      particles: [],
      msg: "",
      msgT: 0,
    };

    function placeCar(totalSamples, lateral) {
      var idx = ((Math.round(totalSamples) % N) + N) % N;
      var p = pointAt(idx, lateral || 0);
      game.car.x = p.x; game.car.y = p.y; game.car.angle = p.angle;
      game.car.idx = idx; game.car.total = totalSamples;
    }

    function startCountdown() {
      game.phase = "countdown";
      game.countT = 3.6;
      game.raceTime = 0;
      game.lapStartTime = 0;
      game.bestLap = null;
      game.lapTimes = [];
      game.lapsDone = 0;
      game.finishTime = null;
      game.car.speed = 0;
      game.car.total = 0;
      game.car.idx = 0;
      game.car.nextCp = 0;
      game.car.lapStart = 0;
      game.car.wrongWay = false;
      game.ai = AI_DEFS.map(makeAi);
      placeCar(0, 0);
      game.ai.forEach(function (a) { syncAi(a, 0); });
    }

    function syncAi(a, dt) {
      var ahead = sampleAtDistance(a.s + 170);
      var corner = clamp(ahead.curv * 5, 0, 1);
      var target = a.base * (1 - 0.45 * corner);
      if (a.speed < target) a.speed = Math.min(target, a.speed + 300 * dt);
      else a.speed = Math.max(target, a.speed - 420 * dt);
      a.s += a.speed * dt;
      if (a.s >= TRACK.length) { a.s -= TRACK.length; a.lapsDone++; }
      var lat = a.latBase + Math.sin(game.raceTime * 0.5 + a.phase) * 14;
      var p = pointAt(Math.round(a.s / TRACK.avgLen), lat);
      a.x = p.x; a.y = p.y; a.angle = p.angle;
      if (!a.finished && a.lapsDone >= TOTAL_LAPS) {
        a.finished = true;
        a.finishTime = game.raceTime;
      }
    }

    function rankPosition() {
      var entries = [{ dist: game.car.total * TRACK.avgLen, laps: game.lapsDone, me: true }];
      game.ai.forEach(function (a) {
        entries.push({ dist: a.lapsDone * TRACK.length + a.s, laps: a.lapsDone, me: false });
      });
      entries.sort(function (a, b) {
        if (b.laps !== a.laps) return b.laps - a.laps;
        return b.dist - a.dist;
      });
      for (var i = 0; i < entries.length; i++) if (entries[i].me) return i + 1;
      return 4;
    }

    function spawnParticles(dt) {
      var c = game.car;
      var hardTurn = Math.abs(c.speed) > 300;
      if ((c.offTrack && Math.abs(c.speed) > 90) || hardTurn) {
        if (Math.random() < 0.6) {
          game.particles.push({
            x: c.x - Math.cos(c.angle) * 16 + (Math.random() - 0.5) * 10,
            y: c.y - Math.sin(c.angle) * 16 + (Math.random() - 0.5) * 10,
            vx: (Math.random() - 0.5) * 30, vy: (Math.random() - 0.5) * 30,
            life: 0.5 + Math.random() * 0.4, max: 0.9,
            color: c.offTrack ? "190,170,120" : "200,200,200", size: 3 + Math.random() * 4,
          });
        }
      }
      for (var i = game.particles.length - 1; i >= 0; i--) {
        var p = game.particles[i];
        p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt;
        if (p.life <= 0) game.particles.splice(i, 1);
      }
    }

    function step(dt, input) {
      input = input || {};
      if (game.phase === "paused") return;
      if (game.phase === "countdown") {
        game.countT -= dt;
        if (game.countT <= -0.6) { game.phase = "racing"; game.msg = "GO!"; game.msgT = 0.8; }
        return;
      }
      if (game.phase === "ready") return; // grid: nobody moves yet
      if (game.phase === "finished") {
        game.ai.forEach(function (a) { if (!a.finished) syncAi(a, dt); });
        return;
      }
      // racing
      game.raceTime += dt;
      if (game.msgT > 0) game.msgT -= dt;
      var c = game.car;
      var prevTotal = c.total;
      var near = findNearest(c.x, c.y, c.idx);
      var dIdx = near.idx - c.idx;
      if (dIdx > N / 2) dIdx -= N;
      else if (dIdx < -N / 2) dIdx += N;
      c.idx = near.idx;
      c.total += dIdx;
      c.offTrack = near.dist > HALF_WIDTH + 12;
      if (Math.abs(c.speed) > 60) {
        if (dIdx < 0) { c.wrongTimer += dt; if (c.wrongTimer > 1.2) c.wrongWay = true; }
        else { c.wrongTimer = 0; c.wrongWay = false; }
      }

      // checkpoints + laps (only count a gate when actually crossed this step)
      var lapStart = c.lapStart;
      var target;
      if (c.nextCp < 3) target = lapStart + CP_FRAC[c.nextCp] * N;
      else target = lapStart + N;
      if (prevTotal < target && c.total >= target) {
        if (c.nextCp < 3) { c.nextCp++; }
        else {
          // crossed the finish line with all gates: lap counts
          game.lapsDone++;
          var lapTime = game.raceTime - game.lapStartTime;
          game.lapTimes.push(lapTime);
          if (game.bestLap == null || lapTime < game.bestLap) game.bestLap = lapTime;
          game.lapStartTime = game.raceTime;
          c.lapStart = game.lapsDone * N;
          c.nextCp = 0;
          if (game.lapsDone >= TOTAL_LAPS) {
            game.phase = "finished";
            game.finishTime = game.raceTime;
            game.position = rankPosition();
          } else {
            game.msg = "LAP " + (game.lapsDone + 1) + "/" + TOTAL_LAPS;
            game.msgT = 1.2;
          }
        }
      } else if (prevTotal < lapStart + N && c.total >= lapStart + N && c.nextCp < 3) {
        // crossed the line without all gates: gates reset, lap does not count
        c.lapStart = Math.floor(c.total / N) * N;
        c.nextCp = 0;
      }

      // physics
      var steer = (input.left ? -1 : 0) + (input.right ? 1 : 0);
      var spdF = clamp(Math.abs(c.speed) / 160, 0, 1);
      var turn = steer * 2.9 * spdF * (c.speed < 0 ? -1 : 1);
      c.angle += turn * dt * (1 - clamp(Math.abs(c.speed) / 900, 0, 0.35));
      if (input.up) c.speed += 430 * dt;
      if (input.down) c.speed -= (c.speed > 30 ? 700 : 260) * dt;
      c.speed -= c.speed * 0.22 * dt;
      if (!input.up && !input.down) c.speed -= c.speed * 0.25 * dt;
      if (c.offTrack) c.speed -= c.speed * 2.0 * dt; // deep grass drag: ~halves top speed
      if (c.speed > MAX_SPEED) c.speed = MAX_SPEED;
      if (c.speed < -150) c.speed = -150;
      if (Math.abs(c.speed) < 4 && !input.up && !input.down) c.speed = 0;
      c.x += Math.cos(c.angle) * c.speed * dt;
      c.y += Math.sin(c.angle) * c.speed * dt;

      game.ai.forEach(function (a) { if (!a.finished) syncAi(a, dt); });
      game.position = rankPosition();
      spawnParticles(dt);
    }

    function restart() { startCountdown(); }
    function togglePause() {
      if (game.phase === "racing") game.phase = "paused";
      else if (game.phase === "paused") game.phase = "racing";
    }
    function resetToTrack() {
      var p = pointAt(game.car.idx, 0);
      game.car.x = p.x; game.car.y = p.y; game.car.angle = p.angle;
      game.car.speed = 0;
    }

    // ---------------- rendering ----------------
    function drawCar(ctx, x, y, angle, color, num, isPlayer) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      if (isPlayer) {
        ctx.strokeStyle = "rgba(255,255,255,0.9)";
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(0, 0, 26, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.fillStyle = "#111";
      ctx.fillRect(-14, -13, 12, 6); ctx.fillRect(-14, 7, 12, 6);
      ctx.fillRect(8, -13, 12, 6); ctx.fillRect(8, 7, 12, 6);
      ctx.fillStyle = color;
      ctx.beginPath();
      var r = 6;
      ctx.moveTo(-17 + r, -9);
      ctx.lineTo(12, -9); ctx.quadraticCurveTo(18, -9, 18, -3);
      ctx.lineTo(18, 3); ctx.quadraticCurveTo(18, 9, 12, 9);
      ctx.lineTo(-17 + r, 9); ctx.quadraticCurveTo(-17, 9, -17, 0);
      ctx.quadraticCurveTo(-17, -9, -17 + r, -9);
      ctx.fill();
      ctx.fillStyle = "rgba(20,24,32,0.9)";
      ctx.beginPath(); ctx.ellipse(1, 0, 7, 5, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.85)";
      ctx.fillRect(14, -8, 3, 16);
      ctx.fillStyle = "#1c1f26";
      ctx.fillRect(-19, -8, 4, 16);
      ctx.fillStyle = "#fff";
      ctx.beginPath(); ctx.arc(-4, 0, 5.5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#111";
      ctx.font = "bold 8px sans-serif";
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(String(num), -4, 0.5);
      ctx.restore();
      if (isPlayer) {
        ctx.fillStyle = "#fff";
        ctx.font = "bold 12px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("YOU", x, y - 34);
      }
    }

    function tracePath(ctx) {
      ctx.beginPath();
      ctx.moveTo(S[0].x, S[0].y);
      for (var i = 1; i < N; i++) ctx.lineTo(S[i].x, S[i].y);
      ctx.closePath();
    }

    function render(ctx, W, H) {
      var zoom = 0.62;
      var viewW = W / zoom, viewH = H / zoom;
      var camX = clamp(game.car.x - viewW / 2, -60, WORLD_W + 60 - viewW);
      var camY = clamp(game.car.y - viewH / 2, -60, WORLD_H + 60 - viewH);
      if (viewW >= WORLD_W) camX = (WORLD_W - viewW) / 2;
      if (viewH >= WORLD_H) camY = (WORLD_H - viewH) / 2;

      ctx.save();
      ctx.clearRect(0, 0, W, H);
      ctx.scale(zoom, zoom);
      ctx.translate(-camX, -camY);

      // grass
      ctx.fillStyle = "#46a355";
      ctx.fillRect(camX - 10, camY - 10, viewW + 20, viewH + 20);
      ctx.fillStyle = "rgba(255,255,255,0.05)";
      for (var by = 0; by < WORLD_H; by += 240) ctx.fillRect(0, by, WORLD_W, 120);
      decor.speckles.forEach(function (sp) {
        ctx.fillStyle = "rgba(0,0,0," + sp.a + ")";
        ctx.beginPath(); ctx.arc(sp.x, sp.y, sp.r, 0, Math.PI * 2); ctx.fill();
      });

      // lake
      ctx.fillStyle = "#3d9bd6";
      ctx.beginPath(); ctx.ellipse(1500, 1150, 150, 88, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.25)";
      ctx.beginPath(); ctx.ellipse(1470, 1125, 60, 26, -0.3, 0, Math.PI * 2); ctx.fill();

      // grandstand along the main straight
      ctx.fillStyle = "#8d939e";
      ctx.fillRect(620, 1452, 560, 54);
      ctx.fillStyle = "#e23b3b"; ctx.fillRect(620, 1452, 560, 10);
      ctx.fillStyle = "#f2b705"; ctx.fillRect(620, 1468, 560, 10);
      ctx.fillStyle = "#2f7fe0"; ctx.fillRect(620, 1484, 560, 10);
      ctx.fillStyle = "#fff";
      ctx.font = "bold 20px sans-serif"; ctx.textAlign = "center";
      ctx.fillText("EMBER RIDGE GRANDSTAND", 900, 1540);

      // trees
      decor.trees.forEach(function (t) {
        ctx.fillStyle = "#2c7a35";
        ctx.beginPath(); ctx.arc(t.x, t.y, t.r, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = "#3f9e4d";
        ctx.beginPath(); ctx.arc(t.x - t.r * 0.25, t.y - t.r * 0.25, t.r * 0.62, 0, Math.PI * 2); ctx.fill();
      });
      // tire stacks
      decor.tires.forEach(function (t) {
        ctx.fillStyle = "#1c1f26";
        ctx.beginPath(); ctx.arc(t.x, t.y, 9, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = "#333";
        ctx.beginPath(); ctx.arc(t.x, t.y, 5, 0, Math.PI * 2); ctx.fill();
      });

      // track: white edge, asphalt, center dashes, corner curbs
      ctx.lineJoin = "round"; ctx.lineCap = "round";
      tracePath(ctx);
      ctx.strokeStyle = "#e8e8e8"; ctx.lineWidth = HALF_WIDTH * 2 + 10; ctx.stroke();
      tracePath(ctx);
      ctx.strokeStyle = "#33373f"; ctx.lineWidth = HALF_WIDTH * 2; ctx.stroke();
      // red/white curbs on corners (both edges)
      [-1, 1].forEach(function (side) {
        ctx.beginPath();
        var started = false;
        for (var i = 0; i <= N; i++) {
          var s = S[i % N];
          var nx = -Math.sin(s.angle) * side, ny = Math.cos(s.angle) * side;
          var px = s.x + nx * (HALF_WIDTH + 3), py = s.y + ny * (HALF_WIDTH + 3);
          if (!started) { ctx.moveTo(px, py); started = true; }
          else ctx.lineTo(px, py);
        }
        ctx.strokeStyle = "rgba(255,255,255,0.9)"; ctx.lineWidth = 7; ctx.stroke();
        ctx.beginPath();
        started = false;
        var inRun = false;
        for (var j = 0; j <= N; j++) {
          var s2 = S[j % N];
          if (s2.curv > 0.05) {
            var nx2 = -Math.sin(s2.angle) * side, ny2 = Math.cos(s2.angle) * side;
            var px2 = s2.x + nx2 * (HALF_WIDTH + 3), py2 = s2.y + ny2 * (HALF_WIDTH + 3);
            if (!inRun) { ctx.moveTo(px2, py2); inRun = true; }
            else ctx.lineTo(px2, py2);
          } else if (inRun) { ctx.moveTo(0, 0); inRun = false; }
        }
        ctx.strokeStyle = "#e23b3b"; ctx.lineWidth = 7;
        ctx.setLineDash([16, 16]); ctx.stroke(); ctx.setLineDash([]);
      });
      // center dashes
      tracePath(ctx);
      ctx.strokeStyle = "rgba(255,255,255,0.45)";
      ctx.lineWidth = 3; ctx.setLineDash([26, 34]); ctx.stroke(); ctx.setLineDash([]);

      // checkpoint gates
      CP_FRAC.forEach(function (f, gi) {
        var s = S[Math.floor(f * N)];
        var nx = -Math.sin(s.angle), ny = Math.cos(s.angle);
        ctx.strokeStyle = "rgba(64,190,255,0.5)";
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(s.x - nx * HALF_WIDTH, s.y - ny * HALF_WIDTH);
        ctx.lineTo(s.x + nx * HALF_WIDTH, s.y + ny * HALF_WIDTH);
        ctx.stroke();
        ctx.fillStyle = "rgba(64,190,255,0.85)";
        ctx.font = "bold 15px sans-serif"; ctx.textAlign = "center";
        ctx.fillText("CP" + (gi + 1), s.x + nx * (HALF_WIDTH + 20), s.y + ny * (HALF_WIDTH + 20));
      });

      // start / finish checkered line
      (function () {
        var s0 = S[0];
        var tx = Math.cos(s0.angle), ty = Math.sin(s0.angle);
        var nx = -Math.sin(s0.angle), ny = Math.cos(s0.angle);
        for (var r2 = -1; r2 <= 0; r2++) {
          for (var c2 = -4; c2 < 4; c2++) {
            var on = (r2 + c2) % 2 === 0;
            ctx.fillStyle = on ? "#111" : "#fff";
            var bx = s0.x + tx * (r2 * 12 + 6) + nx * (c2 * 16 + 8);
            var by = s0.y + ty * (r2 * 12 + 6) + ny * (c2 * 16 + 8);
            ctx.save();
            ctx.translate(bx, by); ctx.rotate(s0.angle);
            ctx.fillRect(-8, -6, 16, 12);
            ctx.restore();
          }
        }
        // start gantry
        ctx.fillStyle = "#222";
        ctx.fillRect(s0.x + nx * (HALF_WIDTH + 14) - 6, s0.y + ny * (HALF_WIDTH + 14) - 6, 12, 12);
        ctx.fillRect(s0.x - nx * (HALF_WIDTH + 14) - 6, s0.y - ny * (HALF_WIDTH + 14) - 6, 12, 12);
        ctx.fillStyle = "#f2b705";
        ctx.font = "bold 22px sans-serif"; ctx.textAlign = "center";
        ctx.fillText("START / FINISH", s0.x + nx * (HALF_WIDTH + 52), s0.y + ny * (HALF_WIDTH + 52));
      })();

      // particles
      game.particles.forEach(function (p) {
        ctx.fillStyle = "rgba(" + p.color + "," + (p.life / p.max).toFixed(2) + ")";
        ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2); ctx.fill();
      });

      // AI cars then player
      game.ai.forEach(function (a, i) { drawCar(ctx, a.x, a.y, a.angle, a.color, i + 2, false); });
      drawCar(ctx, game.car.x, game.car.y, game.car.angle, "#f2b705", 7, true);

      ctx.restore();

      // ---------------- HUD (screen space) ----------------
      ctx.textBaseline = "alphabetic";
      function panel(x, y, w, h) {
        ctx.fillStyle = "rgba(10,14,20,0.72)";
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, 10);
        ctx.fill();
      }
      // lap + times
      panel(14, 14, 250, 96);
      ctx.fillStyle = "#fff"; ctx.textAlign = "left";
      ctx.font = "bold 30px sans-serif";
      ctx.fillText("LAP " + Math.min(game.lapsDone + 1, TOTAL_LAPS) + "/" + TOTAL_LAPS, 28, 50);
      ctx.font = "16px sans-serif";
      ctx.fillStyle = "#cfe3ff";
      ctx.fillText("TIME  " + fmtTime(game.raceTime), 28, 76);
      ctx.fillText("BEST  " + fmtTime(game.bestLap), 28, 98);
      // position
      panel(W - 150, 14, 136, 64);
      ctx.fillStyle = "#f2b705"; ctx.textAlign = "center";
      ctx.font = "bold 34px sans-serif";
      ctx.fillText("P" + game.position + "/4", W - 82, 58);
      // speed
      var kmh = Math.round(Math.abs(game.car.speed) * 0.5);
      panel(W - 210, H - 96, 196, 82);
      ctx.fillStyle = "#fff"; ctx.textAlign = "right";
      ctx.font = "bold 44px sans-serif";
      ctx.fillText(String(kmh), W - 66, H - 38);
      ctx.font = "bold 15px sans-serif";
      ctx.fillStyle = "#cfe3ff";
      ctx.fillText("km/h", W - 26, H - 38);
      ctx.fillStyle = game.car.offTrack ? "#ff5a5a" : "#37d67a";
      ctx.font = "bold 13px sans-serif"; ctx.textAlign = "left";
      ctx.fillText(game.car.offTrack ? "OFF TRACK!" : "ON TRACK", W - 196, H - 66);
      // minimap
      var mmX = 14, mmY = H - 150, mmW = 210, mmH = 136;
      panel(mmX, mmY, mmW, mmH);
      (function () {
        var b = TRACK.bounds;
        var sx = (mmW - 24) / (b.maxX - b.minX), sy = (mmH - 24) / (b.maxY - b.minY);
        var sc = Math.min(sx, sy);
        var ox = mmX + 12 + ((mmW - 24) - (b.maxX - b.minX) * sc) / 2;
        var oy = mmY + 12 + ((mmH - 24) - (b.maxY - b.minY) * sc) / 2;
        function mx(x) { return ox + (x - b.minX) * sc; }
        function my(y) { return oy + (y - b.minY) * sc; }
        ctx.strokeStyle = "rgba(255,255,255,0.75)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(mx(S[0].x), my(S[0].y));
        for (var i = 1; i < N; i++) ctx.lineTo(mx(S[i].x), my(S[i].y));
        ctx.closePath(); ctx.stroke();
        game.ai.forEach(function (a) {
          ctx.fillStyle = a.color;
          ctx.beginPath(); ctx.arc(mx(a.x), my(a.y), 4, 0, Math.PI * 2); ctx.fill();
        });
        ctx.fillStyle = "#fff";
        ctx.beginPath(); ctx.arc(mx(game.car.x), my(game.car.y), 5, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = "#111"; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(mx(game.car.x), my(game.car.y), 5, 0, Math.PI * 2); ctx.stroke();
      })();
      // center messages
      ctx.textAlign = "center";
      if (game.phase === "countdown") {
        var n = Math.ceil(game.countT);
        ctx.fillStyle = "rgba(10,14,20,0.55)";
        ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = n > 0 ? "#fff" : "#37d67a";
        ctx.font = "bold 120px sans-serif";
        ctx.fillText(n > 0 ? String(n) : "GO!", W / 2, H / 2 + 40);
      } else if (game.phase === "ready") {
        ctx.fillStyle = "rgba(10,14,20,0.6)";
        ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = "#f2b705";
        ctx.font = "bold 54px sans-serif";
        ctx.fillText("EMBER RIDGE GRAND PRIX", W / 2, H / 2 - 30);
        ctx.fillStyle = "#fff";
        ctx.font = "22px sans-serif";
        ctx.fillText("3 laps • Beat VEX, NOVA and JOLT • First across the line wins", W / 2, H / 2 + 12);
        ctx.font = "bold 26px sans-serif";
        ctx.fillText("Press ENTER or click to start", W / 2, H / 2 + 62);
        ctx.font = "17px sans-serif";
        ctx.fillStyle = "#cfe3ff";
        ctx.fillText("Arrows / WASD to drive • R restart • T reset to track • P pause", W / 2, H / 2 + 96);
      } else if (game.phase === "finished") {
        ctx.fillStyle = "rgba(10,14,20,0.68)";
        ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = "#f2b705";
        ctx.font = "bold 64px sans-serif";
        ctx.fillText("FINISH!", W / 2, H / 2 - 70);
        ctx.fillStyle = "#fff";
        ctx.font = "bold 34px sans-serif";
        ctx.fillText("You finished P" + game.position + " of 4", W / 2, H / 2 - 16);
        ctx.font = "24px sans-serif";
        ctx.fillText("Total time  " + fmtTime(game.finishTime) + "    Best lap  " + fmtTime(game.bestLap), W / 2, H / 2 + 28);
        ctx.font = "bold 22px sans-serif";
        ctx.fillText("Press R to race again", W / 2, H / 2 + 72);
      } else if (game.phase === "paused") {
        ctx.fillStyle = "rgba(10,14,20,0.55)";
        ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = "#fff";
        ctx.font = "bold 56px sans-serif";
        ctx.fillText("PAUSED", W / 2, H / 2);
      }
      if (game.car.wrongWay && game.phase === "racing") {
        ctx.fillStyle = "#ff3b30";
        ctx.font = "bold 40px sans-serif";
        ctx.fillText("WRONG WAY!", W / 2, 150);
      }
      if (game.msgT > 0 && game.msg) {
        ctx.fillStyle = "#37d67a";
        ctx.font = "bold 44px sans-serif";
        ctx.fillText(game.msg, W / 2, 150);
      }
    }

    return {
      state: game,
      step: step,
      render: render,
      start: startCountdown,
      restart: restart,
      togglePause: togglePause,
      resetToTrack: resetToTrack,
      placeCar: placeCar,
    };
  }

    // ---------------- screenshot states ----------------
    function applyShot(game, shot) {
      if (shot === "mid") {
        game.phase = "racing";
        game.raceTime = 31.2; game.lapStartTime = 16.4; game.bestLap = 14.9;
        game.lapsDone = 1;
        placeCarOn(game, 1 * N + 0.45 * N, -18);
        game.car.speed = 380;
        game.ai[0].s = 0.45 * TRACK.length - 260;
        game.ai[1].s = 0.45 * TRACK.length + 320;
        game.ai[2].s = 0.45 * TRACK.length + 90;
        game.ai.forEach(function (a) { a.lapsDone = 1; syncAiPos(game, a); });
        game.position = 2;
      } else if (shot === "chase") {
        game.phase = "racing";
        game.raceTime = 48.6; game.lapStartTime = 34.1; game.bestLap = 14.62;
        game.lapsDone = 2;
        placeCarOn(game, 2 * N + 0.8 * N, 24);
        game.car.speed = 465;
        game.ai[0].s = 0.8 * TRACK.length + 140;
        game.ai[1].s = 0.8 * TRACK.length - 420;
        game.ai[2].s = 0.8 * TRACK.length + 520;
        game.ai.forEach(function (a) { a.lapsDone = 2; syncAiPos(game, a); });
        game.position = 2;
      } else if (shot === "finish") {
        game.phase = "finished";
        game.raceTime = 52.34; game.finishTime = 52.34;
        game.bestLap = 14.62;
        game.lapsDone = 3;
        game.lapTimes = [15.1, 14.9, 14.62];
        placeCarOn(game, 3 * N - 4, 0);
        game.car.speed = 0;
        game.ai[0].s = 0.9 * TRACK.length;
        game.ai[1].s = TRACK.length - 260;
        game.ai[2].s = TRACK.length - 90;
        game.ai[0].lapsDone = 2; game.ai[1].lapsDone = 2; game.ai[2].lapsDone = 2;
        game.ai.forEach(function (a) { syncAiPos(game, a); });
        game.position = 1;
      }
      // "start" (default): leave the game on the grid in "ready" phase.
    }
    function placeCarOn(game, totalSamples, lateral) {
      var idx = ((Math.round(totalSamples) % N) + N) % N;
      var p = pointAt(idx, lateral || 0);
      game.car.x = p.x; game.car.y = p.y; game.car.angle = p.angle;
      game.car.idx = idx; game.car.total = totalSamples;
      game.car.lapStart = Math.floor(totalSamples / N) * N;
      // gates already passed in this lap, from how far into the lap the car is
      var frac = (totalSamples - game.car.lapStart) / N;
      var passed = 0;
      CP_FRAC.forEach(function (f) { if (f < frac) passed++; });
      game.car.nextCp = passed;
    }
    function syncAiPos(game, a) {
      var lat = a.latBase;
      var p = pointAt(Math.round((a.s % TRACK.length) / TRACK.avgLen), lat);
      a.x = p.x; a.y = p.y; a.angle = p.angle;
      a.speed = 380;
    }

    // expose a small API for the page + tests
    function createGameApi() {
      var api = createGame();
      var g = api.state;
      return {
        car: g.car, ai: g.ai, particles: g.particles,
        get phase() { return g.phase; },
        get lapsDone() { return g.lapsDone; },
        get raceTime() { return g.raceTime; },
        get bestLap() { return g.bestLap; },
        get lapTimes() { return g.lapTimes; },
        get position() { return g.position; },
        get finishTime() { return g.finishTime; },
        step: function (dt, input) { api.step(dt, input); },
        render: function (ctx, W, H) { api.render(ctx, W, H); },
        start: function () { api.start(); },
        restart: function () { api.restart(); },
        togglePause: function () { api.togglePause(); },
        resetToTrack: function () { api.resetToTrack(); },
        applyShot: function (shot) { applyShot(g, shot); },
        _place: function (total, lat) { api.placeCar(total, lat); },
        _state: g,
      };
    }

    return {
      createGame: createGameApi,
      applyShot: function (game, shot) { applyShot(game._state, shot); },
      TRACK: TRACK,
      TOTAL_LAPS: TOTAL_LAPS,
    };
  }
);
