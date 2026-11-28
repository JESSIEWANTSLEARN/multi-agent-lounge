export const GRID_COLS = 22;
export const GRID_ROWS = 14;
export const TILE_SIZE = 32;

// 0 = walkable, 1 = blocked obstacle
const BLOCKED_RECTS = [
  // Top wall & bookshelves
  { x: 0, y: 0, w: 22, h: 2 },
  // Left & right walls
  { x: 0, y: 0, w: 1, h: 14 },
  { x: 21, y: 0, w: 1, h: 14 },
  // Bottom wall
  { x: 0, y: 13, w: 22, h: 1 },
  // Coffee counter (top-right café corner)
  { x: 15, y: 2, w: 5, h: 2 },
  // Central round discussion table
  { x: 9, y: 6, w: 4, h: 3 },
  // Cozy sofa (bottom-left)
  { x: 2, y: 9, w: 3, h: 2 },
  // Coding desks (left & right studio stations for Live Hive working state)
  { x: 2, y: 3, w: 2, h: 1 },
  { x: 5, y: 3, w: 2, h: 1 },
  { x: 15, y: 10, w: 2, h: 1 },
  { x: 18, y: 10, w: 2, h: 1 },
  // Decorative corner plants
  { x: 1, y: 2, w: 1, h: 1 },
  { x: 20, y: 2, w: 1, h: 1 },
  { x: 1, y: 12, w: 1, h: 1 },
  { x: 20, y: 12, w: 1, h: 1 },
];

export const WAYPOINTS = {
  table_n: { x: 10, y: 5, facing: 'down', label: 'Round Table' },
  table_s: { x: 11, y: 9, facing: 'up', label: 'Round Table' },
  table_w: { x: 8, y: 7, facing: 'right', label: 'Round Table' },
  table_e: { x: 13, y: 7, facing: 'left', label: 'Round Table' },
  table_nw: { x: 8, y: 5, facing: 'right', label: 'Round Table' },
  table_se: { x: 13, y: 9, facing: 'left', label: 'Round Table' },
  coffee_1: { x: 16, y: 4, facing: 'up', label: 'Coffee Bar' },
  coffee_2: { x: 18, y: 4, facing: 'up', label: 'Coffee Bar' },
  sofa_1: { x: 3, y: 8, facing: 'down', label: 'Lounge Sofa' },
  sofa_2: { x: 5, y: 10, facing: 'left', label: 'Lounge Sofa' },
  bookshelf: { x: 11, y: 2, facing: 'up', label: 'Bookshelf' },
  desk_1: { x: 2, y: 4, facing: 'up', label: 'Workstation 1' },
  desk_2: { x: 5, y: 4, facing: 'up', label: 'Workstation 2' },
  desk_3: { x: 15, y: 9, facing: 'down', label: 'Workstation 3' },
  desk_4: { x: 18, y: 9, facing: 'down', label: 'Workstation 4' },
};

export const HUDDLE_SEATS = ['table_w', 'table_n', 'table_e', 'table_s', 'table_nw', 'table_se'];
export const DESK_SEATS = ['desk_1', 'desk_2', 'desk_3', 'desk_4'];
export const LOUNGE_SPOTS = ['coffee_1', 'coffee_2', 'sofa_1', 'sofa_2', 'bookshelf', 'table_w', 'table_e'];

function createWalkGrid() {
  const grid = Array.from({ length: GRID_ROWS }, () => Array(GRID_COLS).fill(0));
  for (const r of BLOCKED_RECTS) {
    for (let y = r.y; y < r.y + r.h; y++) {
      for (let x = r.x; x < r.x + r.w; x++) {
        if (y >= 0 && y < GRID_ROWS && x >= 0 && x < GRID_COLS) {
          grid[y][x] = 1;
        }
      }
    }
  }
  return grid;
}

const WALK_GRID = createWalkGrid();

export function isWalkable(x, y) {
  if (x < 0 || y < 0 || x >= GRID_COLS || y >= GRID_ROWS) return false;
  return WALK_GRID[y][x] === 0;
}

/**
 * 4-directional A* shortest path on the lounge tile grid.
 */
export function findPath(startX, startY, goalX, goalY) {
  const sx = Math.max(1, Math.min(GRID_COLS - 2, Math.round(startX)));
  const sy = Math.max(2, Math.min(GRID_ROWS - 2, Math.round(startY)));
  const gx = Math.max(1, Math.min(GRID_COLS - 2, Math.round(goalX)));
  const gy = Math.max(2, Math.min(GRID_ROWS - 2, Math.round(goalY)));

  if (!isWalkable(gx, gy)) return [];
  if (sx === gx && sy === gy) return [];

  const key = (x, y) => `${x},${y}`;
  const open = [{ x: sx, y: sy, g: 0, f: Math.abs(gx - sx) + Math.abs(gy - sy) }];
  const cameFrom = new Map();
  const gScore = new Map([[key(sx, sy), 0]]);
  const closed = new Set();

  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];

  while (open.length > 0) {
    open.sort((a, b) => a.f - b.f);
    const current = open.shift();
    const ck = key(current.x, current.y);

    if (current.x === gx && current.y === gy) {
      const path = [];
      let curKey = ck;
      while (cameFrom.has(curKey)) {
        const [px, py] = curKey.split(',').map(Number);
        path.unshift({ x: px, y: py });
        curKey = cameFrom.get(curKey);
      }
      return path;
    }

    closed.add(ck);

    for (const [dx, dy] of dirs) {
      const nx = current.x + dx;
      const ny = current.y + dy;
      if (!isWalkable(nx, ny)) continue;
      const nk = key(nx, ny);
      if (closed.has(nk)) continue;

      const tentativeG = current.g + 1;
      if (tentativeG < (gScore.get(nk) ?? Infinity)) {
        cameFrom.set(nk, ck);
        gScore.set(nk, tentativeG);
        const h = Math.abs(gx - nx) + Math.abs(gy - ny);
        const existing = open.find((n) => n.x === nx && n.y === ny);
        if (existing) {
          existing.g = tentativeG;
          existing.f = tentativeG + h;
        } else {
          open.push({ x: nx, y: ny, g: tentativeG, f: tentativeG + h });
        }
      }
    }
  }

  return [];
}
