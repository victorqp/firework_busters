import type { MapImage } from "./mapimage.ts";
import { MapView } from "./mapview.ts";
import type { World } from "./world.ts";

export interface Marker { x: number; y: number; color: string; label: string }

/** The map during the game, with everything this player may know. */
export class BigMap extends MapView {
  /** Places to show, such as pickup points. Only add what this player may know. */
  markers: Marker[] = [];
  /** Places of the current round. */
  round: () => Marker[] = () => [];
  /** People who may be seen moving: team mates, and those in a chase with the player. */
  people: () => Marker[] = () => [];
  /** The place of the round the player tapped; without a label the spot to dive to, in test builds only. */
  waypoint: { x: number; y: number; label?: string } | null = null;
  onClose: () => void = () => {};
  /** Set to offer a dive to the chosen spot; gets the spot and the part of the map that is on screen. */
  onDive: ((to: { x: number; y: number }, view: { x: number; y: number; metres: number }) => void) | null = null;
  private stay = false;

  constructor(private root: HTMLElement, open: HTMLElement, map: MapImage, world: World,
    private me: () => { x: number; y: number; yaw: number }) {
    super(root.querySelector("canvas")!, map, world);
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
    this.whole();
  }

  /** Choose the place that was tapped; tapping the same again clears it. */
  protected tap(at: [number, number]) {
    if (this.waypoint) {
      const old = this.map.at(this.waypoint.x, this.waypoint.y);
      if (Math.hypot(old[0] - at[0], old[1] - at[1]) * this.scale < 24) { this.waypoint = null; return this.offer(); }
    }
    const away = (m: Marker) => { const p = this.map.at(m.x, m.y); return Math.hypot(p[0] - at[0], p[1] - at[1]) * this.scale; };
    const place = this.round().filter((m) => away(m) < 26).sort((a, b) => away(a) - away(b))[0];
    if (!place && !this.onDive) return;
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
    return this.waypoint && !this.waypoint.label ? [...all, { ...this.waypoint, color: "#1f7fe0", label: "Dive here" }] : all;
  }

  /** Where the arrow points: the chosen place, or else what the round asks for. */
  target(goal: Marker | null): Marker | null {
    const w = this.waypoint;
    if (w?.label) {
      const place = this.round().find((m) => m.label === w.label && Math.hypot(m.x - w.x, m.y - w.y) < 1);
      if (place) return place;
      this.waypoint = null; // gone, or of an earlier step
    }
    return goal;
  }

  draw() {
    if (this.root.hidden) return;
    const c = this.ground();
    for (const m of [...this.targets(), ...this.people()]) {
      const [x, y] = this.to(this.map.at(m.x, m.y));
      c.beginPath(); c.arc(x, y, 9, 0, Math.PI * 2);
      c.fillStyle = m.color; c.fill();
      c.lineWidth = 3; c.strokeStyle = "#fff"; c.stroke();
      if (this.waypoint?.label && this.waypoint.x === m.x && this.waypoint.y === m.y) { c.beginPath(); c.arc(x, y, 14, 0, Math.PI * 2); c.strokeStyle = m.color; c.stroke(); }
      this.text(c, m.label, [x, y - 20], "700 14px Fredoka, system-ui, sans-serif", "#1a1a1a");
    }
    const me = this.me(), [x, y] = this.to(this.map.at(me.x, me.y));
    c.save();
    c.translate(x, y);
    c.rotate(-me.yaw);
    c.beginPath(); c.moveTo(0, -15); c.lineTo(10, 11); c.lineTo(0, 6); c.lineTo(-10, 11); c.closePath();
    c.fillStyle = "#d3212d"; c.fill();
    c.lineWidth = 2.5; c.strokeStyle = "#fff"; c.stroke();
    c.restore();
  }
}
