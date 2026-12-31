import * as THREE from "three";

const COLORS = ["#ffc24a", "#ff5a4a", "#6fb7ff", "#8dff9a", "#ff8be0", "#fff1c9"];
const TRAIL = 5, LIFE = 2.8;

/** Directions of the sparks; length 1 reaches the normal radius. */
export type Shape = THREE.Vector3[];

export function ball(sparks = 180): Shape {
  return Array.from({ length: sparks }, (_, i) => {
    const h = 1 - (2 * (i + 0.5)) / sparks, a = i * 2.39996, r = Math.sqrt(1 - h * h);
    return new THREE.Vector3(Math.cos(a) * r, h, Math.sin(a) * r).multiplyScalar(0.9 + Math.random() * 0.2);
  });
}

/** A ring around a small core, tilted at random. */
export function ring(): Shape {
  const tilt = new THREE.Euler(Math.random() * 1.2 - 0.6, 0, Math.random() * 1.2 - 0.6);
  const edge = Array.from({ length: 90 }, (_, i) => new THREE.Vector3(Math.cos((i / 45) * Math.PI), 0, Math.sin((i / 45) * Math.PI)).applyEuler(tilt));
  return [...edge, ...ball(60).map((v) => v.multiplyScalar(0.45))];
}

const tilted = (points: [number, number][], thick = 0): Shape => {
  // Towards the camera of the celebration, give or take a little.
  const turn = new THREE.Euler(0, 0.95 + (Math.random() - 0.5) * 0.7, 0);
  return points.map(([x, y]) => new THREE.Vector3(x, y, (Math.random() - 0.5) * thick).applyEuler(turn));
};
/** Long drooping arms, like a palm tree. */
export function palm(): Shape {
  const arms = 9 + Math.floor(Math.random() * 4);
  return Array.from({ length: arms }, (_, a) => Array.from({ length: 16 }, (_, i) => {
    const t = 0.25 + (i / 15) * 0.95, dir = (a / arms) * Math.PI * 2;
    return new THREE.Vector3(Math.cos(dir) * t * 0.85, 0.55 * t + 0.12, Math.sin(dir) * t * 0.85);
  })).flat();
}
/** Two or three balls inside each other. */
export function shells(): Shape { return [...ball(150), ...ball(70).map((v) => v.multiplyScalar(0.58)), ...ball(26).map((v) => v.multiplyScalar(0.25))]; }
export function heart(): Shape {
  return tilted(Array.from({ length: 110 }, (_, i) => { const t = (i / 110) * Math.PI * 2; return [(16 * Math.sin(t) ** 3) / 17, (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) / 17]; }), 0.06);
}
export function star(): Shape {
  const corner = (k: number): [number, number] => { const r = k % 2 ? 0.42 : 1.08, a = Math.PI / 2 + (k * Math.PI) / 5; return [Math.cos(a) * r, Math.sin(a) * r]; };
  return tilted(Array.from({ length: 10 }, (_, k) => Array.from({ length: 13 }, (_, i): [number, number] => { const [a, b] = [corner(k), corner(k + 1)], t = i / 13; return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; })).flat(), 0.06);
}
/** A spinning galaxy: three bent arms in a tilted disc. */
export function spiral(): Shape {
  const tilt = new THREE.Euler(0.5 + Math.random() * 0.5, 0, Math.random() * 0.8 - 0.4);
  return Array.from({ length: 150 }, (_, i) => { const t = (i % 50) / 50, a = Math.floor(i / 50) * 2.094 + t * 3.6; return new THREE.Vector3(Math.cos(a) * (0.15 + t), 0, Math.sin(a) * (0.15 + t)).applyEuler(tilt); });
}
/** Three rings crossing like the paths of an atom. */
export function atom(): Shape {
  return [0, 1, 2].flatMap((k) => { const tilt = new THREE.Euler(1.1, 0, (k * Math.PI) / 3 * 2); return Array.from({ length: 60 }, (_, i) => new THREE.Vector3(Math.cos(i / 9.55), 0, Math.sin(i / 9.55)).applyEuler(tilt)); });
}
/** A narrow fountain that shoots up. */
export function comet(): Shape {
  return Array.from({ length: 130 }, () => { const a = Math.random() * 6.28, r = Math.random() * 0.34; return new THREE.Vector3(Math.cos(a) * r, 0.35 + Math.random() * 1.1, Math.sin(a) * r); });
}

/** How the sparks behave: how fast they stop, how heavy they are, how long they burn, how much they flicker, and a second colour. */
export interface Style { drag: number; fall: number; life: number; flicker: number; second?: string }
const PLAIN: Style = { drag: 1.7, fall: 1.5, life: LIFE, flicker: 0.25 };
export type Effect = "peony" | "twotone" | "willow" | "crackle" | "palm" | "ring" | "atom" | "spiral" | "heart" | "star" | "comet";
export const EFFECTS: Record<Effect, { shape: () => Shape; style: Style; colors: string[] }> = {
  peony: { shape: () => ball(), style: PLAIN, colors: ["#ff4b3e", "#6fb7ff", "#ff8be0", "#8dff9a"] },
  twotone: { shape: shells, style: { ...PLAIN, second: "#6fb7ff" }, colors: ["#ff4b3e", "#ffc24a", "#ff8be0"] },
  // Golden rain that hangs in the air and slowly comes down.
  willow: { shape: () => ball(150), style: { drag: 2.3, fall: 3.1, life: 3.5, flicker: 0.1 }, colors: ["#ffb84a", "#ffd98a"] },
  crackle: { shape: () => ball(220), style: { drag: 2.6, fall: 0.8, life: 2.6, flicker: 0.95 }, colors: ["#fff6df", "#ffe08a", "#cfe6ff"] },
  palm: { shape: palm, style: { drag: 1.4, fall: 4.2, life: 3, flicker: 0.15 }, colors: ["#ffa02e", "#8dff9a", "#ff6a4a"] },
  ring: { shape: ring, style: { ...PLAIN, second: "#fff1c9" }, colors: ["#6fb7ff", "#ff8be0", "#8dff9a"] },
  atom: { shape: atom, style: PLAIN, colors: ["#8dff9a", "#6fb7ff", "#c79bff"] },
  spiral: { shape: spiral, style: { ...PLAIN, second: "#ff8be0" }, colors: ["#c79bff", "#6fb7ff", "#ffc24a"] },
  heart: { shape: heart, style: { ...PLAIN, fall: 1.1 }, colors: ["#ff3f63", "#ff8be0"] },
  star: { shape: star, style: { ...PLAIN, fall: 1.1 }, colors: ["#ffd24f", "#fff1c9"] },
  comet: { shape: comet, style: { drag: 1.3, fall: 3, life: 2.8, flicker: 0.5 }, colors: ["#ffd9a0", "#ff8a5c", "#cfe6ff"] },
};

/** Letters made of sparks, readable for a viewer whose right-hand side is `right`. */
export function writing(text: string, right: THREE.Vector3): Shape {
  const el = document.createElement("canvas");
  el.width = 96; el.height = 32;
  const c = el.getContext("2d", { willReadFrequently: true })!;
  c.font = "900 32px system-ui, sans-serif";
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillStyle = "#fff";
  c.fillText(text, 48, 17, 94);
  const px = c.getImageData(0, 0, 96, 32).data, out: Shape = [];
  for (let y = 0; y < 32; y += 2) for (let x = 0; x < 96; x += 2)
    if (px[(y * 96 + x) * 4 + 3] > 128) out.push(right.clone().multiplyScalar((x - 48) / 26).setY((16 - y) / 26));
  return out;
}

/** Every spark is drawn a few times with a small delay, which gives it a tail. The motion runs on the GPU. */
const vertexShader = `
  attribute vec3 vel; attribute float lag;
  uniform float t, px, drag, fall, life, flicker; varying float glow; varying float outer;
  void main() {
    float a = max(0.0, t - lag * 0.06);
    vec3 p = vel * (1.0 - exp(-drag * a)) / drag - vec3(0.0, fall * a * a, 0.0);
    outer = clamp(length(vel) / 26.0, 0.0, 1.0);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    float fade = clamp(1.0 - a / life, 0.0, 1.0);
    float twinkle = 1.0 - flicker * (0.5 - 0.5 * sin(t * 22.0 + vel.x * 9.0 + vel.z * 5.0));
    glow = fade * (1.0 - lag * 0.17) * mix(1.0, twinkle, smoothstep(0.3, 1.2, a));
    gl_PointSize = clamp(px * (1.1 - lag * 0.14) / -mv.z, 1.0, 40.0);
    gl_Position = projectionMatrix * mv;
  }`;
const fragmentShader = `
  uniform vec3 color, second; uniform float t, day; varying float glow; varying float outer;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    float s = max(0.0, 1.0 - d);
    vec3 c = mix(vec3(1.0, 0.97, 0.9), mix(second, color, smoothstep(0.45, 0.75, outer)), smoothstep(0.0, 0.5, t));
    gl_FragColor = day > 0.5 ? vec4(c * 0.85, min(1.0, glow * s * 2.5)) : vec4(c * glow * s * 2.0, 1.0);
  }`;

interface Shot { from: THREE.Vector3; height: number; rise: number; color: THREE.Color; big: number; shape: Shape; style: Style; effect: Effect | ""; t: number; tail: THREE.Points; burst: THREE.Points | null }

/** Rockets that rise, burst and light up the surroundings. */
export class Fireworks {
  private shots: Shot[] = [];
  private readonly flash = new THREE.PointLight("#fff", 0, 420, 1.1);
  private readonly tailMat = new THREE.PointsMaterial({ color: "#ffd9a0", size: 0.9, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  /** Called at the moment a rocket bursts, for sound and other effects. */
  onBurst: (at: THREE.Vector3, effect: Effect | "", big: number) => void = () => {};

  constructor(private scene: THREE.Scene, private day = false) { scene.add(this.flash); }

  launch(x: number, y: number, height = 70, big = 1, color = COLORS[Math.floor(Math.random() * COLORS.length)], shape = ball(), style = PLAIN, effect: Effect | "" = "") {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(16 * 3), 3));
    const tail = new THREE.Points(g, this.tailMat);
    tail.frustumCulled = false;
    this.scene.add(tail);
    this.shots.push({ from: new THREE.Vector3(x, 0, -y), height, rise: 1.2, color: new THREE.Color(color), big, shape, style, effect, t: 0, tail, burst: null });
  }

  private explode(s: Shot) {
    const sparks = s.shape.length, vel = new Float32Array(sparks * TRAIL * 3), lag = new Float32Array(sparks * TRAIL);
    for (let i = 0; i < sparks; i++) {
      const v = s.shape[i], speed = s.big * 34;
      for (let k = 0; k < TRAIL; k++) {
        const o = i * TRAIL + k;
        vel.set([v.x * speed, v.y * speed, v.z * speed], o * 3);
        lag[o] = k;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(vel.length), 3));
    g.setAttribute("vel", new THREE.BufferAttribute(vel, 3));
    g.setAttribute("lag", new THREE.BufferAttribute(lag, 1));
    s.burst = new THREE.Points(g, new THREE.ShaderMaterial({
      vertexShader, fragmentShader, transparent: true, depthWrite: false,
      // Adding light does not show against a bright sky, so by day the sparks are painted instead.
      blending: this.day ? THREE.NormalBlending : THREE.AdditiveBlending,
      uniforms: { day: { value: this.day ? 1 : 0 }, t: { value: 0 }, px: { value: innerHeight * 1.6 }, color: { value: s.color }, second: { value: new THREE.Color(s.style.second ?? s.color) }, drag: { value: s.style.drag }, fall: { value: s.style.fall }, life: { value: s.style.life }, flicker: { value: s.style.flicker } } }));
    s.burst.position.set(s.from.x, s.height, s.from.z);
    s.burst.frustumCulled = false;
    this.scene.add(s.burst);
    this.flash.position.copy(s.burst.position);
    this.flash.color.copy(s.color).lerp(new THREE.Color("#fff"), 0.4);
    this.flash.intensity = 900 * s.big;
    this.onBurst(s.burst.position, s.effect, s.big);
  }

  update(dt: number) {
    this.flash.intensity *= Math.exp(-2.6 * dt);
    this.shots = this.shots.filter((s) => {
      s.t += dt;
      const p = s.tail.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        const u = Math.max(0, Math.min(1, (s.t - i * 0.022) / s.rise)), e = 1 - (1 - u) * (1 - u);
        p.setXYZ(i, s.from.x + Math.sin(u * 9 + i) * 0.25, s.from.y + e * s.height, s.from.z);
      }
      p.needsUpdate = true;
      if (s.t >= s.rise && !s.burst) { this.explode(s); s.tail.visible = false; }
      if (s.burst) (s.burst.material as THREE.ShaderMaterial).uniforms.t.value = s.t - s.rise;
      if (s.t < s.rise + s.style.life + 0.4) return true;
      this.drop(s);
      return false;
    });
  }

  private drop(s: Shot) {
    this.scene.remove(s.tail);
    s.tail.geometry.dispose();
    if (!s.burst) return;
    this.scene.remove(s.burst);
    s.burst.geometry.dispose();
    (s.burst.material as THREE.Material).dispose();
  }

  dispose() {
    this.shots.forEach((s) => this.drop(s));
    this.shots = [];
    this.scene.remove(this.flash);
    this.tailMat.dispose();
  }
}
