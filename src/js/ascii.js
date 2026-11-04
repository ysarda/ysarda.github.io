/*
 * ASCII field.
 *
 * A viewport-sized canvas of monospace glyphs sits behind the cards. Brightness
 * at each cell picks a character from RAMP, so the glow under the cursor and the
 * black hole below are just brightness maps. Nothing is drawn away from the
 * cursor; the particles.js layer provides the ambient motion.
 *
 * Press and hold anywhere (not on a link or control) to open a black hole at
 * the cursor: a void with a spiralling accretion ring that drags the
 * particles in. Releasing sends out a shockwave.
 */
document.addEventListener("DOMContentLoaded", function () {
  /* nothing here is worth showing without motion */
  if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) { return; }

  var RAMP = " .:-=+*#%@";
  var CELL_W = 12;
  var CELL_H = 20;
  var HOLD_DELAY = 220;      /* ms before a press becomes a black hole */
  var ALPHAS = [];
  for (var i = 0; i < 12; i++) { ALPHAS.push("rgba(255,255,255," + (0.04 + i * 0.04).toFixed(3) + ")"); }

  var canvas = document.createElement("canvas");
  canvas.id = "ascii-field";
  canvas.setAttribute("aria-hidden", "true");
  document.body.insertBefore(canvas, document.body.firstChild);
  var ctx = canvas.getContext("2d");

  var width = 0, height = 0, cols = 0, rows = 0, dpr = 1;
  function resize() {
    dpr = window.devicePixelRatio || 1;
    width = window.innerWidth;
    height = window.innerHeight;
    cols = Math.ceil(width / CELL_W);
    rows = Math.ceil(height / CELL_H);
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = "14px Menlo, Consolas, 'Courier New', monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
  }
  resize();
  window.addEventListener("resize", resize);

  var mouse = { x: -9999, y: -9999, on: false };
  var hole = { strength: 0, target: 0, active: false };
  var wave = { r: 0, life: 0 };
  var holdTimer = null;

  function interactive(el) {
    return !!(el && el.closest && el.closest("a, button, input, textarea, select, label, [role=tab]"));
  }

  window.addEventListener("pointermove", function (e) {
    mouse.x = e.clientX; mouse.y = e.clientY; mouse.on = true;
  }, { passive: true });
  document.documentElement.addEventListener("mouseleave", function () { mouse.on = false; });

  window.addEventListener("pointerdown", function (e) {
    if (e.button !== 0 || interactive(e.target)) { return; }
    mouse.x = e.clientX; mouse.y = e.clientY; mouse.on = true;
    window.clearTimeout(holdTimer);
    holdTimer = window.setTimeout(function () {
      hole.active = true;
      hole.target = 1;
      document.body.classList.add("black-hole");
      if (window.getSelection) { window.getSelection().removeAllRanges(); }
    }, HOLD_DELAY);
  });

  function release() {
    window.clearTimeout(holdTimer);
    if (!hole.active) { return; }
    hole.active = false;
    hole.target = 0;
    document.body.classList.remove("black-hole");
    wave.r = 0;
    wave.life = hole.strength;
    /* the release ends in a click; don't let it also spawn particles */
    window.addEventListener("click", function swallow(ev) {
      ev.stopImmediatePropagation();
      ev.preventDefault();
    }, { capture: true, once: true });
  }
  window.addEventListener("pointerup", release);
  window.addEventListener("pointercancel", release);
  window.addEventListener("blur", release);

  /* Drag the particles.js particles toward the hole; those that reach the
     horizon are respawned somewhere else on the page. */
  function pullParticles(dt) {
    var layer = window.pageParticles;
    if (!layer || !layer.particles) { return; }
    var ratio = layer.canvas.pxratio || 1;
    var cx = mouse.x * ratio;
    var cy = (mouse.y + window.scrollY) * ratio;
    var horizon = 18 * hole.strength * ratio;
    var s = hole.strength;
    var arr = layer.particles.array;
    for (var i = 0; i < arr.length; i++) {
      var p = arr[i];
      var dx = cx - p.x, dy = cy - p.y;
      var d = Math.sqrt(dx * dx + dy * dy) || 1;
      if (d > 700 * ratio) { continue; }
      if (d < horizon) {
        p.x = Math.random() * layer.canvas.w;
        p.y = Math.random() * layer.canvas.h;
        continue;
      }
      var speed = s * (80 + 70000 / (d / ratio + 60)) * ratio * dt;
      p.x += (dx / d) * speed - (dy / d) * speed * 0.7;
      p.y += (dy / d) * speed + (dx / d) * speed * 0.7;
    }
  }

  var last = performance.now();
  function frame(now) {
    var dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    var t = now / 1000;

    hole.strength += (hole.target - hole.strength) * Math.min(1, dt * (hole.target ? 2.2 : 7));
    if (hole.strength < 0.01 && !hole.target) { hole.strength = 0; }
    if (wave.life > 0) {
      wave.r += 950 * dt;
      wave.life -= dt * 0.9;
    }
    if (hole.strength > 0) { pullParticles(dt); }

    ctx.clearRect(0, 0, width, height);
    var s = hole.strength;
    if (!mouse.on && !s && wave.life <= 0) {
      if (!document.hidden) { window.requestAnimationFrame(frame); }
      return;
    }
    var horizon = 18 * s;
    var lastAlpha = -1;

    for (var cy = 0; cy < rows; cy++) {
      var py = cy * CELL_H + CELL_H / 2;
      for (var cx = 0; cx < cols; cx++) {
        var px = cx * CELL_W + CELL_W / 2;
        var dx = px - mouse.x, dy = py - mouse.y;
        var d = Math.sqrt(dx * dx + dy * dy);
        var b = 0;

        if (mouse.on && !s && d < 130) {
          b = (1 - d / 130) * 0.4;
        }

        if (s > 0.02) {
          if (d < horizon) {
            continue;                                 /* the void */
          } else if (d < horizon * 3.2 + 10) {
            var ang = Math.atan2(dy, dx);
            var ring = 1 - (d - horizon) / (horizon * 2.2 + 10);
            var arms = 0.55 + 0.45 * Math.sin(ang * 2 - d * 0.12 + t * 7);
            b = Math.max(b, Math.min(1, ring * arms * 1.4) * Math.min(1, s * 1.5));
          }
        }

        if (wave.life > 0) {
          var off = Math.abs(d - wave.r);
          if (off < 45) {
            b = Math.max(b, (1 - off / 45) * Math.min(1, wave.life) * 0.9);
          }
        }

        var idx = Math.floor(Math.min(1, b) * (RAMP.length - 1));
        if (idx < 1) { continue; }
        var ai = Math.min(ALPHAS.length - 1, Math.floor(b * ALPHAS.length));
        if (ai !== lastAlpha) { ctx.fillStyle = ALPHAS[ai]; lastAlpha = ai; }
        ctx.fillText(RAMP.charAt(idx), px, py);
      }
    }

    if (!document.hidden) { window.requestAnimationFrame(frame); }
  }

  document.addEventListener("visibilitychange", function () {
    if (!document.hidden) { last = performance.now(); window.requestAnimationFrame(frame); }
  });

  window.requestAnimationFrame(frame);
}, false);
