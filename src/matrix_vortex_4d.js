// 4D Cyber-Matrix Digital Rain + Living Tesseract Vortex Entity Renderer
// Renders a 60fps 4D hypercube (XW/YW/ZW rotation projected 4D->3D->2D), swirling data-vortex
// particles, and parallax Matrix code rain inside the Team Command Arena.
// Automatically cleans up its animation loop when the canvas leaves the DOM.

const GLYPHS = ['0', '1', 'Σ', 'Δ', 'π', '√9', 'Ω', 'λ', '1x1', '8/8', 'EV+', 'α', 'φ', '01', '72'];

// 16 vertices of a 4D Tesseract: (±1, ±1, ±1, ±1)
const TESSERACT_VERTS = [];
for (let i = 0; i < 16; i++) {
  TESSERACT_VERTS.push([
    (i & 1) ? 1 : -1,
    (i & 2) ? 1 : -1,
    (i & 4) ? 1 : -1,
    (i & 8) ? 1 : -1,
  ]);
}
// 32 edges connecting vertices that differ in exactly 1 bit
const TESSERACT_EDGES = [];
for (let i = 0; i < 16; i++) {
  for (let bit = 0; bit < 4; bit++) {
    const j = i ^ (1 << bit);
    if (j > i) TESSERACT_EDGES.push([i, j]);
  }
}

export function attachMatrix4DVortexCanvas(stageEl) {
  if (!stageEl) return null;
  const canvas = document.createElement('canvas');
  canvas.className = 'matrix-4d-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  stageEl.prepend(canvas);

  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  let width = 0;
  let height = 0;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);
  let columns = [];
  let vortexParticles = [];
  let rafId = null;
  let t = 0;

  const initParticles = () => {
    const colCount = Math.max(18, Math.floor(width / 26));
    columns = Array.from({ length: colCount }, (_, i) => ({
      x: (i + 0.5) * (width / colCount),
      y: Math.random() * height,
      speed: 0.45 + Math.random() * 1.15,
      glyph: GLYPHS[Math.floor(Math.random() * GLYPHS.length)],
      alpha: 0.08 + Math.random() * 0.16,
      cyan: Math.random() < 0.25,
    }));

    vortexParticles = Array.from({ length: 68 }, () => ({
      angle: Math.random() * Math.PI * 2,
      radius: 18 + Math.random() * Math.min(width, height) * 0.24,
      speed: 0.012 + Math.random() * 0.024,
      zPhase: Math.random() * Math.PI * 2,
      size: 1.1 + Math.random() * 2.1,
      hue: Math.random() < 0.68 ? '#00ff9d' : (Math.random() < 0.6 ? '#00e5ff' : '#a855f7'),
    }));
  };

  const resize = () => {
    const rect = stageEl.getBoundingClientRect();
    width = Math.max(300, Math.floor(rect.width));
    height = Math.max(320, Math.floor(rect.height));
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    initParticles();
  };

  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
  if (ro) ro.observe(stageEl);
  resize();

  const project4D = (v, cx, cy, scale, aXW, aYW, aZW) => {
    let [x, y, z, w] = v;
    // Rotate XW
    const cxw = Math.cos(aXW), sxw = Math.sin(aXW);
    [x, w] = [x * cxw - w * sxw, x * sxw + w * cxw];
    // Rotate YW
    const cyw = Math.cos(aYW), syw = Math.sin(aYW);
    [y, w] = [y * cyw - w * syw, y * syw + w * cyw];
    // Rotate ZW
    const czw = Math.cos(aZW), szw = Math.sin(aZW);
    [z, w] = [z * czw - w * szw, z * szw + w * czw];
    // 4D -> 3D perspective
    const wDist = 2.8;
    const p4 = 1 / (wDist - w);
    const x3 = x * p4;
    const y3 = y * p4;
    const z3 = z * p4;
    // 3D -> 2D perspective
    const zDist = 2.6;
    const p3 = 1 / (zDist - z3);
    return {
      x: cx + x3 * p3 * scale,
      y: cy + y3 * p3 * scale,
      depth: p4 * p3,
    };
  };

  const frame = () => {
    if (!canvas.isConnected) {
      if (ro) ro.disconnect();
      return;
    }
    t += 0.014;

    // Deep obsidian-emerald cyber trail fade
    ctx.fillStyle = 'rgba(3, 10, 14, 0.24)';
    ctx.fillRect(0, 0, width, height);

    // 1) Matrix Digital Rain
    ctx.font = '600 11px "IBM Plex Mono", monospace';
    for (const col of columns) {
      col.y += col.speed;
      if (col.y > height + 20) {
        col.y = -14;
        col.glyph = GLYPHS[Math.floor(Math.random() * GLYPHS.length)];
      } else if (Math.random() < 0.015) {
        col.glyph = GLYPHS[Math.floor(Math.random() * GLYPHS.length)];
      }
      ctx.fillStyle = col.cyan
        ? `rgba(0, 229, 255, ${col.alpha})`
        : `rgba(0, 255, 157, ${col.alpha})`;
      ctx.fillText(col.glyph, col.x, col.y);
    }

    // Center of the Living 4D Data Vortex Entity
    const cx = width * 0.5;
    const cy = height * 0.53;
    const baseR = Math.min(width, height) * 0.22;

    // 2) Living Radial Energy Halo & Pulse Waves
    const pulse = 0.88 + 0.12 * Math.sin(t * 2.4);
    const halo = ctx.createRadialGradient(cx, cy, 4, cx, cy, baseR * 1.45 * pulse);
    halo.addColorStop(0, 'rgba(0, 255, 157, 0.26)');
    halo.addColorStop(0.35, 'rgba(0, 229, 255, 0.12)');
    halo.addColorStop(0.7, 'rgba(139, 92, 246, 0.06)');
    halo.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, baseR * 1.45 * pulse, 0, Math.PI * 2);
    ctx.fill();

    // Expanding sonar/data resonance ring
    const wavePhase = (t * 0.45) % 1;
    ctx.strokeStyle = `rgba(0, 255, 157, ${(1 - wavePhase) * 0.28})`;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.ellipse(cx, cy, baseR * (0.4 + wavePhase * 1.35), baseR * (0.24 + wavePhase * 0.8), 0, 0, Math.PI * 2);
    ctx.stroke();

    // 3) Swirling Data-Vortex Particles (Elliptical 3D/4D Spiral)
    for (const p of vortexParticles) {
      p.angle += p.speed;
      const spiralBreath = 0.82 + 0.18 * Math.sin(t * 1.8 + p.zPhase);
      const rx = p.radius * spiralBreath;
      const ry = p.radius * 0.52 * spiralBreath;
      const px = cx + Math.cos(p.angle) * rx;
      const py = cy + Math.sin(p.angle) * ry + Math.sin(p.angle * 2 + t) * 7;
      ctx.fillStyle = p.hue;
      ctx.globalAlpha = 0.35 + 0.45 * ((Math.sin(p.angle) + 1) * 0.5);
      ctx.beginPath();
      ctx.arc(px, py, p.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // 4) Rotating 4D Tesseract (Hypercube) Living Core
    const tScale = Math.min(width, height) * 0.36;
    const projected = TESSERACT_VERTS.map((v) =>
      project4D(v, cx, cy, tScale, t * 0.85, t * 0.62, t * 0.47)
    );

    ctx.lineWidth = 1.15;
    for (const [i, j] of TESSERACT_EDGES) {
      const a = projected[i];
      const b = projected[j];
      const avgD = (a.depth + b.depth) * 0.5;
      const alpha = Math.min(0.85, Math.max(0.16, avgD * 2.2));
      ctx.strokeStyle = (i & 8) !== (j & 8)
        ? `rgba(0, 229, 255, ${alpha})`
        : `rgba(0, 255, 157, ${alpha})`;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }

    for (const pt of projected) {
      ctx.fillStyle = '#d1fae5';
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 1.9, 0, Math.PI * 2);
      ctx.fill();
    }

    rafId = requestAnimationFrame(frame);
  };

  rafId = requestAnimationFrame(frame);
  return canvas;
}
