import { CONFIG } from "./config.ts";
import type { Vec } from "./rules.ts";
import { Walls } from "./walls.ts";

const CELL = 8;

/** What people can hide behind: trunks of large trees, and hedges, walls and bushes higher than a person. */
export class Cover {
  private trunks = new Map<string, number[]>();
  private screens = new Walls();

  /** `trees` holds x and y, `screens` both ends of every stretch, all in metres. */
  constructor(trees: Iterable<number[]> = [], screens: Iterable<number[]> = []) {
    for (const [x, y] of trees) { const k = `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`, cell = this.trunks.get(k); if (cell) cell.push(x, y); else this.trunks.set(k, [x, y]); }
    for (const [ax, ay, bx, by] of screens) this.screens.add(ax, ay, bx, by);
  }

  /** Trunks within `reach` metres, at most one cell away. */
  trees(at: Vec, reach = CELL): Vec[] {
    const out: Vec[] = [], i = Math.floor(at.x / CELL), j = Math.floor(at.y / CELL), n = Math.ceil(reach / CELL);
    for (let a = i - n; a <= i + n; a++) for (let b = j - n; b <= j + n; b++) { const c = this.trunks.get(`${a},${b}`) ?? []; for (let k = 0; k < c.length; k += 2) if (Math.hypot(c[k] - at.x, c[k + 1] - at.y) <= reach) out.push({ x: c[k], y: c[k + 1] }); }
    return out;
  }

  /** Whether `target` is out of sight for somebody at `eye`. `still`: stands or walks; a runner sticks out behind a tree. */
  hides(eye: Vec, target: Vec, still: boolean): boolean {
    if (!this.screens.clear([eye.x, eye.y], [target.x, target.y])) return true;
    if (!still) return false;
    const { behind, trunk } = CONFIG.cover, dx = target.x - eye.x, dy = target.y - eye.y, d = Math.hypot(dx, dy) || 1;
    return this.trees(target, behind).some((t) => {
      const along = ((t.x - eye.x) * dx + (t.y - eye.y) * dy) / d;
      return along > 0.5 && along < d && Math.abs((t.x - eye.x) * dy - (t.y - eye.y) * dx) / d < trunk;
    });
  }
}

/** Whether `to` lies in front of somebody at `from` who looks along `yaw`. */
export function inFront(from: Vec, yaw: number, to: Vec): boolean {
  const d = Math.hypot(to.x - from.x, to.y - from.y);
  return d < 0.01 || (-Math.sin(yaw) * (to.x - from.x) + Math.cos(yaw) * (to.y - from.y)) / d > Math.cos((CONFIG.eyes.width / 2) * (Math.PI / 180));
}
