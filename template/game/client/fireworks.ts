import * as THREE from "three";

const COLORS = ["#ffc24a", "#ff5a4a", "#6fb7ff", "#8dff9a", "#ff8be0", "#fff1c9"];
const TRAIL = 12, LIFE = 3.1, RISE = 1.25, TAIL = 40;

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
export function shells(): Shape { return [...ball(230), ...ball(90).map((v) => v.multiplyScalar(0.58)), ...ball(26).map((v) => v.multiplyScalar(0.25))]; }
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
/** A fountain that shoots up, bends over and rains down. */
export function comet(): Shape {
  return Array.from({ length: 130 }, () => { const a = Math.random() * 6.28, r = 0.08 + Math.random() * 0.5; return new THREE.Vector3(Math.cos(a) * r, 0.45 + Math.random() * 0.75, Math.sin(a) * r); });
}

/** How the sparks behave: how fast they stop, how heavy they are, how long they burn, how much they flicker, the colour they
 * turn into, how long a tail they draw (seconds) and how unlike each other they are; figures need them to be alike. */
export interface Style { drag: number; fall: number; life: number; flicker: number; second?: string; tail?: number; loose?: number; /** Share of the sparks that glitter: short white flashes, each at its own moment. */ glitter?: number }
const PLAIN: Style = { drag: 1.7, fall: 1.5, life: LIFE, flicker: 0.35 }, NEAT: Style = { ...PLAIN, loose: 0.02, tail: 0.28 };
export type Effect = "peony" | "twotone" | "willow" | "crackle" | "palm" | "ring" | "atom" | "spiral" | "heart" | "star" | "comet";
export const EFFECTS: Record<Effect, { shape: () => Shape; style: Style; colors: string[] }> = {
  peony: { shape: () => ball(280), style: { ...PLAIN, second: "#ffb84a", loose: 0.05, tail: 0.4, glitter: 0.35 }, colors: ["#ff4b3e", "#6fb7ff", "#ff8be0", "#8dff9a"] },
  twotone: { shape: shells, style: { ...PLAIN, second: "#6fb7ff", loose: 0.05, tail: 0.4 }, colors: ["#ff4b3e", "#ffc24a", "#ff8be0"] },
  // Golden rain that hangs in the air and slowly comes down.
  willow: { shape: () => ball(150), style: { drag: 2, fall: 3.4, life: 3.4, flicker: 0.15, second: "#ff8a2e", tail: 1.1, loose: 0.2, glitter: 0.4 }, colors: ["#ffb84a", "#ffd98a"] },
  crackle: { shape: () => ball(110), style: { drag: 2.4, fall: 0.8, life: 2.9, flicker: 1, tail: 0.3, loose: 0.3, glitter: 0.9 }, colors: ["#fff6df", "#ffe08a", "#cfe6ff"] },
  palm: { shape: palm, style: { drag: 1.5, fall: 4.8, life: 3.1, flicker: 0.2, second: "#ffd98a", tail: 0.9, loose: 0.06 }, colors: ["#ffa02e", "#8dff9a", "#ff6a4a"] },
  ring: { shape: ring, style: { ...NEAT, second: "#fff1c9" }, colors: ["#6fb7ff", "#ff8be0", "#8dff9a"] },
  atom: { shape: atom, style: { ...NEAT, second: "#fff1c9" }, colors: ["#8dff9a", "#6fb7ff", "#c79bff"] },
  spiral: { shape: spiral, style: { ...NEAT, second: "#ff8be0" }, colors: ["#c79bff", "#6fb7ff", "#ffc24a"] },
  heart: { shape: heart, style: { ...NEAT, fall: 0.8 }, colors: ["#ff3f63", "#ff8be0"] },
  star: { shape: star, style: { ...NEAT, fall: 0.8 }, colors: ["#ffd24f", "#fff1c9"] },
  comet: { shape: comet, style: { drag: 1.5, fall: 7.5, life: 3.1, flicker: 0.6, second: "#ff6a2e", tail: 0.7, loose: 0.25, glitter: 0.3 }, colors: ["#ffd9a0", "#ff8a5c", "#cfe6ff"] },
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

/**
 * Every spark is drawn many times, each a little later than the one before, which gives it a tail. It bursts out fast,
 * slows down in the air and only then sinks. The motion runs on the GPU. `lag` is the place in the tail from 0 to 1;
 * -1 is the flash in the middle and -2 the smoke it lights up.
 */
const vertexShader = `
  attribute vec3 vel; attribute float lag, luck;
  uniform float t, px, drag, fall, life, flicker, tail, loose, big, glitter;
  varying float glow, heat, turn, kind, flash;
  void main() {
    kind = lag; heat = 0.0; turn = 0.0; flash = 0.0;
    if (lag < -0.5) {
      vec4 mid = modelViewMatrix * vec4(0.0, lag < -1.5 ? t * 0.6 : 0.0, 0.0, 1.0);
      bool smoke = lag < -1.5;
      glow = smoke ? smoothstep(0.1, 0.7, t) * (1.0 - smoothstep(0.9, life, t)) : exp(-t * 6.5) * smoothstep(0.0, 0.03, t);
      gl_PointSize = clamp(px * big * (smoke ? 22.0 + 16.0 * (1.0 - exp(-t)) : 16.0 + 60.0 * t) / -mid.z, 1.0, 480.0);
      gl_Position = projectionMatrix * mid;
      return;
    }
    float mine = life * (1.0 - loose * 1.4 * luck), a = max(0.0, t - lag * tail * smoothstep(0.0, 0.5, t));
    // Out at once, then slower and slower: the ball opens in front of one's eyes.
    float slow = drag * 0.78, spread = 1.0 + loose * (fract(luck * 7.31) - 0.5);
    vec3 p = vel * spread * (1.0 - exp(-slow * a)) / drag;
    float sink = max(0.0, a - 0.35);
    p.y -= fall * sink * sink;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    float age = clamp(t / mine, 0.0, 1.0);
    turn = clamp(age * 1.5 - 0.35 + (luck - 0.5) * 0.35, 0.0, 1.0);
    heat = exp(-t * 5.5) * (1.0 - lag);
    float blink = 0.5 + 0.5 * sin(t * (17.0 + luck * 15.0) + luck * 40.0);
    // Sparks twinkle more the closer they are to going out, each at its own moment.
    float twinkle = 1.0 - flicker * smoothstep(0.35, 0.8, age) * (1.0 - blink * blink);
    // While they are still close together they would add up to one white blot.
    glow = mix(0.10, 1.0, smoothstep(0.0, 0.55, t)) * (1.0 - smoothstep(0.62, 1.0, age)) * pow(1.0 - lag, 1.3) * twinkle;
    kind = lag;
    if (fract(luck * 5.71) < glitter) {
      // From the moment the ball has opened: dark most of the time, then a short bright flash.
      float from = smoothstep(0.22, 0.4, age + luck * 0.1), beat = fract(t * (3.5 + luck * 4.5) + luck * 23.0);
      flash = from * smoothstep(0.0, 0.05, beat) * (1.0 - smoothstep(0.12, 0.3, beat)) * (1.0 - lag) * (1.0 - smoothstep(0.85, 1.0, age));
      glow *= mix(1.0, 0.3, from);
      glow += flash * (lag < 0.01 ? 1.5 : 0.0);
    }
    gl_PointSize = clamp(px * mix(1.3, 0.5, lag) * mix(1.25, 0.8, age) * (1.0 + (lag < 0.01 ? flash * 0.4 : 0.0)) / -mv.z, 1.0, 40.0);
    gl_Position = projectionMatrix * mv;
  }`;
const fragmentShader = `
  uniform vec3 color, second; uniform float day; varying float glow, heat, turn, kind, flash;
  void main() {
    float s = max(0.0, 1.0 - length(gl_PointCoord - 0.5) * 2.0);
    vec3 c; float shine;
    if (kind < -1.5) { c = mix(color, vec3(0.5), 0.6); shine = glow * s * s * 0.055; }
    else if (kind < -0.5) { c = mix(vec3(1.0, 0.96, 0.88), color, 0.35); shine = glow * s * s * 1.1; }
    else {
      // White hot, then its own colour, then the second one, and embers at the end of the tail.
      c = mix(color, second, smoothstep(0.25, 0.8, turn));
      c = mix(c, vec3(0.75, 0.20, 0.05), kind * 0.55 + smoothstep(0.85, 1.0, turn) * 0.4);
      c = mix(c, vec3(1.0, 0.97, 0.9), clamp(max(heat, flash), 0.0, 0.85));
      shine = glow * (s * s * 1.6 + pow(s, 6.0) * 1.8);
    }
    gl_FragColor = day > 0.5 ? vec4(c * (kind < -1.5 ? 0.6 : 0.85), min(1.0, shine * (kind < -0.5 ? 2.0 : 1.6))) : vec4(c * shine, 1.0);
  }`;

interface Shot { /** Below the place of the burst, and where on the ground the rocket leaves. */ from: THREE.Vector3; ground: THREE.Vector3; height: number; rise: number; color: THREE.Color; big: number; shape: Shape; style: Style; effect: Effect | ""; t: number; tail: THREE.Points; burst: THREE.Points | null }

/** A soft round dot, or the sparks of a tail would be little squares. */
function dot(): THREE.Texture {
  const n = 32, data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const v = Math.max(0, 1 - Math.hypot(x + 0.5 - n / 2, y + 0.5 - n / 2) / (n / 2)) ** 1.6 * 255; data.set([v, v, v, 255], (y * n + x) * 4); }
  const t = new THREE.DataTexture(data, n, n);
  t.needsUpdate = true;
  return t;
}

/** Rockets that rise, burst and light up the surroundings. */
export class Fireworks {
  private shots: Shot[] = [];
  private readonly flash = new THREE.PointLight("#fff", 0, 420, 1.1);
  private readonly tailMat = new THREE.PointsMaterial({ size: 2.4, vertexColors: true, map: dot(), transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  /** Called at the moment a rocket bursts, for sound and other effects. */
  onBurst: (at: THREE.Vector3, effect: Effect | "", big: number) => void = () => {};

  constructor(private scene: THREE.Scene, private day = false) { scene.add(this.flash); }

  launch(x: number, y: number, height = 70, big = 1, color = COLORS[Math.floor(Math.random() * COLORS.length)], shape = ball(), style = NEAT, effect: Effect | "" = "", ground?: { x: number; y: number }) {
    // Nothing flies straight up: without a place of its own the rocket leaves from a little to the side.
    const lean = Math.random() * 6.28, away = height * (0.14 + Math.random() * 0.12);
    ground ??= { x: x + Math.cos(lean) * away, y: y + Math.sin(lean) * away };
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(TAIL * 3), 3));
    // A bright head, and behind it gold that cools down to red.
    const cool = new Float32Array(TAIL * 3), c = new THREE.Color();
    for (let i = 0; i < TAIL; i++) { const u = i / (TAIL - 1); c.set("#fff3d6").lerp(new THREE.Color("#ff8a2e"), Math.min(1, u * 2.2)).multiplyScalar((1 - u) ** 1.7); cool.set([c.r, c.g, c.b], i * 3); }
    g.setAttribute("color", new THREE.BufferAttribute(cool, 3));
    const tail = new THREE.Points(g, this.tailMat);
    tail.frustumCulled = false;
    this.scene.add(tail);
    this.shots.push({ from: new THREE.Vector3(x, 0, -y), ground: new THREE.Vector3(ground.x, 0, -ground.y), height, rise: RISE, color: new THREE.Color(color), big, shape, style, effect, t: 0, tail, burst: null });
  }

  private explode(s: Shot) {
    const sparks = s.shape.length, points = sparks * TRAIL + 2, vel = new Float32Array(points * 3), lag = new Float32Array(points), luck = new Float32Array(points), speed = s.big * 42;
    for (let i = 0; i < sparks; i++) {
      const v = s.shape[i], own = Math.random();
      for (let k = 0; k < TRAIL; k++) {
        const o = i * TRAIL + k;
        vel.set([v.x * speed, v.y * speed, v.z * speed], o * 3);
        lag[o] = k / TRAIL;
        luck[o] = own;
      }
    }
    lag[points - 2] = -1; lag[points - 1] = -2;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(vel.length), 3));
    g.setAttribute("vel", new THREE.BufferAttribute(vel, 3));
    g.setAttribute("lag", new THREE.BufferAttribute(lag, 1));
    g.setAttribute("luck", new THREE.BufferAttribute(luck, 1));
    s.burst = new THREE.Points(g, new THREE.ShaderMaterial({
      vertexShader, fragmentShader, transparent: true, depthWrite: false,
      // Adding light does not show against a bright sky, so by day the sparks are painted instead.
      blending: this.day ? THREE.NormalBlending : THREE.AdditiveBlending,
      uniforms: { glitter: { value: s.style.glitter ?? 0 }, day: { value: this.day ? 1 : 0 }, t: { value: 0 }, px: { value: innerHeight * 1.6 }, tail: { value: s.style.tail ?? 0.5 }, loose: { value: s.style.loose ?? 0.14 }, big: { value: s.big }, color: { value: s.color }, second: { value: new THREE.Color(s.style.second ?? s.color) }, drag: { value: s.style.drag }, fall: { value: s.style.fall }, life: { value: s.style.life }, flicker: { value: s.style.flicker } } }));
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
        // Slower towards the top; what falls behind drifts apart. After the burst the tail burns out.
        const late = i * 0.016, u = Math.max(0, Math.min(1, (s.t - late) / s.rise)), e = 1 - (1 - u) ** 2.2, loose = i * 0.012;
        // Sideways at an even pace and upwards slower and slower: that makes the arc.
        const gx = s.ground.x + (s.from.x - s.ground.x) * u, gz = s.ground.z + (s.from.z - s.ground.z) * u;
        p.setXYZ(i, gx + Math.sin(u * 14) * 0.18 + Math.sin(i * 12.9) * loose, s.from.y + e * s.height - late * late * 6, gz + Math.cos(i * 7.7) * loose);
      }
      p.needsUpdate = true;
      if (s.t >= s.rise && !s.burst) this.explode(s);
      if (s.t >= s.rise + TAIL * 0.016) s.tail.visible = false;
      if (s.burst) {
        const t = s.t - s.rise, on = (0.55 * (1 - Math.exp(-1.6 * t))) / 1.6 / s.rise;
        (s.burst.material as THREE.ShaderMaterial).uniforms.t.value = t;
        // The burst drifts on in the direction the rocket was flying.
        s.burst.position.set(s.from.x + (s.from.x - s.ground.x) * on, s.height, s.from.z + (s.from.z - s.ground.z) * on);
      }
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
