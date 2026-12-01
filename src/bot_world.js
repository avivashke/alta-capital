// Bot World — a cyber-space 3D command deck for the trading bots.
// A dependency-free canvas 3D engine: perspective camera you can orbit, neon rooms,
// 3D robot avatars that walk to the room that matches their task/status, a living
// "thinking brain" core, and an inspector panel that explains what each brain thinks.

import { h, pct } from './ui.js';
import { decideBot } from './bot_lifecycle.js';

const TAU = Math.PI * 2;

const ROOMS = [
  { id: 'champions', he: 'היכל האלופים', en: 'CHAMPIONS HALL', x: -6.4, z: 3.1, w: 8.2, d: 4.8, color: '#facc15' },
  { id: 'trade', he: 'זירת מסחר חיה', en: 'LIVE TRADING DECK', x: -6.4, z: -3.1, w: 8.2, d: 4.8, color: '#22d3ee' },
  { id: 'lab', he: 'מעבדת אופטימיזציה', en: 'OPTIMIZATION LAB', x: 6.4, z: -3.1, w: 8.2, d: 4.8, color: '#a78bfa' },
  { id: 'archive', he: 'ארכיון קריוגני', en: 'CRYO ARCHIVE', x: 6.4, z: 3.1, w: 8.2, d: 4.8, color: '#64748b' },
];

const ROOM_BY_ID = Object.fromEntries(ROOMS.map((r) => [r.id, r]));

// The map is a static snapshot: each agent is drawn once on its workstation
// slot, the camera is fixed, and only clicking a bot changes anything.

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

function roomForBot(desk, decision) {
  if (desk.status === 'retired') return 'archive';
  if (desk.status === 'live') return 'trade';
  return 'lab';
}

// The hall of champions hosts only the strongest live desks; the rest keep trading.
function assignChampions(bots) {
  const live = bots
    .filter((b) => b.status === 'live')
    .sort((a, b) => (b.decision?.score ?? 0) - (a.decision?.score ?? 0));
  for (const bot of live.slice(0, Math.min(3, live.length))) {
    if ((bot.decision?.score ?? 0) >= 62) {
      bot.room = 'champions';
      bot.task = 'ALLOCATE · הקצאה מוגדלת';
    }
  }
}

function taskForBot(desk, decision) {
  if (desk.status === 'retired') return 'CRYO · ארכיון';
  if (decision?.score >= 62 && desk.status === 'live') return 'ALLOCATE · הגדלת הקצאה';
  if (desk.status === 'live') return `TRADE · ${desk.tf || 'live'}`;
  if (desk.status === 'dry-run') return 'BACKTEST · כוונון פרמטרים';
  return 'OBSERVE · ניטור';
}

function statusColor(desk) {
  if (desk.status === 'retired') return '#64748b';
  if (desk.status === 'live') return '#22d3ee';
  return '#a78bfa';
}

function slotsFor(room, count) {
  const slots = [];
  const cols = Math.max(1, Math.ceil(Math.sqrt(count * 1.6)));
  const rows = Math.max(1, Math.ceil(count / cols));
  for (let i = 0; i < count; i++) {
    const c = i % cols;
    const r = Math.floor(i / cols);
    const px = room.x + ((c + 0.5) / cols - 0.5) * (room.w - 1.8);
    const pz = room.z + ((r + 0.5) / rows - 0.5) * (room.d - 1.6);
    slots.push({ x: px, z: pz });
  }
  return slots;
}

/**
 * Mounts the world card. Returns the card element; the render loop self-terminates
 * when the canvas leaves the document (view change / rerender).
 */
export function renderBotWorld(state, ui) {
  const desks = Array.isArray(state.desks) ? state.desks : [];
  const bots = desks.map((desk) => {
    let decision = null;
    try { decision = decideBot(desk); } catch { decision = null; }
    return {
      id: desk.id,
      label: desk.label || desk.short || desk.id,
      short: desk.short || desk.label || desk.id,
      symbol: desk.symbol,
      tf: desk.tf,
      status: desk.status,
      decision,
      aiReason: desk.lifecycle?.ai?.reason || null,
      room: roomForBot(desk, decision),
      task: taskForBot(desk, decision),
      color: statusColor(desk),
      x: 0,
      z: 0,
    };
  });

  assignChampions(bots);

  // Assign slots per room and give each bot a starting point at the nexus.
  const byRoom = {};
  for (const b of bots) (byRoom[b.room] = byRoom[b.room] || []).push(b);
  for (const [roomId, list] of Object.entries(byRoom)) {
    const room = ROOM_BY_ID[roomId];
    const slots = slotsFor(room, list.length);
    list.forEach((bot, i) => {
      bot.tx = slots[i].x;
      bot.tz = slots[i].z;
      // static map: every bot stands exactly on its workstation slot
      bot.x = bot.tx;
      bot.z = bot.tz;
      bot.walking = false;
      bot.walkPhase = Math.random() * TAU;
      bot.pulse = Math.random() * TAU;
    });
  }

  const reduceMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const cam = { yaw: -0.62, pitch: 0.6, dist: 25, auto: false, dragging: false, lastX: 0, lastY: 0 };

  const canvas = h('canvas', {
    role: 'img',
    'aria-label': 'מפה סטטית תלת־ממדית של הבוטים בעמדות העבודה שלהם בין חדרי המשימה',
    style: { width: '100%', height: '100%', display: 'block' },
  });

  const stage = h('div', {
    style: {
      position: 'relative', width: '100%', height: 'clamp(340px, 44vw, 520px)', minHeight: '320px',
      borderRadius: '12px', overflow: 'hidden',
      background: 'linear-gradient(180deg, #0a1424 0%, #050a14 100%)',
      border: '1px solid rgba(255, 255, 255, 0.08)',
      boxShadow: 'inset 0 0 60px rgba(0, 0, 0, 0.4)',
    },
  }, canvas);

  const roomLegend = h('div', { class: 'row wrap', style: { gap: '6px' } },
    ...ROOMS.map((r) => h('span', {
      class: 'tiny mono',
      style: {
        padding: '3px 8px', borderRadius: '999px',
        border: `1px solid ${r.color}55`, color: r.color,
        background: 'rgba(6, 12, 22, 0.8)', whiteSpace: 'nowrap',
      },
    }, `■ ${r.he} · ${byRoom[r.id]?.length || 0}`)),
  );

  const brainPanel = h('div', {
    style: {
      padding: '10px 12px', borderRadius: '12px', minHeight: '150px',
      background: 'linear-gradient(180deg, rgba(10, 18, 32, 0.95), rgba(5, 9, 16, 0.95))',
      border: '1px solid rgba(167, 139, 250, 0.28)',
    },
  });

  const thoughtLine = h('div', {
    class: 'tiny mono',
    style: { color: '#67e8f9', minHeight: '16px', letterSpacing: '0.3px' },
    text: '⟡ סורק את מרחב המשימה…',
  });

  const card = h('div', {
    class: 'card bot-world-card',
    'data-live-static': 'bot-world',
    style: {
      marginTop: '14px',
      borderColor: 'rgba(255, 255, 255, 0.08)',
      background: 'linear-gradient(180deg, rgba(10, 16, 26, 0.98), rgba(6, 10, 16, 0.98))',
    },
  },
    h('div', { class: 'card-head', style: { flexWrap: 'wrap', gap: '10px' } },
      h('div', { style: { minWidth: 0 } },
        h('div', { class: 'tiny', style: { color: '#94a3b8', letterSpacing: '1.6px', fontWeight: '700' }, text: 'ALTA · 3D SPACE' }),
        h('h2', { text: `מרחב תלת־ממדי · ${bots.length} סוכנים בין ${ROOMS.length} חדרי משימה` }),
        h('div', { class: 'card-sub', text: 'מפה סטטית תלת־ממדית: כל בוט עומד בעמדת העבודה שלו בחדר המתאים למשימה שלו. לחץ על בוט כדי לפתוח את המוח שלו.' }),
      ),
      h('div', { class: 'tiny mono', style: { color: '#94a3b8', border: '1px solid rgba(255, 255, 255, 0.12)', borderRadius: '6px', padding: '3px 8px', whiteSpace: 'nowrap', alignSelf: 'flex-start' }, text: '3D' }),
    ),

    stage,

    h('div', { class: 'grid', style: { gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '10px', marginTop: '10px' } },
      h('div', {},
        h('div', { class: 'tiny muted', style: { marginBottom: '6px' } }, 'חדרי המשימה בספינה'),
        roomLegend,
        thoughtLine,
      ),
      brainPanel,
    ),
  );

  // ---------- renderer ----------
  let W = 800;
  let H = 440;
  let dpr = Math.min(2, window.devicePixelRatio || 1);
  
  let selected = null;
  const stars = Array.from({ length: 36 }, () => ({ x: Math.random(), y: Math.random(), r: Math.random() * 1.1 + 0.2, tw: Math.random() * TAU }));
  const motes = Array.from({ length: 18 }, () => ({ x: (Math.random() - 0.5) * 22, z: (Math.random() - 0.5) * 15, y: Math.random() * 4, vy: 0.2 + Math.random() * 0.5, ph: Math.random() * TAU }));
  const ctx = canvas.getContext('2d');

  function resize() {
    const rect = stage.getBoundingClientRect();
    W = Math.max(320, Math.round(rect.width));
    H = Math.max(280, Math.round(rect.height));
    dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  let focal = 500;
  let panX = 0;
  let panY = 0;

  // Fits the four room pads into the canvas for any viewport, orientation and yaw.
  function fitWorld() {
    const raw = (x, z) => {
      const cy = Math.cos(cam.yaw);
      const sy = Math.sin(cam.yaw);
      const X = x * cy - z * sy;
      const Z = x * sy + z * cy;
      const cp = Math.cos(cam.pitch);
      const sp = Math.sin(cam.pitch);
      const Y2 = -Z * sp;
      const Z2 = Z * cp;
      const depth = Z2 + cam.dist;
      const s = focal / Math.max(2, depth);
      return { x: X * s, y: -Y2 * s };
    };
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const room of ROOMS) {
      for (const cx of [room.x - room.w / 2, room.x + room.w / 2]) {
        for (const cz of [room.z - room.d / 2, room.z + room.d / 2]) {
          const p = raw(cx, cz);
          minX = Math.min(minX, p.x);
          maxX = Math.max(maxX, p.x);
          minY = Math.min(minY, p.y);
          maxY = Math.max(maxY, p.y);
        }
      }
    }
    const spanX = Math.max(1, maxX - minX);
    const spanY = Math.max(1, maxY - minY);
    const k = clamp(Math.min((W * 0.97) / spanX, (H * 0.92) / spanY), 0.35, 3);
    focal *= k;
    panX = W / 2 - ((minX + maxX) / 2) * k;
    panY = H * 0.5 - ((minY + maxY) / 2) * k;
  }

  function project(x, y, z) {
    const cy = Math.cos(cam.yaw);
    const sy = Math.sin(cam.yaw);
    const X = x * cy - z * sy;
    const Z = x * sy + z * cy;
    const cp = Math.cos(cam.pitch);
    const sp = Math.sin(cam.pitch);
    const Y2 = y * cp - Z * sp;
    const Z2 = y * sp + Z * cp;
    const depth = Z2 + cam.dist;
    const s = focal / Math.max(2, depth);
    return { x: panX + X * s, y: panY - Y2 * s, s, depth };
  }

  const screenBots = [];

  function drawBackground(t) {
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#0a1424');
    g.addColorStop(0.5, '#050a14');
    g.addColorStop(1, '#020509');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    // subtle vignette
    const vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.2, W / 2, H / 2, Math.max(W, H) * 0.7);
    vg.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vg.addColorStop(1, 'rgba(0, 0, 0, 0.45)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);

    for (const st of stars) {
      const a = 0.18 + 0.32 * (0.5 + 0.5 * Math.sin(t * 1.4 + st.tw));
      ctx.fillStyle = `rgba(148, 226, 255, ${a * 0.5})`;
      ctx.beginPath();
      ctx.arc(st.x * W, st.y * H * 0.7, st.r, 0, TAU);
      ctx.fill();
    }

    // soft horizon glow
    const hg = ctx.createRadialGradient(W / 2, H * 0.58, 10, W / 2, H * 0.58, W * 0.6);
    hg.addColorStop(0, 'rgba(34, 211, 238, 0.06)');
    hg.addColorStop(1, 'rgba(34, 211, 238, 0)');
    ctx.fillStyle = hg;
    ctx.fillRect(0, 0, W, H);
  }

  function drawFloor(t) {
    const corners = [project(-11.5, 0, -7.6), project(11.5, 0, -7.6), project(11.5, 0, 7.6), project(-11.5, 0, 7.6)];
    ctx.beginPath();
    ctx.moveTo(corners[0].x, corners[0].y);
    for (let i = 1; i < 4; i++) ctx.lineTo(corners[i].x, corners[i].y);
    ctx.closePath();
    const fg = ctx.createLinearGradient(0, corners[0].y, 0, corners[3].y);
    fg.addColorStop(0, '#0e182a');
    fg.addColorStop(1, '#070d12');
    ctx.fillStyle = fg;
    ctx.fill();

    ctx.lineWidth = 1;
    for (let x = -11; x <= 11; x += 2) {
      const a = project(x, 0, -7.6);
      const b = project(x, 0, 7.6);
      ctx.strokeStyle = `rgba(34, 211, 238, ${x % 8 === 0 ? 0.12 : 0.04})`;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    for (let z = -7; z <= 7; z += 2) {
      const a = project(-11.5, 0, z);
      const b = project(11.5, 0, z);
      ctx.strokeStyle = `rgba(34, 211, 238, ${z % 8 === 0 ? 0.12 : 0.04})`;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }

    // soft scan beam over the floor
    if (reduceMotion) return;
    const beamZ = ((t * 0.55) % 12) - 6;
    const ba = project(-11.5, 0, beamZ);
    const bb = project(11.5, 0, beamZ);
    const lg = ctx.createLinearGradient(ba.x, ba.y, bb.x, bb.y);
    lg.addColorStop(0, 'rgba(34, 211, 238, 0)');
    lg.addColorStop(0.5, 'rgba(34, 211, 238, 0.12)');
    lg.addColorStop(1, 'rgba(34, 211, 238, 0)');
    ctx.strokeStyle = lg;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(ba.x, ba.y);
    ctx.lineTo(bb.x, bb.y);
    ctx.stroke();
  }

  function drawRoom(room, botsInRoom, t) {
    const x1 = room.x - room.w / 2;
    const x2 = room.x + room.w / 2;
    const z1 = room.z - room.d / 2;
    const z2 = room.z + room.d / 2;
    const p = [project(x1, 0, z1), project(x2, 0, z1), project(x2, 0, z2), project(x1, 0, z2)];

    ctx.beginPath();
    ctx.moveTo(p[0].x, p[0].y);
    for (let i = 1; i < 4; i++) ctx.lineTo(p[i].x, p[i].y);
    ctx.closePath();
    const g = ctx.createLinearGradient(p[0].x, p[0].y, p[2].x, p[2].y);
    g.addColorStop(0, `${room.color}14`);
    g.addColorStop(1, `${room.color}03`);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = `${room.color}55`;
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // corner beams
    for (const cx of [x1, x2]) {
      for (const cz of [z1, z2]) {
        const base = project(cx, 0, cz);
        const top = project(cx, 1.5, cz);
        const bg = ctx.createLinearGradient(base.x, base.y, top.x, top.y);
        bg.addColorStop(0, `${room.color}66`);
        bg.addColorStop(1, `${room.color}00`);
        ctx.strokeStyle = bg;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(base.x, base.y);
        ctx.lineTo(top.x, top.y);
        ctx.stroke();
        ctx.fillStyle = room.color;
        ctx.shadowColor = room.color;
        ctx.shadowBlur = 4;
        ctx.beginPath();
        ctx.arc(top.x, top.y, 1.8, 0, TAU);
        ctx.fill();
        ctx.shadowBlur = 0;
      }
    }

    // floating holo label
    // label above the far rooms, below the near rooms, so pads never cover it
    const labelBase = project(room.x, 2.6, room.z > 0 ? z2 - 0.15 : z1 + 0.15);
    const alpha = clamp(1.15 - labelBase.depth / 42, 0.3, 1);
    ctx.font = '700 11px "Segoe UI", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = `rgba(4, 9, 18, ${0.55 * alpha})`;
    ctx.shadowColor = room.color;
    ctx.shadowBlur = 10;
    ctx.fillText(`${room.he}`, labelBase.x, labelBase.y);
    ctx.shadowBlur = 0;
    ctx.font = '600 10px "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = `${room.color}${Math.round(alpha * 150).toString(16).padStart(3, '0')}`;
    ctx.fillText(`${room.en} · ${botsInRoom}`, labelBase.x, labelBase.y + 11);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }

  function drawBrainCore(t) {
    const base = project(0, 2.5, 0);
    const s = base.s;
    const pulse = 0.5 + 0.5 * Math.sin(t * 1.3);

    // subtle pedestal
    const ped = project(0, 0, 0);
    const rg = ctx.createRadialGradient(ped.x, ped.y, 2, ped.x, ped.y, s * 2.2);
    rg.addColorStop(0, 'rgba(167, 139, 250, 0.22)');
    rg.addColorStop(1, 'rgba(167, 139, 250, 0)');
    ctx.fillStyle = rg;
    ctx.beginPath();
    ctx.ellipse(ped.x, ped.y, s * 2.2, s * 0.82, 0, 0, TAU);
    ctx.fill();

    // single orbit ring
    const rr = s * (1.5 + pulse * 0.06);
    ctx.strokeStyle = 'rgba(167, 139, 250, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(base.x, base.y, rr, rr * 0.32, t * 0.4, 0, TAU);
    ctx.stroke();

    // core sphere - subtle
    const bg = ctx.createRadialGradient(base.x - s * 0.2, base.y - s * 0.25, s * 0.1, base.x, base.y, s * 0.8);
    bg.addColorStop(0, 'rgba(230, 232, 255, 0.7)');
    bg.addColorStop(0.4, 'rgba(167, 139, 250, 0.5)');
    bg.addColorStop(1, 'rgba(56, 24, 112, 0.6)');
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.arc(base.x, base.y, s * 0.8, 0, TAU);
    ctx.fill();

    // small sparks
    for (let i = 0; i < 4; i++) {
      const a = t * 0.7 + i * 1.57;
      const rrr = s * (0.85 + 0.15 * Math.sin(t + i));
      ctx.fillStyle = 'rgba(103, 232, 249, 0.6)';
      ctx.beginPath();
      ctx.arc(base.x + Math.cos(a) * rrr, base.y + Math.sin(a) * rrr * 0.5, 1.2, 0, TAU);
      ctx.fill();
    }

    ctx.textAlign = 'center';
    ctx.font = '700 10px "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = 'rgba(226, 246, 255, 0.7)';
    ctx.fillText('CORE AI', base.x, base.y + s * 1.15);
    ctx.textAlign = 'left';
  }

  function drawBot(bot, t) {
    const walking = !!bot.walking;
    const bob = walking ? Math.sin(bot.walkPhase * 2) * 0.035 : Math.sin(t * 0.9 + bot.pulse) * 0.012;
    const base = project(bot.x, bob, bot.z);
    const s = base.s;
    const hgt = s * 2.3;
    const wdt = s * 0.72;
    const x = base.x;
    const y = base.y;

    // subtle floor shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.3)';
    ctx.beginPath();
    ctx.ellipse(x, y + 2, wdt * 0.68, wdt * 0.24, 0, 0, TAU);
    ctx.fill();

    const glow = selected && selected.id === bot.id;
    if (glow) {
      const rg = ctx.createRadialGradient(x, y - hgt * 0.45, 2, x, y - hgt * 0.45, hgt * 0.9);
      rg.addColorStop(0, `${bot.color}44`);
      rg.addColorStop(1, `${bot.color}00`);
      ctx.fillStyle = rg;
      ctx.beginPath();
      ctx.arc(x, y - hgt * 0.45, hgt * 0.9, 0, TAU);
      ctx.fill();
    }

    const legSwing = walking ? Math.sin(bot.walkPhase * 2.6) * wdt * 0.28 : 0;
    // legs
    ctx.strokeStyle = 'rgba(255,255,255,0.2)';
    ctx.lineWidth = Math.max(1.2, wdt * 0.12);
    ctx.beginPath();
    ctx.moveTo(x - wdt * 0.18, y - hgt * 0.34);
    ctx.lineTo(x - wdt * 0.2 + legSwing, y);
    ctx.moveTo(x + wdt * 0.18, y - hgt * 0.34);
    ctx.lineTo(x + wdt * 0.2 - legSwing, y);
    ctx.stroke();

    // body
    const bodyTop = y - hgt * 0.78;
    const bodyH = hgt * 0.42;
    const bodyGrad = ctx.createLinearGradient(x - wdt * 0.4, bodyTop, x + wdt * 0.4, bodyTop + bodyH);
    bodyGrad.addColorStop(0, '#0e182a');
    bodyGrad.addColorStop(0.5, '#162032');
    bodyGrad.addColorStop(1, '#0a121a');
    ctx.fillStyle = bodyGrad;
    roundRect(x - wdt * 0.36, bodyTop, wdt * 0.72, bodyH, wdt * 0.14);
    ctx.fill();

    // chest indicator
    ctx.fillStyle = bot.color;
    ctx.shadowColor = bot.color;
    ctx.shadowBlur = 6;
    ctx.beginPath();
    ctx.arc(x, bodyTop + bodyH * 0.45, Math.max(1.4, wdt * 0.11), 0, TAU);
    ctx.fill();
    ctx.shadowBlur = 0;

    // arms
    const armSwing = walking ? Math.sin(bot.walkPhase * 2.6 + Math.PI) * wdt * 0.16 : 0;
    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.lineWidth = Math.max(1.2, wdt * 0.11);
    ctx.beginPath();
    ctx.moveTo(x - wdt * 0.36, bodyTop + bodyH * 0.22);
    ctx.lineTo(x - wdt * 0.52, bodyTop + bodyH * 0.78 + armSwing);
    ctx.moveTo(x + wdt * 0.36, bodyTop + bodyH * 0.22);
    ctx.lineTo(x + wdt * 0.52, bodyTop + bodyH * 0.78 - armSwing);
    ctx.stroke();

    // head
    const headR = wdt * 0.38;
    const headCy = bodyTop - headR * 0.78;
    const headGrad = ctx.createLinearGradient(x, headCy - headR, x, headCy + headR);
    headGrad.addColorStop(0, '#0f1a2a');
    headGrad.addColorStop(1, '#1a263a');
    ctx.fillStyle = headGrad;
    ctx.beginPath();
    ctx.arc(x, headCy, headR, 0, TAU);
    ctx.fill();

    // visor
    ctx.fillStyle = '#060e14';
    roundRect(x - headR * 0.64, headCy - headR * 0.24, headR * 1.28, headR * 0.56, headR * 0.24);
    ctx.fill();

    // eyes - minimal
    ctx.fillStyle = 'rgba(255,255,255,0.3)';
    ctx.beginPath();
    ctx.arc(x - headR * 0.28, headCy, headR * 0.1, 0, TAU);
    ctx.arc(x + headR * 0.28, headCy, headR * 0.1, 0, TAU);
    ctx.fill();

    // antenna
    ctx.strokeStyle = 'rgba(255,255,255,0.3)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(x, headCy - headR);
    ctx.lineTo(x, headCy - headR * 1.4);
    ctx.stroke();

    // nameplate — compact, professional
    const labelY = y + Math.max(9, s * 0.42);
    const isSel = selected && selected.id === bot.id;
    ctx.textAlign = 'center';
    if (s >= 11 || isSel) {
      ctx.font = `700 ${Math.max(7, Math.round(s * 0.22))}px "Segoe UI", Arial, sans-serif`;
      ctx.fillStyle = isSel ? '#ffffff' : 'rgba(255,255,255,0.7)';
      ctx.fillText(bot.short, x, labelY);
    }
    if (isSel) {
      ctx.font = `600 ${Math.max(7, Math.round(s * 0.18))}px "Segoe UI", Arial, sans-serif`;
      ctx.fillStyle = `${bot.color}dd`;
      ctx.fillText(bot.task, x, labelY + Math.max(7, s * 0.22));
    }
    ctx.textAlign = 'left';

    screenBots.push({ bot, x: x - wdt * 0.7, y: headCy - headR * 1.6, w: wdt * 1.5, h: hgt * 1.1 });
  }

  function roundRect(x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  function drawMotes(t) {
    if (reduceMotion) return;
    for (const m of motes) {
      m.y += m.vy * 0.012;
      if (m.y > 5) m.y = 0;
      const p = project(m.x, m.y, m.z);
      if (p.depth < 2) continue;
      ctx.fillStyle = `rgba(103, 232, 249, ${0.10 + 0.25 * Math.sin(t + m.ph)})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 1.3, 0, TAU);
      ctx.fill();
    }
  }

  function drawBeams(t) {
    // data beams from the core to each active room
    for (const room of ROOMS) {
      const count = byRoom[room.id]?.length || 0;
      if (!count) continue;
      const a = project(0, 1.4, 0);
      const b = project(room.x, 1.0, room.z);
      ctx.strokeStyle = `${room.color}2a`;
      ctx.setLineDash([6, 10]);
      ctx.lineDashOffset = -t * 8;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  function drawThoughtBubble(t) {
    if (!selected) return;
    const sb = screenBots.find((s) => s.bot.id === selected.id);
    if (!sb) return;
    const d = selected.decision;
    const lines = [
      `${selected.short} · ${selected.symbol}`,
      d ? `ציון ${d.score} · ${d.grade} · ${d.action}` : 'מחשב…',
      d ? `OOS ${d.oosReturn?.toFixed?.(1) ?? 0}% · PF ${d.profitFactor ?? '—'}` : '',
      selected.task,
    ].filter(Boolean);
    const pad = 8;
    const lh = 13;
    ctx.font = '600 11px "Segoe UI", Arial, sans-serif';
    let bw = 0;
    for (const l of lines) bw = Math.max(bw, ctx.measureText(l).width);
    bw += pad * 2;
    const bh = lines.length * lh + pad * 2;
    let bx = sb.x + sb.w * 0.5 - bw / 2;
    let by = sb.y - bh - 10 + Math.sin(t * 0.8) * 1.2;
    bx = clamp(bx, 6, W - bw - 6);
    by = clamp(by, 6, H - bh - 6);

    ctx.fillStyle = 'rgba(6, 14, 26, 0.94)';
    roundRect(bx, by, bw, bh, 8);
    ctx.fill();
    ctx.strokeStyle = `${selected.color}cc`;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.textAlign = 'left';
    lines.forEach((l, i) => {
      ctx.fillStyle = i === 0 ? '#e2f6ff' : selected.color === '#64748b' ? '#94a3b8' : '#93c5fd';
      ctx.font = i === 0 ? '700 11px "Segoe UI", Arial, sans-serif' : '600 11px "Segoe UI", Arial, sans-serif';
      ctx.fillText(l, bx + pad, by + pad + lh * (i + 0.85));
    });
  }

  // The map is a static snapshot: agents never walk, the camera never moves.
  // Selection is the only interaction.
  function drawScene() {
    if (!canvas.isConnected) return;
    const t = 0;

    resizeIfNeeded();
    focal = Math.min(W / 30, H / 13) * cam.dist;
    fitWorld();

    ctx.clearRect(0, 0, W, H);
    drawBackground(t);
    drawFloor(t);
    drawMotes(t);
    drawBeams(t);
    drawBrainCore(t);

    // painter's algorithm: far rooms first, bots sorted by depth inside
    const drawList = [];
    for (const room of ROOMS) {
      const c = project(room.x, 0, room.z);
      drawList.push({ depth: c.depth, kind: 'room', room });
    }
    for (const bot of bots) {
      const p = project(bot.x, 0, bot.z);
      drawList.push({ depth: p.depth + 0.01, kind: 'bot', bot });
    }
    drawList.sort((a, b) => b.depth - a.depth);
    screenBots.length = 0;
    for (const item of drawList) {
      if (item.kind === 'room') drawRoom(item.room, byRoom[item.room.id]?.length || 0, t);
      else drawBot(item.bot, t);
    }

    drawThoughtBubble(t);

    // HUD
    ctx.font = '600 10px "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = 'rgba(103, 232, 249, 0.75)';
    ctx.fillText(`3D MAP · ${ROOMS.length} ROOMS · ${bots.length} AGENTS`, 10, H - 12);
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(148, 163, 184, 0.7)';
    ctx.fillText('לחץ על בוט כדי לפתוח את המוח שלו', W - 10, H - 12);
    ctx.textAlign = 'left';
  }

  let lastW = 0;
  let lastH = 0;
  function resizeIfNeeded() {
    const r = stage.getBoundingClientRect();
    if (Math.round(r.width) !== lastW || Math.round(r.height) !== lastH) {
      lastW = Math.round(r.width);
      lastH = Math.round(r.height);
      resize();
    }
  }

  // ---------- interaction: click a bot to inspect it, nothing moves ----------
  function hitTest(e) {
    const r = canvas.getBoundingClientRect();
    const mx = e.clientX - r.left;
    const my = e.clientY - r.top;
    return screenBots.find((s) => mx >= s.x && mx <= s.x + s.w && my >= s.y && my <= s.y + s.h) || null;
  }
  canvas.addEventListener('pointermove', (e) => {
    canvas.style.cursor = hitTest(e) ? 'pointer' : 'default';
  });
  canvas.addEventListener('click', (e) => {
    const hit = hitTest(e);
    if (hit) selectBot(hit.bot, ui);
  });

  function selectBot(bot, uiRef) {
    selected = bot;
    updateBrainPanel(uiRef);
  }

  // ---------- thinking brain panel ----------
  const thoughts = [
    '⟡ מחשב מסלול אופטימלי בין חדרי המשימה…',
    '⟡ מצליב OOS מול In-Sample לפני החלטה…',
    '⟡ שוקל אם להעביר את הבוט מכוונון חזרה למסחר…',
    '⟡ בודק פרופיל סיכון: PF, Drawdown, Win-rate…',
    '⟡ מעדכן הקצאת הון לפי ציון החיים…',
    '⟡ סורק דפוסי גאן ומחזורי זמן בחדר המחקר…',
  ];
  let thoughtIdx = 0;
  setInterval(() => {
    if (!card.isConnected) return;
    thoughtIdx = (thoughtIdx + 1) % thoughts.length;
    thoughtLine.textContent = thoughts[thoughtIdx];
  }, 3200);

  function updateBrainPanel(uiRef) {
    const bot = selected;
    if (!bot) {
      brainPanel.replaceChildren(
        h('div', { class: 'tiny', style: { color: '#a78bfa', letterSpacing: '1.4px', fontWeight: '800' }, text: '🧠 מוח מרכזי · CORE AI' }),
        h('div', { class: 'small muted', style: { marginTop: '6px', lineHeight: 1.6 }, text: `${bots.length} סוכנים מחוברים לרשת הנוירונים. כל סוכן הולך פיזית לחדר שמתאים למשימה שלו, והמוח שלו מפרסם נימוק להחלטה.` }),
        h('div', { class: 'tiny muted', style: { marginTop: '8px' }, text: 'לחץ על דמות כדי לפתוח את המוח שלה.' }),
      );
      return;
    }
    const d = bot.decision;
    const score = d?.score ?? 0;
    const tone = score >= 62 ? '#2ecc71' : score >= 38 ? '#fbbf24' : '#f05b5b';
    const rows = [
      ['סטטוס', bot.status === 'retired' ? 'בארכיון (יצא מהמשחק)' : bot.status === 'live' ? 'מסחר חי' : 'כוונון / בדיקה'],
      ['משימה נוכחית', bot.task],
      ['ציון חיים', `${score}/100 · ${d?.grade || '—'}`],
      ['תשואת OOS', d ? pct(d.oosReturn || 0) : '—'],
      ['Profit Factor', String(d?.profitFactor ?? '—')],
      ['PnL נייר', d ? pct(d.livePnl || 0) : '—'],
      ['הקצאת הון', (() => { const desk = desks.find((x) => x.id === bot.id); return desk ? pct((desk.weight || 0) * 100) : '—'; })()],
    ];

    brainPanel.replaceChildren(
      h('div', { class: 'row between', style: { gap: '8px', alignItems: 'center' } },
        h('div', {},
          h('div', { class: 'tiny', style: { color: '#a78bfa', letterSpacing: '1.4px', fontWeight: '800' }, text: '🧠 מוח חושב · LIVE CORTEX' }),
          h('div', { style: { fontSize: '15px', fontWeight: '800', color: '#e2f6ff', marginTop: '2px' }, text: `${bot.short} · ${bot.symbol}` }),
        ),
        h('div', {
          class: 'mono',
          style: {
            width: '52px', height: '52px', borderRadius: '50%',
            display: 'grid', placeItems: 'center', fontSize: '15px', fontWeight: '800',
            color: tone, border: `2px solid ${tone}77`,
            boxShadow: `0 0 18px ${tone}44, inset 0 0 18px ${tone}22`,
          },
          text: String(score),
        }),
      ),
      h('div', { class: 'tiny', style: { marginTop: '8px', display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0,1fr))', gap: '3px 10px' } },
        ...rows.map(([k, v]) => h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: '6px' } },
          h('span', { class: 'muted', text: k }),
          h('span', { class: 'mono', style: { color: '#cbd5e1', textAlign: 'left' }, text: v }),
        )),
      ),
      h('div', { class: 'tiny', style: { marginTop: '8px', color: '#93c5fd', lineHeight: 1.55 } },
        h('b', { text: 'נימוק המנוע: ' }),
        (bot.decision?.reason || 'טרם חושב'),
      ),
      bot.aiReason ? h('div', { class: 'tiny', style: { marginTop: '4px', color: '#c4b5fd', lineHeight: 1.55 } }, h('b', { text: '🤖 ועדת AI: ' }), bot.aiReason) : null,
      h('button', {
        class: 'btn btn-sm btn-ghost',
        style: { marginTop: '8px' },
        onclick: () => { selected = null; updateBrainPanel(uiRef); },
      }, 'סגור מוח'),
    );
  }

  updateBrainPanel(ui);
  setTimeout(() => {
    if (!canvas.isConnected) return;
    lastW = 0;
    lastH = 0;
    resizeIfNeeded();
    drawScene();
  }, 30);
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => {
      if (!canvas.isConnected) { ro.disconnect(); return; }
      lastW = 0;
      lastH = 0;
      resizeIfNeeded();
      drawScene();
    });
    ro.observe(stage);
  }

  return card;
}
