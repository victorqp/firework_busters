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
  uniform float t, px; varying float glow;
  void main() {
    float a = max(0.0, t - lag * 0.06);
    vec3 p = vel * (1.0 - exp(-1.7 * a)) / 1.7 - vec3(0.0, 1.5 * a * a, 0.0);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    float fade = clamp(1.0 - a / ${LIFE.toFixed(1)}, 0.0, 1.0);
    float twinkle = 0.75 + 0.25 * sin(t * 22.0 + vel.x * 9.0 + vel.z * 5.0);
    glow = fade * (1.0 - lag * 0.17) * mix(1.0, twinkle, step(1.2, a));
    gl_PointSize = clamp(px * (1.1 - lag * 0.14) / -mv.z, 1.0, 40.0);
    gl_Position = projectionMatrix * mv;
  }`;
const fragmentShader = `
  uniform vec3 color; uniform float t, day; varying float glow;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    float s = max(0.0, 1.0 - d);
    vec3 c = mix(vec3(1.0, 0.97, 0.9), color, smoothstep(0.0, 0.5, t));
    gl_FragColor = day > 0.5 ? vec4(c * 0.85, min(1.0, glow * s * 2.5)) : vec4(c * glow * s * 2.0, 1.0);
  }`;

interface Shot { from: THREE.Vector3; height: number; rise: number; color: THREE.Color; big: number; shape: Shape; t: number; tail: THREE.Points; burst: THREE.Points | null }

/** Rockets that rise, burst and light up the surroundings. */
export class Fireworks {
  private shots: Shot[] = [];
  private readonly flash = new THREE.PointLight("#fff", 0, 420, 1.1);
  private readonly tailMat = new THREE.PointsMaterial({ color: "#ffd9a0", size: 0.9, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  /** Called at the moment a rocket bursts, for sound and other effects. */
  onBurst: (at: THREE.Vector3) => void = () => {};

  constructor(private scene: THREE.Scene, private day = false) { scene.add(this.flash); }

  launch(x: number, y: number, height = 70, big = 1, color = COLORS[Math.floor(Math.random() * COLORS.length)], shape = ball()) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(16 * 3), 3));
    const tail = new THREE.Points(g, this.tailMat);
    tail.frustumCulled = false;
    this.scene.add(tail);
    this.shots.push({ from: new THREE.Vector3(x, 0, -y), height, rise: 1.2, color: new THREE.Color(color), big, shape, t: 0, tail, burst: null });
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
      uniforms: { day: { value: this.day ? 1 : 0 }, t: { value: 0 }, px: { value: innerHeight * 1.6 }, color: { value: s.color } } }));
    s.burst.position.set(s.from.x, s.height, s.from.z);
    s.burst.frustumCulled = false;
    this.scene.add(s.burst);
    this.flash.position.copy(s.burst.position);
    this.flash.color.copy(s.color).lerp(new THREE.Color("#fff"), 0.4);
    this.flash.intensity = 900 * s.big;
    this.onBurst(s.burst.position);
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
      if (s.t < s.rise + LIFE + 0.4) return true;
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
