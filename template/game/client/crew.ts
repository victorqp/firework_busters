import * as THREE from "three";
import { CONFIG } from "../shared/config.ts";
import type { Actor } from "../shared/sim.ts";
import type { Round } from "./online.ts";
import type { Surface } from "../shared/surface.ts";
import { COATS, People } from "./people.ts";

const PATROL = new THREE.Color("#22397e"), RASCAL = new THREE.Color("#b3262e"), MAX = 40;

/** The other players. The patrol wears a uniform; rascals look like anybody else, but for the rocket in their rucksack. */
export class Crew {
  private readonly people: People;
  private readonly shown = new Map<string, { x: number; y: number; z: number; yaw: number; phase: number; lost: number }>();
  private readonly tags = new Map<string, HTMLElement>();

  constructor(scene: THREE.Scene, private surface: Surface, private layer: HTMLElement, night: boolean) {
    this.people = new People(scene, MAX, night);
  }

  update(dt: number, sim: Round, me: Actor, camera: THREE.Camera) {
    this.people.begin();
    // On a server, whoever is out of view is not in the list at all.
    for (const [id, el] of this.tags) if (!sim.state.actors.some((a) => a.id === id)) { el.remove(); this.tags.delete(id); this.shown.delete(id); }
    for (const a of sim.state.actors) {
      if (a.id === me.id) continue;
      let s = this.shown.get(a.id);
      if (!s) this.shown.set(a.id, (s = { ...a.pos, z: a.z, yaw: a.yaw, phase: 0, lost: 9 }));
      // Follow smoothly; the rules only know straight steps.
      const k = Math.hypot(a.pos.x - s.x, a.pos.y - s.y) > 8 ? 1 : 1 - Math.exp(-dt * 14);
      s.x += (a.pos.x - s.x) * k;
      s.y += (a.pos.y - s.y) * k;
      s.z = this.surface.height(s.x, s.y, Math.max(a.z, s.z)) ?? a.z;
      s.yaw += Math.atan2(Math.sin(a.yaw - s.yaw), Math.cos(a.yaw - s.yaw)) * (1 - Math.exp(-dt * 9));
      s.phase += a.speed * dt * (a.onBike ? 1.6 : a.speed > CONFIG.disguiseMaxSpeed ? 1.9 : 3.3);
      // A name stays for a second after losing sight, so it does not flicker behind lamp posts.
      s.lost = sim.sees(me, a) ? 0 : s.lost + dt;
      const known = s.lost < 1;
      this.tag(a, s, known, known && (sim.suspects(me, a) || sim.rucksack(a)), me, camera);
      if (Math.hypot(s.x - me.pos.x, s.y - me.pos.y) > 260) continue;

      const seed = [...a.id].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 99991, 7);
      this.people.add({ x: s.x, y: s.y, z: s.z, heading: s.yaw + Math.PI / 2, speed: a.speed, phase: s.phase, seed, look: sim.uniform(a) ? "patrol" : "walk", pack: sim.rucksack(a), bike: a.onBike, crouch: a.igniting !== null,
        coat: sim.uniform(a) ? PATROL : known && (a.role === me.role || sim.suspects(me, a) || sim.rucksack(a)) ? RASCAL : COATS[seed % COATS.length] });
    }
    this.people.end();
  }

  private tag(a: Actor, s: { x: number; y: number; z: number }, known: boolean, loaded: boolean, me: Actor, camera: THREE.Camera) {
    let el = this.tags.get(a.id);
    if (!known) { el?.classList.remove("on"); return; }
    if (!el) {
      el = document.createElement("div");
      el.className = a.role === me.role ? "ally" : "foe";
      // Colour alone is not enough for everybody, so the teams also have a sign.
      el.innerHTML = `<svg viewBox="0 0 24 24"><use href="#i-${a.role === "patrol" ? "badge" : "rocket"}"/></svg><span></span><i><svg viewBox="0 0 24 24"><use href="#i-spark"/></svg></i>`;
      el.querySelector("span")!.textContent = a.name;
      this.layer.append(el);
      this.tags.set(a.id, el);
    }
    const p = new THREE.Vector3(s.x, s.z + 2.05, -s.y).project(camera), seen = p.z < 1 && Math.abs(p.x) < 1.1 && Math.abs(p.y) < 1.1;
    el.classList.toggle("on", seen);
    el.classList.toggle("loaded", loaded);
    // Red is for danger, or for whoever may be caught right now; a rascal with empty hands is grey.
    el.classList.toggle("idle", a.role === "rascal" && a.role !== me.role && !loaded);
    if (seen) el.style.transform = `translate(-50%, -100%) translate(${((p.x + 1) / 2) * innerWidth}px, ${((1 - p.y) / 2) * innerHeight}px)`;
  }
}
