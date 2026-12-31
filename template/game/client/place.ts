import { insideRing, type Pt } from "../shared/places.ts";
import { addressBox } from "./address.ts";
import type { MapImage } from "./mapimage.ts";
import { MapView } from "./mapview.ts";
import { $ } from "./ui.ts";
import { points, type World } from "./world.ts";

/** The page after the start screen: where in the neighbourhood to begin. */
export class PlacePage extends MapView {
  private pin: Pt | null = null;
  private done: ((at: Pt | null) => void) | null = null;
  private readonly rings: Pt[][];

  constructor(map: MapImage, private world: World) {
    super($("place").querySelector("canvas")!, map, world);
    this.rings = world.neighbourhoods.flatMap((n) => n.rings.map((r) => points(r)));
    addressBox($<HTMLInputElement>("address"), $("matches"), world, (at) => { if (at) { this.choose(at); this.look(at); } });
    $("place-back").onclick = () => this.finish(null);
    $("place-random").onclick = () => this.finish(this.random());
    $("place-go").onclick = () => { if (this.pin) this.finish(this.pin); };
  }

  /** Show the page and wait for a choice; null when the player goes back. `note` says what else matters. */
  ask(note: string): Promise<Pt | null> {
    this.close();
    $("place").hidden = false;
    $("place-note").textContent = note;
    this.choose(null);
    this.whole();
    let shown = "";
    const paint = () => {
      if ($("place").hidden) return;
      const ready = this.map.work(8), now = [this.cx, this.cy, this.scale, this.pin, innerWidth, innerHeight, ready].join();
      // Only when something changed; drawing every name anew costs a phone a lot.
      if (now !== shown || !ready) { shown = now; this.draw(); }
      requestAnimationFrame(paint);
    };
    paint();
    return new Promise((ok) => { this.done = ok; });
  }
  /** Go back one step; false when the page was not open. */
  back() { if ($("place").hidden || !this.done) return false; this.finish(null); return true; }

  private finish(at: Pt | null) {
    this.fingers.clear();
    // With a choice made the map stays in view until the game is ready; `close` takes it away.
    if (at) { $("place").classList.add("leaving"); $("place-note").textContent = "Off we go…"; } else this.close();
    this.done?.(at);
    this.done = null;
  }
  close() { $("place").hidden = true; $("place").classList.remove("leaving"); }

  /** In front of somebody's house, anywhere in the area. */
  private random(): Pt {
    const homes = Object.values(this.world.chunks).flatMap((c) => c.buildings).filter((b) => b.n).map((b): Pt => [b.o[0] / 100, b.o[1] / 100]).filter((p) => this.inside(p));
    return homes[Math.floor(Math.random() * homes.length)] ?? [0, 0];
  }
  private inside(p: Pt) { return this.rings.some((r) => insideRing(p, r)); }

  protected tap(at: [number, number]) {
    const p = this.map.from(...at);
    if (!this.inside(p)) { $("place-note").textContent = `Pick a place inside ${this.world.shortName}`; return; }
    this.choose(p);
  }
  private choose(at: Pt | null) {
    this.pin = at;
    $<HTMLButtonElement>("place-go").disabled = !at;
    if (at) $("place-note").textContent = "Start here, or tap another place";
  }
  private look(at: Pt) { [this.cx, this.cy] = this.map.at(...at); this.scale = Math.max(this.scale, 2.2); }

  private draw() {
    const c = this.ground();
    if (!this.pin) return;
    const [x, y] = this.to(this.map.at(...this.pin));
    c.beginPath(); c.ellipse(x, y, 7, 3, 0, 0, 7); c.fillStyle = "#0005"; c.fill();
    c.beginPath(); c.arc(x, y - 27, 13, Math.PI * 0.86, Math.PI * 0.14); c.lineTo(x, y); c.closePath();
    c.fillStyle = "#e8402f"; c.fill(); c.lineWidth = 2.5; c.strokeStyle = "#fff"; c.stroke();
    c.beginPath(); c.arc(x, y - 27, 4.6, 0, 7); c.fillStyle = "#fff"; c.fill();
  }
}
