import type { MapImage } from "./mapimage.ts";
import { signLook } from "./storefront.ts";
import { points, type World } from "./world.ts";

type Label = { name: string; at: [number, number] };

/** A map that fills the screen, north up. Drag to move, pinch or scroll to zoom, tap to choose. */
export abstract class MapView {
  protected scale = 1;
  protected cx = 0;
  protected cy = 0;
  protected readonly fingers = new Map<number, { x: number; y: number }>();
  private press: { x: number; y: number } | null = null;
  private readonly hoods: Label[];
  private readonly sights: Label[];
  private readonly streets: Label[];
  private readonly places: (Label & { color: string })[];

  constructor(protected readonly canvas: HTMLCanvasElement, protected readonly map: MapImage, world: World) {
    this.hoods = world.neighbourhoods.map((n) => {
      const ring = points(n.rings[0]), xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
      return { name: n.name, at: map.at((Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2) };
    });
    this.sights = world.landmarks.map((l) => ({ name: l.name, at: map.at(...l.at) }));
    this.streets = Object.values(world.chunks).flatMap((c) => c.props.name ?? []).map(([x, y, name]) => ({ name, at: map.at(x / 100, y / 100) }));
    this.places = Object.values(world.chunks).flatMap((c) => [...c.buildings.flatMap((b) => (b.p ?? []).map(([, x, y, , kind, name]) => ({ x, y, kind, name }))), ...((c.props.place ?? []) as any[]).map(([x, y, , kind, name]) => ({ x, y, kind, name }))])
      .filter((p) => p.name).map((p) => ({ name: p.name, at: map.at(p.x / 100, p.y / 100), color: signLook(p.kind).back }));
    canvas.addEventListener("wheel", (e) => { e.preventDefault(); this.zoom(Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY); }, { passive: false });
    canvas.addEventListener("pointerdown", (e) => {
      canvas.setPointerCapture(e.pointerId); this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.press = this.fingers.size === 1 ? { x: e.clientX, y: e.clientY } : null;
    });
    canvas.addEventListener("pointermove", (e) => this.drag(e));
    const lift = (e: PointerEvent) => this.fingers.delete(e.pointerId);
    canvas.addEventListener("pointerup", (e) => {
      lift(e);
      if (this.press && Math.hypot(e.clientX - this.press.x, e.clientY - this.press.y) < 9) this.tap([(e.clientX - innerWidth / 2) / this.scale + this.cx, (e.clientY - innerHeight / 2) / this.scale + this.cy]);
      this.press = null;
    });
    canvas.addEventListener("pointercancel", lift);
  }

  /** A tap, in map units. */
  protected abstract tap(at: [number, number]): void;

  protected whole() {
    this.scale = this.fit();
    this.cx = this.map.width / 2;
    this.cy = this.map.height / 2;
  }
  private fit() { return Math.min(innerWidth / this.map.width, innerHeight / this.map.height) * 0.94; }

  protected zoom(factor: number, x: number, y: number) {
    const next = Math.max(this.fit(), Math.min(16, this.scale * factor));
    // Keep the spot under the fingers in place.
    this.cx += (x - innerWidth / 2) * (1 / this.scale - 1 / next);
    this.cy += (y - innerHeight / 2) * (1 / this.scale - 1 / next);
    this.scale = next;
    this.clamp();
  }
  private clamp() {
    this.cx = Math.max(0, Math.min(this.map.width, this.cx));
    this.cy = Math.max(0, Math.min(this.map.height, this.cy));
  }
  private drag(e: PointerEvent) {
    const old = this.fingers.get(e.pointerId);
    if (!old) return;
    const other = [...this.fingers].find(([id]) => id !== e.pointerId)?.[1];
    this.cx -= (e.clientX - old.x) / this.scale / this.fingers.size;
    this.cy -= (e.clientY - old.y) / this.scale / this.fingers.size;
    if (other) {
      const before = Math.hypot(old.x - other.x, old.y - other.y), after = Math.hypot(e.clientX - other.x, e.clientY - other.y);
      if (before > 10) this.zoom(after / before, (e.clientX + other.x) / 2, (e.clientY + other.y) / 2);
    }
    this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.clamp();
  }

  /** From map units to the screen. */
  protected to([x, y]: [number, number]): [number, number] { return [(x - this.cx) * this.scale + innerWidth / 2, (y - this.cy) * this.scale + innerHeight / 2]; }
  protected text(c: CanvasRenderingContext2D, s: string, [x, y]: [number, number], font: string, color: string) {
    c.font = font; c.lineWidth = 4; c.strokeStyle = "#fffd"; c.strokeText(s, x, y);
    c.fillStyle = color; c.fillText(s, x, y);
  }

  /** Draw the map with its names; returns the brush for whatever goes on top. */
  protected ground(): CanvasRenderingContext2D {
    const dpr = Math.min(devicePixelRatio, 2), w = Math.round(innerWidth * dpr), h = Math.round(innerHeight * dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    const c = this.canvas.getContext("2d")!;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.map.draw(c, this.cx, this.cy, this.scale, innerWidth, innerHeight);
    c.textAlign = "center"; c.textBaseline = "middle"; c.lineJoin = "round";
    if (this.scale > 1.6) {
      const taken: [number, number][] = [];
      for (const s of this.streets) {
        const p = this.to(s.at);
        if (p[0] < 0 || p[1] < 0 || p[0] > innerWidth || p[1] > innerHeight) continue;
        if (taken.some((t) => Math.abs(t[0] - p[0]) < 110 && Math.abs(t[1] - p[1]) < 18)) continue;
        taken.push(p);
        this.text(c, s.name, p, "12px Fredoka, system-ui, sans-serif", "#444");
      }
    }
    // No name on top of another; the rest appears when there is room. Sights go first.
    const boxes: [number, number, number, number][] = [], room = (s: string, [x, y]: [number, number], size: number) => {
      const w = s.length * size * 0.29 + 4, h = size * 0.62;
      if (boxes.some(([a, b, u, v]) => Math.abs(a - x) < u + w && Math.abs(b - y) < v + h)) return false;
      boxes.push([x, y, w, h]);
      return true;
    };
    const named = this.sights.filter((l) => { const [x, y] = this.to(l.at); return room(l.name, [x, y - 17], 13); });
    if (this.scale <= 1.6) for (const n of this.hoods) { const p = this.to(n.at); if (room(n.name, p, 16)) this.text(c, n.name, p, "700 16px Fredoka, system-ui, sans-serif", "#23406e"); }
    for (const l of this.sights) {
      const [x, y] = this.to(l.at);
      c.save(); c.translate(x, y); c.rotate(Math.PI / 4);
      c.fillStyle = "#0d7a6f"; c.strokeStyle = "#fff"; c.lineWidth = 2;
      c.fillRect(-6, -6, 12, 12); c.strokeRect(-6, -6, 12, 12);
      c.restore();
      if (named.includes(l)) this.text(c, l.name, [x, y - 17], "700 13px Fredoka, system-ui, sans-serif", "#0d5c54");
    }
    // Shops and the like, once there is room for their names.
    if (this.scale > 2.4) {
      const taken: [number, number][] = [];
      for (const p of this.places) {
        const [x, y] = this.to(p.at);
        if (x < -20 || y < -20 || x > innerWidth + 20 || y > innerHeight + 20) continue;
        c.beginPath(); c.arc(x, y, 5, 0, Math.PI * 2); c.fillStyle = p.color; c.fill(); c.lineWidth = 1.5; c.strokeStyle = "#fff"; c.stroke();
        if (taken.some((t) => Math.abs(t[0] - x) < 95 && Math.abs(t[1] - y) < 15)) continue;
        taken.push([x, y]);
        this.text(c, p.name, [x, y - 13], "600 12px Fredoka, system-ui, sans-serif", "#5a2a20");
      }
    }
    return c;
  }
}
