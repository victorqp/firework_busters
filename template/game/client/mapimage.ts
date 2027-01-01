import { points, roleOf, type Chunk, type World } from "./world.ts";

export const MAP_COLORS: Record<string, string> = { grass: "#b9cf9c", woods: "#93b27b", water: "#8fbcd9", asphalt: "#ffffff", brickroad: "#ffffff", busway: "#f1e3c0", cycleway: "#e3a79c", footway: "#e9e5dc", parking: "#dcd8d2", yard: "#d9d5c8", paving: "#dedad0", sand: "#eadfb8" };
const HOUSE = "#b09a8c", ROOF_LINE = "#8f796c";

interface Tile { box: [number, number, number, number]; ground: [string, Path2D][]; houses: Path2D; shrubs: Path2D; trees: [number, number, number][]; cars: Path2D }

/**
 * The region from above. Map units are 2 metres with y pointing down. Far out a prepared picture is drawn;
 * closer by, the visible part is drawn from its shapes, so it stays sharp at every size.
 */
export class MapImage {
  readonly width: number;
  readonly height: number;
  private readonly picture = document.createElement("canvas");
  private readonly tiles = new Map<string, Tile>();
  private readonly minX: number;
  private readonly maxY: number;
  /** What is still to be painted of the prepared picture; null when it is complete. */
  private todo: Iterator<void> | null;

  constructor(private world: World) {
    const outline = world.outline.flatMap((r) => points(r)), xs = outline.map((p) => p[0]), ys = outline.map((p) => p[1]);
    this.minX = Math.min(...xs);
    this.maxY = Math.max(...ys);
    this.width = Math.ceil((Math.max(...xs) - this.minX) / 2);
    this.height = Math.ceil((this.maxY - Math.min(...ys)) / 2);
    // One pixel per metre, within what phones allow for a single canvas.
    const k = Math.min(2, 4096 / this.width, 4096 / this.height, Math.sqrt(14e6 / (this.width * this.height)));
    this.picture.width = Math.round(this.width * k);
    this.picture.height = Math.round(this.height * k);
    const c = this.picture.getContext("2d")!;
    c.scale(this.picture.width / this.width, this.picture.height / this.height);
    c.fillStyle = MAP_COLORS.grass;
    c.fillRect(0, 0, this.width, this.height);
    this.todo = this.pieces(c);
  }

  /** Paint for about `ms` milliseconds, so that nothing on the screen stutters meanwhile. True when all is done. */
  work(ms: number): boolean {
    for (const until = performance.now() + ms; this.todo && performance.now() < until;) if (this.todo.next().done) this.todo = null;
    return !this.todo;
  }
  /** The same picture as `paint` makes from afar, one tile at a time. */
  private *pieces(c: CanvasRenderingContext2D): Generator<void> {
    const tiles: Tile[] = [];
    for (const k of Object.keys(this.world.chunks)) { tiles.push(this.tile(k)); yield; }
    for (const kind of this.world.groundOrder) if (kind !== "grass") for (const t of tiles) for (const [k, path] of t.ground) if (k === kind) { c.fillStyle = MAP_COLORS[roleOf(kind)]; c.fill(path, "evenodd"); yield; }
    for (const t of tiles) { c.fillStyle = HOUSE; c.fill(t.houses); yield; }
  }

  at(x: number, y: number): [number, number] { return [(x - this.minX) / 2, (this.maxY - y) / 2]; }
  from(px: number, py: number): [number, number] { return [px * 2 + this.minX, this.maxY - py * 2]; }

  private tile(key: string): Tile {
    const known = this.tiles.get(key);
    if (known) return known;
    const chunk: Chunk = this.world.chunks[key], [i, j] = key.split(",").map(Number), s = this.world.chunkSize;
    const trace = (path: Path2D, ring: [number, number][]) => { ring.forEach(([x, y], n) => { const p = this.at(x, y); n ? path.lineTo(...p) : path.moveTo(...p); }); path.closePath(); };
    const ground = this.world.groundOrder.filter((k) => chunk.ground[k]).map((kind) => {
      const path = new Path2D();
      for (const rings of chunk.ground[kind]) for (const r of rings) trace(path, points(r));
      return [kind, path] as [string, Path2D];
    });
    const houses = new Path2D(), shrubs = new Path2D(), cars = new Path2D();
    for (const b of chunk.buildings) for (const face of b.r) trace(houses, face[0].map((n) => [(b.o[0] + b.v[n * 3]) / 100, (b.o[1] + b.v[n * 3 + 1]) / 100]));
    for (const [, , rings] of chunk.props.shrub ?? []) for (const r of rings) trace(shrubs, points(r));
    for (const [x, y, deg] of chunk.props.park ?? []) {
      const a = (deg * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a), corner = (l: number, w: number): [number, number] => [x / 100 + cos * l - sin * w, y / 100 + sin * l + cos * w];
      trace(cars, [corner(1.95, 0.86), corner(-1.95, 0.86), corner(-1.95, -0.86), corner(1.95, -0.86)]);
    }
    const trees = (chunk.props.tree ?? []).map(([x, y, h]) => [...this.at(x / 100, y / 100), 0.7 + (h || 7) * 0.09] as [number, number, number]);
    // A margin, because houses stick out of their tile.
    const [x0, y1] = this.at(i * s - 40, j * s - 40), [x1, y0] = this.at((i + 1) * s + 40, (j + 1) * s + 40);
    const tile: Tile = { box: [x0, y0, x1, y1], ground, houses, shrubs, trees, cars };
    this.tiles.set(key, tile);
    return tile;
  }

  private paint(c: CanvasRenderingContext2D, keys: string[], close: boolean) {
    const tiles = keys.map((k) => this.tile(k));
    // Layer by layer over all tiles, so that nothing is cut off at their borders.
    for (const kind of this.world.groundOrder) {
      if (kind === "grass") continue;
      c.fillStyle = MAP_COLORS[roleOf(kind)];
      for (const t of tiles) for (const [k, path] of t.ground) if (k === kind) c.fill(path, "evenodd");
    }
    if (close) {
      c.fillStyle = "#a3bd83";
      for (const t of tiles) c.fill(t.shrubs, "evenodd");
      c.lineWidth = 0.06;
      c.strokeStyle = "#a9a39b";
      for (const t of tiles) c.stroke(t.cars);
    }
    c.fillStyle = HOUSE;
    for (const t of tiles) c.fill(t.houses);
    if (!close) return;
    c.lineWidth = 0.1;
    c.lineJoin = "round";
    c.strokeStyle = ROOF_LINE;
    for (const t of tiles) c.stroke(t.houses);
    c.fillStyle = "#6f9a5a8c";
    c.beginPath();
    for (const t of tiles) for (const [x, y, r] of t.trees) { c.moveTo(x + r, y); c.arc(x, y, r, 0, Math.PI * 2); }
    c.fill();
  }

  /** Draw the map so that map point (cx, cy) is in the middle of a w x h area, at `scale` pixels per map unit. */
  draw(c: CanvasRenderingContext2D, cx: number, cy: number, scale: number, w: number, h: number) {
    c.fillStyle = MAP_COLORS.grass;
    c.fillRect(0, 0, w, h);
    c.save();
    c.translate(w / 2, h / 2);
    c.scale(scale, scale);
    c.translate(-cx, -cy);
    if (scale < 1.5) c.drawImage(this.picture, 0, 0, this.width, this.height);
    else {
      const hw = w / 2 / scale, hh = h / 2 / scale;
      this.paint(c, Object.keys(this.world.chunks).filter((k) => { const [x0, y0, x1, y1] = this.tile(k).box; return x1 > cx - hw && x0 < cx + hw && y1 > cy - hh && y0 < cy + hh; }), true);
    }
    c.restore();
  }

  /** The prepared picture around a point, for the small map; the caller has already set up the transform. */
  stamp(c: CanvasRenderingContext2D, px: number, py: number) { this.work(Infinity); c.drawImage(this.picture, -px, -py, this.width, this.height); }
}

const made = new WeakMap<World, MapImage>();
/** Drawing the whole region takes a moment, so it is done once, and bit by bit: see `work`. */
export function mapOf(world: World): MapImage {
  if (!made.has(world)) made.set(world, new MapImage(world));
  return made.get(world)!;
}
