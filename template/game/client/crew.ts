import * as THREE from "three";
import type { Actor } from "../shared/sim.ts";
import type { Round } from "./online.ts";
import type { Surface } from "../shared/surface.ts";
import { COAT_COLORS, PEOPLE, vehicleMaterials } from "./vehicles.ts";

const PATROL = new THREE.Color("#e6ea3c"), RASCAL = new THREE.Color("#b3262e"), MAX = 40;

/** The other players. Until they are recognised they look like anybody else in the street. */
export class Crew {
  private readonly parts: Record<"coat" | "head" | "leg" | "bike", THREE.InstancedMesh>;
  private readonly shown = new Map<string, { x: number; y: number; z: number; yaw: number; phase: number; lost: number }>();
  private readonly tags = new Map<string, HTMLElement>();

  constructor(scene: THREE.Scene, private surface: Surface, private layer: HTMLElement, night: boolean) {
    const m = vehicleMaterials(night), make = (g: THREE.BufferGeometry, mat: THREE.Material, per = 1) => {
      const mesh = new THREE.InstancedMesh(g, mat, MAX * per);
      mesh.frustumCulled = false;
      mesh.count = 0;
      mesh.castShadow = true;
      scene.add(mesh);
      return mesh;
    };
    this.parts = { coat: make(PEOPLE.coat, m.paint), head: make(PEOPLE.head, m.skin), leg: make(PEOPLE.leg, m.trousers, 2), bike: make(PEOPLE.bike, m.dark) };
  }

  update(dt: number, sim: Round, me: Actor, camera: THREE.Camera) {
    const mat = new THREE.Matrix4(), q = new THREE.Quaternion(), turn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), side = new THREE.Vector3(0, 0, 1), one = new THREE.Vector3(1, 1, 1), pos = new THREE.Vector3();
    let n = 0, legs = 0, bikes = 0;
    // On a server, whoever is out of view is not in the list at all.
    for (const [id, el] of this.tags) if (!sim.state.actors.some((a) => a.id === id)) { el.remove(); this.tags.delete(id); this.shown.delete(id); }
    for (const a of sim.state.actors) {
      if (a.id === me.id) continue;
      let s = this.shown.get(a.id);
      if (!s) this.shown.set(a.id, (s = { ...a.pos, z: a.z, yaw: a.yaw, phase: n, lost: 9 }));
      // Follow smoothly; the rules only know straight steps.
      const k = Math.hypot(a.pos.x - s.x, a.pos.y - s.y) > 8 ? 1 : 1 - Math.exp(-dt * 14);
      s.x += (a.pos.x - s.x) * k;
      s.y += (a.pos.y - s.y) * k;
      s.z = this.surface.height(s.x, s.y, Math.max(a.z, s.z)) ?? a.z;
      s.yaw += Math.atan2(Math.sin(a.yaw - s.yaw), Math.cos(a.yaw - s.yaw)) * (1 - Math.exp(-dt * 9));
      s.phase += a.speed * dt * (a.onBike ? 1.6 : a.speed > 2 ? 2.6 : 4.4);
      // A name stays for a second after losing sight, so it does not flicker behind lamp posts.
      s.lost = sim.sees(me, a) ? 0 : s.lost + dt;
      const known = s.lost < 1;
      this.tag(a, s, known, sim.suspects(me, a) || (known && a.role === me.role && Boolean(a.carrying)), me, camera);
      if (Math.hypot(s.x - me.pos.x, s.y - me.pos.y) > 260) continue;

      q.setFromAxisAngle(up, s.yaw + Math.PI / 2);
      const lift = a.onBike ? 0.12 : 0, crouch = a.igniting !== null ? -0.35 : 0;
      this.parts.coat.setMatrixAt(n, mat.compose(pos.set(s.x, s.z + lift + crouch, -s.y), q, one));
      this.parts.coat.setColorAt(n, known ? (a.role === "patrol" ? PATROL : RASCAL) : COAT_COLORS[[...a.id].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % COAT_COLORS.length]);
      this.parts.head.setMatrixAt(n++, mat.compose(pos.set(s.x, s.z + lift + crouch, -s.y), q, one));
      for (const leg of [1, -1]) {
        pos.set(a.onBike ? -0.05 : 0, 0.84, leg * 0.1).applyQuaternion(q).add(new THREE.Vector3(s.x, s.z + lift, -s.y));
        turn.setFromAxisAngle(side, a.onBike ? Math.sin(s.phase) * leg * 0.35 + 0.45 : Math.sin(s.phase) * leg * Math.min(0.85, a.speed * 0.28));
        this.parts.leg.setMatrixAt(legs++, mat.compose(pos, q.clone().multiply(turn), one));
      }
      if (a.onBike) this.parts.bike.setMatrixAt(bikes++, mat.compose(pos.set(s.x, s.z, -s.y), q, one));
    }
    this.parts.coat.count = this.parts.head.count = n;
    this.parts.leg.count = legs;
    this.parts.bike.count = bikes;
    for (const p of Object.values(this.parts)) p.instanceMatrix.needsUpdate = true;
    if (this.parts.coat.instanceColor) this.parts.coat.instanceColor.needsUpdate = true;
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
    if (seen) el.style.transform = `translate(-50%, -100%) translate(${((p.x + 1) / 2) * innerWidth}px, ${((1 - p.y) / 2) * innerHeight}px)`;
  }
}
