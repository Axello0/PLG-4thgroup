/* 主譽大香腸 - HTML5 Canvas 小遊戲
   目標：香腸無限（每根 10 分）
   失敗：被辣椒鬼撞到
   操作：WASD/滑鼠、Shift 衝刺、P 暫停、R 重新開始
*/

(() => {
  "use strict";

  /** @type {HTMLCanvasElement} */
  const canvas = document.getElementById("game");
  const ctx = canvas.getContext("2d");

  const ui = {
    score: document.getElementById("score"),
    sausages: document.getElementById("sausages"),
    time: document.getElementById("time"),
    difficulty: document.getElementById("difficulty"),

    overlay: document.getElementById("overlay"),
    overlayTitle: document.getElementById("overlayTitle"),
    overlayDesc: document.getElementById("overlayDesc"),
    primaryBtn: document.getElementById("primaryBtn"),
    secondaryBtn: document.getElementById("secondaryBtn"),
    help: document.getElementById("help"),
  };

  const BEST_SCORE_KEY = "zhuyu-daxiangchang-best-score";

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rand = (a, b) => a + Math.random() * (b - a);
  const randInt = (a, b) => Math.floor(rand(a, b + 1));
  const toSafeNumber = (v, d = 0) => (Number.isFinite(v) ? v : d);

  function loadBestScore() {
    try {
      const raw = localStorage.getItem(BEST_SCORE_KEY);
      const n = Number(raw);
      return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
    } catch {
      return 0;
    }
  }

  function saveBestScore(score) {
    try {
      localStorage.setItem(BEST_SCORE_KEY, String(Math.max(0, Math.floor(score))));
    } catch {
      // 忽略儲存失敗（例如隱私模式）
    }
  }

  function circleHit(ax, ay, ar, bx, by, br) {
    const dx = ax - bx;
    const dy = ay - by;
    const r = ar + br;
    return dx * dx + dy * dy <= r * r;
  }

  function wrapText(ctx2, text, x, y, maxWidth, lineHeight) {
    const words = text.split(/\s+/);
    let line = "";
    for (let i = 0; i < words.length; i++) {
      const testLine = line ? `${line} ${words[i]}` : words[i];
      if (ctx2.measureText(testLine).width > maxWidth && line) {
        ctx2.fillText(line, x, y);
        line = words[i];
        y += lineHeight;
      } else {
        line = testLine;
      }
    }
    if (line) ctx2.fillText(line, x, y);
  }

  const keys = new Map();
  window.addEventListener("keydown", (e) => {
    const k = e.key.toLowerCase();
    keys.set(k, true);

    if (k === "p") togglePause();
    if (k === "r") restart();
    if (k === "o") toggleControlMode();
    if ((k === "enter" || k === " ") && state.screen !== "play") {
      e.preventDefault();
      start();
    }
  });
  window.addEventListener("keyup", (e) => keys.set(e.key.toLowerCase(), false));

  const state = {
    screen: /** @type {"start"|"play"|"over"} */ ("start"),
    paused: false,
    lastTs: 0,

    score: 0,
    eaten: 0,
    timeElapsed: 0,
    elapsed: 0,
    bestScore: loadBestScore(),

    difficulty: 1,
    difficultyTimer: 0,
    surge: 1,

    viewW: 960,
    viewH: 540,

    player: { x: 480, y: 320, r: 14, speed: 240 },
    staminaMax: 100,
    stamina: 100,
    sprintDrainPerSec: 52,
    staminaRegenPerSec: 28,
    sprintMultiplier: 1.85,
    sprinting: false,
    controlMode: /** @type {"wasd"|"mouse"} */ ("wasd"),
    mouse: { x: 0, y: 0, has: false },
    aim: { x: 1, y: 0 },
    sausages: /** @type {{x:number,y:number,r:number,spin:number}[]} */ ([]),
    enemies: /** @type {{x:number,y:number,r:number,vx:number,vy:number,base:number}[]} */ ([]),

    spawnSausageCooldown: 0,
    spawnEnemyCooldown: 0,

    endReason: "",
    win: false,
  };

  function resizeCanvas() {
    const vw = Math.max(1, window.innerWidth | 0);
    const vh = Math.max(1, window.innerHeight | 0);
    state.viewW = vw;
    state.viewH = vh;

    const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    canvas.width = Math.floor(vw * dpr);
    canvas.height = Math.floor(vh * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // 重新把玩家放進可視範圍
    state.player.x = clamp(state.player.x, state.player.r + 8, vw - state.player.r - 8);
    state.player.y = clamp(state.player.y, state.player.r + 8, vh - state.player.r - 8);
  }

  window.addEventListener("resize", resizeCanvas);
  document.addEventListener("fullscreenchange", resizeCanvas);
  window.addEventListener("mousemove", (e) => {
    state.mouse.x = e.clientX;
    state.mouse.y = e.clientY;
    state.mouse.has = true;
  });

  function requestFullscreenBestEffort() {
    // 瀏覽器政策：必須由使用者手勢觸發，所以放在「開始/重新開始」按鈕事件內最穩
    const el = document.documentElement;
    if (document.fullscreenElement) return;
    if (el.requestFullscreen) el.requestFullscreen().catch(() => {});
  }

  function resetCore() {
    state.paused = false;
    state.lastTs = 0;
    state.score = 0;
    state.eaten = 0;
    state.timeElapsed = 0;
    state.elapsed = 0;
    state.difficulty = 1;
    state.difficultyTimer = 0;
    state.surge = 1;
    state.player.x = state.viewW * 0.5;
    state.player.y = state.viewH * 0.65;
    state.stamina = state.staminaMax;
    state.sprinting = false;
    state.controlMode = "wasd";
    state.mouse.has = false;
    state.aim.x = 1;
    state.aim.y = 0;
    state.sausages = [];
    state.enemies = [];
    state.spawnSausageCooldown = 0;
    state.spawnEnemyCooldown = 1.0;
    state.endReason = "";
    state.win = false;
  }

  function showOverlay(kind, { title, desc, primaryText }) {
    ui.overlay.hidden = false;
    ui.overlayTitle.textContent = title;
    ui.overlayDesc.innerHTML = desc;
    ui.primaryBtn.textContent = primaryText;
    ui.secondaryBtn.textContent = "教學/操作";
    ui.help.hidden = true;
    ui.secondaryBtn.onclick = () => {
      ui.help.hidden = !ui.help.hidden;
      ui.secondaryBtn.textContent = ui.help.hidden ? "教學/操作" : "收起教學";
    };
    ui.primaryBtn.onclick = () => {
      if (kind === "start") start();
      else restart();
    };
  }

  function hideOverlay() {
    ui.overlay.hidden = true;
  }

  function start() {
    requestFullscreenBestEffort();
    resizeCanvas();
    resetCore();
    state.screen = "play";
    hideOverlay();
  }

  function restart() {
    if (state.screen === "play") {
      start();
      return;
    }
    start();
  }

  function togglePause() {
    if (state.screen !== "play") return;
    state.paused = !state.paused;
  }

  function toggleControlMode() {
    if (state.screen !== "play") return;
    state.controlMode = state.controlMode === "wasd" ? "mouse" : "wasd";
  }

  function endGame(win, reason) {
    state.screen = "over";
    state.win = win;
    state.endReason = reason;

    const title = win ? "勝利！主譽大香腸達成！" : "失敗…主譽大香腸沒了";
    const color = win ? "#33d17a" : "#ff4d6d";
    const desc = `
      <span style="color:${color}; font-weight:800;">${reason}</span><br/>
      成績：<b>${state.score}</b> 分（吃到 ${state.eaten} 根香腸）<br/>
      最高分：<b>${state.bestScore}</b> 分<br/>
      按 <b>R</b> 或點按按鈕重新開始
    `;

    showOverlay("over", {
      title,
      desc,
      primaryText: "重新開始",
    });
  }

  function placeAwayFromPlayer(r) {
    const W = state.viewW, H = state.viewH;
    for (let i = 0; i < 80; i++) {
      const x = rand(30, W - 30);
      const y = rand(30, H - 30);
      const ok = !circleHit(x, y, r + 10, state.player.x, state.player.y, state.player.r + 80);
      if (!ok) continue;

      let overlaps = false;
      for (const s of state.sausages) {
        if (circleHit(x, y, r + 8, s.x, s.y, s.r + 8)) {
          overlaps = true;
          break;
        }
      }
      if (overlaps) continue;
      for (const e of state.enemies) {
        if (circleHit(x, y, r + 10, e.x, e.y, e.r + 10)) {
          overlaps = true;
          break;
        }
      }
      if (overlaps) continue;

      return { x, y };
    }
    return { x: rand(30, W - 30), y: rand(30, H - 30) };
  }

  function spawnSausage() {
    const r = rand(10, 14);
    const p = placeAwayFromPlayer(r);
    state.sausages.push({ x: p.x, y: p.y, r, spin: rand(-2.2, 2.2) });
  }

  function spawnEnemy() {
    const W = state.viewW, H = state.viewH;
    const r = rand(14, 18);
    const edge = randInt(0, 3);
    let x = 0, y = 0;
    if (edge === 0) { x = -20; y = rand(20, H - 20); }
    if (edge === 1) { x = W + 20; y = rand(20, H - 20); }
    if (edge === 2) { x = rand(20, W - 20); y = -20; }
    if (edge === 3) { x = rand(20, W - 20); y = H + 20; }

    // 指數難度 + 暴漲會反映在 state.surge
    const base = (110 + Math.sqrt(state.difficulty) * 26 + state.difficulty * 6) * state.surge;
    const ang = Math.atan2(state.player.y - y, state.player.x - x);
    const vx = Math.cos(ang) * base;
    const vy = Math.sin(ang) * base;
    state.enemies.push({ x, y, r, vx, vy, base });
  }

  function updateUI() {
    ui.score.textContent = String(state.score);
    ui.sausages.textContent = String(state.eaten);
    ui.time.textContent = toSafeNumber(state.timeElapsed, 0).toFixed(1);
    ui.difficulty.textContent = String(state.difficulty);
  }

  function updateDifficulty(dt) {
    // 改為「指數成長 + 暴漲」：時間越久，難度會非常快地上去
    state.elapsed = state.timeElapsed;

    // 指數曲線：12 秒約 3~4、24 秒約 13、36 秒約 40（符合暴漲感）
    const expPart = (Math.exp(state.elapsed / 12) - 1) * 2.0;
    const next = 1 + Math.floor(expPart);
    state.difficulty = clamp(next, 1, 999);

    // 幾個節點「暴漲」：額外倍數（速度/生成/追蹤性一起爆）
    let surge = 1;
    if (state.elapsed >= 18) surge *= 1.35;
    if (state.elapsed >= 32) surge *= 1.65;
    if (state.elapsed >= 45) surge *= 2.10;
    if (state.eaten >= 6) surge *= 1.20;
    state.surge = surge;
  }

  function updatePlayer(dt) {
    const W = state.viewW, H = state.viewH;
    // 玩家也會稍微變快，但遠小於敵人成長，避免後期變成完全沒機會
    const baseSpeed = state.player.speed * (1 + Math.log1p(state.difficulty) * 0.03);
    const wantSprint = !!keys.get("shift");

    let ix = 0, iy = 0;
    if (state.controlMode === "wasd") {
      const k = (c) => !!keys.get(c);
      if (k("a")) ix -= 1;
      if (k("d")) ix += 1;
      if (k("w")) iy -= 1;
      if (k("s")) iy += 1;
      const len = Math.hypot(ix, iy);
      if (len > 0) { ix /= len; iy /= len; }
    } else {
      // 滑鼠模式：朝游標移動，靠近時減速，避免抖動
      if (state.mouse.has) {
        const dx = state.mouse.x - state.player.x;
        const dy = state.mouse.y - state.player.y;
        const dist = Math.hypot(dx, dy);
        if (dist > 1) {
          const dirx = dx / dist;
          const diry = dy / dist;
          const slow = clamp(dist / 140, 0, 1);
          ix = dirx * slow;
          iy = diry * slow;
        }
      }
    }

    const moving = Math.hypot(ix, iy) > 0.001;
    const canSprint = state.stamina > 0.001;
    state.sprinting = moving && wantSprint && canSprint;

    if (state.sprinting) {
      state.stamina = clamp(state.stamina - state.sprintDrainPerSec * dt, 0, state.staminaMax);
      if (state.stamina <= 0) state.sprinting = false;
    } else {
      state.stamina = clamp(state.stamina + state.staminaRegenPerSec * dt, 0, state.staminaMax);
    }

    const speed = baseSpeed * (state.sprinting ? state.sprintMultiplier : 1);

    if (Math.hypot(ix, iy) > 0.001) {
      state.aim.x = ix;
      state.aim.y = iy;
    }

    state.player.x = clamp(state.player.x + ix * speed * dt, state.player.r + 8, W - state.player.r - 8);
    state.player.y = clamp(state.player.y + iy * speed * dt, state.player.r + 8, H - state.player.r - 8);
  }

  function updateSpawns(dt) {
    // 香腸：永遠保持場上有 1~2 根
    state.spawnSausageCooldown -= dt;
    const desired = state.difficulty >= 6 ? 2 : 1;
    if (state.sausages.length < desired && state.spawnSausageCooldown <= 0) {
      spawnSausage();
      state.spawnSausageCooldown = 0.15;
    }

    // 辣椒鬼：難度越高生成越快，且上限越高
    state.spawnEnemyCooldown -= dt;
    const enemyCap = clamp(1 + Math.floor(Math.pow(state.difficulty, 0.55) * 1.2 * state.surge), 1, 60);
    const interval = clamp(1.9 / (1 + Math.pow(state.difficulty, 0.35) * 0.55 * state.surge), 0.12, 2.2);
    if (state.enemies.length < enemyCap && state.spawnEnemyCooldown <= 0) {
      spawnEnemy();
      state.spawnEnemyCooldown = interval;
    }
  }

  function updateEnemies(dt) {
    const W = state.viewW, H = state.viewH;
    for (const e of state.enemies) {
      // 追蹤玩家：每幀稍微調整方向，難度越高越黏
      const follow = clamp(0.7 + Math.log1p(state.difficulty) * 0.18 * state.surge, 0.7, 7.5);
      const ang = Math.atan2(state.player.y - e.y, state.player.x - e.x);
      const tx = Math.cos(ang) * e.base;
      const ty = Math.sin(ang) * e.base;
      e.vx = e.vx * (1 - follow * dt) + tx * (follow * dt);
      e.vy = e.vy * (1 - follow * dt) + ty * (follow * dt);

      e.x += e.vx * dt;
      e.y += e.vy * dt;

      // 邊界彈回（避免永遠飛走）
      if (e.x < e.r) { e.x = e.r; e.vx *= -0.85; }
      if (e.x > W - e.r) { e.x = W - e.r; e.vx *= -0.85; }
      if (e.y < e.r) { e.y = e.r; e.vy *= -0.85; }
      if (e.y > H - e.r) { e.y = H - e.r; e.vy *= -0.85; }
    }
  }

  function handleCollisions() {
    // 吃香腸
    for (let i = state.sausages.length - 1; i >= 0; i--) {
      const s = state.sausages[i];
      if (circleHit(state.player.x, state.player.y, state.player.r, s.x, s.y, s.r)) {
        state.sausages.splice(i, 1);
        state.eaten += 1;
        state.score = state.eaten * 10;
        if (state.score > state.bestScore) {
          state.bestScore = state.score;
          saveBestScore(state.bestScore);
        }

      }
    }

    // 被敵人撞到
    for (const e of state.enemies) {
      if (circleHit(state.player.x, state.player.y, state.player.r, e.x, e.y, e.r)) {
        endGame(false, "你被辣椒鬼撞到了！");
        return;
      }
    }
  }

  function update(dt) {
    if (state.paused) return;
    state.timeElapsed += dt;

    updateDifficulty(dt);
    updatePlayer(dt);
    updateSpawns(dt);
    updateEnemies(dt);
    handleCollisions();
    updateUI();
  }

  function drawBackground() {
    const W = state.viewW, H = state.viewH;
    ctx.clearRect(0, 0, W, H);

    // 格線
    ctx.save();
    ctx.globalAlpha = 0.18;
    ctx.strokeStyle = "rgba(255,255,255,0.10)";
    ctx.lineWidth = 1;
    const step = 36;
    for (let x = 0; x <= W; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
      ctx.stroke();
    }
    for (let y = 0; y <= H; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }
    ctx.restore();

    // 邊界光暈
    ctx.save();
    ctx.strokeStyle = "rgba(124,92,255,0.28)";
    ctx.lineWidth = 3;
    ctx.strokeRect(10, 10, W - 20, H - 20);
    ctx.restore();
  }

  function drawPlayer() {
    const p = state.player;

    // 外光
    ctx.save();
    const g = ctx.createRadialGradient(p.x, p.y, 6, p.x, p.y, p.r * 2.2);
    g.addColorStop(0, "rgba(124,92,255,0.35)");
    g.addColorStop(1, "rgba(124,92,255,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r * 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 身體
    ctx.save();
    ctx.fillStyle = "rgba(232,238,252,0.92)";
    ctx.strokeStyle = "rgba(32,211,255,0.75)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // 眼睛（方向感）
    let dx = state.aim.x;
    let dy = state.aim.y;
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;
    const ex = p.x + dx * 6;
    const ey = p.y + dy * 6;
    ctx.save();
    ctx.fillStyle = "rgba(10,14,26,.9)";
    ctx.beginPath();
    ctx.arc(ex, ey, 2.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 頭頂體力條（Shift 加速會消耗，空了不能衝刺）
    const barW = 54;
    const barH = 7;
    const bx = p.x - barW / 2;
    const by = p.y - p.r - 16;
    const ratio = clamp(state.stamina / state.staminaMax, 0, 1);

    ctx.save();
    ctx.fillStyle = "rgba(10,14,26,.72)";
    roundRect(ctx, bx - 1, by - 1, barW + 2, barH + 2, 5);
    ctx.fill();

    ctx.fillStyle = "rgba(255,255,255,.18)";
    roundRect(ctx, bx, by, barW, barH, 4);
    ctx.fill();

    const grad = ctx.createLinearGradient(bx, by, bx + barW, by);
    grad.addColorStop(0, ratio > 0.22 ? "rgba(51,209,122,.95)" : "rgba(255,153,0,.95)");
    grad.addColorStop(1, ratio > 0.22 ? "rgba(32,211,255,.95)" : "rgba(255,77,109,.95)");
    ctx.fillStyle = grad;
    roundRect(ctx, bx, by, Math.max(0, barW * ratio), barH, 4);
    ctx.fill();

    if (state.sprinting) {
      ctx.strokeStyle = "rgba(255,255,255,.42)";
      ctx.lineWidth = 1;
      roundRect(ctx, bx - 2, by - 2, barW + 4, barH + 4, 6);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawSausages(t) {
    for (const s of state.sausages) {
      const wobble = Math.sin(t * 2 + s.spin) * 2.5;
      const rot = Math.sin(t * 1.7 + s.spin) * 0.35;
      ctx.save();
      ctx.translate(s.x, s.y + wobble);
      ctx.rotate(rot);

      // 香腸本體
      const w = s.r * 2.8;
      const h = s.r * 1.5;
      const r = Math.min(h / 2, 12);
      const x = -w / 2;
      const y = -h / 2;

      const grad = ctx.createLinearGradient(x, y, x + w, y + h);
      grad.addColorStop(0, "rgba(255,180,120,0.95)");
      grad.addColorStop(0.55, "rgba(255,120,120,0.95)");
      grad.addColorStop(1, "rgba(255,92,130,0.95)");

      ctx.fillStyle = grad;
      ctx.strokeStyle = "rgba(0,0,0,0.18)";
      ctx.lineWidth = 2;

      roundRect(ctx, x, y, w, h, r);
      ctx.fill();
      ctx.stroke();

      // 紋理
      ctx.globalAlpha = 0.25;
      ctx.strokeStyle = "rgba(255,255,255,0.65)";
      ctx.lineWidth = 1;
      for (let i = -2; i <= 2; i++) {
        ctx.beginPath();
        ctx.moveTo(x + 8, y + h * 0.5 + i * 3);
        ctx.lineTo(x + w - 8, y + h * 0.5 + i * 3);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  function roundRect(ctx2, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx2.beginPath();
    ctx2.moveTo(x + rr, y);
    ctx2.arcTo(x + w, y, x + w, y + h, rr);
    ctx2.arcTo(x + w, y + h, x, y + h, rr);
    ctx2.arcTo(x, y + h, x, y, rr);
    ctx2.arcTo(x, y, x + w, y, rr);
    ctx2.closePath();
  }

  function drawEnemies(t) {
    for (const e of state.enemies) {
      ctx.save();
      const pulse = 1 + Math.sin(t * 4 + e.x * 0.01) * 0.06;

      // 光暈
      const g = ctx.createRadialGradient(e.x, e.y, 6, e.x, e.y, e.r * 2.6);
      g.addColorStop(0, "rgba(255,77,109,0.28)");
      g.addColorStop(1, "rgba(255,77,109,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(e.x, e.y, e.r * 2.6, 0, Math.PI * 2);
      ctx.fill();

      // 身體（辣椒）
      ctx.translate(e.x, e.y);
      ctx.scale(pulse, pulse);
      ctx.fillStyle = "rgba(255,77,109,0.92)";
      ctx.strokeStyle = "rgba(0,0,0,0.22)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(0, 0, e.r * 1.05, e.r * 0.85, Math.sin(t + e.y * 0.01) * 0.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // 小葉子
      ctx.fillStyle = "rgba(51,209,122,0.92)";
      ctx.beginPath();
      ctx.ellipse(-e.r * 0.2, -e.r * 0.75, e.r * 0.35, e.r * 0.22, -0.5, 0, Math.PI * 2);
      ctx.fill();

      // 眼睛
      ctx.fillStyle = "rgba(10,14,26,.92)";
      ctx.beginPath();
      ctx.arc(-e.r * 0.25, -e.r * 0.05, 2.4, 0, Math.PI * 2);
      ctx.arc(e.r * 0.20, -e.r * 0.05, 2.4, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }
  }

  function drawTopHint() {
    const W = state.viewW, H = state.viewH;
    if (state.screen !== "play") return;
    if (!state.paused) return;

    ctx.save();
    ctx.fillStyle = "rgba(10,14,26,.55)";
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "rgba(232,238,252,.95)";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "800 42px ui-sans-serif, system-ui";
    ctx.fillText("暫停中", W / 2, H / 2 - 24);
    ctx.font = "600 16px ui-sans-serif, system-ui";
    ctx.fillStyle = "rgba(232,238,252,.8)";
    ctx.fillText("按 P 繼續，按 R 重新開始", W / 2, H / 2 + 22);
    ctx.restore();
  }

  function drawStartOrOverWatermark() {
    const W = state.viewW, H = state.viewH;
    if (state.screen === "play") return;
    ctx.save();
    ctx.fillStyle = "rgba(232,238,252,.08)";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "900 72px ui-sans-serif, system-ui";
    ctx.fillText("主譽大香腸", W / 2, H / 2 - 10);
    ctx.font = "700 18px ui-sans-serif, system-ui";
    ctx.fillStyle = "rgba(232,238,252,.15)";
    ctx.fillText("按 Enter 或空白鍵開始", W / 2, H / 2 + 56);
    ctx.restore();
  }

  function render(ts) {
    const t = ts / 1000;
    drawBackground();

    drawSausages(t);
    drawEnemies(t);
    drawPlayer();
    drawTopHint();
    drawStartOrOverWatermark();
  }

  function tick(ts) {
    if (!state.lastTs) state.lastTs = ts;
    const dt = clamp((ts - state.lastTs) / 1000, 0, 0.033);
    state.lastTs = ts;

    if (state.screen === "play") update(dt);
    render(ts);
    requestAnimationFrame(tick);
  }

  // 初始開始畫面
  resizeCanvas();
  updateUI();
  showOverlay("start", {
    title: "主譽大香腸",
    desc: `
      目標：香腸無限（每根 +10 分，分數無上限）。<br/>
      失敗：被<b>辣椒鬼</b>撞到。<br/>
      最高分會自動保存：<b>${state.bestScore}</b> 分。<br/>
      操作：<b>WASD</b> 或<b>滑鼠</b>移動（按 <b>O</b> 切換）、按住 <b>Shift</b> 衝刺（消耗體力）、<b>P</b> 暫停、<b>R</b> 重新開始。<br/>
      <span style="opacity:.9">難度會指數暴漲：辣椒鬼會暴增、暴快。</span>
    `,
    primaryText: "開始遊戲",
  });

  requestAnimationFrame(tick);
})();

