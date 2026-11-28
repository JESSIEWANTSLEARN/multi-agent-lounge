import { useEffect, useRef } from 'react';
import {
  DESK_SEATS,
  HUDDLE_SEATS,
  LOUNGE_SPOTS,
  TILE_SIZE,
  WAYPOINTS,
  findPath,
} from '../engine/pathfinding.js';
import { CANVAS_HEIGHT, CANVAS_WIDTH, renderLoungeFrame } from '../engine/pixelRenderer.js';

function createActor(bot, idx) {
  const seatKey = bot.homeZone || HUDDLE_SEATS[idx % HUDDLE_SEATS.length];
  const wp = WAYPOINTS[seatKey] || WAYPOINTS.table_w;
  return {
    ...bot,
    x: wp.x,
    y: wp.y,
    path: [],
    seed: (idx + 1) * 1.7,
    nextWanderAt: performance.now() + 3500 + idx * 1400,
  };
}

export function LoungeCanvas({
  bots,
  mode,
  activeBubbles,
  thinkingBotIds,
  selectedBotId,
  gatherSignal,
  onSelectBot,
}) {
  const canvasRef = useRef(null);
  const actorsRef = useRef([]);
  const propsRef = useRef({ activeBubbles, thinkingBotIds, selectedBotId, mode });

  useEffect(() => {
    propsRef.current = { activeBubbles, thinkingBotIds, selectedBotId, mode };
  }, [activeBubbles, thinkingBotIds, selectedBotId, mode]);

  // Sync roster changes cleanly while keeping smooth positions for existing bots
  useEffect(() => {
    const prevById = new Map(actorsRef.current.map((a) => [a.id, a]));
    actorsRef.current = bots.map((bot, idx) => {
      const existing = prevById.get(bot.id);
      if (existing) {
        return {
          ...existing,
          ...bot,
          x: existing.x,
          y: existing.y,
          path: existing.path,
          seed: existing.seed,
        };
      }
      return createActor(bot, idx);
    });
  }, [bots]);

  // Move Live Hive / Coding Team agents to workstations when working, or lounge spots when idle
  useEffect(() => {
    if (mode !== 'hive' && mode !== 'coder') return;
    actorsRef.current.forEach((actor, idx) => {
      const targetKey =
        actor.status === 'working'
          ? DESK_SEATS[idx % DESK_SEATS.length]
          : actor.status === 'sleeping'
            ? (idx % 2 === 0 ? 'sofa_1' : 'sofa_2')
            : HUDDLE_SEATS[idx % HUDDLE_SEATS.length];
      const wp = WAYPOINTS[targetKey];
      if (!wp) return;
      const dist = Math.hypot(actor.x - wp.x, actor.y - wp.y);
      if (dist > 0.4) {
        actor.path = findPath(actor.x, actor.y, wp.x, wp.y);
      }
    });
  }, [bots, mode]);

  // Gather all bots around the central round discussion table on demand
  useEffect(() => {
    if (!gatherSignal) return;
    actorsRef.current.forEach((actor, idx) => {
      const seatKey = HUDDLE_SEATS[idx % HUDDLE_SEATS.length];
      const wp = WAYPOINTS[seatKey];
      if (!wp) return;
      actor.path = findPath(actor.x, actor.y, wp.x, wp.y);
      actor.nextWanderAt = performance.now() + 18_000;
    });
  }, [gatherSignal]);

  useEffect(() => {
    let rafId = 0;
    let tick = 0;
    let lastTime = performance.now();

    const step = (now) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;
      tick += 1;

      const { activeBubbles: bubbles, thinkingBotIds: thinkingIds, selectedBotId: selected, mode: curMode } =
        propsRef.current;
      const bubbleIds = new Set((bubbles || []).map((b) => b.botId));
      const thinkingSet = new Set(thinkingIds || []);

      // Update bot positions along A* paths and gentle idle wandering
      for (const actor of actorsRef.current) {
        const busyTalking = bubbleIds.has(actor.id) || thinkingSet.has(actor.id) || actor.status === 'working';
        if (actor.path && actor.path.length > 0) {
          const next = actor.path[0];
          const dx = next.x - actor.x;
          const dy = next.y - actor.y;
          const dist = Math.hypot(dx, dy);
          const speed = 3.1; // tiles per second
          if (dist <= speed * dt) {
            actor.x = next.x;
            actor.y = next.y;
            actor.path.shift();
          } else {
            actor.x += (dx / dist) * speed * dt;
            actor.y += (dy / dist) * speed * dt;
          }
        } else if (
          curMode === 'huddle' &&
          !busyTalking &&
          actor.status !== 'sleeping' &&
          now >= actor.nextWanderAt
        ) {
          actor.nextWanderAt = now + 7000 + Math.random() * 9000;
          const spotKey = LOUNGE_SPOTS[Math.floor(Math.random() * LOUNGE_SPOTS.length)];
          const wp = WAYPOINTS[spotKey];
          if (wp && Math.hypot(actor.x - wp.x, actor.y - wp.y) > 0.6) {
            actor.path = findPath(actor.x, actor.y, wp.x, wp.y);
          }
        }
      }

      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          renderLoungeFrame(ctx, {
            tick,
            bots: actorsRef.current,
            activeBubbles: bubbles || [],
            thinkingBotIds: thinkingIds || [],
            selectedBotId: selected,
          });
        }
      }

      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const handleCanvasClick = (e) => {
    const canvas = canvasRef.current;
    if (!canvas || !onSelectBot) return;
    const rect = canvas.getBoundingClientRect();
    const canvasAspect = CANVAS_WIDTH / CANVAS_HEIGHT;
    const boxAspect = rect.width / rect.height;
    let drawW = rect.width;
    let drawH = rect.height;
    let offsetX = 0;
    let offsetY = 0;
    if (boxAspect > canvasAspect) {
      drawW = rect.height * canvasAspect;
      offsetX = (rect.width - drawW) / 2;
    } else {
      drawH = rect.width / canvasAspect;
      offsetY = (rect.height - drawH) / 2;
    }
    const cx = ((e.clientX - rect.left - offsetX) / drawW) * CANVAS_WIDTH;
    const cy = ((e.clientY - rect.top - offsetY) / drawH) * CANVAS_HEIGHT;

    let closest = null;
    let minDist = 30;
    for (const actor of actorsRef.current) {
      const ax = actor.x * TILE_SIZE + TILE_SIZE / 2;
      const ay = actor.y * TILE_SIZE + TILE_SIZE / 2;
      const d = Math.hypot(cx - ax, cy - ay);
      if (d < minDist) {
        minDist = d;
        closest = actor;
      }
    }
    if (closest) {
      onSelectBot(closest.id);
    }
  };

  return (
    <div className="canvas-frame">
      <canvas
        ref={canvasRef}
        width={CANVAS_WIDTH}
        height={CANVAS_HEIGHT}
        onClick={handleCanvasClick}
        className="lounge-canvas"
        aria-label="2D Pixel-Art Multi-Agent Lounge"
      />
    </div>
  );
}
