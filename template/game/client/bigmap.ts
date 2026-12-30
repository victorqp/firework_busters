import type { MapImage } from "./mapimage.ts";
import { points, type World } from "./world.ts";

export interface Marker { x: number; y: number; color: string; label: string }

/** Full-screen map, north up. Drag to move, pinch or scroll to zoom. */
export class BigMap {
  /** Places to show, such as pickup points. Only add what this player may know. */
  markers: Marker[] = [];
  /** Places of the current round. */
  round: () => Marker[] = () => [];
  /** What the player tapped: one of the places of the round, which has a label, or a pin of their own. */
  waypoint: { x: number; y: number; label?: string } | null = null;
  onClose: () => void = () => {};
  /** Set to offer a dive to the chosen spot; gets the spot and the part of the map that is on screen. */
  onDive: ((to: { x: number; y: number }, view: { x: number; y: number; metres: number }) => void) | null = null;
  private stay = false;
  private press: { x: number; y: number } | null = null;
  private scale = 1;
  private cx = 0;
  private cy = 0;
  private fingers = new Map<number, { x: number; y: number }>();
  private readonly canvas: HTMLCanvasElement;
  private readonly hoods: { name: string; at: [number, number] }[];
  private readonly sights: { name: string; at: [number, number] }[];
  private readonly streets: { name: string; at: [number, number] }[];

  constructor(private root: HTMLElement, open: HTMLElement, private map: MapImage, world: World,
    private me: () => { x: number; y: number; yaw: number }) {
    this.canvas = root.querySelector("canvas")!;
    this.hoods = world.neighbourhoods.map((n) => {
      const ring = points(n.rings[0]);
      const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
      return { name: n.name, at: map.at((Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2) };
    });
    this.sights = world.landmarks.map((l) => ({ name: l.name, at: map.at(...l.at) }));
    this.streets = Object.values(world.chunks).flatMap((c) => c.props.name ?? [])
      .map(([x, y, name]) => ({ name, at: map.at(x / 100, y / 100) }));
    open.addEventListener("click", () => this.toggle(true));
    open.addEventListener("keydown", (e) => { if (e.key === "Enter") this.toggle(true); });
    root.querySelector(".round")!.addEventListener("click", () => this.toggle(false));
    root.querySelector(".chunky")!.addEventListener("click", () => this.dive());
    this.canvas.addEventListener("dblclick", () => this.dive());
    addEventListener("keydown", (e) => {
      if (e.repeat) return;
      if (e.code === "KeyM") this.toggle(Boolean(root.hidden));
      if (e.code === "Escape") this.toggle(false);
      if (e.code === "Enter" && !root.hidden && e.target !== open) this.dive();
    });
    this.canvas.addEventListener("wheel", (e) => { e.preventDefault(); this.zoom(Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY); }, { passive: false });
    this.canvas.addEventListener("pointerdown", (e) => {
      this.canvas.setPointerCapture(e.pointerId); this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.press = this.fingers.size === 1 ? { x: e.clientX, y: e.clientY } : null;
    });
    this.canvas.addEventListener("pointermove", (e) => this.drag(e));
    const lift = (e: PointerEvent) => this.fingers.delete(e.pointerId);
    this.canvas.addEventListener("pointerup", (e) => {
      lift(e);
      if (this.press && Math.hypot(e.clientX - this.press.x, e.clientY - this.press.y) < 9) this.tap(e.clientX, e.clientY);
      this.press = null;
    });
    this.canvas.addEventListener("pointercancel", lift);
  }

  toggle(show: boolean) {
    if (show === !this.root.hidden) return;
    this.root.hidden = !show;
    this.fingers.clear();
    if (!show) return this.onClose();
    document.exitPointerLock?.();
    this.offer();
    // After a dive the map opens where it was, to go on to the next house.
    if (this.stay) { this.stay = false; return; }
    this.scale = this.fit();
    this.cx = this.map.width / 2;
    this.cy = this.map.height / 2;
  }

  /** Choose the place that was tapped, or drop a pin; tapping the same again clears it. */
  private tap(px: number, py: number) {
    const at: [number, number] = [(px - innerWidth / 2) / this.scale + this.cx, (py - innerHeight / 2) / this.scale + this.cy];
    if (this.waypoint) {
      const old = this.map.at(this.waypoint.x, this.waypoint.y);
      if (Math.hypot(old[0] - at[0], old[1] - at[1]) * this.scale < 24) { this.waypoint = null; return this.offer(); }
    }
    const away = (m: Marker) => { const p = this.map.at(m.x, m.y); return Math.hypot(p[0] - at[0], p[1] - at[1]) * this.scale; };
    const place = this.round().filter((m) => away(m) < 26).sort((a, b) => away(a) - away(b))[0];
    const [x, y] = this.map.from(...at);
    this.waypoint = place ? { x: place.x, y: place.y, label: place.label } : { x, y };
    this.offer();
  }

  private offer() {
    const ready = Boolean(this.onDive && this.waypoint);
    this.root.querySelector<HTMLElement>(".chunky")!.hidden = !ready;
    this.root.querySelector<HTMLElement>("p")!.hidden = ready;
  }

  private dive() {
    if (!this.onDive || !this.waypoint) return;
    const to = this.waypoint, [x, y] = this.map.from(this.cx, this.cy);
    this.waypoint = null;
    this.stay = true;
    this.onDive(to, { x, y, metres: (innerHeight / this.scale) * 2 });
  }

  /** Everything to point at, on this map and on the small one. */
  targets(): Marker[] {
    const all = [...this.markers, ...this.round()];
    return this.waypoint && !this.waypoint.label ? [...all, this.pin(this.waypoint)] : all;
  }
  private pin(at: { x: number; y: number }): Marker { return { x: at.x, y: at.y, color: "#1f7fe0", label: "My pin" }; }

  /** Where the arrow points: the chosen place, else what the round asks for, and only without either the player's own pin. */
  target(goal: Marker | null): Marker | null {
    const w = this.waypoint;
    if (w?.label) {
      const place = this.round().find((m) => m.label === w.label && Math.hypot(m.x - w.x, m.y - w.y) < 1);
      if (place) return place;
      this.waypoint = null; // gone, or of an earlier step
    }
    return goal ?? (this.waypoint ? this.pin(this.waypoint) : null);
  }

  private fit() {
    return Math.min(innerWidth / this.map.width, innerHeight / this.map.height) * 0.94;
  }

  private zoom(factor: number, x: number, y: number) {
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

  draw() {
    if (this.root.hidden) return;
    const dpr = Math.min(devicePixelRatio, 2), w = Math.round(innerWidth * dpr), h = Math.round(innerHeight * dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    const c = this.canvas.getContext("2d")!;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.map.draw(c, this.cx, this.cy, this.scale, innerWidth, innerHeight);
    const to = ([x, y]: [number, number]): [number, number] => [(x - this.cx) * this.scale + innerWidth / 2, (y - this.cy) * this.scale + innerHeight / 2];
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.lineJoin = "round";
    const text = (s: string, [x, y]: [number, number], font: string, color: string) => {
      c.font = font;
      c.lineWidth = 4;
      c.strokeStyle = "#fffd";
      c.strokeText(s, x, y);
      c.fillStyle = color;
      c.fillText(s, x, y);
    };
    if (this.scale > 1.6) {
      const taken: [number, number][] = [];
      for (const s of this.streets) {
        const p = to(s.at);
        if (p[0] < 0 || p[1] < 0 || p[0] > innerWidth || p[1] > innerHeight) continue;
        if (taken.some((t) => Math.abs(t[0] - p[0]) < 110 && Math.abs(t[1] - p[1]) < 18)) continue;
        taken.push(p);
        text(s.name, p, "12px Fredoka, system-ui, sans-serif", "#444");
      }
    } else for (const n of this.hoods) text(n.name, to(n.at), "700 16px Fredoka, system-ui, sans-serif", "#23406e");
    for (const l of this.sights) {
      const [x, y] = to(l.at);
      c.save(); c.translate(x, y); c.rotate(Math.PI / 4);
      c.fillStyle = "#0d7a6f"; c.strokeStyle = "#fff"; c.lineWidth = 2;
      c.fillRect(-6, -6, 12, 12); c.strokeRect(-6, -6, 12, 12);
      c.restore();
      text(l.name, [x, y - 17], "700 13px Fredoka, system-ui, sans-serif", "#0d5c54");
    }
    for (const m of this.targets()) {
      const [x, y] = to(this.map.at(m.x, m.y));
      c.beginPath(); c.arc(x, y, 9, 0, Math.PI * 2);
      c.fillStyle = m.color; c.fill();
      c.lineWidth = 3; c.strokeStyle = "#fff"; c.stroke();
      if (this.waypoint?.label && this.waypoint.x === m.x && this.waypoint.y === m.y) { c.beginPath(); c.arc(x, y, 14, 0, Math.PI * 2); c.strokeStyle = m.color; c.stroke(); }
      text(m.label, [x, y - 20], "700 14px Fredoka, system-ui, sans-serif", "#1a1a1a");
    }
    const me = this.me(), [x, y] = to(this.map.at(me.x, me.y));
    c.save();
    c.translate(x, y);
    c.rotate(-me.yaw);
    c.beginPath(); c.moveTo(0, -15); c.lineTo(10, 11); c.lineTo(0, 6); c.lineTo(-10, 11); c.closePath();
    c.fillStyle = "#d3212d"; c.fill();
    c.lineWidth = 2.5; c.strokeStyle = "#fff"; c.stroke();
    c.restore();
  }
}
