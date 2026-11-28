import { GRID_COLS, GRID_ROWS, TILE_SIZE } from './pathfinding.js';

export const CANVAS_WIDTH = GRID_COLS * TILE_SIZE; // 704
export const CANVAS_HEIGHT = GRID_ROWS * TILE_SIZE; // 448

function drawRect(ctx, x, y, w, h, color) {
  ctx.fillStyle = color;
  ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}

function drawRoomBackground(ctx, tick) {
  const T = TILE_SIZE;

  // 1. Warm wooden plank floorboards across lounge
  for (let y = 2; y < GRID_ROWS - 1; y++) {
    for (let x = 1; x < GRID_COLS - 1; x++) {
      const isCafeTile = x >= 14 && y <= 5;
      if (isCafeTile) {
        const checker = (x + y) % 2 === 0;
        drawRect(ctx, x * T, y * T, T, T, checker ? '#52443b' : '#463931');
      } else {
        const alt = (x + y * 2) % 3 === 0 ? '#78563c' : (x + y) % 2 === 0 ? '#6e4d35' : '#65462f';
        drawRect(ctx, x * T, y * T, T, T, alt);
        // Subtle horizontal plank seam
        drawRect(ctx, x * T, y * T + T - 2, T, 1, 'rgba(30, 18, 10, 0.25)');
        drawRect(ctx, x * T + ((y % 2) * 14), y * T, 1, T, 'rgba(30, 18, 10, 0.16)');
      }
    }
  }

  // 2. Cozy woven rug beneath central discussion table
  drawRect(ctx, 7.5 * T, 4.7 * T, 7 * T, 5.2 * T, '#3b2c4a');
  drawRect(ctx, 7.75 * T, 4.95 * T, 6.5 * T, 4.7 * T, '#4e3962');
  ctx.strokeStyle = '#d99b52';
  ctx.lineWidth = 2;
  ctx.strokeRect(7.9 * T, 5.1 * T, 6.2 * T, 4.4 * T);

  // 3. Outer walls (top wood wainscot + slate plaster)
  drawRect(ctx, 0, 0, CANVAS_WIDTH, 2 * T, '#2b2433');
  drawRect(ctx, 0, 1.45 * T, CANVAS_WIDTH, 0.55 * T, '#473328');
  drawRect(ctx, 0, 1.92 * T, CANVAS_WIDTH, 3, '#231712');
  // Left, right, bottom border walls
  drawRect(ctx, 0, 0, T, CANVAS_HEIGHT, '#241d2b');
  drawRect(ctx, (GRID_COLS - 1) * T, 0, T, CANVAS_HEIGHT, '#241d2b');
  drawRect(ctx, 0, (GRID_ROWS - 1) * T, CANVAS_WIDTH, T, '#241d2b');

  // 4. Cozy sunlit windows on top wall
  for (const wx of [3, 7, 16.5]) {
    drawRect(ctx, wx * T, 10, 2.2 * T, 34, '#3d2a20');
    drawRect(ctx, wx * T + 4, 14, 2.2 * T - 8, 26, '#38527a');
    drawRect(ctx, wx * T + 6, 16, 2.2 * T - 12, 11, '#5882b8');
    // Warm twilight glow
    drawRect(ctx, wx * T + 6, 28, 2.2 * T - 12, 10, '#d98c5f');
    // Window mullion bars
    drawRect(ctx, wx * T + 1.1 * T - 1, 12, 2, 30, '#3d2a20');
    drawRect(ctx, wx * T + 4, 26, 2.2 * T - 8, 2, '#3d2a20');
  }

  // 5. Bookshelf packed with colorful pixel books (center top wall)
  const bx = 10.2 * T;
  drawRect(ctx, bx, 12, 3.6 * T, 50, '#4a2e1d');
  drawRect(ctx, bx + 4, 16, 3.6 * T - 8, 42, '#2a1810');
  const bookColors = ['#ef4444', '#38bdf8', '#fbbf24', '#34d399', '#a78bfa', '#fb7185', '#f97316'];
  for (let shelf = 0; shelf < 3; shelf++) {
    const sy = 18 + shelf * 13;
    drawRect(ctx, bx + 4, sy + 10, 3.6 * T - 8, 3, '#5c3a25');
    for (let i = 0; i < 13; i++) {
      const col = bookColors[(i + shelf * 3) % bookColors.length];
      drawRect(ctx, bx + 7 + i * 7.8, sy + (i % 2), 6, 10 - (i % 2), col);
    }
  }

  // 6. Coffee counter & espresso machine (top-right café corner)
  drawRect(ctx, 15 * T, 2.1 * T, 5 * T, 1.8 * T, '#3a261c');
  drawRect(ctx, 15 * T + 4, 2.1 * T + 4, 5 * T - 8, 1.2 * T, '#c99f74');
  // Espresso machine
  drawRect(ctx, 15.4 * T, 2.2 * T, 28, 24, '#94a3b8');
  drawRect(ctx, 15.4 * T + 4, 2.2 * T + 6, 20, 8, '#1e293b');
  drawRect(ctx, 15.4 * T + 6, 2.2 * T + 8, 4, 4, '#22c55e');
  // Animated coffee steam
  const steamOffset = Math.sin(tick * 0.08) * 3;
  drawRect(ctx, 16.9 * T + steamOffset, 2.0 * T, 3, 6, 'rgba(255,255,255,0.45)');
  drawRect(ctx, 17.1 * T - steamOffset, 1.85 * T, 3, 5, 'rgba(255,255,255,0.32)');
  // Mugs & pastry dome
  drawRect(ctx, 16.8 * T, 2.55 * T, 9, 9, '#f8fafc');
  drawRect(ctx, 17.3 * T, 2.6 * T, 9, 9, '#fbbf24');
  drawRect(ctx, 18.4 * T, 2.35 * T, 24, 18, 'rgba(226, 232, 240, 0.35)');
  drawRect(ctx, 18.55 * T, 2.65 * T, 16, 7, '#d97706');

  // 7. Central round discussion table
  const tx = 9 * T;
  const ty = 6 * T;
  const tw = 4 * T;
  const th = 3 * T;
  // Shadow
  ctx.fillStyle = 'rgba(15, 10, 20, 0.35)';
  ctx.beginPath();
  ctx.ellipse(tx + tw / 2, ty + th / 2 + 8, tw * 0.52, th * 0.45, 0, 0, Math.PI * 2);
  ctx.fill();
  // Table base + warm wood surface
  ctx.fillStyle = '#5c3822';
  ctx.beginPath();
  ctx.ellipse(tx + tw / 2, ty + th / 2 + 3, tw * 0.5, th * 0.44, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#a16b41';
  ctx.beginPath();
  ctx.ellipse(tx + tw / 2, ty + th / 2 - 2, tw * 0.48, th * 0.4, 0, 0, Math.PI * 2);
  ctx.fill();
  // Table items (coffee cups, notepad, glowing center lamp)
  drawRect(ctx, tx + 24, ty + 30, 14, 10, '#f8fafc');
  drawRect(ctx, tx + 26, ty + 32, 10, 2, '#94a3b8');
  drawRect(ctx, tx + 86, ty + 46, 8, 8, '#fef08a');
  // Warm table lamp glow
  const glow = ctx.createRadialGradient(tx + tw / 2, ty + th / 2 - 2, 4, tx + tw / 2, ty + th / 2 - 2, 56);
  glow.addColorStop(0, 'rgba(253, 224, 71, 0.35)');
  glow.addColorStop(1, 'rgba(253, 224, 71, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(tx - 16, ty - 16, tw + 32, th + 32);
  drawRect(ctx, tx + tw / 2 - 5, ty + th / 2 - 7, 10, 10, '#fde047');

  // 8. Cozy sofa (bottom-left)
  drawRect(ctx, 2 * T, 9 * T, 3 * T, 1.9 * T, '#7c2d12');
  drawRect(ctx, 2 * T + 5, 9 * T + 5, 3 * T - 10, 1.3 * T, '#c2410c');
  drawRect(ctx, 2 * T + 8, 9 * T + 8, 24, 14, '#fb923c');
  drawRect(ctx, 3.1 * T, 9 * T + 8, 24, 14, '#fb923c');
  drawRect(ctx, 4.15 * T, 9 * T + 8, 18, 14, '#fdba74');

  // 9. Four coding workstations (for Live Hive mode / solo coding)
  const desks = [
    { x: 2, y: 3, glow: '#38bdf8' },
    { x: 5, y: 3, glow: '#c084fc' },
    { x: 15, y: 10, glow: '#34d399' },
    { x: 18, y: 10, glow: '#fb7185' },
  ];
  for (const d of desks) {
    drawRect(ctx, d.x * T, d.y * T + 4, 2 * T, T - 4, '#473325');
    drawRect(ctx, d.x * T + 3, d.y * T + 6, 2 * T - 6, T - 10, '#78543b');
    // Monitor
    drawRect(ctx, d.x * T + 18, d.y * T + 6, 28, 16, '#0f172a');
    drawRect(ctx, d.x * T + 20, d.y * T + 8, 24, 11, d.glow);
    drawRect(ctx, d.x * T + 22, d.y * T + 10, 12, 2, '#0f172a');
    drawRect(ctx, d.x * T + 22, d.y * T + 14, 17, 2, '#0f172a');
  }

  // 10. Leafy potted plants in corners
  const plants = [
    [1, 2],
    [20, 2],
    [1, 12],
    [20, 12],
  ];
  for (const [px, py] of plants) {
    const cx = px * T + 6;
    const cy = py * T + 4;
    drawRect(ctx, cx + 4, cy + 16, 12, 10, '#b45309');
    drawRect(ctx, cx + 2, cy + 14, 16, 4, '#d97706');
    drawRect(ctx, cx + 2, cy + 4, 16, 11, '#15803d');
    drawRect(ctx, cx + 5, cy, 10, 10, '#22c55e');
    drawRect(ctx, cx + 8, cy + 2, 5, 5, '#4ade80');
  }
}

function drawPixelBot(ctx, bot, tick, isSpeaking, isThinking, isSelected) {
  const px = bot.x * TILE_SIZE + TILE_SIZE / 2;
  const py = bot.y * TILE_SIZE + TILE_SIZE / 2;
  const walking = bot.path && bot.path.length > 0;
  const bob = walking ? Math.abs(Math.sin(tick * 0.25)) * 3 : Math.sin(tick * 0.06 + bot.seed) * 0.8;

  // Selection / Speaking aura ring on floor
  if (isSpeaking || isSelected) {
    ctx.strokeStyle = isSpeaking ? bot.color : '#f8fafc';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(px, py + 10, 13, 6, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Ground shadow
  ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
  ctx.beginPath();
  ctx.ellipse(px, py + 10, 10, 4.5, 0, 0, Math.PI * 2);
  ctx.fill();

  const topY = py - 16 - bob;

  // Legs (animated step when walking)
  const legStep = walking ? Math.sin(tick * 0.35) * 2.5 : 0;
  drawRect(ctx, px - 5, topY + 21 + legStep, 4, 6, '#1e293b');
  drawRect(ctx, px + 1, topY + 21 - legStep, 4, 6, '#1e293b');

  // Torso / shirt
  drawRect(ctx, px - 7, topY + 11, 14, 11, bot.shirt || '#4f46e5');
  drawRect(ctx, px - 5, topY + 12, 10, 3, 'rgba(255,255,255,0.16)');
  // Arms
  drawRect(ctx, px - 9, topY + 12, 3, 8, bot.shirt || '#4f46e5');
  drawRect(ctx, px + 6, topY + 12, 3, 8, bot.shirt || '#4f46e5');
  drawRect(ctx, px - 9, topY + 19, 3, 2, bot.skin || '#f5c7a9');
  drawRect(ctx, px + 6, topY + 19, 3, 2, bot.skin || '#f5c7a9');

  // Head
  drawRect(ctx, px - 7, topY - 1, 14, 12, bot.skin || '#f5c7a9');
  // Hair cap
  drawRect(ctx, px - 8, topY - 3, 16, 5, bot.hair || '#1e1b4b');
  drawRect(ctx, px - 8, topY + 1, 2, 5, bot.hair || '#1e1b4b');
  drawRect(ctx, px + 6, topY + 1, 2, 5, bot.hair || '#1e1b4b');

  // Eyes (blink occasionally)
  const blinking = (tick + Math.floor(bot.seed * 40)) % 190 < 6;
  if (bot.status === 'sleeping') {
    drawRect(ctx, px - 4, topY + 5, 3, 1, '#1e293b');
    drawRect(ctx, px + 1, topY + 5, 3, 1, '#1e293b');
  } else if (!blinking) {
    drawRect(ctx, px - 4, topY + 4, 2, 3, '#0f172a');
    drawRect(ctx, px + 2, topY + 4, 2, 3, '#0f172a');
  } else {
    drawRect(ctx, px - 4, topY + 5, 2, 1, '#0f172a');
    drawRect(ctx, px + 2, topY + 5, 2, 1, '#0f172a');
  }

  // Subtle mouth animation while speaking
  if (isSpeaking && Math.floor(tick / 8) % 2 === 0) {
    drawRect(ctx, px - 2, topY + 8, 4, 2, '#991b1b');
  }

  // Name badge pill beneath feet
  ctx.font = '600 10px Inter, system-ui, sans-serif';
  const label = bot.name.length > 14 ? `${bot.name.slice(0, 13)}…` : bot.name;
  const textW = ctx.measureText(label).width;
  const pillW = textW + 14;
  const pillX = px - pillW / 2;
  const pillY = py + 15;

  drawRect(ctx, pillX, pillY, pillW, 15, 'rgba(15, 23, 42, 0.88)');
  ctx.strokeStyle = isSpeaking ? bot.color : 'rgba(148, 163, 184, 0.35)';
  ctx.lineWidth = 1;
  ctx.strokeRect(Math.round(pillX) + 0.5, Math.round(pillY) + 0.5, Math.round(pillW), 14);

  // Status dot inside name pill
  const statusColor =
    bot.status === 'working' || isThinking
      ? '#fbbf24'
      : bot.status === 'sleeping'
        ? '#64748b'
        : isSpeaking
          ? bot.color
          : '#34d399';
  drawRect(ctx, pillX + 4, pillY + 5, 4, 4, statusColor);

  ctx.fillStyle = '#f8fafc';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, pillX + 11, pillY + 7.5);
}

function wrapLines(ctx, text, maxWidth, maxLines = 4) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [''];

  const lines = [];
  let current = '';
  let truncated = false;

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && current) {
      if (lines.length === maxLines - 1) {
        truncated = true;
        break;
      }
      lines.push(current);
      current = word;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);

  if (truncated && lines.length > 0) {
    let last = lines[lines.length - 1];
    while (last.length > 3 && ctx.measureText(`${last}…`).width > maxWidth) {
      last = last.slice(0, -1).trimEnd();
    }
    lines[lines.length - 1] = `${last}…`;
  }
  return lines;
}

function overlapArea(ax, ay, aw, ah, bx, by, bw, bh) {
  const ox = Math.max(0, Math.min(ax + aw, bx + bw) - Math.max(ax, bx));
  const oy = Math.max(0, Math.min(ay + ah, by + bh) - Math.max(ay, by));
  return ox * oy;
}

function drawSpeechBubble(ctx, bot, text, accentColor, isThinking = false, tick = 0, allBots = [], placedBubbles = [], compact = false) {
  const px = bot.x * TILE_SIZE + TILE_SIZE / 2;
  const py = bot.y * TILE_SIZE - 16;

  ctx.font = compact ? '600 9.5px Inter, system-ui, sans-serif' : '600 10.5px Inter, system-ui, sans-serif';
  const displayText = isThinking
    ? `${text || 'thinking'}${'.'.repeat((Math.floor(tick / 14) % 3) + 1)}`
    : text;

  const lines = wrapLines(ctx, displayText, compact ? 156 : 205, compact ? 3 : 4);
  const lineH = compact ? 12 : 13.5;
  const padX = compact ? 8 : 10;
  const padY = compact ? 5 : 6;
  const widest = Math.max(...lines.map((l) => ctx.measureText(l).width), 58);
  const bw = widest + padX * 2;
  const bh = lines.length * lineH + padY * 2;

  const clampX = (x) => Math.max(8, Math.min(CANVAS_WIDTH - bw - 8, x));
  const aboveY = Math.max(8, py - bh - 10);
  const belowY = Math.min(CANVAS_HEIGHT - bh - 10, bot.y * TILE_SIZE + TILE_SIZE + 26);

  // Pick a bubble anchor that minimizes overlapping other bots AND already-placed bubbles
  const others = allBots.filter((b) => b.id !== bot.id);
  const candidates = [
    { x: clampX(px - bw / 2), y: aboveY, tailBottom: true },
    { x: clampX(px - 20), y: aboveY, tailBottom: true },
    { x: clampX(px - bw + 20), y: aboveY, tailBottom: true },
    { x: clampX(px - bw / 2), y: belowY, tailBottom: false },
    { x: clampX(px - 20), y: belowY, tailBottom: false },
    { x: clampX(px - bw + 20), y: belowY, tailBottom: false },
  ];

  let best = candidates[0];
  let bestScore = Infinity;
  for (const cand of candidates) {
    let score = 0;
    for (const o of others) {
      const ox = o.x * TILE_SIZE - 6;
      const oy = o.y * TILE_SIZE - 18;
      score += overlapArea(cand.x, cand.y, bw, bh, ox, oy, TILE_SIZE + 12, TILE_SIZE + 38);
    }
    for (const pb of placedBubbles) {
      score += overlapArea(cand.x, cand.y, bw, bh, pb.x - 4, pb.y - 4, pb.w + 8, pb.h + 8) * 3.5;
    }
    if (!cand.tailBottom) score += 250;
    score += Math.abs(cand.x + bw / 2 - px) * 0.25;
    if (score < bestScore) {
      bestScore = score;
      best = cand;
    }
  }

  const bx = best.x;
  const by = best.y;
  placedBubbles.push({ x: bx, y: by, w: bw, h: bh });

  // Drop shadow
  drawRect(ctx, bx + 2, by + 3, bw, bh, 'rgba(0, 0, 0, 0.35)');
  // Crisp off-white pixel bubble
  drawRect(ctx, bx, by, bw, bh, isThinking ? '#1e293b' : '#f8fafc');
  ctx.strokeStyle = accentColor || '#38bdf8';
  ctx.lineWidth = 2;
  ctx.strokeRect(Math.round(bx), Math.round(by), Math.round(bw), Math.round(bh));

  // Pointer tail toward speaker
  const tailX = Math.max(bx + 12, Math.min(bx + bw - 12, px));
  ctx.fillStyle = isThinking ? '#1e293b' : '#f8fafc';
  ctx.beginPath();
  if (best.tailBottom) {
    ctx.moveTo(tailX - 5, by + bh);
    ctx.lineTo(tailX + 5, by + bh);
    ctx.lineTo(tailX, by + bh + 6);
  } else {
    ctx.moveTo(tailX - 5, by);
    ctx.lineTo(tailX + 5, by);
    ctx.lineTo(tailX, by - 6);
  }
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = isThinking ? '#cbd5e1' : '#0f172a';
  ctx.textBaseline = 'top';
  lines.forEach((line, idx) => {
    ctx.fillText(line, bx + padX, by + padY + idx * lineH);
  });
}

export function renderLoungeFrame(ctx, state) {
  ctx.imageSmoothingEnabled = false;
  drawRoomBackground(ctx, state.tick);

  const thinkingSet = new Set(state.thinkingBotIds || []);
  const bubblesList = Array.isArray(state.activeBubbles)
    ? state.activeBubbles
    : state.activeBubble
      ? [state.activeBubble]
      : [];
  const bubbleByBotId = new Map(bubblesList.map((b) => [b.botId, b]));

  // Depth-sort bots by Y so characters in front overlap characters behind
  const sorted = [...state.bots].sort((a, b) => a.y - b.y);
  for (const bot of sorted) {
    const isSpeaking = bubbleByBotId.has(bot.id);
    const isThinking = thinkingSet.has(bot.id) || bot.status === 'working';
    const isSelected = state.selectedBotId === bot.id;
    drawPixelBot(ctx, bot, state.tick, isSpeaking, isThinking, isSelected);
  }

  // Draw bubbles on top of all characters so nothing clips them
  const placedBubbles = [];
  const totalVisibleBubbles = sorted.filter(
    (b) => thinkingSet.has(b.id) || b.status === 'working' || bubbleByBotId.has(b.id)
  ).length;
  const compact = totalVisibleBubbles > 1;

  for (const bot of sorted) {
    if (thinkingSet.has(bot.id)) {
      drawSpeechBubble(ctx, bot, 'thinking', bot.color, true, state.tick, sorted, placedBubbles, compact);
    } else if (bot.status === 'working') {
      const toolLabel = bot.lastTool ? `coding: ${bot.lastTool}` : 'coding';
      drawSpeechBubble(ctx, bot, toolLabel, '#fbbf24', true, state.tick, sorted, placedBubbles, compact);
    } else {
      const bubble = bubbleByBotId.get(bot.id);
      if (bubble?.text) {
        drawSpeechBubble(ctx, bot, bubble.text, bot.color, false, state.tick, sorted, placedBubbles, compact);
      }
    }
  }
}
