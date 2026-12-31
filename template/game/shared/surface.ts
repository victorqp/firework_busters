export interface Mover { x: number; y: number; z: number }
/** Raised piece of path: ax, ay, az, bx, by, bz, half width (metres). */
export type DeckSegment = [number, number, number, number, number, number, number];

const STEP = 0.6, HEADROOM = 1.9, CELL = 10;

/** The ground, level apart from hills and ditches, plus raised paths, so one can be on a bridge or underneath it. */
export class Surface {
  private cells = new Map<string, DeckSegment[]>();
  /** Water that stops people, set by whoever knows the map. */
  wet: (x: number, y: number) => boolean = () => false;

  constructor(decks: DeckSegment[], readonly ground: (x: number, y: number) => number = () => 0) {
    for (const d of decks) {
      const [ax, ay, , bx, by, , r] = d;
      for (let i = Math.floor((Math.min(ax, bx) - r) / CELL); i <= Math.floor((Math.max(ax, bx) + r) / CELL); i++)
        for (let j = Math.floor((Math.min(ay, by) - r) / CELL); j <= Math.floor((Math.max(ay, by) + r) / CELL); j++) {
          const k = `${i},${j}`;
          if (!this.cells.has(k)) this.cells.set(k, []);
          this.cells.get(k)!.push(d);
        }
    }
  }

  /** Height to stand on when coming from height z, or null when a deck is in the way at body height. */
  height(x: number, y: number, z: number): number | null {
    const ground = this.ground(x, y);
    let best = ground, blocked = false;
    for (const [ax, ay, az, bx, by, bz, r] of this.cells.get(`${Math.floor(x / CELL)},${Math.floor(y / CELL)}`) ?? []) {
      const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
      if (Math.hypot(x - ax - t * dx, y - ay - t * dy) > r) continue;
      const h = az + t * (bz - az);
      if (h <= z + STEP) best = Math.max(best, h);
      else if (h < z + HEADROOM) blocked = true;
    }
    return blocked && best < z - STEP ? null : blocked && best === ground ? null : best;
  }

  /** One small step, with walls and parked cars in the way. Whoever would be pushed into the water stays where the step began. True at a bank. */
  step(p: Mover, dx: number, dy: number, resolve: (p: Mover) => void): boolean {
    const { x, y, z } = p, dry = !this.wet(x, y), bank = this.move(p, dx, dy);
    if (p.z - this.ground(p.x, p.y) < 1.5) resolve(p);
    if (dry && this.wet(p.x, p.y)) { p.x = x; p.y = y; p.z = z; }
    return bank;
  }

  /** Whether a raised path runs over this place. */
  raised(x: number, y: number) { return this.height(x, y, 100)! > this.ground(x, y) + 0.01; }

  /** Move by (dx, dy), sliding along railings and banks: nobody falls off a high deck or walks on water. True when water was in the way. */
  move(p: Mover, dx: number, dy: number): boolean {
    // Whoever is in the water for whatever reason can always get out.
    const swim = this.wet(p.x, p.y);
    let bank = false;
    for (const [mx, my] of [[dx, dy], [dx, 0], [0, dy]]) {
      if (!mx && !my) continue;
      const h = this.height(p.x + mx, p.y + my, p.z);
      if (h === null || p.z - h > STEP + 0.1) continue;
      if (!swim && h <= this.ground(p.x + mx, p.y + my) + 0.3 && this.wet(p.x + mx, p.y + my)) { bank = true; continue; }
      p.x += mx; p.y += my; p.z = h;
      return bank;
    }
    return bank;
  }
}
