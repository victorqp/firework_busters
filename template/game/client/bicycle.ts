import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/** The rider's own bike, seen from the saddle. It points along -z and stays level when the rider looks up or down. */
export class Bicycle {
  readonly group = new THREE.Group();
  private readonly steer = new THREE.Group();
  private readonly wheels: THREE.Object3D[] = [];
  private readonly beam: THREE.SpotLight | null = null;
  private lean = 0;

  constructor(night: boolean) {
    const mat = (color: string) => new THREE.MeshLambertMaterial({ color });
    const frame = mat("#2f5d50"), black = mat("#1b1d20"), steel = mat("#aab0b5"), coat = mat("#2b3a55"), skin = mat("#c99a7a"), wicker = mat("#8a6a45");
    const rod = (from: number[], to: number[], r: number) => {
      const a = new THREE.Vector3(...from), b = new THREE.Vector3(...to), d = b.clone().sub(a);
      return new THREE.CylinderGeometry(r, r, d.length(), 7).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize())).translate(...a.add(b).multiplyScalar(0.5).toArray()).toNonIndexed();
    };
    const put = (to: THREE.Object3D, parts: THREE.BufferGeometry[], m: THREE.Material) => { const mesh = new THREE.Mesh(mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)))!, m); to.add(mesh); return mesh; };
    const wheel = (to: THREE.Object3D, z: number) => {
      const w = new THREE.Group();
      put(w, [new THREE.TorusGeometry(0.34, 0.024, 6, 26).rotateY(Math.PI / 2)], black);
      put(w, Array.from({ length: 7 }, (_, i) => { const a = (i / 7) * Math.PI; return rod([0, Math.cos(a) * 0.33, Math.sin(a) * 0.33], [0, -Math.cos(a) * 0.33, -Math.sin(a) * 0.33], 0.003); }), steel);
      w.position.set(0, 0.36, z);
      to.add(w);
      this.wheels.push(w);
    };
    // The bar sits a little further forward than on a real bike, so that it is in view when looking ahead.
    this.steer.position.z = -0.98;
    wheel(this.steer, -0.42);
    put(this.steer, [rod([0, 1.16, 0], [0, 0.72, -0.12], 0.022), rod([0.05, 0.74, -0.12], [0.05, 0.36, -0.42], 0.014), rod([-0.05, 0.74, -0.12], [-0.05, 0.36, -0.42], 0.014)], frame);
    put(this.steer, [rod([-0.3, 1.2, 0.06], [0, 1.16, -0.02], 0.014), rod([0.3, 1.2, 0.06], [0, 1.16, -0.02], 0.014), rod([0, 1.16, 0], [0, 1.16, -0.1], 0.012)], steel);
    put(this.steer, [rod([-0.32, 1.2, 0.17], [-0.3, 1.2, 0.05], 0.019), rod([0.32, 1.2, 0.17], [0.3, 1.2, 0.05], 0.019), new THREE.TorusGeometry(0.4, 0.018, 4, 14, Math.PI * 0.8).rotateY(Math.PI / 2).translate(0, 0.36, -0.42)], black);
    put(this.steer, [new THREE.SphereGeometry(0.028, 10, 6).translate(-0.18, 1.21, 0.0)], steel); // bell
    // Crate on the front carrier, as on many Dutch bikes.
    put(this.steer, [[0.4, 0.2, 0.02, 0, -0.17], [0.4, 0.2, 0.02, 0, -0.45], [0.02, 0.2, 0.28, 0.2, -0.31], [0.02, 0.2, 0.28, -0.2, -0.31], [0.4, 0.02, 0.28, 0, -0.31]]
      .map(([w, h, d, x, z], i) => new THREE.BoxGeometry(w, h, d).translate(x, i === 4 ? 0.84 : 0.93, z)), wicker);
    const lamp = put(this.steer, [new THREE.SphereGeometry(0.045, 10, 8).translate(0, 0.78, -0.5)], black);
    lamp.material = new THREE.MeshBasicMaterial({ color: night ? "#fff4d4" : "#d9dcdf" });
    put(this.steer, [new THREE.SphereGeometry(0.05, 10, 8).scale(0.8, 0.8, 1.3).translate(-0.315, 1.215, 0.1), new THREE.SphereGeometry(0.05, 10, 8).scale(0.8, 0.8, 1.3).translate(0.315, 1.215, 0.1)], skin);
    put(this.steer, [rod([-0.32, 1.22, 0.14], [-0.36, 1.3, 0.62], 0.05), rod([0.32, 1.22, 0.14], [0.36, 1.3, 0.62], 0.05)], coat);
    this.group.add(this.steer);
    wheel(this.group, 0.5);
    put(this.group, [rod([0, 0.74, -1.08], [0, 0.34, -0.3], 0.024), rod([0, 0.98, -1.03], [0, 0.55, -0.3], 0.02), rod([0, 0.34, -0.3], [0, 0.98, -0.05], 0.02), rod([0.05, 0.36, 0.5], [0, 0.34, -0.3], 0.012), rod([0.05, 0.36, 0.5], [0, 0.8, -0.12], 0.012)], frame);
    put(this.group, [new THREE.SphereGeometry(0.13, 10, 6).scale(0.8, 0.35, 1.1).translate(0, 1.0, 0), new THREE.BoxGeometry(0.14, 0.02, 0.4).translate(0, 0.78, 0.45), rod([0.12, 0.36, -0.3], [0.12, 0.34, -0.3], 0.09)], black);
    if (night) {
      this.beam = new THREE.SpotLight("#fff0cc", 45, 26, 0.42, 0.6, 1.5);
      this.beam.position.set(0, 0.8, -1.5);
      this.beam.target.position.set(0, 0, -9);
      this.group.add(this.beam, this.beam.target);
    }
    this.group.visible = false;
  }

  update(dt: number, x: number, y: number, z: number, yaw: number, moved: number, turning: number) {
    this.group.position.set(x, z, -y);
    this.lean += (Math.max(-1, Math.min(1, turning / 2.6)) - this.lean) * Math.min(1, dt * 6);
    this.group.rotation.set(0, yaw, this.lean * 0.09);
    this.steer.rotation.y = this.lean * 0.28;
    for (const w of this.wheels) w.rotation.x -= moved / 0.36;
  }
}
