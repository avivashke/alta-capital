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

// Positions survive the frequent full-view re-renders, so agents keep walking
// instead of teleporting back to the core each time the desk data refreshes.
const savedPositions = new Map();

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

// Fixed work stations inside a room: patrol targets are meaningful spots, never
// random wandering, so the scene stays calm instead of jittering.
function stationsFor(room) {
  const insetX = room.w / 2 - 1.1;
  const insetZ = room.d / 2 - 1.0;
  return [
    { x: room.x - insetX * 0.55, z: room.z - insetZ * 0.5 },
    { x: room.x + insetX * 0.55, z: room.z - insetZ * 0.5 },
    { x: room.x - insetX * 0.55, z: room.z + insetZ * 0.45 },
    { x: room.x + insetX * 0.55, z: room.z + insetZ * 0.45 },
  ];
}

function roomAt(x, z) {
  for (const room of ROOMS) {
    if (Math.abs(x - room.x) <= room.w / 2 && Math.abs(z - room.z) <= room.d / 2) return room.id;
  }
  return 'nexus';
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
      const saved = savedPositions.get(bot.id);
      if (saved) {
        bot.x = saved.x;
        bot.z = saved.z;
      } else {
        // start already standing at the workstation — no opening stampede
        bot.x = bot.tx + (Math.random() - 0.5) * 0.3;
        bot.z = bot.tz + (Math.random() - 0.5) * 0.25;
      }
      bot.path = [];
      bot.speed = 0;
      // only walk when the bot actually changed rooms; otherwise it keeps standing
      if (!saved || roomAt(bot.x, bot.z) !== bot.room) goTo(bot, { x: bot.tx, z: bot.tz });
      bot.walkPhase = Math.random() * TAU;
      bot.pulse = Math.random() * TAU;
    });
  }

  const reduceMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const cam = { yaw: -0.62, pitch: 0.6, dist: 25, auto: false, dragging: false, lastX: 0, lastY: 0 };

  const canvas = h('canvas', {
    role: 'img',
    'aria-label': 'מרחב תלת־ממדי של בוטים מהלכים בין חדרי משימה',
    style: { width: '100%', height: '100%', display: 'block', touchAction: 'none', cursor: 'grab' },
  });

  const stage = h('div', {
    style: {
      position: 'relative', width: '100%', height: 'clamp(340px, 44vw, 520px)', minHeight: '320px',
      borderRadius: '14px', overflow: 'hidden',
      background: 'radial-gradient(120% 90% at 50% 0%, #0b1a2e 0%, #05070f 55%, #02040a 100%)',
      border: '1px solid rgba(34, 211, 238, 0.28)',
      boxShadow: 'inset 0 0 90px rgba(34, 211, 238, 0.14)',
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
    style: {
      marginTop: '14px',
      borderColor: 'rgba(34, 211, 238, 0.35)',
      background: 'linear-gradient(180deg, rgba(6, 14, 26, 0.98), rgba(4, 7, 14, 0.98))',
    },
  },
    h('div', { class: 'card-head', style: { flexWrap: 'wrap', gap: '10px' } },
      h('div', { style: { minWidth: 0 } },
        h('div', { class: 'tiny', style: { color: '#67e8f9', letterSpacing: '2.4px', fontWeight: '800' }, text: 'ALTA NEURAL SPACE · CYBER DECK v1' }),
        h('h2', { text: `🛸 מרחב הבוטים התלת־ממדי · ${bots.length} סוכנים בין ${ROOMS.length} חדרי משימה` }),
        h('div', { class: 'card-sub', text: 'כל בוט הוא דמות תלת־ממדית שעומדת בעמדת העבודה שלה, ויוצאת לסיור ממוקד בין עמדות החדר רק כשמשהו משתנה — בלי ריצוד ובלי סיבוב אוטומטי. גרור לסיבוב המצלמה, גלגל לזום, ולחץ על בוט כדי לפתוח את המוח שלו.' }),
      ),
      h('div', { class: 'row wrap', style: { gap: '6px' } },
        h('button', {
          class: 'btn btn-sm btn-ghost',
          onclick: () => { cam.yaw -= 0.35; },
        }, '⟲ סובב'),
        h('button', {
          class: 'btn btn-sm btn-ghost',
          onclick: () => { cam.yaw += 0.35; },
        }, '⟳ סובב'),
        h('button', {
          class: 'btn btn-sm btn-ghost',
          onclick: () => { cam.auto = !cam.auto; ui.rerender(); },
        }, cam.auto ? '⏸ עצור סיבוב' : '▶ סיבוב אוטומטי'),
      ),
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
  let frame = 0;
  let lastTs = 0;
  const stars = Array.from({ length: 90 }, () => ({ x: Math.random(), y: Math.random(), r: Math.random() * 1.6 + 0.3, tw: Math.random() * TAU }));
  const motes = Array.from({ length: 46 }, () => ({ x: (Math.random() - 0.5) * 22, z: (Math.random() - 0.5) * 15, y: Math.random() * 4, vy: 0.2 + Math.random() * 0.5, ph: Math.random() * TAU }));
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
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#071426');
    g.addColorStop(0.55, '#04080f');
    g.addColorStop(1, '#010206');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    for (const st of stars) {
      const a = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(t * 1.4 + st.tw));
      ctx.fillStyle = `rgba(148, 226, 255, ${a * 0.7})`;
      ctx.beginPath();
      ctx.arc(st.x * W, st.y * H * 0.7, st.r, 0, TAU);
      ctx.fill();
    }

    // horizon glow
    const hg = ctx.createRadialGradient(W / 2, H * 0.58, 10, W / 2, H * 0.58, W * 0.7);
    hg.addColorStop(0, 'rgba(34, 211, 238, 0.10)');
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
    fg.addColorStop(0, 'rgba(9, 22, 40, 0.95)');
    fg.addColorStop(1, 'rgba(3, 8, 16, 0.98)');
    ctx.fillStyle = fg;
    ctx.fill();

    ctx.lineWidth = 1;
    for (let x = -11; x <= 11; x += 2) {
      const a = project(x, 0, -7.6);
      const b = project(x, 0, 7.6);
      ctx.strokeStyle = `rgba(34, 211, 238, ${x % 6 === 0 ? 0.16 : 0.07})`;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    for (let z = -7; z <= 7; z += 2) {
      const a = project(-11.5, 0, z);
      const b = project(11.5, 0, z);
      ctx.strokeStyle = `rgba(34, 211, 238, ${z % 6 === 0 ? 0.14 : 0.06})`;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }

    // scrolling scan beam over the floor
    if (reduceMotion) return;
    const beamZ = ((t * 0.55) % 15) - 7.5;
    const ba = project(-11.5, 0, beamZ);
    const bb = project(11.5, 0, beamZ);
    const lg = ctx.createLinearGradient(ba.x, ba.y, bb.x, bb.y);
    lg.addColorStop(0, 'rgba(34, 211, 238, 0)');
    lg.addColorStop(0.5, 'rgba(34, 211, 238, 0.2)');
    lg.addColorStop(1, 'rgba(34, 211, 238, 0)');
    ctx.strokeStyle = lg;
    ctx.lineWidth = 2;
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
    g.addColorStop(0, `${room.color}18`);
    g.addColorStop(1, `${room.color}05`);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = `${room.color}88`;
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // corner beams
    for (const cx of [x1, x2]) {
      for (const cz of [z1, z2]) {
        const base = project(cx, 0, cz);
        const top = project(cx, 1.5, cz);
        const bg = ctx.createLinearGradient(base.x, base.y, top.x, top.y);
        bg.addColorStop(0, `${room.color}aa`);
        bg.addColorStop(1, `${room.color}00`);
        ctx.strokeStyle = bg;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(base.x, base.y);
        ctx.lineTo(top.x, top.y);
        ctx.stroke();
        ctx.fillStyle = room.color;
        ctx.beginPath();
        ctx.arc(top.x, top.y, 2.2, 0, TAU);
        ctx.fill();
      }
    }

    // floating holo label
    // label above the far rooms, below the near rooms, so pads never cover it
    const labelBase = project(room.x, 2.6, room.z > 0 ? z2 - 0.15 : z1 + 0.15);
    const alpha = clamp(1.25 - labelBase.depth / 46, 0.35, 1);
    const labelFont = Math.round(clamp(labelBase.s * 0.3, 9, 13));
    ctx.font = `700 ${labelFont}px "Segoe UI", Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const labelW = ctx.measureText(room.he).width + 14;
    ctx.fillStyle = `rgba(4, 9, 18, ${0.55 * alpha})`;
    roundRect(labelBase.x - labelW / 2, labelBase.y - labelFont * 0.85, labelW, labelFont * 1.9, 6);
    ctx.fill();
    ctx.strokeStyle = `${room.color}55`;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.shadowColor = room.color;
    ctx.shadowBlur = 14;
    ctx.fillStyle = `rgba(226, 246, 255, ${alpha})`;
    ctx.fillText(`${room.he}`, labelBase.x, labelBase.y);
    ctx.shadowBlur = 8;
    ctx.font = `600 ${Math.max(7, labelFont - 2)}px "Segoe UI", Arial, sans-serif`;
    ctx.fillStyle = `${room.color}${Math.round(alpha * 200).toString(16).padStart(2, '0')}`;
    ctx.fillText(`${room.en} · ${botsInRoom}`, labelBase.x, labelBase.y + labelFont + 3);
    ctx.shadowBlur = 0;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }

  function drawBrainCore(t) {
    const base = project(0, 2.5, 0);
    const s = base.s;
    const pulse = 0.5 + 0.5 * Math.sin(t * 1.3);

    // pedestal
    const ped = project(0, 0, 0);
    const rg = ctx.createRadialGradient(ped.x, ped.y, 2, ped.x, ped.y, s * 2.6);
    rg.addColorStop(0, 'rgba(167, 139, 250, 0.55)');
    rg.addColorStop(1, 'rgba(167, 139, 250, 0)');
    ctx.fillStyle = rg;
    ctx.beginPath();
    ctx.ellipse(ped.x, ped.y, s * 2.6, s * 0.95, 0, 0, TAU);
    ctx.fill();

    for (let i = 0; i < 3; i++) {
      const rr = s * (1.5 + i * 0.42 + pulse * 0.08);
      ctx.strokeStyle = i % 2 ? 'rgba(34, 211, 238, 0.5)' : 'rgba(167, 139, 250, 0.5)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.ellipse(base.x, base.y, rr, rr * (0.28 + i * 0.05), t * (0.5 + i * 0.2) + i, 0, TAU);
      ctx.stroke();
    }

    // brain sphere
    const bg = ctx.createRadialGradient(base.x - s * 0.2, base.y - s * 0.25, s * 0.1, base.x, base.y, s * 0.95);
    bg.addColorStop(0, '#e6e8ff');
    bg.addColorStop(0.35, '#a78bfa');
    bg.addColorStop(1, 'rgba(56, 24, 112, 0.9)');
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.arc(base.x, base.y, s * 0.85, 0, TAU);
    ctx.fill();

    // cortex folds
    ctx.strokeStyle = 'rgba(226, 232, 255, 0.55)';
    ctx.lineWidth = 1.1;
    for (let i = 0; i < 5; i++) {
      const a0 = t * 0.6 + i * 1.2;
      ctx.beginPath();
      ctx.arc(base.x, base.y, s * (0.22 + i * 0.13), a0, a0 + 2.2);
      ctx.stroke();
    }

    // neural sparks
    for (let i = 0; i < 10; i++) {
      const a = t * 0.9 + i * 0.63;
      const rr = s * (0.9 + 0.35 * Math.sin(t + i));
      ctx.fillStyle = i % 3 ? 'rgba(103, 232, 249, 0.9)' : 'rgba(250, 204, 21, 0.85)';
      ctx.beginPath();
      ctx.arc(base.x + Math.cos(a) * rr, base.y + Math.sin(a) * rr * 0.6, 1.7, 0, TAU);
      ctx.fill();
    }

    ctx.textAlign = 'center';
    ctx.font = `800 ${Math.max(9, Math.round(s * 0.3))}px "Segoe UI", Arial, sans-serif`;
    ctx.fillStyle = 'rgba(226, 246, 255, 0.9)';
    ctx.fillText('CORE AI · מוח מרכזי', base.x, base.y + s * 1.15);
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

    // floor shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.beginPath();
    ctx.ellipse(x, y + 2, wdt * 0.75, wdt * 0.28, 0, 0, TAU);
    ctx.fill();

    const glow = selected && selected.id === bot.id;
    if (glow) {
      const rg = ctx.createRadialGradient(x, y - hgt * 0.45, 2, x, y - hgt * 0.45, hgt * 0.95);
      rg.addColorStop(0, `${bot.color}55`);
      rg.addColorStop(1, `${bot.color}00`);
      ctx.fillStyle = rg;
      ctx.beginPath();
      ctx.arc(x, y - hgt * 0.45, hgt * 0.95, 0, TAU);
      ctx.fill();
    }

    const legSwing = walking ? Math.sin(bot.walkPhase * 2.6) * wdt * 0.28 : 0;
    // legs
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = Math.max(1.6, wdt * 0.16);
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
    bodyGrad.addColorStop(0, '#e2e8f0');
    bodyGrad.addColorStop(0.5, '#94a3b8');
    bodyGrad.addColorStop(1, '#475569');
    ctx.fillStyle = bodyGrad;
    roundRect(x - wdt * 0.36, bodyTop, wdt * 0.72, bodyH, wdt * 0.16);
    ctx.fill();

    // chest reactor
    ctx.fillStyle = bot.color;
    ctx.shadowColor = bot.color;
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.arc(x, bodyTop + bodyH * 0.45, Math.max(1.6, wdt * 0.13), 0, TAU);
    ctx.fill();
    ctx.shadowBlur = 0;

    // arms
    const armSwing = walking ? Math.sin(bot.walkPhase * 2.6 + Math.PI) * wdt * 0.16 : 0;
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = Math.max(1.4, wdt * 0.13);
    ctx.beginPath();
    ctx.moveTo(x - wdt * 0.36, bodyTop + bodyH * 0.22);
    ctx.lineTo(x - wdt * 0.52, bodyTop + bodyH * 0.78 + armSwing);
    ctx.moveTo(x + wdt * 0.36, bodyTop + bodyH * 0.22);
    ctx.lineTo(x + wdt * 0.52, bodyTop + bodyH * 0.78 - armSwing);
    ctx.stroke();

    // head
    const headR = wdt * 0.44;
    const headCy = bodyTop - headR * 0.85;
    const headGrad = ctx.createLinearGradient(x, headCy - headR, x, headCy + headR);
    headGrad.addColorStop(0, '#f1f5f9');
    headGrad.addColorStop(1, '#64748b');
    ctx.fillStyle = headGrad;
    ctx.beginPath();
    ctx.arc(x, headCy, headR, 0, TAU);
    ctx.fill();

    // visor
    ctx.fillStyle = '#0b1220';
    roundRect(x - headR * 0.72, headCy - headR * 0.28, headR * 1.44, headR * 0.62, headR * 0.3);
    ctx.fill();
    const eyeGlow = 0.6 + 0.4 * Math.sin(t * 1.2 + bot.pulse);
    ctx.fillStyle = `rgba(34, 211, 238, ${0.5 + eyeGlow * 0.5})`;
    ctx.shadowColor = '#22d3ee';
    ctx.shadowBlur = 8;
    ctx.beginPath();
    ctx.arc(x - headR * 0.32, headCy, headR * 0.16, 0, TAU);
    ctx.arc(x + headR * 0.32, headCy, headR * 0.16, 0, TAU);
    ctx.fill();
    ctx.shadowBlur = 0;

    // antenna
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, headCy - headR);
    ctx.lineTo(x, headCy - headR * 1.7);
    ctx.stroke();
    const antPulse = 0.5 + 0.5 * Math.sin(t * 1.5 + bot.pulse);
    ctx.fillStyle = bot.color;
    ctx.shadowColor = bot.color;
    ctx.shadowBlur = 8 + antPulse * 8;
    ctx.beginPath();
    ctx.arc(x, headCy - headR * 1.75, Math.max(1.4, headR * 0.16), 0, TAU);
    ctx.fill();
    ctx.shadowBlur = 0;

    // thinking brain halo above the head
    const haloY = headCy - headR * 2.9;
    const hp = 0.5 + 0.5 * Math.sin(t * 1.1 + bot.pulse);
    ctx.strokeStyle = `rgba(167, 139, 250, ${0.25 + hp * 0.45})`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(x, haloY, headR * 0.85, headR * 0.34, t * 0.6 + bot.pulse, 0, TAU);
    ctx.stroke();
    ctx.fillStyle = `rgba(167, 139, 250, ${0.35 + hp * 0.5})`;
    ctx.beginPath();
    ctx.arc(x, haloY - headR * 0.12, Math.max(1.2, headR * 0.16), 0, TAU);
    ctx.fill();

    // nameplate — compact by default, full task text for the selected agent
    const labelY = y + Math.max(11, s * 0.46);
    const isSel = selected && selected.id === bot.id;
    ctx.textAlign = 'center';
    if (s >= 12.5 || isSel) {
      ctx.font = `700 ${Math.max(8, Math.round(s * 0.24))}px "Segoe UI", Arial, sans-serif`;
      ctx.fillStyle = isSel ? '#ffffff' : 'rgba(226, 246, 255, 0.72)';
      ctx.fillText(bot.short, x, labelY);
    }
    if (isSel) {
      ctx.font = `600 ${Math.max(7.5, Math.round(s * 0.2))}px "Segoe UI", Arial, sans-serif`;
      ctx.fillStyle = `${bot.color}dd`;
      ctx.fillText(bot.task, x, labelY + Math.max(9, s * 0.28));
    }
    ctx.textAlign = 'left';

    screenBots.push({ bot, x: x - wdt * 0.8, y: headCy - headR * 2, w: wdt * 1.7, h: hgt * 1.3 });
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

  // Distance from the core pillar to the straight walking line, so agents can
  // route around it instead of clipping through the central brain.
  function coreClearance(ax, az, bx, bz) {
    const vx = bx - ax;
    const vz = bz - az;
    const len2 = vx * vx + vz * vz;
    if (len2 < 0.0001) return Math.hypot(ax, az);
    const t = Math.max(0, Math.min(1, -(ax * vx + az * vz) / len2));
    return Math.hypot(ax + vx * t, az + vz * t);
  }

  function buildPath(bot, dest) {
    const target = { x: dest.x, z: dest.z };
    if (coreClearance(bot.x, bot.z, target.x, target.z) < 2.6) {
      const ang = Math.atan2(bot.z + target.z, bot.x + target.x) + 0.85;
      const wp = { x: Math.cos(ang) * 3.1, z: Math.sin(ang) * 3.1 };
      return [wp, target];
    }
    return [target];
  }

  function goTo(bot, dest) {
    bot.dest = { x: dest.x, z: dest.z };
    bot.path = buildPath(bot, dest);
    bot.speed = 0;
  }

  function stepBots(dt) {
    const now = performance.now();
    for (const bot of bots) {
      if (bot.dest) {
        if (!bot.path?.length) bot.path = buildPath(bot, bot.dest);
        const next = bot.path[0];
        const dx = next.x - bot.x;
        const dz = next.z - bot.z;
        const d = Math.hypot(dx, dz);
        if (d < 0.1) {
          bot.path.shift();
          if (!bot.path.length && Math.hypot(bot.dest.x - bot.x, bot.dest.z - bot.z) < 0.2) {
            bot.dest = null;
            bot.speed = 0;
          }
          continue;
        }
        // smooth ease-in / ease-out instead of constant sprinting
        const targetSpeed = Math.min(0.95, 0.18 + d * 0.8);
        bot.speed += (targetSpeed - bot.speed) * Math.min(1, dt * 1.8);
        const stepLen = Math.min(d, Math.max(0.015, bot.speed) * dt);
        bot.x += (dx / d) * stepLen;
        bot.z += (dz / d) * stepLen;
        bot.walkPhase += dt * 4.4;
        bot.walking = true;
        savedPositions.set(bot.id, { x: bot.x, z: bot.z });
        continue;
      }

      bot.walking = false;
      bot.speed = 0;
      // Calm patrol: rare, slow, to a real workstation inside the room (and only
      // sometimes) — no constant random wandering.
      if (!bot.nextPatrolAt) bot.nextPatrolAt = now + 18000 + Math.random() * 30000;
      if (now > bot.nextPatrolAt) {
        bot.nextPatrolAt = now + 45000 + Math.random() * 50000;
        const room = ROOM_BY_ID[bot.room];
        if (room && Math.random() < 0.6) {
          const options = stationsFor(room).filter((st) => Math.hypot(st.x - bot.x, st.z - bot.z) > 1.2);
          if (options.length) goTo(bot, options[Math.floor(Math.random() * options.length)]);
        }
      }
    }
  }

  function renderFrame(ts) {
    if (!canvas.isConnected) return;
    if (!lastTs) lastTs = ts;
    const dt = Math.min(0.05, (ts - lastTs) / 1000);
    lastTs = ts;
    frame += 1;
    const t = ts / 1000;
    if (cam.auto && !cam.dragging && !reduceMotion) cam.yaw += dt * 0.05;

    resizeIfNeeded();
    focal = Math.min(W / 30, H / 13) * cam.dist;
    fitWorld();
    stepBots(dt, t);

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
    ctx.fillText(`CAM ${(cam.yaw * 57.3).toFixed(0)}° · ZOOM ${cam.dist.toFixed(1)} · ${bots.length} AGENTS`, 10, H - 12);
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(148, 163, 184, 0.7)';
    ctx.fillText('גרור לסיבוב · גלגלת לזום · לחץ על בוט', W - 10, H - 12);
    ctx.textAlign = 'left';

    requestAnimationFrame(renderFrame);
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

  // ---------- interaction ----------
  canvas.addEventListener('pointerdown', (e) => {
    cam.dragging = true;
    cam.lastX = e.clientX;
    cam.lastY = e.clientY;
    canvas.style.cursor = 'grabbing';
    canvas.setPointerCapture?.(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (cam.dragging) {
      cam.yaw -= (e.clientX - cam.lastX) * 0.006;
      cam.pitch = clamp(cam.pitch + (e.clientY - cam.lastY) * 0.004, 0.25, 1.15);
      cam.lastX = e.clientX;
      cam.lastY = e.clientY;
      return;
    }
    const r = canvas.getBoundingClientRect();
    const mx = e.clientX - r.left;
    const my = e.clientY - r.top;
    const hit = screenBots.find((s) => mx >= s.x && mx <= s.x + s.w && my >= s.y && my <= s.y + s.h);
    canvas.style.cursor = hit ? 'pointer' : cam.dragging ? 'grabbing' : 'grab';
  });
  canvas.addEventListener('pointerup', (e) => {
    cam.dragging = false;
    canvas.style.cursor = 'grab';
    const r = canvas.getBoundingClientRect();
    const mx = e.clientX - r.left;
    const my = e.clientY - r.top;
    const hit = screenBots.find((s) => mx >= s.x && mx <= s.x + s.w && my >= s.y && my <= s.y + s.h);
    if (hit) selectBot(hit.bot, ui);
  });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    cam.dist = clamp(cam.dist + e.deltaY * 0.02, 14, 42);
  }, { passive: false });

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
    requestAnimationFrame(renderFrame);
  }, 30);

  return card;
}
