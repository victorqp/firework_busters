import * as THREE from "three";
import { CONFIG, celebrationSeconds, type Firework } from "../shared/config.ts";
import { EFFECTS, Fireworks, writing, type Effect } from "./fireworks.ts";
import type { Scenery } from "./scene.ts";
import type { Sound } from "./sound.ts";

const shuffle = <T,>(list: T[]) => { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

/** The year everybody is cheering for: the next one, and once it has come that very year, until the summer. */
export const newYear = (now = new Date()) => now.getFullYear() + (now.getMonth() >= 6 ? 1 : 0);

/** The moment a rascal's fireworks go off, shared by every player. */
export class Celebration {
  /** Full screen stops the game for everyone alike. Fireworks further away are only up in the sky, and then this stays null. */
  view: "full" | null = null;
  private readonly fireworks: Fireworks;
  private readonly camera = new THREE.PerspectiveCamera(55, 1, 0.5, 2000);
  private at = { x: 0, y: 0 };
  private t = 0;
  private end = 0;
  private plan: { t: number; run: () => void }[] = [];
  private sinceFull = Infinity;
  /** Rockets are still to go up. */
  private showing = false;
  /** Effects of the last show, so that the next one looks different. */
  private last: Effect[] = [];

  constructor(private scenery: Scenery, private sound: Sound, private me: () => { x: number; y: number; yaw: number }, private banner: HTMLElement) {
    this.fireworks = new Fireworks(scenery.scene, scenery.mode === "day");
    this.fireworks.onBurst = (p, effect, big) => { const [far, pan] = this.heard(p.x, -p.z); sound.boom(far, pan, effect, big); };
  }

  /** How far a sound is and from which side it comes. The broadcast is filmed from closer by. */
  private heard(x: number, y: number): [number, number] {
    const m = this.me(), dx = x - m.x, dy = y - m.y, far = Math.hypot(dx, dy, 60);
    return this.view === "full" ? [100, (Math.random() - 0.5) * 0.7] : [far, (dx * Math.cos(m.yaw) + dy * Math.sin(m.yaw)) / far];
  }

  /** `year` is what the finale writes in the sky. */
  start(at: { x: number; y: number }, size: Firework, place: string, year: number, view?: "full" | "sky") {
    this.at = { x: at.x, y: at.y };
    this.t = 0;
    const m = this.me(), close = Math.hypot(at.x - m.x, at.y - m.y) <= CONFIG.celebrationRange && this.sinceFull >= CONFIG.celebrationCooldown;
    const full = this.view === "full" || (view ? view === "full" : close);
    this.view = full ? "full" : null;
    this.showing = true;
    const shots = CONFIG.shots[size], gap = 0.45, all = Object.keys(EFFECTS) as Effect[];
    const mixed = [...shuffle(all.filter((e) => !this.last.includes(e))), ...shuffle(this.last)];
    // A big round one opens the show, like on the start screen.
    const opener = Math.random() < 0.5 ? "peony" : "twotone", show = [opener as Effect, ...mixed.filter((e) => e !== opener)].slice(0, shots);
    this.last = show.slice(0, 5);
    // Fan out from left to right, scatter, or climb.
    const order = Math.floor(Math.random() * 3), right = new THREE.Vector3(Math.cos(0.8), 0, -Math.sin(0.8));
    // All rockets stand together on the ground and fan out in the air.
    const from = () => ({ x: at.x + (Math.random() - 0.5) * 5, y: at.y + (Math.random() - 0.5) * 5 });
    this.plan = Array.from({ length: shots }, (_, i) => ({ t: 0.2 + i * gap, run: () => {
      const wide = 26 + shots * 5;
      this.sound.whistle(...this.heard(at.x, at.y));
      const { shape, style, colors } = EFFECTS[show[i % show.length]], u = shots > 1 ? i / (shots - 1) - 0.5 : 0, off = order === 0 ? u * wide * 1.3 : (Math.random() - 0.5) * wide, deep = (Math.random() - 0.5) * 24;
      this.fireworks.launch(at.x + right.x * off - right.z * deep, at.y - right.z * off - right.x * deep, order === 2 ? 58 + (u + 0.5) * 44 : 62 + Math.random() * 40,
        i === 0 || i === shots - 1 ? 1.6 : 1 + Math.random() * 0.4, colors[Math.floor(Math.random() * colors.length)], shape(), style, show[i % show.length], from());
    } }));
    let last = 0.2 + shots * gap;
    if (size === "large") {
      last += 0.5;
      this.plan.push({ t: last, run: () => {
        this.sound.whistle(...this.heard(at.x, at.y));
        const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion).setY(0).normalize();
        this.fireworks.launch(at.x, at.y, 84, 1.7, "#ffd36b", writing(String(year), right), undefined, "", from());
      } });
    }
    this.end = celebrationSeconds(size);
    this.banner.replaceChildren(
      Object.assign(document.createElement("strong"), { textContent: "Happy New Year!" }),
      Object.assign(document.createElement("span"), { textContent: `Fireworks at ${place}` }));
    this.banner.className = "full";
    this.banner.hidden = !full;
    if (full) this.sound.bells();
  }

  update(dt: number) {
    this.fireworks.update(dt);
    if (this.view === "full") this.sinceFull = 0; else this.sinceFull += dt;
    if (!this.showing) return;
    this.t += dt;
    if (this.view) this.scenery.buildNext(this.at.x, this.at.y, Infinity, 6);
    while (this.plan.length && this.plan[0].t <= this.t) this.plan.shift()!.run();
    const a = 0.8 + this.t * 0.07, wide = innerWidth > innerHeight, away = (wide ? 138 : 190) - Math.min(1, this.t / 3) * 20; // a phone held upright needs more room at the sides
    this.camera.position.set(this.at.x + Math.sin(a) * away, 22, -this.at.y + Math.cos(a) * away);
    this.camera.lookAt(this.at.x, wide ? 70 : 74, -this.at.y);
    if (this.t >= this.end) { this.view = null; this.showing = false; this.banner.hidden = true; }
  }

  /** Draw the celebration instead of the normal view. */
  render(renderer: THREE.WebGLRenderer) {
    if (!this.view) return;
    const fog = this.scenery.scene.fog as THREE.Fog, { near, far } = fog;
    fog.near = 150;
    fog.far = 900;
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.updateProjectionMatrix();
    // The streets are lit up at night to find one's way; here the sky has to be dark, or the sparks look dull.
    const light = renderer.toneMappingExposure;
    if (this.scenery.mode === "night") renderer.toneMappingExposure = 0.95;
    renderer.render(this.scenery.scene, this.camera);
    renderer.toneMappingExposure = light;
    fog.near = near;
    fog.far = far;
  }
}
