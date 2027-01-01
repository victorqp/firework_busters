import * as THREE from "three";
import { Fireworks } from "./fireworks.ts";
import type { Scenery } from "./scene.ts";

/** Seconds after the start: [time, sideways, distance ahead, height, size]. The first one reveals the title. */
const SHOW: [number, number, number, number, number][] = [
  [0.9, 0, 170, 95, 1.5], [2.3, -75, 210, 80, 1], [2.6, 80, 220, 88, 1], [3.1, -35, 250, 110, 1.2], [3.4, 45, 190, 72, 0.9],
];
const TITLE = 2.1, MENU = 3.9;

/** Opening flight over the real neighbourhood at night. Runs behind the start screen until stopped. */
export class Intro {
  private t = 0;
  /** True while something covers the whole screen: then the phone has better things to do. */
  resting = false;
  private fired = 0;
  private next = 7;
  private goal: { x: number; y: number };
  private at: { x: number; y: number };
  private readonly fireworks: Fireworks;
  private readonly camera = new THREE.PerspectiveCamera(60, 1, 0.5, 2500);
  private readonly calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  private readonly fog: { near: number; far: number };

  constructor(private renderer: THREE.WebGLRenderer, readonly scenery: Scenery, at: { x: number; y: number }, private root: HTMLElement) {
    this.at = { x: at.x, y: at.y };
    this.goal = this.at;
    this.fireworks = new Fireworks(scenery.scene);
    const fog = scenery.scene.fog as THREE.Fog;
    this.fog = { near: fog.near, far: fog.far };
    fog.near = 150;
    fog.far = 1100;
    for (let i = 0; i < 10; i++) scenery.buildNext(at.x, at.y);
    root.classList.add("playing");
    if (this.calm) this.skip();
    root.addEventListener("pointerdown", this.skip);
    addEventListener("keydown", this.skip);
    let last = performance.now();
    renderer.setAnimationLoop((now) => { this.frame(Math.max(0, Math.min(0.05, (now - last) / 1000))); last = now; });
  }

  /** Glide to another part of the map. */
  flyTo(at: { x: number; y: number }) { this.goal = { x: at.x, y: at.y }; }

  /** Jump straight to the menu. */
  private skip = () => {
    if (this.t >= MENU) return;
    this.t = MENU;
    this.fired = SHOW.length;
  };

  private frame(dt: number) {
    if (this.resting) return;
    this.t += dt;
    const { t, at, camera } = this;
    const glide = 1 - Math.exp(-2.2 * dt);
    at.x += (this.goal.x - at.x) * glide;
    at.y += (this.goal.y - at.y) * glide;
    this.scenery.buildNext(this.goal.x, this.goal.y, 720, 8);
    this.root.classList.toggle("title", t >= TITLE);
    this.root.classList.toggle("menu", t >= MENU);

    // Dive from high above, level out over the roofs, then keep circling slowly.
    const dive = 1 - (1 - Math.min(1, t / 4.5)) ** 3, turn = 0.6 + dive * 0.7 + (this.calm ? 0 : t * 0.018);
    const radius = 330 - dive * 190, height = 300 - dive * 252;
    camera.position.set(at.x + Math.sin(turn) * radius, height, -at.y + Math.cos(turn) * radius);
    camera.lookAt(at.x, 5 + dive * 38, -at.y);
    const roll = Math.sin(Math.min(1, t / 4.5) * Math.PI) * 0.12;
    camera.rotateZ(roll);

    const shoot = (side: number, ahead: number, h: number, size: number) => {
      const s = Math.sin(turn), c = Math.cos(turn);
      this.fireworks.launch(at.x + s * (radius - ahead - 60) + c * side, at.y - c * (radius - ahead - 60) + s * side, h, size);
    };
    while (this.fired < SHOW.length && t >= SHOW[this.fired][0]) shoot(...(SHOW[this.fired++].slice(1) as [number, number, number, number]));
    if (!this.calm && t > this.next) {
      this.next = t + 2.5 + Math.random() * 3;
      shoot((Math.random() - 0.5) * 220, 150 + Math.random() * 140, 70 + Math.random() * 45, 0.8 + Math.random() * 0.5);
    }
    this.fireworks.update(dt);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    this.renderer.setSize(innerWidth, innerHeight, false);
    this.renderer.render(this.scenery.scene, camera);
  }

  /** End the show and hand the scenery back in its normal state. */
  stop() {
    this.renderer.setAnimationLoop(null);
    this.root.removeEventListener("pointerdown", this.skip);
    removeEventListener("keydown", this.skip);
    this.fireworks.dispose();
    Object.assign(this.scenery.scene.fog!, this.fog);
  }
}
